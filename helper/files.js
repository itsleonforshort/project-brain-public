'use strict';
// Reads and serves one file, read only (architecture-v4, 3.8; DD80). The file is opened to read only, the OPEN file is looked at, at most 64 MB
// and one byte are read, and the file is closed again in every case, so nothing here keeps a file open between requests. A read can still
// block a rename over that file for the moment it lasts: Windows refuses a rename over a file that any program has open, even briefly (DD63;
// probe P21 measured it for the notes copy). Nothing is kept in memory between requests, and every answer says no-store.
//
// This module is one of the three that may open a file (U6), and only to read.
const fs = require('node:fs');
const { MAX_FILE_BYTES } = require('./paths');

const CHUNK_BYTES = 1024 * 1024; // what is asked for at a time once the first read is done

/** An error with a plain code, for the callers that tell a refused file from a missing one. */
const refusal = (code) => Object.assign(new Error(code === 'TOOBIG' ? 'the file is bigger than the limit' : 'not a plain file'), { code });

/**
 * Reads one file whole, at most `limit` bytes (64 MB), checking the OPEN file and not a look made earlier (DD80 (1); Tester phase 2, F2):
 * the file is opened to read only, the open file is looked at (a plain file, at most `limit`), at most `limit` + 1 bytes are read (one more
 * than allowed proves that it grew after the look), the file is refused if more came, and it is closed in every case. Gives the bytes.
 * Throws an error with the code TOOBIG (too big when looked at, or more than the limit came), NOTAFILE (a folder, a device), or the disk's own
 * code (ENOENT, EPERM ...). `open` is for tests: a stand-in for fs.promises.open.
 *
 * A measured cost (8 November 2026; for the Designer): fs.promises.readFile is ONE native job, so a file it reads is open for a few
 * microseconds; this function is four (open, fstat, read, close), with the event loop between them, so the file is open longer. At a normal
 * pace that changes nothing (probe P21: 0 of 37 builds failed, as before). Under P21's artificial load (one reader asking about 1,400 times a
 * second while 40 builds run back to back) 15 to 27 of 40 renames failed (EPERM, nothing damaged) where 1 to 4 did with readFile. Plain fs
 * calls on a bare file number instead of a FileHandle made no difference. The only way to keep the old moment is one native job (a worker
 * thread), which DD80 does not ask for.
 */
async function readCapped(file, { limit = MAX_FILE_BYTES, open = fs.promises.open } = {}) {
  let handle;
  try {
    handle = await open(file, 'r');
    const st = await handle.stat();
    if (!st.isFile()) throw refusal('NOTAFILE');
    if (st.size > limit) throw refusal('TOOBIG'); // the open file says so: nothing is read
    const chunks = [];
    let total = 0;
    let ask = Math.max(st.size + 1, 4096); // the size the open file gave and one byte more, to see whether it grew
    for (;;) {
      const size = Math.min(ask, limit + 1 - total); // never more than one byte past the limit
      const chunk = Buffer.allocUnsafe(size);
      const { bytesRead } = await handle.read(chunk, 0, size, null);
      if (bytesRead === 0) break;
      chunks.push(bytesRead === size ? chunk : chunk.subarray(0, bytesRead));
      total += bytesRead;
      if (total > limit) throw refusal('TOOBIG'); // more came than is allowed
      // A read that came back short, after the size the open file gave, is the end of the file: there is no second read just to see that. The
      // file stays open only for the moment of its read (DD63): a rename over it fails while it is open, so every call counts.
      if (bytesRead < size && total >= st.size) break;
      ask = CHUNK_BYTES;
    }
    return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
  } finally {
    if (handle) { try { await handle.close(); } catch { /* the file is read or refused already; a failed close changes neither */ } }
  }
}

/**
 * Answers a request with a file. `headers` come from headers.js. A HEAD request gets the headers only.
 * Returns true if the file was sent, false if it could not be read (the caller then answers with an empty 404): a file that is missing, not a
 * plain file, or bigger than the limit when it was opened or while it was read. `read` is for tests: a stand-in for readCapped.
 */
async function serveFile({ req, res, file, headers, read = readCapped }) {
  let body;
  try {
    body = await read(file);
  } catch {
    return false;
  }
  res.writeHead(200, { ...headers, 'content-length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}

/** An answer with a small text or JSON body. */
function sendText(req, res, status, headers, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, { ...headers, 'content-length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}

/** An empty answer (every refusal that is not a page load). */
function sendEmpty(res, status, headers, close = false) {
  const h = { ...headers, 'content-length': 0 };
  if (close) h.connection = 'close';
  res.writeHead(status, h);
  res.end();
}

module.exports = { CHUNK_BYTES, readCapped, serveFile, sendText, sendEmpty };
