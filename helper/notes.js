'use strict';
// The notes watcher (architecture-v4, 3.7 and integrator-v3 note 11; PRD criteria 29 and 76; DD33 and DD34; unit test U21).
// It tells the Project Brain page when a brain's notes copy changed, so the page can tell that brain's frame.
//
//  - A brain's notes copy is `_app\brain-data.js`. The brain's own build script writes it with a temporary name, then renames it
//    over the old file (Acme's build-snapshot.js does: `brain-data.js.tmp-<pid>`, then a rename).
//  - While at least one Project Brain page has its event stream open, the helper watches each brain's `_app\` folder (not its
//    sub-folders). Both kinds of event ("rename" and "change") for `brain-data.js` count; every other name (the temporary
//    one included) is ignored; an event with no name is taken as "maybe".
//  - On a change it waits 300 ms (a burst of events is one look), looks at the file's size and time, and only if they moved reads
//    the file once, whole, through the capped read of files.js (opened to read only, the OPEN file looked at, at most 64 MB and one byte
//    read: DD80), and takes its SHA-256. A new fingerprint raises that brain's number by one and calls onChange(id, n).
//    The first look at a brain the helper has never looked at is only a starting point and raises nothing. The same notes written
//    again raise nothing.
//  - A brain's number only goes up for as long as the helper runs (DD60). A brain that leaves the list and comes back (its entry page was
//    missing at one 10-second look) or moves to another folder keeps counting from its old number, so the page, which knows that number,
//    cannot take the next notice for one it has already seen (QA phase 3, M5). It also keeps the fingerprint of the copy it last saw
//    (Designer's sign-off of the review round, difference 46): its first look after it came back or moved reads the copy once and
//    compares it with that fingerprint, as the first look after watching stopped and started again does. A copy that changed meanwhile
//    (or a different copy in the new folder, or a first copy where the brain had none) raises the number by one and its frame is told;
//    the same copy raises nothing; a brain the helper never looked at has no fingerprint, so its first look is a starting point.
//  - A backup look every 10 seconds (size and time) catches a change the watcher missed, and starts a watcher that failed.
//  - When the last page stream has been closed for 30 seconds the watchers stop and nothing more is read. They start again with
//    the next page.
//  - Nothing is kept but the number and the fingerprint: never the text. The file is opened to read only, read (at most 64 MB and
//    one byte) and closed at once, and the helper never writes or renames a file in a brain's folder and keeps none open between
//    reads. A read can still block the
//    brain's own rebuild (a rename over the file) for the moment it lasts: Windows refuses a rename over a file that any program
//    has open, even briefly (DD63). Probe P21: at a normal pace no rebuild failed, in phase 2 (one-step readFile) and in phase 4
//    (the capped read, 0 of 37); under its made-up load of about 1,400 reads a second, 1 to 5 of 40 failed with readFile in phase 2
//    and 15 to 27 of 40 with the capped read in phase 4 (it is four steps where readFile was one: see the comment on readCapped in
//    files.js; accepted as it is, difference 69). The old copy always stayed whole. Acme's route is asked to make its build script try
//    its rename again. This module has no write call at all (unit test U6).
//  - A copy bigger than the file server will give (paths.js, 64 MB) is not read at all: one `notes-error` line with the code
//    TOOBIG, once, for as long as it stays that big (QA M6). The look at the size answers most cases without opening the file; the read
//    itself checks the open file, so a copy that grew past the limit after the look is refused the same way: that one line, no
//    fingerprint taken, no notice sent (DD80; Tester phase 2, F2).
//  - Watching starts one turn of the event loop after it is asked for (setImmediate), never inside the call that asked: a first
//    page stream or a changed sections.json never waits on fs.watch of a slow client folder (QA M1, King's condition 3).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { MAX_FILE_BYTES } = require('./paths');
const { readCapped } = require('./files');

const DEBOUNCE_MS = 300; // wait after a change before looking
const MAX_WAIT_MS = 1500; // a file that keeps changing is still looked at this often
const BACKUP_MS = 10000;
const STOP_AFTER_MS = 30000;
const APP_FOLDER = '_app';
const COPY_NAME = 'brain-data.js';

const errCode = (err) => (err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(err.code) ? err.code : 'ERR');

/** Does a watcher event name mean the notes copy? The temporary names (brain-data.js.tmp-1234) and every other file do not. */
function isCopyEvent(filename) {
  if (filename === null || filename === undefined) return true; // Windows may report no name: look to be safe
  return String(filename).toLowerCase() === COPY_NAME;
}

/**
 * Makes the watcher. Nothing is watched until start(). Options, all for tests except `log` and `onChange`:
 *   log        the helper's log (warn 'notes-error' with the brain's id and an error code, once per failure)
 *   onChange   called as onChange(id, n) when a brain's notes really changed (n is its new number)
 *   watch, readFile, stat   stand-ins for fs.watch, the capped read of files.js (readCapped: the bytes, or an error with the code TOOBIG) and
 *                           fs.promises.stat
 *   now, setTimer, clearTimer, setIntervalFn, clearIntervalFn   a clock
 *   defer      runs a function one turn of the event loop later (default: setImmediate)
 */
function createNotesWatcher({
  log = { write() {} },
  onChange = () => {},
  watch = fs.watch,
  readFile = readCapped,
  stat = fs.promises.stat,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  defer = setImmediate,
} = {}) {
  let brains = new Map(); // id -> state
  // A brain's number only goes up for as long as the helper runs (DD60: the numbers start again only after a helper restart). The 10-second
  // look drops a brain from the list whenever its entry page is missing at one look (a git checkout in its folder, for example) and takes
  // it back when the page is back; if its number started again at 0, the page, which still knows the old one, could swallow the next
  // notice as "already told" (QA phase 3, M5). So the number of a brain that leaves the list (or moves to another folder) is kept here,
  // and with it the fingerprint of the copy it last saw: while it is out its watcher is closed, so a change made then is found by its
  // first look when it is back, which compares the copy with that fingerprint (a null fingerprint means the helper never looked at it).
  const kept = new Map(); // id -> { n, fingerprint }: what the brain had when it left
  let active = false;
  let stopTimer = null;
  let backupTimer = null;

  const newBrain = (id, folder) => {
    const was = kept.get(id);
    return {
      id, folder, file: path.join(folder, APP_FOLDER, COPY_NAME), dir: path.join(folder, APP_FOLDER),
      // `sig` stays empty on purpose: the first look reads the copy once and compares its SHA-256 with the kept fingerprint
      watcher: null, n: was ? was.n : 0, fingerprint: was ? was.fingerprint : null, sig: null, timer: null, firstAt: 0, reading: false, again: false, warned: false, tooBig: false,
    };
  };

  function warn(b, err) {
    if (b.warned) return;
    b.warned = true;
    log.write('warn', 'notes-error', { id: b.id, code: errCode(err) });
  }

  function closeWatcher(b) {
    if (b.watcher) { try { b.watcher.close(); } catch { /* already closed */ } b.watcher = null; }
  }

  function closeBrain(b) {
    closeWatcher(b);
    if (b.timer !== null) { clearTimer(b.timer); b.timer = null; }
  }

  /**
   * The notes copy is bigger than the file server will give (paths.js, 64 MB), so the page could not load it anyway: it is not read,
   * and that is written to the log once while it stays so big. Like a brain with no copy, a brain whose first copy is too big starts
   * from "no copy", so the first usable copy is a change and its frame is told.
   */
  function tooBig(b) {
    if (b.fingerprint === null) { b.fingerprint = ''; b.sig = null; }
    if (b.tooBig) return;
    b.tooBig = true;
    log.write('warn', 'notes-error', { id: b.id, code: 'TOOBIG' });
  }

  /** One look at the file (after the wait): size and time first; the file is read only if they moved. */
  async function check(b) {
    if (b.reading) { b.again = true; return; }
    b.reading = true;
    try {
      const st = await stat(b.file);
      if (st.size > MAX_FILE_BYTES) { tooBig(b); return; }
      const sig = `${st.size}:${st.mtimeMs}`;
      if (b.fingerprint !== null && sig === b.sig) { b.tooBig = false; return; } // the same file as at the last look
      const bytes = await readFile(b.file); // whole, closed at once, and the open file checked against the limit (DD80)
      b.tooBig = false; // it fits again: read well. (Until a read has gone well the line is written once, even if the look says small and the read says big.)
      const fingerprint = crypto.createHash('sha256').update(bytes).digest('hex');
      b.sig = sig;
      if (b.fingerprint === null) { b.fingerprint = fingerprint; return; } // the first look is a starting point, not a change
      if (fingerprint === b.fingerprint) return; // the same notes, written again
      b.fingerprint = fingerprint;
      b.n += 1;
      if (active && brains.get(b.id) === b) onChange(b.id, b.n);
    } catch (err) {
      // The copy grew past the limit between the look and the read: the same as the look would have found (one line, no fingerprint, no notice).
      if (err && err.code === 'TOOBIG') tooBig(b);
      else if (errCode(err) !== 'ENOENT') warn(b, err);
      // A missing file is a rebuild in the middle of its work, or a brain with no copy yet: the next look will do. A brain that has
      // never had a copy starts from "no copy" (an empty fingerprint), so its first copy counts as a change and its frame is told.
      else if (b.fingerprint === null) { b.fingerprint = ''; b.sig = null; }
    } finally {
      b.reading = false;
      if (b.again) { b.again = false; if (active) schedule(b); }
    }
  }

  /** Asks for a look soon. Events that come close together make one look; a file that never settles is still looked at. */
  function schedule(b) {
    if (!active) return;
    const t = now();
    if (b.timer === null) b.firstAt = t; else clearTimer(b.timer);
    const wait = Math.min(DEBOUNCE_MS, Math.max(0, b.firstAt + MAX_WAIT_MS - t));
    b.timer = setTimer(() => { b.timer = null; check(b); }, wait);
  }

  /** Starts the folder watcher of one brain if it has none. A failure is written once; the backup look tries again. */
  function ensureWatcher(b) {
    if (b.watcher) return;
    try {
      const w = watch(b.dir, { persistent: false }, (_type, filename) => { if (isCopyEvent(filename)) schedule(b); });
      w.on('error', (err) => { closeWatcher(b); warn(b, err); });
      b.watcher = w;
      b.warned = false;
    } catch (err) {
      b.watcher = null;
      warn(b, err);
    }
  }

  function watchAll() {
    for (const b of brains.values()) { ensureWatcher(b); check(b); }
  }

  /** Starts watching one turn of the event loop from now (QA M1): fs.watch on a client folder never runs inside the caller's turn. */
  function watchSoon() {
    defer(() => { if (active) watchAll(); });
  }

  function stopWatching() {
    active = false;
    if (backupTimer !== null) { clearIntervalFn(backupTimer); backupTimer = null; }
    for (const b of brains.values()) closeBrain(b);
  }

  return {
    /**
     * The brains to watch: [{ id, folder }] (the folder is the brain's real path). A brain keeps its number, and the fingerprint of the
     * copy it last saw, for as long as the helper runs: unchanged, moved to another folder, or taken out of the list and put back later
     * (M5). Its copy is looked at afresh when it is new or moved: for a brain the helper never looked at that first look is a starting
     * point, not a change; for one that was looked at, it is compared with the kept fingerprint, so a copy that changed while the brain
     * was out (or a different copy in its new folder) raises the number by one and is told once.
     */
    setBrains(list) {
      const next = new Map();
      for (const { id, folder } of list) {
        const old = brains.get(id);
        if (old && old.folder === folder) { next.set(id, old); continue; }
        if (old) { kept.set(id, { n: old.n, fingerprint: old.fingerprint }); closeBrain(old); }
        next.set(id, newBrain(id, folder));
      }
      for (const [id, old] of brains) if (!next.has(id)) { kept.set(id, { n: old.n, fingerprint: old.fingerprint }); closeBrain(old); }
      brains = next;
      if (active) watchSoon();
    },
    /** A Project Brain page opened its event stream: watch (or go on watching). */
    start() {
      if (stopTimer !== null) { clearTimer(stopTimer); stopTimer = null; }
      if (active) return;
      active = true;
      backupTimer = setIntervalFn(() => { watchAll(); }, BACKUP_MS);
      if (backupTimer && backupTimer.unref) backupTimer.unref();
      watchSoon();
    },
    /** The last page stream closed: stop watching 30 seconds from now, unless a page comes back first. */
    scheduleStop() {
      if (!active || stopTimer !== null) return;
      stopTimer = setTimer(() => { stopTimer = null; stopWatching(); }, STOP_AFTER_MS);
      if (stopTimer && stopTimer.unref) stopTimer.unref();
    },
    /** Stops at once (the helper is ending). */
    stop() {
      if (stopTimer !== null) { clearTimer(stopTimer); stopTimer = null; }
      stopWatching();
    },
    /** Every brain's number: { acme: 3 }. In memory only, so it is always ready at once. */
    numbers() {
      const out = {};
      for (const [id, b] of brains) out[id] = b.n;
      return out;
    },
    isActive: () => active,
    isWatching: (id) => !!(brains.get(id) && brains.get(id).watcher),
    /** Brain ids, in the order given (for tests). */
    ids: () => [...brains.keys()],
  };
}

module.exports = { DEBOUNCE_MS, MAX_WAIT_MS, BACKUP_MS, STOP_AFTER_MS, APP_FOLDER, COPY_NAME, isCopyEvent, createNotesWatcher };
