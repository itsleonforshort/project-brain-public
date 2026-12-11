'use strict';
// The output filter (DD81; unit test U34; King phase 2 condition 7, phase 3 condition 6; Tester phase 2, F3).
//
// Everything that `npm test`, `npm run e2e` and `npm run e2e:probe` print passes through this filter first (tools/run-unit.js and
// tests/e2e/run.js). Word lists in the test code once missed all 20 of the Tester's made-up variants of a leaked key, and a key that reaches
// the output reaches Claude's context and the raw logs. So the filter looks at the OUTPUT, line by line, whatever printed it:
//   - a frame key in an address          /k/<43 characters>            becomes  /k/KEY
//   - the pass cookie                    pb-pass=<43 characters>       becomes  pb-pass=PASS
//   - a stop token                       x-control-token: <43 chars>   becomes  x-control-token: TOKEN
//   - a JSON Web Token (an n8n key's shape: three base64url parts joined by dots, the first starting eyJ)   becomes  JWT
//   - any other key-shaped text (the secret scan's other kinds)         becomes  SECRET
//   - a bare key: any other run of exactly 43 key characters that holds a capital letter, a small letter and a digit (the shape of the frame
//     key, the pass and the stop token), as in JSON, a cookie object or after an `=`                      becomes  KEY
//   - a path under the account's own home folder, whole (in any spelling, spaces included)              becomes  <HOME>
// It counts what it replaced, never prints it, and when the count is not 0 it ends the run with one plain line of counts and a failed exit,
// so the test that printed it is fixed at the source. The first patterns are the secret scan's (tools/secret-scan.js, DD18); the bare key and
// the whole path were added at QA's phase 4 report (M2; DD81 widened). Text that is split across two writes is still caught, because the
// stream is cut into lines before it is looked at. What it does NOT catch: a key cut by other characters, glued to more key characters, or
// encoded. So the rule at the source stays (H.redactKey, and the M8 and S2 checks of the test code).
//
// Two more uses:
//   node tools/out-guard.js --stdin                 filters its standard input to its standard output, then ends as above
//   node tools/out-guard.js --folder <folder>       the same, for the text files of a folder (a `playwright-cli` check's output folder, which
//                                                   the Tester cleans before the check ends: CLAUDE.md rule 18). Only a folder inside the
//                                                   temporary folder; no link that leads out of it; text files only; prints only counts.
//
// This is a tool for Claude and the tests. The helper and the pages never load it. It names the account's own home folder only to HIDE paths
// under it: it lists, reads and writes nothing there (a pin in test-safety.test.js checks that).
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { StringDecoder } = require('node:string_decoder');
const { KINDS } = require('./secret-scan.js');

/** What is counted, in the order the line of counts names them. */
const COUNT_NAMES = Object.freeze({
  frameKeys: ['frame key', 'frame keys'],
  passes: ['pass', 'passes'],
  stopTokens: ['stop token', 'stop tokens'],
  secrets: ['other key-shaped value', 'other key-shaped values'],
  homePaths: ['path in the home folder', 'paths in the home folder'],
});
const emptyCounts = () => ({ frameKeys: 0, passes: 0, stopTokens: 0, secrets: 0, homePaths: 0 });
const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

const KIND_KEY = Object.freeze({
  'Project Brain frame key in an address': 'frameKeys',
  'Project Brain pass cookie': 'passes',
  'Project Brain stop token': 'stopTokens',
});
/**
 * The secret scan's patterns as global ones, each with the count it adds to and what it puts in place of the secret. Project Brain's own three
 * come FIRST: a key is 43 random characters and could hold the start of one of the other kinds, and the others would then take part of it and
 * leave the rest of the key standing.
 */
const SECRET_PATTERNS = KINDS.map(({ kind, re }) => {
  const count = KIND_KEY[kind] || 'secrets';
  const replace = {
    frameKeys: () => '/k/KEY',
    passes: () => 'pb-pass=PASS',
    stopTokens: (text) => text.replace(/[A-Za-z0-9_-]{43}$/, 'TOKEN'),
    secrets: () => 'SECRET',
  }[count];
  return { count, re: new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), replace };
}).sort((a, b) => Number(a.count === 'secrets') - Number(b.count === 'secrets'));

/**
 * A JSON Web Token (design-automations-panel.md 6.8): three base64url parts joined by dots, the first starting `eyJ`. An n8n key has this
 * shape, so a run that ever prints one fails. It is hidden WHOLE as `JWT` and counted as an other key-shaped value: it runs after Project
 * Brain's own three (none of them holds a dot) and before the scan's other kinds, whose JWT kind would take only the first two parts.
 */
const JWT = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
/** What the cleaner runs, in order: Project Brain's own three, the JSON Web Token, then the scan's other kinds. */
const CLEAN_PATTERNS = (() => {
  const firstOther = SECRET_PATTERNS.findIndex((p) => p.count === 'secrets');
  const cut = firstOther === -1 ? SECRET_PATTERNS.length : firstOther;
  return [...SECRET_PATTERNS.slice(0, cut), { count: 'secrets', re: JWT, replace: () => 'JWT' }, ...SECRET_PATTERNS.slice(cut)];
})();

/**
 * A bare key (QA phase 4, M2; DD81 widened): a run of exactly 43 key characters (letters, digits, `-` and `_`) that holds a capital letter, a
 * small letter and a digit, with no key character on either side and no `=` right after it. The frame key, the pass and the stop token all
 * have that shape, so one is caught in session JSON (`"frameKey":"..."`), in a cookie object (`value: '...'`), after an `=` in an address, or
 * anywhere else. It runs after the secret scan's patterns (a key behind `/k/`, `pb-pass=` or `x-control-token` keeps its own mark and count)
 * and before the home path; it is counted as "other key-shaped value". Not caught: a run of 42 or 44, a run with no capital, small letter or
 * digit (a git hash has no capitals; about 1 random key in 1,500 has no digit), and a padded base64 value (it ends in `=`).
 */
const BARE_KEY = /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]{0,42}[A-Z])(?=[A-Za-z0-9_-]{0,42}[a-z])(?=[A-Za-z0-9_-]{0,42}[0-9])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_=-])/g;

/**
 * The pattern for paths under a home folder, in every spelling a test output can hold: with backslashes, with forward slashes, with doubled
 * backslashes (JSON), percent-encoded (the colon as `%3A` too), as a file address, and with the drive as Git Bash's `/c` and WSL's `/mnt/c`.
 * It takes the home folder and the WHOLE rest of the path, spaces included, up to a quote, an angle bracket, a backtick, a pipe or the end of
 * the line (QA phase 4, M2: a file name with a space in it, such as a client's name, is hidden whole; hiding a little more is safe, as the run
 * fails anyway). Returns null when `home` has fewer than two parts (a drive alone would hide every path on it).
 */
function homePattern(home) {
  const parts = String(home || '').split(/[\\/]+/).filter(Boolean);
  if (parts.length < 2) return null;
  const sep = '(?:\\\\{1,4}|/{1,3}|%5[cC]|%2[fF])';
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const drive = /^([A-Za-z]):$/.exec(parts[0]);
  if (drive) escaped[0] = `(?:${drive[1]}(?::|%3[aA])|/(?:mnt/)?${drive[1]})`; // C:  C%3A  /c  /mnt/c
  return new RegExp(`(?:file:/{2,3})?${escaped.join(sep)}(?![A-Za-z0-9_.$-])(?:${sep}[^"'<>|\`\\r\\n]*)?`, 'gi');
}

/** The account's own home folder: the operating system's answer, which no environment word changes. Text only; nothing in it is looked at. */
function accountHome() {
  try { return os.userInfo().homedir || ''; } catch { return ''; }
}

/**
 * A cleaner for lines of text: clean(line) gives the line with the secrets hidden. `counts` adds up what was hidden. `home` is the home folder
 * to hide paths under (the account's own by default; a test gives a made-up one). Pure apart from the counts.
 */
function createCleaner({ home = accountHome() } = {}) {
  const homeRe = homePattern(home);
  const counts = emptyCounts();
  const clean = (line) => {
    let text = String(line);
    for (const { count, re, replace } of CLEAN_PATTERNS) {
      text = text.replace(re, (found) => { counts[count]++; return replace(found); });
    }
    text = text.replace(BARE_KEY, () => { counts.secrets++; return 'KEY'; });
    if (homeRe) text = text.replace(homeRe, () => { counts.homePaths++; return '<HOME>'; });
    return text;
  };
  return { clean, counts };
}

/** The counts in words, for example "1 frame key and 2 paths in the home folder", or null when every count is 0. Kinds and numbers only. */
function countsText(counts) {
  const parts = Object.keys(COUNT_NAMES).filter((k) => counts[k] > 0).map((k) => `${counts[k]} ${COUNT_NAMES[k][counts[k] === 1 ? 0 : 1]}`);
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * The one plain line of counts for a run that held something, or null when it held nothing. It names only kinds and numbers.
 * For example: "The output held 1 frame key and 2 paths in the home folder. Nothing of it is shown above: fixed marks took its place. This run
 * fails: fix the test that printed it."
 */
function summaryLine(counts) {
  const list = countsText(counts);
  return list === null ? null : `The output held ${list}. Nothing of it is shown above: fixed marks took its place. This run fails: fix the test that printed it.`;
}

/**
 * A filter for a stream of text that arrives in pieces. write(chunk) gives back the cleaned text of every COMPLETE line so far (a secret that
 * is split across two chunks is whole again when the line is); end() gives back the rest. Multi-byte characters split across two chunks are
 * put together first. A line is held back until it ends; a line that grows past 1 MB without ending is let go in two parts, cut at a space.
 */
function createStreamFilter(cleaner) {
  const decoder = new StringDecoder('utf8');
  let held = '';
  const MAX_HELD = 1024 * 1024;
  return {
    write(chunk) {
      held += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const cut = held.lastIndexOf('\n');
      let out = '';
      if (cut !== -1) {
        out = held.slice(0, cut + 1).split('\n').map((line, i, all) => (i === all.length - 1 ? '' : cleaner.clean(line) + '\n')).join('');
        held = held.slice(cut + 1);
      }
      if (held.length > MAX_HELD) {
        const space = held.lastIndexOf(' ', held.length - 4096);
        if (space > 0) { out += cleaner.clean(held.slice(0, space + 1)); held = held.slice(space + 1); }
      }
      return out;
    },
    end() {
      const out = cleaner.clean(held + decoder.end());
      held = '';
      return out;
    },
  };
}

/**
 * The limit in plain words, for the one line a stopped run prints: "5 minutes", "1 minute", or seconds when it is not a whole number of
 * minutes ("1.5 seconds", as in the filter's own test).
 */
function limitText(ms) {
  const minutes = ms / 60000;
  if (Number.isInteger(minutes)) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const seconds = Math.round(ms / 100) / 10;
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
}
/** The one plain line of a run that reached its time limit (DD189). */
const limitLine = (ms) => `The run did not end within ${limitText(ms)} and was stopped.`;
/** After the stop, how long the filter waits for the program's output to close before it ends the run anyway (no program keeps it open). */
const AFTER_STOP_MS = 10000;

/**
 * Ends a program and every program it started (DD189): on Windows `taskkill /PID <pid> /T /F`, started with execFile (no shell; by the
 * process id that spawn gave, never by a program's name, CLAUDE.md rule 7); elsewhere the program itself with SIGKILL.
 */
function endTree(child) {
  if (process.platform === 'win32' && Number.isInteger(child.pid)) {
    childProcess.execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => { /* it may have ended already */ });
  } else {
    try { child.kill('SIGKILL'); } catch { /* it has ended already */ }
  }
}

/**
 * Runs a program and sends everything it prints (standard output and standard error) through the filter. Resolves with { status, counts }:
 * the program's own exit code, or 1 when it ended well but its output held something. The line of counts goes to standard error at the end.
 * `write` gives where the text goes (a test gives its own); `home` is for tests.
 * `limitMs` (DD189; `npm test` gives 5 minutes, the browser test runner none): when the program has not ended by then, it is ended with every
 * program it started, one plain line says so ("The run did not end within 5 minutes and was stopped."), and the run resolves with status 1.
 * The line of counts still comes last. With no `limitMs` there is no limit. The limit's timer is cleared when the program ends.
 */
function runFiltered(command, args, { cwd, env, write, home, limitMs } = {}) {
  const out = (write && write.stdout) || ((text) => process.stdout.write(text));
  const err = (write && write.stderr) || ((text) => process.stderr.write(text));
  const cleaner = createCleaner({ home });
  const outFilter = createStreamFilter(cleaner);
  const errFilter = createStreamFilter(cleaner);
  return new Promise((resolve) => {
    const child = childProcess.spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (child.stdout) child.stdout.on('data', (chunk) => { const text = outFilter.write(chunk); if (text) out(text); });
    if (child.stderr) child.stderr.on('data', (chunk) => { const text = errFilter.write(chunk); if (text) err(text); });
    let limitTimer = null;
    let afterStopTimer = null;
    let stoppedAtLimit = false;
    const finish = (status) => {
      for (const t of [limitTimer, afterStopTimer]) if (t !== null) clearTimeout(t);
      limitTimer = null;
      afterStopTimer = null;
      const restOut = outFilter.end();
      if (restOut) out(restOut);
      const restErr = errFilter.end();
      if (restErr) err(restErr);
      if (stoppedAtLimit) err(limitLine(limitMs) + '\n');
      const line = summaryLine(cleaner.counts);
      if (line) err(line + '\n');
      const own = stoppedAtLimit ? 1 : status;
      resolve({ status: own !== 0 ? (own === null ? 1 : own) : (line ? 1 : 0), counts: { ...cleaner.counts } });
    };
    let done = false;
    child.on('error', () => { if (!done) { done = true; err('The output filter could not start the program.\n'); finish(1); } });
    child.on('close', (status) => { if (!done) { done = true; finish(status); } });
    if (Number.isFinite(limitMs) && limitMs > 0) {
      limitTimer = setTimeout(() => {
        limitTimer = null;
        if (done) return;
        stoppedAtLimit = true;
        endTree(child);
        // the output closes when the last program that holds it ends; if it has not closed by then, the run ends anyway
        afterStopTimer = setTimeout(() => {
          afterStopTimer = null;
          if (done) return;
          done = true;
          for (const s of [child.stdout, child.stderr]) if (s) s.destroy();
          finish(1);
        }, AFTER_STOP_MS);
      }, limitMs);
    }
  });
}

// ---- folder mode --------------------------------------------------------------------------------------------------------------------------

class FolderRefused extends Error {}

const BIG_FILE_BYTES = 64 * 1024 * 1024; // a text file bigger than this is not a console log: it is skipped and counted

/** The real path of a folder or file, or null when it cannot be resolved (it is not there, or not allowed). */
function realOf(p) {
  try { return fs.realpathSync.native(p); } catch { return null; }
}
const lower = (p) => String(p).toLowerCase();
const isInside = (child, parent) => lower(child) === lower(parent) || lower(child).startsWith(lower(parent) + path.sep);

/**
 * Cleans the text files of a folder in place and gives counts only. The folder must be INSIDE the temporary folder (not the temporary folder
 * itself, and nowhere else); a link or junction in it that leads out of it refuses the whole run before anything is changed; links are never
 * followed; files with a zero byte in them are not text and are left as they are. `tmp` and `home` are for tests.
 */
function cleanFolder(folder, { tmp = os.tmpdir(), home } = {}) {
  const root = realOf(folder);
  const base = realOf(tmp);
  if (!root || !base) throw new FolderRefused('The folder, or the temporary folder, could not be found.');
  if (lower(root) === lower(base) || !isInside(root, base)) throw new FolderRefused('The folder is not inside the temporary folder. Nothing was changed.');
  // 1. walk: collect the files, and refuse the whole run if a link leads out of the folder (nothing is changed yet)
  const files = [];
  let links = 0;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) {
        links++;
        const target = realOf(full);
        if (!target || !isInside(target, root)) throw new FolderRefused('A link in the folder leads out of it. Nothing was changed.');
        continue; // a link that stays inside is not followed: its target is walked on its own
      }
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) files.push({ full, size: st.size });
    }
  };
  walk(root);
  // 2. clean the text files
  const cleaner = createCleaner({ home });
  const result = { files: files.length, text: 0, changed: 0, notText: 0, tooBig: 0, links };
  for (const { full, size } of files) {
    if (size > BIG_FILE_BYTES) { result.tooBig++; continue; }
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) { result.notText++; continue; }
    result.text++;
    const before = total(cleaner.counts);
    const text = buf.toString('utf8');
    const cleaned = text.split('\n').map((line) => cleaner.clean(line)).join('\n');
    if (total(cleaner.counts) !== before) { fs.writeFileSync(full, cleaned); result.changed++; }
  }
  return { ...result, counts: { ...cleaner.counts } };
}

/** The line that folder mode prints: counts only, never a name or the text that was replaced. */
function folderLine(r) {
  const list = countsText(r.counts);
  return `Output filter, folder mode: ${r.files} files, ${r.text} text files looked at, ${r.changed} changed, ${r.notText} not text, ${r.tooBig} too big, ${r.links} links not followed. ${list === null ? 'Hid nothing.' : `Hid ${list}.`}`;
}

// ---- the command line ----------------------------------------------------------------------------------------------------------------------

async function main(argv) {
  const args = argv.slice(2);
  if (args[0] === '--folder' && args[1]) {
    try {
      const r = cleanFolder(args[1]);
      console.log(folderLine(r));
      return 0;
    } catch (err) {
      console.error(err instanceof FolderRefused ? `Output filter, folder mode: ${err.message}` : 'Output filter, folder mode: the folder could not be read.');
      return 2;
    }
  }
  if (args[0] === '--stdin') {
    const cleaner = createCleaner();
    const filter = createStreamFilter(cleaner);
    for await (const chunk of process.stdin) { const text = filter.write(chunk); if (text) process.stdout.write(text); }
    const rest = filter.end();
    if (rest) process.stdout.write(rest);
    const line = summaryLine(cleaner.counts);
    if (line) console.error(line);
    return line ? 1 : 0;
  }
  console.error('Use: node tools/out-guard.js --folder <a folder inside the temporary folder>   or   ... | node tools/out-guard.js --stdin');
  return 2;
}

if (require.main === module) main(process.argv).then((code) => { process.exitCode = code; });

module.exports = { COUNT_NAMES, SECRET_PATTERNS, JWT, CLEAN_PATTERNS, BARE_KEY, homePattern, accountHome, createCleaner, countsText, summaryLine, createStreamFilter, runFiltered, limitLine, cleanFolder, folderLine, FolderRefused };
