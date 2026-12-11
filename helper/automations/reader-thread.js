'use strict';
// The automations reader, on the main thread's side (design-automations-panel.md version 3.7, sections 3.5, 5, 6.2, 6.4 and 6.7;
// DD107, DD114, DD123, DD124, DD134, DD141, DD142, DD146, DD152, DD156 to DD162, DD183; CLAUDE.md rule 2; unit tests U43, U45, U31 and U6).
//
// It reads automations.json (through files.js's capped read, at config.js's MAX_CONFIG_BYTES, at the start of each round of checks),
// paces the checks of each n8n source, keeps their results in memory, works out the bar's red count, runs tasks.js on its own pace,
// and writes the auto-* log lines. The n8n requests, the keys and the counter live in ONE worker thread (reader-worker.js, the fixed
// script beside this file); this module never sees a key and gets only rows, numbers, codes and (at a normal stop) the kept workflow
// lists from it. No HTTP route is here: the helper (task C8) connects the streams and the events through the interface below.
//
// Paces (section 5), per source, from automations.json (the config check keeps its floors; the short-pace hook below never loosens it):
//   - panel speed while a panel stream is open (runsPanelMin), background speed while only page streams are open (runsBackgroundMin);
//     `background: false` is passed only to a check at panel pace with a panel stream open (DD146);
//   - the workflow list, asked as the first part of a check (rule 2): while the worker holds the list, at the list's own listMin pace;
//     while it holds none (nothing read yet, a failed or cut list read, a worker that died, a handed list dropped or refused), the
//     source's next check waits for FLOORS.listMin (5 minutes) after its last list request and reads the list (DD158);
//   - the early list read (DD183): an ok result with listStale (a failed run of a workflow the held list does not know) marks the
//     source. Its next check then also asks for the list when the last list request is at least FLOORS.listMin (5 minutes) old and no
//     early read was asked in the last listMin. A list asked at its own pace is not an early read. Any list request clears the mark; a
//     list request never sent gives back the list's time, the early read's time and the mark. The early read rides with a runs check
//     that is due anyway: due() and nextTry() do not look at the mark;
//   - one check per source at a time: a check still out when the next is due skips that turn; sources run side by side;
//   - after 3 failed checks in a row, the background pace until the source answers; a 429 waits for Retry-After (60 s when missing,
//     at most 15 minutes), counted from when its answer came (DD162);
//   - amber (DD156, DD157): with kept rows, unreachable (a network failure, a 5xx, a drop after the one retry), timeout, redirect and
//     bad-answer turn a source amber only on the SECOND failed check in a row; ngrok's offline answer, key-missing, key-refused,
//     unsupported, too-many, paused, rate-limited and settings-unreadable at once. With no kept rows, the first failed check, any code;
//   - amber rows are the kept rows through model.js's asCantCheck (never rows made during the failure); amber never counts as red;
//   - the counter (DD159): the worker posts budgetState ('paused', 'stopped' or null). A counted source the counter pauses or stops is
//     in the state `paused`, with the reason `paused` or `stopped` (a refused request's `paused` is `stopped` once every read stopped);
//   - the Windows jobs (tasks.js) every 2 minutes with the panel open, every 5 minutes otherwise, one read at a time. A failed read
//     (timeout, unreadable, bad-answer) follows the two-in-a-row rule when job rows are kept (DD152): the first changes nothing; the
//     second in a row turns the kept job rows amber through asCantCheck, with their time (grey rows stay grey). With nothing kept,
//     tasks.js's own amber rows show at once. One auto-tasks line (count: failed reads in a row) when they turn amber or the
//     code changes, and one when they come back. When automations.json changes its jobs, the rows of jobs it no longer lists (by name
//     or prefix, for the same client) go at that config read, and the jobs are read again at the next round (C7c item 13).
// The worker is made at the first due check after a page stream opens and ends 30 s after the last stream closes (a stop message, the
// worker's `lists`, the counter's stop(), `ended`, at most 2 s, then it is ended). At that normal stop the worker hands over its kept
// workflow lists (DD158): this module holds them only while no worker exists, drops one at once when its source is taken out of the
// file or moved to another address or its list pace has passed, and gives the rest to the next worker in its first message
// ({ type: 'config', text, lists }), keeping no copy. They are never logged, never in the snapshot, never sent to a page. A worker
// that dies hands over nothing: it is one failed check for every n8n source, and no new worker is made for 60 s (DD146). The bar's
// red count is each source's red count (Live mains and other rows, D48) plus the red Windows job rows, while the rows are fresh. A
// broken automations.json keeps the last count from the last good file until it reads again (0 at a start with a broken file), and the
// broken snapshot carries it as `red` (DD160).
//
// The interface (for C8):
//   createAutomationsReader({ testStart, home, dataDir, log, ... }) gives
//     openPageStream()    a Project Brain page's event stream opened (background speed); gives close()
//     openPanelStream()   the panel frame's status stream opened (panel speed); gives close(). A new panel stream gets snapshot() at
//                         once; a runs check starts when the kept results are older than the panel pace.
//     snapshot()          the snapshot of 6.4, or null before the file is read or when it is missing
//     redCount()          the bar's red count, or null when there is no automations.json (then no `automations` event)
//     subscribe(fn)       fn(snapshot) after every change; gives unsubscribe()
//     onRedCount(fn)      fn(count) only when the count changes; gives unsubscribe()
//     hasFile()           true, false, or null before the first read; checkFile() reads the file now and resolves the same
//     busy()              true while a check, a read of the file or a Windows read is out (for tests)
//     stop()              the helper quits: resolves once the worker has ended (at most 2 s); nothing is held for a next worker
// Nothing here prints; log lines carry codes, source ids and numbers only (6.7).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const workerThreads = require('node:worker_threads');
const { readCapped } = require('../files.js');
const { parseAutomationsConfig, MAX_CONFIG_BYTES, ID_RE, FLOORS } = require('./config.js');
const { asCantCheck, compareRows } = require('./model.js');
const { checkTasks } = require('./tasks.js');
const { NOTICES } = require('./budget.js');

const SCRIPT = path.join(__dirname, 'reader-worker.js');
const CONFIG_FILE = 'automations.json';
const MAX_OLD_GENERATION_MB = 256;
const MINUTE_MS = 60 * 1000;
const TICK_MS = 1000;
const STOP_AFTER_MS = 30 * 1000;
const WAIT_AFTER_DEATH_MS = 60 * 1000;
const ENDED_WAIT_MS = 2000;
const CHECK_MS = 90 * 1000;
/** The main thread's own guard: a check the worker never answers counts as a time-out (the worker keeps each check to 90 s). */
const CHECK_GUARD_MS = 150 * 1000;
/** While the file is missing or broken, it is looked at again this often (while a page is open). */
const CONFIG_AGAIN_MS = 60 * 1000;
const TASKS_PANEL_MIN = 2;
const TASKS_BACKGROUND_MIN = 5;
const BACKOFF_AFTER = 3;
const RETRY_AFTER_DEFAULT_SEC = 60;
const RETRY_AFTER_MAX_SEC = 900;
/** Amber at the first failed check (section 5, DD156); every other code only at the second in a row, while rows are kept (DD157). */
const AMBER_AT_ONCE = Object.freeze(['key-missing', 'key-refused', 'unsupported', 'too-many', 'paused', 'rate-limited', 'settings-unreadable']);
/** The code of a worker that died, for every n8n source (DD146). */
const DEAD_WORKER_CODE = 'bad-answer';
/** The worker's answer to a check asked without the list when it holds none (a refused hand-over): not a check (DD158). */
const NO_LIST_CODE = 'no-list';
/** The counter's states that pause a counted source, and the reasons the source then shows (DD159). */
const BUDGET_STATES = Object.freeze(['paused', 'stopped']);
const SCRATCH_MARKER = '.pb-scratch-marker';
const CODE_RE = /^[a-z][a-z0-9-]{0,30}$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** In a test start the data folder must be inside a marked scratch folder (the folder or up to 4 above), like budget.js's rule. */
function inMarkedScratch(dir, exists) {
  let d = path.resolve(dir);
  for (let i = 0; i < 5; i++) {
    if (exists(path.join(d, SCRATCH_MARKER))) return true;
    const up = path.dirname(d);
    if (up === d) return false;
    d = up;
  }
  return false;
}

/** The Windows job lists of a checked config, as one text, to tell when automations.json changed them. */
const jobsText = (cfg) => JSON.stringify([cfg.windowsTasks, cfg.windowsTaskPrefixes]);

/**
 * The reader. `testStart` is the helper's own test-start value (DD142), passed once to the worker in workerData. `home` and `dataDir`
 * are the helper's (a scratch home and its data folder in a test start). `log` is the helper's log. Test start only:
 * `ngrokStandinPorts` (the flag --automations-ngrok-port, DD134), `shortPaces` { scale, timeoutMs } (the short-pace hook: scales the
 * reader's timers and gives net.js a shorter total timer; the config's floors are still checked on every file), `runTasks` (the stand-in
 * runner tasks.js needs in a test start), and the stand-ins `Worker`, `script`, `now`, `setTimer`, `clearTimer`, `read` and `exists`.
 */
function createAutomationsReader({
  testStart, home, dataDir, log, ngrokStandinPorts, shortPaces, runTasks, Worker: WorkerHook = null, script = SCRIPT, now = Date.now,
  setTimer = setTimeout, clearTimer = clearTimeout, read = readCapped, exists = fs.existsSync,
} = {}) {
  if (typeof testStart !== 'boolean') throw new TypeError('reader-thread: testStart must be true or false');
  if (typeof home !== 'string' || !path.isAbsolute(home) || typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) {
    throw new TypeError('reader-thread: home and dataDir must be full paths');
  }
  if (!log || typeof log.write !== 'function') throw new TypeError('reader-thread: log must be the helper\'s log');
  if (!testStart && (ngrokStandinPorts !== undefined || shortPaces !== undefined || runTasks !== undefined || WorkerHook !== null || script !== SCRIPT)) {
    throw new TypeError('reader-thread: the test hooks are for a test start only');
  }
  if (testStart && !inMarkedScratch(dataDir, exists)) {
    throw new TypeError('reader-thread: a test start reads only a data folder inside a marked scratch folder, never the real one');
  }
  if (ngrokStandinPorts !== undefined && (!Array.isArray(ngrokStandinPorts) || ngrokStandinPorts.length !== 1)) {
    throw new TypeError('reader-thread: ngrokStandinPorts is one port, from --automations-ngrok-port');
  }
  let scale = 1;
  let timeoutMs;
  if (shortPaces !== undefined) {
    if (!isObject(shortPaces) || typeof shortPaces.scale !== 'number' || !(shortPaces.scale > 0 && shortPaces.scale <= 1)
      || (shortPaces.timeoutMs !== undefined && (!Number.isInteger(shortPaces.timeoutMs) || shortPaces.timeoutMs < 1 || shortPaces.timeoutMs > 15000))) {
      throw new TypeError('reader-thread: shortPaces is { scale from above 0 to 1, timeoutMs at most 15 s }');
    }
    scale = shortPaces.scale;
    timeoutMs = shortPaces.timeoutMs;
  }
  const ms = (n) => Math.max(1, Math.round(n * scale));
  const paceMs = (minutes) => ms(minutes * MINUTE_MS);
  const tickMs = Math.max(20, ms(TICK_MS));
  // DD174: one whole number per reader, its start time in milliseconds. The page keeps open rows only under the same keySet, because
  // the row keys are counted again at each helper start. It is not a secret and names nothing; it never changes within a start.
  const keySet = Math.floor(now());
  const configFile = path.join(dataDir, CONFIG_FILE);
  // the Claude folders a result file may not be in: under the helper's home and the account's (the same folder in a real start)
  const claudeFolders = [...new Set([path.join(home, '.claude'), path.join(os.homedir(), '.claude')])];
  const parseOptions = { testStart, claudeFolders, ...(ngrokStandinPorts === undefined ? {} : { ngrokStandinPorts }) };

  let pageStreams = 0;
  let panelStreams = 0;
  let stopped = false;
  let tickTimer = null;
  let stopTimer = null;
  let worker = null;
  let ending = null; // { w, done }: a worker asked to stop, until it says `ended` (at most 2 s)
  let waitUntil = 0; // after a worker died: no new one before this
  let nextN = 0;
  let config = null; // the checked config, or null
  let goodConfig = null; // the last good config, kept across a broken or missing file (DD160): a fixed file goes on from it
  let configText = null;
  let fileState = null; // null (not read yet), 'missing', 'broken', 'ok'
  let configReason = null;
  let configReadAt = null;
  let reading = 0; // reads of the file out
  const sources = new Map(); // source id -> its state (below)
  // rows: shown; kept: the rows of the last good read (DD152); failures: failed reads in a row
  const tasks = { rows: [], kept: [], failures: 0, ok: null, reason: null, running: false, lastAt: null, loggedAs: 'ok' };
  const keys = new Map(); // link or task id -> an opaque number, kept for the helper's life
  // DD158: source id -> { list: { source, url, at, workflows }, timer }, the lists a worker handed over at its normal stop, held only
  // while no worker exists
  const held = new Map();
  let snap = null;
  let red = null;
  let goodRed = 0; // the red count of the last good file (DD160): a broken file keeps showing it
  const subscribers = new Set();
  const redSubscribers = new Set();

  const keyFor = (text) => {
    if (!keys.has(text)) keys.set(text, keys.size + 1);
    return keys.get(text);
  };
  const streams = () => pageStreams + panelStreams;
  const write = (level, code, fields) => { try { log.write(level, code, fields); } catch { /* the log never stops the reader */ } };

  function stateOf(id) {
    let st = sources.get(id);
    if (!st) {
      st = {
        running: null, guard: null, lastRunsAt: null, runsBefore: null, lastListAt: null, listN: null, listBefore: null, hasList: false,
        listStale: false, lastEarlyAt: null, earlyBefore: null, staleBefore: false, // DD183
        failures: 0, amber: false, reason: null, rows: null, red: 0, notPublished: 0, lastGoodAt: null, retryAt: 0, countLost: false,
        budgetState: null, loggedAs: 'ok', mismatches: 0,
      };
      sources.set(id, st);
    }
    return st;
  }

  // ---- the file --------------------------------------------------------------------------------------------------------------------

  function setFile(state, reason, text, parsed) {
    const before = fileState;
    fileState = state;
    if (state === 'broken' && (before !== 'broken' || configReason !== reason)) write('warn', 'auto-config', { reason });
    configReason = state === 'broken' ? reason : null;
    if (state !== 'ok') {
      config = null;
      configText = null;
      return;
    }
    if (text === configText) return;
    configText = text;
    const old = goodConfig; // the last good file, also across a broken one: a source with the same id and address keeps its state
    config = parsed;
    goodConfig = parsed;
    for (const id of [...sources.keys()]) {
      const s = config.n8n.find((x) => x.id === id);
      const o = old && old.n8n.find((x) => x.id === id);
      if (!s || !o || s.url !== o.url) sources.delete(id); // taken out or moved: its kept rows no longer belong to it
    }
    dropStaleLists(now()); // DD158: a source taken out or moved gets no handed list
    if (old === null || jobsText(old) !== jobsText(config)) jobsChanged();
    if (worker) post(worker, { type: 'config', text });
  }

  async function readFile() {
    reading++;
    configReadAt = now();
    try {
      let bytes;
      try {
        bytes = await read(configFile, { limit: MAX_CONFIG_BYTES });
      } catch (err) {
        const code = err && err.code;
        if (code === 'ENOENT') setFile('missing');
        else if (code === 'TOOBIG') setFile('broken', 'too-big');
        else if (code === 'NOTAFILE') setFile('broken', 'broken');
        // anything else (the file being written, locked): the last good file is kept until the next round
        return;
      }
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { setFile('broken', 'broken'); return; }
      const r = parseAutomationsConfig(text, parseOptions);
      if (r.ok) setFile('ok', null, text, r.config);
      else setFile('broken', r.reason);
    } finally {
      reading--;
      rebuild();
    }
  }

  // ---- the lists a worker hands over at its normal stop (DD158) --------------------------------------------------------------------

  /**
   * When a held list's pace passes, or null when its source is no longer in the last good file at the same address. The pace counts
   * from the source's last list request: a later list read that failed leaves the older list in use until then, in the worker as here.
   */
  function heldUntil(id, h) {
    const src = goodConfig && goodConfig.n8n.find((s) => s.id === id);
    const st = sources.get(id);
    if (!src || !st || src.url !== h.list.url) return null;
    return Math.max(h.list.at, st.lastListAt === null ? h.list.at : st.lastListAt) + paceMs(src.paces.listMin);
  }

  /** A held list still goes to the next worker: its source is in the last good file at the same address, and its pace has not passed. */
  function stillGood(id, h, t) {
    const until = heldUntil(id, h);
    return until !== null && t < until;
  }

  /** Drops one held list: its source holds no list now, so its next check reads the list at the 5-minute floor. */
  function dropList(id) {
    const h = held.get(id);
    if (!h) return;
    held.delete(id);
    if (h.timer !== null) clearTimer(h.timer);
    const st = sources.get(id);
    if (st) st.hasList = false;
  }

  function dropStaleLists(t) {
    for (const [id, h] of [...held]) if (!stillGood(id, h, t)) dropList(id);
  }

  /** The `lists` message of the worker that is ending normally: each list held for its source until its pace passes. */
  function holdLists(lists) {
    if (stopped || !Array.isArray(lists)) return; // the helper is quitting: nothing is kept for a next worker
    const t = now();
    for (const l of lists) {
      if (!isObject(l) || typeof l.source !== 'string' || held.has(l.source) || !sources.has(l.source)) continue;
      if (typeof l.url !== 'string' || typeof l.at !== 'number' || !Number.isFinite(l.at) || !Array.isArray(l.workflows)) continue;
      const h = { list: { source: l.source, url: l.url, at: l.at, workflows: l.workflows }, timer: null };
      const until = heldUntil(l.source, h);
      if (until === null || t >= until) continue;
      held.set(l.source, h);
      sources.get(l.source).hasList = true; // hasList and lastListAt carry over to the next worker
      h.timer = setTimer(() => { h.timer = null; dropList(l.source); rebuild(); }, Math.max(1, until - t));
      if (h.timer && typeof h.timer.unref === 'function') h.timer.unref();
    }
  }

  /** The held lists for the next worker's first message; this module keeps no copy of them. */
  function takeLists(t) {
    dropStaleLists(t);
    const lists = [];
    for (const h of held.values()) {
      if (h.timer !== null) clearTimer(h.timer);
      lists.push(h.list);
    }
    held.clear();
    return lists;
  }

  // ---- the worker ------------------------------------------------------------------------------------------------------------------

  function post(w, msg) {
    try { w.postMessage(msg); } catch { /* it has gone: its exit event follows */ }
  }

  function makeWorker() {
    // read at call time, so a stand-in put on node:worker_threads is the one used (as live-thread.js)
    const Worker = WorkerHook || workerThreads.Worker;
    const workerData = {
      reader: 'automations', testStart, home, dataDir, claudeFolders,
      ...(ngrokStandinPorts === undefined ? {} : { ngrokStandinPorts }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(scale === 1 ? {} : { checkMs: ms(CHECK_MS) }),
    };
    const w = new Worker(script, { workerData, resourceLimits: { maxOldGenerationSizeMb: MAX_OLD_GENERATION_MB } });
    if (typeof w.unref === 'function') w.unref();
    w.on('message', (msg) => onMessage(w, msg));
    w.on('error', () => gone(w));
    w.on('exit', () => gone(w));
    return w;
  }

  function ensureWorker(t) {
    if (worker) return worker;
    if (ending || t < waitUntil || !config) return null;
    try {
      worker = makeWorker();
    } catch {
      worker = null;
      for (const id of [...held.keys()]) dropList(id);
      died(t);
      return null;
    }
    post(worker, { type: 'config', text: configText, lists: takeLists(t) });
    return worker;
  }

  /** The worker died (or could not be made): one failed check for every n8n source; no new worker for 60 s (DD146). */
  function died(t) {
    waitUntil = t + ms(WAIT_AFTER_DEATH_MS);
    if (!config) return;
    for (const src of config.n8n) {
      const st = stateOf(src.id);
      clearGuard(st);
      st.running = null;
      st.hasList = false; // a dead worker hands over nothing (DD158)
      failed(src, st, { code: DEAD_WORKER_CODE }, t);
      logState(src, st); // C7b part 2: a source the dead worker turned amber gets its auto-check line too
    }
    rebuild();
  }

  function gone(w) {
    if (ending && ending.w === w) { ending.done(); return; }
    if (w !== worker) return;
    worker = null;
    died(now());
  }

  /**
   * Asks the worker to end: its `lists` (held for the next worker, DD158), the counter's stop(), `ended`, at most 2 s, then it is
   * ended. Kept results stay. A source has a list again only when the worker hands it over.
   */
  function endWorker() {
    if (!worker) return ending ? ending.promise : Promise.resolve();
    const w = worker;
    worker = null;
    for (const st of sources.values()) { clearGuard(st); st.running = null; st.hasList = false; }
    let resolve;
    const promise = new Promise((res) => { resolve = res; });
    let timer = null;
    const done = () => {
      if (!ending || ending.w !== w) return;
      ending = null;
      if (timer !== null) clearTimer(timer);
      try {
        const p = w.terminate();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* it has already gone */ }
      resolve();
    };
    ending = { w, done, promise };
    timer = setTimer(done, ms(ENDED_WAIT_MS));
    post(w, { type: 'stop' });
    return promise;
  }

  function onMessage(w, msg) {
    if (!isObject(msg)) return;
    if (msg.type === 'budget') { budgetLine(msg); return; } // also from a worker that is ending: its last write may fail
    if (msg.type === 'lists') { if (ending && ending.w === w) { holdLists(msg.lists); rebuild(); } return; } // only at a normal stop
    if (msg.type === 'ended') { if (ending && ending.w === w) ending.done(); return; }
    if (msg.type === 'result' && w === worker) onResult(msg);
  }

  /** A counter notice, as one auto-budget line: codes and numbers only (DD146). */
  function budgetLine(msg) {
    if (!NOTICES.includes(msg.reason)) return;
    const id = typeof msg.id === 'string' && ID_RE.test(msg.id) ? msg.id : null;
    const count = Number.isInteger(msg.count) && msg.count >= 0 ? msg.count : null;
    write('warn', 'auto-budget', { id, reason: msg.reason, count });
  }

  // ---- checks ----------------------------------------------------------------------------------------------------------------------

  function clearGuard(st) {
    if (st.guard !== null) { clearTimer(st.guard); st.guard = null; }
  }

  const backingOff = (st) => st.failures >= BACKOFF_AFTER;
  const atPanelPace = (st) => panelStreams > 0 && !backingOff(st);
  const runsPaceMs = (src, st) => paceMs(atPanelPace(st) ? src.paces.runsPanelMin : src.paces.runsBackgroundMin);
  /** With no list held, the list may be read this long after its last request (rule 2's floor, DD158). */
  const listFloorMs = () => paceMs(FLOORS.listMin);

  function due(src, st, t) {
    if (st.running !== null || t < st.retryAt) return false;
    if (st.lastRunsAt !== null && t - st.lastRunsAt < runsPaceMs(src, st)) return false;
    // DD158: a held list is read again inside a check at its own pace; with no list held, the check waits for the list's floor
    return st.hasList || st.lastListAt === null || t - st.lastListAt >= listFloorMs();
  }

  /** When the next check of a source may start: its runs pace, the list wait with no list held, a 429's wait, a dead worker's wait. */
  function nextTry(src, st, t) {
    const runs = st.lastRunsAt === null ? t : st.lastRunsAt + runsPaceMs(src, st);
    const list = !st.hasList && st.lastListAt !== null ? st.lastListAt + listFloorMs() : 0;
    return Math.max(runs, list, st.retryAt, waitUntil);
  }

  function tasksDue(t) {
    if (!config || tasks.running || (config.windowsTasks.length === 0 && config.windowsTaskPrefixes.length === 0)) return false;
    return tasks.lastAt === null || t - tasks.lastAt >= paceMs(panelStreams > 0 ? TASKS_PANEL_MIN : TASKS_BACKGROUND_MIN);
  }

  function anythingDue(t) {
    if (!config) return configReadAt === null || t - configReadAt >= ms(CONFIG_AGAIN_MS);
    return config.n8n.some((src) => due(src, stateOf(src.id), t)) || tasksDue(t);
  }

  function startCheck(w, src, st, t) {
    const n = ++nextN;
    // the list as the first part of a check: when this worker holds none, or at the list's own pace
    const atPace = !st.hasList || st.lastListAt === null || t - st.lastListAt >= paceMs(src.paces.listMin);
    // DD183: or early, once, when a failure read found a workflow the held list does not know: not before the floor after the last
    // list request, and at most once per listMin
    const early = !atPace && st.listStale && t - st.lastListAt >= listFloorMs()
      && (st.lastEarlyAt === null || t - st.lastEarlyAt >= paceMs(src.paces.listMin));
    const list = atPace || early;
    st.running = n;
    st.runsBefore = st.lastRunsAt; // given back when the worker held no list for this check (onResult, DD158)
    st.lastRunsAt = t;
    st.listN = list ? n : null;
    st.listBefore = st.lastListAt; // given back when the worker says no list request went out (onResult)
    st.earlyBefore = st.lastEarlyAt; // DD183: the same, for the early read's allowance and its mark
    st.staleBefore = st.listStale;
    if (list) { st.lastListAt = t; st.listStale = false; }
    if (early) st.lastEarlyAt = t;
    st.guard = setTimer(() => {
      st.guard = null;
      if (st.running === n) onResult({ n, source: src.id, at: t, ok: false, code: 'timeout' });
    }, ms(CHECK_GUARD_MS));
    post(w, { type: 'check', n, source: src.id, list, background: !atPanelPace(st), at: t });
  }

  function dispatch() {
    if (stopped || streams() === 0 || !config) return;
    const t = now();
    for (const src of config.n8n) {
      const st = stateOf(src.id);
      if (!due(src, st, t)) continue;
      const w = ensureWorker(t);
      if (!w) break;
      startCheck(w, src, st, t);
    }
    if (tasksDue(t)) readTasks(t);
    rebuild();
  }

  function tick() {
    if (stopped || streams() === 0 || reading > 0 || !anythingDue(now())) return;
    readFile().then(dispatch, () => {});
  }

  /**
   * A failed check (section 5). `answeredAt` is the main thread's time when the answer came: a 429's wait counts from it (DD162).
   * With no kept rows any failed check is amber (DD157); with kept rows some codes are amber at once (DD156), the rest only at the
   * second in a row. A request the counter refused while every read is stopped is told as `stopped` (DD159).
   */
  function failed(src, st, msg, answeredAt) {
    st.failures += 1;
    const code = typeof msg.code === 'string' && CODE_RE.test(msg.code) ? msg.code : 'bad-answer';
    if (code === 'rate-limited') {
      const sec = Number.isInteger(msg.retryAfterSec) ? Math.min(RETRY_AFTER_MAX_SEC, Math.max(1, msg.retryAfterSec)) : RETRY_AFTER_DEFAULT_SEC;
      st.retryAt = answeredAt + ms(sec * 1000);
    }
    if (st.rows === null || AMBER_AT_ONCE.includes(code) || msg.offline === true || st.failures >= 2) {
      st.amber = true;
      st.reason = code === 'paused' && st.budgetState === 'stopped' ? 'stopped' : code;
    }
  }

  function onResult(msg) {
    const src = config && config.n8n.find((s) => s.id === msg.source);
    const st = src ? sources.get(src.id) : null;
    if (!st || st.running !== msg.n) return; // a stray or late answer
    clearGuard(st);
    st.running = null;
    const t = typeof msg.at === 'number' ? msg.at : now();
    if (typeof msg.countLost === 'boolean') st.countLost = msg.countLost;
    if (Object.hasOwn(msg, 'budgetState')) st.budgetState = BUDGET_STATES.includes(msg.budgetState) ? msg.budgetState : null;
    // C7b part 2: the worker says whether it holds the list (a list read before a later failure is kept), and a list that was never
    // sent (the counter refused it, or the check ended first) does not use up the list's pace (rule 2 counts requests sent)
    if (typeof msg.listKept === 'boolean') st.hasList = msg.listKept;
    if (st.listN === msg.n && msg.ok !== true && msg.listSent === false) {
      st.lastListAt = st.listBefore;
      st.lastEarlyAt = st.earlyBefore; // DD183: an early read never sent does not use up its allowance, and the mark stays
      st.listStale = st.staleBefore;
    }
    st.listN = null;
    if (msg.ok !== true && msg.code === NO_LIST_CODE) {
      // DD158: the worker held no list for a check asked without one (it refused a handed list). Not a check: nothing was sent, the
      // runs pace is given back, and the next round reads the list at the 5-minute floor.
      st.hasList = false;
      st.lastRunsAt = st.runsBefore;
      rebuild();
      return;
    }
    if (msg.ok === true) {
      st.failures = 0;
      st.retryAt = 0;
      st.hasList = true;
      if (msg.listStale === true) st.listStale = true; // DD183: kept until the next list request
      const withKey = (r) => ({ key: keyFor(r.link), ...r, subs: Array.isArray(r.subs) ? r.subs.map(withKey) : [] });
      st.rows = { live: msg.live.map(withKey), other: msg.other.map(withKey), offOrTest: msg.offOrTest.map(withKey) };
      st.red = msg.counts && Number.isInteger(msg.counts.red) ? msg.counts.red : 0;
      st.notPublished = msg.counts && Number.isInteger(msg.counts.notPublished) ? msg.counts.notPublished : 0;
      st.lastGoodAt = t;
      // DD146, DD159: the counter's paused or stopped state makes the source paused, even when this (panel) read went through
      st.amber = st.budgetState !== null;
      st.reason = st.budgetState;
      if (Number.isInteger(msg.mismatches) && msg.mismatches !== st.mismatches) {
        st.mismatches = msg.mismatches;
        if (msg.mismatches > 0) write('warn', 'auto-tree', { id: src.id, count: msg.mismatches });
      }
    } else {
      failed(src, st, msg, now()); // DD162: the main thread's time at the result
    }
    logState(src, st);
    rebuild();
  }

  /** One auto-check line when a source's state changes (6.7): its reason code, or ok, and the failed checks in a row. */
  function logState(src, st) {
    const as = st.amber ? st.reason : 'ok';
    if (as === st.loggedAs) return;
    st.loggedAs = as;
    write(as === 'ok' ? 'info' : 'warn', 'auto-check', { id: src.id, reason: as, count: st.failures });
  }

  // ---- the Windows jobs ------------------------------------------------------------------------------------------------------------

  /** A job row the current automations.json still lists: by its name, else by its longest prefix, for the same client (as tasks.js). */
  function listedJob(row) {
    if (!config) return true;
    const lower = String(row.name).toLowerCase();
    const named = config.windowsTasks.find((x) => x.name.toLowerCase() === lower);
    if (named !== undefined) return named.client === row.client;
    let best = null;
    for (const p of config.windowsTaskPrefixes) {
      if (lower.startsWith(p.prefix.toLowerCase()) && (best === null || p.prefix.length > best.prefix.length)) best = p;
    }
    return best !== null && best.client === row.client;
  }

  /**
   * automations.json changed its Windows jobs (C7c item 13): the rows of jobs it no longer lists go now, not at the next good read, and
   * the jobs are read again at the next round. With no job and no prefix left, the jobs part starts again from nothing.
   */
  function jobsChanged() {
    tasks.rows = tasks.rows.filter(listedJob);
    tasks.kept = tasks.kept.filter(listedJob);
    tasks.lastAt = null;
    if (config.windowsTasks.length === 0 && config.windowsTaskPrefixes.length === 0) {
      Object.assign(tasks, { rows: [], kept: [], failures: 0, ok: null, reason: null });
    }
  }

  /** A good Windows read: its rows are shown, and kept for a later failed read (DD152). */
  function tasksRead(rows) {
    tasks.failures = 0;
    tasks.kept = rows;
    tasks.rows = rows;
    tasks.ok = true;
    tasks.reason = null;
  }

  /**
   * A failed Windows read, with the code timeout, unreadable or bad-answer (DD152). With job rows kept, the first failed read in a row
   * changes nothing (PowerShell is often slow just after the PC wakes); the second in a row turns every kept job row amber through
   * model.js's asCantCheck, with the time its words are from (grey rows stay grey). The kept rows include the jobs a prefix found, which
   * tasks.js's own failure rows cannot list. With nothing kept, tasks.js's own rows (one amber row per named job) show at once.
   */
  function tasksFailed(reason, rows) {
    tasks.failures += 1;
    if (tasks.kept.length > 0) {
      if (tasks.failures < 2) return;
      tasks.rows = tasks.kept.map(amberRow);
    } else {
      tasks.rows = rows;
    }
    tasks.ok = false;
    tasks.reason = reason;
  }

  function readTasks(t) {
    tasks.running = true;
    tasks.lastAt = t;
    const cfg = config;
    Promise.resolve()
      .then(() => checkTasks({ config: cfg, now: t, testStart, ...(runTasks === undefined ? {} : { run: runTasks }) }))
      .then((r) => {
        const rows = r.rows.map((row) => ({
          key: keyFor(`task:${row.id}`), client: row.client, kind: 'task', name: row.name, light: row.light,
          state: row.state, why: row.why, result: row.result, windowsCode: row.windowsCode, note: row.note, lastRun: row.lastRun,
          runningNow: row.runningNow, manyFailures: false, checkedAt: row.checkedAt, asOf: row.asOf, unseenCalls: 0, subs: [],
        })).filter(listedJob); // a file changed while the read was out: only the jobs it still lists
        if (r.ok === true) tasksRead(rows);
        else tasksFailed(r.reason, rows);
      }, () => tasksFailed('unreadable', []))
      .then(() => {
        tasks.running = false;
        const as = tasks.ok ? 'ok' : tasks.reason;
        if (as !== tasks.loggedAs) {
          tasks.loggedAs = as;
          write(as === 'ok' ? 'info' : 'warn', 'auto-tasks', { reason: as, count: tasks.failures }); // count: failed reads in a row, as auto-check
        }
        rebuild();
      });
  }

  // ---- the snapshot and the red count ----------------------------------------------------------------------------------------------

  const amberRow = (r) => ({ ...asCantCheck(r), subs: r.subs.map(amberRow) });

  /**
   * The kept rows show as they are while the source is not amber (after one failed check nothing changes yet, 3.5), or when the last
   * check worked (a panel read while the counter pauses background reads). Only then do their red rows count. Else they are amber.
   */
  const asIs = (st) => st.rows !== null && (!st.amber || st.failures === 0);
  function sourceRows(st) {
    if (!st.rows) return { live: [], other: [], offOrTest: [] };
    if (asIs(st)) return st.rows;
    return { live: st.rows.live.map(amberRow), other: st.rows.other.map(amberRow), offOrTest: st.rows.offOrTest.map(amberRow) };
  }

  /** The source's state word (DD159): paused for the counter's reasons, cant-check for the rest of amber, else checking or ok. */
  function stateWord(st) {
    if (st.amber) return BUDGET_STATES.includes(st.reason) ? 'paused' : 'cant-check';
    return st.rows === null ? 'checking' : 'ok';
  }

  function build() {
    if (fileState === 'broken') return { checkedAt: now(), config: 'broken', reason: configReason, red: goodRed, sources: [], clients: [] };
    if (fileState !== 'ok' || !config) return null;
    const t = now();
    const byClient = new Map(config.clients.map((c) => [c.id, { id: c.id, name: c.name, live: [], other: [], offOrTest: [], note: null }]));
    const list = config.n8n.map((src) => {
      const st = stateOf(src.id);
      const rows = sourceRows(st);
      const client = byClient.get(src.client);
      client.live.push(...rows.live);
      client.other.push(...rows.other);
      client.offOrTest.push(...rows.offOrTest);
      if (src.ngrok === true) client.note = 'ngrok-warning';
      return {
        // DD166: the client id (the page puts the source's words in that client's part), the address (the page sets a link's href only
        // under a listed address) and whether it is an ngrok source (the page says "the link" only then), all from the checked config
        id: src.id, name: src.name, client: src.client, url: src.url, ngrok: src.ngrok === true, state: stateWord(st), reason: st.amber ? st.reason : null,
        lastGoodAt: st.lastGoodAt, nextTryAt: streams() === 0 ? null : nextTry(src, st, t),
        paceNote: atPanelPace(st) ? src.paces.runsPanelMin : src.paces.runsBackgroundMin, countLost: st.countLost,
        // DD159: what the source adds to the bar now (0 while its rows are amber) and its different unpublished subs; null with no rows
        counts: st.rows === null ? null : { red: asIs(st) ? st.red : 0, notPublished: st.notPublished },
      };
    });
    for (const row of tasks.rows) {
      const client = byClient.get(row.client);
      if (!client) continue;
      const shown = { ...row };
      delete shown.client; // the client is where the row goes, not part of it
      (row.light === 'grey' ? client.offOrTest : client.live).push(shown);
    }
    for (const c of byClient.values()) for (const k of ['live', 'other', 'offOrTest']) c[k].sort(compareRows);
    return {
      checkedAt: t, keySet, config: 'ok', sources: list, clients: [...byClient.values()],
      tasks: { state: tasks.ok === null ? 'checking' : tasks.ok ? 'ok' : 'cant-check', reason: tasks.reason },
    };
  }

  function redOf() {
    if (fileState === null || fileState === 'missing') return null;
    if (fileState === 'broken') return goodRed; // DD160: the last good file's count until the file reads again (no warning of its own)
    let n = 0;
    for (const src of config.n8n) {
      const st = stateOf(src.id);
      if (asIs(st)) n += st.red;
    }
    for (const row of tasks.rows) if (row.light === 'red') n += 1;
    return n;
  }

  function rebuild() {
    snap = build();
    for (const fn of subscribers) { try { fn(snap); } catch { /* one subscriber never stops another */ } }
    const next = redOf();
    if (fileState === 'ok') goodRed = next;
    else if (fileState !== 'broken') goodRed = 0; // a missing file: the bar was told 0 (C8), so a broken one later starts from 0
    if (next !== red) {
      red = next;
      for (const fn of redSubscribers) { try { fn(red); } catch { /* as above */ } }
    }
  }

  // ---- streams and life ------------------------------------------------------------------------------------------------------------

  function scheduleTick() {
    if (tickTimer !== null || stopped) return;
    tickTimer = setTimer(() => {
      tickTimer = null;
      if (streams() === 0) return;
      tick();
      scheduleTick();
    }, tickMs);
    if (tickTimer && typeof tickTimer.unref === 'function') tickTimer.unref();
  }

  function opened(kind) {
    if (stopped) return () => {};
    if (kind === 'panel') panelStreams++;
    else pageStreams++;
    if (stopTimer !== null) { clearTimer(stopTimer); stopTimer = null; }
    scheduleTick();
    tick(); // a new stream: what is due now starts now (a new panel stream: a runs check when the kept rows are older than its pace)
    rebuild();
    let open = true;
    return () => {
      if (!open) return;
      open = false;
      if (kind === 'panel') panelStreams--;
      else pageStreams--;
      if (streams() === 0 && !stopped) {
        if (tickTimer !== null) { clearTimer(tickTimer); tickTimer = null; }
        stopTimer = setTimer(() => { stopTimer = null; endWorker(); rebuild(); }, ms(STOP_AFTER_MS));
        if (stopTimer && typeof stopTimer.unref === 'function') stopTimer.unref();
      }
      rebuild();
    };
  }

  return Object.freeze({
    openPageStream: () => opened('page'),
    openPanelStream: () => opened('panel'),
    snapshot: () => snap,
    redCount: () => red,
    subscribe(fn) {
      if (typeof fn !== 'function') throw new TypeError('reader-thread: subscribe takes a function');
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    onRedCount(fn) {
      if (typeof fn !== 'function') throw new TypeError('reader-thread: onRedCount takes a function');
      redSubscribers.add(fn);
      return () => redSubscribers.delete(fn);
    },
    hasFile: () => (fileState === null ? null : fileState !== 'missing'),
    async checkFile() {
      await readFile();
      return fileState !== 'missing';
    },
    busy: () => reading > 0 || tasks.running || [...sources.values()].some((st) => st.running !== null),
    stop() {
      stopped = true;
      for (const t of [tickTimer, stopTimer]) if (t !== null) clearTimer(t);
      tickTimer = null;
      stopTimer = null;
      for (const id of [...held.keys()]) dropList(id); // the helper quits: nothing is held for a next worker
      return endWorker();
    },
  });
}

module.exports = {
  SCRIPT, CONFIG_FILE, MAX_OLD_GENERATION_MB, TICK_MS, STOP_AFTER_MS, WAIT_AFTER_DEATH_MS, ENDED_WAIT_MS, CHECK_MS, CHECK_GUARD_MS,
  TASKS_PANEL_MIN, TASKS_BACKGROUND_MIN, BACKOFF_AFTER, AMBER_AT_ONCE, DEAD_WORKER_CODE, NO_LIST_CODE, createAutomationsReader,
};
