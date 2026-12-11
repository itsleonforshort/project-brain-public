'use strict';
// Reads the n8n keys the automations reader needs (design-automations-panel.md version 3.1, sections 6.2, 6.3 and 6.6; DD100, DD129;
// CLAUDE.md rule 4; unit test U41). It runs in the reader's worker thread only: net.js and the worker load it, nothing else (U6).
//
// What it reads: only the key NAMES it is given (each source's keyName from automations.json), and only from the `env` block of Claude's
// settings file. In a real start that file is <home>\.claude\settings.json, and this module is the only code of the helper that names it
// (U6). A test start never reads that file: it names a scratch settings file with made-up keys, which must sit in a marked scratch folder
// (the marker in its folder or the folder above), and any path in an account's .claude folder is refused before the disk is asked anything.
//
// Where the values go: nowhere but this module's memory. The reader hands out boxes (KeyBox): an object that holds only the key's NAME.
// The value sits in a WeakMap here, so a box prints, turns into JSON and crosses postMessage as its name alone. Only net.js takes the value
// out (revealKey), at the moment it sets the X-N8N-API-KEY header of a request to the box's own source. Nothing here logs or prints, every
// error is a TypeError with a fixed text, and no answer, error or message holds a value or a path.
//
// Claude Code may write its settings file in place (Integrator Q12), so a read can find it empty, half written, missing for a moment or
// locked. Such a read is tried again 3 times, about 200 ms apart: a parse failure, an empty file, ENOENT, EBUSY and EPERM (DD129). Anything
// else (a file over 1 MB, a folder) is not tried again. After a failed read the last good keys are kept (stale: true); with none, the
// answer is settings-unreadable.
//
// A value is used only if it is printable ASCII with no space, CR or LF, 1 to 4,096 characters (design 6.3). Any other value counts as
// missing (key-missing), so a broken key is never sent; net.js checks the same again before any connection.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readCapped } = require('../files.js');

const MAX_SETTINGS_BYTES = 1024 * 1024;
/** Tries after the first read, and the wait before each (DD129). */
const RETRIES = 3;
const RETRY_MS = 200;
const MAX_KEY_LENGTH = 4096;
/** Printable ASCII with no space (so no CR or LF either), 1 to 4,096 characters. */
const KEY_VALUE_RE = /^[\x21-\x7e]{1,4096}$/;
/** The same rule as config.js's keyName. */
const KEY_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const MAX_NAMES = 64;
/** The reasons a read is tried again: the file is being written, or briefly locked or away. */
const RETRY_CODES = Object.freeze(['ENOENT', 'EBUSY', 'EPERM']);
/** The marker tools/scratch.js puts in every scratch folder (server.js's SCRATCH_MARKER; U41 checks they are equal). */
const SCRATCH_MARKER = '.pb-scratch-marker';
/** Any account's own Claude folder, X:\Users\<name>\.claude and everything in it. */
const USERS_CLAUDE_RE = /^[a-z]:\\users\\[^\\]+\\\.claude(?:\\|$)/i;
const CODES = Object.freeze({ missing: 'key-missing', unreadable: 'settings-unreadable' });

const DECODER = new TextDecoder('utf-8', { fatal: true });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Box -> value. Only this module and revealKey ever look in it. */
const VALUES = new WeakMap();

/** An opaque key: it holds the key's name only. Its value is in VALUES. */
class KeyBox {
  constructor(name) {
    this.name = name;
    Object.freeze(this);
  }
}

/** A box for a value. The reader makes them; net.js's unit test (U40) makes odd ones. The value never leaves this module but by revealKey. */
function wrapKey(name, value) {
  if (typeof name !== 'string' || !KEY_NAME_RE.test(name) || typeof value !== 'string') throw new TypeError('wrapKey: a key name and a text');
  const box = new KeyBox(name);
  VALUES.set(box, value);
  return box;
}

/** The value in a box this module made, or undefined for anything else. For net.js only (U6). */
function revealKey(box) {
  return box instanceof KeyBox ? VALUES.get(box) : undefined;
}

/** Is this a value that may be sent: printable ASCII, no space, CR or LF, at most 4,096 characters? */
const keyUsable = (value) => typeof value === 'string' && value.length <= MAX_KEY_LENGTH && KEY_VALUE_RE.test(value);

/** Claude's settings file under a home folder. The real start's only path; no other code of the helper names it (U6). */
function realSettingsPath(home) {
  return path.join(home, '.claude', 'settings.json');
}

/** The account's own home: the operating system's answer, which no environment word changes. */
function accountHome() {
  try { return os.userInfo().homedir || ''; } catch { return ''; }
}

const lower = (p) => path.resolve(p).toLowerCase();
const inside = (p, folder) => { const a = lower(p); const b = lower(folder); return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep); };

/**
 * Why a test start may not read this path (true), or false. Text checks first, so a path in a .claude folder is refused before the disk
 * is asked anything: any account's .claude folder, the account's own .claude folder wherever its home is, then a file outside a marked
 * scratch folder, and last a link or short name that leads into a .claude folder.
 */
function testPathRefused(p) {
  if (typeof p !== 'string' || p === '' || !path.isAbsolute(p) || /[\u0000-\u001f]/.test(p)) return true;
  const full = path.resolve(p);
  const home = accountHome();
  if (USERS_CLAUDE_RE.test(full) || (home && inside(full, path.join(home, '.claude')))) return true;
  const dir = path.dirname(full);
  if (!fs.existsSync(path.join(dir, SCRATCH_MARKER)) && !fs.existsSync(path.join(path.dirname(dir), SCRATCH_MARKER))) return true;
  let real = null;
  try { real = fs.realpathSync.native(full); } catch { return false; } // not there (yet): the read finds ENOENT
  return USERS_CLAUDE_RE.test(real) || Boolean(home && inside(real, path.join(home, '.claude')));
}

const readSettingsBytes = (file) => readCapped(file, { limit: MAX_SETTINGS_BYTES });

/**
 * One read: { env } when the file was read and parsed (env is {} when it has no env block), { retry: true } for a read worth trying again,
 * or { retry: false } for one that is not.
 */
async function readOnce(file, read, testStart) {
  if (testStart && testPathRefused(file)) return { retry: false };
  let bytes;
  try {
    bytes = await read(file);
  } catch (err) {
    return { retry: Boolean(err && RETRY_CODES.includes(err.code)) };
  }
  if (!(bytes instanceof Uint8Array)) return { retry: false };
  let obj;
  try { obj = JSON.parse(DECODER.decode(bytes)); } catch { return { retry: true }; } // empty, half written, or not UTF-8
  if (!isObject(obj)) return { retry: true };
  return { env: Object.hasOwn(obj, 'env') && isObject(obj.env) ? obj.env : {} };
}

function checkNames(names) {
  if (!Array.isArray(names) || names.length > MAX_NAMES || names.some((n) => typeof n !== 'string' || !KEY_NAME_RE.test(n))) {
    throw new TypeError('keys: the key names must be a list of names like MADE_UP_KEY');
  }
  return [...new Set(names)];
}

/**
 * The key reader of one worker. `testStart` must be true or false.
 *   real start: { testStart: false, home }   reads <home>\.claude\settings.json, and nothing else
 *   test start: { testStart: true, settingsPath }   a scratch settings file in a marked scratch folder, never a .claude folder
 * `read` (the capped read, at most 1 MB) and `wait` are stand-ins for U41.
 *
 * refresh(names) reads the file (with the retries) and keeps a box for each listed name with a usable value. It resolves
 *   { ok: true, stale: false, missing }   read now; `missing` lists the names with no usable value (key-missing)
 *   { ok: true, stale: true, missing }    the read failed after the retries; the last good keys are kept
 *   { ok: false, code: 'settings-unreadable', missing }   the read failed and there are no last good keys
 * box(name) gives the box for a name (null when missing), and codeFor(name) null or 'key-missing'. Refreshes run one after another.
 */
function createKeyReader({ testStart, home, settingsPath, read = readSettingsBytes, wait = sleep } = {}) {
  if (typeof testStart !== 'boolean') throw new TypeError('createKeyReader: testStart must be true or false');
  if (typeof read !== 'function' || typeof wait !== 'function') throw new TypeError('createKeyReader: read and wait must be functions');
  let file;
  if (testStart) {
    if (home !== undefined || testPathRefused(settingsPath)) {
      throw new TypeError('createKeyReader: a test start reads only a scratch settings file in a marked scratch folder, never Claude\'s own');
    }
    file = path.resolve(settingsPath);
  } else {
    if (settingsPath !== undefined || typeof home !== 'string' || !path.isAbsolute(home)) {
      throw new TypeError('createKeyReader: a real start reads only Claude\'s settings file under the home it is given');
    }
    file = realSettingsPath(home);
  }

  let held = new Map(); // name -> box, what box() answers from
  let lastGood = null; // name -> box, from the last read that worked
  let queue = Promise.resolve();

  async function readWithRetries() {
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0) await wait(RETRY_MS);
      const r = await readOnce(file, read, testStart);
      if (r.env) return r.env;
      if (!r.retry || attempt >= RETRIES) return null;
    }
  }

  async function doRefresh(names) {
    const env = await readWithRetries();
    if (env) {
      const fresh = new Map();
      for (const name of names) {
        const value = Object.hasOwn(env, name) ? env[name] : undefined;
        if (keyUsable(value)) fresh.set(name, wrapKey(name, value));
      }
      lastGood = fresh;
      held = fresh;
      return Object.freeze({ ok: true, stale: false, missing: Object.freeze(names.filter((n) => !fresh.has(n))) });
    }
    if (lastGood) {
      held = lastGood;
      return Object.freeze({ ok: true, stale: true, missing: Object.freeze(names.filter((n) => !lastGood.has(n))) });
    }
    held = new Map();
    return Object.freeze({ ok: false, code: CODES.unreadable, missing: Object.freeze([...names]) });
  }

  return Object.freeze({
    refresh(names) {
      const list = checkNames(names);
      const run = queue.then(() => doRefresh(list));
      queue = run.catch(() => {});
      return run;
    },
    box(name) { return (typeof name === 'string' && held.get(name)) || null; },
    codeFor(name) { return typeof name === 'string' && held.has(name) ? null : CODES.missing; },
  });
}

module.exports = {
  MAX_SETTINGS_BYTES, RETRIES, RETRY_MS, MAX_KEY_LENGTH, RETRY_CODES, SCRATCH_MARKER, CODES,
  KeyBox, wrapKey, revealKey, keyUsable, realSettingsPath, createKeyReader,
};
