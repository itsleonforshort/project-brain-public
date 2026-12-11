'use strict';
// The helper's small run files (architecture-v4, 3.10), all inside <home>\AppData\Local\ProjectBrain\run\:
//   status.json     { state, pid, since, restarts, node }, written by the supervisor
//   control-token   random, made fresh at each start and overwritten (never removed); the launcher's Stop reads it
//   on-top-test.json  only with --test: what On top would have done (nothing is done in a test)
// and one file in <home>\AppData\Local\ProjectBrain\ itself (design-automations-panel.md 6.1, DD124; task C5):
//   automations-requests.json   the month's request and byte counts of the ngrok sources: a month, source ids and whole numbers,
//                               and, only while the month's count is lost, the mark "lost": true at the end (DD153); nothing else
//                               (the text is checked here, at the write). Only helper/automations/budget.js writes it.
// This module is one of the three that may write files (U6). Nothing here holds the install secret.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const STATES = Object.freeze(['running', 'port-busy', 'port-reserved', 'gave-up', 'stopped']);

const runDir = (dataDir) => path.join(dataDir, 'run');

// Windows will not replace a file while another program has it open, even for a moment (the launcher reading the status, an
// editor, a test). A write must not be lost for that, so the replace is tried again a few times, 15 ms apart (found 6 November
// 2026: a reader polling every 2 ms made the supervisor's status write fail and the status stayed old).
const REPLACE_TRIES = 10;
const REPLACE_WAIT_MS = 15;
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** Waits a few milliseconds without leaving the call (these files are written at moments when nothing else is waiting on us). */
function pause(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* cannot wait here: the next try follows at once */ }
}

// The helper never deletes a file (architecture-v4, 3.8). So the temporary file has one fixed name per run file ("status.json.tmp"),
// never one per process: if the last resort below ever leaves it behind, the next write overwrites it (or renames it away), and
// there is at most one such small file per run file, never a growing pile (QA M2).
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(tmp, file); // a reader sees the old file or the new one, never half of one
      return;
    } catch (err) {
      if (!err || !BUSY_CODES.has(err.code)) throw err;
      if (attempt >= REPLACE_TRIES) {
        // last resort: write in place. A reader may see it half written (readers treat that as "unknown"), but the news is not
        // lost. The temporary file is left as it is; it is not deleted.
        fs.writeFileSync(file, text);
        return;
      }
      pause(REPLACE_WAIT_MS);
    }
  }
}

/** Writes run\status.json. `node` is the Node version (no secret). */
function writeStatus(dataDir, { state, pid, since, restarts = 0, node = process.version }) {
  if (!STATES.includes(state)) throw new Error('unknown status state');
  writeAtomic(path.join(runDir(dataDir), 'status.json'), JSON.stringify({ state, pid, since, restarts, node }) + '\n');
}

function readStatus(dataDir) {
  try { return JSON.parse(fs.readFileSync(path.join(runDir(dataDir), 'status.json'), 'utf8')); } catch { return null; }
}

/** Makes a fresh control token and overwrites run\control-token. Returns the token (kept in memory by the server). */
function writeControlToken(dataDir) {
  const token = crypto.randomBytes(32).toString('base64url');
  writeAtomic(path.join(runDir(dataDir), 'control-token'), token);
  return token;
}

/** Records what On top would have done (--test only). */
function writeOnTopRecord(dataDir, record) {
  writeAtomic(path.join(runDir(dataDir), 'on-top-test.json'), JSON.stringify(record) + '\n');
}

const REQUEST_COUNTS_NAME = 'automations-requests.json';
// One source's counts. The id is a source id of automations.json (config.js's ID_RE, written out here so the supervisor never loads the
// automations code); a count has at most 16 digits (a safe whole number).
const COUNT_ENTRY = '"[a-z][a-z0-9-]{0,30}":\\{"requests":\\d{1,16},"bytes":\\d{1,16}\\}';
/**
 * The only text the counts file may hold: { "month": "YYYY-MM", "sources": { "<id>": { "requests": n, "bytes": n }, ... } }, then, only
 * while the month's count is lost, the one ending ,"lost":true (DD153: the only other key, only last, only with the value true), and a
 * newline.
 */
const REQUEST_COUNTS_TEXT = new RegExp(`^\\{"month":"\\d{4}-(?:0[1-9]|1[0-2])","sources":\\{(?:${COUNT_ENTRY}(?:,${COUNT_ENTRY})*)?\\}(?:,"lost":true)?\\}\\n$`);

/** The counts file of a data folder (<home>\AppData\Local\ProjectBrain\automations-requests.json). */
const requestCountsFile = (dataDir) => path.join(dataDir, REQUEST_COUNTS_NAME);

/** Writes the counts file. Refuses (throws) any text but a month, source ids and whole numbers, so nothing else can reach it. */
function writeRequestCounts(dataDir, text) {
  if (typeof text !== 'string' || !REQUEST_COUNTS_TEXT.test(text)) throw new TypeError('the request counts hold only a month, source ids and numbers');
  writeAtomic(requestCountsFile(dataDir), text);
}

/**
 * The Windows stand-in runner's read count (server.js tasksStandin; test starts only, task C10c): written in the scratch data folder after
 * every read of tasks-standin.json, so a browser test can wait for exactly one Windows read. Only counts and a reason code pass.
 */
const TASKS_STANDIN_READS_NAME = 'tasks-standin-reads.json';
const TASKS_STANDIN_READS_TEXT = /^\{"reads":\d{1,9},"last":"(?:jobs|timeout|bad-answer|unreadable)","inARow":\d{1,9}\}\n$/;
function writeTasksStandinReads(dataDir, text) {
  if (typeof text !== 'string' || !TASKS_STANDIN_READS_TEXT.test(text)) throw new TypeError('the stand-in read count holds only counts and a reason code');
  writeAtomic(path.join(dataDir, TASKS_STANDIN_READS_NAME), text);
}

module.exports = {
  STATES, runDir, writeStatus, readStatus, writeControlToken, writeOnTopRecord, REQUEST_COUNTS_NAME, REQUEST_COUNTS_TEXT, requestCountsFile,
  writeRequestCounts, TASKS_STANDIN_READS_NAME, writeTasksStandinReads,
};
