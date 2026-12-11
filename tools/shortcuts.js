'use strict';
// The shortcuts tool (architecture-v4, 8.4 and 9.3; PRD DD86, criteria 54, 77 and 79; unit test U18, browser test E42; CLAUDE.md rule 22).
// It makes, reports and archives Project Brain's five shortcuts on Leon's own PC: the desktop icon, the three Start menu items in a
// "Project Brain" folder, and the Startup item that starts the helper when he signs in. A tool for Claude: the helper and the pages
// never load it.
//
//   node tools/shortcuts.js   (npm run shortcuts)    the same as --status
//   --status                         reports the five shortcuts field by field, Windows' start-up switch and config.json; writes nothing
//   --install                        makes the desktop shortcut and the three Start menu items, and config.json only when it is missing
//   --startup-on                     makes the Startup shortcut, and says so when Windows' record keeps it switched off (not used since PRD 2.8, D28: only if Leon asks)
//   --startup-off --why "<reason>"   moves the Startup shortcut into a new dated folder of Leon's archive, with an ARCHIVED.md
//   --archive-all --why "<reason>"   moves every Project Brain shortcut and the Start menu folder there, the same way
// Claude runs any mode but --status only with Leon's yes. No test runs this command line: the tests use the exported parts below, on
// marked scratch folders, with a made-up runner (U18) or the real PowerShell through scratchPowerShell (E42), and a made-up registry key.
//
// The rules (DD86; architecture 9.3; docs/designer-phase5-integrator.md):
//   - It never deletes. It never writes over a shortcut that is there, a config.json that differs, or an archive file. It moves only with
//     one rename into a dated folder it has just made (on Windows a rename replaces a file that is there, and fails across drives), never
//     with a copy and a removal, and refuses when Leon's archive folder is not there (it never makes PERSONAL FILES or _archive).
//   - It asks Windows for each folder (shortcut.ps1, mode folders), never a typed path. It reads Windows' record of the start-up switch
//     and never writes it.
//   - PowerShell is started by its full path, with an argument list, hidden, with a 30-second limit, never through a shell and never with
//     -Command. Every value is its own argument after its parameter name. A shortcut's arguments go only as a keyword (none, stop, start,
//     helper), which shortcut.ps1 turns into the text with its fixed map, and any value that is empty or starts with a dash is refused here
//     before PowerShell is called. The answer must be exactly one line of JSON (one leading byte order mark is taken off).
//   - It prints folders as <Desktop>, <Start menu>, <Startup> and <archive>, never a home path, and reads no environment variable.
//   - Its exported parts refuse any folder that is not inside a marked scratch folder (tools/scratch.js), and Windows' real record, as
//     createHelper refuses Leon's home (DD71); only the command line, through a value private to this module, works on his real folders.
//     That holds for its one exported way to start PowerShell too, scratchPowerShell: before any process starts it refuses the folders
//     mode, a -Path outside a marked scratch folder and a -KeyPath that names Windows' record (QA phase 5, Finding 1). The unchecked
//     runner is private to the command line.
const childProcess = require('node:child_process');
const nodeFs = require('node:fs');
const path = require('node:path');
const { insideMarkedScratch } = require('./scratch.js');

const ROOT = path.resolve(__dirname, '..');

// ---- PowerShell ------------------------------------------------------------------------------------------------------------------

const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const SCRIPT = path.join(__dirname, 'shortcut.ps1');
/** The fixed start of every PowerShell call: no profile, no questions, this one file. The parameters of the call come after it. */
const POWERSHELL_START = Object.freeze(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT]);
const RUN_LIMIT_MS = 30000;

// ---- The five shortcuts (architecture 9.3) ---------------------------------------------------------------------------------------

/** The fields every shortcut gets: the launcher, the project folder, the Hub icon (index 0), a normal window, no hotkey, no description. */
const TARGET = path.join(ROOT, 'launcher', 'bin', 'ProjectBrain.exe');
const WORKING_FOLDER = ROOT;
const ICON = path.join(ROOT, 'assets', 'icon', 'project-brain.ico');
const ICON_INDEX = 0;
const WINDOW_STYLE = 1;

/** The keyword map: the same four pairs as the fixed map in shortcut.ps1 (U18 and U25 check that both give exactly these). */
const ARGUMENTS_FOR_KEYWORD = Object.freeze({ none: '', stop: '--stop', start: '--start', helper: '--helper' });

/**
 * The five shortcuts: where each goes ('desktop', 'menu' for the Start menu's Project Brain folder, 'startup'), its file name, the keyword
 * PowerShell is given, and the arguments it must read back. No shortcut passes a helper flag (--test, --port, --dev, --sections; U25).
 */
const SHORTCUTS = Object.freeze([
  Object.freeze({ id: 'desktop', where: 'desktop', file: 'Project Brain.lnk', keyword: 'none', text: '' }),
  Object.freeze({ id: 'menu-open', where: 'menu', file: 'Project Brain.lnk', keyword: 'none', text: '' }),
  Object.freeze({ id: 'menu-stop', where: 'menu', file: 'Stop Project Brain helper.lnk', keyword: 'stop', text: '--stop' }),
  Object.freeze({ id: 'menu-start', where: 'menu', file: 'Start Project Brain helper.lnk', keyword: 'start', text: '--start' }),
  Object.freeze({ id: 'startup', where: 'startup', file: 'Project Brain helper.lnk', keyword: 'helper', text: '--helper' }),
]);
const STARTUP_SHORTCUT = SHORTCUTS.find((s) => s.where === 'startup');
/** The Start menu folder the three items go in, inside Windows' Programs folder. This tool makes it (not recursive) and archives it whole. */
const MENU_FOLDER_NAME = 'Project Brain';
/** Leon's archive folder, inside the desktop folder Windows gives. It must already be there. */
const ARCHIVE_PARTS = Object.freeze(['PERSONAL FILES', '_archive']);
/** Windows' record of the Task Manager switch, in the account's own registry (read only; architecture 9.3). Its value is the shortcut's file name. */
const RECORD_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder';
/** The helper's own folder in the local AppData folder Windows gives, and config.json in it (architecture Appendix C). */
const DATA_FOLDER_NAME = 'ProjectBrain';
const CONFIG_VERSION = 1;
const CONFIG_PORT = 47800;

// ---- Archive moves (architecture 9.3, "Archive moves") --------------------------------------------------------------------------

const RETRY_CODES = Object.freeze(new Set(['EPERM', 'EBUSY', 'EACCES']));
const RETRY_EVERY_MS = 100;
const RETRY_FOR_MS = 5000;
const MAX_SAME_DAY = 9; // a second archive folder the same day gets " (2)", then " (3)", up to " (9)"; then it refuses

/** A plain refusal: the tool stops and says why in one line. */
class Refusal extends Error {
  constructor(line) { super(line); this.name = 'Refusal'; this.refused = true; }
}

const errCode = (err) => (err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(err.code) ? err.code : 'ERR');
/** A code from shortcut.ps1's answer, in its fixed shape, or 'unknown'. Nothing else of the answer is printed. */
const answerCode = (x) => (typeof x === 'string' && /^[a-z][a-z-]{0,29}$/.test(x) ? x : 'unknown');

/** The arguments PowerShell is started with: the fixed start, then the parameters of one call. */
const powershellArgs = (args) => [...POWERSHELL_START, ...args];

/**
 * Starts the real Windows PowerShell once: by its full path, with an argument list, hidden, never through a shell, stopped after 30 seconds.
 * Resolves { stdout (the bytes), exitCode, timedOut } and never rejects. Nothing it is given or gets back is printed: a refusal by PowerShell
 * writes its error, with paths, to the error output, which is not read. Private to this module: the command line uses it through
 * realRunner, and every other caller through scratchPowerShell, which checks first (QA phase 5, Finding 1).
 */
function runPowerShell(args) {
  return new Promise((resolve) => {
    childProcess.execFile(POWERSHELL, powershellArgs(args), { windowsHide: true, timeout: RUN_LIMIT_MS, encoding: 'buffer', maxBuffer: 1024 * 1024, shell: false }, (err, stdout) => {
      const exitCode = err ? (typeof err.code === 'number' ? err.code : null) : 0;
      resolve({ stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0), exitCode, timedOut: !!(err && err.killed) });
    });
  });
}

/**
 * The runner of the command line (private): PowerShell's answer as text. A refusal, a failed start or a time-out gives a text that is not
 * one line of JSON.
 */
const realRunner = async (args) => (await runPowerShell(args)).stdout.toString('utf8');

/** shortcut.ps1's parameters, written in full. The scratch runner takes no other name, no short name, no colon form and no value by its place. */
const PS_PARAMS = Object.freeze(['Mode', 'Path', 'Target', 'ArgumentsKey', 'WorkingDirectory', 'Icon', 'KeyPath', 'ValueName']);

/**
 * Why scratchPowerShell must not start PowerShell with these arguments (a plain line), or null (QA phase 5, Finding 1). Refused:
 *   - a list that is not pairs of a parameter name, written in full and once, and a text value: PowerShell would also take a short name, a
 *     name with a colon, or a value by its place, any of which could get past the checks below;
 *   - a value that PowerShell could take for a parameter name (a dash, then the start of one);
 *   - the folders mode, whose answer names Leon's real folders (in any case);
 *   - a -Path whose folder is not inside a marked scratch folder (a folder not made yet, inside one, is accepted: E42's T3 needs it);
 *   - a -KeyPath that names Windows' own start-up record (StartupApproved, in any case).
 * Anything else goes to PowerShell as it is (a word outside a fixed list, an empty value, a keyword with dashes), so that E42 can see
 * PowerShell itself refuse them. Pure: it starts nothing and reads only whether the scratch markers are there.
 */
function scratchRunRefusal(args) {
  if (!Array.isArray(args) || args.length === 0 || args.length % 2 !== 0) return 'The arguments must be pairs of a parameter name and its value.';
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i];
    const value = args[i + 1];
    const named = typeof name === 'string' ? /^-([A-Za-z]+)$/.exec(name) : null;
    if (!named || !PS_PARAMS.includes(named[1]) || Object.hasOwn(values, named[1]) || typeof value !== 'string') {
      return 'Each name must be one of shortcut.ps1\'s parameters, written in full, once, with a text value.';
    }
    const asName = value.replace(/^-+/, '').split(':')[0].toLowerCase();
    if (value.startsWith('-') && PS_PARAMS.some((p) => p.toLowerCase().startsWith(asName))) return `The value after -${named[1]} could be taken for a parameter name.`;
    values[named[1]] = value;
  }
  if (!Object.hasOwn(values, 'Mode')) return 'There is no -Mode.';
  if (values.Mode.toLowerCase() === 'folders') return 'The folders mode names Leon\'s real folders: only the command line asks for them.';
  if (Object.hasOwn(values, 'Path') && !insideMarkedScratch(path.dirname(values.Path))) return 'The -Path is not inside a marked scratch folder.';
  if (Object.hasOwn(values, 'KeyPath') && /StartupApproved/i.test(values.KeyPath)) return 'The -KeyPath names Windows\' own start-up record: only the command line reads it.';
  return null;
}

/**
 * The one exported way to start PowerShell for shortcut.ps1 (E42 uses it, and so do Claude's scratch experiments; QA phase 5, Finding 1):
 * scratchRunRefusal is asked first, and a refusal rejects with a Refusal before any process starts. Otherwise PowerShell starts as for the
 * command line. Resolves { stdout (the bytes), exitCode, timedOut }.
 */
async function scratchPowerShell(args) {
  const refusal = scratchRunRefusal(args);
  if (refusal) throw new Refusal(refusal);
  return runPowerShell(args);
}

/**
 * One answer of shortcut.ps1: one leading byte order mark is taken off, then the text must be exactly one line of JSON (with or without a
 * line end) that is an object. Gives the object, or null for anything else (gap 2; U18 (5); T4).
 */
function parseAnswer(text) {
  if (typeof text !== 'string') return null;
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const m = /^([^\r\n]+)(?:\r?\n)?$/.exec(t);
  if (!m) return null;
  let value;
  try { value = JSON.parse(m[1]); } catch { return null; }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

/**
 * Asks shortcut.ps1 one thing through `runner`. Every value is its own argument after its parameter name; any value that is not a text, is
 * empty or starts with a dash is refused BEFORE the runner is called (PowerShell may read it as a parameter name). An answer that is not one
 * line of JSON is refused, and nothing more is done.
 */
async function ask(runner, mode, params = {}) {
  const args = [];
  for (const [name, value] of [['Mode', mode], ...Object.entries(params)]) {
    if (typeof value !== 'string' || value === '' || value.startsWith('-')) throw new Refusal(`A value for -${name} was empty or started with a dash, so PowerShell was not asked. Nothing more was done.`);
    args.push('-' + name, value);
  }
  let text;
  try { text = await runner(args); } catch { throw new Refusal('PowerShell could not be asked. Nothing more was done.'); }
  const answer = parseAnswer(text);
  if (!answer) throw new Refusal('The answer from PowerShell was not one line of JSON. Nothing more was done.');
  return answer;
}

// ---- Comparing what Windows reads back -------------------------------------------------------------------------------------------

const FIELD_WORDS = Object.freeze({ target: 'target', arguments: 'arguments', workingDirectory: 'working folder', icon: 'icon', windowStyle: 'window style', hotkey: 'hotkey', description: 'description' });

/** The fields one shortcut must read back (architecture 9.3). */
function designedFields(shortcut) {
  return { target: TARGET, arguments: shortcut.text, workingDirectory: WORKING_FOLDER, icon: `${ICON},${ICON_INDEX}`, windowStyle: WINDOW_STYLE, hotkey: '', description: '' };
}

/**
 * The icon, compared loosely (architecture 9.3; integrator 27.4): the form Windows gives back is not documented, so the text is split at
 * its last comma, both parts trimmed, and compared as a path (not case sensitive) and a whole number.
 */
function sameIcon(readBack, iconPath = ICON, index = ICON_INDEX) {
  if (typeof readBack !== 'string') return false;
  const comma = readBack.lastIndexOf(',');
  if (comma === -1) return false;
  const file = readBack.slice(0, comma).trim();
  const number = readBack.slice(comma + 1).trim();
  return /^-?\d+$/.test(number) && Number(number) === index && file.toLowerCase() === iconPath.toLowerCase();
}

/** The names of the fields that are not as designed (all of them when there are no fields). */
function fieldsThatDiffer(fields, shortcut) {
  if (!fields || typeof fields !== 'object') return Object.keys(FIELD_WORDS);
  const want = designedFields(shortcut);
  return Object.keys(FIELD_WORDS).filter((name) => (name === 'icon' ? !sameIcon(fields.icon) : fields[name] !== want[name]));
}

/**
 * Windows' start-up switch from the record's answer: no value means no record (on); a first byte of 2 or 6 means on and 3 off (forensic
 * and community sources, no Microsoft page; integrator 25.3); anything else is "unknown (first byte N)".
 */
function switchState(answer) {
  if (!answer || answer.found !== true) return { state: 'on', words: 'no record (on)' };
  const b = answer.firstByte;
  if (b === 2 || b === 6) return { state: 'on', words: `on (first byte ${b})` };
  if (b === 3) return { state: 'off', words: 'off (first byte 3)' };
  return { state: 'unknown', words: `unknown (first byte ${Number.isInteger(b) && b >= 0 && b <= 255 ? b : 'none'})` };
}

// ---- The scratch-folder guard (DD86, as DD71) -------------------------------------------------------------------------------------

/** A value only this module holds: with it, the folders are Leon's real ones (the command line). The exported parts never get it. */
const REAL_FOLDERS = Symbol('the real folders: the command line of tools/shortcuts.js only');

// The guard itself is insideMarkedScratch of tools/scratch.js: a folder inside a marked scratch folder, by its path and by its real path (a
// link or junction inside a scratch folder cannot lead out of it). It reads with Node's own file calls, so a made-up fs cannot answer for it.

// ---- Printing ----------------------------------------------------------------------------------------------------------------------

const two = (n) => String(n).padStart(2, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The local date, YYYY-MM-DD (the archive folder's name). */
const dayText = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** The local date and time to the second (the time a shortcut was made, for the Tester's criterion 53 lists). */
const timeText = (ms) => { const d = new Date(ms); return `${dayText(ms)} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
/** The local date and time in words, for ARCHIVED.md: "13 November 2026, 14:02". */
const leonTime = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`; };

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Any path under a user folder of Windows (a drive, then the users folder, then a name) loses that start: "<home>". */
const hideHome = (s) => s.replace(/\b([A-Za-z]):([\\/]+)([^\\/\r\n"'<>|]+)([\\/]+)([^\\/\r\n"'<>|]+)/g, (m, drive, a, top) => (top.toLowerCase() === 'users' ? '<home>' : m));

// ---- The tool --------------------------------------------------------------------------------------------------------------------

/**
 * Makes the tool. Everything it touches is given, and read once:
 *   runner      (args) => Promise of PowerShell's answer text: the command line's own (private) runner, E42's wrapper around
 *               scratchPowerShell, or a made-up one (U18)
 *   folders     { desktop, programs, startup, localAppData }: what Windows gives, or scratch stand-ins
 *   recordKey   the registry key of Windows' record, under HKEY_CURRENT_USER: RECORD_KEY, or a made-up one
 *   fs          Node's fs, or a stand-in that writes calls down (U18)
 *   clock       { now() in ms, sleep(ms) => Promise } (the archive folder's date, the times printed, the waits of a move that is tried again)
 * It refuses (throws a Refusal) before any call when a folder is not inside a marked scratch folder, or the key is Windows' real record,
 * unless the private value of the command line is given.
 * Gives { status, install, startupOn, startupOff(why), archiveAll(why) }; each resolves { code: 0 or 1, lines: [...] } and prints nothing.
 */
function createShortcutsTool(options) {
  const o = options !== null && typeof options === 'object' ? options : {};
  const real = o[REAL_FOLDERS] === true;
  const given = o.folders !== null && typeof o.folders === 'object' ? o.folders : {};
  const folders = { desktop: given.desktop, programs: given.programs, startup: given.startup, localAppData: given.localAppData };
  const recordKey = o.recordKey;
  const runner = o.runner;
  const fs = o.fs || nodeFs;
  const givenClock = o.clock !== null && typeof o.clock === 'object' ? o.clock : {};
  const now = typeof givenClock.now === 'function' ? givenClock.now : Date.now;
  const sleep = typeof givenClock.sleep === 'function' ? givenClock.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  for (const value of Object.values(folders)) {
    if (typeof value !== 'string' || value === '' || !path.isAbsolute(value)) throw new Refusal('The shortcuts tool needs four full folder paths: desktop, programs, startup and localAppData.');
  }
  if (typeof runner !== 'function') throw new Refusal('The shortcuts tool needs a runner.');
  if (typeof recordKey !== 'string' || recordKey === '') throw new Refusal('The shortcuts tool needs the key of the start-up record.');
  if (!real) {
    for (const value of Object.values(folders)) {
      if (!insideMarkedScratch(value)) throw new Refusal('The shortcuts tool works only on folders inside a marked scratch folder, except from its own command line (DD86).');
    }
    if (/StartupApproved/i.test(recordKey)) throw new Refusal('Only the command line of the shortcuts tool reads Windows\' own start-up record. A test gives a made-up key.');
  }

  const placeOf = { desktop: folders.desktop, menu: path.join(folders.programs, MENU_FOLDER_NAME), startup: folders.startup };
  const menuFolder = placeOf.menu;
  const archiveFolder = path.join(folders.desktop, ...ARCHIVE_PARTS);
  const configFile = path.join(folders.localAppData, DATA_FOLDER_NAME, 'config.json');
  const fileOf = (s) => path.join(placeOf[s.where], s.file);

  // the folders as the lines show them, the longest first (the Startup folder is inside Programs, the archive inside the desktop folder)
  const marks = [[archiveFolder, '<archive>'], [folders.startup, '<Startup>'], [folders.programs, '<Start menu>'], [folders.desktop, '<Desktop>']]
    .sort((a, b) => b[0].length - a[0].length)
    .map(([folder, mark]) => [new RegExp(escapeRe(folder), 'gi'), mark]);
  /** A text as it may be printed: the four folders by their marks, any other path under a user folder as <home>, one line. */
  function show(text) {
    let s = String(text).replace(/[\u0000-\u001f\u007f]/g, '?');
    for (const [re, mark] of marks) s = s.replace(re, mark);
    return hideHome(s);
  }
  const fieldsLine = (f) => '  ' + [
    `target ${show(f.target)}`, `arguments ${f.arguments === '' ? '(none)' : show(f.arguments)}`, `working folder ${show(f.workingDirectory)}`,
    `icon ${show(f.icon)}`, `window style ${show(f.windowStyle)}`, `hotkey ${f.hotkey === '' ? '(none)' : show(f.hotkey)}`,
    `description ${f.description === '' ? '(none)' : show(f.description)}`,
  ].join('; ');

  /** 'none' when nothing is at the path, 'there' when something is (a file, a folder or a link), 'unknown' when it cannot be looked at. */
  function presence(p) {
    try { fs.lstatSync(p); return 'there'; } catch (err) { return errCode(err) === 'ENOENT' || errCode(err) === 'ENOTDIR' ? 'none' : 'unknown'; }
  }
  function isFolder(p) {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
  }

  /**
   * One shortcut that is there: read back and compared, field by field. Never written. `missing` is true only when nothing is at its
   * path (the one state the report excuses for the Startup shortcut, PRD 2.8, D28).
   */
  async function report(s) {
    const file = fileOf(s);
    const name = show(file);
    const there = presence(file);
    if (there === 'none') return { ok: false, missing: true, lines: [`${name}: missing`] };
    if (there === 'unknown') return { ok: false, lines: [`${name}: could not be looked at`] };
    const a = await ask(runner, 'read', { Path: file });
    if (a.ok !== true) return { ok: false, lines: [`${name}: could not be read (${answerCode(a.error)})`] };
    if (a.there !== true || !a.fields) return { ok: false, lines: [`${name}: something is there, but not a shortcut file`] };
    const differ = fieldsThatDiffer(a.fields, s);
    return { ok: differ.length === 0, lines: [`${name}: ${differ.length ? `there, different (${differ.map((d) => FIELD_WORDS[d]).join(', ')})` : 'there, as designed'}`, fieldsLine(a.fields)] };
  }

  /**
   * The Start menu's Project Brain folder, made just before the first Start menu shortcut is made: not recursive (Programs must be there);
   * a folder that is already there is used as it is; any other error means refuse. Gives null, or the refusal's line.
   */
  function makeMenuFolder() {
    try { fs.mkdirSync(menuFolder); return null; } catch (err) {
      return errCode(err) === 'EEXIST' ? null : `The Start menu folder ${show(menuFolder)} could not be made (${errCode(err)}). Nothing more was done.`;
    }
  }

  /**
   * One shortcut: when something is there it is only read back and reported; otherwise it is made, read back and compared. `run` is the
   * mode's own note of whether the Start menu folder was made (or found) already in this run.
   */
  async function makeOrReport(s, run = { menuReady: false }) {
    const file = fileOf(s);
    const name = show(file);
    const there = presence(file);
    if (there === 'there') return report(s); // never written over
    if (there === 'unknown') return { ok: false, lines: [`${name}: could not be looked at, so it was not made`] };
    if (s.where === 'menu' && !run.menuReady) {
      const refused = makeMenuFolder();
      if (refused) return { ok: false, stop: true, lines: [refused] };
      run.menuReady = true;
    }
    const a = await ask(runner, 'create', { Path: file, Target: TARGET, ArgumentsKey: s.keyword, WorkingDirectory: WORKING_FOLDER, Icon: ICON });
    if (a.ok !== true) return { ok: false, lines: [`${name}: not made (${answerCode(a.error)})`] };
    const madeAt = timeText(now());
    const differ = fieldsThatDiffer(a.fields, s);
    return {
      ok: differ.length === 0,
      lines: [`${name}: made at ${madeAt} (local time); read back ${differ.length ? `different (${differ.map((d) => FIELD_WORDS[d]).join(', ')})` : 'as designed'}`, ...(a.fields ? [fieldsLine(a.fields)] : [])],
    };
  }

  /** config.json as it is: missing, the same as designed, or different (with the names of the fields that differ). Read only. */
  function readConfig() {
    let text;
    try { text = fs.readFileSync(configFile, 'utf8'); } catch (err) { return errCode(err) === 'ENOENT' ? { state: 'missing' } : { state: 'unreadable', code: errCode(err) }; }
    let c;
    try { c = JSON.parse(text); } catch { return { state: 'different', fields: ['not JSON'] }; }
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { state: 'different', fields: ['not an object'] };
    const differ = [];
    if (c.version !== CONFIG_VERSION) differ.push('version');
    if (c.port !== CONFIG_PORT) differ.push('port');
    if (typeof c.node !== 'string' || c.node.toLowerCase() !== process.execPath.toLowerCase()) differ.push('node');
    const extra = Object.keys(c).filter((k) => !['version', 'port', 'node'].includes(k));
    if (extra.length) differ.push('other fields');
    return differ.length ? { state: 'different', fields: differ } : { state: 'same' };
  }
  const configText = () => JSON.stringify({ version: CONFIG_VERSION, port: CONFIG_PORT, node: process.execPath }, null, 2) + '\n';

  async function readSwitch() {
    const a = await ask(runner, 'record', { KeyPath: recordKey, ValueName: STARTUP_SHORTCUT.file });
    if (a.ok !== true) return { state: 'unread', line: `Windows' start-up switch for ${STARTUP_SHORTCUT.file}: could not be read (${answerCode(a.error)})` };
    const st = switchState(a);
    return { state: st.state, line: `Windows' start-up switch for ${STARTUP_SHORTCUT.file}: ${st.words}` };
  }
  const OFF_ADVICE = 'Windows keeps it switched off, so it will not start at sign-in. Only Leon switches it on: Task Manager, Startup apps, Project Brain (it may say Project Brain helper), Enable; or Settings, Apps, Startup.';

  /** Runs one mode; a refusal stops it, and its line is the last. */
  const guarded = (title, fn) => async (...args) => {
    const lines = [title];
    try {
      const code = await fn(lines, ...args);
      return { code, lines };
    } catch (err) {
      if (!err || !err.refused) throw err;
      lines.push(err.message);
      return { code: 1, lines };
    }
  };

  /**
   * The Startup shortcut is optional since PRD 2.8 (D28): Leon chose that Project Brain starts only when he opens it, so none was made.
   * When it is missing, the report says so on its usual line, adds this line right after it, and does not count it as a fault. When it is
   * there and different, not a shortcut file, or could not be read or looked at, the exit is still 1 (proofs WM74 and WM75).
   */
  const STARTUP_NOT_MADE = '  not made on purpose: Leon chose that Project Brain starts only when he opens it (15 November 2026)';

  const status = guarded('Project Brain shortcuts, --status: a report only. Nothing is written.', async (lines) => {
    let ok = true;
    for (const s of SHORTCUTS) {
      const r = await report(s);
      lines.push(...r.lines);
      if (s === STARTUP_SHORTCUT && r.missing === true) lines.push(STARTUP_NOT_MADE);
      else if (!r.ok) ok = false;
    }
    lines.push((await readSwitch()).line);
    const cfg = readConfig();
    if (cfg.state !== 'same') ok = false;
    lines.push(`config.json: ${cfg.state === 'same' ? 'as designed' : cfg.state === 'missing' ? 'missing' : cfg.state === 'unreadable' ? `could not be read (${cfg.code})` : `different (${cfg.fields.join(', ')})`}`);
    return ok ? 0 : 1;
  });

  const install = guarded('Project Brain shortcuts, --install: the desktop shortcut, the three Start menu items, and config.json if it is missing.', async (lines) => {
    // config.json comes first: one that is there and differs stops everything, before anything is written
    const cfg = readConfig();
    if (cfg.state === 'different') { lines.push(`config.json is there and different (${cfg.fields.join(', ')}). Nothing was written.`); return 1; }
    if (cfg.state === 'unreadable') { lines.push(`config.json could not be read (${cfg.code}). Nothing was written.`); return 1; }
    if (cfg.state === 'missing') {
      try { fs.writeFileSync(configFile, configText(), { flag: 'wx' }); } catch (err) {
        lines.push(`config.json could not be written (${errCode(err)}). Nothing more was done.`);
        return 1;
      }
      lines.push('config.json: made (version 1, port 47800, the Node that ran this tool)');
    } else lines.push('config.json: there, as designed');
    let ok = true;
    const run = { menuReady: false };
    for (const s of SHORTCUTS.filter((x) => x.where !== 'startup')) {
      const r = await makeOrReport(s, run);
      lines.push(...r.lines);
      if (!r.ok) ok = false;
      if (r.stop) return 1;
    }
    return ok ? 0 : 1;
  });

  const startupOn = guarded('Project Brain shortcuts, --startup-on: the Startup shortcut, which starts the helper when Leon signs in.', async (lines) => {
    const r = await makeOrReport(STARTUP_SHORTCUT);
    lines.push(...r.lines);
    const sw = await readSwitch();
    lines.push(sw.line);
    if (sw.state === 'off') lines.push(OFF_ADVICE);
    return r.ok ? 0 : 1;
  });

  /**
   * The dated folder for one archive, made with one mkdir that is not recursive (the archive folder must be there): EEXIST means try the
   * next name, " (2)" up to " (9)"; any other error means refuse.
   */
  function makeDatedFolder(title) {
    const day = dayText(now());
    for (let n = 1; n <= MAX_SAME_DAY; n++) {
      const name = `${day} ${title}${n === 1 ? '' : ` (${n})`}`;
      const folder = path.join(archiveFolder, name);
      try { fs.mkdirSync(folder); return { folder }; } catch (err) {
        if (errCode(err) !== 'EEXIST') return { error: `The archive folder could not be made (${errCode(err)}). Nothing was moved.` };
      }
    }
    return { error: `There are already ${MAX_SAME_DAY} archive folders for today. Nothing was moved.` };
  }

  /**
   * One move: one rename into the new folder, never onto a name that is there (a rename on Windows would replace it). EPERM, EBUSY and
   * EACCES are tried again every 100 ms for up to 5 seconds (an Explorer window, an antivirus or the indexer may hold it a moment); any
   * other error, or one that lasts, gives its code.
   */
  async function moveOne(from, to) {
    const started = now();
    for (;;) {
      if (presence(to) !== 'none') return { ok: false, code: 'EEXIST' };
      try { fs.renameSync(from, to); return { ok: true }; } catch (err) {
        const c = errCode(err);
        if (!RETRY_CODES.has(c) || now() - started >= RETRY_FOR_MS) return { ok: false, code: c };
        await sleep(RETRY_EVERY_MS);
      }
    }
  }

  /** The names in the Start menu folder, for ARCHIVED.md (names only, sorted). */
  function namesIn(folder) {
    try { return fs.readdirSync(folder).sort((a, b) => a.localeCompare(b)); } catch { return []; }
  }

  /** --startup-off and --archive-all: refuse without a reason or an archive folder; make the dated folder; move; write ARCHIVED.md. */
  async function archive(lines, { why, title, items, kind }) {
    const reason = typeof why === 'string' ? why.trim() : '';
    if (reason === '' || /[\r\n]/.test(reason)) { lines.push('This needs --why with Leon\'s reason, on one line. Nothing was moved and nothing was made.'); return 1; }
    if (!isFolder(archiveFolder)) { lines.push(`Leon's archive folder ${show(archiveFolder)} is not there. Nothing was moved and nothing was made.`); return 1; }
    const present = items.filter((it) => presence(it.from) === 'there');
    if (!present.length) { lines.push('There is nothing to move. Nothing was moved and nothing was made.'); return 1; }
    for (const it of present) if (it.isMenu) it.holds = namesIn(it.from);
    const made = makeDatedFolder(title);
    if (made.error) { lines.push(made.error); return 1; }
    lines.push(`Made the folder ${show(made.folder)}`);
    const moved = [];
    let failed = null;
    for (const it of present) {
      const to = path.join(made.folder, path.basename(it.from));
      const r = await moveOne(it.from, to);
      if (!r.ok) { failed = { it, code: r.code }; break; } // stop: the rest is not tried
      moved.push(it);
      lines.push(`Moved ${show(it.from)} to ${show(to)}`);
    }
    const note = archivedNote({ kind, when: now(), why: reason, moved, failed, notTried: failed ? present.slice(present.indexOf(failed.it) + 1) : [] });
    const noteFile = path.join(made.folder, 'ARCHIVED.md');
    let noted = true;
    try { fs.writeFileSync(noteFile, note, { flag: 'wx' }); lines.push(`Wrote ${show(noteFile)}`); } catch (err) {
      noted = false;
      lines.push(`ARCHIVED.md could not be written (${errCode(err)}).`);
    }
    if (failed) lines.push(`Stopped: ${show(failed.it.from)} could not be moved (${failed.code}). ${moved.length ? 'What moved is listed above and in ARCHIVED.md.' : 'Nothing was moved.'}`);
    if (!failed && kind === 'startup') lines.push('A helper that is running goes on until the next sign-out.');
    return failed || !noted ? 1 : 0;
  }

  const startupOff = guarded('Project Brain shortcuts, --startup-off: the Startup shortcut moves into Leon\'s archive.', (lines, why) => archive(lines, {
    why, kind: 'startup', title: 'Project Brain helper start-up',
    items: [{ from: fileOf(STARTUP_SHORTCUT), what: 'startup' }],
  }));

  const archiveAll = guarded('Project Brain shortcuts, --archive-all: every Project Brain shortcut and the Start menu folder move into Leon\'s archive.', (lines, why) => archive(lines, {
    why, kind: 'all', title: 'Project Brain shortcuts',
    items: [
      { from: fileOf(SHORTCUTS[0]), what: 'desktop' },
      { from: menuFolder, what: 'menu', isMenu: true },
      { from: fileOf(STARTUP_SHORTCUT), what: 'startup' },
    ],
  }));

  return { status, install, startupOn, startupOff, archiveAll };
}

// ---- ARCHIVED.md (the words Leon reads: the Humanizer's verdict of docs/humanizer-phase5.md, section 3, is applied) -------------

const ITEM_WORDS = {
  startup: { what: 'Project Brain helper.lnk, from your Startup folder. It starts Project Brain\'s helper when you sign in to Windows.', back: 'Move Project Brain helper.lnk back into your Startup folder. To open that folder, press the Windows key and R together, type shell:startup and press Enter.' },
  desktop: { what: 'Project Brain.lnk, the Project Brain icon on your desktop.', back: 'Move Project Brain.lnk back onto your desktop.' },
  menu: { what: 'The Project Brain folder of your Start menu.', back: 'Move the Project Brain folder back into your Start menu\'s folder. To open that folder, press the Windows key and R together, type shell:programs and press Enter.' },
};

/**
 * The text of ARCHIVED.md: what was moved, where it was, the date, the reason, and how to bring it back (DD86). `moved`, `failed` and
 * `notTried` are the items of the archive; `when` is the time in ms. Names only: no path is written. It follows what really moved (the
 * Designer's QA rulings, 1.7 question 2): the heading says "archived" when everything moved, "partly archived" when some did, and "not
 * archived" when nothing did; "How to bring it back" comes only when something moved, and its last line names only the commands that need
 * (--install for the desktop shortcut or the Start menu folder, --startup-on for the Startup shortcut); when nothing moved, one line says
 * there is nothing to bring back.
 */
function archivedNote({ kind, when, why, moved, failed = null, notTried = [] }) {
  const out = [];
  const state = moved.length === 0 ? 'not archived' : failed ? 'partly archived' : 'archived';
  out.push(`# Project Brain: ${kind === 'startup' ? 'the start-up shortcut' : 'the shortcuts'}, ${state}`, '');
  out.push(`Date: ${leonTime(when)}.`, '');
  out.push(`Why: ${why}`, '');
  out.push('What was moved into this folder:', '');
  if (!moved.length) out.push('- Nothing.');
  for (const it of moved) {
    out.push(`- ${ITEM_WORDS[it.what].what}`);
    if (it.isMenu) out.push(`  It held: ${it.holds && it.holds.length ? it.holds.join(', ') : 'nothing'}.`);
  }
  out.push('');
  if (failed) {
    out.push('Not moved:', '');
    out.push(`- ${ITEM_WORDS[failed.it.what].what} Windows did not let it move (${failed.code}), so it is still where it was.`);
    for (const it of notTried) out.push(`- ${ITEM_WORDS[it.what].what} It was not tried, so it is still where it was.`);
    out.push('');
  }
  if (kind === 'startup' && moved.length) out.push('Project Brain no longer starts by itself when you sign in. It still starts when you double-click its icon.', '');
  if (moved.length) {
    out.push('How to bring it back:', '');
    for (const it of moved) out.push(`- ${ITEM_WORDS[it.what].back}`);
    const install = moved.some((it) => it.what === 'desktop' || it.what === 'menu');
    const startup = moved.some((it) => it.what === 'startup');
    out.push(`- Or ask Claude to run: node tools/shortcuts.js ${install && startup ? '--install, then --startup-on' : install ? '--install' : '--startup-on'}`);
  } else {
    out.push('Nothing was moved, so there is nothing to bring back.');
  }
  out.push('');
  return out.join('\n');
}

// ---- The command line ------------------------------------------------------------------------------------------------------------

const MODE_WORDS = Object.freeze({ '--status': 'status', '--install': 'install', '--startup-on': 'startupOn', '--startup-off': 'startupOff', '--archive-all': 'archiveAll' });

/** The command line's words: { mode, why }, or { error } with a plain line (exit 2). No word means --status. */
function parseArgs(argv) {
  let mode = null;
  let why = null;
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === '--why') {
      const next = argv[i + 1];
      if (why !== null || typeof next !== 'string' || next.trim() === '' || next.startsWith('--')) return { error: '--why needs Leon\'s reason in quotes, once.' };
      why = next;
      i++;
    } else if (Object.hasOwn(MODE_WORDS, word)) {
      if (mode !== null) return { error: 'Give one mode only: --status, --install, --startup-on, --startup-off or --archive-all.' };
      mode = MODE_WORDS[word];
    } else {
      return { error: 'The shortcuts tool knows only --status, --install, --startup-on, --startup-off --why "...", and --archive-all --why "...".' };
    }
  }
  mode = mode || 'status';
  const needsWhy = mode === 'startupOff' || mode === 'archiveAll';
  if (needsWhy && why === null) return { error: 'This mode needs --why with Leon\'s reason, in quotes.' };
  if (!needsWhy && why !== null) return { error: '--why goes only with --startup-off or --archive-all.' };
  return { mode, why };
}

/** The command line: Leon's real folders, from Windows. Prints plain lines; resolves the exit code (0, 1, or 2 for a word it does not know). */
async function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) { console.error(parsed.error); return 2; }
  let tool;
  try {
    const a = await ask(realRunner, 'folders');
    if (a.ok !== true) throw new Refusal('Windows did not give its folders. Nothing was done.');
    tool = createShortcutsTool({ runner: realRunner, folders: { desktop: a.desktop, programs: a.programs, startup: a.startup, localAppData: a.localAppData }, recordKey: RECORD_KEY, [REAL_FOLDERS]: true });
  } catch (err) {
    if (!err || !err.refused) throw err;
    console.log(err.message);
    return 1;
  }
  const result = parsed.mode === 'startupOff' || parsed.mode === 'archiveAll' ? await tool[parsed.mode](parsed.why) : await tool[parsed.mode]();
  for (const line of result.lines) console.log(line);
  return result.code;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });

module.exports = {
  ROOT, POWERSHELL, SCRIPT, POWERSHELL_START, RUN_LIMIT_MS, TARGET, WORKING_FOLDER, ICON, ICON_INDEX, WINDOW_STYLE, ARGUMENTS_FOR_KEYWORD,
  SHORTCUTS, MENU_FOLDER_NAME, ARCHIVE_PARTS, RECORD_KEY, DATA_FOLDER_NAME, RETRY_CODES, RETRY_EVERY_MS, RETRY_FOR_MS, MAX_SAME_DAY,
  PS_PARAMS, Refusal, powershellArgs, scratchRunRefusal, scratchPowerShell, parseAnswer, ask, sameIcon, fieldsThatDiffer, designedFields,
  switchState, insideMarkedScratch, archivedNote, parseArgs, createShortcutsTool,
};
