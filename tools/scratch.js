'use strict';
// Scratch folders for tests and tools (PRD Rule 6, item 3): "Tests remove only scratch files they made themselves, inside a
// marked scratch folder, one at a time, never with a recursive delete."
//
//  - makeScratch makes a new folder under the computer's temp folder and puts a marker file in it.
//  - removeScratch refuses any folder that does not hold the marker, and removes what is inside one file at a time (it walks the
//    folder itself: there is no recursive delete call). It NEVER follows a link or a junction: a link inside a scratch folder is
//    taken off by itself, and what it points at is not touched.
//  - insideMarkedScratch says whether a folder is inside a marked scratch folder: one that makeScratch made directly in
//    <temp>\project-brain-tests, still holding its marker (phase 5: the guard of the shortcuts and new-secret tools).
// This is a tool for Claude. The helper and the pages never load it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MARKER = '.pb-scratch-marker';

/** The folder makeScratch makes every scratch folder in, directly: <temp>\project-brain-tests. */
const scratchBase = () => path.join(os.tmpdir(), 'project-brain-tests');

/** Makes a fresh marked scratch folder under the computer's temp folder. Returns its path. */
function makeScratch(label = 'scratch') {
  const base = scratchBase();
  fs.mkdirSync(base, { recursive: true });
  const dir = path.join(base, `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, MARKER), 'made by Project Brain tests and tools\n');
  return dir;
}

/**
 * The scratch folder that a full path is in: the folder directly inside `base` that holds the path (or is it), when that folder holds the
 * marker itself; otherwise null. A marker anywhere else (above the base, the base's own, or deeper down) does not count (QA phase 5,
 * Finding 5). Text only, apart from looking for that one marker.
 */
function markedScratchOf(p, base) {
  const rel = path.relative(base, p);
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  const folder = path.join(base, rel.split(path.sep)[0]);
  return fs.existsSync(path.join(folder, MARKER)) ? folder : null;
}

/**
 * Is this folder inside a marked scratch folder, that is inside a folder that makeScratch made directly in <temp>\project-brain-tests and
 * that still holds its marker (the Designer's QA rulings, 1.3)? By its path, and by its real path (the nearest part of it that is there,
 * links and junctions followed), so a link inside a scratch folder cannot lead out of it. The base side is compared as written and as its
 * real path, without regard to case, so a short 8.3 name in the temporary folder's path still matches. A folder not made yet, inside one,
 * counts. The guard of the phase 5 tools (tools/shortcuts.js, tools/new-secret.js; DD86, DD87): their exported parts refuse any other
 * folder. It only reads. `base` is for this module's own unit test; the tools never give it.
 */
function insideMarkedScratch(folder, base = scratchBase()) {
  if (typeof folder !== 'string' || folder === '' || !path.isAbsolute(folder) || typeof base !== 'string' || !path.isAbsolute(base)) return false;
  let realBase;
  try { realBase = fs.realpathSync.native(base); } catch { return false; } // no base yet: nothing is inside it
  // by its path: as written, against the base as written or as its real path
  const written = path.resolve(folder);
  if (!markedScratchOf(written, path.resolve(base)) && !markedScratchOf(written, realBase)) return false;
  // by its real path: the nearest part of it that is there, against the base's real path
  let p = written;
  while (!fs.existsSync(p)) {
    const up = path.dirname(p);
    if (up === p) return false;
    p = up;
  }
  let real;
  try { real = fs.realpathSync.native(p); } catch { return false; }
  return markedScratchOf(real, realBase) !== null;
}

/** Takes a link or junction off without touching what it points at. */
function removeLink(p) {
  try { fs.unlinkSync(p); return; } catch { /* a junction may need rmdir */ }
  fs.rmdirSync(p); // on Windows this removes the junction itself and fails (never empties) if it were a real folder with content
}

/**
 * Removes a scratch folder made by makeScratch, one file at a time. Returns true if it was removed. Refuses (returns false) when
 * the folder does not hold the marker. Links and junctions are removed as links, never walked into.
 */
function removeScratch(dir) {
  if (!dir || !fs.existsSync(path.join(dir, MARKER))) return false;
  const go = (d) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) { removeLink(p); continue; }
      if (st.isDirectory()) { go(p); fs.rmdirSync(p); continue; }
      try { fs.chmodSync(p, 0o666); } catch { /* ignore */ }
      fs.unlinkSync(p);
    }
  };
  go(dir);
  fs.rmdirSync(dir);
  return true;
}

module.exports = { MARKER, makeScratch, removeScratch, insideMarkedScratch };
