'use strict';
// The path rules (architecture-v2, 6.4, steps 1, 2 and 4 to 13; architecture-v4, 3.4 step 8; unit test U2).
// Turns the part of a web address after the frame key into one real file inside one folder, or refuses with a reason code.
// Every refusal is an empty answer: no path, no reason is ever sent to the page.
//
// Each address has its own folder (`root`) and answers only for it. Kinds in this build:
//   shell        the Project Brain page: a fixed list of files, fonts and icons
//   hq           the copied office: any file, but never index.html (the Electron entry, no bridge) or a name holding .backup
//   placeholder  Project Brain's own calm page for a section with no brain (or a broken one)
//   automations  the Automations side panel (phase 7, design-automations-panel 6.1): a fixed list of five files
//   brain        a client brain (phase 2): its entry page (the file named in sections.json, at the top of the folder) and the
//                files under _app\, but nothing from a folder named tests, docs or node_modules, at any depth under _app\
//                (architecture-v2, 6.4 step 11; QA M2). `entry` names the entry page.
// Never a note (.md): the extension list below has no .md.
const fs = require('node:fs');
const path = require('node:path');
const util = require('node:util');

const realpathNative = util.promisify(fs.realpath.native);
const statAsync = util.promisify(fs.stat);

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_PART_LENGTH = 255;
/** The only file types ever served. */
const EXTENSIONS = Object.freeze(new Set(['.html', '.css', '.js', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2']));
/** Windows device names. NUL.txt and NUL.tar.gz are the same device as NUL, so only the part before the first dot counts. */
const DEVICE_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const BAD_CHARS_RE = /[/\\:*?"<>|\u0000-\u001f]/;

const SHELL_FILES = Object.freeze(new Set(['index.html', 'theme-boot.js', 'shell.js', 'shell.css', 'look.css', 'strings.js', 'sw.js']));
/** The Automations panel's files (design 6.1), with its own copy of the six font files (DD169). Nothing else is served from its
 *  address: not the licence texts or FONTS.md beside the fonts, and no other file the folder may hold. */
const AUTOMATIONS_FILES = Object.freeze(new Set(['index.html', 'automations.js', 'automations.css', 'look.css', 'strings.js',
  'fonts/michroma-latin-400-normal.woff2', 'fonts/michroma-latin-ext-400-normal.woff2', 'fonts/chivo-latin-wght-normal.woff2',
  'fonts/chivo-latin-ext-wght-normal.woff2', 'fonts/chivo-mono-latin-wght-normal.woff2', 'fonts/chivo-mono-latin-ext-wght-normal.woff2']));
/** The page each kind answers for "/". A brain has none of its own here: its entry page is named in sections.json (`entry`). */
const ENTRY = Object.freeze({ shell: 'index.html', hq: 'web.html', placeholder: 'index.html', automations: 'index.html' });
/** The folder names that are never served from under a brain's _app\, at any depth (its own tests, its documents, its packages). */
const BRAIN_HIDDEN_FOLDERS = Object.freeze(['tests', 'docs', 'node_modules']);

function isDeviceName(part) {
  const base = String(part).split('.')[0].replace(/[ .]+$/, '');
  return DEVICE_RE.test(base);
}

/**
 * Splits the path part of an address (it starts with "/") into decoded parts. Each part is decoded on its own, so an encoded
 * slash is only seen after decoding and then refused. Returns { ok, parts } or { ok: false, status, reason }.
 */
function splitPathname(pathname) {
  if (typeof pathname !== 'string' || pathname[0] !== '/') return { ok: false, status: 400, reason: 'path-form' };
  if (pathname === '/') return { ok: true, parts: [] };
  const parts = [];
  for (const raw of pathname.slice(1).split('/')) {
    let part;
    try { part = decodeURIComponent(raw); } catch { return { ok: false, status: 400, reason: 'bad-escape' }; }
    if (part === '' || part === '.' || part === '..') return { ok: false, status: 404, reason: 'dot-part' };
    if (part.startsWith('.') || part.endsWith('.') || part.endsWith(' ')) return { ok: false, status: 404, reason: 'dot-part' };
    if (BAD_CHARS_RE.test(part)) return { ok: false, status: 404, reason: 'bad-char' };
    if (part.length > MAX_PART_LENGTH) return { ok: false, status: 404, reason: 'too-long' };
    if (isDeviceName(part)) return { ok: false, status: 404, reason: 'device-name' };
    parts.push(part);
  }
  return { ok: true, parts };
}

/**
 * Is this real relative path (lower case, "/" separators) one the kind may serve? `entryLower` is a brain's entry page, lower
 * case (the file named in sections.json). The path is the REAL one found on the disk, so a short 8.3 name, a different letter
 * case or a link has already been turned into the real name before this runs.
 */
function allowedFor(kind, relLower, entryLower = '') {
  const segments = relLower.split('/');
  switch (kind) {
    case 'brain':
      if (entryLower && relLower === entryLower) return true; // the entry page, at the top of the brain's folder
      if (segments[0] !== '_app' || segments.length < 2) return false; // nothing else outside _app\: no note, no other page
      // and none of its parts (under _app\, at any depth) is tests, docs or node_modules: not _app\tests\x.js, and not _app\vendor\tests\x.js
      return !segments.slice(1).some((part) => BRAIN_HIDDEN_FOLDERS.includes(part));
    case 'shell':
      if (SHELL_FILES.has(relLower)) return true;
      if (segments[0] === 'fonts' && segments.length === 2) return true; // the extension list keeps out OFL-*.txt and FONTS.md
      if (segments[0] === 'icons' && segments.length === 2) return true;
      return false;
    case 'hq':
      if (relLower === 'index.html') return false; // the Electron entry has no bridge; the browser opens web.html
      if (segments.some((s) => s.includes('.backup'))) return false;
      return true;
    case 'placeholder':
      return true;
    case 'automations':
      return AUTOMATIONS_FILES.has(relLower);
    default:
      return false; // every other kind is never served
  }
}

/**
 * Finds the real file for a request. `root` is the folder's real path (found once at start with fs.realpath.native).
 * `pathname` is the path after the frame key, starting with "/". `entry` is a brain's entry page (its file name, from
 * sections.json); the other kinds have theirs built in. Returns { ok: true, file, rel, ext } or { ok: false, status, reason }.
 */
async function resolveRequest({ kind, root, pathname, entry }) {
  const entryName = kind === 'brain' ? entry : ENTRY[kind];
  if (typeof entryName !== 'string' || !entryName) return { ok: false, status: 404, reason: 'kind-not-served' };
  const split = splitPathname(pathname);
  if (!split.ok) return split;
  const parts = split.parts.length ? split.parts : [entryName];

  let real;
  try { real = await realpathNative(path.join(root, ...parts)); } catch { return { ok: false, status: 404, reason: 'missing' }; }
  const rootLower = root.toLowerCase();
  const realLower = real.toLowerCase();
  if (!realLower.startsWith(rootLower + path.sep)) return { ok: false, status: 404, reason: 'outside' };

  // This look answers most cases without opening the file. It is not the limit: the read itself (files.js, readCapped) checks the OPEN file, so a
  // file that grew past the limit after this look is still never read past it (DD80).
  let st;
  try { st = await statAsync(real); } catch { return { ok: false, status: 404, reason: 'missing' }; }
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return { ok: false, status: 404, reason: 'not-a-file' };

  const rel = real.slice(root.length + 1).split(path.sep).join('/');
  if (!allowedFor(kind, rel.toLowerCase(), kind === 'brain' ? entryName.toLowerCase() : '')) return { ok: false, status: 404, reason: 'not-allowed' };
  const ext = path.extname(rel).toLowerCase();
  if (!EXTENSIONS.has(ext)) return { ok: false, status: 404, reason: 'extension' };
  return { ok: true, file: real, rel, ext, size: st.size };
}

module.exports = { MAX_FILE_BYTES, EXTENSIONS, ENTRY, AUTOMATIONS_FILES, BRAIN_HIDDEN_FOLDERS, isDeviceName, splitPathname, allowedFor, resolveRequest };
