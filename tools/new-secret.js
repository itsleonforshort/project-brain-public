'use strict';
// A new install secret (DD87; architecture-v4, 3.10 and 6.5; unit test U36, browser test E41; CLAUDE.md rule 22). Claude runs it rarely,
// only with Leon's yes, and only while the helper is stopped (Start menu, Project Brain, Stop Project Brain helper):
//
//   node tools/new-secret.js      no word (any word is refused: exit 2, and nothing is changed)
//
// It refuses, changing nothing, while Project Brain answers /control/health on its port (47800, or the port in config.json), or while
// run\status.json says "running" for a process that is still alive. Otherwise it renames install-secret to
// install-secret.replaced-<UTC date and time> in the same folder (never removed, and never written over: a kept file of that name means
// refuse), then makes a new one as the helper does: 32 random bytes, only if none is there (flag wx). With no install-secret it makes none:
// the helper makes one at its next start. The pass and the frame key come from the secret, so when the helper starts again an open Project
// Brain tab reloads itself once (its pass came from the old secret) and builds its frames with the new key (DD87; E41). It prints no value,
// ever: only plain lines and file names.
//
// The file mode it gives (0o600, as helper/secret.js does) protects nothing on Windows, where Node can change only the write permission. The
// new file is readable only by Leon's account, SYSTEM and administrators because of the helper folder's own access list, which a new file
// takes on and a renamed file keeps (docs/designer-phase5-integrator.md, gap 3).
//
// Its exported part refuses a data folder that is not inside a marked scratch folder (tools/scratch.js), as createHelper refuses Leon's home
// (DD71); only the command line, through a value private to this module, works on the real one. A tool for Claude: the helper and the pages
// never load it, and no test runs its command line.
const crypto = require('node:crypto');
const http = require('node:http');
const nodeFs = require('node:fs');
const path = require('node:path');
const { SECRET_BYTES, dataDirFor } = require('../helper/secret.js');
const { insideMarkedScratch } = require('./scratch.js');

const SECRET_FILE = 'install-secret';
const KEPT_PREFIX = 'install-secret.replaced-';
const DEFAULT_PORT = 47800;
const HEALTH_LIMIT_MS = 2000;

/** A value only this module holds: with it, the data folder is the real one (the command line). The exported part never gets it. */
const REAL_DATA = Symbol('the real data folder: the command line of tools/new-secret.js only');

/** A plain refusal of a call that cannot be made at all (a folder outside a scratch folder, a missing part). */
class Refusal extends Error {
  constructor(line) { super(line); this.name = 'Refusal'; this.refused = true; }
}

const errCode = (err) => (err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(err.code) ? err.code : 'ERR');

/** The UTC date and time for the kept file's name, with no colon (Windows allows none in a name): 2026-11-13T14-02-31Z. */
const stampOf = (ms) => new Date(ms).toISOString().slice(0, 19).replace(/:/g, '-') + 'Z';

/**
 * Does Project Brain answer /control/health on 127.0.0.1 at this port within 2 seconds? (The same question the launcher and the helper ask.)
 * Resolves true or false, never rejects; anything but Project Brain's own answer is false. Private: the command line asks the real port with
 * it; every other caller goes through askHealth below, which refuses the real port (QA phase 5, Finding 6).
 */
function askHealthAt(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/control/health', timeout: HEALTH_LIMIT_MS }, (res) => {
      let text = '';
      res.on('data', (c) => { if (text.length < 2000) text += c; });
      res.on('end', () => { try { resolve(res.statusCode === 200 && JSON.parse(text).app === 'project-brain'); } catch { resolve(false); } });
      res.on('error', () => resolve(false));
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

/**
 * The exported health question (E41 asks the test helper's port with it): it refuses, before any connection, the real helper's port, 47800
 * (CLAUDE.md rule 8), and anything that is not a whole port number. Otherwise as askHealthAt.
 */
async function askHealth(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === DEFAULT_PORT) throw new Refusal('The exported health question never asks the real helper\'s port, 47800. Only the command line does.');
  return askHealthAt(port);
}

/** Is a process with this pid still running? Signal 0 only asks; it never stops anything. */
function processIsAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return !!err && err.code === 'EPERM'; }
}

/**
 * Replaces the install secret in one data folder. Everything it touches is given, and read once:
 *   dataDir     the helper's folder (a marked scratch folder's, except from the command line)
 *   port        the port Project Brain would answer on
 *   askHealth   (port) => Promise of true when Project Brain answers there (askHealth above, which refuses port 47800; the command
 *               line gives the private askHealthAt). It is asked before anything is changed, and once more after the new secret is
 *               made: a helper that answers then gets one more line, to stop it and start it again (QA phase 5, Finding 9).
 *   isAlive     (pid) => true when that process still runs (the real one is processIsAlive above)
 *   now         () => the time in ms (the kept file's name)
 *   fs          Node's fs, or a stand-in that writes calls down (U36)
 * Throws a Refusal before any call when the data folder is not inside a marked scratch folder (unless the command line's private value is
 * given) or a part is missing. Resolves { code: 0 or 1, lines: [...] }: 0 when the secret was replaced, or there was none to replace.
 */
async function replaceSecret(options) {
  const o = options !== null && typeof options === 'object' ? options : {};
  const real = o[REAL_DATA] === true;
  const dataDir = o.dataDir;
  const port = o.port;
  const ask = o.askHealth;
  const isAlive = o.isAlive;
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const fs = o.fs || nodeFs;
  if (typeof dataDir !== 'string' || dataDir === '' || !path.isAbsolute(dataDir)) throw new Refusal('The new-secret tool needs the full path of the helper\'s data folder.');
  if (!real && !insideMarkedScratch(dataDir)) throw new Refusal('The new-secret tool works only on a data folder inside a marked scratch folder, except from its own command line (DD87).');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Refusal('The new-secret tool needs the helper\'s port as a whole number.');
  if (typeof ask !== 'function' || typeof isAlive !== 'function') throw new Refusal('The new-secret tool needs its two questions: is the helper answering, and is a process alive.');

  // 1. the helper must not answer: a running helper keeps the old secret in memory
  let answers = true;
  try { answers = (await ask(port)) === true; } catch { answers = true; } // a question that fails in a way it should not: refuse
  if (answers) return { code: 1, lines: ['Project Brain\'s helper answers on its port. Stop it first (Start menu, Project Brain, Stop Project Brain helper), then run this again. Nothing was changed.'] };
  // 2. nor may its status say "running" for a process that is still alive (a helper that does not answer may be frozen or starting)
  let status = null;
  try { status = JSON.parse(fs.readFileSync(path.join(dataDir, 'run', 'status.json'), 'utf8')); } catch { status = null; }
  if (status && typeof status === 'object' && status.state === 'running' && Number.isInteger(status.pid) && isAlive(status.pid)) {
    return { code: 1, lines: ['The helper\'s status says it is running, and its process is still alive. Stop it first, then run this again. Nothing was changed.'] };
  }
  // 3. the secret: renamed (kept), then a new one made only where none is
  const file = path.join(dataDir, SECRET_FILE);
  const there = (p) => { try { fs.lstatSync(p); return true; } catch (err) { return errCode(err) !== 'ENOENT'; } };
  if (!there(file)) return { code: 0, lines: ['There is no install-secret, so nothing was changed. The helper makes a new one at its next start.'] };
  const kept = KEPT_PREFIX + stampOf(now());
  const keptFile = path.join(dataDir, kept);
  if (there(keptFile)) return { code: 1, lines: [`A kept secret named ${kept} is already there, so nothing was changed. Run this again in a second.`] };
  try { fs.renameSync(file, keptFile); } catch (err) { return { code: 1, lines: [`install-secret could not be renamed (${errCode(err)}). Nothing was changed.`] }; }
  try { fs.writeFileSync(file, crypto.randomBytes(SECRET_BYTES), { flag: 'wx', mode: 0o600 }); } catch (err) {
    return { code: 1, lines: [`The old secret is kept as ${kept}, but a new install-secret could not be made (${errCode(err)}). The helper makes one at its next start.`] };
  }
  const lines = [
    `The install secret was replaced. The old one is kept beside it as ${kept}.`,
    // the Designer's QA rulings, 1.4 and section 2 item 9 (words: the Humanizer's round 2, R2.6): a tab that already reloaded in the last
    // 30 seconds shows the cookie note instead
    'After the helper starts again, an open Project Brain tab reloads itself once. If a tab shows the note about cookies, tell Leon to press F5 in it.',
  ];
  // 4. asked once more (QA phase 5, Finding 9): a helper that was starting, but not yet listening, at the first question may have read the
  // old secret just before the rename, and would keep it until its next start (words: the Humanizer's round 3, R3.1)
  let late = false;
  try { late = (await ask(port)) === true; } catch { late = false; }
  if (late) lines.push('Project Brain\'s helper answers now. It started during the change and may still use the old secret. Stop it and start it again (Start menu, Project Brain, Stop Project Brain helper, then Start Project Brain helper).');
  return { code: 0, lines };
}

/**
 * The helper's port: the one in config.json when it is a whole number from 1024 to 65535, otherwise 47800. Read only. It refuses a data
 * folder that is not inside a marked scratch folder, unless the command line's private value is given (QA phase 5, Finding 6). `o.fs` is
 * for the unit tests.
 */
function portFrom(dataDir, o = {}) {
  const given = o !== null && typeof o === 'object' ? o : {};
  if (given[REAL_DATA] !== true && !insideMarkedScratch(dataDir)) throw new Refusal('portFrom reads only a data folder inside a marked scratch folder, except from the command line.');
  const fs = given.fs || nodeFs;
  try {
    const c = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
    if (c && Number.isInteger(c.port) && c.port >= 1024 && c.port <= 65535) return c.port;
  } catch { /* no config.json, or not readable: the default */ }
  return DEFAULT_PORT;
}

/** The command line takes no word: the plain line for any word (exit 2), or null when there is none. */
const wordsRefusal = (argv) => (Array.isArray(argv) && argv.length === 0 ? null : 'node tools/new-secret.js takes no word. Nothing was changed.');

/** The command line: the real data folder (helper/secret.js), its port, and the real questions. Takes no word. Resolves the exit code. */
async function main(argv) {
  const refused = wordsRefusal(argv);
  if (refused) { console.error(refused); return 2; }
  const dataDir = dataDirFor();
  const result = await replaceSecret({ dataDir, port: portFrom(dataDir, { [REAL_DATA]: true }), askHealth: askHealthAt, isAlive: processIsAlive, [REAL_DATA]: true });
  for (const line of result.lines) console.log(line);
  return result.code;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });

module.exports = { SECRET_FILE, KEPT_PREFIX, DEFAULT_PORT, HEALTH_LIMIT_MS, Refusal, stampOf, askHealth, processIsAlive, replaceSecret, portFrom, wordsRefusal };
