'use strict';
// Event streams (Server-Sent Events; architecture-v4, 3.5, 3.6 and integrator-v3 change 4; unit test U12).
// One-way news from the helper to a page: plain HTTP, built into every browser, reconnects by itself.
//
// Framing: "event: name" then one "data:" line holding one JSON, then a blank line. The first line of a stream is
// "retry: 2000". A quiet stream is not mistaken for a dead one, and a frozen helper is not mistaken for a quiet one:
//   - the HQ's live stream gets a comment line every 15 seconds (HEARTBEAT_MS), as before;
//   - the page's stream gets a `beat` event every 5 seconds (BEAT_MS) INSTEAD of a comment line (DD59, DD83 (1)). A comment line never
//     reaches a script, so the page could not tell a quiet helper from a frozen one; a `beat` is an event it can hear. It is written
//     with a `data: {}` line on purpose: Chrome fires no event for a block that has no `data:` line.
// At most 4 streams per group (the fifth gets 429); a stream whose unsent data passes 1 MB is closed (a stuck page).

const RETRY_MS = 2000;
const HEARTBEAT_MS = 15000;
const BEAT_MS = 5000;
const MAX_STREAMS = 4;
const MAX_BUFFERED = 1024 * 1024;

/** One event as text. `data` is JSON-encoded, always on a single line. */
function formatEvent(event, data) {
  if (!/^[a-z][a-z-]{0,30}$/.test(event)) throw new Error('bad event name');
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

const formatComment = (text = 'ping') => `: ${String(text).replace(/[\r\n]/g, ' ')}\n\n`;
const formatRetry = (ms = RETRY_MS) => `retry: ${ms}\n\n`;

/**
 * A group of streams (for example "the HQ's live news" or "the page's events").
 *   open(res, headers)  starts a stream, or returns { ok: false, status: 429 } when the group is full
 *   send(event, data)   writes one event to every stream
 *   forEach(fn)         calls fn(stream) for every open stream (a stream has send(event, data), true if it was written)
 *   closeAll()          ends every stream
 *   size()              how many are open
 * `onEmpty` is called when the last stream closes; `onFirst` when the first opens. `timers` can be a fake clock in tests.
 * What keeps a quiet stream alive: by default a comment line every `heartbeatMs` (15 seconds). With `beatMs` (the page's group: BEAT_MS) a
 * `beat` event goes out every `beatMs` instead, and no comment line at all. One timer for the whole group, while a stream is open.
 */
function createStreamGroup({ max = MAX_STREAMS, heartbeatMs = HEARTBEAT_MS, beatMs = null, maxBuffered = MAX_BUFFERED, onFirst, onEmpty, timers = { setInterval, clearInterval } } = {}) {
  const streams = new Set();
  let ticker = null;
  const quietText = beatMs === null ? formatComment() : formatEvent('beat', {}); // exactly: event: beat, data: {}, a blank line
  const quietEveryMs = beatMs === null ? heartbeatMs : beatMs;

  function drop(stream) {
    if (!streams.delete(stream)) return;
    if (streams.size === 0) {
      if (ticker) { timers.clearInterval(ticker); ticker = null; }
      if (onEmpty) onEmpty();
    }
  }

  function write(stream, text) {
    const { res } = stream;
    if (res.destroyed || res.writableEnded) { drop(stream); return false; }
    try {
      res.write(text);
    } catch { res.destroy(); drop(stream); return false; }
    if (res.writableLength > maxBuffered) { res.destroy(); drop(stream); return false; } // a stuck page
    return true;
  }

  return {
    size: () => streams.size,
    open(res, headers, firstEvents = []) {
      if (streams.size >= max) return { ok: false, status: 429 };
      res.writeHead(200, headers);
      res.flushHeaders();
      const stream = { res, send: (event, data) => write(stream, formatEvent(event, data)) };
      streams.add(stream);
      res.on('close', () => drop(stream));
      if (res.socket) res.socket.setNoDelay(true);
      write(stream, formatRetry());
      for (const [event, data] of firstEvents) stream.send(event, data);
      if (streams.size === 1) {
        if (onFirst) onFirst();
        ticker = timers.setInterval(() => { for (const s of [...streams]) write(s, quietText); }, quietEveryMs);
        if (ticker && ticker.unref) ticker.unref();
      }
      return { ok: true, stream };
    },
    send(event, data) {
      const text = formatEvent(event, data);
      for (const s of [...streams]) write(s, text);
    },
    /** Calls fn(stream) for every open stream (on a copy of the list, so a stream may close while it runs). A stream is { res, send }. */
    forEach(fn) {
      for (const s of [...streams]) fn(s);
    },
    closeAll() {
      for (const s of [...streams]) { try { s.res.end(); } catch { /* already gone */ } drop(s); }
    },
  };
}

module.exports = { RETRY_MS, HEARTBEAT_MS, BEAT_MS, MAX_STREAMS, MAX_BUFFERED, formatEvent, formatComment, formatRetry, createStreamGroup };
