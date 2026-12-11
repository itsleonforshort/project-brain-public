#!/usr/bin/env node
/* Acme Brain - build-snapshot.js
 *
 * Rebuilds _app/brain-data.js: the copy of every note that "Open Acme Brain.html" shows. It is the only data the page reads.
 *
 *   node build-snapshot.js                (from the _app folder: uses the folder above it)
 *   node build-snapshot.js "<brain folder>"
 *
 * The page never writes this file. Claude runs this script after changing notes (the page only shows notes, so every change
 * goes through Claude). An open page picks up the new copy when Leon comes back to it.
 *
 * Notes are every *.md file below the folder, except inside folders that start with "_" or ".".
 * The one exception is _archived (one level, files only), which holds archived notes and feeds the Archived notes page.
 * It prints counts only. It never prints what is inside a note.
 *
 * The auto-update part (design _app/docs/auto-update/design.md, section 3): before the copy is made, auto-update/now.js
 * brings "Log/What Is Happening Now.md" up to date from each project's STATE.md, and works out the "freshness" list (notes
 * that may be out of date, new folders, folders without a status file, the fact check, notes that name a replaced file),
 * which goes into the copy. The build only changes that note when it is already there and its text changed; it never
 * makes it (the first one is made with: node "Acme Brain/_app/auto-update/now.js" --write). The auto-update part runs only
 * when the folder is called Acme Brain (the project folder is the one above it). When it fails, the build prints one line
 * and still makes the copy, without freshness. It also saves the list of replaced files for the pre-read hook
 * (design-v1.1.md B3) in <project folder>/.claude/acme-brain-hooks/replaced.json, only when the list changed; when that
 * save fails, the build line says so and the copy is still made.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const SNAP = require('./js/snapshot.js');
const SL = require('./js/store.js');

function readNote(file, relPath) {
  const st = fs.statSync(file);
  return {
    path: relPath,
    content: fs.readFileSync(file, 'utf8'),
    lastModified: Math.floor(st.mtimeMs),
  };
}

/** Walk the brain folder and collect the notes. */
function collect(root) {
  const files = [];
  const walk = (dir, rel, isRoot) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      const relPath = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) {
        if (ent.name.startsWith('.')) continue;
        if (ent.name.startsWith('_')) {
          if (isRoot && ent.name === '_archived') {
            for (const a of fs.readdirSync(abs, { withFileTypes: true })) {
              if (a.isFile() && /\.md$/i.test(a.name)) files.push(readNote(path.join(abs, a.name), '_archived/' + a.name));
            }
          }
          continue;
        }
        walk(abs, relPath, false);
      } else if (ent.isFile() && /\.md$/i.test(ent.name)) {
        files.push(readNote(abs, relPath));
      }
    }
  };
  walk(root, '', true);
  return files;
}

/** The error's code or name, and the first line of its message unless that line looks like a key. */
function describe(e) {
  const kind = (e && (e.code || e.name)) || 'error';
  const msg = String((e && e.message) || '').split('\n')[0].slice(0, 160);
  return msg && SL.scanSecrets(msg).length === 0 ? kind + ': ' + msg : kind;
}

/**
 * Save the list of replaced files for the pre-read hook (auto-update/session.js writeReplaced). Never throws.
 * Returns { status: 'written' | 'unchanged' | 'failed', error (when failed), words (the end of the build line) }.
 */
function saveReplaced(root, index) {
  const n = Object.keys((index && index.files) || {}).length;
  try {
    const status = require('./auto-update/session.js').writeReplaced(root, index);
    return { status, words: ' Replaced files: ' + n + '.' };
  } catch (e) {
    const error = describe(e);
    return { status: 'failed', error, words: ' Replaced files: ' + n + ', but the list for the hooks could not be saved (' + error + ').' };
  }
}

/**
 * The auto-update part. `files` is what collect() read; when the note is rewritten, its record is read again, so the copy
 * holds the new text. `nowModule` replaces auto-update/now.js (tests only). Never throws.
 * Returns { freshness (undefined when skipped or failed), replaced (saveReplaced result, or undefined), line }.
 */
function autoUpdate(brain, files, nowModule) {
  if (path.basename(brain).toLowerCase() !== 'acme brain') return { line: 'Auto-update part skipped: the folder is not called Acme Brain.' };
  try {
    const NOW = nowModule || require('./auto-update/now.js');
    const r = NOW.refresh(path.dirname(brain), { notes: files });
    if (r.note.status === 'written') {
      const rec = readNote(path.join(brain, ...NOW.AUTO_NOTE.split('/')), NOW.AUTO_NOTE);
      const at = files.findIndex((f) => f.path === NOW.AUTO_NOTE);
      if (at >= 0) files[at] = rec;
      else files.push(rec);
    }
    const replaced = r.replaced ? saveReplaced(path.dirname(brain), r.replaced) : undefined;
    const end = replaced ? replaced.words : '';
    return { freshness: r.freshness, replaced, line: NOW.noteLine(r.note) + ' Freshness items: ' + r.freshness.length + '.' + end };
  } catch (e) {
    return { line: 'Auto-update part failed (' + describe(e) + '). The copy is still made, without freshness.' };
  }
}

/**
 * Make the copy for one brain folder. opts.now: a stand-in for auto-update/now.js (tests only).
 * Returns { outFile, count, archived, freshness, replaced, lines } (lines = what main prints, counts only; replaced = the
 * saveReplaced result, or undefined when the auto-update part was skipped or failed).
 */
function build(brain, opts) {
  const o = opts || {};
  const files = collect(brain);
  const auto = autoUpdate(brain, files, o.now);
  const records = SNAP.toRecords(files);
  const text = SNAP.serialize(records, { generatedBy: 'build-snapshot', freshness: auto.freshness });

  const outDir = path.join(brain, '_app');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'brain-data.js');
  const tmp = outFile + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, outFile);

  const archived = records.filter((r) => r.path.startsWith('_archived/')).length;
  const lines = [
    auto.line,
    'Snapshot written: ' + records.length + ' notes (' + archived + ' archived), ' + Math.round(text.length / 1024) + ' KB -> ' + outFile,
  ];
  return { outFile, count: records.length, archived, freshness: auto.freshness, replaced: auto.replaced, lines };
}

function main() {
  const args = process.argv.slice(2);
  const brain = path.resolve(args[0] || path.join(__dirname, '..'));
  if (!fs.existsSync(brain) || !fs.statSync(brain).isDirectory()) {
    console.error('That folder does not exist: ' + brain);
    process.exit(1);
  }
  build(brain).lines.forEach((l) => console.log(l));
}

if (require.main === module) main();

module.exports = { collect, build };
