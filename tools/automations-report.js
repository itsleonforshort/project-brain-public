'use strict';
// Claude's report for the Automations panel (design-automations-panel.md version 3.6: sections 4.2, 4.3, 4.6, 6.1 and 6.3, probes P42
// and P43 of 9.4; tasks C6, C7c and C11a; DD140, DD145, DD149, DD160). Claude and the Tester only: the helper and the pages never load
// it (rule 13). No test runs it as a program (rule 24): the unit tests call its `main` with a stand-in runner, or with stand-in n8n
// servers on 127.0.0.1, a scratch home holding made-up keys and a scratch data folder. It writes nothing, anywhere.
//
// Four modes, run from C:\PROJECT BRAIN with node (never through npm):
//
//   node tools/automations-report.js --config [file]
//     The local check (DD160). It reads automations.json from the helper's data folder (or the .json file named) through files.js's
//     capped read, checks it with config.js exactly as the helper does, and prints "ok", or the reason code and its place, for
//     example "paces at n8n[1].paces", never a value. No key is read, nothing goes online, nothing is written, so it needs no yes:
//     Claude runs it after every edit of the real file, before telling Leon the edit is done. Exit 0 ok, 1 not.
//
//   node tools/automations-report.js --unsorted
//     For Claude, to build the hide list (4.2, DD113, DD140). It reads real n8n: only with Leon's yes. Per source, the workflow list
//     (the reader's own pages), then counts and, by id and name: the shown workflows made on or after excludeChangedAt (unsorted), the
//     shown workflows that only hidden ones call (tree.js's calledOnlyByHidden), and, on a source with folders, each folder that holds
//     shown workflows: its name from one single-workflow read (net.js's toolSingleWorkflow, set only here, U6), how many shown
//     workflows it holds, and the folder above it when n8n says (a folder inside a hidden folder must be listed too). These folders
//     are the candidates whose owner Claude has to decide. Names are printed only here: the output is for Claude, never stored.
//
//   node tools/automations-report.js --check
//     Probe P43 (9.4). It reads real n8n: only with Leon's yes. Per source, the reader's whole check (the list, the two failure
//     reads, one last-run read per Live workflow), and it prints only: reached or the reason code; the numbers of workflows, mains,
//     subs, unpublished subs under Live mains, hidden workflows and red rows; the triggerCount mismatches; how many workflows only
//     hidden ones call; whether any workflow is unsorted; the requests used and the month's count. No name, no address, no key.
//     Exit 0 when every source was reached, 1 when not.
//
//   node tools/automations-report.js --tasks
//     Probe P42 (= T7), run once by the Tester (DD149). It runs helper/automations/tasks.ps1 once, read only, through tasks.js's own
//     runner (the exact command, options and 15 s limit the helper uses), reads the answer with tasks.js's own parseJobs, and prints:
//       1. one proof line, counts and codes only: read or not (with the reason code), the time taken, the bytes PowerShell wrote to
//          stderr, the lines and how many of them each read as one job, every byte ASCII or not (a leading UTF-8 byte order mark is
//          allowed), the jobs read, the \u escapes of characters above 0x7F, the jobs with unreadable details (a null result) and
//          the null times;
//       2. only when read: each job outside \Microsoft\ whose name starts with NAME_PREFIX (case ignored, as tasks.js matches), as
//          "<name>, found, <result code>". Task C11 writes windowsTasks and windowsTaskPrefixes from them, and never runs --tasks.
//     No other job name, no folder, no time and no text of the answer is ever printed. Exit 0 when read, 1 when not, 2 on a wrong
//     word. P42 passes on exit 0 with "stderr 0 bytes", "every line read yes" and "every byte ASCII yes".
//
// The two n8n modes read the keys named in automations.json from Claude's settings through keys.js (as the reader's worker does), send
// only net.js's GETs (panel reads: background false), and open the request counter read-only (DD145): it reads the counts file, obeys
// `stopped`, counts in memory and never writes, so the tool's own requests are printed as "N requests used, not added to the month's
// count". The real files (the helper's data folder, Claude's settings, the real n8n) are reached only when this file runs as the
// program: a call of main() from a test must give testStart: true with a scratch home and a scratch data folder, or it throws before
// any file is read. It prints codes, counts, ids and (only --unsorted) workflow and folder names: never an environment value, a key,
// an address or a file's content.
const os = require('node:os');
const path = require('node:path');
const T = require('../helper/automations/tasks');
const C = require('../helper/automations/config');
const W = require('../helper/automations/reader-worker');
const { readCapped } = require('../helper/files');
const { createKeyReader } = require('../helper/automations/keys');
const { createNet, LIST_PATH, RUNS_PATH } = require('../helper/automations/net');
const { openBudget } = require('../helper/automations/budget');
const { keepWorkflow, buildTree, finishTree } = require('../helper/automations/tree');
const { modelRuns, startedAfter } = require('../helper/automations/model');

const USAGE = [
  'Usage, from C:\\PROJECT BRAIN, with node:',
  '  node tools/automations-report.js --config [file]   checks automations.json, local only; run it after every edit of the real file',
  '  node tools/automations-report.js --unsorted        lists new and unsorted workflows for the hide list (reads n8n: Leon\'s yes first)',
  '  node tools/automations-report.js --check           probe P43: counts and codes per source (reads n8n: Leon\'s yes first)',
  '  node tools/automations-report.js --tasks           probe P42: the Windows jobs, read only (it ran once; never again)',
].join('\n');
/** The one name prefix the report shows (9.4 P42). It lives only here, in tools/: the helper's code names no client. */
const NAME_PREFIX = 'Acme Brain - ';
/** A backslash and "u" with four hex digits, or a backslash and any one character, so an escaped backslash never starts an escape. */
const ESCAPE_RE = /\\(?:u([0-9a-fA-F]{4})|[\s\S])/g;
const CONFIG_FILE = 'automations.json';
/** The codes of --config's own, besides config.js's REASONS: no file, a file that could not be read, a named file it will not read. */
const FILE_REASONS = Object.freeze(['missing', 'unreadable', 'not-allowed']);
const FAILURE_STATUSES = Object.freeze(['error', 'crashed']);
/** The fields of a run that are kept (6.3), as in the reader's worker, and only when their value is plain text, a number or null. */
const RUN_FIELDS = Object.freeze(['id', 'workflowId', 'status', 'mode', 'startedAt', 'stoppedAt']);
const NAME_MAX = 200;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const plainValue = (v) => v === null || (typeof v === 'string' && v.length <= 200) || (typeof v === 'number' && Number.isFinite(v));
/** A name or id from n8n as one printable line: control characters become spaces, at most 200 characters. */
const clean = (v) => (typeof v === 'string' && v !== '' ? v.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, NAME_MAX) : '(no name)');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** The helper's data folder under a home, as helper/secret.js's dataDirFor makes it (U42 (C11a) checks the two agree). */
const dataDirOf = (home) => path.join(home, 'AppData', 'Local', 'ProjectBrain');

/** A source's read that ends early with a code. Only the code is ever printed. */
class Ended {
  constructor(code) { this.code = code; }
}
const codeOf = (err) => (err instanceof Ended ? err.code : 'bad-answer'); // anything else is a coding fault: a code, never its text

// ---- --tasks (probe P42) ---------------------------------------------------------------------------------------------------------

/** The output as bytes (runScript gives bytes; a stand-in may give text), or null when there is none. */
function bytesOf(output) {
  if (output instanceof Uint8Array) return Buffer.from(output.buffer, output.byteOffset, output.byteLength);
  if (typeof output === 'string') return Buffer.from(output, 'utf8');
  return null;
}

/**
 * The counts of the proof line, from the bytes PowerShell printed: the lines (blank ones skipped), the lines that each read as one job
 * through tasks.js's parseJobs, the bytes above 0x7F after an optional leading byte order mark, the \u escapes of characters above
 * 0x7F, and, over the lines read, the null results and the null last and next run times. Counts only: no text comes back.
 */
function countsOf(bytes) {
  const start = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  let high = 0;
  for (let i = start; i < bytes.length; i++) if (bytes[i] > 0x7f) high += 1;
  const text = bytes.subarray(start).toString('utf8'); // for counting only; tasks.js's own read refuses what is not UTF-8
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const jobs = [];
  for (const l of lines) {
    const p = T.parseJobs(l);
    if (p.ok && p.jobs.length === 1) jobs.push(p.jobs[0]);
  }
  let escapes = 0;
  for (const m of text.matchAll(ESCAPE_RE)) if (m[1] !== undefined && parseInt(m[1], 16) > 0x7f) escapes += 1;
  return Object.freeze({
    lines: lines.length, linesRead: jobs.length, high, escapes,
    nullResults: jobs.filter((j) => j.lastResult === null).length,
    nullLast: jobs.filter((j) => j.lastRunAt === null).length,
    nullNext: jobs.filter((j) => j.nextRunAt === null).length,
  });
}

/** The proof line (9.4 P42): counts and codes only. `parsed` is tasks.js's reading of the output, `out` the runner's answer. */
function proofLine(out, parsed, ms) {
  const head = `P42 proof: read ${parsed.ok ? 'yes' : `no (${parsed.reason})`} in ${ms} ms`;
  const stderr = out && out.ok === true && Number.isSafeInteger(out.stderrBytes) && out.stderrBytes >= 0 ? `stderr ${out.stderrBytes} bytes` : 'stderr not known';
  const bytes = out && out.ok === true ? bytesOf(out.output) : null;
  if (bytes === null) return `${head}; ${stderr}; no output`;
  const c = countsOf(bytes);
  return [
    head, stderr,
    `lines ${c.lines}, read ${c.linesRead}, every line read ${c.linesRead === c.lines ? 'yes' : 'no'}`,
    `every byte ASCII ${c.high === 0 ? 'yes' : `no (${c.high} bytes above 0x7F)`}`,
    `jobs read ${parsed.ok ? parsed.jobs.length : 0}`,
    `\\u escapes above 0x7F ${c.escapes}`,
    `jobs with unreadable details ${c.nullResults}`,
    `null times ${c.nullLast + c.nullNext} (last run ${c.nullLast}, next run ${c.nullNext})`,
  ].join('; ');
}

async function tasksReport({ run, print, clock }) {
  const started = clock();
  let out;
  try { out = await run(); } catch { out = null; }
  const ms = clock() - started;
  const parsed = out && out.ok === true ? T.parseJobs(out.output) : { ok: false, reason: out && T.READ_REASONS.includes(out.reason) ? out.reason : 'unreadable' };
  print(proofLine(out, parsed, ms));
  if (!parsed.ok) return 1;
  const prefix = NAME_PREFIX.toLowerCase();
  for (const job of T.candidates(parsed.jobs)) {
    if (job.name.toLowerCase().startsWith(prefix)) print(`${job.name}, found, ${T.resultOf(job.lastResult).result}`);
  }
  return 0;
}

// ---- where the files are, and --config (DD160) -----------------------------------------------------------------------------------

/**
 * Where the n8n modes, and --config with no file, read. The real files only when this file runs as the program (`real: true`, which
 * only its last lines pass, with nothing else); otherwise a test start's scratch home and scratch data folder. Anything else is a
 * wrong call: a TypeError before any file is read, so a test can never reach the real data folder, Claude's settings or a real n8n.
 */
function placeOf(deps) {
  const { real, testStart, home, dataDir, ngrokStandinPorts, timeoutMs, now } = deps;
  const hooks = [testStart, home, dataDir, ngrokStandinPorts, timeoutMs, now];
  if (real === true && hooks.every((v) => v === undefined)) {
    const h = os.homedir(); // the helper's own home (server.js): its data folder and Claude's settings under it
    return { testStart: false, home: h, dataDir: dataDirOf(h), now: Date.now };
  }
  if (real === undefined && testStart === true && typeof home === 'string' && path.isAbsolute(home) && typeof dataDir === 'string'
    && path.isAbsolute(dataDir) && (now === undefined || typeof now === 'function')) {
    return { testStart: true, home, dataDir, ngrokStandinPorts, timeoutMs, now: now || Date.now };
  }
  throw new TypeError('automations-report: the real files only when it runs as the program; a test gives testStart: true, a scratch home and a scratch data folder');
}

/** config.js's options, as the reader passes them (reader-thread.js): the kind of start, the Claude folders, a test's ngrok ports. */
function parseOptions(testStart, home, ngrokStandinPorts) {
  return {
    testStart,
    claudeFolders: [...new Set([path.join(home, '.claude'), path.join(os.homedir(), '.claude')])],
    ...(testStart && ngrokStandinPorts !== undefined ? { ngrokStandinPorts } : {}),
  };
}

/** The file through the capped read and config.js: { ok: true, config } or { ok: false, reason, where }. Never a value of the file. */
async function readConfig(file, options) {
  let bytes;
  try {
    bytes = await readCapped(file, { limit: C.MAX_CONFIG_BYTES });
  } catch (err) {
    const code = err && err.code;
    const reason = code === 'ENOENT' ? 'missing' : code === 'TOOBIG' ? 'too-big' : code === 'NOTAFILE' ? 'broken' : 'unreadable';
    return { ok: false, reason, where: '(file)' };
  }
  return C.parseAutomationsConfig(bytes, options);
}
const configLine = (r) => (r.ok ? 'ok' : `${r.reason} at ${r.where}`);

/** A named file is read only when it is a .json file outside every .claude folder (Claude's settings are read only by keys.js). */
function namedFileRefused(file) {
  if (typeof file !== 'string' || file === '' || /[\u0000-\u001f]/.test(file) || !/\.json$/i.test(file)) return true;
  return path.resolve(file).split(/[\\/]+/).some((part) => part.toLowerCase() === '.claude');
}

async function configReport(file, deps, print) {
  let r;
  if (file === undefined) {
    const place = placeOf(deps);
    r = await readConfig(path.join(place.dataDir, CONFIG_FILE), parseOptions(place.testStart, place.home, place.ngrokStandinPorts));
  } else if (namedFileRefused(file)) {
    r = { ok: false, reason: 'not-allowed', where: '(file)' };
  } else {
    const testStart = deps.testStart === true; // a named file is checked as for the real helper unless a test says otherwise
    r = await readConfig(path.resolve(file), parseOptions(testStart, os.homedir(), deps.ngrokStandinPorts));
  }
  print(configLine(r));
  return r.ok ? 0 : 1;
}

// ---- the n8n modes: --unsorted and --check (P43) ---------------------------------------------------------------------------------

/** Only 6.3's fields of a run, each a plain value. */
function keptRun(run) {
  const out = {};
  for (const k of RUN_FIELDS) if (Object.hasOwn(run, k) && plainValue(run[k])) out[k] = run[k];
  return out;
}
const nextCursor = (body) => (typeof body.nextCursor === 'string' && body.nextCursor !== '' ? body.nextCursor : null);
function dataOf(body) {
  if (!Array.isArray(body.data)) throw new Ended('bad-answer');
  return body.data;
}

/** When a workflow was made: createdAt, else updatedAt, as a time; null when neither reads (it then counts as unsorted). */
function madeAt(item) {
  for (const k of ['createdAt', 'updatedAt']) {
    const t = typeof item[k] === 'string' ? Date.parse(item[k]) : NaN;
    if (Number.isFinite(t)) return t;
  }
  return null;
}

/**
 * The whole workflow list of one source, as the reader reads it (pages of 25, at most 20, then too-many; an item that is not a
 * workflow, or has an odd id, ends the read as bad-answer, DD161; with includeParentFolder set, a list of at least one workflow where
 * no item carries the field parentFolder ends as unsupported, DD184): [{ kept, made }], keepWorkflow's fields and when it was made.
 */
async function readList(ask, src) {
  const out = [];
  let carried = 0; // DD184: raw items that carry the field parentFolder (null counts), counted before keepWorkflow
  let cursor = null;
  for (let pages = 0; ; pages++) {
    if (pages === W.MAX_LIST_PAGES) throw new Ended('too-many');
    const query = { limit: W.PAGE_SIZE, excludePinnedData: true };
    if (src.features.includeParentFolder === true) query.includeParentFolder = true;
    if (cursor !== null) query.cursor = cursor;
    const page = await ask(LIST_PATH, query);
    for (const item of dataOf(page)) {
      const kept = isObject(item) ? keepWorkflow(item) : null;
      if (kept === null || !C.WORKFLOW_ID_RE.test(kept.id)) throw new Ended('bad-answer');
      if (Object.hasOwn(item, 'parentFolder')) carried += 1;
      out.push({ kept, made: madeAt(item) });
    }
    cursor = nextCursor(page);
    if (cursor !== null) continue;
    // DD184: the option asked for and quietly ignored (T3: a 200 with no field) would show every hidden folder's workflows
    if (src.features.includeParentFolder === true && out.length > 0 && carried === 0) throw new Ended('unsupported');
    return out;
  }
}

/** The start of excludeChangedAt's day on this PC (the date has no zone; the whole day counts as unsorted). */
function sortedBefore(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}
/** The shown workflows made on or after excludeChangedAt (4.2's known limit). Hidden and archived ones are sorted already. */
function unsortedOf(list, tree, cfg) {
  const shown = new Set(tree.shownIds);
  const from = sortedBefore(cfg.excludeChangedAt);
  return list.filter((x) => shown.has(x.kept.id) && (x.made === null || x.made >= from)).map((x) => x.kept);
}
/** The list's counts: every workflow read, the shown ones, and the rest (archived, on the hide list, in a hidden folder). */
function listCounts(list, tree) {
  const total = list.length;
  const shown = tree.shownIds.length;
  return { total, shown, hidden: total - shown, archived: list.filter((x) => x.kept.isArchived).length };
}
/** The mains (main rows of every list) and the subs (different workflows in sub rows, at every level). */
function rolesOf(done) {
  const tops = [...done.live, ...done.other, ...done.offOrTest];
  const subsOf = (row) => (Array.isArray(row.subs) ? row.subs : []);
  const subIds = new Set();
  const walk = (rows) => { for (const row of rows) { for (const s of subsOf(row)) subIds.add(s.id); walk(subsOf(row)); } };
  walk(tops);
  return { mains: tops.filter((row) => row.role === 'main').length, subs: subIds.size };
}

/** --check's line for one source (P43): the reader's failure reads and last-run reads (6.3), then counts and codes only. */
async function checkLine(ask, src, cfg, list, tree, at) {
  const shown = new Set(tree.shownIds);
  const asked = src.features.startedAfter === true;
  const since = asked ? startedAfter(at) : null;
  const runs = [];
  let capped = false;
  for (const status of FAILURE_STATUSES) {
    let cursor = null;
    for (let pages = 1; ; pages++) {
      const query = { limit: W.FAILURE_LIMIT, includeData: false, status };
      if (since !== null) query.startedAfter = since;
      if (cursor !== null) query.cursor = cursor;
      const page = await ask(RUNS_PATH, query);
      for (const run of dataOf(page)) if (isObject(run) && shown.has(run.workflowId)) runs.push(keptRun(run));
      cursor = nextCursor(page);
      if (cursor === null) break;
      if (!asked || pages === W.MAX_FAILURE_PAGES) { capped = true; break; }
    }
  }
  const live = new Set(tree.liveIds);
  const lastRuns = new Map();
  for (const id of live) {
    const page = await ask(RUNS_PATH, { workflowId: id, limit: W.LAST_RUN_LIMIT, includeData: false });
    lastRuns.set(id, dataOf(page).filter(isObject).map(keptRun));
  }
  const rows = modelRuns({
    now: at,
    failures: { runs, capped, startedAfterAsked: asked },
    workflows: tree.workflows.map((w) => ({ ...w, lastRuns: live.has(w.id) && lastRuns.has(w.id) ? lastRuns.get(w.id) : null })),
  });
  const done = finishTree(tree, rows);
  const { mains, subs } = rolesOf(done);
  const c = listCounts(list, tree);
  return [`${src.id}: reached; workflows ${c.total}, mains ${mains}, subs ${subs}, unpublished subs under Live mains ${done.counts.notPublished}, `
    + `hidden ${c.hidden} (archived ${c.archived} of them), red ${done.counts.red}; triggerCount mismatches ${tree.triggerMismatches}; `
    + `called only by hidden workflows ${tree.calledOnlyByHidden.length}; unsorted ${unsortedOf(list, tree, cfg).length > 0 ? 'yes' : 'no'}`];
}

/** A folder's name and the folder above it, from a single-workflow answer (n8n may give neither: then it says so). */
function folderAbout(body, hiddenFolders) {
  const pf = isObject(body.parentFolder) ? body.parentFolder : null;
  const name = pf && typeof pf.name === 'string' && pf.name !== '' ? clean(pf.name) : '(no name given)';
  const up = pf && typeof pf.parentFolderId === 'string' ? pf.parentFolderId
    : pf && isObject(pf.parentFolder) && typeof pf.parentFolder.id === 'string' ? pf.parentFolder.id : null;
  if (up === null || up === '') return name;
  return `${name}; inside folder ${clean(up)}${hiddenFolders.has(up) ? ' (a hidden folder: list this one too)' : ''}`;
}

/** --unsorted's lines for one source: counts, then ids and names for Claude (4.2, DD140). */
async function unsortedLines(ask, src, cfg, list, tree) {
  const c = listCounts(list, tree);
  const byId = new Map(list.map((x) => [x.kept.id, x.kept]));
  const named = (id) => `  ${id}  ${clean(byId.has(id) ? byId.get(id).name : '')}`;
  const fresh = unsortedOf(list, tree, cfg);
  const lines = [
    `${src.id}: reached; workflows ${c.total}, shown ${c.shown}, hidden ${c.hidden} (archived ${c.archived} of them)`,
    `${src.id} unsorted (shown, made on or after ${cfg.excludeChangedAt}): ${fresh.length}`,
    ...fresh.map((w) => named(w.id)),
    `${src.id} called only by hidden workflows: ${tree.calledOnlyByHidden.length}`,
    ...tree.calledOnlyByHidden.map(named),
  ];
  if (src.features.includeParentFolder !== true) {
    lines.push(`${src.id} folders: not given by this source`);
    return lines;
  }
  const shown = new Set(tree.shownIds);
  const folders = new Map(); // folder id -> the shown workflows in it, in list order
  let inNone = 0;
  for (const { kept } of list) {
    if (!shown.has(kept.id)) continue;
    if (kept.parentFolderId === null) { inNone += 1; continue; }
    if (!folders.has(kept.parentFolderId)) folders.set(kept.parentFolderId, []);
    folders.get(kept.parentFolderId).push(kept.id);
  }
  lines.push(`${src.id} folders holding shown workflows: ${folders.size} (and ${inNone} shown workflows in no folder)`);
  const hiddenFolders = new Set(src.exclude.folders);
  for (const [folder, ids] of folders) {
    let about;
    try {
      about = folderAbout(await ask(`${LIST_PATH}/${ids[0]}`, { excludePinnedData: true }), hiddenFolders); // one read per folder
    } catch (err) {
      about = `name not read (${codeOf(err)})`;
    }
    lines.push(`  ${clean(folder)}  ${about}; shown ${ids.length}`);
  }
  return lines;
}

/** The month's count of a source, as the read-only counter read it before this source's reads (DD145). */
function monthPart(src, budget, month) {
  if (!(src.ngrok === true && src.budget !== null)) return "no month's count (this source has no limit)";
  if (budget.countLost()) return `month's count lost (${budget.stateOf(src)})`;
  const c = isObject(month.sources) ? month.sources[src.id] : undefined;
  return `month's count ${c ? c.requests : 0} of ${src.budget.stopAllAt} (${budget.stateOf(src)})`;
}

async function n8nReport(word, deps, print) {
  const place = placeOf(deps);
  const read = await readConfig(path.join(place.dataDir, CONFIG_FILE), parseOptions(place.testStart, place.home, place.ngrokStandinPorts));
  if (!read.ok) {
    print(`automations.json: ${configLine(read)}`);
    return 1;
  }
  const cfg = read.config;
  const unsorted = word === '--unsorted';
  // DD145: the helper's counter is the one writer of the counts file. The tool's is read-only: it reads the file, obeys stopped (its
  // reads are panel reads), counts in memory and never writes; its own requests are counted here only, to be printed.
  const budget = await openBudget({ testStart: place.testStart, dataDir: place.dataDir, readOnly: true, now: place.now });
  const used = new Map();
  const counting = Object.freeze({
    allow: (s, how) => budget.allow(s, how),
    countRequest: (s) => { used.set(s.id, (used.get(s.id) || 0) + 1); budget.countRequest(s); },
    countBytes: (s, n) => budget.countBytes(s, n),
  });
  try {
    if (cfg.n8n.length === 0) {
      print('automations.json lists no n8n source');
      return 0;
    }
    const keys = createKeyReader(place.testStart
      ? { testStart: true, settingsPath: path.join(place.home, W.TEST_KEYS_FILE) }
      : { testStart: false, home: place.home });
    const k = await keys.refresh(cfg.n8n.map((s) => s.keyName));
    const net = createNet({
      testStart: place.testStart, sources: cfg.n8n, keys, budget: counting, toolSingleWorkflow: unsorted,
      ...(place.timeoutMs === undefined ? {} : { timeoutMs: place.timeoutMs }),
    });
    const month = budget.snapshot();
    let everyOneReached = true;
    for (const src of cfg.n8n) {
      const counted = monthPart(src, budget, month);
      const ask = async (pathname, query) => {
        const r = await net.request(src.id, { path: pathname, query, background: false });
        if (!r.ok) throw new Ended(r.code);
        return r.body;
      };
      let lines;
      try {
        if (!k.ok) throw new Ended(k.code);
        if (keys.codeFor(src.keyName) !== null) throw new Ended('key-missing');
        if (!unsorted && !src.features.startedAfter && !src.features.newestFirst) throw new Ended('unsupported'); // 6.3: never a guess
        const list = await readList(ask, src);
        const tree = buildTree({ source: src, testWords: cfg.testWords, workflows: list.map((x) => x.kept) });
        if (tree.subRowsCapped === true) throw new Ended('too-many'); // DD141
        lines = unsorted ? await unsortedLines(ask, src, cfg, list, tree) : await checkLine(ask, src, cfg, list, tree, place.now());
      } catch (err) {
        everyOneReached = false;
        lines = [`${src.id}: not reached (${codeOf(err)})`];
      }
      lines[0] += `; ${plural(used.get(src.id) || 0, 'request', 'requests')} used, not added to the month's count; ${counted}`;
      for (const line of lines) print(line);
    }
    return everyOneReached ? 0 : 1;
  } finally {
    budget.stop(); // read-only: it writes nothing (DD145)
  }
}

/**
 * Runs the report for the words given. Gives the exit code. For the unit tests: `run` stands in for tasks.js's runScript, `print` for
 * one line of output and `clock` for Date.now (--tasks); `testStart: true`, `home`, `dataDir` (scratch folders), `ngrokStandinPorts`,
 * `timeoutMs` and `now` give the n8n modes a test start (see placeOf). Only the program itself passes `real: true`.
 */
async function main(argv, deps = {}) {
  const { run = T.runScript, print = (line) => process.stdout.write(`${line}\n`), clock = Date.now } = deps;
  const n = Array.isArray(argv) ? argv.length : 0;
  const word = n > 0 ? argv[0] : undefined;
  if (word === '--tasks' && n === 1) return tasksReport({ run, print, clock });
  if (word === '--config' && (n === 1 || n === 2)) return configReport(argv[1], deps, print);
  if ((word === '--unsorted' || word === '--check') && n === 1) return n8nReport(word, deps, print);
  print(USAGE);
  return 2;
}

if (require.main === module) {
  main(process.argv.slice(2), { real: true }).then((code) => { process.exitCode = code; });
}

module.exports = { USAGE, NAME_PREFIX, CONFIG_FILE, FILE_REASONS, countsOf, proofLine, dataDirOf, main };
