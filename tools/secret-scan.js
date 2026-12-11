'use strict';
// Secret scan (architecture-v3, 13.4). Looks for key-shaped text: a known start followed by a long run of key
// characters. It prints only "path:line: looks like a <kind>", never the text it found, and exits with code 1 if it
// found anything. It has no list of exceptions: a real find is fixed by taking the key out.
//
//   node tools/secret-scan.js            checks the files git has staged, as staged (the default)
//   node tools/secret-scan.js --staged   same
//   node tools/secret-scan.js --all      every tracked or not-ignored file, as it is on disk
//   --repo <dir>                         scan another git folder (used by the tests)
//
// This is a tool for Claude. The app never loads it.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// The six kinds from architecture-v3, 13.4, and three of Project Brain's own (the pass cookie, a frame key in an address and the
// stop token). Each is a known start plus a long run of key characters, so ordinary words ("task-based") and the rule documents
// themselves do not match.
const KINDS = [
  { kind: 'JWT token', re: /eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { kind: 'sk- key', re: /\bsk-[A-Za-z0-9_-]{20,}/ },
  { kind: 'Supabase secret key', re: /\bsb_secret_[A-Za-z0-9_-]{16,}/ },
  { kind: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { kind: 'Bearer token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/ },
  { kind: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  // Project Brain's own secrets (QA M8), each a known start plus the 43 characters of a 32-byte base64url value. Placeholders in
  // documents ("/k/<frame key>/", "pb-pass=<pass>") are shorter or hold brackets, so they do not match.
  { kind: 'Project Brain pass cookie', re: /\bpb-pass=[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/ },
  { kind: 'Project Brain frame key in an address', re: /\/k\/[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/ },
  { kind: 'Project Brain stop token', re: /\bx-control-token['"]?\s*[:=]\s*['"]?[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/i },
];

/** Finds key-shaped text in one text. Returns [{ line, kind }] (1-based lines). Never returns the text found. */
function scanText(text) {
  const found = [];
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const { kind, re } of KINDS) {
      if (re.test(lines[i])) found.push({ line: i + 1, kind });
    }
  }
  return found;
}

/** A file is binary if it holds a NUL byte (fonts, pictures, .ico, Word files). Binary files are skipped. */
function isBinary(buf) {
  return buf.includes(0);
}

function runGit(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, windowsHide: true });
  if (r.error) throw new Error('could not run git: ' + r.error.message);
  if (r.status !== 0) throw new Error('git ' + args[0] + ' failed: ' + String(r.stderr || '').trim());
  return r.stdout;
}

function splitZ(buf) {
  return buf.toString('utf8').split('\0').filter(Boolean);
}

/** Files git has staged (added, copied, modified, renamed), by name. */
function listStaged(cwd) {
  return splitZ(runGit(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], cwd));
}

/** Every tracked file and every file that is not ignored. Ignored folders (node_modules and so on) are left out. */
function listAll(cwd) {
  const names = splitZ(runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd));
  return [...new Set(names)];
}

/** Reads a file as git has it staged (not as it is on disk). */
function readStaged(cwd, name) {
  return runGit(['show', ':0:' + name], cwd);
}

/**
 * Runs the scan. mode is 'staged' or 'all'. Returns { findings: [{ file, line, kind }], scanned, skippedBinary }.
 * Files that cannot be read are skipped and counted in `unreadable`, never silently dropped from the numbers.
 */
function scan({ cwd, mode = 'staged' }) {
  const names = mode === 'all' ? listAll(cwd) : listStaged(cwd);
  const findings = [];
  let scanned = 0;
  let skippedBinary = 0;
  let unreadable = 0;
  for (const name of names) {
    let buf;
    try {
      buf = mode === 'all' ? fs.readFileSync(path.join(cwd, name)) : readStaged(cwd, name);
    } catch {
      unreadable++;
      continue;
    }
    if (isBinary(buf)) {
      skippedBinary++;
      continue;
    }
    scanned++;
    for (const f of scanText(buf.toString('utf8'))) findings.push({ file: name.replace(/\\/g, '/'), line: f.line, kind: f.kind });
  }
  return { findings, scanned, skippedBinary, unreadable };
}

function main(argv) {
  const args = argv.slice(2);
  const mode = args.includes('--all') ? 'all' : 'staged';
  const i = args.indexOf('--repo');
  const cwd = i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : process.cwd();
  let result;
  try {
    result = scan({ cwd, mode });
  } catch (err) {
    console.error('Secret scan could not run: ' + err.message);
    return 2;
  }
  for (const f of result.findings) console.log(`${f.file}:${f.line}: looks like a ${f.kind}`);
  if (result.findings.length) {
    console.log(`Secret scan: ${result.findings.length} possible secret(s) found. Take them out before committing.`);
    return 1;
  }
  console.log(`Secret scan (${mode}): nothing found. ${result.scanned} text files checked, ${result.skippedBinary} binary files skipped.`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv));

module.exports = { KINDS, scanText, isBinary, listStaged, listAll, readStaged, scan, main };
