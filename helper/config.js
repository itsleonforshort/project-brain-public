'use strict';
// Reads and checks sections.json (architecture-v2, 4.2, with the id rule of architecture-v4, Appendix A; unit test U1).
// HQ is built in and never in the file (DD1), so a typo in the file can never hand HQ powers to a client section.
// An entry may only have the keys id, name, group and brain: it cannot name a preload, a session, a kind and so on.
//
// The pure checks (validateConfigObject) touch no disk. loadConfig adds the checks that need the disk: the folder and the
// page exist, and the folder's real path is not a drive root, not Project Brain's own folder, not Claude Code's folder,
// and not inside, around or equal to another section's folder. Read only.
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');
const { RESERVED_IDS } = require('./hosts');

const MAX_SECTIONS = 30;
const ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
const GROUP_RE = /^[A-Za-z0-9 ]{1,20}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const ENTRY_KEYS = new Set(['id', 'name', 'group', 'brain']);
const WINDOWS_DEVICE_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

// A broken entry is shown at the stand-in address `invalid-<n>.localhost` (n is its place in the list, from 1: see firstLook). So no
// real section may have an id that starts with this, or a real entry called `invalid-1` would share one address with a broken first
// entry (DD73, architecture Appendix A, unit test U1).
const STAND_IN_PREFIX = 'invalid-';

/** The id rule: lower-case letters, digits and single hyphens, starting with a letter, not ending in "-", not reserved or a stand-in. */
function checkId(id, taken) {
  if (typeof id !== 'string' || !ID_RE.test(id) || id.includes('--') || id.endsWith('-')) return 'id';
  if (RESERVED_IDS.includes(id) || id.startsWith(STAND_IN_PREFIX)) return 'id-reserved';
  if (taken.has(id)) return 'id-duplicate';
  return null;
}

/** A plain file name ending .html: no slash, backslash, colon or "..", and not a Windows device name. */
function checkPageName(page) {
  if (typeof page !== 'string' || page.length < 6 || page.length > 120 || !/\.html$/i.test(page)) return 'page';
  if (/[\\/:]/.test(page) || page.includes('..') || CONTROL_RE.test(page)) return 'page';
  if (/[*?"<>|]/.test(page) || page.endsWith(' ') || page.startsWith('.')) return 'page';
  const base = page.split('.')[0];
  if (WINDOWS_DEVICE_RE.test(base)) return 'page';
  return null;
}

// A brain folder is a drive letter and a plain Windows path. A colon anywhere after the drive letter's own is not part of a folder's name: on
// NTFS it starts a data stream or an index name (`C:\Brain::$INDEX_ALLOCATION` is the folder `C:\Brain` itself, `C:\Brain\x.txt:stream` is a
// stream of a file). The shape rule below refuses such a folder as `folder-relative` before any disk call, and the text compare (`norm`) cuts
// the stream away, so a list that spells a protected folder this way is still seen to name it (DD75; Tester phase 3, F1).
const PLAIN_FOLDER_RE = /^[A-Za-z]:\\[^:]*$/;
/** The path with every NTFS stream name cut away (the drive letter's colon stays): `C:\Brain::$INDEX_ALLOCATION\_app` is `C:\Brain\_app`. */
const withoutStreams = (p) => p.replace(/^([A-Za-z]:)([\s\S]*)$/, (_all, drive, rest) => drive + rest.replace(/:[^\\/]*/g, ''));
const norm = (p) => withoutStreams(path.resolve(p)).replace(/[\\/]+$/, '').toLowerCase();
const isInsideOrSame = (inner, outer) => inner === outer || inner.startsWith(outer + path.sep);

/**
 * Does this folder name, taken as TEXT (the disk is not asked anything), lie at, inside or around one of the folders in
 * `protectedNorm` (already tidied with norm: full path, letter case, no trailing slash)? The same rule folderProblem uses on a real
 * path, here used before any disk call (DD75: in a test start the project's own brain folders are protected this way).
 */
const overlapsText = (folder, protectedNorm) => {
  const n = norm(folder);
  return protectedNorm.some((p) => isInsideOrSame(n, p) || isInsideOrSame(p, n));
};

/**
 * The brain folders a sections.json text names, as written: every entry that has an object `brain` with a text `folder`, valid or
 * not. Never throws: a text that cannot be read as a list names none. Only text is looked at, nothing in a client folder (DD75).
 */
function brainFoldersIn(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return []; }
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections)) return [];
  const out = [];
  for (const e of obj.sections) {
    if (e && typeof e === 'object' && e.brain && typeof e.brain === 'object' && typeof e.brain.folder === 'string') out.push(e.brain.folder);
  }
  return out;
}

/** Does this list's text name a brain folder at, inside or around one of `folders` (compared as text, with the folder rules' tidying)? */
function listNamesFolderOf(text, folders) {
  const fixed = folders.map(norm);
  return brainFoldersIn(text).some((f) => overlapsText(f, fixed));
}

/**
 * The pure checks. Returns { fileProblem, entries: [{ index, entry, id, problem }] } where problem is null or a reason code.
 * `fileProblem` is null or 'shape' | 'version' | 'too-many' | 'keys'. No disk is touched.
 */
function validateConfigObject(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { fileProblem: 'shape', entries: [] };
  if (Object.keys(obj).some((k) => k !== 'version' && k !== 'sections')) return { fileProblem: 'keys', entries: [] };
  if (obj.version !== 1) return { fileProblem: 'version', entries: [] };
  if (!Array.isArray(obj.sections)) return { fileProblem: 'shape', entries: [] };
  if (obj.sections.length > MAX_SECTIONS) return { fileProblem: 'too-many', entries: [] };
  const taken = new Set();
  const entries = obj.sections.map((entry, index) => {
    const out = { index, entry, id: null, problem: null };
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { out.problem = 'entry'; return out; }
    if (Object.keys(entry).some((k) => !ENTRY_KEYS.has(k))) out.problem = 'unknown-key';
    const idProblem = checkId(entry.id, taken);
    if (idProblem) out.problem = out.problem || idProblem; // a bad, reserved or repeated id never becomes an address
    else { out.id = entry.id; taken.add(entry.id); }
    if (!out.problem && (typeof entry.name !== 'string' || entry.name.length < 1 || entry.name.length > 60 || CONTROL_RE.test(entry.name))) out.problem = 'name';
    if (!out.problem && entry.group !== undefined && (typeof entry.group !== 'string' || !GROUP_RE.test(entry.group))) out.problem = 'group';
    if (!out.problem) {
      const b = entry.brain;
      if (b === undefined || b === null) { /* a placeholder */ } else if (typeof b !== 'object' || Array.isArray(b) || Object.keys(b).sort().join() !== 'folder,page') out.problem = 'brain-shape';
      else if (typeof b.folder !== 'string' || !path.win32.isAbsolute(b.folder) || !PLAIN_FOLDER_RE.test(b.folder) || CONTROL_RE.test(b.folder)) out.problem = 'folder-relative';
      else out.problem = checkPageName(b.page);
    }
    return out;
  });
  return { fileProblem: null, entries };
}

/**
 * The first look at one entry, before the disk is asked. Gives { section } when that already settles it (a broken entry, or a
 * placeholder), or { base, brain } when the brain's folder and page must be checked on the disk.
 */
function firstLook(e) {
  const entry = e.entry && typeof e.entry === 'object' ? e.entry : {};
  const shown = typeof entry.name === 'string' && entry.name.length >= 1 ? entry.name.replace(CONTROL_RE, '').slice(0, 60) || 'Section' : 'Section';
  const base = { id: e.id || `${STAND_IN_PREFIX}${e.index + 1}`, name: shown, group: typeof entry.group === 'string' && GROUP_RE.test(entry.group) ? entry.group : null };
  if (e.problem) return { section: { ...base, kind: 'placeholder', state: 'error', problem: e.problem, brain: null } };
  if (!entry.brain) return { section: { ...base, kind: 'placeholder', state: 'notbuilt', problem: null, brain: null } };
  return { base, brain: entry.brain };
}

const brokenSection = (base, problem) => ({ ...base, kind: 'placeholder', state: 'error', problem, brain: null });
const goodSection = (base, folder, page) => ({ ...base, kind: 'brain', state: 'ok', problem: null, brain: { folder, page } });

/** The rules on a folder's real path that need no disk: a drive root, a protected folder, or a folder that overlaps an earlier one. */
function folderProblem(real, protectedNorm, claimed) {
  const n = norm(real);
  if (path.parse(real).root.toLowerCase().replace(/[\\/]+$/, '') === n) return 'folder-root';
  if (protectedNorm.some((p) => isInsideOrSame(n, p) || isInsideOrSame(p, n))) return 'folder-protected';
  if (claimed.some((c) => isInsideOrSame(n, c) || isInsideOrSame(c, n))) return 'folder-overlap';
  return null;
}

/** Is the page a real file inside the real folder `n` (normalised)? `pageReal` and `isFile` come from the disk. */
const pageIsGood = (pageReal, isFile, n) => isFile && norm(pageReal).startsWith(n + path.sep);

/** Reads the text of sections.json and checks its shape. Gives { configProblem } or { checked }. */
function checkText(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return { configProblem: 'not-json' }; }
  const checked = validateConfigObject(obj);
  if (checked.fileProblem) return { configProblem: checked.fileProblem };
  return { checked };
}

/**
 * Reads sections.json and checks it, including the folder rules on the disk. Never throws.
 * Returns { configProblem, sections: [{ id, name, group, kind, state, problem, brain }] } where
 *   kind  'brain' (has a folder and a page) or 'placeholder' (brain: null, or the entry is broken)
 *   state 'ok' (a brain that opens), 'notbuilt' (a placeholder) or 'error' (a broken entry)
 * `protectedFolders` are real paths no brain may be inside or contain (Project Brain's own folder, Claude Code's folder).
 * `protectedByText` are folder names (the project's own brain folders in a test start, DD75) that an entry may not be at, inside or
 * around either, but decided on the TEXT of the entry's folder, before any disk call for that entry, and again on its REAL path as soon
 * as the disk gives it, before the disk is asked anything more (a link or a short 8.3 name to a protected folder: phase 4, WM56). The
 * real helper passes none, so nothing here changes how it reads.
 *
 * This one waits on the disk, one call after another. The helper uses it once, before it listens, when nobody is waiting yet. While
 * it runs it uses loadConfigAsync instead (King's condition 3 for phase 2, QA M1): a client folder on a slow or network disk must
 * never make an answer to the page wait.
 */
function loadConfig({ file, protectedFolders = [], protectedByText = [], fsLike = fs }) {
  let text;
  try { text = fsLike.readFileSync(file, 'utf8'); } catch { return { configProblem: 'file-missing', sections: [] }; }
  const parsed = checkText(text);
  if (!parsed.checked) return { configProblem: parsed.configProblem, sections: [] };
  const realpath = (p) => (fsLike.realpathSync.native ? fsLike.realpathSync.native(p) : fsLike.realpathSync(p));

  const protectedNorm = protectedFolders.map(norm);
  const textNorm = protectedByText.map(norm);
  const sections = [];
  const claimed = []; // real folders already used by an earlier good entry
  for (const e of parsed.checked.entries) {
    const look = firstLook(e);
    if (look.section) { sections.push(look.section); continue; }
    const { base, brain } = look;

    // DD75: decided on the text, before the disk is asked anything about this entry
    if (overlapsText(brain.folder, textNorm)) { sections.push(brokenSection(base, 'folder-protected')); continue; }

    // the checks that need the disk
    let real;
    try { real = realpath(brain.folder); } catch { sections.push(brokenSection(base, 'folder-missing')); continue; }
    // DD75, phase 4 (WM56): the REAL path is compared with the project's brain folders as soon as the disk gives it, before the disk is asked
    // anything more about this entry, so a link or a short (8.3) name that leads to one is seen for what it is. The real helper passes none.
    if (overlapsText(real, textNorm)) { sections.push(brokenSection(base, 'folder-protected')); continue; }
    try { if (!fsLike.statSync(real).isDirectory()) throw new Error('not a folder'); } catch { sections.push(brokenSection(base, 'folder-missing')); continue; }
    const bad = folderProblem(real, protectedNorm, claimed);
    if (bad) { sections.push(brokenSection(base, bad)); continue; }
    const n = norm(real);
    try {
      const pageReal = realpath(path.join(real, brain.page));
      if (!pageIsGood(pageReal, fsLike.statSync(pageReal).isFile(), n)) throw new Error('page not in folder');
    } catch { sections.push(brokenSection(base, 'page-missing')); continue; }
    claimed.push(n);
    sections.push(goodSection(base, real, brain.page));
  }
  return { configProblem: null, sections };
}

/** The disk calls loadConfigAsync and fingerprintAsync make, each giving a promise: the real ones, or stand-ins in a test. */
const realIo = Object.freeze({
  readFile: (file) => fs.promises.readFile(file, 'utf8'),
  realpath: util.promisify(fs.realpath.native), // the same real-name rules as the helper's file server (paths.js)
  stat: (p) => fs.promises.stat(p),
});

/**
 * The same as loadConfig, but every disk call is asynchronous, so the helper keeps answering while a slow folder is looked at.
 * The result is the same. Never throws, never rejects.
 */
async function loadConfigAsync({ file, protectedFolders = [], protectedByText = [], io = realIo }) {
  let text;
  try { text = await io.readFile(file); } catch { return { configProblem: 'file-missing', sections: [] }; }
  const parsed = checkText(text);
  if (!parsed.checked) return { configProblem: parsed.configProblem, sections: [] };

  const protectedNorm = protectedFolders.map(norm);
  const textNorm = protectedByText.map(norm);
  const sections = [];
  const claimed = [];
  for (const e of parsed.checked.entries) {
    const look = firstLook(e);
    if (look.section) { sections.push(look.section); continue; }
    const { base, brain } = look;

    if (overlapsText(brain.folder, textNorm)) { sections.push(brokenSection(base, 'folder-protected')); continue; } // DD75, as in loadConfig

    let real;
    try { real = await io.realpath(brain.folder); } catch { sections.push(brokenSection(base, 'folder-missing')); continue; }
    if (overlapsText(real, textNorm)) { sections.push(brokenSection(base, 'folder-protected')); continue; } // the real path, as in loadConfig (DD75, WM56)
    try { if (!(await io.stat(real)).isDirectory()) throw new Error('not a folder'); } catch { sections.push(brokenSection(base, 'folder-missing')); continue; }
    const bad = folderProblem(real, protectedNorm, claimed);
    if (bad) { sections.push(brokenSection(base, bad)); continue; }
    const n = norm(real);
    try {
      const pageReal = await io.realpath(path.join(real, brain.page));
      if (!pageIsGood(pageReal, (await io.stat(pageReal)).isFile(), n)) throw new Error('page not in folder');
    } catch { sections.push(brokenSection(base, 'page-missing')); continue; }
    claimed.push(n);
    sections.push(goodSection(base, real, brain.page));
  }
  return { configProblem: null, sections };
}

/**
 * Do two checked lists (from loadConfig or loadConfigAsync) say the same thing? The helper puts a new list in place, logs it and tells
 * the pages only when the checked result really differs from the one in use (DD71 item 4, DD73): a file saved again with only its
 * spacing changed, or a look at the brain folders that finds nothing new, changes nothing. Every field of every section counts, in
 * order (the order is the bar's order and the Alt+digit keys), and so does the file's own problem.
 */
function sameConfig(a, b) {
  if (!a || !b || (a.configProblem || null) !== (b.configProblem || null) || a.sections.length !== b.sections.length) return false;
  const brainOf = (s, key) => (s.brain ? s.brain[key] : null);
  return a.sections.every((s, i) => {
    const t = b.sections[i];
    return s.id === t.id && s.name === t.name && (s.group || null) === (t.group || null) && s.kind === t.kind && s.state === t.state
      && (s.problem || null) === (t.problem || null) && brainOf(s, 'folder') === brainOf(t, 'folder') && brainOf(s, 'page') === brainOf(t, 'page');
  });
}

/** Sections.json is read again when it changes: this gives a quick fingerprint to compare (size and time). */
function fingerprint(file, fsLike = fs) {
  try { const st = fsLike.statSync(file); return `${st.size}:${st.mtimeMs}`; } catch { return 'missing'; }
}

/** The same fingerprint, asked without waiting. Never rejects. */
async function fingerprintAsync(file, io = realIo) {
  try { const st = await io.stat(file); return `${st.size}:${st.mtimeMs}`; } catch { return 'missing'; }
}

module.exports = {
  MAX_SECTIONS, ID_RE, STAND_IN_PREFIX, checkId, checkPageName, validateConfigObject, loadConfig, loadConfigAsync, sameConfig, fingerprint, fingerprintAsync, realIo,
  brainFoldersIn, listNamesFolderOf,
};
