'use strict';
// The HQ's live reader, on the main thread's side (DD84; QA phase 4, S1; architecture-v4, 3.6; unit test U35).
//
// `live.js` reads Claude Code's session files with synchronous calls, and its first read after a server starts takes in every session file of
// the day and every agent file of those sessions, from the first byte. On a heavy day that is longer than the freeze rule allows the main
// thread to be silent (DD59, DD83 (2)): the server would be ended in the middle of the read, again and again. So the reader lives in ONE worker
// thread inside the server process (`live-worker.js`, which loads `live.js`, changed only as DD94 says), and this module asks it for snapshots:
//
//   - no worker until the first snapshot; then one, made with the fixed script `live-worker.js` beside this file, a 512 MB memory limit, no
//     eval, and Node's default environment (a copy of the server's, so `os.homedir()` answers as in the server); `unref`'d, so it never keeps
//     the helper alive;
//   - one request at a time: a second call while one is out gives the same promise; each answer is matched by its number, and a stray or late
//     answer is ignored; an answer of the kind "error" rejects with its plain code;
//   - a request still out after 120 seconds writes one `live-error` line `SLOW` and is left to finish (nothing is ended);
//   - a worker that ends by itself (its `error` event, which also covers running out of memory, or an `exit` with no stop()) writes one
//     `live-error` line with its code; the request out is rejected with `WAITING`, and no worker is made for 60 seconds (until then a snapshot
//     is refused at once with `WAITING`); after that, the next snapshot makes a fresh worker (a fresh full read);
//   - a worker that cannot be made (Node throws at once, for example ERR_WORKER_INIT_FAILED) is treated the same way: one line with its code,
//     the snapshot is refused with `WAITING`, and no new try for 60 seconds (QA phase 4, M9);
//   - stop() ends the worker without waiting, rejects what is out with `STOPPED`, clears its timer, and writes no line.
// The answers carry only the snapshot or a plain code, never a message or a path. Only this module makes a worker (U6).
const path = require('node:path');
const workerThreads = require('node:worker_threads');

const SCRIPT = path.join(__dirname, 'live-worker.js');
const MAX_OLD_GENERATION_MB = 512;
const SLOW_MS = 120000;
const WAIT_AFTER_END_MS = 60000;

/** A plain error code such as ERR_WORKER_OUT_OF_MEMORY, or ERR. */
const plainCode = (code) => (typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(code) ? code : 'ERR');
/** An error that carries only a plain code. */
const codeError = (code) => Object.assign(new Error(`the live reader: ${code}`), { code });

/**
 * The live reader for createLivePush (push.js): { snapshot(), stop() }. `log` is the helper's log. `Worker`, `script`, `now`, `setTimer` and
 * `clearTimer` are for tests (a made-up worker and clock: no unit test starts the real worker, DD75); the real Worker class is looked up when a
 * worker is made.
 */
function createThreadReader({ log, Worker: WorkerHook = null, script = SCRIPT, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let worker = null;
  let nextN = 0;
  let pending = null; // the request out: { n, promise, resolve, reject, slowTimer }
  let waitUntil = 0; // after a worker ended by itself, or could not be made: no new worker before this time
  let stopped = false;

  /** Ends the request out (if any) with an answer, and clears its timer. */
  const settle = (fn) => {
    if (!pending) return;
    const p = pending;
    pending = null;
    if (p.slowTimer !== null) clearTimer(p.slowTimer);
    fn(p);
  };

  /** The reader cannot go on for now: one line with the code; what is out waits; no new worker for 60 seconds. */
  function giveUpForNow(code) {
    log.write('warn', 'live-error', { code: plainCode(code) });
    waitUntil = now() + WAIT_AFTER_END_MS;
    settle((p) => p.reject(codeError('WAITING')));
  }

  /** The worker ended by itself (an error, out of memory, an exit with no stop()). */
  function ended(w, code) {
    if (w !== worker || stopped) return; // an old worker, or one stop() ended
    worker = null;
    giveUpForNow(code);
  }

  function makeWorker() {
    // Looked up now, not when this module loaded, so a stand-in put on node:worker_threads is the one used: U31's child 1 and U35 rely on it
    // (QA phase 4, M8; a U6 pin keeps it so).
    const Worker = WorkerHook || workerThreads.Worker;
    const w = new Worker(script, { resourceLimits: { maxOldGenerationSizeMb: MAX_OLD_GENERATION_MB } });
    if (typeof w.unref === 'function') w.unref();
    w.on('message', (msg) => {
      if (w !== worker || !pending || !msg || typeof msg !== 'object' || msg.n !== pending.n) return; // a stray or late answer
      if (msg.type === 'snapshot') settle((p) => p.resolve(msg.snap));
      else if (msg.type === 'error') settle((p) => p.reject(codeError(plainCode(msg.code))));
    });
    w.on('error', (err) => ended(w, err && err.code));
    w.on('exit', () => ended(w, 'WORKER_EXIT'));
    return w;
  }

  return {
    /** A promise of the next snapshot. While one is out, the same promise. */
    snapshot() {
      if (stopped) return Promise.reject(codeError('STOPPED'));
      if (pending) return pending.promise;
      if (!worker) {
        if (now() < waitUntil) return Promise.reject(codeError('WAITING'));
        try {
          worker = makeWorker();
        } catch (err) {
          // The worker could not be made: Node's Worker starts the thread itself and throws at once (ERR_WORKER_INIT_FAILED) when Windows
          // cannot make it, for example when the PC is short of memory. As for a worker that ended by itself: one line, the 60-second wait,
          // and WAITING, so a 2-second tick cannot write a line every 2 seconds (QA phase 4, M9).
          worker = null;
          giveUpForNow(err && err.code);
          return Promise.reject(codeError('WAITING'));
        }
      }
      const n = ++nextN;
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      const request = { n, promise, resolve, reject, slowTimer: null };
      request.slowTimer = setTimer(() => {
        request.slowTimer = null;
        if (pending === request) log.write('warn', 'live-error', { code: 'SLOW' }); // and it is left to finish
      }, SLOW_MS);
      if (request.slowTimer && typeof request.slowTimer.unref === 'function') request.slowTimer.unref();
      pending = request;
      worker.postMessage({ type: 'snapshot', n });
      return promise;
    },
    /** Ends the worker without waiting; what is out is rejected with STOPPED. No line. */
    stop() {
      stopped = true;
      settle((p) => p.reject(codeError('STOPPED')));
      if (worker) {
        const w = worker;
        worker = null;
        try {
          const ending = w.terminate(); // a promise in Node; nothing waits for it
          if (ending && typeof ending.catch === 'function') ending.catch(() => {});
        } catch { /* it has already gone */ }
      }
    },
  };
}

module.exports = { SCRIPT, MAX_OLD_GENERATION_MB, SLOW_MS, WAIT_AFTER_END_MS, createThreadReader };
