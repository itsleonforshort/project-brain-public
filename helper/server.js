'use strict';
// The helper's server (architecture-v4, 3). It listens on 127.0.0.1 only, serves Project Brain's own pages, pushes live HQ
// news, and only reads. It uses no npm package. Everything it decides is in the pure modules (gate, hosts, paths, headers).
//
//   node helper/server.js [--port <n>] [--sections <file>] [--dev] [--test] [--automations-ngrok-port <n>] [--automations-short-paces <scale>]
//
// The flags are for Claude and the tests only, never in a shortcut:
//   --port      another port (tests use 47899, the snapshot tool 47898; the real one is 47800)
//   --sections  another sections.json
//   --dev       also print each log line
//   --test      On top is written to a scratch record instead of being done; nothing else changes
//   --automations-ngrok-port  a stand-in n8n port that counts as an ngrok source (DD134): the automations reader passes it to the
//               config check as ngrokStandinPorts; 1 to 65535, never 47800
//   --automations-short-paces  the automations reader's timers times <scale> (a number above 0 and at most 1), and a 2-second total
//               timer for each stand-in request (DD162): its shortPaces { scale, timeoutMs: 2000 }; the config's floors stay as they are
//
// Exit codes: 0 stopped on request, or another copy of the helper already runs on this port; 2 a start that was refused (a bad flag,
// or a test start that breaks the rules of startRefusal: DD75), which the supervisor never starts again; 3 another program holds the
// port; 4 Windows has reserved the port; anything else is a crash, and the supervisor starts it again.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const hosts = require('./hosts');
const { loadConfig, loadConfigAsync, fingerprint, fingerprintAsync, sameConfig, realIo, brainFoldersIn, listNamesFolderOf } = require('./config');
const gate = require('./gate');
const hdr = require('./headers');
const paths = require('./paths');
const files = require('./files');
const sse = require('./sse');
const { createLog } = require('./log');
const secret = require('./secret');
const runfiles = require('./runfiles');
const { createOnTop } = require('./ontop');
const { createLivePush } = require('./hq/push');
const { createThreadReader } = require('./hq/live-thread');
const { createNotesWatcher } = require('./notes');
const { createAutomationsReader } = require('./automations/reader-thread');
const { READ_REASONS } = require('./automations/tasks');
const STRINGS = require('./strings');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const MAX_CONNECTIONS = 64;
const CONFIG_CHECK_MS = 1000; // how often sections.json is looked at (its size and time)
const LIST_CHECK_MS = 10000; // how often the brain folders and pages are looked at while a Project Brain page has its stream open (DD73)
const ALIVE_MS = 5000; // how often a server that a supervisor started tells it `alive` on their private line (DD59, DD83 (2))
const EXIT = Object.freeze({ OK: 0, CRASH: 1, REFUSED: 2, PORT_BUSY: 3, PORT_RESERVED: 4 });
/** At a stop, the helper waits this long at most for the automations reader's stop() (its worker's end) before it ends (C8 item 4). */
const READER_STOP_MS = 2000;
/**
 * The Windows stand-in runner (design-automations-panel 9; rulings part 5, 21.4 and 24, C10 item 1; DD171). Every test start gives it to
 * the automations reader, so tasks.ps1 never runs in a test (rule 24); a real start never gets it (reader-thread.js refuses it there too;
 * U31, WM150). On every call it reads <scratch home>\tasks-standin.json through files.js's capped read (at most 1 MB) and answers like
 * tasks.js's runScript, so tasks.js's own reading runs on it unchanged. The file is made up, in the scratch home only (task C10a):
 *   { "jobs": [ <one object per job: tasks.ps1's six fields>, ... ] }  gives { ok: true, output, stderrBytes: 0 }: the job lines as bytes,
 *        one JSON object per line as tasks.ps1 prints them (every character above 0x7F written as \uXXXX, as the script does); a job
 *        given as text is passed on as that line, unchanged (so a test can give a line tasks.js cannot read)
 *   { "fail": "<a code of READ_REASONS>" }  gives { ok: false, reason } (any other code: 'unreadable')
 *   a missing, too big or broken file, or any other shape  gives { ok: false, reason: 'unreadable' }, as a start with no runner would
 * It starts no process and never rejects. After every read, before it answers, it writes one small file beside that one (task C10c, the
 * main session's decision on C10b part 1), so a browser test can wait for exactly one Windows read: tasks-standin-reads.json in the scratch
 * data folder, written through runfiles.js (U6: only secret.js, log.js and runfiles.js write a file),
 *   { "reads": <reads so far>, "last": "jobs" or the reason it gave, "inARow": <reads in a row that gave that same answer> }
 * A write that fails is ignored (the count is for the tests only). It writes nothing else.
 */
const TASKS_STANDIN_FILE = 'tasks-standin.json';
const TASKS_STANDIN_MAX_BYTES = 1024 * 1024;
const asciiLine = (job) => JSON.stringify(job).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
function tasksStandin(home, dataDir) {
  const file = path.join(home, TASKS_STANDIN_FILE);
  const count = { reads: 0, last: null, inARow: 0 };
  const counted = async (result) => {
    const kind = result.ok ? 'jobs' : result.reason;
    count.inARow = kind === count.last ? count.inARow + 1 : 1;
    count.reads += 1;
    count.last = kind;
    try {
      runfiles.writeTasksStandinReads(dataDir, JSON.stringify(count) + '\n');
    } catch { /* the read count is for the tests only: a write that fails changes nothing */ }
    return result;
  };
  return async () => counted(await readStandin(file));
}
/** One read of tasks-standin.json, answered like tasks.js's runScript (see tasksStandin). Never rejects. */
async function readStandin(file) {
  let parsed;
  try {
    parsed = JSON.parse((await files.readCapped(file, { limit: TASKS_STANDIN_MAX_BYTES })).toString('utf8'));
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'unreadable' };
  if (Object.hasOwn(parsed, 'fail')) return { ok: false, reason: READ_REASONS.includes(parsed.fail) ? parsed.fail : 'unreadable' };
  if (!Array.isArray(parsed.jobs)) return { ok: false, reason: 'unreadable' };
  const lines = parsed.jobs.map((job) => (typeof job === 'string' ? job : asciiLine(job)));
  return { ok: true, output: Buffer.from(lines.map((line) => line + '\r\n').join(''), 'utf8'), stderrBytes: 0 };
}

/** --automations-short-paces gives net.js this total timer for each stand-in request (rulings part 4, 17, C8 item 2). */
const SHORT_PACES_TIMEOUT_MS = 2000;

/**
 * Tells the supervisor, on the private line (IPC) it started this server with, that the server is alive: `{ type: 'alive', pid }` every
 * 5 seconds, from the moment the server listens (DD59, DD83 (2); architecture 8.3). The supervisor counts its own ticks and ends a server
 * that goes 6 ticks without one. So this is a timer of the MAIN thread, on purpose and with no worker: a main thread that is stuck
 * sends nothing, which is exactly what the supervisor needs to see.
 *   - A send to a line that is closed or full never throws: `send` may return false or throw, and both are ignored. (The real `send` is
 *     given a callback by the caller: Node reports a send on a closed line as an 'error' EVENT on the process unless a callback takes it,
 *     and an event nobody listens to would end the server.)
 *   - The timer never keeps the process alive (unref), and it stops when the line closes (`onDisconnect`).
 * `send(message)` is process.send, `onDisconnect(fn)` makes fn run when the line closes, `timers` is for tests. Gives { stop }.
 */
function startAlive({ send, pid, onDisconnect, everyMs = ALIVE_MS, timers = { setInterval, clearInterval } }) {
  let timer = timers.setInterval(() => {
    try { send({ type: 'alive', pid }); } catch { /* the supervisor has gone, or the line is full: nothing to do */ }
  }, everyMs);
  if (timer && timer.unref) timer.unref();
  const stop = () => { if (timer !== null) { timers.clearInterval(timer); timer = null; } };
  onDisconnect(stop);
  return { stop };
}

/**
 * Reads the flags. Returns { port, sectionsFile, dev, testMode, flagsGiven, automationsNgrokPort, automationsShortPaces } or throws a plain Error. `flagsGiven` says that at least one
 * flag was written, even one that names the real value (`--port 47800`, `--sections` with the project's own list): any flag makes the
 * start a test start (DD75), and a flag that names the real value sets nothing that startRefusal could see by its value.
 */
function parseArgs(argv) {
  const opts = { port: hosts.DEFAULT_PORT, sectionsFile: path.join(PROJECT_ROOT, 'sections.json'), dev: false, testMode: false, flagsGiven: argv.length > 0, automationsNgrokPort: null, automationsShortPaces: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dev') opts.dev = true;
    else if (a === '--test') opts.testMode = true;
    else if (a === '--port') {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error('--port needs a number from 1024 to 65535');
      opts.port = n;
    } else if (a === '--sections') {
      const f = argv[++i];
      if (!f) throw new Error('--sections needs a file');
      opts.sectionsFile = path.resolve(f);
    } else if (a === '--automations-ngrok-port') {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 65535 || n === hosts.DEFAULT_PORT) throw new Error('--automations-ngrok-port needs a port number from 1 to 65535, never 47800');
      opts.automationsNgrokPort = n;
    } else if (a === '--automations-short-paces') {
      const text = argv[++i];
      const n = typeof text === 'string' && text.trim() !== '' ? Number(text) : NaN;
      if (!Number.isFinite(n) || !(n > 0 && n <= 1)) throw new Error('--automations-short-paces needs a number above 0 and at most 1');
      opts.automationsShortPaces = n;
    } else throw new Error('unknown flag');
  }
  return opts;
}

// ---- Only the real helper uses Leon's things (DD75; QA phase 3, M1 and M2; DD47, DD71 item 5) ------------------------------------
//
// The real helper is the start that this file makes with NO flag and no second argument to createHelper. Leon's things are his home
// folder (the install secret, the stop token and the log are in it), port 47800, the project's own sections.json (it names Acme's real
// brain folder) and Claude Code's real folder. Every other start is a TEST start, and a test start refuses to run on any of them:
//   - a flag: any flag, even one that names the real value (`--port 47800`; `--sections` with the project's own list), or any option
//     a flag would set; and
//   - a call of createHelper(opts, deps) with a second argument, even an empty one, one whose values are all missing, or undefined
//     (`main` passes none), which is how a unit test runs the helper in its own process with a made-up home, disk, exit and clocks.
// The refusal is made before the log, a path or any file is made. createHelper throws it (a unit test must not end its own process),
// `main` prints it and exits 2, and the supervisor makes the same check, with this same function, before it starts the server.
//
// A scratch home is a folder (or the folder inside one) that holds the marker file tools/scratch.js puts in every scratch folder it
// makes. (The helper never loads tools/; the marker's name is checked equal by a unit test.) A flag on Leon's real home once overwrote
// the stop token the launcher's Stop uses, so Stop got a 403 and said nothing (QA phase 1, S2).
const SCRATCH_MARKER = '.pb-scratch-marker';
const PROJECT_SECTIONS = path.join(PROJECT_ROOT, 'sections.json');
const FLAGS_NEED_SCRATCH_HOME = 'The helper flags (--port, --sections, --dev, --test, --automations-ngrok-port, --automations-short-paces) are for tests. They need a scratch home folder. Use "npm run helper:dev".';
const FLAGS_NEVER_REAL_PORT = 'The helper flags never use port 47800, the real helper\'s. Give --port 47899, or use "npm run helper:dev".';
const FLAGS_NEVER_REAL_LIST = 'The helper flags never use the project\'s own sections.json, or a list that names one of its brain folders. Give --sections a scratch list with made-up brains, or with every brain taken out, or use "npm run helper:dev".';
const HOOKS_NEED_SCRATCH_HOME = 'The helper\'s test hooks are for tests only. They need three things. A home folder inside a marked scratch folder (use makeScratch in tests/unit/_util.js). A scratch sections.json. A free port that Windows picks.';
const HOOKS_NEVER_REAL_PORT = 'The helper\'s test hooks never use port 47800, the real helper\'s, and need the port as a whole number. Use a free port that Windows picks.';
const HOOKS_NEVER_REAL_LIST = 'The helper\'s test hooks never use the project\'s own sections.json, or a list that names one of its brain folders. Use a scratch list with made-up brains, or with every brain taken out.';
const HOOKS_NEED_TEST_MODE = 'The helper\'s test hooks need testMode, so On top is only recorded and the real launcher never runs.';

/** Is this home folder a marked scratch folder, or directly inside one? */
function homeIsScratch(home, exists = fs.existsSync) {
  return exists(path.join(home, SCRATCH_MARKER)) || exists(path.join(path.dirname(home), SCRATCH_MARKER));
}

/** Is this the same file (letter case, links and short names do not fool it)? A file that is not there is not the same. */
function sameFile(a, b) {
  const lower = (p) => path.resolve(p).toLowerCase();
  if (lower(a) === lower(b)) return true;
  try { return fs.realpathSync.native(a).toLowerCase() === fs.realpathSync.native(b).toLowerCase(); } catch { return false; }
}

/** The text of a sections list, or '' when it cannot be read: a list that cannot be read names no brain folder (DD75). Only a list is read here, never a client folder. */
function readListText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

/** A port a test start may use: a whole number from 1024 to 65535, and not the real helper's. The text '47800' is not a number. */
const isTestPort = (p) => Number.isInteger(p) && p >= 1024 && p <= 65535 && p !== hosts.DEFAULT_PORT;

/**
 * What kind of start is this? 'real' (no flag, no second argument, no option a flag would set), 'flags' (a flag was written, or an
 * option has a value only a flag sets), or 'hooks' (createHelper was given a second argument). `deps` is that second argument, or
 * undefined when there was none: an empty `{}` is a second argument too.
 */
function startKind(opts, deps, same = sameFile) {
  if (deps !== undefined) return 'hooks';
  const list = opts.sectionsFile || PROJECT_SECTIONS;
  return opts.flagsGiven || opts.dev || opts.testMode || opts.port !== hosts.DEFAULT_PORT || !same(list, PROJECT_SECTIONS)
    || (opts.automationsNgrokPort !== undefined && opts.automationsNgrokPort !== null)
    || (opts.automationsShortPaces !== undefined && opts.automationsShortPaces !== null) ? 'flags' : 'real';
}

/**
 * Why this start must be refused (a plain line), or null when it may go on. The real helper is never refused. The order is: the home,
 * the port, the list, and with a hook also testMode. `deps` is createHelper's second argument, or undefined when it has none. `exists`,
 * `same` and `readText` are stand-ins for the unit tests of this function. Nothing is written, and nothing in a client folder is
 * looked at: the two lists (the given one and the project's own) are read as text and compared as text.
 */
function startRefusal(opts, deps, exists = fs.existsSync, same = sameFile, readText = readListText) {
  const kind = startKind(opts, deps, same);
  if (kind === 'real') return null;
  const hooks = kind === 'hooks';
  const given = hooks && deps !== null && typeof deps === 'object' ? deps : {};
  // 1. the home: a marked scratch folder. With a hook it must be GIVEN (a missing one would be Leon's own home).
  const home = hooks ? given.home : os.homedir();
  if (typeof home !== 'string' || home === '' || !homeIsScratch(home, exists)) return hooks ? HOOKS_NEED_SCRATCH_HOME : FLAGS_NEED_SCRATCH_HOME;
  // 2. the port: a whole number from 1024 to 65535 that is not 47800
  if (!isTestPort(opts.port)) return hooks ? HOOKS_NEVER_REAL_PORT : FLAGS_NEVER_REAL_PORT;
  // 3. the list: not the project's own, and naming no brain folder at, inside or around one of the project's own (compared as text)
  const list = opts.sectionsFile || PROJECT_SECTIONS;
  if (same(list, PROJECT_SECTIONS) || listNamesFolderOf(readText(list), brainFoldersIn(readText(PROJECT_SECTIONS)))) return hooks ? HOOKS_NEVER_REAL_LIST : FLAGS_NEVER_REAL_LIST;
  // 4. with a hook: testMode on, so On top is only recorded and the real launcher never runs (CLAUDE.md rule 9)
  if (hooks && opts.testMode !== true) return HOOKS_NEED_TEST_MODE;
  return null;
}

/**
 * The folders no brain may be at, inside or around: the project itself, and Claude Code's folder under the home in use AND under the
 * account's own home (os.userInfo, which no hook or environment word changes; PRD criterion 35, DD75). Text only, no disk call.
 */
function protectedFoldersFor(home) {
  let account = home;
  try { account = os.userInfo().homedir || home; } catch { /* no account record: the home in use will do */ }
  return [PROJECT_ROOT, path.join(home, '.claude'), path.join(account, '.claude')];
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const plainPage = () => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Project Brain</title></head><body><p>${escapeHtml(STRINGS['helper.pageOnlyInside'])}</p></body></html>\n`;
const errCode = (err) => (err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(err.code) ? err.code : 'ERR');

/** Reads a small request body (at most `limit` bytes). Resolves the text, or null if it was too big. */
function readBody(req, limit) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(null));
  });
}

/** The strict JSON body of On top: an object with exactly one key, "on", which is true or false. Returns the boolean or null. */
function parseOnTopBody(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return null; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const keys = Object.keys(obj);
  if (keys.length !== 1 || keys[0] !== 'on' || typeof obj.on !== 'boolean') return null;
  return obj.on;
}

/**
 * Makes the helper (it does not listen until start() is called). `deps` is for the unit tests only (the helper itself passes none):
 *   home           the home folder to keep the install secret, the log and the run files in (default: the real one)
 *   io             the disk calls that read sections.json and check the brain folders (config.js, realIo): a test gives slow ones
 *   exit           what ends the process (default: process.exit); a test must not end its own process
 *   configCheckMs  how often sections.json is looked at (default: once a second)
 *   listCheckMs    how often the brain folders and pages are looked at while a page stream is open (default: every 10 seconds, DD73)
 *   makeAutomationsReader  a made-up automations reader, called with the very options the real one would get (default:
 *                  createAutomationsReader, reader-thread.js)
 * ANY second argument (even `{}`, an object whose values are all missing, or undefined) makes this a test start, and so does any flag or
 * option a flag would set. createHelper then refuses to start (it throws, before it makes the log, a path or anything that could write
 * a file) unless startRefusal allows it: a marked scratch home that is GIVEN, a port that is a whole number and not 47800, a list that is
 * not the project's own and names none of its brain folders, and with a hook `testMode` on (DD75). A helper made with a hook also has no
 * HQ live stream (its route answers 404 and no live reader is made), and while it runs a list rewritten to name one of the project's
 * brain folders gives that entry `folder-protected`, decided on the text before any disk call. `main` passes no second argument.
 * What is given is read ONCE: `opts` and `deps` are copied before the check, and the check and everything after it use only the copies, so
 * a property that answers differently each time it is read (a getter, a Proxy) cannot pass the check with one value and be used with
 * another (Tester phase 3, F4: a `home` that was a scratch folder the first time and another folder the second). The two are copied
 * differently, on purpose (Tester phase 3, F5):
 *   - the five options (port, sectionsFile, dev, testMode, flagsGiven) are read one by one, BY NAME, each once. So a value that sits on the
 *     object's prototype, or is not enumerable, counts like any other. A spread copy would drop it, and a start whose test values were
 *     only there would look like the real helper's and be made as the real helper (Leon's home, port 47800, the project's own list). A
 *     first argument that is not an object counts as {}: it is a flag start (its port is not 47800) and is refused.
 *   - the hooks are copied as one object of their own values (`{ ...deps }`). A hook that is lost that way cannot reach Leon's things: the
 *     second argument alone makes a test start, a lost `home` refuses it, and a lost `io`, `exit` or clock falls back to its default.
 * Another option must be added to the copy of the options (a test scans for it).
 */
function createHelper(opts, deps) {
  const hooked = arguments.length > 1; // the second argument may be undefined: it still counts (a typo must not make the real helper)
  const given = opts !== null && (typeof opts === 'object' || typeof opts === 'function') ? opts : {};
  opts = { port: given.port, sectionsFile: given.sectionsFile, dev: given.dev, testMode: given.testMode, flagsGiven: given.flagsGiven,
    automationsShortPaces: given.automationsShortPaces, automationsNgrokPort: given.automationsNgrokPort };
  deps = hooked && deps !== null && typeof deps === 'object' ? { ...deps } : {};
  const refusal = startRefusal(opts, hooked ? deps : undefined);
  if (refusal) { const err = new Error(refusal); err.refused = true; throw err; }
  const testStart = hooked || startKind(opts, undefined) !== 'real'; // any flag, or any hook
  const home = deps.home || os.homedir();
  const io = deps.io || realIo;
  const exit = deps.exit || ((code) => process.exit(code));
  const configCheckMs = deps.configCheckMs || CONFIG_CHECK_MS;
  const listCheckMs = deps.listCheckMs || LIST_CHECK_MS;
  const dataDir = secret.dataDirFor(home);
  const log = createLog({ file: path.join(dataDir, 'logs', 'helper.log'), dev: opts.dev });
  const startId = crypto.randomBytes(8).toString('hex');
  const version = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version;
  const real = (p) => fs.realpathSync.native(p);
  const realOrNull = (p) => { try { return real(p); } catch { return null; } };
  // the Automations panel's folder (app/automations, task C9) may not be there: then its files answer 404
  const roots = { shell: real(path.join(PROJECT_ROOT, 'app', 'shell')), hq: real(path.join(PROJECT_ROOT, 'app', 'hq')), placeholder: real(path.join(PROJECT_ROOT, 'app', 'placeholder')),
    automations: realOrNull(path.join(PROJECT_ROOT, 'app', 'automations')) };
  const protectedFolders = protectedFoldersFor(home);
  // A test start also keeps away from the project's own brain folders by TEXT, before any disk call for an entry (DD75). The list is
  // read once, here; the real helper passes none.
  const protectedByText = testStart ? brainFoldersIn(readListText(PROJECT_SECTIONS)) : [];

  let secrets = null;
  let controlToken = null;
  let config = { configProblem: null, sections: [] };
  let hostTable = new Map();
  let brainTable = new Map(); // section id -> { root (the brain folder's real path), page (its entry page) }: each brain answers for its own folder only
  let headerCtx = { port: opts.port, sectionOrigins: [], brainOrigins: [] };
  let configFingerprint = '';
  let configTimer = null; // looks at sections.json once a second (never inside an answer)
  let listTimer = null; // looks at the brain folders and pages every 10 seconds, only while a page stream is open (DD73)
  let reloading = false; // the list is being read again right now
  let lookAgain = false; // a 10-second look was asked for while one was still waiting: it follows at once (lookAtList)
  let server = null;
  let stopping = false;
  let aliveBeats = null; // the `alive` timer, only when a supervisor started this server (startAlive)
  let automationsFile = null; // 'ok' or 'broken' while automations.json exists, else null: the host table and /api/sections follow it
  let pageReaderClose = null; // the reader's page stream: open while any Project Brain page has its event stream open
  let panelReaderClose = null; // the reader's panel stream: open while any Automations panel has its status stream open

  // The automations reader (phase 7; design-automations-panel 6.2 and 6.4; rulings part 4, 17, C8). It gets the helper's own test-start
  // value, home, data folder and log, and in a test start the stand-in ngrok port (--automations-ngrok-port, DD134) and the short paces
  // (--automations-short-paces, DD162). It reads automations.json from the data folder, and its worker thread goes online only while a
  // Project Brain page has its event stream open. A unit test may give a made-up reader instead (the hook), with the very same options.
  const automations = (typeof deps.makeAutomationsReader === 'function' ? deps.makeAutomationsReader : createAutomationsReader)({
    testStart, home, dataDir, log,
    ...(Number.isInteger(opts.automationsNgrokPort) ? { ngrokStandinPorts: [opts.automationsNgrokPort] } : {}),
    ...(typeof opts.automationsShortPaces === 'number' ? { shortPaces: { scale: opts.automationsShortPaces, timeoutMs: SHORT_PACES_TIMEOUT_MS } } : {}),
    // every test start, and only a test start: the Windows stand-in runner, so tasks.ps1 never runs in a test (DD171, task C10a)
    ...(testStart ? { runTasks: tasksStandin(home, dataDir) } : {}),
  });

  // The notes watcher (phase 2): it watches the brains' notes copies only while a Project Brain page has its event stream open
  // (DD34), and tells every page when one changed. Its numbers are kept in memory, so the page's first questions never wait on a folder.
  const notes = createNotesWatcher({ log, onChange: (id, n) => pageGroup.send('notes', { id, n }) });
  // The page's stream gets a `beat` event every 5 seconds instead of a comment line, so the page can hear a frozen helper (DD59, DD83 (1)).
  // The HQ's live stream below keeps its comment line every 15 seconds.
  const pageGroup = sse.createStreamGroup({
    max: sse.MAX_STREAMS,
    beatMs: sse.BEAT_MS,
    onFirst: () => { notes.start(); startListChecks(); openReaderStream('page'); },
    onEmpty: () => { notes.scheduleStop(); stopListChecks(); closeReaderStream('page'); },
  });
  // The Automations panel's status stream (design 6.4): the snapshot at once and after every change, a `beat` every 5 seconds, at most 4.
  const panelGroup = sse.createStreamGroup({
    max: sse.MAX_STREAMS,
    beatMs: sse.BEAT_MS,
    onFirst: () => openReaderStream('panel'),
    onEmpty: () => closeReaderStream('panel'),
  });

  /** Tells the reader that the first stream of a group opened: one reader stream per group, for as long as the group has a stream. */
  function openReaderStream(kind) {
    if (stopping) return;
    const group = kind === 'panel' ? panelGroup : pageGroup;
    if ((kind === 'panel' ? panelReaderClose : pageReaderClose) !== null) return;
    const close = kind === 'panel' ? automations.openPanelStream() : automations.openPageStream();
    if (group.size() === 0) { close(); return; } // the group emptied while the reader was told (the reader can send news at once)
    if (kind === 'panel') panelReaderClose = close; else pageReaderClose = close;
  }

  function closeReaderStream(kind) {
    const close = kind === 'panel' ? panelReaderClose : pageReaderClose;
    if (close === null) return;
    if (kind === 'panel') panelReaderClose = null; else pageReaderClose = null;
    close();
  }

  /** 'ok' or 'broken' while automations.json exists, else null (the snapshot is null while the file is missing or not read yet). */
  const automationsFileOf = (snap) => (automations.hasFile() !== true ? null : snap !== null && snap.config === 'broken' ? 'broken' : 'ok');

  // After every change: the panels get the snapshot exactly as the reader built it (C8 item 5). When automations.json comes or goes (or
  // turns broken or good), the host table follows it and the pages are told to read the list again; when it goes, the panels' streams end.
  automations.subscribe((snap) => {
    if (stopping) return;
    const file = automationsFileOf(snap);
    if (file !== automationsFile) {
      automationsFile = file;
      hostTable = hosts.buildHostTable({ port: opts.port, sections: config.sections, automations: file !== null });
      if (file === null) panelGroup.closeAll();
      pageGroup.send('sections', {});
    }
    if (file !== null && snap !== null) panelGroup.send('snapshot', snap);
  });
  // The bar's warning (design 6.4, U45): `automations` { red } to every page when the count changes. onRedCount fires only on a change,
  // so when the count goes from a number to null (the file was taken away) the pages get { red: 0 } once, and nothing more (DD160).
  automations.onRedCount((red) => {
    if (stopping) return;
    pageGroup.send('automations', { red: red === null ? 0 : red });
  });
  // The HQ's live news reads Claude Code's folder with live.js, which (kept byte for byte) finds it by os.homedir(): in a unit test's own
  // process that is Leon's real home, whatever `home` says. So a helper made with a test hook has no live stream at all: its route
  // answers 404 and no live reader is made (DD75). The reader runs in a worker thread of this process (live-thread.js starts live-worker.js,
  // which loads live.js), made at the first HQ live snapshot, so its first read of the day never holds the main thread (DD84).
  const live = hooked ? null : createLivePush({ makeReader: () => createThreadReader({ log }), log });
  const hqGroup = live ? sse.createStreamGroup({ max: sse.MAX_STREAMS, ...live.groupHooks }) : null;
  if (live) live.attach(hqGroup);
  const onTop = createOnTop({
    launcherPath: path.join(PROJECT_ROOT, 'launcher', 'bin', 'ProjectBrain.exe'),
    testMode: opts.testMode,
    writeRecord: (record) => runfiles.writeOnTopRecord(dataDir, record),
    log,
  });

  /**
   * Puts a checked list in place: everything that depends on the list (the host table, the brain table, the headers' view of the
   * sections, the brains the notes watcher watches) is BUILT FIRST, from the new list, without touching anything in use; only when
   * every new table is made are they all put in place together, in one go with no step that can fail in between. So a question sees
   * the old tables or the new ones, never half of each, and a build that fails leaves the old ones whole (DD71, item 3). The caller
   * (checkConfig) writes the one `config-file` line, `reload-failed`, for a build that failed.
   */
  function applyConfig(next, initial) {
    // 1. build (nothing in use is changed here)
    const nextHostTable = hosts.buildHostTable({ port: opts.port, sections: next.sections, automations: automationsFile !== null });
    const good = next.sections.filter((s) => s.kind === 'brain' && s.state === 'ok');
    const nextBrainTable = new Map(good.map((s) => [s.id, { root: s.brain.folder, page: s.brain.page }]));
    const nextWatched = [...nextBrainTable].map(([id, b]) => ({ id, folder: b.root }));
    const nextHeaderCtx = {
      port: opts.port,
      // the Automations panel's address is always named (design 6.4), so a file that comes while a page is open needs no reload
      sectionOrigins: [hosts.originOf(hosts.HQ_NAME, opts.port), hosts.originOf(hosts.AUTOMATIONS_NAME, opts.port), ...next.sections.map((s) => hosts.originOf(s.id, opts.port))],
      brainOrigins: good.map((s) => hosts.originOf(s.id, opts.port)),
    };
    // 2. put in place, all together
    config = next;
    hostTable = nextHostTable;
    brainTable = nextBrainTable;
    headerCtx = nextHeaderCtx;
    notes.setBrains(nextWatched);
    // 3. say so
    if (config.configProblem) log.write('warn', 'config-file', { reason: config.configProblem });
    for (const s of config.sections) {
      if (!s.problem) continue;
      const code = s.problem === 'folder-missing' || s.problem === 'page-missing' ? 'folder-missing' : 'config-entry';
      log.write('warn', code, { id: s.id, reason: s.problem });
    }
    log.write('info', 'sections', { count: config.sections.length });
    if (!initial) pageGroup.send('sections', {});
  }

  /** The first reading, before the helper listens: nobody is waiting on it yet, so it may wait on the disk. */
  function loadFirstConfig() {
    configFingerprint = fingerprint(opts.sectionsFile);
    applyConfig(loadConfig({ file: opts.sectionsFile, protectedFolders, protectedByText }), true);
  }

  /**
   * Looks at sections.json once a second, on a timer of its own and never inside an answer (QA M1, King's condition 3 for phase 2:
   * the page cuts a question off after 2 seconds, so an answer may never wait on a client folder, which can be slow or on a network
   * disk). When the file changed, the new list is read and its brain folders are checked WITHOUT waiting (fs.promises); the new
   * tables are swapped in when that is done. Until then every answer comes from the old tables, from memory. A checked result that is
   * the same as the list in use changes nothing: no new tables, no log line, no `sections` news (DD71, item 4).
   */
  async function checkConfig() {
    return lookAtList(false);
  }

  /**
   * One look at the list. `force` is false for the once-a-second look (it goes on only when sections.json moved) and true for the
   * 10-second look of DD73 (it goes on whether or not the file moved, because a brain folder or entry page may have gone missing, or
   * come back, while the file stayed as it was). One look runs at a time. A once-a-second look asked for while another is still
   * waiting is dropped (the next second's will do); a 10-second look is kept and follows at once, so it is never lost.
   */
  async function lookAtList(force) {
    if (stopping) return;
    if (reloading) { if (force) lookAgain = true; return; }
    reloading = true;
    try {
      const seen = await fingerprintAsync(opts.sectionsFile, io);
      if (!force && seen === configFingerprint) return;
      const next = await loadConfigAsync({ file: opts.sectionsFile, protectedFolders, protectedByText, io });
      if (stopping) return;
      configFingerprint = seen; // taken before the reading: a change made meanwhile is found by the next look
      if (sameConfig(next, config)) return; // the same list: for example the file was saved again with only its spacing changed
      applyConfig(next, false);
    } catch {
      log.write('warn', 'config-file', { reason: 'reload-failed' });
    } finally {
      reloading = false;
      // A 10-second look that was asked for while this one still waited is not lost (the once-a-second look is only a stat of one
      // file, so the two timers can meet): it is made as soon as this one ends, once however many were asked for.
      if (lookAgain && !stopping) { lookAgain = false; lookAtList(true); }
    }
  }

  /**
   * While at least one Project Brain page has its event stream open, the list is looked at again when the first stream opens and then
   * every 10 seconds (DD73), so a brain folder or entry page that goes missing, or comes back, is noticed and the page can say so.
   * These are the same looks, without waiting: nothing is read but sections.json and nothing is kept open. The first look is one turn
   * of the event loop later, never inside the answer that opened the stream. With no stream open there is no timer at all.
   */
  function startListChecks() {
    if (listTimer !== null || stopping) return;
    listTimer = setInterval(() => { lookAtList(true); }, listCheckMs);
    if (listTimer.unref) listTimer.unref();
    setImmediate(() => { if (listTimer !== null) lookAtList(true); });
  }

  function stopListChecks() {
    if (listTimer !== null) { clearInterval(listTimer); listTimer = null; }
  }

  const gateContext = () => ({ port: opts.port, hostTable, secrets, controlToken });

  function refuse(req, res, d) {
    log.write('warn', 'refused', { kind: d.hostKind, reason: d.reason });
    if (req.method === 'POST') req.resume(); // read and drop a body we will not use
    if (d.close) return files.sendEmpty(res, d.status, hdr.emptyHeaders(headerCtx), true);
    if (d.status === 401) return files.sendText(req, res, 401, hdr.jsonHeaders('page', headerCtx), '{"pass":"missing"}');
    if (d.plain) return files.sendText(req, res, d.status, hdr.plainHeaders(headerCtx), plainPage());
    return files.sendEmpty(res, d.status, hdr.emptyHeaders(headerCtx));
  }

  /** Serves one file for an address. `target` is { kind, root, entry? }: the kind of address, its own folder, and (a brain) its entry page. */
  async function serveResolved(req, res, target, headerKind, pathname, extra) {
    const r = await paths.resolveRequest({ kind: target.kind, root: target.root, pathname, entry: target.entry });
    if (!r.ok) {
      log.write('warn', 'refused', { kind: headerKind, reason: r.reason });
      return files.sendEmpty(res, r.status, hdr.emptyHeaders(headerCtx));
    }
    const ok = await files.serveFile({ req, res, file: r.file, headers: hdr.fileHeaders(headerKind, r.ext, headerCtx, extra) });
    if (!ok) files.sendEmpty(res, 404, hdr.emptyHeaders(headerCtx));
    return undefined;
  }

  async function handle(req, res) {
    const d = gate.decide({ method: req.method, url: req.url, headers: req.headers }, gateContext());
    if (!d.allow) return refuse(req, res, d);
    const json = (kind, obj) => files.sendText(req, res, 200, hdr.jsonHeaders(kind, headerCtx), JSON.stringify(obj));

    switch (d.route) {
      case 'page-root':
        return serveResolved(req, res, { kind: 'shell', root: roots.shell }, 'page', '/index.html', { setPass: true, pass: secrets.pass });
      case 'page-file':
        return serveResolved(req, res, { kind: 'shell', root: roots.shell }, 'page', d.rel);
      // These two answer from memory and wait on nothing: no file, no folder (King's condition 3 for phase 2). The page cuts a
      // question off after 2 seconds (DD54), so an answer that waited on a client folder would leave the tab waiting.
      case 'api-session':
        return json('page', { frameKey: secrets.frameKey, port: opts.port, version, startId });
      case 'api-sections':
        return json('page', hosts.sectionsPayload({ config, port: opts.port, frameKey: secrets.frameKey, automations: automationsFile }));
      case 'api-events': {
        // `hello` also carries the bar's red count while automations.json exists ({ red }, U45); without the file, nothing new
        const red = automations.redCount();
        const hello = { startId, notes: notes.numbers(), ...(red === null ? {} : { automations: { red } }) };
        const r = pageGroup.open(res, hdr.streamHeaders('page', headerCtx), [['hello', hello]]);
        if (!r.ok) { log.write('warn', 'stream-limit', { kind: 'page' }); return files.sendEmpty(res, 429, hdr.emptyHeaders(headerCtx)); }
        return undefined;
      }
      case 'section-file': {
        if (d.hostKind === 'brain') { // a brain answers for its own folder only: its entry page and its _app\ web files (paths.js)
          const b = brainTable.get(d.id);
          if (!b) return files.sendEmpty(res, 404, hdr.emptyHeaders(headerCtx)); // cannot happen: the host table is made from the same list
          return serveResolved(req, res, { kind: 'brain', root: b.root, entry: b.page }, 'brain', d.rel);
        }
        if (d.hostKind === 'automations') { // the panel's own files (task C9): 404 without automations.json or without its folder
          if (automationsFile === null || automations.hasFile() !== true || roots.automations === null) return files.sendEmpty(res, 404, hdr.emptyHeaders(headerCtx));
          return serveResolved(req, res, { kind: 'automations', root: roots.automations }, 'automations', d.rel);
        }
        return serveResolved(req, res, { kind: d.hostKind, root: roots[d.hostKind] }, d.hostKind, d.rel);
      }
      case 'hq-live': {
        if (!live) return files.sendEmpty(res, 404, hdr.emptyHeaders(headerCtx)); // a helper made with a test hook has no live stream (DD75)
        const r = live.open(res, hdr.streamHeaders('hq', headerCtx));
        if (!r.ok) { log.write('warn', 'stream-limit', { kind: 'hq' }); return files.sendEmpty(res, 429, hdr.emptyHeaders(headerCtx)); }
        return undefined;
      }
      case 'automations-status': {
        // the panel's status stream: the snapshot at once, then after every change (the subscriber above); 404 without the file
        const snap = automations.snapshot();
        if (automationsFile === null || automations.hasFile() !== true || snap === null) return files.sendEmpty(res, 404, hdr.emptyHeaders(headerCtx));
        const r = panelGroup.open(res, hdr.streamHeaders('automations', headerCtx), [['snapshot', snap]]);
        if (!r.ok) { log.write('warn', 'stream-limit', { kind: 'automations' }); return files.sendEmpty(res, 429, hdr.emptyHeaders(headerCtx)); }
        return undefined;
      }
      case 'hq-ontop': {
        const text = await readBody(req, gate.MAX_POST_BYTES);
        if (text === null) return files.sendEmpty(res, 413, hdr.emptyHeaders(headerCtx));
        const want = parseOnTopBody(text);
        if (want === null) return files.sendEmpty(res, 400, hdr.emptyHeaders(headerCtx));
        return json('hq', await onTop.setOnTop(want));
      }
      case 'control-health': {
        // The launcher asks with "?browser=default" when it found no Chrome and opened the link in the default browser: one line
        // in the log, nothing else changes (Leon, 6 November 2026). Only exactly that query counts.
        const target = gate.parseTarget(req.url);
        if (target && target.search === '?browser=default') log.write('info', 'browser-fallback', {});
        return files.sendText(req, res, 200, { ...hdr.commonHeaders('control', headerCtx), 'content-type': 'application/json; charset=utf-8' },
          JSON.stringify({ app: 'project-brain', version, pid: process.pid }));
      }
      case 'control-stop':
        files.sendEmpty(res, 202, hdr.emptyHeaders(headerCtx), true);
        setImmediate(() => stop(EXIT.OK));
        return undefined;
      default:
        return files.sendEmpty(res, 404, hdr.emptyHeaders(headerCtx));
    }
  }

  function onRequest(req, res) {
    handle(req, res).catch((err) => {
      log.write('error', 'request-error', { code: errCode(err) });
      if (!res.headersSent) files.sendEmpty(res, 500, hdr.emptyHeaders(headerCtx));
      else res.destroy();
    });
  }

  /**
   * Stops quietly: tells open pages, closes every stream and connection, and ends the process once the server has closed (at most 1.5 s)
   * AND the automations reader has stopped (its worker's end, at most 2 s: rulings part 4, 17, C8 item 4).
   */
  function stop(code = EXIT.OK) {
    if (stopping) return;
    stopping = true;
    log.write('info', 'stop', { exit: code });
    if (configTimer !== null) { clearInterval(configTimer); configTimer = null; }
    if (aliveBeats) { aliveBeats.stop(); aliveBeats = null; }
    stopListChecks();
    try { pageGroup.send('bye', { reason: 'stopping' }); } catch { /* ignore */ }
    if (live) live.stop();
    notes.stop();
    pageGroup.closeAll();
    panelGroup.closeAll();
    if (hqGroup) hqGroup.closeAll();
    let serverDone = false;
    let readerDone = false;
    let ended = false;
    const finish = () => { if (!ended && serverDone && readerDone) { ended = true; exit(code); } };
    const readerStopped = () => { readerDone = true; finish(); };
    const readerTimer = setTimeout(readerStopped, READER_STOP_MS);
    if (readerTimer.unref) readerTimer.unref();
    Promise.resolve().then(() => automations.stop()).then(readerStopped, readerStopped);
    const serverClosed = () => { serverDone = true; finish(); };
    const t = setTimeout(serverClosed, 1500);
    if (t.unref) t.unref();
    if (server) { server.close(serverClosed); server.closeAllConnections(); } else serverClosed();
  }

  /** Starts listening. Never on anything but 127.0.0.1. */
  function start() {
    try {
      const made = secret.loadOrCreateSecret(dataDir);
      secrets = secret.makeSecrets(made.secret);
      if (made.made) log.write('info', 'secret-made', {});
    } catch (err) {
      log.write('error', 'secret-bad', { code: errCode(err) });
      exit(EXIT.CRASH);
      return;
    }
    loadFirstConfig();
    // automations.json is read once now (a local file in the data folder; nothing goes online), so the first /api/sections can already
    // hold the Automations row. After this the reader reads it at each round of checks, while a page is open.
    Promise.resolve().then(() => automations.checkFile()).catch(() => { /* the next round reads it again */ });

    server = http.createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 30000, keepAliveTimeout: 5000 }, onRequest);
    server.maxConnections = MAX_CONNECTIONS;
    server.on('connect', (_req, socket) => { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
    server.on('upgrade', (_req, socket) => { socket.destroy(); });
    server.on('clientError', (_err, socket) => { try { socket.destroy(); } catch { /* ignore */ } });

    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        askExistingHelper(opts.port).then((isOurs) => {
          log.write('info', isOurs ? 'stop' : 'listen-error', isOurs ? { exit: EXIT.OK } : { code: 'EADDRINUSE', exit: EXIT.PORT_BUSY });
          exit(isOurs ? EXIT.OK : EXIT.PORT_BUSY);
        });
        return;
      }
      log.write('error', 'listen-error', { code: errCode(err), exit: err && err.code === 'EACCES' ? EXIT.PORT_RESERVED : EXIT.CRASH });
      exit(err && err.code === 'EACCES' ? EXIT.PORT_RESERVED : EXIT.CRASH);
    });

    server.listen({ host: '127.0.0.1', port: opts.port }, () => {
      controlToken = runfiles.writeControlToken(dataDir);
      log.write('info', 'start', { port: opts.port, version: process.version, pid: process.pid });
      // sections.json is looked at on this timer, never inside an answer (checkConfig). unref: it never keeps the helper alive.
      configTimer = setInterval(checkConfig, configCheckMs);
      if (configTimer.unref) configTimer.unref();
      // A supervisor that started this server has an IPC channel to it. Tell it the server is listening now: the supervisor writes
      // the status "running" only on this word (QA S5), never because a few moments passed. The empty callback takes the result of
      // the send, as for `alive` below: if the supervisor has gone and the line is closed at this moment, the send is no uncaught
      // 'error' event that would end the server (difference 73 (b)).
      if (typeof process.send === 'function') {
        try { process.send({ type: 'listening', pid: process.pid }, () => {}); } catch { /* the supervisor has gone */ }
        // From now on, `alive` every 5 seconds, so the supervisor can tell a frozen server from a quiet one (DD59, DD83 (2)). The empty
        // callback takes the result of a send, so a line that has closed is no uncaught 'error' event; the timer stops on 'disconnect'.
        aliveBeats = startAlive({ send: (message) => process.send(message, () => {}), pid: process.pid, onDisconnect: (fn) => process.once('disconnect', fn) });
      }
    });
  }

  return { start, stop, parts: { log, protectedFolders, protectedByText, hqLive: live !== null } };
}

/**
 * When the port is busy, ask 127.0.0.1 on that port who is there. This is the only outgoing connection the helper ever
 * makes, and only to its own port. Resolves true if another copy of this helper answers.
 */
function askExistingHelper(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/control/health', timeout: 2000 }, (res) => {
      let text = '';
      res.on('data', (c) => { if (text.length < 2000) text += c; });
      res.on('end', () => { try { resolve(JSON.parse(text).app === 'project-brain'); } catch { resolve(false); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (err) { console.error(err.message); process.exit(EXIT.REFUSED); }
  let helper;
  // createHelper makes the one shared check (startRefusal) before it makes the log or anything else; `main` gives it no second argument
  try { helper = createHelper(opts); } catch (err) {
    if (!err || !err.refused) throw err; // anything but the guard's own refusal is a crash, as before
    console.error(err.message);
    process.exit(EXIT.REFUSED);
  }
  process.on('uncaughtException', (err) => {
    helper.parts.log.write('error', 'crash', { code: errCode(err) });
    process.exit(EXIT.CRASH);
  });
  process.on('unhandledRejection', (err) => {
    helper.parts.log.write('error', 'crash', { code: errCode(err) });
    process.exit(EXIT.CRASH);
  });
  process.on('SIGTERM', () => helper.stop(EXIT.OK));
  process.on('SIGINT', () => helper.stop(EXIT.OK));
  helper.start();
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
  EXIT, ALIVE_MS, READER_STOP_MS, SHORT_PACES_TIMEOUT_MS, startAlive, SCRATCH_MARKER, PROJECT_SECTIONS,
  FLAGS_NEED_SCRATCH_HOME, FLAGS_NEVER_REAL_PORT, FLAGS_NEVER_REAL_LIST,
  HOOKS_NEED_SCRATCH_HOME, HOOKS_NEVER_REAL_PORT, HOOKS_NEVER_REAL_LIST, HOOKS_NEED_TEST_MODE,
  parseArgs, homeIsScratch, startKind, startRefusal, protectedFoldersFor, parseOnTopBody, plainPage, createHelper,
};
