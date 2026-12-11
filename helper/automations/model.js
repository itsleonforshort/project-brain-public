'use strict';
// Runs to a light and words per workflow (design-automations-panel.md version 3: sections 4.4 and 4.5, the reads of 6.3, the
// rows of 3.3 and the amber of 3.5; DD103, DD104, DD125, DD126, DD132; PRD 3.0 D36, D41 and criterion 97; unit test U39).
//
// Pure: no file, no network, no environment value, no timer and no clock. The caller (the worker, task C7) gives `now` (ms since
// 1970, from its own clock) and the runs it read. The same input always gives the same answer, in any time zone, and in any
// order of the runs (the sort order of n8n's answer is not trusted, DD125).
//
// What it is given (of a run, only the fields that 6.3 keeps: id, workflowId, status, mode, startedAt, stoppedAt):
//   failures   { runs, capped, startedAfterAsked }: the runs of the two failure reads of 6.3 (status=error, status=crashed),
//              every workflow of one source together. `capped` is true when a read stopped at its page cap with pages left.
//              `startedAfterAsked` is true when the reads asked n8n for startedAfter, so the server kept them to 24 hours.
//   workflows  [{ id, liveness, successRunsSaved, saveDataSuccessExecution, lastRuns }], one per workflow to show:
//              liveness  'live', 'off' or 'test', decided by tree.js (design 4.4); 'off' and 'test' are the grey ring
//              successRunsSaved  the automations.json entry's value: true, false, or null when the entry does not set it
//              saveDataSuccessExecution  the workflow's own settings value as read (only 'none' matters, DD126)
//              lastRuns  the runs of its last-run read (workflowId=<id>&limit=10), or null when it was not read. Only a Live
//                        row uses it: an Off or test row gets no last-run read (6.3, DD132), so its lastRuns is ignored, whatever
//                        the caller gives
//
// What it gives: a Map from workflow id to a frozen row { id, light, state, lastRun, runningNow, manyFailures, checkedAt, asOf }.
// The row holds codes, never words: the words live in app/automations/strings.js (rule 17, the Humanizer may change them), and
// the worker posts rows and codes only (design 6.2). Each code and the design's word for it:
//   light         'green', 'red', 'amber', 'grey' (the --light-green, --light-red, --light-amber and --light-grey tokens of 3.4)
//   state         'working' WORKING, 'failed' FAILED, 'cant-check' CAN'T CHECK, 'off' OFF, 'test' TEST
//   lastRun       null: no last-run words
//                 { kind: 'time', at, failed }   "Today 7:02 AM" style, in local PC time (the page formats `at`). Live rows
//                                                only. `failed`: the last run failed. A red row whose last run worked must not
//                                                read as if that run failed (DD133's duty for the page)
//                 { kind: 'no-runs' }            "No runs yet" (Live rows only)
//                 { kind: 'no-saved-successes' } "No saved successful runs" (Live rows only)
//                 { kind: 'failed-lately', at }  "A run failed today 9:15 AM": Off or test rows only (DD132). `at` is the newest
//                                                readable time of its failed runs in the last 24 hours, from the failure reads.
//                                                Never "the last run failed": without a last-run read that is not known
//   runningNow    true: "running now"
//   manyFailures  true: "100 or more failed runs"
//   checkedAt     the `now` the row was made at
//   asOf          null, or (once asCantCheck made the row amber) the time its words are from
// No run id, mode, name or n8n text ever goes into a row.

const MINUTE_MS = 60 * 1000;
/** Failed = a failed run that started in the last 24 hours, or a failed newest finished run (D36). */
const WINDOW_MS = 24 * 60 * MINUTE_MS;
/** "100 or more failed runs" (6.3). */
const MANY_FAILURES = 100;

const LIGHTS = Object.freeze(['green', 'red', 'amber', 'grey']);
const STATES = Object.freeze(['working', 'failed', 'cant-check', 'off', 'test']);
const LAST_RUN_KINDS = Object.freeze(['time', 'no-runs', 'no-saved-successes', 'failed-lately']);
const LIVENESS = Object.freeze(['live', 'off', 'test']);
/** Failures (4.5). `canceled`, `unknown`, `success` and any status n8n may add later are finished and are not failures. */
const FAILURE_STATUSES = Object.freeze(['error', 'crashed']);
/** Not finished (4.5): the newest finished run decides, and the words add "running now". */
const UNFINISHED_STATUSES = Object.freeze(['running', 'waiting', 'new']);

const NO_RUNS = Object.freeze({ kind: 'no-runs' });
const NO_SAVED_SUCCESSES = Object.freeze({ kind: 'no-saved-successes' });

/** n8n's times: ISO 8601 with a date, a time and a zone. A time with no zone would be read in the PC's own zone, so it is refused. */
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_TIME_TEXT = 40;
/** Order inside a list (3.3): failed, then can't check, then working or off (the same rank), then by name. */
const LIGHT_ORDER = new Map([['red', 0], ['amber', 1], ['green', 2], ['grey', 2]]);
/** A fixed language, so the name order never depends on the PC's settings ("Phase 2" before "Phase 10"). */
const NAME_ORDER = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const statusOf = (run) => (typeof run.status === 'string' ? run.status : '');
const isFailure = (run) => FAILURE_STATUSES.includes(statusOf(run));
const isUnfinished = (run) => UNFINISHED_STATUSES.includes(statusOf(run));
/** On equal times a failure wins, then a run not finished, so no failure is hidden and the order of the list never matters. */
const tieRank = (run) => (isFailure(run) ? 2 : isUnfinished(run) ? 1 : 0);

function checkNow(now, who) {
  if (typeof now !== 'number' || !Number.isFinite(now)) throw new TypeError(`${who}: now must be a time in ms`);
}

/** An ISO time text in ms, or null when it is missing or cannot be read (a day that does not exist, no zone, not a text). */
function timeOf(text) {
  if (typeof text !== 'string' || text.length > MAX_TIME_TEXT) return null;
  const m = ISO_RE.exec(text);
  if (m === null) return null;
  const [y, mo, d, h, mi, s] = [1, 2, 3, 4, 5, 6].map((i) => Number(m[i] ?? 0));
  const ms = Number((m[7] ?? '').padEnd(3, '0').slice(0, 3));
  const day = new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms));
  // 31 Nov or 24:00 moves to another day, and a year below 100 to the 1900s: refused
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d
    || day.getUTCHours() !== h || day.getUTCMinutes() !== mi || day.getUTCSeconds() !== s) return null;
  let at = day.getTime();
  const zone = m[8];
  if (zone !== 'Z') {
    const zh = Number(zone.slice(1, 3));
    const zm = Number(zone.slice(4, 6));
    if (zh > 23 || zm > 59) return null;
    at -= (zone[0] === '+' ? 1 : -1) * (zh * 60 + zm) * MINUTE_MS;
  }
  return Number.isFinite(at) ? at : null;
}

/** A run's time (4.5): its startedAt, or its stoppedAt when it has no readable startedAt; null when it has neither. */
function runTime(run) {
  if (!isObject(run)) return null;
  const started = timeOf(run.startedAt);
  return started !== null ? started : timeOf(run.stoppedAt);
}

const inWindow = (at, now) => at !== null && at >= now - WINDOW_MS;

/** The startedAfter value of the two failure reads (6.3), so the window is set in one place: now minus 24 hours, ISO, UTC. */
function startedAfter(now) {
  checkNow(now, 'startedAfter');
  return new Date(now - WINDOW_MS).toISOString();
}

/** The run with the largest time, whatever the order of the list (DD125); runs with no time never count. { run, at } or null. */
function newestOf(runs) {
  let best = null;
  for (const run of runs) {
    const at = runTime(run);
    if (at === null) continue;
    if (best === null || at > best.at || (at === best.at && tieRank(run) > tieRank(best.run))) best = { run, at };
  }
  return best;
}

/**
 * The failed runs of the last 24 hours per workflow id, from the two failure reads: a Map from id to { count, newest }, the number
 * of different runs and the newest readable time among them (null when none of them has one). Each run's own status is checked
 * again (the reads ask for one status each, but the answer is not trusted). A run with a time counts only inside the window; a run
 * with neither time counts only when the server was asked for startedAfter (4.5), and never gives a time.
 */
function failuresByWorkflow(failures, now) {
  const serverKept = failures.startedAfterAsked === true;
  const seen = new Map();
  let noId = 0;
  for (const run of failures.runs) {
    if (!isObject(run) || !isFailure(run) || typeof run.workflowId !== 'string') continue;
    const at = runTime(run);
    if (at === null ? !serverKept : !inWindow(at, now)) continue;
    let one = seen.get(run.workflowId);
    if (one === undefined) seen.set(run.workflowId, (one = { keys: new Set(), newest: null }));
    const hasId = typeof run.id === 'string' || (typeof run.id === 'number' && Number.isFinite(run.id));
    one.keys.add(hasId ? `id:${run.id}` : `no-id:${noId++}`); // the same run in two pages counts once
    if (at !== null && (one.newest === null || at > one.newest)) one.newest = at;
  }
  return new Map([...seen].map(([id, one]) => [id, Object.freeze({ count: one.keys.size, newest: one.newest })]));
}

/** `failed` is failuresByWorkflow's { count, newest } for this workflow, or undefined when it has no failure in the window. */
function rowOf(wf, failed, now, capped) {
  if (wf.liveness !== 'live') {
    // Off or test, and every sub under an Off or test main: the grey ring, never red (DD104, D41). It gets no last-run read
    // (6.3, DD132), so lastRuns is ignored whatever the caller gives: no "No runs yet", no "No saved successful runs", never
    // running now, never "100 or more failed runs". Its only run words come from the failure reads: "a run failed" with the
    // newest readable time, or none. At the page cap that time is the newest one seen (acceptable: these rows are never red).
    const lastRun = failed !== undefined && failed.newest !== null ? Object.freeze({ kind: 'failed-lately', at: failed.newest }) : null;
    return Object.freeze({ id: wf.id, light: 'grey', state: wf.liveness, lastRun, runningNow: false, manyFailures: false, checkedAt: now, asOf: null });
  }
  const failureCount = failed === undefined ? 0 : failed.count;
  // DD126: the entry's false, or the workflow's own 'none'. An entry's true does not undo 'none': n8n then keeps no success.
  const savesSuccesses = wf.successRunsSaved !== false && wf.saveDataSuccessExecution !== 'none';
  const read = Array.isArray(wf.lastRuns) ? wf.lastRuns : null;
  // only its own runs: the read's workflowId filter is not trusted either
  const runs = read === null ? [] : read.filter((run) => isObject(run) && run.workflowId === wf.id);
  const newest = newestOf(runs);
  const runningNow = newest !== null && isUnfinished(newest.run);
  let lastRun = null;
  if (!savesSuccesses) lastRun = NO_SAVED_SUCCESSES; // a saved failed run's time is never shown as the last run
  else if (newest !== null) lastRun = Object.freeze({ kind: 'time', at: newest.at, failed: isFailure(newest.run) });
  else if (read !== null && read.length === 0 && failureCount === 0) lastRun = NO_RUNS;
  // Red (DD103): a failed run (error or crashed) that started in the last 24 hours, hand runs included (D41), from the failure
  // reads or the last-run read; or a failed newest finished run. Without saved successes the newest saved finished run may be
  // older than an unsaved success, so only the 24 hours decide (DD126).
  const failedLately = failureCount > 0 || runs.some((run) => isFailure(run) && inWindow(runTime(run), now));
  const newestFinished = savesSuccesses ? newestOf(runs.filter((run) => !isUnfinished(run))) : null;
  const red = failedLately || (newestFinished !== null && isFailure(newestFinished.run));
  // At the page cap (6.3) the counts are not complete; the words say so only where they are true: 100 or more seen.
  const manyFailures = capped && failureCount >= MANY_FAILURES;
  return Object.freeze({
    id: wf.id, light: red ? 'red' : 'green', state: red ? 'failed' : 'working', lastRun, runningNow, manyFailures, checkedAt: now, asOf: null,
  });
}

/**
 * The rows of one source: a Map from workflow id to its row (see the top of this file). Throws a TypeError with a fixed text
 * (no id, no name) only for a wrong call; any run, however odd, is read or skipped, never thrown on.
 */
function modelRuns({ now, failures, workflows } = {}) {
  checkNow(now, 'modelRuns');
  if (!isObject(failures) || !Array.isArray(failures.runs)) throw new TypeError('modelRuns: failures.runs must be a list');
  if (!Array.isArray(workflows)) throw new TypeError('modelRuns: workflows must be a list');
  const failed = failuresByWorkflow(failures, now);
  const capped = failures.capped === true;
  const rows = new Map();
  for (const wf of workflows) {
    if (!isObject(wf) || typeof wf.id !== 'string' || wf.id === '') throw new TypeError('modelRuns: each workflow needs an id');
    if (!LIVENESS.includes(wf.liveness)) throw new TypeError('modelRuns: liveness must be live, off or test');
    if (rows.has(wf.id)) throw new TypeError('modelRuns: a workflow is listed twice');
    rows.set(wf.id, rowOf(wf, failed.get(wf.id), now, capped));
  }
  return rows;
}

/**
 * A kept row when its source cannot be read now (3.5, criterion 105): it turns amber with CAN'T CHECK and keeps its last words
 * and the time they are from. Never red. A grey (Off or test) row stays as it is (D41). A row already amber keeps its state.
 */
function asCantCheck(row) {
  if (!isObject(row) || !LIGHT_ORDER.has(row.light)) throw new TypeError('asCantCheck: not a row');
  if (row.light === 'grey') return row;
  return Object.freeze({
    ...row,
    light: 'amber',
    state: row.light === 'amber' ? row.state : 'cant-check',
    asOf: typeof row.asOf === 'number' ? row.asOf : typeof row.checkedAt === 'number' ? row.checkedAt : null,
  });
}

/** Sorts finished rows that carry `light` and `name` (3.3): failed, can't check, then working or off, then by name, then by id. */
function compareRows(a, b) {
  const rank = (row) => (LIGHT_ORDER.has(row.light) ? LIGHT_ORDER.get(row.light) : LIGHT_ORDER.size);
  const text = (v) => (typeof v === 'string' ? v : '');
  return rank(a) - rank(b) || NAME_ORDER.compare(text(a.name), text(b.name))
    || (text(a.id) < text(b.id) ? -1 : text(a.id) > text(b.id) ? 1 : 0);
}

module.exports = {
  WINDOW_MS, MANY_FAILURES, LIGHTS, STATES, LAST_RUN_KINDS, LIVENESS, FAILURE_STATUSES, UNFINISHED_STATUSES,
  runTime, startedAfter, modelRuns, asCantCheck, compareRows,
};
