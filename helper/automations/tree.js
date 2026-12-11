'use strict';
// The tree of one n8n source (design-automations-panel.md version 3.2: sections 4.2 to 4.5 and 6.3; DD101, DD102, DD110, DD112,
// DD113, DD120, DD121, DD130, DD132, DD133, DD138 to DD141; PRD 3.0 D37, D39, D40, D41, D42, D48 and criteria 95 to 97; U44): which
// workflows show, main, sub or other, Live or Off or test, the sub workflows under each main, choice A, and the roll-up.
//
// Pure: no file, no network, no environment value, no timer and no clock. It loads only model.js (compareRows, the order of 3.3).
// The same input always gives the same answer. The worker (task C7) calls it in three steps:
//   1. keepWorkflow(item): right after a workflow-list page is parsed, once per item (6.3). It gives the few fields kept, with the
//      nodes of the published copy, or null for an item with no id. The caller then drops the page.
//   2. buildTree({ source, testWords, workflows }): the kept workflows of one source (all its pages) and the checked config
//      (config.js: source = config.n8n[i], testWords = config.testWords). It takes only what keepWorkflow made, so no node
//      parameter, credential or other field can ever reach it.
//   3. finishTree(tree, rows): with model.js's rows of the same source (modelRuns, then asCantCheck when the source cannot be read
//      now), the finished rows of the client's three lists, and the counts.
//
// What keepWorkflow keeps (6.3), and nothing else: { id, name, isArchived, updatedAt, published, triggerCount, parentFolderId,
// errorWorkflow, saveDataSuccessExecution, nodes: [{ type, disabled }, or for the two calling types { type, disabled, source,
// target }] }. `published` is activeVersionId not null; `active` is read only when the answer has no activeVersionId (DD120).
// The nodes are activeVersion.nodes for a published workflow, else the top-level nodes (the draft). The target is workflowId
// itself when it is a text, or workflowId.value when it is { __rl, value }; nothing else of a node's parameters is kept.
//
// What buildTree gives: { source, client, shownIds, liveIds, workflows, triggerMismatches, calledOnlyByHidden, subRowsCapped }
//   shownIds   every workflow that shows. A hidden one (archived, on the hide list, in a hidden folder) is in no list and no count,
//              never lights the warning, and its runs are dropped on arrival (4.2).
//   liveIds    the Live ones: Live mains, Live "other" workflows, and published subs under a Live main. Only these get a last-run
//              read; every other one goes to the model with lastRuns: null (DD132).
//   workflows  modelRuns's input, one per shown workflow: { id, liveness, successRunsSaved, saveDataSuccessExecution }; the caller
//              adds lastRuns. A sub shared by a Live main and an Off or test main is 'live' here (DD132).
//   triggerMismatches  how many published workflows have a triggerCount the node rule disagrees with (DD130); the node rule wins.
//              The worker logs auto-tree with this count only (6.7).
//   calledOnlyByHidden  the ids of shown workflows that a hidden (not archived) workflow calls (its calling nodes, or the calls
//              added by hand in its entry) or names as its error workflow, and that no shown main places as a sub (DD140). Hiding a
//              workflow does not hide what it calls, so each of these must be listed too. The worker uses only the length and never
//              posts the ids; tools/automations-report.js --unsorted prints them for Claude.
//   subRowsCapped  true when the guard of at most 10,000 sub rows per source left a sub out (DD141): a guard never drops a sub
//              quietly, so the worker then shows the source amber with too-many and logs auto-check.
//
// What finishTree gives: { source, client, live, other, offOrTest, counts }, the three lists of 3.3, each sorted by compareRows.
// A row: { id, name, role, light, state, why, lastRun, runningNow, manyFailures, checkedAt, asOf, unseenCalls, subCount,
// subsFailed, subsNotPublished, subs: [row] }. The worker turns `id` into the snapshot's `link` and `key` (6.4) and posts no id.
// Codes, never words (DD133): the words live in app/automations/strings.js. Each code and the design's word for it:
//   role    'main' a main row; 'sub' "Called by it"; 'error' "Error workflow"; 'other' a row of "Other live workflows", or a row of
//           OFF OR TEST that is not a main
//   light, lastRun, runningNow, manyFailures, checkedAt, asOf: model.js's codes and values
//   state   model.js's codes, plus TREE_STATES: 'not-published' for choice A's rows; 'sub-not-published' "SUB NOT PUBLISHED" (the
//           Humanizer may change it, but it says a sub workflow is not published, and is never WORKING or CAN'T CHECK) for a Live main
//           whose own light is green and that is amber only from an unpublished sub (DD138). A Live main amber from a row below
//           that cannot be checked says 'cant-check'; a red roll-up says 'failed', and its own last run may have worked (DD133)
//   why     null; 'unpublished' (choice A, D48: amber, never red) with role 'sub' "Not published: calls to it fail", with role 'error'
//           "Not published: error alerts are off". A grey row's why is its OWN reason only (DD139): 'off' (it is itself not
//           published) OFF, with the tooltip "Not published in n8n"; 'test' (it is itself a test) TEST; null when it is grey only
//           because of its main, and its state is then its main's: "Grey because its main workflow is off" (or "is a test")
//   unseenCalls       n: "Calls n workflow(s) Project Brain cannot see" (3.5). Its own calls only; never changes a light.
//   subCount          n: "Has n sub workflows." (different workflows, at every level below the row)
//   subsFailed        n: "n of them failed."
//   subsNotPublished  n: "n of them is not published."
//   counts  { live, other, offOrTest, red, notPublished }: "LIVE n"; how many "Other live workflows"; "OFF OR TEST n"; "n live
//           workflow(s) failed", which is also the bar's red count (Live mains and other rows, never subs: DD112); "n sub
//           workflow(s) not published" (different unpublished sub workflows under Live mains, DD138; never in the red count and
//           never lights the bar, D48).
// No node data, no n8n text and no run id ever goes into a row.

const { compareRows } = require('./model.js');

/** Sub workflows are followed up to 3 levels below their main (4.3, DD110). */
const MAX_LEVEL = 3;
/** A guard against a pathological list: no tree of one source holds more sub rows than this. The real lists hold a few dozen. */
const MAX_SUB_ROWS = 10000;
/** Types ending in Trigger that start nothing by themselves (4.3, DD130). */
const NOT_STARTERS = Object.freeze([
  'n8n-nodes-base.manualTrigger', 'n8n-nodes-base.executeWorkflowTrigger', 'n8n-nodes-base.errorTrigger',
  'n8n-nodes-base.evaluationTrigger', 'n8n-nodes-base.simulateTrigger', '@n8n/n8n-nodes-langchain.manualChatTrigger',
]);
/** Starters whose type does not end in Trigger (4.3). The old n8n-nodes-base.start is not one: it ran only when a person pressed Execute. */
const OTHER_STARTERS = Object.freeze([
  'n8n-nodes-base.webhook', 'n8n-nodes-base.emailReadImap', 'n8n-nodes-base.cron', 'n8n-nodes-base.interval',
]);
/** The node types that call another workflow. Only these keep `source` and the target (6.3). */
const CALLERS = Object.freeze(['n8n-nodes-base.executeWorkflow', '@n8n/n8n-nodes-langchain.toolWorkflow']);
/** The roles of automations.json's per-workflow `role` (config.js's ROLES). */
const OVERRIDES = Object.freeze(['main', 'sub', 'other']);
const ROLES = Object.freeze(['main', 'sub', 'error', 'other']);
const WHYS = Object.freeze(['off', 'test', 'unpublished']);
const NOT_PUBLISHED = 'not-published';
/** A Live main amber only from an unpublished sub below it (DD138). model.js's STATES does not change. */
const SUB_NOT_PUBLISHED = 'sub-not-published';
/** The states tree.js adds to model.js's STATES. */
const TREE_STATES = Object.freeze([NOT_PUBLISHED, SUB_NOT_PUBLISHED]);
/** The roll-up (DD112): red over amber over green. Grey never wins. */
const LIGHT_RANK = new Map([['grey', 0], ['green', 1], ['amber', 2], ['red', 3]]);
/** A test word as config.js checks it. Only such words are made into a pattern, so nothing in one needs escaping. */
const TEST_WORD_RE = /^[A-Za-z0-9]{1,30}$/;

/** The kept workflows made here: buildTree takes nothing else. */
const KEPT = new WeakSet();
/** Each tree's own facts, for finishTree: the trees made here, and nothing else. */
const FACTS = new WeakMap();

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOrNull = (v) => (typeof v === 'string' && v !== '' ? v : null);

/** The target of a calling node: workflowId itself when it is a text, workflowId.value when it is { __rl, value }; else null. */
function targetOf(workflowId) {
  if (typeof workflowId === 'string') return workflowId;
  if (isObject(workflowId) && typeof workflowId.value === 'string') return workflowId.value;
  return null;
}

/** A node's kept fields (6.3): its type and disabled; for the two calling types also source and the target. */
function keepNode(node) {
  if (!isObject(node) || typeof node.type !== 'string') return null;
  const disabled = node.disabled === true;
  if (!CALLERS.includes(node.type)) return Object.freeze({ type: node.type, disabled });
  const params = isObject(node.parameters) ? node.parameters : {};
  return Object.freeze({ type: node.type, disabled, source: textOrNull(params.source), target: targetOf(params.workflowId) });
}

/**
 * The fields kept from one item of the workflow list (6.3), frozen; null for an item with no id. Never throws. Called right after a
 * page is parsed, so nothing else of the item outlives the page.
 */
function keepWorkflow(item) {
  if (!isObject(item) || typeof item.id !== 'string' || item.id === '') return null;
  // DD120: published = activeVersionId is not null. T3 found activeVersionId on every workflow on both sources; `active` is
  // deprecated and is read only when an answer has no activeVersionId at all, a fallback kept for safety. JSON has no undefined, so
  // undefined means the field is missing.
  const published = item.activeVersionId !== undefined ? item.activeVersionId !== null : item.active === true;
  // The tree is built from what runs: the published copy. The draft is used for an unpublished workflow, where it matters only
  // for sorting it into Off or test, and for a published one whose answer carries no published copy.
  const copy = published && isObject(item.activeVersion) && Array.isArray(item.activeVersion.nodes) ? item.activeVersion.nodes : item.nodes;
  // The error workflow and the saving setting come from the top-level settings, read as the live value: activeVersion carries no
  // settings, so n8n most likely keeps one copy per workflow; whether it is the published value is not verified (T6, DD186).
  const settings = isObject(item.settings) ? item.settings : {};
  const kept = Object.freeze({
    id: item.id,
    name: typeof item.name === 'string' ? item.name : '',
    isArchived: item.isArchived === true,
    updatedAt: textOrNull(item.updatedAt),
    published,
    triggerCount: Number.isSafeInteger(item.triggerCount) && item.triggerCount >= 0 ? item.triggerCount : null,
    parentFolderId: isObject(item.parentFolder) ? textOrNull(item.parentFolder.id) : null,
    errorWorkflow: textOrNull(settings.errorWorkflow),
    saveDataSuccessExecution: textOrNull(settings.saveDataSuccessExecution),
    nodes: Object.freeze((Array.isArray(copy) ? copy : []).map(keepNode).filter((node) => node !== null)),
  });
  KEPT.add(kept);
  return kept;
}

/**
 * The workflow an enabled calling node calls, when it is known: source 'database', or none (n8n leaves a default out), and a target
 * that is not empty and not an expression. null for any other node, and for a workflow chosen while it runs (4.3).
 */
function knownTarget(node) {
  if (node.disabled || !CALLERS.includes(node.type)) return null;
  const known = (node.source === null || node.source === 'database') && node.target !== null && node.target !== ''
    && !node.target.startsWith('=');
  return known ? node.target : null;
}

/** A node that starts its workflow by itself (4.3, DD130): enabled, and a Trigger type that starts something, or an older starter. */
function isStarter(node) {
  if (!isObject(node) || typeof node.type !== 'string' || node.disabled === true) return false;
  if (OTHER_STARTERS.includes(node.type)) return true;
  return node.type.endsWith('Trigger') && !NOT_STARTERS.includes(node.type);
}

/** A test word as a whole word, in any case (4.4): no letter, mark or digit right before or after it ("Contest" is not a test). */
function testMatchers(testWords) {
  return testWords.filter((word) => typeof word === 'string' && TEST_WORD_RE.test(word))
    .map((word) => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${word}(?![\\p{L}\\p{M}\\p{N}])`, 'iu'));
}

function checkSource(source) {
  if (!isObject(source) || typeof source.id !== 'string' || typeof source.client !== 'string' || !isObject(source.features)
    || !isObject(source.exclude) || !Array.isArray(source.exclude.workflows) || !Array.isArray(source.exclude.folders)
    || !(source.workflows instanceof Map)) {
    throw new TypeError('buildTree: source must be one n8n source of the checked config');
  }
}

/**
 * The tree of one source (see the top of this file). Throws a TypeError with a fixed text (no id, no name) only for a wrong call;
 * any odd workflow is read or skipped, never thrown on.
 */
function buildTree({ source, testWords, workflows } = {}) {
  checkSource(source);
  if (!Array.isArray(testWords)) throw new TypeError('buildTree: testWords must be a list');
  if (!Array.isArray(workflows)) throw new TypeError('buildTree: workflows must be a list');
  const hiddenIds = new Set(source.exclude.workflows);
  // Folders are known only where the list gives parentFolder (4.2), and only the direct parent: every hidden subfolder is listed too.
  const hiddenFolders = new Set(source.features.includeParentFolder === true ? source.exclude.folders : []);
  const matchers = testMatchers(testWords);

  // 1. Which workflows show, and each one's own facts. The first copy of an id wins (a list that changes between pages may repeat one).
  const seen = new Set();
  const info = new Map();
  const hidden = []; // hidden and not archived: shown nowhere, but what they call is looked at (DD140)
  for (const wf of workflows) {
    if (wf === null) continue; // keepWorkflow's answer for an item with no id
    if (!KEPT.has(wf)) throw new TypeError('buildTree: each workflow must come from keepWorkflow');
    if (seen.has(wf.id)) continue;
    seen.add(wf.id);
    if (wf.isArchived) continue;
    if (hiddenIds.has(wf.id) || (wf.parentFolderId !== null && hiddenFolders.has(wf.parentFolderId))) { hidden.push(wf); continue; }
    const entry = source.workflows.get(wf.id) ?? null;
    // An entry's test (true or false) wins over the name; with none, a test word in the name decides (4.4).
    const test = entry !== null && typeof entry.test === 'boolean' ? entry.test : matchers.some((re) => re.test(wf.name));
    const starter = wf.nodes.some(isStarter);
    // automations.json may set the role; else a starter of its own makes a main. null: a sub or an "other", decided below.
    const role = entry !== null && OVERRIDES.includes(entry.role) ? entry.role : starter ? 'main' : null;
    // Its own state, as a main or an "other" (4.4): not published is OFF, published and a test is TEST, else Live.
    const own = !wf.published ? 'off' : test ? 'test' : 'live';
    info.set(wf.id, { wf, entry, starter, role, own, links: [], unseenCalls: 0 });
  }

  // 2. Each shown workflow's links (4.3): its calling nodes, the calls added by hand, and its error workflow.
  for (const it of info.values()) {
    const unseen = new Set();
    let chosenWhileRunning = 0;
    const addLink = (target, role) => {
      if (!info.has(target)) unseen.add(target); // hidden, archived or gone: a workflow Project Brain cannot see (3.5)
      else if (!it.links.some((l) => l.target === target && l.role === role)) it.links.push(Object.freeze({ target, role }));
    };
    for (const node of it.wf.nodes) {
      if (node.disabled || !CALLERS.includes(node.type)) continue;
      // A known target is a link. Any other source, an expression or no target: a workflow chosen while it runs, which Project
      // Brain cannot see.
      const target = knownTarget(node);
      if (target !== null) addLink(target, 'sub');
      else chosenWhileRunning += 1;
    }
    if (it.entry !== null && Array.isArray(it.entry.calls)) for (const target of it.entry.calls) addLink(target, 'sub');
    if (it.wf.errorWorkflow !== null) addLink(it.wf.errorWorkflow, 'error');
    it.unseenCalls = unseen.size + chosenWhileRunning;
  }

  // 3. The tree under each main, up to 3 levels; a workflow already on the path is not followed again (a loop). Under a Live main a
  // published sub is Live with its own light, an unpublished one is choice A's amber (DD121, D48); under an Off or test main every
  // sub is the grey ring (4.4).
  let room = MAX_SUB_ROWS;
  let subRowsCapped = false; // DD141: the guard left a sub out, so the source shows amber too-many
  const placed = new Set();
  const placedLive = new Set();
  const walk = (id, path, live) => {
    if (path.length > MAX_LEVEL) return Object.freeze([]);
    const out = [];
    for (const { target, role } of info.get(id).links) {
      if (path.includes(target)) continue;
      const it = info.get(target);
      if (it.role === 'other') continue; // automations.json's role 'other': it shows in its own list, never as a sub
      if (room <= 0) { subRowsCapped = true; break; }
      room -= 1;
      placed.add(target);
      const kind = !live ? 'grey' : it.wf.published ? 'own' : 'unpublished';
      if (kind === 'own') placedLive.add(target);
      out.push(Object.freeze({ id: target, role, kind, subs: walk(target, [...path, target], live) }));
    }
    return Object.freeze(out);
  };
  const mains = [];
  for (const [id, it] of info) {
    if (it.role === 'main') mains.push(Object.freeze({ id, role: 'main', kind: it.own === 'live' ? 'own' : 'grey', subs: walk(id, [id], it.own === 'live') }));
  }
  // 4. "Other": neither a main nor under a shown main (also a role 'sub' that nothing shown calls, so it is never lost).
  const others = [];
  for (const [id, it] of info) {
    if (it.role !== 'main' && (it.role === 'other' || !placed.has(id))) {
      others.push(Object.freeze({ id, role: 'other', kind: it.own === 'live' ? 'own' : 'grey', subs: Object.freeze([]) }));
    }
  }

  // 5. Live for the model: Live once anywhere is Live (DD132); its copies under an Off or test main are drawn grey by finishTree.
  const live = new Set(placedLive);
  for (const top of [...mains, ...others]) if (top.kind === 'own') live.add(top.id);
  const modelInput = [...info].map(([id, it]) => Object.freeze({
    id,
    liveness: live.has(id) ? 'live' : it.own === 'test' ? 'test' : 'off',
    successRunsSaved: it.entry !== null && typeof it.entry.successRunsSaved === 'boolean' ? it.entry.successRunsSaved : null,
    saveDataSuccessExecution: it.wf.saveDataSuccessExecution,
  }));

  // 6. The triggerCount cross-check (DD130): published workflows only; the node rule's answer is kept either way.
  let triggerMismatches = 0;
  for (const it of info.values()) {
    if (it.wf.published && it.wf.triggerCount !== null && it.starter !== it.wf.triggerCount > 0) triggerMismatches += 1;
  }

  // 7. Shown workflows that only hidden ones call (DD140): what a hidden, not archived workflow calls or names as its error workflow,
  // and that no shown main places as a sub. Nothing is hidden by this: the list only tells Claude what to add to the hide list.
  const calledByHidden = new Set();
  for (const wf of hidden) {
    for (const node of wf.nodes) {
      const target = knownTarget(node);
      if (target !== null) calledByHidden.add(target);
    }
    const entry = source.workflows.get(wf.id) ?? null;
    if (entry !== null && Array.isArray(entry.calls)) for (const target of entry.calls) calledByHidden.add(target);
    if (wf.errorWorkflow !== null) calledByHidden.add(wf.errorWorkflow);
  }

  const tree = Object.freeze({
    source: source.id,
    client: source.client,
    shownIds: Object.freeze([...info.keys()]),
    liveIds: Object.freeze([...info.keys()].filter((id) => live.has(id))),
    workflows: Object.freeze(modelInput),
    triggerMismatches,
    calledOnlyByHidden: Object.freeze([...info.keys()].filter((id) => calledByHidden.has(id) && !placed.has(id))),
    subRowsCapped,
  });
  FACTS.set(tree, { info, mains: Object.freeze(mains), others: Object.freeze(others) });
  return tree;
}

const NO_RUN_WORDS = Object.freeze({ lastRun: null, runningNow: false, manyFailures: false, asOf: null });

/**
 * The finished lists of one source (see the top of this file), from its tree and model.js's rows (a Map from id to row, one per
 * shown workflow). Throws a TypeError with a fixed text only for a wrong call.
 */
function finishTree(tree, rows) {
  const facts = isObject(tree) ? FACTS.get(tree) : undefined;
  if (facts === undefined) throw new TypeError('finishTree: tree must come from buildTree');
  if (!(rows instanceof Map)) throw new TypeError('finishTree: rows must be the Map that modelRuns gave');
  const { info } = facts;
  const modelRow = (id) => {
    const row = rows.get(id);
    if (!isObject(row) || !LIGHT_RANK.has(row.light)) throw new TypeError('finishTree: each shown workflow needs its row');
    return row;
  };

  /**
   * The look of one place in the lists (4.4): the model's row, choice A's amber, or the grey ring. `greyState` is the grey word:
   * its own OFF or TEST, else its main's. `ownWhy` is its own reason only, null when its grey comes only from its main (DD139).
   */
  const lookOf = (node, greyState, ownWhy) => {
    const row = modelRow(node.id);
    if (node.kind === 'own') {
      return { light: row.light, state: row.state, why: null, lastRun: row.lastRun, runningNow: row.runningNow,
        manyFailures: row.manyFailures, asOf: row.asOf };
    }
    if (node.kind === 'unpublished') return { light: 'amber', state: NOT_PUBLISHED, why: 'unpublished', ...NO_RUN_WORDS, asOf: row.asOf };
    // The grey ring, never red (D41). An Off or test row keeps its own run words; a copy of a row that is Live elsewhere shows none
    // (DD132), so a Live failure never reads as part of an Off or test tree.
    if (row.light === 'grey') {
      return { light: 'grey', state: greyState, why: ownWhy, lastRun: row.lastRun, runningNow: row.runningNow, manyFailures: false, asOf: row.asOf };
    }
    return { light: 'grey', state: greyState, why: ownWhy, ...NO_RUN_WORDS };
  };

  /** One row and the rows below it. `mainOwn` is the state of the main at the top: 'live', 'off' or 'test'. */
  const rowOf = (node, mainOwn) => {
    const it = info.get(node.id);
    const subs = node.subs.map((child) => rowOf(child, mainOwn)).sort(compareRows);
    const below = [];
    const gather = (list) => { for (const r of list) { below.push(r); gather(r.subs); } };
    gather(subs);
    const distinct = (keep) => new Set(below.filter(keep).map((r) => r.id)).size;
    // A grey sub says OFF when it is not published itself, TEST when it is a test itself, else what its main is; its why is only
    // its own reason (DD139), so "Not published in n8n" is never said of a published sub under an Off main.
    const own = it.own !== 'live' ? it.own : null;
    const look = lookOf(node, own !== null ? own : mainOwn, own);
    return Object.freeze({
      id: node.id,
      name: it.wf.name,
      role: node.role,
      light: look.light,
      state: look.state,
      why: look.why,
      lastRun: look.lastRun,
      runningNow: look.runningNow,
      manyFailures: look.manyFailures,
      checkedAt: modelRow(node.id).checkedAt,
      asOf: look.asOf,
      unseenCalls: it.unseenCalls,
      subCount: distinct(() => true),
      subsFailed: distinct((r) => r.light === 'red'),
      subsNotPublished: distinct((r) => r.why === 'unpublished'),
      subs: Object.freeze(subs),
    });
  };

  /**
   * A main or "other" row. A Live main shows the worst light of itself and its subs at every level (DD112). A red sub makes it
   * FAILED (D40). Amber over its own green (DD138): CAN'T CHECK when a row below cannot be checked, else SUB NOT PUBLISHED, never
   * WORKING. A main whose own light is already amber or red keeps its own state. It keeps its own last-run words either way.
   */
  const topRow = (top) => {
    const row = rowOf(top, info.get(top.id).own);
    if (top.kind !== 'own') return row;
    let worst = row.light;
    let cantCheckBelow = false;
    const visit = (list) => {
      for (const r of list) {
        if (LIGHT_RANK.get(r.light) > LIGHT_RANK.get(worst)) worst = r.light;
        if (r.state === 'cant-check') cantCheckBelow = true;
        visit(r.subs);
      }
    };
    visit(row.subs);
    if (worst === row.light) return row;
    const state = worst === 'red' ? 'failed' : cantCheckBelow ? 'cant-check' : SUB_NOT_PUBLISHED;
    return Object.freeze({ ...row, light: worst, state });
  };

  const live = [];
  const other = [];
  const offOrTest = [];
  for (const top of facts.mains) (top.kind === 'own' ? live : offOrTest).push(topRow(top));
  for (const top of facts.others) (top.kind === 'own' ? other : offOrTest).push(topRow(top));
  for (const list of [live, other, offOrTest]) list.sort(compareRows);

  const notPublished = new Set();
  const visit = (list) => { for (const r of list) { if (r.why === 'unpublished') notPublished.add(r.id); visit(r.subs); } };
  for (const r of live) visit(r.subs);
  return Object.freeze({
    source: tree.source,
    client: tree.client,
    live: Object.freeze(live),
    other: Object.freeze(other),
    offOrTest: Object.freeze(offOrTest),
    counts: Object.freeze({
      live: live.length,
      other: other.length,
      offOrTest: offOrTest.length,
      red: [...live, ...other].filter((r) => r.light === 'red').length,
      notPublished: notPublished.size,
    }),
  });
}

module.exports = {
  MAX_LEVEL, MAX_SUB_ROWS, NOT_STARTERS, OTHER_STARTERS, CALLERS, ROLES, WHYS, NOT_PUBLISHED, SUB_NOT_PUBLISHED, TREE_STATES,
  keepWorkflow, isStarter, buildTree, finishTree,
};
