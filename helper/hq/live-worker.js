'use strict';
// The HQ's live reader in its own worker thread (DD84; architecture-v4, 3.6; unit test U6). `live.js` (the old office's reader, changed only as
// DD94 says) reads Claude Code's session files with synchronous calls, and its first read after a server starts takes in the whole day. Here it
// runs on this thread, so the server's main thread keeps answering and keeps sending `alive` and `beat` (DD59) however long the read takes.
//
// The whole script. On { type: 'snapshot', n } it makes its one LiveReader if it has none, takes a snapshot, and posts
// { type: 'snapshot', n, snap }, or { type: 'error', n, code } with a plain error code (never a message or a path). Any other message is
// ignored. It makes no file call of its own (live.js reads), sets no timer, reads no environment variable and prints nothing (U6).
const { parentPort } = require('node:worker_threads');
const { LiveReader } = require('./live.js');

/** A plain error code such as ENOENT, or ERR: never a message, which could hold a path. */
const plainCode = (err) => (err && typeof err.code === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(err.code) ? err.code : 'ERR');

let reader = null;

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object' || msg.type !== 'snapshot' || !Number.isInteger(msg.n)) return;
  let answer;
  try {
    if (!reader) reader = new LiveReader();
    answer = { type: 'snapshot', n: msg.n, snap: reader.snapshot() };
  } catch (err) {
    answer = { type: 'error', n: msg.n, code: plainCode(err) };
  }
  try {
    parentPort.postMessage(answer);
  } catch (err) {
    parentPort.postMessage({ type: 'error', n: msg.n, code: plainCode(err) }); // a snapshot that could not be sent across
  }
});
