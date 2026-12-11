'use strict';
// The supervisor (architecture-v4, 3.1 and 8.3; unit test U22). A program that has crashed cannot start itself again, so a
// tiny second program starts server.js, starts it again after a crash, and writes run\status.json. No window, no console.
//
//   node helper/supervisor.js [the same flags as server.js]
//
//   How server.js ended          What the supervisor does
//   exit 0 (asked to stop, or     ends quietly; status "stopped"
//     another copy already runs)
//   exit 2 (a refused start)      ends with exit 2 and writes nothing (no status, no log line); the same start is refused again, so
//                                 there is no retry (DD75). The supervisor makes the same check itself before it starts the server.
//   exit 3 (port busy)            writes status "port-busy" and ends; retrying cannot help, the launcher explains it
//   exit 4 (port reserved)        writes status "port-reserved" and ends
//   anything else (a crash)       starts it again after 1, 2, 4, 8, 16, then 30 seconds; after 6 crashes in 5 minutes it
//                                 stops trying, writes one `gave-up` log line with the count (DD85 (7)) and status "gave-up"
//   a frozen server (it stopped   ends it once, through the child handle it got when it started it (DD59, DD83 (2); see createFollower),
//     saying `alive`)             and, when that server's exit comes, goes on as after a crash, with a `frozen` line and no `crash` line
// The desktop icon tries again whenever Leon uses it (a fresh start, a fresh count).
const childProcess = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const runfiles = require('./runfiles');
const secret = require('./secret');
const { createLog } = require('./log');
const { parseArgs, EXIT, startRefusal } = require('./server');

const WAITS_MS = Object.freeze([1000, 2000, 4000, 8000, 16000, 30000]);
const WINDOW_MS = 5 * 60 * 1000;
const MAX_CRASHES = 6;
const TICK_MS = 5000; // the supervisor counts in ticks this long, per server (DD59, DD83 (2))
const FROZEN_TICKS = 6; // this many ticks in a row with no `alive` from a server: it is frozen. The server tells `alive` every 5 seconds.

/**
 * Is this message from the server the word "I am listening"? (QA S5.) The supervisor writes the status "running" only on this
 * word, from the very server it started (its pid), never after a fixed wait: a copy that ends at once because another copy owns
 * the port never says it, so it can never write "running" and then "stopped" over the status of the copy that really runs.
 */
function isListeningMessage(msg, serverPid) {
  return !!msg && typeof msg === 'object' && msg.type === 'listening' && Number.isInteger(serverPid) && msg.pid === serverPid;
}

/**
 * Is this message from the server the word "I am alive"? (DD59, DD83 (2).) Only `{ type: 'alive', pid }` with the pid of the very server
 * the supervisor started starts its count again: the same check as the "listening" word, so a message with another pid, with no pid, or of
 * any other kind does not.
 */
function isAliveMessage(msg, serverPid) {
  return !!msg && typeof msg === 'object' && msg.type === 'alive' && Number.isInteger(serverPid) && msg.pid === serverPid;
}

/**
 * The restart rules, pure (no clock, no process). `crashTimes` are the times (ms) of earlier crashes.
 * Returns { action: 'end' | 'refused' | 'restart' | 'give-up', state, waitMs?, crashTimes }. 'refused' (exit 2) is final like exits 3
 * and 4, and has no state: nothing is written for it (DD75).
 */
function nextAction({ exitCode, crashTimes = [], now }) {
  if (exitCode === EXIT.OK) return { action: 'end', state: 'stopped', crashTimes };
  if (exitCode === EXIT.REFUSED) return { action: 'refused', state: null, crashTimes };
  if (exitCode === EXIT.PORT_BUSY) return { action: 'end', state: 'port-busy', crashTimes };
  if (exitCode === EXIT.PORT_RESERVED) return { action: 'end', state: 'port-reserved', crashTimes };
  const recent = crashTimes.filter((t) => now - t < WINDOW_MS).concat(now);
  if (recent.length >= MAX_CRASHES) return { action: 'give-up', state: 'gave-up', crashTimes: recent };
  return { action: 'restart', state: 'running', waitMs: WAITS_MS[Math.min(recent.length - 1, WAITS_MS.length - 1)], crashTimes: recent };
}

/**
 * After the server ended with exit 0, is it right to write "stopped"? Not when exit 0 meant "another copy of the helper already
 * runs": then that copy's status must stand. `current` is run\status.json as it is now; `ownChildPid` is the server this
 * supervisor started; `isAlive(pid)` says whether a process still runs.
 */
function mayWriteStopped(current, ownChildPid, isAlive) {
  if (!current || current.state !== 'running') return true;
  if (current.pid === ownChildPid) return true; // our own server: it was a real stop
  return !isAlive(current.pid); // another copy's status: only replace it if that copy is gone
}

const processIsAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (err) { return !!err && err.code === 'EPERM'; } // signal 0 only asks; it never stops anything
};

/**
 * Follows the servers this supervisor starts, one after another: the part of the supervisor that needs no process, file or clock of its own,
 * so that U22 can drive it with a made-up child, clock and log. Everything it touches is given:
 *   spawnServer()        starts a server and gives its child handle (pid, kill(), and the events 'message', 'error' and 'exit')
 *   log                  { write(level, code, fields) }
 *   status(state, pid, restarts)   writes run\status.json
 *   finish(state, code)  ends the supervisor, with that status (or none) and that exit code
 *   refuse()             ends the supervisor with exit 2 and writes nothing
 *   timers, now, tickMs, maxTicks   the clocks, and the length and number of the ticks; for tests
 *
 * A frozen server (DD59, DD83 (2); architecture 8.3). A server whose main thread is stuck does not crash, so the exit rules never see it.
 * The server tells `alive` on the private line every 5 seconds. For EACH server it starts, the supervisor counts its own ticks (every
 * tickMs), from that server's "listening" word on: each tick adds 1, and only `{ type: 'alive', pid }` with that server's own pid sets the
 * count to 0. At the sixth tick with no `alive` the server is frozen: the supervisor writes `frozen` (no field), calls kill() ONCE on the
 * child handle it got when it started that server (never by name or by a number from a file, and never kill('SIGSTOP'): Windows has no such
 * signal), and counts no more for it. Ticks, not clock time, so a PC that wakes from sleep adds one tick at most: a timer that was held fires
 * once, late. kill() on Windows is TerminateProcess and finishes LATER, so the next server is started only from that server's `exit` (after the
 * usual wait), never from the kill() call: a new server that still found the port held would exit 3, which is never retried. A server marked
 * frozen gets no `crash` line (its `frozen` line is its record); its exit counts like a crash (code null, with a signal, is a crash), so the waits
 * are the same and a freeze counts towards the give-up rule. A server that ends by itself during the count is a plain crash.
 */
function createFollower({ spawnServer, log, status, finish, refuse, timers = { setInterval, clearInterval, setTimeout }, now = Date.now, tickMs = TICK_MS, maxTicks = FROZEN_TICKS }) {
  let crashTimes = [];
  let restarts = 0;
  let child = null;
  let ending = false;

  const done = (state, code) => { ending = true; finish(state, code); };

  function launch() {
    const started = spawnServer();
    child = started;
    // This server's own count, kept in this call so that nothing of it can reach the next server.
    let missed = 0; // ticks since the last `alive` (or since "listening")
    let ticker = null; // the tick timer: made at "listening", cleared at the freeze and at every exit
    let frozen = false; // this server was ended by the freeze rule
    const stopTicks = () => { if (ticker !== null) { timers.clearInterval(ticker); ticker = null; } };
    const tick = () => {
      if (ending || frozen) return;
      missed += 1;
      if (missed < maxTicks) return;
      frozen = true;
      stopTicks();
      log.write('error', 'frozen', {});
      try { started.kill(); } catch { /* it has already gone */ }
    };

    // "running" is written when this server says it is listening, and only then (QA S5): a copy that ends at once (the port is
    // taken by another copy of the helper, or by another program) never says it, so it cannot write over the status of the one
    // that really runs. The freeze count starts at the same word.
    started.on('message', (msg) => {
      if (ending) return;
      if (isListeningMessage(msg, started.pid)) {
        status('running', started.pid, restarts);
        if (ticker === null && !frozen) {
          missed = 0;
          ticker = timers.setInterval(tick, tickMs);
          if (ticker && ticker.unref) ticker.unref();
        }
      } else if (isAliveMessage(msg, started.pid)) {
        missed = 0;
      }
    });
    started.on('error', () => { log.write('error', 'crash', { code: 'SPAWN' }); });
    started.on('exit', (code) => {
      stopTicks();
      if (ending) return;
      const exitCode = code === null ? EXIT.CRASH : code;
      const next = nextAction({ exitCode, crashTimes, now: now() });
      crashTimes = next.crashTimes;
      // a refused start is refused again: no restart, no status, no crash line (DD75)
      if (next.action === 'refused') { ending = true; refuse(); return; }
      if (next.action === 'end') { done(next.state, next.state === 'stopped' ? 0 : exitCode); return; }
      if (!frozen) log.write('error', 'crash', { exit: exitCode }); // a frozen server has its `frozen` line already
      if (next.action === 'give-up') {
        // DD85 (7): one line, so the log alone says why the helper is down: after the last `crash` (or `frozen`) line, before it ends.
        // `count` is the crashes it counted in the 5 minutes (a freeze counts as one). No other end writes it.
        log.write('error', 'gave-up', { count: next.crashTimes.length });
        done('gave-up', EXIT.CRASH);
        return;
      }
      restarts++;
      log.write('warn', 'restart', { count: restarts });
      timers.setTimeout(launch, next.waitMs);
    });
  }

  return {
    launch,
    /** The supervisor itself is ending (SIGTERM, SIGINT): nothing is counted or started again, and its server is ended through its own handle. */
    stop() {
      ending = true;
      if (child) { try { child.kill(); } catch { /* gone */ } }
    },
    childPid: () => (child ? child.pid : undefined),
    restarts: () => restarts,
  };
}

function run(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (err) { console.error(err.message); process.exit(EXIT.REFUSED); }
  // The same check the server makes, with the same code, before this makes its log or starts the server (DD75): a refused start writes
  // nothing and is not started again. The real helper (no flag) is never refused.
  const refusal = startRefusal(opts);
  if (refusal) { console.error(refusal); process.exit(EXIT.REFUSED); }
  const dataDir = secret.dataDirFor(os.homedir());
  const log = createLog({ file: path.join(dataDir, 'logs', 'helper.log'), dev: opts.dev });
  const serverFile = path.join(__dirname, 'server.js');

  const status = (state, pid, restarts) => {
    try { runfiles.writeStatus(dataDir, { state, pid, since: new Date().toISOString(), restarts }); } catch { log.write('warn', 'status-error', {}); }
  };

  // an argument list, never a command string; windowsHide so no console shows. The fourth channel is a private line to the
  // server (IPC): the server says on it that it is listening, and then, every 5 seconds, that it is alive.
  const spawnServer = () => {
    const stdio = opts.dev ? ['inherit', 'inherit', 'inherit', 'ipc'] : ['ignore', 'ignore', 'ignore', 'ipc'];
    return childProcess.spawn(process.execPath, [serverFile, ...argv], { windowsHide: true, stdio });
  };

  let follower = null;
  function finish(state, code) {
    if (state !== 'stopped' || mayWriteStopped(runfiles.readStatus(dataDir), follower.childPid(), processIsAlive)) status(state, process.pid, follower.restarts());
    process.exit(code);
  }
  follower = createFollower({ spawnServer, log, status, finish, refuse: () => process.exit(EXIT.REFUSED) });

  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      follower.stop();
      finish('stopped', 0);
    });
  }
  follower.launch();
}

if (require.main === module) run(process.argv.slice(2));

module.exports = { WAITS_MS, WINDOW_MS, MAX_CRASHES, TICK_MS, FROZEN_TICKS, nextAction, mayWriteStopped, isListeningMessage, isAliveMessage, createFollower, run };
