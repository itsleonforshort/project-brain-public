'use strict';
// The automations reader's worker thread (design-automations-panel.md version 3.7, sections 5, 6.2 and 6.3; DD100, DD132, DD141,
// DD142, DD146, DD158, DD159, DD161, DD183, DD184; CLAUDE.md rules 2 and 4; unit tests U43, U45 and U6). reader-thread.js makes it,
// with this fixed script; nothing else does (U6).
//
// It is the only place the n8n keys are in memory (keys.js), the only place the request counter runs (budget.js), and the only place
// a request goes out (net.js). It posts to the main thread only finished rows, numbers and codes, and at a normal stop its kept
// workflow lists (only keepWorkflow's fields): never a key, never a node's parameters, never an Error object or an error's text (6.2).
//
// One value decides the kind of start (DD142): `testStart`, from workerData, which the reader thread copies from the helper's own
// test-start value. It is read here once and passed to config.js, keys.js, budget.js and net.js. It never comes from a message, from
// automations.json or from the environment (U6 pins it). In a test start the keys come from a scratch settings file in the helper's
// scratch home (TEST_KEYS_FILE), never from Claude's own; in a real start keys.js reads Claude's settings under the helper's `home`.
//
// Messages in (from reader-thread.js):
//   { type: 'config', text, lists }   the text of automations.json; checked here again with config.js and this worker's testStart. A
//                              new text makes a new net (the new sources) at the next check, with the SAME counter and key reader
//                              (DD146). `lists` comes only in the first config message: the lists the last worker handed over at its
//                              normal stop (DD158). Each is checked again (its source and address in this config; each item exactly a
//                              kept workflow, which keepWorkflow makes again, with an id that matches config.js's WORKFLOW_ID_RE); a
//                              bad list is refused whole, and the source then holds no list.
//   { type: 'check', n, source, list, background, at }   one check of one source: the workflow list first when `list` is true, then
//                              the two failure reads and one last-run read per Live workflow (6.3). `at` is the reader's clock for the
//                              24 hours (startedAfter(at)), the rows' time and the time of a list read. `background` is false only for
//                              a check at panel pace with a panel stream open; anything but plain false counts as background.
//   { type: 'stop' }           the end (30 s after the last page stream, the helper quitting): no new check; the kept lists are
//                              handed over; the counter's stop() (it writes what is not written yet); no row after that; then
//                              { type: 'ended' }.
// Messages out:
//   { type: 'result', n, source, at, ok: true, listRead, live, other, offOrTest, counts, mismatches, listStale, countLost, budgetState, listKept, listSent }
//   { type: 'result', n, source, at, ok: false, code, retryAfterSec, offline, countLost, budgetState, listKept, listSent }
//   listKept: this worker holds the source's list now; listSent: a list request went out in this check (C7b part 2: a check whose
//   list was never sent does not use up the list's pace, and a list read before a later failure is not read again before its pace).
//   listStale (ok results only, DD183): a failure read found a failed run of a workflow the held list does not know at all (not shown,
//   hidden or archived: unknown), so the main thread reads the list early. Each such id is remembered for this worker's life and marks
//   the list only the first time; a check that read the list itself only remembers its ids. A mark that a later failure in the same
//   check kept from the main thread is told with the source's next ok result; a list read clears it.
//   budgetState: the counter's state for a counted source, 'paused' or 'stopped', else null (DD159). The code 'no-list' is not a
//   check: the check was asked without the list and this worker holds none (a refused hand-over); nothing was sent (DD158).
//   { type: 'lists', lists: [{ source, url, at, workflows }] }   at a normal stop, before the counter's stop(): for each source this
//   worker holds a list for, exactly keepWorkflow's objects and `at`, the main thread's time of that list read (DD158). Never logged.
//   { type: 'budget', id, reason, count }   a counter notice (budget.js); the main thread writes the auto-budget line (DD146)
//   { type: 'ended' }
// A row is tree.js's finished row with `id` turned into `link` (<the source's address>/workflow/<id>): no id, no node data.
//
// The order of one check (6.3), one request after another: list pages of 25 (at most 20, then too-many), each item through
// keepWorkflow at once and the page dropped. An item that is not a workflow object, that keepWorkflow refuses, or whose id is not 1 to
// 64 letters or digits (config.js's WORKFLOW_ID_RE) ends the check at once as bad-answer: no more pages, no runs reads, and no list
// kept, so the next check reads the list again and the source turns amber; it is never silent (DD161). With
// features.includeParentFolder set, a list of at least one workflow where not one raw item carries the field parentFolder (null counts
// as carried; counted before keepWorkflow, which cannot tell missing from null) ends the check after the last page as unsupported: no
// runs reads and no list kept. n8n ignores an option it does not know with a 200 (T3), so the missing field is the only sign (DD184).
// Then buildTree (subRowsCapped
// gives too-many, DD141); the failure reads, status=error then status=crashed, each with startedAfter(at) when the source supports it,
// at most 3 pages each; runs of workflows that do not show are dropped on arrival and only 6.3's six fields kept (a run of an unknown
// workflow marks the list stale first, DD183); one last-run read per
// Live workflow (Off or test ones get none, DD132); modelRuns, each workflow once; finishTree. Links are built only from checked ids.
// A check takes at most 90 s (checked before each request: then timeout). A TypeError (a coding fault) ends the check as bad-answer,
// with no text (DD146).
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { parseAutomationsConfig, WORKFLOW_ID_RE } = require('./config.js');
const { createKeyReader } = require('./keys.js');
const { createNet, LIST_PATH, RUNS_PATH } = require('./net.js');
const { openBudget } = require('./budget.js');
const { keepWorkflow, buildTree, finishTree } = require('./tree.js');
const { modelRuns, startedAfter } = require('./model.js');

/** A test start's made-up keys: this file in the helper's scratch home, in Claude's settings shape ({ env: { NAME: value } }). */
const TEST_KEYS_FILE = 'automations-test-keys.json';
const PAGE_SIZE = 25;
const MAX_LIST_PAGES = 20;
const FAILURE_LIMIT = 100;
const MAX_FAILURE_PAGES = 3;
const LAST_RUN_LIMIT = 10;
const CHECK_MS = 90 * 1000;
const FAILURE_STATUSES = Object.freeze(['error', 'crashed']);
/** The fields of a run that are kept (6.3), and only when their value is plain text, a number or null. */
const RUN_FIELDS = Object.freeze(['id', 'workflowId', 'status', 'mode', 'startedAt', 'stoppedAt']);
const ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
/** A check asked without the list while this worker holds none: not a check, nothing sent (DD158). */
const NO_LIST = 'no-list';
/** The counter's states that pause a counted source (DD159). */
const BUDGET_STATES = Object.freeze(['paused', 'stopped']);
/** A made-up published version id, only so keepWorkflow reads a handed workflow as published again; never kept or posted. */
const HANDED_VERSION = 'handed';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const plainValue = (v) => v === null || (typeof v === 'string' && v.length <= 200) || (typeof v === 'number' && Number.isFinite(v));

/** A check that ends early, with a code (and for a 429 its wait, for ngrok's offline answer its mark). Never posted as an object. */
class CheckEnded {
  constructor(code, r = {}) {
    this.code = code;
    this.retryAfterSec = Number.isInteger(r.retryAfterSec) ? r.retryAfterSec : null;
    this.offline = r.offline === true;
  }
}

/** Only 6.3's fields of a run, each a plain value. */
function keptRun(run) {
  const out = {};
  for (const k of RUN_FIELDS) if (Object.hasOwn(run, k) && plainValue(run[k])) out[k] = run[k];
  return out;
}

/** The next page's cursor, or null on the last page. */
const nextCursor = (body) => (typeof body.nextCursor === 'string' && body.nextCursor !== '' ? body.nextCursor : null);

/** The list of an answer's `data`, or a bad-answer end. */
function dataOf(body) {
  if (!Array.isArray(body.data)) throw new CheckEnded('bad-answer');
  return body.data;
}

/** One handed workflow as a list item, so keepWorkflow makes it again (tree.js takes only keepWorkflow's own objects, DD158). */
function asListItem(w) {
  const nodes = Array.isArray(w.nodes)
    ? w.nodes.map((n) => (isObject(n) ? { type: n.type, disabled: n.disabled, parameters: { source: n.source, workflowId: n.target } } : null))
    : null;
  return {
    id: w.id, name: w.name, isArchived: w.isArchived, updatedAt: w.updatedAt, activeVersionId: w.published === true ? HANDED_VERSION : null,
    triggerCount: w.triggerCount, parentFolder: { id: w.parentFolderId },
    settings: { errorWorkflow: w.errorWorkflow, saveDataSuccessExecution: w.saveDataSuccessExecution }, nodes,
  };
}

/**
 * A list the last worker handed over, checked again (DD158): each item must be exactly a kept workflow (keepWorkflow makes the same
 * object from it, field for field and in the same order) with an id that matches config.js's WORKFLOW_ID_RE. Gives keepWorkflow's new
 * objects, or null: one bad item refuses the whole list.
 */
function handedWorkflows(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const w of list) {
    if (!isObject(w)) return null;
    const one = keepWorkflow(asListItem(w));
    if (one === null || !WORKFLOW_ID_RE.test(one.id) || JSON.stringify(one) !== JSON.stringify(w)) return null;
    out.push(one);
  }
  return out;
}

/**
 * The worker's whole logic, without the thread (so U43 runs it in its own process with a made-up worker, and no unit test starts a
 * real worker thread, DD75). `data` is workerData: { testStart, home, dataDir, claudeFolders, ngrokStandinPorts, timeoutMs, checkMs }.
 * `post` sends a message to the main thread. `now` and `openBudget` are for tests, and only in a test start.
 * Gives { receive(msg) }.
 */
function createReaderCore(data, { post, now = Date.now, openBudget: open = openBudget } = {}) {
  if (!isObject(data)) throw new TypeError('reader-worker: workerData must be an object');
  const testStart = data.testStart; // the one value (DD142): passed below to config.js, keys.js, budget.js and net.js
  if (typeof testStart !== 'boolean') throw new TypeError('reader-worker: testStart must be true or false');
  if (typeof post !== 'function' || typeof now !== 'function' || typeof open !== 'function') throw new TypeError('reader-worker: post, now and openBudget must be functions');
  if (!testStart && (now !== Date.now || open !== openBudget)) throw new TypeError('reader-worker: the test hooks are for a test start only');
  const { home, dataDir } = data;
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw new TypeError('reader-worker: home must be a full path');
  const claudeFolders = Array.isArray(data.claudeFolders) ? data.claudeFolders.filter((f) => typeof f === 'string') : [];
  const standinPorts = testStart && Array.isArray(data.ngrokStandinPorts) ? data.ngrokStandinPorts : undefined;
  const timeoutMs = testStart && Number.isInteger(data.timeoutMs) ? data.timeoutMs : undefined;
  const checkMs = testStart && Number.isInteger(data.checkMs) && data.checkMs > 0 ? data.checkMs : CHECK_MS;

  const keys = createKeyReader(testStart ? { testStart, settingsPath: path.join(home, TEST_KEYS_FILE) } : { testStart, home });
  let closing = false; // stop() began: no row is posted after this
  const send = (msg) => { if (!closing || msg.type !== 'result') post(msg); };
  const notice = (n) => send({
    type: 'budget',
    id: typeof n.id === 'string' && ID_RE.test(n.id) ? n.id : null,
    reason: n.reason,
    count: Number.isInteger(n.count) ? n.count : null,
  });
  // DD146: the counter is opened once per worker, before the first net and before any check; a check that falls due earlier waits
  const opened = Promise.resolve().then(() => open({ testStart, dataDir, onNotice: notice }));
  opened.catch(() => {}); // a counter that cannot be opened (a wrong call): each check then ends as bad-answer, and nothing is sent

  let config = null; // config.js's checked config, or null
  let configText = null;
  let listsTaken = false; // the handed lists come only in the first config message (DD158)
  let net = null; // made at the next check after a new config, with the same counter and key reader
  const kept = new Map(); // source id -> { url, at, workflows }: the kept fields of its last list read (6.3) and that read's time
  const running = new Set();
  // DD183: per source, the ids of failed runs whose workflow the held list did not know, for this worker's life; and the sources whose
  // held list such a run marked stale, until an ok result tells the main thread (or a list read makes the mark needless)
  const unknownIds = new Map(); // source id -> Set of workflow ids
  const staleLists = new Set();

  /** DD183: a failed run of a workflow the held list does not know. Marks the list stale the first time only, and never from a check
   * that read the list itself (that list is as new as it gets). */
  function noteUnknown(srcId, workflowId, listRead) {
    let ids = unknownIds.get(srcId);
    if (!ids) { ids = new Set(); unknownIds.set(srcId, ids); }
    if (ids.has(workflowId)) return;
    ids.add(workflowId);
    if (!listRead) staleLists.add(srcId);
  }

  function setConfig(text) {
    if (typeof text !== 'string' || text === configText) return;
    configText = text;
    let r;
    try {
      r = parseAutomationsConfig(text, { testStart, claudeFolders, ngrokStandinPorts: standinPorts });
    } catch { r = { ok: false }; }
    config = r.ok ? r.config : null;
    net = null;
    for (const [id, k] of kept) {
      const s = config && config.n8n.find((x) => x.id === id);
      if (!s || s.url !== k.url) kept.delete(id); // a source taken out, or moved to another address: its list is read again
    }
  }

  /** The lists the last worker handed over (DD158): each kept only for a source and address of this config, and only when it is good. */
  function takeLists(lists) {
    if (!Array.isArray(lists) || config === null) return;
    for (const l of lists) {
      if (!isObject(l) || typeof l.source !== 'string') continue;
      const src = config.n8n.find((s) => s.id === l.source);
      if (!src || l.url !== src.url || kept.has(src.id) || typeof l.at !== 'number' || !Number.isFinite(l.at)) continue;
      const workflows = handedWorkflows(l.workflows);
      if (workflows !== null) kept.set(src.id, { url: src.url, at: l.at, workflows }); // a bad list is refused whole
    }
  }

  /**
   * One check of one source: { ok: true, ... } or { ok: false, code, ... }. Throws only a CheckEnded or a coding fault. `trace.listSent`
   * turns true once a list request has gone out (net.js sent it at least once), so the main thread knows the list's pace was used.
   */
  async function runCheck(cfg, src, budget, wantList, background, at, trace) {
    const started = now();
    if (!src.features.startedAfter && !src.features.newestFirst) throw new CheckEnded('unsupported'); // 6.3: never a guess
    if (!wantList && !kept.has(src.id)) throw new CheckEnded(NO_LIST); // DD158: a refused hand-over; nothing is sent
    const k = await keys.refresh(cfg.n8n.map((s) => s.keyName));
    if (!k.ok) throw new CheckEnded('settings-unreadable');
    if (keys.codeFor(src.keyName) !== null) throw new CheckEnded('key-missing');
    if (net === null) net = createNet({ testStart, sources: cfg.n8n, keys, budget, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    const ownNet = net;
    const ask = async (pathname, query) => {
      if (closing) throw new CheckEnded('paused');
      if (now() - started > checkMs) throw new CheckEnded('timeout');
      const r = await ownNet.request(src.id, { path: pathname, query, background });
      if (pathname === LIST_PATH && (r.ok || r.attempts > 0)) trace.listSent = true; // a counter refusal ('paused', 0 attempts) sent nothing
      if (!r.ok) throw new CheckEnded(r.code, r);
      return r.body;
    };

    // 1. the workflow list, at its own pace (the main thread asks for it)
    let listRead = false;
    if (wantList) {
      const fresh = [];
      let carried = 0; // DD184: raw items that carry the field parentFolder (null counts), counted before keepWorkflow
      let cursor = null;
      for (let pages = 0; ; pages++) {
        if (pages === MAX_LIST_PAGES) throw new CheckEnded('too-many');
        const query = { limit: PAGE_SIZE, excludePinnedData: true };
        if (src.features.includeParentFolder === true) query.includeParentFolder = true;
        if (cursor !== null) query.cursor = cursor;
        let page = await ask(LIST_PATH, query);
        for (const item of dataOf(page)) {
          // DD161: not a workflow object, refused by keepWorkflow, or an odd id: the check ends at once and no list is kept
          const one = isObject(item) ? keepWorkflow(item) : null;
          if (one === null || !WORKFLOW_ID_RE.test(one.id)) {
            kept.delete(src.id);
            throw new CheckEnded('bad-answer');
          }
          if (Object.hasOwn(item, 'parentFolder')) carried += 1;
          fresh.push(one);
        }
        cursor = nextCursor(page);
        page = null; // dropped: only the kept fields stay (6.3)
        if (cursor === null) break;
      }
      if (src.features.includeParentFolder === true && fresh.length > 0 && carried === 0) {
        // DD184: the option was asked for and quietly ignored (T3: a 200, no field), so every hidden folder's workflows would show
        kept.delete(src.id);
        throw new CheckEnded('unsupported');
      }
      kept.set(src.id, { url: src.url, at, workflows: fresh });
      staleLists.delete(src.id); // DD183: this list is as new as it gets
      listRead = true;
    }
    const list = kept.get(src.id);
    if (!list) throw new CheckEnded(NO_LIST); // the main thread asks for the list first; a new worker holds only the handed ones
    const tree = buildTree({ source: src, testWords: cfg.testWords, workflows: list.workflows });
    if (tree.subRowsCapped === true) throw new CheckEnded('too-many'); // DD141: a guard never drops a sub quietly

    // 2. the failures of the last 24 hours: one read per status, status takes one value (6.3, WM132)
    const shown = new Set(tree.shownIds);
    const known = new Set(list.workflows.map((w) => w.id)); // DD183: every item of the held list, shown, hidden or archived
    const asked = src.features.startedAfter === true;
    const since = asked ? startedAfter(at) : null;
    const runs = [];
    let capped = false;
    for (const status of FAILURE_STATUSES) {
      let cursor = null;
      for (let pages = 1; ; pages++) {
        const query = { limit: FAILURE_LIMIT, includeData: false, status };
        if (since !== null) query.startedAfter = since;
        if (cursor !== null) query.cursor = cursor;
        const page = await ask(RUNS_PATH, query);
        for (const run of dataOf(page)) {
          if (!isObject(run)) continue;
          if (shown.has(run.workflowId)) runs.push(keptRun(run));
          else if (typeof run.workflowId === 'string' && WORKFLOW_ID_RE.test(run.workflowId) && !known.has(run.workflowId)) {
            noteUnknown(src.id, run.workflowId, listRead); // DD183; the run itself is dropped like any run of a workflow that does not show
          } // hidden or archived: dropped
        }
        cursor = nextCursor(page);
        if (cursor === null) break;
        if (!asked || pages === MAX_FAILURE_PAGES) { capped = true; break; } // one page without startedAfter (6.3)
      }
    }

    // 3. the last run of each Live workflow; Off or test ones get no read (DD132)
    const live = new Set(tree.liveIds);
    const lastRuns = new Map();
    for (const id of live) {
      const page = await ask(RUNS_PATH, { workflowId: id, limit: LAST_RUN_LIMIT, includeData: false });
      lastRuns.set(id, dataOf(page).filter(isObject).map(keptRun));
    }

    const rows = modelRuns({
      now: at,
      failures: { runs, capped, startedAfterAsked: asked },
      workflows: tree.workflows.map((w) => ({ ...w, lastRuns: live.has(w.id) && lastRuns.has(w.id) ? lastRuns.get(w.id) : null })),
    });
    const done = finishTree(tree, rows);
    const toRow = (r) => ({
      link: `${src.url}/workflow/${r.id}`, kind: 'n8n', name: r.name, role: r.role, light: r.light, state: r.state, why: r.why,
      lastRun: r.lastRun, runningNow: r.runningNow, manyFailures: r.manyFailures, checkedAt: r.checkedAt, asOf: r.asOf,
      unseenCalls: r.unseenCalls, subCount: r.subCount, subsFailed: r.subsFailed, subsNotPublished: r.subsNotPublished,
      subs: Array.isArray(r.subs) ? r.subs.map(toRow) : [],
    });
    const c = done.counts;
    return {
      ok: true, listRead, live: done.live.map(toRow), other: done.other.map(toRow), offOrTest: done.offOrTest.map(toRow),
      counts: { live: c.live, other: c.other, offOrTest: c.offOrTest, red: c.red, notPublished: c.notPublished },
      mismatches: listRead && Number.isInteger(tree.triggerMismatches) ? tree.triggerMismatches : null,
      listStale: staleLists.delete(src.id), // DD183: told once; the main thread keeps the mark until its next list request
    };
  }

  async function check(msg) {
    const { n, source: id } = msg;
    if (!Number.isInteger(n) || typeof id !== 'string' || running.has(id)) return; // one check per source at a time
    running.add(id);
    const at = typeof msg.at === 'number' && Number.isFinite(msg.at) ? msg.at : now();
    let answer;
    let src = null;
    let budget = null;
    const trace = { listSent: false };
    try {
      budget = await opened;
      const cfg = config;
      src = cfg && cfg.n8n.find((s) => s.id === id);
      if (!src) throw new CheckEnded('bad-answer');
      answer = await runCheck(cfg, src, budget, msg.list === true, msg.background !== false, at, trace);
    } catch (err) {
      // a code only, never the error or its text; a TypeError from net.js, tree.js or model.js is a coding fault: bad-answer (DD146)
      answer = err instanceof CheckEnded
        ? { ok: false, code: err.code, retryAfterSec: err.retryAfterSec, offline: err.offline }
        : { ok: false, code: 'bad-answer', retryAfterSec: null, offline: false };
    } finally {
      running.delete(id);
    }
    if (closing) return; // no row after stop() began (DD146): a check cut short is never shown as "monthly limit reached"
    let countLost = false;
    let budgetState = null;
    if (src && budget) {
      try {
        const counted = src.ngrok === true && src.budget !== null;
        countLost = counted && budget.countLost() === true;
        const st = budget.stateOf(src);
        budgetState = counted && BUDGET_STATES.includes(st) ? st : null; // DD159: the counter's own state, paused or stopped
      } catch { /* a counter fault changes no row */ }
    }
    // listKept: this worker holds the source's list (also after a check that read it and then failed); listSent: see runCheck
    send({ type: 'result', n, source: id, at, ...answer, countLost, budgetState, listKept: kept.has(id), listSent: trace.listSent });
  }

  async function stop() {
    if (closing) return;
    closing = true;
    // DD158: first the kept lists, for the next worker (only keepWorkflow's objects and the time of each read); then the counter
    post({ type: 'lists', lists: [...kept].map(([source, k]) => ({ source, url: k.url, at: k.at, workflows: k.workflows })) });
    try {
      const budget = await opened;
      budget.stop();
    } catch { /* no counter, or it could not write: its notice says so */ }
    post({ type: 'ended' });
  }

  return Object.freeze({
    receive(msg) {
      if (!isObject(msg)) return;
      if (msg.type === 'config') {
        setConfig(msg.text);
        if (!listsTaken) { listsTaken = true; takeLists(msg.lists); }
      } else if (msg.type === 'check' && !closing) check(msg).catch(() => {});
      else if (msg.type === 'stop') stop().catch(() => {});
    },
  });
}

// Run as the worker thread: reader-thread.js makes it with workerData { reader: 'automations', ... }. Loaded any other way (a unit
// test), nothing starts.
if (parentPort && isObject(workerData) && workerData.reader === 'automations') {
  const core = createReaderCore(workerData, { post: (msg) => parentPort.postMessage(msg) });
  parentPort.on('message', (msg) => core.receive(msg));
}

module.exports = {
  TEST_KEYS_FILE, PAGE_SIZE, MAX_LIST_PAGES, FAILURE_LIMIT, MAX_FAILURE_PAGES, LAST_RUN_LIMIT, CHECK_MS, NO_LIST, createReaderCore,
};
