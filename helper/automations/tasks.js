'use strict';
// The Windows scheduled jobs of the Automations panel (design-automations-panel.md version 3.3: section 4.6, the paces of
// section 5, 6.1 and 6.2; DD105, DD106, DD127, DD133, DD148 to DD151; PRD 3.0 D35 and D46; unit test U42).
//
// It runs the fixed, read-only script tasks.ps1 with Windows PowerShell 5.1: one fixed command, an argument list, no shell,
// hidden, at most 15 s. It matches the jobs that script lists to automations.json's windowsTasks (job names) and
// windowsTaskPrefixes, maps each job's last result through the fixed table of 4.6, and reads the Acme Brain Daily Check's result
// note through files.js's capped read (at most 64 KB; only its state and its time are taken, the rest is never looked at).
// It starts nothing else, reads no environment value, writes nothing, keeps nothing between calls and sets no pace of its own:
// the reader (task C7) calls it at most once every 2 minutes, one call at a time (section 5). In a test start it refuses to
// run without a stand-in runner, so tasks.ps1 never runs in a test (rule 24).
//
// What checkTasks gives: a frozen { ok, reason, rows }.
//   ok      true when the jobs were read. False when they could not be: then each job named in windowsTasks gets a row with
//           result 'unreadable' (amber, or grey for a test entry), for a reader that has nothing kept; a prefix finds no job. A
//           reader that keeps job rows shows those instead, amber only on the second failed read in a row (DD152, reader-thread.js).
//   reason  null, or one of READ_REASONS: 'timeout' (over 15 s), 'bad-answer' (an answer it cannot read: not one job per JSON
//           line, a field of the wrong kind, a \/Date(...)\/ time, a byte above 0x7F after an optional leading UTF-8 byte order
//           mark, no job line at all while jobs or prefixes are listed (DD149), more than MAX_OUTPUT_BYTES), 'unreadable'
//           (PowerShell did not start, or ended with an error). The log line auto-tasks takes this code (6.7). No error text ever
//           crosses.
//   rows    frozen rows that hold codes, never words (DD133); the words live in app/automations/strings.js (rule 17):
//     kind          'task'
//     id            the job's folder and name; the reader turns it into an opaque key, as it does a workflow id
//     client        the client id of the entry or the prefix that matched
//     name          the job's name
//     light         'green', 'red', 'amber' or 'grey' (model.js's lights)
//     state         'working', 'failed', 'cant-check', 'off' or 'test' (model.js's states), or one of TASK_STATES (DD150):
//                   'not-run' (Windows read the job and chose not to run it: already-running or condition-not-met; amber) and
//                   'missing' (a job named in windowsTasks is not on this PC; amber, never red; a test entry stays grey 'test')
//     why           'off' (Windows has the job switched off, state 1), 'test' (its entry says "test": true), or null
//     result        one of RESULTS, from Windows' last result; null when the Daily Check's note decides the row
//     windowsCode   Windows' last result as an unsigned 32-bit number, only with result 'failed' (the page writes it as 0x...)
//     note          one of NOTE_CODES when the entry names a result note (kind brain-daily-check) and the note decided; else null
//     lastRun       { kind: 'time', at } | { kind: 'no-runs' } | null
//     runningNow    true when Windows says the job is running (state 4, or the last result 0x41301)
//     manyFailures  false (the shape of model.js's rows)
//     checkedAt     the `now` given
//     asOf          null (model.js's asCantCheck sets it when the reader keeps a row through a failed read)
// Each code and the design's words for it (4.6 and 3.5; for task C9):
//   result 'worked' (0x0) and 'ready' (0x41300)  the last run time, "Today 7:02 AM" style
//          'running' (0x41301)                  "running now"
//          'no-runs' (0x41303)                  "No runs yet". Windows' last run time is ignored.
//          'queued' (0x41325)                   "Waiting to start"
//          'already-running' (0x8004131F)       "Windows could not start it, because the last run was still going." Never "worked".
//          'condition-not-met' (0x80041324)     "Windows did not run it: one of its conditions was not met."
//          'stopped' (0x41306)                  "Stopped before it finished"
//          'failed' (any other code)            "Last run failed (Windows code 0x...)", with windowsCode
//          'unreadable'                         "Can't read the jobs on this PC right now."
//          'missing'                            "This job is not on this PC. It may have been removed or renamed. Ask Claude."
//   state  'not-run'                            "DID NOT RUN" (the working word: the Humanizer's final word must say the job did not
//                                                run this time, never WORKING or CAN'T CHECK), with its result's line above (DD150)
//          'missing'                            "NOT FOUND", with the line of the result 'missing' (DD150)
//   An amber row keeps its state through model.js's asCantCheck. A grey row (Off or test) keeps its result and last run and shows
//   the same run words as a Live one, in the grey look (DD151).
//   note   'worked'                             the note's time
//          'failed'                             the note says failed or unsafe (red)
//          'waiting'                            "Waiting for your approval"
//          'unreadable'                         "Can't read the Daily Check's result note."
//   Every job row says "On this PC", with no link (3.3).
const childProcess = require('node:child_process');
const path = require('node:path');
const { readCapped } = require('../files');
const { runTime, compareRows } = require('./model');

/** Windows PowerShell 5.1 by its full path (4.6): never a name looked up on the PATH. */
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const SCRIPT = path.join(__dirname, 'tasks.ps1');
/** The one command line of 4.6: these switches and the script, and no other argument. */
const ARGS = Object.freeze(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT]);
/** 15 s for PowerShell (section 5). */
const TIMEOUT_MS = 15 * 1000;
/** The most output read from the script (thousands of jobs); more ends it, and the read is 'bad-answer'. */
const MAX_OUTPUT_BYTES = 1024 * 1024;
/** The Daily Check's result note: one file, read whole, at most 64 KB (4.6). */
const NOTE_MAX_BYTES = 64 * 1024;
/** Hidden, no shell, the time limit and the output limit; the output is kept as bytes, so text that is not UTF-8 is refused. */
const RUN_OPTIONS = Object.freeze({
  windowsHide: true, shell: false, timeout: TIMEOUT_MS, killSignal: 'SIGTERM', maxBuffer: MAX_OUTPUT_BYTES, encoding: 'buffer',
});

const READ_REASONS = Object.freeze(['timeout', 'bad-answer', 'unreadable']);
const RESULTS = Object.freeze(['worked', 'ready', 'running', 'no-runs', 'queued', 'already-running', 'condition-not-met', 'stopped', 'failed',
  'unreadable', 'missing']);
const NOTE_CODES = Object.freeze(['worked', 'failed', 'waiting', 'unreadable']);
/** The fixed table of 4.6 (Integrator Q10), matched on the unsigned 32-bit number: [code, result, light]. Any other code is 'failed', red. */
const RESULT_TABLE = Object.freeze([
  Object.freeze([0x0, 'worked', 'green']),
  Object.freeze([0x41300, 'ready', 'green']),
  Object.freeze([0x41301, 'running', 'green']),
  Object.freeze([0x41303, 'no-runs', 'green']),
  Object.freeze([0x41325, 'queued', 'green']),
  Object.freeze([0x8004131f, 'already-running', 'amber']),
  Object.freeze([0x80041324, 'condition-not-met', 'amber']),
  Object.freeze([0x41306, 'stopped', 'red']),
]);
const RESULT_OF_CODE = new Map(RESULT_TABLE.map(([code, result, light]) => [code, { result, light }]));
/** Task Scheduler's states (Integrator Q10): 0 unknown, 1 disabled, 2 queued, 3 ready, 4 running. */
const STATE_DISABLED = 1;
const STATE_RUNNING = 4;
const STATE_OF_LIGHT = Object.freeze({ green: 'working', red: 'failed', amber: 'cant-check' });
/** The states tasks.js adds to model.js's STATES (DD150, as tree.js's TREE_STATES); model.js's STATES does not change. */
const NOT_RUN = 'not-run';
const MISSING = 'missing';
const TASK_STATES = Object.freeze([NOT_RUN, MISSING]);
/** The two amber results of 4.6: Windows read the job and chose not to run it this time (DD150). */
const NOT_RUN_RESULTS = Object.freeze(['already-running', 'condition-not-met']);
const NOTE_LIGHT = Object.freeze({ worked: 'green', waiting: 'green', failed: 'red', unreadable: 'amber' });

const JOB_KEYS = Object.freeze(['path', 'name', 'state', 'lastRunTime', 'lastResult', 'nextRunTime']);
const MAX_TEXT = 1000;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
/** tasks.ps1 prints only ASCII (every other character as \uXXXX): a character above 0x7F means its escape failed (DD149). */
const NOT_ASCII_RE = /[^\u0000-\u007f]/;
const INT32_MIN = -0x80000000;
const UINT32_MAX = 0xffffffff;
const DECODER = new TextDecoder('utf-8', { fatal: true }); // a byte order mark is dropped; bytes that are not UTF-8 throw
const NO_RUNS = Object.freeze({ kind: 'no-runs' });
const BAD_ANSWER = Object.freeze({ ok: false, reason: 'bad-answer' });
const NOTE_UNREADABLE = Object.freeze({ note: 'unreadable', at: null });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.length >= 1 && v.length <= MAX_TEXT && !CONTROL_RE.test(v);
/** An ISO time with a zone, in ms, through model.js's one reader of times (DD136); anything else is null. */
const timeOf = (text) => runTime({ startedAt: text });
const timeRun = (at) => (at === null ? null : Object.freeze({ kind: 'time', at }));
/** Jobs in Windows' own folder, \Microsoft\ and below, never match (4.6). */
const isMicrosoft = (folder) => folder.toLowerCase().startsWith('\\microsoft\\');
/** The number of bytes PowerShell wrote to stderr (bytes with encoding 'buffer'; a stand-in may give text or nothing). Never the text. */
const byteCount = (v) => (v instanceof Uint8Array ? v.length : typeof v === 'string' ? Buffer.byteLength(v, 'utf8') : 0);

/**
 * Runs tasks.ps1 once: the fixed command of 4.6, an argument list, never a shell. Resolves { ok: true, output, stderrBytes } (the
 * bytes it printed, and how many bytes it wrote to stderr: a number only, never the text, for the proof line of P42, DD149) or
 * { ok: false, reason } with a code of READ_REASONS, never an error's text. Never rejects. `execFile` is for tests: a
 * stand-in for child_process.execFile, so a unit test never starts PowerShell.
 */
function runScript({ execFile = childProcess.execFile } = {}) {
  if (typeof execFile !== 'function') throw new TypeError('runScript: execFile must be a function');
  return new Promise((resolve) => {
    let child;
    try {
      child = execFile(POWERSHELL, [...ARGS], { ...RUN_OPTIONS }, (err, stdout, stderr) => {
        if (!err) resolve({ ok: true, output: stdout, stderrBytes: byteCount(stderr) });
        else resolve({ ok: false, reason: reasonOf(err) });
      });
    } catch {
      resolve({ ok: false, reason: 'unreadable' });
      return;
    }
    // Windows PowerShell can wait for its input to end before it ends: it is given none. A pipe already closed changes nothing.
    try {
      if (child && child.stdin) {
        child.stdin.on('error', () => {});
        child.stdin.end();
      }
    } catch { /* the child has ended already */ }
  });
}

/** A failed run as a code: too much output is an answer it cannot read, the time limit ended it, or it did not start or failed. */
function reasonOf(err) {
  if (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'bad-answer';
  if (err && err.killed === true) return 'timeout';
  return 'unreadable';
}

/** A time field of a job: null stays null, an ISO time with a zone is read; anything else (a \/Date(...)\/ text, a number) is undefined. */
function timeField(v) {
  if (v === null) return null;
  const at = timeOf(v);
  return at === null ? undefined : at;
}

/** One printed line, already parsed, as a frozen job; null when it is not exactly the six fields of tasks.ps1, each of its kind. */
function jobOf(obj) {
  if (!isObject(obj)) return null;
  const keys = Object.keys(obj);
  if (keys.length !== JOB_KEYS.length || !JOB_KEYS.every((k) => Object.hasOwn(obj, k))) return null;
  const { path: folder, name, state, lastResult } = obj;
  if (!isText(folder) || !folder.startsWith('\\') || !folder.endsWith('\\')) return null;
  if (!isText(name) || name.includes('\\')) return null;
  if (!Number.isInteger(state) || state < 0 || state > 4) return null;
  if (lastResult !== null && !(Number.isInteger(lastResult) && lastResult >= INT32_MIN && lastResult <= UINT32_MAX)) return null;
  const lastRunAt = timeField(obj.lastRunTime);
  const nextRunAt = timeField(obj.nextRunTime);
  if (lastRunAt === undefined || nextRunAt === undefined) return null;
  // a negative number from PowerShell is the same 32 bits read as signed: matched as unsigned (4.6)
  return Object.freeze({ id: folder + name, path: folder, name, state, lastRunAt, lastResult: lastResult === null ? null : lastResult >>> 0, nextRunAt });
}

/**
 * Reads what tasks.ps1 printed (bytes or text): one JSON object per line, blank lines skipped. Gives { ok: true, jobs } with every
 * job it printed, or BAD_ANSWER ({ ok: false, reason: 'bad-answer' }) when any line is not a job, a job comes twice, the bytes are
 * not UTF-8, or a byte is above 0x7F after an optional leading UTF-8 byte order mark (a character above 0x7F in a text: DD149).
 * Empty output is read as no jobs (for tools/automations-report.js); checkTasks refuses it. Nothing of the text comes back in a
 * refusal.
 */
function parseJobs(output) {
  let text;
  if (typeof output === 'string') text = output.charCodeAt(0) === 0xfeff ? output.slice(1) : output;
  else if (output instanceof Uint8Array) {
    try { text = DECODER.decode(output); } catch { return BAD_ANSWER; }
  } else return BAD_ANSWER;
  if (NOT_ASCII_RE.test(text)) return BAD_ANSWER; // DD149: the script's escape to \uXXXX failed, so no name can be trusted
  const jobs = [];
  const ids = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    let obj;
    try { obj = JSON.parse(line); } catch { return BAD_ANSWER; }
    const job = jobOf(obj);
    if (job === null || ids.has(job.id)) return BAD_ANSWER;
    ids.add(job.id);
    jobs.push(job);
  }
  return Object.freeze({ ok: true, jobs: Object.freeze(jobs) });
}

/** The jobs automations.json may list: every job outside \Microsoft\ (for tools/automations-report.js --tasks). */
function candidates(jobs) {
  return jobs.filter((job) => !isMicrosoft(job.path));
}

/** Windows' last result (a 32-bit number, signed or not, or null) through the table of 4.6: { result, light, windowsCode }. */
function resultOf(lastResult) {
  if (lastResult === null) return { result: 'unreadable', light: 'amber', windowsCode: null };
  if (!Number.isInteger(lastResult) || lastResult < INT32_MIN || lastResult > UINT32_MAX) throw new TypeError('resultOf: not a 32-bit number');
  const code = lastResult >>> 0;
  const known = RESULT_OF_CODE.get(code);
  if (known !== undefined) return { result: known.result, light: known.light, windowsCode: null };
  return { result: 'failed', light: 'red', windowsCode: code };
}

/**
 * The entry a job matches, or null. Windows' own folder never matches. A name in windowsTasks wins; otherwise the longest prefix of
 * windowsTaskPrefixes. Both ignore case, as Windows does for job names (config.js refuses two names or prefixes that differ only by case).
 */
function entryOf(job, config) {
  if (isMicrosoft(job.path)) return null;
  const lower = job.name.toLowerCase();
  const named = config.windowsTasks.find((t) => t.name.toLowerCase() === lower);
  if (named !== undefined) return named;
  let best = null;
  for (const p of config.windowsTaskPrefixes) {
    if (lower.startsWith(p.prefix.toLowerCase()) && (best === null || p.prefix.length > best.prefix.length)) best = p;
  }
  return best === null ? null : { name: null, client: best.client, test: null, resultFile: null };
}

/**
 * The Daily Check's result note (4.6, D46): only `state` and `endedAt` (or `startedAt`) are taken. `failed` and `unsafe` are
 * 'failed'; `waiting` is 'waiting'; any other state is 'worked'. A note that is missing, too big, not JSON, with no state or with
 * no readable time is 'unreadable'. Gives { note, at }.
 */
async function readNote(file, read) {
  let bytes;
  try { bytes = await read(file, { limit: NOTE_MAX_BYTES }); } catch { return NOTE_UNREADABLE; }
  if (!(bytes instanceof Uint8Array) || bytes.length > NOTE_MAX_BYTES) return NOTE_UNREADABLE;
  let obj;
  try { obj = JSON.parse(DECODER.decode(bytes)); } catch { return NOTE_UNREADABLE; }
  if (!isObject(obj)) return NOTE_UNREADABLE;
  const state = Object.hasOwn(obj, 'state') ? obj.state : null;
  const at = (Object.hasOwn(obj, 'endedAt') ? timeOf(obj.endedAt) : null) ?? (Object.hasOwn(obj, 'startedAt') ? timeOf(obj.startedAt) : null);
  if (typeof state !== 'string' || state === '' || at === null) return NOTE_UNREADABLE;
  const s = state.toLowerCase();
  return Object.freeze({ note: s === 'failed' || s === 'unsafe' ? 'failed' : s === 'waiting' ? 'waiting' : 'worked', at });
}

function row(fields) {
  return Object.freeze({
    kind: 'task', id: fields.id, client: fields.client, name: fields.name, light: fields.light, state: fields.state, why: fields.why,
    result: fields.result, windowsCode: fields.windowsCode, note: fields.note, lastRun: fields.lastRun, runningNow: fields.runningNow,
    manyFailures: false, checkedAt: fields.checkedAt, asOf: null,
  });
}

/**
 * A job's row: the table of 4.6, then the note when one decided (`noted`), then grey for Off (state 1) or a test entry. The two
 * amber results Windows chose not to run get the state 'not-run' (DD150); a note that decides gives its own light's state.
 */
function jobRow(job, entry, now, noted) {
  const r = resultOf(job.lastResult);
  const off = job.state === STATE_DISABLED;
  const test = !off && entry.test === true;
  let { result, light, windowsCode } = r;
  let lastRun = result === 'no-runs' ? NO_RUNS : result === 'unreadable' ? null : timeRun(job.lastRunAt);
  let note = null;
  if (noted !== null) {
    // the note is the job's real result: Windows reports 0x0 even when the check failed (4.6, D46)
    ({ note } = noted);
    light = NOTE_LIGHT[note];
    result = null;
    windowsCode = null;
    lastRun = timeRun(noted.at);
  }
  return row({
    id: job.id, client: entry.client, name: job.name,
    light: off || test ? 'grey' : light,
    state: off ? 'off' : test ? 'test' : NOT_RUN_RESULTS.includes(result) ? NOT_RUN : STATE_OF_LIGHT[light],
    why: off ? 'off' : test ? 'test' : null,
    result, windowsCode, note, lastRun, runningNow: job.state === STATE_RUNNING || r.result === 'running', checkedAt: now,
  });
}

/**
 * A row for a job named in windowsTasks with nothing read for it: 'unreadable' (the read failed; state cant-check) or 'missing' (no
 * such job on this PC; state 'missing', DD150). Amber, or grey with the state 'test' for a test entry.
 */
function namedRow(entry, result, now) {
  const test = entry.test === true;
  return row({
    id: `\\${entry.name}`, client: entry.client, name: entry.name, light: test ? 'grey' : 'amber', state: test ? 'test' : result === MISSING ? MISSING : 'cant-check',
    why: test ? 'test' : null, result, windowsCode: null, note: null, lastRun: null, runningNow: false, checkedAt: now,
  });
}

function answer(ok, reason, rows) {
  return Object.freeze({ ok, reason, rows: Object.freeze(rows.sort(compareRows)) });
}

/** The checked automations config (config.js's answer): two lists of entries with text names and clients. */
function isChecked(config) {
  return isObject(config) && Array.isArray(config.windowsTasks) && Array.isArray(config.windowsTaskPrefixes)
    && config.windowsTasks.every((t) => isObject(t) && typeof t.name === 'string' && typeof t.client === 'string')
    && config.windowsTaskPrefixes.every((p) => isObject(p) && typeof p.prefix === 'string' && typeof p.client === 'string');
}

/**
 * One check of the Windows jobs. `config` is config.js's checked config, `now` the reader's clock (ms), `testStart` true or false.
 * `run` is a stand-in for runScript (required in a test start), `read` one for files.js's readCapped. Gives { ok, reason, rows }
 * (see the top of this file). With no job listed and no prefix it runs nothing. A read with no job line at all is 'bad-answer'
 * (DD149: the script printed nothing, so a failure to list the jobs never passes as "no job matches"). A wrong call throws a TypeError
 * with a fixed text.
 */
async function checkTasks({ config, now, testStart, run, read = readCapped } = {}) {
  if (typeof testStart !== 'boolean') throw new TypeError('checkTasks: testStart must be true or false');
  if (testStart && typeof run !== 'function') throw new TypeError('checkTasks: a test start must give a stand-in run, so tasks.ps1 never runs in a test');
  const runner = run === undefined ? runScript : run;
  if (typeof runner !== 'function' || typeof read !== 'function') throw new TypeError('checkTasks: run and read must be functions');
  if (!isChecked(config)) throw new TypeError('checkTasks: config must be the checked automations config');
  if (typeof now !== 'number' || !Number.isFinite(now)) throw new TypeError('checkTasks: now must be a time in ms');
  const named = config.windowsTasks;
  if (named.length === 0 && config.windowsTaskPrefixes.length === 0) return answer(true, null, []);
  let out;
  try { out = await runner(); } catch { out = null; }
  if (!isObject(out) || out.ok !== true) {
    const reason = isObject(out) && READ_REASONS.includes(out.reason) ? out.reason : 'unreadable';
    return answer(false, reason, named.map((t) => namedRow(t, 'unreadable', now)));
  }
  const parsed = parseJobs(out.output);
  if (!parsed.ok) return answer(false, parsed.reason, named.map((t) => namedRow(t, 'unreadable', now)));
  // jobs or prefixes are listed here: no job line at all is an answer it cannot read (DD149)
  if (parsed.jobs.length === 0) return answer(false, 'bad-answer', named.map((t) => namedRow(t, 'unreadable', now)));
  const rows = [];
  const found = new Set();
  for (const job of parsed.jobs) {
    const entry = entryOf(job, config);
    if (entry === null) continue; // an unlisted job, or one in Windows' own folder: never shown
    found.add(entry);
    const grey = job.state === STATE_DISABLED || entry.test === true;
    // the note is read only when it can decide the row: a Live job whose Windows result is not red (the job did start)
    const wantsNote = entry.resultFile !== null && entry.resultFile.kind === 'brain-daily-check' && !grey && resultOf(job.lastResult).light !== 'red';
    rows.push(jobRow(job, entry, now, wantsNote ? await readNote(entry.resultFile.path, read) : null));
  }
  for (const t of named) if (!found.has(t)) rows.push(namedRow(t, MISSING, now));
  return answer(true, null, rows);
}

module.exports = {
  POWERSHELL, SCRIPT, ARGS, RUN_OPTIONS, TIMEOUT_MS, MAX_OUTPUT_BYTES, NOTE_MAX_BYTES, READ_REASONS, RESULTS, NOTE_CODES, RESULT_TABLE,
  TASK_STATES, runScript, parseJobs, candidates, resultOf, checkTasks,
};
