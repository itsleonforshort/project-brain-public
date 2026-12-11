'use strict';
// Builds launcher/bin/ProjectBrain.exe from launcher/ProjectBrain.cs with the compiler that comes with Windows (architecture-v4, 8.1).
// Free, offline, nothing downloaded. /target:winexe makes a window program, so no console ever shows. The Hub icon is put in.
// The built program is not kept in the repo (.gitignore): build it again after any change to the source.
//
//   node tools/build-launcher.js                        (or: npm run launcher:build) the real launcher, into launcher/bin
//   node tools/build-launcher.js --test --out <file>    a TEST build (defines PB_TEST), only into the temporary folder
//
// The real launcher is the only thing that is ever written into launcher/bin, and only by the plain command above. A test build
// (QA S3) has none of the code that touches the PC (see the top of ProjectBrain.cs) and may only be written inside the temporary
// folder, never inside the project, so a unit test can never replace the program the shortcuts point at, or run the real one.
// Run this while the launcher is not running (it only runs for a moment at a time). C# 5 only (the in-box compiler).
// This is a tool for Claude. The helper and the pages never load it.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const REAL_OUT = path.join(ROOT, 'launcher', 'bin', 'ProjectBrain.exe');
const CSC_CANDIDATES = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe',
];

function findCompiler() {
  return CSC_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

/** The PE "subsystem" of a built program: 2 is a window program (no console), 3 is a console program. */
function subsystemOf(file) {
  const b = fs.readFileSync(file);
  const pe = b.readInt32LE(0x3c);
  return b.readUInt16LE(pe + 24 + 68);
}

/** Is `child` a path inside `parent`? (Compares full paths, ignoring case: Windows paths do.) */
function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent).toLowerCase(), path.resolve(child).toLowerCase());
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Where a build may be written. The plain build goes to launcher/bin. Anything else (a test build, or a build of the real source
 * to check that it compiles) goes inside the temporary folder and never inside the project. Returns { out } or { error }.
 */
function chooseOutput({ test = false, out, tmp = os.tmpdir(), root = ROOT } = {}) {
  if (out === undefined) {
    if (test) return { error: 'A test build needs --out <file> in the temporary folder. It is never written into the project.' };
    return { out: REAL_OUT };
  }
  const target = path.resolve(out);
  if (!isInside(tmp, target)) return { error: `A build with --out is only written inside the temporary folder (${tmp}). Nothing was built.` };
  if (isInside(root, target) || path.resolve(target).toLowerCase() === REAL_OUT.toLowerCase()) return { error: 'A build with --out is never written inside the project. Nothing was built.' };
  return { out: target };
}

function build({ test = false, out } = {}) {
  const csc = findCompiler();
  if (!csc) return { ok: false, message: 'The compiler that comes with Windows (csc.exe) was not found. Nothing was built.' };
  const chosen = chooseOutput({ test, out });
  if (chosen.error) return { ok: false, message: chosen.error };
  const target = chosen.out;
  const source = path.join(ROOT, 'launcher', 'ProjectBrain.cs');
  const icon = path.join(ROOT, 'assets', 'icon', 'project-brain.ico');
  if (!fs.existsSync(source)) return { ok: false, message: 'launcher/ProjectBrain.cs was not found.' };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const args = ['-nologo', '-target:winexe', '-platform:anycpu', '-optimize+', ...(test ? ['-define:PB_TEST'] : []), ...(fs.existsSync(icon) ? [`-win32icon:${icon}`] : []), `-out:${target}`, source];
  const r = childProcess.spawnSync(csc, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.status !== 0 || !fs.existsSync(target)) return { ok: false, message: 'The launcher did not build.\n' + text };
  if (subsystemOf(target) !== 2) return { ok: false, message: 'The launcher was built as a console program, so a window would show. It must be a window program.' };
  const what = test ? 'a TEST build (it does nothing real)' : 'a window program, with the Hub icon' + (fs.existsSync(icon) ? '' : ' MISSING');
  return { ok: true, message: `Built ${path.relative(ROOT, target).startsWith('..') ? target : path.relative(ROOT, target).replace(/\\/g, '/')} (${fs.statSync(target).size} bytes, ${what}).${text ? '\n' + text : ''}`, out: target };
}

/** Reads the command line: no word, or --test and --out <file>. Returns { test, out } or { error }. */
function parseArgs(argv) {
  const o = { test: false, out: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--test') o.test = true;
    else if (argv[i] === '--out' && argv[i + 1]) o.out = argv[++i];
    else return { error: 'usage: node tools/build-launcher.js [--test --out <file in the temporary folder>]' };
  }
  return o;
}

if (require.main === module) {
  const a = parseArgs(process.argv.slice(2));
  if (a.error) { console.error(a.error); process.exit(2); }
  const r = build(a);
  console.log(r.message);
  process.exit(r.ok ? 0 : 1);
}

module.exports = { REAL_OUT, CSC_CANDIDATES, findCompiler, subsystemOf, isInside, chooseOutput, parseArgs, build };
