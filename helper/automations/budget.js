'use strict';
// The request counter of the ngrok sources (design-automations-panel.md version 3.3, sections 5, 6.1, 6.3 and 12, choice B; DD124,
// DD134, DD144, DD145, DD153; unit test U46). Pure counting, plus one small file: <home>\AppData\Local\ProjectBrain\automations-requests.json.
//
// What is counted. Only a source that config.js marked `ngrok: true` (an ngrok host in a real start, or a test stand-in named in
// ngrokStandinPorts, DD134) and that has a budget. This module never looks at a host name or an address: `source.ngrok` alone decides.
// Every other source is always allowed and is not counted, so nothing of it reaches the file (a budget on such a source is not used).
// Per source and per local month ("2026-12"): the requests, retries included (net.js asks before every send), and the answer bytes that
// net.js read (the body bytes, as net.js gives them).
//
// When it stops. The budget is read from the source at every call, so an edited automations.json counts from the next check on.
//   requests >= pauseBackgroundAt, or bytes >= pauseBackgroundAtMB megabytes   paused: background reads refused, panel reads go on
//   requests >= stopAllAt                                                       stopped: every read refused
// A megabyte is 1,000,000 bytes (the smaller reading, so the pause comes a little early, never late). Any answer but plain true makes
// net.js give the code `paused` and send nothing. A read whose `background` is not plainly false counts as a background read. An ngrok
// source with no usable budget (config.js refuses one) and anything that is not a checked source are refused as well: a fault never
// sends an uncounted request to the link.
//
// The month. A new month starts at 0 (the 1st, local time). The month only moves forward: a clock set back over a month's end goes on
// counting into the later month and never drops counts, and a file whose month is later than the clock's is kept the same way.
//
// The file. Read once at the start, through files.js's capped read (at most 64 KB; a UTF-8 byte order mark is allowed). Missing: every
// count is 0, with no notice (a first start). An earlier month: 0 (a new month). Unreadable, too big, a folder, not UTF-8 JSON, or any
// key or value off the shape: this month's count is LOST (DD144), and one notice `count-file-unreadable` is given. Counting from 0 could
// let a month's requests run far past the link's limit, so while the count is lost each counted source starts the month at its
// pauseBackgroundAt requests (bytes 0): background reads pause at once, panel reads go on until stopAllAt. That start is saved at the
// next write, with the mark "lost": true after the sources (DD153), so a restart in the same month stays paused AND lost: a file of
// this month with the mark starts with countLost() true and gives no count-file-unreadable notice (the file itself is fine), and a
// counted source missing from it starts at its pauseBackgroundAt too. countLost() is true until the month moves on; the first write of
// the new month leaves the mark out (so does Claude, with Leon's yes and the helper stopped, when he writes the true count, DD144). Any
// value of "lost" but true, or the key anywhere but last, makes the file broken. The 1st of the next month starts at 0 as usual.
// Written only through runfiles.js's writeRequestCounts, which refuses any text but a month, source ids, whole numbers and the mark: at most once
// a minute (the start counts as a write, so the first comes a minute after it at the soonest) and at stop(). A write that fails keeps
// the counts in memory, is tried again a minute later, and gives one notice `count-file-unwritable`. One counter per data folder: two
// counters on one file would each write over the other's counts, so Claude's tool opens it read-only (DD145): it reads the file, obeys
// `stopped`, counts in memory only, and never writes, not even at stop().
//
// Notices, for the log's `auto-budget` line (design 6.7; wired by the reader), given only when a source's state changes:
//   { id, reason: 'paused', count }      background reads stopped (count: the month's requests)
//   { id, reason: 'stopped', count }     every read stopped
//   { reason: 'count-file-unreadable' }  and  { reason: 'count-file-unwritable' }   at most once each per counter
// A lost count's paused start gives no `paused` notice of its own: the one `count-file-unreadable` notice tells it (U46: logged once).
// After a restart with the saved mark there is no such notice, so each counted source's first ask gives a plain paused notice (DD153).
// Codes only, no words (DD133). The words, for the panel (task C9; design 3.5): `paused` and `stopped` both show amber
// "<the client's name> check paused to save the link's monthly limit." Rows keep their last words with their time. While countLost()
// is true (DD144), amber: "<the client's name> check paused: Project Brain lost its count of this month's requests. Panel checks go on.
// Ask Claude." (the Humanizer's words). Neither ever lights the bar warning.
const fs = require('node:fs');
const path = require('node:path');
const { readCapped } = require('../files.js');
const { requestCountsFile, writeRequestCounts } = require('../runfiles.js');
const { ID_RE } = require('./config.js');

const MAX_COUNT_FILE_BYTES = 64 * 1024;
const SAVE_EVERY_MS = 60 * 1000;
const BYTES_PER_MB = 1000 * 1000;
/** The marker tools/scratch.js puts in every scratch folder (U46 checks they are equal). keys.js is not loaded here (U6). */
const SCRATCH_MARKER = '.pb-scratch-marker';
/** How many folders are looked at for the marker: the data folder and four above it (<scratch>\[home\]AppData\Local\ProjectBrain). */
const SCRATCH_LEVELS = 5;
const MONTH_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const STATES = Object.freeze(['ok', 'paused', 'stopped']);
const NOTICES = Object.freeze(['paused', 'stopped', 'count-file-unreadable', 'count-file-unwritable']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every((k) => hasOwn(o, k));
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const add = (a, b) => Math.min(Number.MAX_SAFE_INTEGER, a + b);
const DECODER = new TextDecoder('utf-8', { fatal: true }); // drops a leading byte order mark; refuses bytes that are not UTF-8
const ZERO = Object.freeze({ requests: 0, bytes: 0 });

/** The local month of a time, like "2026-12". Pure. */
function monthKey(ms) {
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * The counts in the file's bytes: { month, counts: Map(id -> { requests, bytes }), lost }, or null for anything off the shape. `lost` is
 * true only for the mark "lost": true as the last key (DD153); any other value of "lost", or the key anywhere else, is off the shape. Pure.
 */
function parseCounts(bytes) {
  let o;
  try { o = JSON.parse(DECODER.decode(bytes)); } catch { return null; }
  if (!isObject(o)) return null;
  const lost = hasOwn(o, 'lost');
  if (lost && (o.lost !== true || Object.keys(o).indexOf('lost') !== 2)) return null;
  if (!sameKeys(o, lost ? ['month', 'sources', 'lost'] : ['month', 'sources']) || typeof o.month !== 'string' || !MONTH_RE.test(o.month) || !isObject(o.sources)) return null;
  const counts = new Map();
  for (const [id, c] of Object.entries(o.sources)) {
    if (!ID_RE.test(id) || !isObject(c) || !sameKeys(c, ['requests', 'bytes']) || !isCount(c.requests) || !isCount(c.bytes)) return null;
    counts.set(id, { requests: c.requests, bytes: c.bytes });
  }
  return { month: o.month, counts, lost };
}

/**
 * The counts as plain numbers, sources in id order: { month, sources: { id: { requests, bytes } } }, and lost: true after the sources
 * only when `lost` is true (DD153). Pure.
 */
function countsObject(month, counts, lost = false) {
  const sources = {};
  for (const id of [...counts.keys()].sort()) sources[id] = Object.freeze({ requests: counts.get(id).requests, bytes: counts.get(id).bytes });
  return Object.freeze(lost === true ? { month, sources: Object.freeze(sources), lost: true } : { month, sources: Object.freeze(sources) });
}

/** The file's text: a month, source ids and whole numbers, the mark "lost": true while the count is lost (DD153), and a newline. Pure. */
const countsText = (month, counts, lost = false) => JSON.stringify(countsObject(month, counts, lost)) + '\n';

/**
 * The limits of a source: { pauseAt, stopAt, pauseBytes } for a counted one (`ngrok` true and a usable budget), null for one that is
 * never counted (`ngrok` not true, DD134), or false for one that is refused (not a source, a bad id, or an ngrok source with no usable
 * budget). Pure.
 */
function limitsOf(source) {
  if (!isObject(source)) return false;
  if (source.ngrok !== true) return null;
  const b = source.budget;
  if (typeof source.id !== 'string' || !ID_RE.test(source.id) || !isObject(b)) return false;
  const { pauseBackgroundAt: pauseAt, stopAllAt: stopAt, pauseBackgroundAtMB: mb } = b;
  if (![pauseAt, stopAt, mb].every((n) => Number.isSafeInteger(n) && n >= 1) || !(pauseAt < stopAt)) return false;
  return Object.freeze({ pauseAt, stopAt, pauseBytes: mb * BYTES_PER_MB });
}

/** A counted source's state from its counts: 'ok', 'paused' (background reads stop) or 'stopped' (every read stops). Pure. */
function stateFor(c, lim) {
  if (c.requests >= lim.stopAt) return 'stopped';
  if (c.requests >= lim.pauseAt || c.bytes >= lim.pauseBytes) return 'paused';
  return 'ok';
}

/** The real place a path leads to: the real path of its nearest folder that is there, and the rest of it as written. */
function realOf(p) {
  const rest = [];
  for (let d = p; ;) {
    try { return path.join(fs.realpathSync.native(d), ...rest); } catch { /* not there (yet): the folder above */ }
    const up = path.dirname(d);
    if (up === d) return p;
    rest.unshift(path.basename(d));
    d = up;
  }
}

/** Is the folder in a marked scratch folder (the marker in it or in one of the four folders above), by its path and where it leads? */
function inMarkedScratch(dir) {
  const marked = (p) => {
    for (let d = p, i = 0; i < SCRATCH_LEVELS; i++) {
      if (fs.existsSync(path.join(d, SCRATCH_MARKER))) return true;
      const up = path.dirname(d);
      if (up === d) return false;
      d = up;
    }
    return false;
  };
  return marked(dir) && marked(realOf(dir));
}

const readCountFile = (file) => readCapped(file, { limit: MAX_COUNT_FILE_BYTES });

/**
 * Opens the counter (one per helper, in the reader's worker; task C7 wires it). Reads the counts file once, then counts in memory.
 *   testStart              true or false (required). A test start counts only in a data folder inside a marked scratch folder, so a test
 *                          never reads or writes the real data folder (CLAUDE.md rules 2 and 10).
 *   dataDir                the helper's data folder, a full path (<home>\AppData\Local\ProjectBrain)
 *   readOnly               true or false (false when left out). True for Claude's tool (DD145): the file is read, every rule applies,
 *                          the counts stay in memory, and nothing is ever written (no timer; stop() writes nothing and gives true)
 *   now                    the clock, for the month (a test gives its own)
 *   setTimer, clearTimer   the timer of the minute between writes (a test gives its own)
 *   onNotice               called with each notice above; a throw from it is ignored
 *   read, write            for tests: stand-ins for the capped read and for runfiles.js's writeRequestCounts
 * Resolves { allow(source, { background }), countRequest(source), countBytes(source, bytes), stateOf(source), countLost(), snapshot(),
 * stop() }.
 * The first three are the budget of net.js (task C4). stop() writes what is not written yet, ends the timer and refuses every read
 * after it; call it before the worker or the helper ends.
 */
async function openBudget({
  testStart, dataDir, readOnly = false, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, onNotice = () => {},
  read = readCountFile, write = writeRequestCounts,
} = {}) {
  if (typeof testStart !== 'boolean') throw new TypeError('openBudget: testStart must be true or false');
  if (typeof readOnly !== 'boolean') throw new TypeError('openBudget: readOnly must be true or false');
  if (typeof dataDir !== 'string' || dataDir === '' || !path.isAbsolute(dataDir) || /[\u0000-\u001f]/.test(dataDir)) {
    throw new TypeError('openBudget: dataDir must be a full path');
  }
  for (const [name, f] of Object.entries({ now, setTimer, clearTimer, onNotice, read, write })) {
    if (typeof f !== 'function') throw new TypeError(`openBudget: ${name} must be a function`);
  }
  if (testStart && !inMarkedScratch(path.resolve(dataDir))) {
    throw new TypeError('openBudget: a test start counts only in a marked scratch folder, never in the real data folder');
  }
  const notice = (n) => { try { onNotice(Object.freeze(n)); } catch { /* a notice never stops the counting */ } };

  let loaded = null;
  let unreadable = false;
  try {
    loaded = parseCounts(await read(requestCountsFile(dataDir)));
    unreadable = loaded === null;
  } catch (err) {
    unreadable = !err || err.code !== 'ENOENT'; // a missing file is a first start, not a fault
  }
  let month = monthKey(now());
  let counts = new Map();
  let markedLost = false; // DD153: the file of this month (or of a later one, the clock set back) holds the mark "lost": true
  if (loaded && loaded.month >= month) { month = loaded.month; counts = loaded.counts; markedLost = loaded.lost === true; }
  // DD144: a file that is there but cannot be trusted loses this month's count. Never 0: each counted source starts paused (entry()).
  // DD153: the saved mark keeps the count lost after a restart in the same month; an earlier month's mark goes with its month.
  let countIsLost = unreadable || markedLost;
  if (unreadable) notice({ reason: 'count-file-unreadable' });

  const told = new Map(); // id -> the state the last notice gave ('ok' until a change)
  let dirty = false; // counts not written yet
  let closed = false;
  let timer = null; // set while less than a minute has passed since the last write (or the start)
  let toldUnwritable = false;

  /** A new month (by the clock, forward only) starts every count at 0, and ends a lost count's mark (DD144): the next write leaves it out (DD153). */
  function roll() {
    const m = monthKey(now());
    if (m > month) { month = m; counts = new Map(); told.clear(); countIsLost = false; }
  }

  /** Writes the counts when something is not written yet. True when nothing is left unwritten. */
  function save() {
    if (!dirty || readOnly) return true; // a read-only counter never writes (DD145)
    try {
      write(dataDir, countsText(month, counts, countIsLost));
      dirty = false;
      return true;
    } catch {
      if (!toldUnwritable) { toldUnwritable = true; notice({ reason: 'count-file-unwritable' }); }
      return false;
    }
  }
  function coolDown() {
    timer = setTimer(afterCoolDown, SAVE_EVERY_MS);
    if (timer && typeof timer.unref === 'function') timer.unref(); // the minute never keeps the worker alive: stop() writes the rest
  }
  function afterCoolDown() {
    timer = null;
    if (closed || !dirty) return;
    save();
    coolDown();
  }
  /** After a count: written at once when a minute has passed since the last write, else when that minute ends. */
  function changed() {
    dirty = true;
    if (readOnly || closed || timer !== null) return;
    save();
    coolDown();
  }
  if (!readOnly) coolDown(); // the start counts as a write; a read-only counter has no timer

  /** The state of a counted source now, with a notice when it changed to paused or stopped. */
  function judge(id, lim) {
    roll();
    const c = countIsLost ? entry(id, lim) : counts.get(id) || ZERO; // a lost count makes the paused start at once (DD144)
    const state = stateFor(c, lim);
    if ((told.get(id) || 'ok') !== state) {
      told.set(id, state);
      if (state !== 'ok') notice({ id, reason: state, count: c.requests });
    }
    return state;
  }
  /**
   * The counts of a counted source this month, made when new: at 0, or, while the count is lost, at its pauseBackgroundAt (DD144). That
   * start is told by the one count-file-unreadable notice (no paused notice of its own), or, after a restart with the saved mark (no
   * such notice), by a plain paused notice at its first ask (DD153); it is saved at the next write, with the mark.
   */
  function entry(id, lim) {
    roll();
    let c = counts.get(id);
    if (!c) {
      c = { requests: countIsLost ? lim.pauseAt : 0, bytes: 0 };
      counts.set(id, c);
      if (countIsLost) { if (unreadable) told.set(id, stateFor(c, lim)); changed(); }
    }
    return c;
  }

  return Object.freeze({
    /** True when this read may be sent; otherwise a code ('paused', 'stopped', or 'closed' after stop()), and net.js sends nothing. */
    allow(source, how) {
      if (closed) return 'closed';
      const lim = limitsOf(source);
      if (lim === null) return true;
      if (lim === false) return 'stopped';
      const state = judge(source.id, lim);
      if (state === 'stopped') return 'stopped';
      if (state === 'paused' && !(isObject(how) && how.background === false)) return 'paused';
      return true;
    },
    /** Counts one send (net.js calls it after allow said true, before the send; the retry too). */
    countRequest(source) {
      const lim = limitsOf(source);
      if (!lim) return;
      const c = entry(source.id, lim);
      c.requests = add(c.requests, 1);
      judge(source.id, lim);
      changed();
    },
    /** Counts the answer bytes net.js read for one send (0 for none). */
    countBytes(source, bytes) {
      const lim = limitsOf(source);
      if (!lim || !Number.isSafeInteger(bytes) || bytes <= 0) return;
      const c = entry(source.id, lim);
      c.bytes = add(c.bytes, bytes);
      judge(source.id, lim);
      changed();
    },
    /** 'ok', 'paused' or 'stopped' (a source that is never counted is always 'ok'; a refused one is 'stopped'). */
    stateOf(source) {
      const lim = limitsOf(source);
      if (lim === null) return 'ok';
      if (lim === false) return 'stopped';
      return judge(source.id, lim);
    },
    /**
     * True while this month's count is lost (DD144): the counts file was broken, too big or unreadable at the start, or it held the
     * saved mark "lost": true (DD153), so each counted source started the month paused. False again once the month moves on. The
     * snapshot's source carries it (countLost).
     */
    countLost() {
      roll();
      return countIsLost;
    },
    /** This month's counts, numbers only: { month, sources: { id: { requests, bytes } } }. */
    snapshot() {
      roll();
      return countsObject(month, counts);
    },
    /**
     * Writes what is not written yet, ends the timer, and refuses every read from now on. True when nothing is left unwritten. A
     * read-only counter writes nothing and gives true (DD145).
     */
    stop() {
      closed = true;
      if (timer !== null) { clearTimer(timer); timer = null; }
      return save();
    },
  });
}

module.exports = {
  MAX_COUNT_FILE_BYTES, SAVE_EVERY_MS, BYTES_PER_MB, SCRATCH_MARKER, STATES, NOTICES,
  monthKey, parseCounts, countsObject, countsText, limitsOf, stateFor, openBudget,
};
