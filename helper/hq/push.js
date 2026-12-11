'use strict';
// Live HQ news (architecture-v4, 3.6; unit test U13): pushes each change in Claude Code's session files to every HQ page as
// it happens, instead of on a timer.
//
//  - The helper watches Claude Code's projects folder only while an HQ page has its live stream open (the HQ starts in
//    Live, so that is whenever a Project Brain tab is open, unless Leon picked Demo). When the last stream has been closed
//    for 10 seconds, the watcher stops and nothing more is read.
//  - A change to a session file asks for a snapshot. The first change gets one 100 ms later, at most one snapshot is made
//    every 250 ms, and a change that arrives while a snapshot is being made asks for one more after it.
//  - A quiet tick every 2 seconds covers agents that finish or go quiet as time passes, and any change the watcher missed
//    (Windows may report a write late; a watcher event with no file name, or a watcher error, also asks for a snapshot).
//  - A snapshot is sent to a stream only if it differs from the last one sent to THAT stream (compared without "now": the page
//    keeps its own clock).
//  - If the watcher fails (folder missing, too many changes at once), it starts again after 5 seconds.
//  - (DD84; QA phase 4, S1) The reader answers from a worker thread (live-thread.js), so a snapshot is a promise: the scheduler stays busy
//    until it settles, a change meanwhile asks for one more after it, and the tick waits. A page that connects is never made to wait inside
//    its request for a snapshot: its stream opens at once, with the newest snapshot while the live news is running (and only that page is
//    marked as having it), or with nothing before the first one, and it gets a fresh one as soon as the reader has it.
//  - (DD94) The reader keeps four counts since its worker started (an agent named late, an agent it gave up naming, a finished agent
//    that started again on a new message or on new work) and sends them in each snapshot as `reader`. When a count has gone up since
//    the last snapshot, one `live-count` line is written with its reason code and its new total (a lower number, from a new worker,
//    only resets the mark). Then `reader` is taken out before the snapshot is kept or sent, so no page ever gets it, and a snapshot
//    whose only change is a count is not sent again.
// This only reads. It never writes in Claude Code's folder.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FIRST_DELAY_MS = 100;
const MIN_GAP_MS = 250;
const TICK_MS = 2000;
const IDLE_MS = 10000;
const RETRY_WATCH_MS = 5000;

/**
 * The timing rules, with no files and no real clock (so a test can drive them with a fake one).
 * `take(reason)` makes a snapshot and sends it if it changed. It may give a promise (DD84): the scheduler is busy until it settles.
 */
function createScheduler({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, take }) {
  let active = false;
  let timer = null;
  let tickTimer = null;
  let running = false;
  let again = false;
  let lastRunAt = -Infinity;

  /** The snapshot is done (or failed): a change that came meanwhile asks for one more now. */
  function finished() {
    running = false;
    if (again) { again = false; change(); }
  }

  function runNow(reason) {
    timer = null;
    if (!active) return;
    running = true;
    lastRunAt = now();
    let result;
    try { result = take(reason); } catch (err) { running = false; throw err; }
    if (result && typeof result.then === 'function') result.then(finished, finished); // busy until it settles; the tick waits
    else finished();
  }

  function change() {
    if (!active) return;
    if (running) { again = true; return; } // a change during a snapshot asks for one more after it
    if (timer) return; // one is already coming
    timer = setTimer(() => runNow('change'), Math.max(FIRST_DELAY_MS, lastRunAt + MIN_GAP_MS - now()));
  }

  function scheduleTick() {
    tickTimer = setTimer(() => {
      tickTimer = null;
      if (!active) return;
      if (!timer && !running && now() - lastRunAt >= MIN_GAP_MS) runNow('tick');
      scheduleTick();
    }, TICK_MS);
  }

  return {
    start() { if (active) return; active = true; scheduleTick(); },
    stop() {
      active = false;
      again = false;
      if (timer) { clearTimer(timer); timer = null; }
      if (tickTimer) { clearTimer(tickTimer); tickTimer = null; }
    },
    change,
    isActive: () => active,
  };
}

const errCode = (err) => (err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(err.code) ? err.code : 'ERR');

/** Claude Code's projects folder, from the home folder exactly as live.js does it. */
const claudeProjectsDir = (home = os.homedir()) => path.join(home, '.claude', 'projects');

/** The reader's own codes for "not now" (the worker waits after it ended by itself; the reader was stopped): no line for them (DD84). */
const QUIET_CODES = new Set(['WAITING', 'STOPPED']);

/**
 * The live reader's four counts (DD94; `reader` in each snapshot), each with the reason code of its `live-count` line, in the order the
 * lines are written. A line carries only a reason code and a count (log.js): no name, path or text.
 */
const LIVE_COUNT_REASONS = Object.freeze({ metaLate: 'meta-late', metaNone: 'meta-none', resumedPrompt: 'resumed-prompt', resumedTool: 'resumed-tool' });

/**
 * Glue: one live reader, one watcher, one group of streams.
 *   open(res, headers)  an HQ page asked for its live stream
 * `makeReader` makes the reader: in the helper, the worker thread's (live-thread.js, which runs live.js, changed only as DD94 says; DD84); a test gives a
 * made-up one. Its snapshot() may give a snapshot or a promise of one; its stop(), if it has one, is called by stop(). `group` is a stream
 * group from sse.js made with this object's `onFirst` and `onEmpty` (see `groupHooks`).
 */
function createLivePush({ makeReader, rootDir = claudeProjectsDir(), log, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, watch = fs.watch }) {
  let reader = null;
  let watcher = null;
  let group = null;
  let idleTimer = null;
  let retryTimer = null;
  let warned = false;
  let lastSnap = null; // the newest snapshot while the live news runs; forgotten when it stops (deactivate)

  const marks = {}; // DD94: each of the reader's counts as last seen; kept while the reader is (it outlives a stop of the live news)

  const theReader = () => { reader = reader || makeReader(); return reader; };
  const keyOf = (snap) => JSON.stringify({ ...snap, now: 0 });

  /**
   * DD94: one `live-count` line for each of the reader's counts that has gone up since the last snapshot, with its new total; nothing
   * for a count that is unchanged; a lower number (a new worker starts at 0) only resets the mark, with no line. Gives the snapshot
   * without `reader` (a copy; the reader's own object is not changed), so no page ever gets the counts and `keyOf` is as before.
   */
  function noteCounts(snap) {
    if (!snap || typeof snap !== 'object' || !('reader' in snap)) return snap;
    const { reader: counts, ...shown } = snap;
    for (const [name, reason] of Object.entries(LIVE_COUNT_REASONS)) {
      const n = counts ? counts[name] : undefined;
      if (!Number.isSafeInteger(n) || n < 0) continue; // not a count: no line, and the mark stays
      if (n > (marks[name] || 0)) log.write('info', 'live-count', { reason, count: n });
      marks[name] = n;
    }
    return shown;
  }

  const scheduler = createScheduler({
    now, setTimer, clearTimer,
    take: async () => {
      let snap;
      try {
        snap = await theReader().snapshot();
      } catch (err) {
        const code = errCode(err);
        if (!QUIET_CODES.has(code)) log.write('warn', 'live-error', { code });
        return;
      }
      snap = noteCounts(snap); // the lines first, then the counts are out before the snapshot is kept or sent (DD94)
      if (!scheduler.isActive()) return; // the live news stopped while the reader worked: nothing is kept or sent
      lastSnap = snap;
      if (!group) return;
      const k = keyOf(snap);
      // Each stream is sent the snapshot only if it differs from the last one THAT stream was sent (QA S7). One shared "last one
      // sent" let a page that connected a moment after a change use it up for everyone: the others never got that change.
      group.forEach((stream) => {
        if (stream.lastKey === k) return; // nothing new for this stream
        if (stream.send('snapshot', snap)) stream.lastKey = k;
      });
    },
  });

  function startWatching() {
    retryTimer = null;
    if (watcher || !scheduler.isActive()) return;
    try {
      watcher = watch(rootDir, { recursive: true, persistent: false }, (_type, filename) => {
        if (filename === null || filename === undefined || /\.jsonl$|\.meta\.json$/i.test(String(filename))) scheduler.change();
      });
      watcher.on('error', (err) => {
        failWatcher(err);
      });
      warned = false;
    } catch (err) {
      failWatcher(err);
    }
  }

  function failWatcher(err) {
    if (watcher) { try { watcher.close(); } catch { /* already closed */ } watcher = null; }
    if (!warned) { warned = true; log.write('warn', 'live-error', { code: errCode(err) }); }
    scheduler.change(); // a snapshot now; the tick covers the rest
    if (scheduler.isActive() && !retryTimer) retryTimer = setTimer(startWatching, RETRY_WATCH_MS);
  }

  function activate() {
    if (idleTimer) { clearTimer(idleTimer); idleTimer = null; }
    scheduler.start();
    startWatching();
  }

  function deactivate() {
    idleTimer = null;
    scheduler.stop();
    lastSnap = null; // the reader and its worker are kept: the next first read is the short, catching-up kind (DD84)
    if (retryTimer) { clearTimer(retryTimer); retryTimer = null; }
    if (watcher) { try { watcher.close(); } catch { /* already closed */ } watcher = null; }
  }

  return {
    /** Hooks for the stream group: the first stream turns the watcher on, the last one off (after 10 s). */
    groupHooks: {
      onFirst: activate,
      onEmpty() { if (!idleTimer) idleTimer = setTimer(deactivate, IDLE_MS); },
    },
    attach(g) { group = g; },
    /**
     * A new HQ stream. It never waits for the reader inside the request (DD84): it opens at once, with the newest snapshot while the live news
     * is running (only that stream is marked as having it, QA S7), or with nothing before the first one; then a fresh snapshot is asked for,
     * and comes as soon as the reader has it.
     */
    open(res, headers) {
      const snap = lastSnap;
      const opened = group.open(res, headers, snap !== null ? [['snapshot', snap]] : []);
      if (opened.ok && opened.stream && snap !== null) opened.stream.lastKey = keyOf(snap); // a refused open (429) marks nobody
      if (opened.ok) scheduler.change();
      return opened;
    },
    /** The helper is ending: the watcher, the timers and the reader (its worker) stop. */
    stop() {
      deactivate();
      if (reader && typeof reader.stop === 'function') reader.stop();
    },
    isWatching: () => watcher !== null,
    isActive: () => scheduler.isActive(),
  };
}

module.exports = { FIRST_DELAY_MS, MIN_GAP_MS, TICK_MS, IDLE_MS, RETRY_WATCH_MS, LIVE_COUNT_REASONS, createScheduler, createLivePush, claudeProjectsDir };
