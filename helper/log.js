'use strict';
// The helper's log (architecture-v4, 3.10; PRD criterion 45; unit test U9).
// Plain lines made from a fixed list of codes and fields. A value that does not fit its field's shape is written as "?".
// So a note sentence, an address with its path or query, a pass, a key, a token or an environment value can never reach
// the file, whatever a caller passes in. At most 1 MB a day (then quiet until the next day) and at most 20 lines a minute of
// each kind a visitor can repeat (refusals, a full stream group, the launcher's browser note) or a fault could repeat (the live
// reader's counts, DD94). The helper never removes a log
// file. This module is one of the three that may write files (U6).
//
// The day's 1 MB counts what the FILE already holds for that day (DD80 (2); King phase 1 round 2, condition 8): the count used to start at
// 0 each time a log was made, and the server and the supervisor each make one, and every restart makes another, so a day could hold 1 MB
// for each start of each process. Now, at a log's first line and at the first line of a new day (by the lines' own UTC time), the log
// reads the END of its own file once (at most 1 MB and one line), counts the bytes written that day by either process or by an earlier
// start, and goes on from there. A missing file counts 0; a file it cannot read counts from 0 and never stops the helper. That read is
// the only one this module makes, it opens only the log's own file, and only to read (U6).
const nodeFs = require('node:fs');
const path = require('node:path');

/** The only fields a line may carry, each with the shape its value must have. */
const FIELDS = Object.freeze({
  kind: /^(page|hq|brain|placeholder|automations|control|other)$/, // the kind of address, never the address
  id: /^[a-z][a-z0-9-]{0,30}$/, // a section id
  reason: /^[a-z0-9][a-z0-9-]{0,39}$/, // a reason code
  exit: /^\d{1,3}$/,
  count: /^\d{1,6}$/,
  port: /^\d{1,5}$/,
  pid: /^\d{1,10}$/,
  code: /^[A-Z][A-Z0-9_]{0,29}$/, // an error code such as EADDRINUSE
  version: /^v?\d+\.\d+\.\d+$/,
});

/** The only codes a line may carry. */
const CODES = Object.freeze(new Set([
  'start', 'stop', 'listening', 'sections', 'refused', 'crash', 'restart', 'config-file', 'config-entry', 'folder-missing',
  'live-error', 'on-top-failed', 'listen-error', 'log-capped', 'secret-made', 'secret-bad', 'status-error', 'stream-limit', 'request-error',
  'browser-fallback', // the launcher found no Chrome and opened the link in the default browser (Leon, 6 November 2026)
  'notes-error', // the notes watcher of one brain could not watch or look (the brain's id and an error code only; phase 2)
  'frozen', // the supervisor ended a server that stopped saying `alive` (no field; DD59, DD83 (2)); a `restart` follows, and no `crash` line
  'gave-up', // the supervisor gave up after 6 crashes in 5 minutes: one line, with the `count` it counted, before it ends (DD85 (7))
  'live-count', // one of the HQ live reader's four counts went up (hq/push.js): a `reason` code and the new total as `count` only (DD94)
  // The Automations panel's five lines (design-automations-panel.md 6.7, task C7a), each written only when a state changes. Codes and
  // numbers only: no workflow or job name, address, workflow id or key ever reaches a field.
  'auto-check', // a source's state changed: the source `id`, a `reason` code (net.js's, or `too-many` when the sub-row guard bit, DD141), a `count`
  'auto-tasks', // the Windows jobs' state changed: a `reason` code (tasks.js's READ_REASONS: timeout, bad-answer, unreadable) and a `count`
  'auto-config', // automations.json is broken or old: a `reason` code of config.js's REASONS only
  'auto-tree', // the triggerCount cross-check disagrees with the node rule (DD130): the source `id` and the mismatch `count`
  'auto-budget', // an ngrok budget is reached, or the counts file could not be read or written (DD146): the source `id` (none for the
  //               file), a `reason` of budget.js's NOTICES (paused, stopped, count-file-unreadable, count-file-unwritable) and the
  //               month's `count` (none for the file)
]));

// Lines that a visitor can make by asking over and over are limited to 20 a minute each: refusals, a full stream group (QA M7),
// and the launcher's browser note. So is the live reader's count line (DD94): a fault that wrote one on every snapshot could
// otherwise fill the day's 1 MB. And so are the five automations lines (6.7: they share the log's limit of 20 lines a minute).
const RATE_LIMITED = Object.freeze(new Set([
  'refused', 'stream-limit', 'browser-fallback', 'live-count', 'auto-check', 'auto-tasks', 'auto-config', 'auto-tree', 'auto-budget',
]));

const LEVELS = new Set(['info', 'warn', 'error']);
const MAX_BYTES_PER_DAY = 1024 * 1024;
const MAX_REFUSALS_PER_MINUTE = 20;
/** More than the longest line the log writes (a time, a level, a code and a few short fields): the room for "one line" when the end of the file is read. */
const MAX_LINE_BYTES = 1024;

/**
 * Builds one line, or null when the code or level is not allowed. Pure. A field given as null or undefined is left out, as if not
 * given (design 6.7: `auto-budget`'s file notices carry no source id and no count), so it never reads "id=null".
 */
function formatLine(time, level, code, fields) {
  if (!LEVELS.has(level) || !CODES.has(code)) return null;
  const parts = [new Date(time).toISOString(), level, code];
  for (const name of Object.keys(FIELDS)) {
    if (!fields || !(name in fields) || fields[name] === null || fields[name] === undefined) continue;
    const raw = String(fields[name]);
    parts.push(`${name}=${FIELDS[name].test(raw) ? raw : '?'}`);
  }
  return parts.join(' ');
}

/**
 * The bytes the log file already holds for one UTC day `day` (like "2026-11-08"), counted from the lines' own dates, by reading only the END of
 * the file: at most the day's limit and one line (DD80 (2)). The lines of a day are together at the end, so counting goes back from the last
 * line and stops at the first line of an earlier day. A missing file counts 0, and so does a file that cannot be read: this never throws.
 * `fs` is for tests.
 */
function dayBytes(file, day, fs = nodeFs) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, MAX_BYTES_PER_DAY + MAX_LINE_BYTES);
    if (length <= 0) return 0;
    const buffer = Buffer.alloc(length);
    let got = 0;
    while (got < length) {
      const n = fs.readSync(fd, buffer, got, length - got, size - length + got);
      if (n <= 0) break;
      got += n;
    }
    const lines = buffer.toString('latin1', 0, got).split('\n');
    if (lines[lines.length - 1] === '') lines.pop(); // the text ended with a line end
    let total = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (i === 0 && size > length) break; // the first piece of a window that starts inside the file may be the end of a longer line
      if (!lines[i].startsWith(day)) break; // an earlier day (or something that is no line of ours): the lines before it are older
      total += lines[i].length + 1;
    }
    return total;
  } catch {
    return 0;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* nothing to do */ } }
  }
}

/**
 * Makes a log. `file` is the full path of helper.log. `now` gives the time in ms (a fake clock in tests). `dev` also prints
 * each line. `fs` is for tests. Writing never throws: a log that cannot be written must not stop the helper.
 */
function createLog({ file, dev = false, now = Date.now, fs = nodeFs } = {}) {
  let day = '';
  let bytes = 0;
  let capped = false;
  const perMinute = new Map(); // code -> { minute, count }: each rate-limited code has its own count
  let madeDir = false;

  function write(level, code, fields) {
    const t = now();
    const line = formatLine(t, level, code, fields);
    if (!line) return false;
    const today = new Date(t).toISOString().slice(0, 10);
    // At the first line, and at the first line of a new day: the day's count starts from what the file already holds (DD80 (2))
    if (today !== day) { day = today; bytes = dayBytes(file, today, fs); capped = false; }
    if (RATE_LIMITED.has(code)) {
      const m = Math.floor(t / 60000);
      let r = perMinute.get(code);
      if (!r || r.minute !== m) { r = { minute: m, count: 0 }; perMinute.set(code, r); }
      if (++r.count > MAX_REFUSALS_PER_MINUTE) return false;
    }
    if (capped) return false;
    const out = line + '\n';
    if (bytes + out.length > MAX_BYTES_PER_DAY) {
      capped = true;
      emit(formatLine(t, 'warn', 'log-capped', {}) + '\n');
      return false;
    }
    bytes += out.length;
    emit(out);
    if (dev) console.log(line);
    return true;
  }

  function emit(text) {
    try {
      if (!madeDir) { fs.mkdirSync(path.dirname(file), { recursive: true }); madeDir = true; }
      fs.appendFileSync(file, text);
    } catch { /* a log that cannot be written never stops the helper */ }
  }

  return { write };
}

module.exports = { createLog, formatLine, dayBytes, FIELDS, CODES, RATE_LIMITED, MAX_BYTES_PER_DAY, MAX_REFUSALS_PER_MINUTE, MAX_LINE_BYTES };
