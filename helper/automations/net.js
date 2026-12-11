'use strict';
// The ONLY code in Project Brain that connects out (CLAUDE.md rule 2; PRD D34; design-automations-panel.md version 3.1, sections 5, 6.2,
// 6.3 and 6.6; DD100, DD122, DD123, DD128, DD134; unit test U40). It runs in the automations reader's worker thread (task C7) and in
// Claude's tool tools/automations-report.js, nowhere else (U6).
//
// It sends one kind of request: a GET to the n8n address of one source listed in automations.json (the checked list config.js made), to
// a path and query on the allow-list below, with these headers and no others:
//   X-N8N-API-KEY                   the source's own key, by the source's own keyName (keys.js); a key never goes to another host
//   Accept                          application/json
//   User-Agent                      ProjectBrain (no name, no email)
//   ngrok-skip-browser-warning: 1   only when source.ngrok is true (DD123, DD134). Only the config check sets that field: from the host
//                                   name in a real start, from ngrokStandinPorts in a test start. This module never looks at a host name
//                                   to decide it, so the real rule and the test path are the same line of code.
// Node adds Host and Connection: close. agent: false, so every request has its own connection and nothing is kept (no cookie either).
//
// Transport: node:https in a real start, with TLS checking never turned off (no TLS option is passed at all). A test start talks only to
// stand-in n8n servers at http://127.0.0.1:<port>, never port 47800, the only addresses config.js allows there, through node:http
// (design 6.6, A02 and A10). testStart alone picks the one, and every source's address is checked against it again here.
//
// The allow-list (a call off it throws a TypeError with a fixed text, before anything is counted or sent):
//   /api/v1/workflows        limit, cursor, excludePinnedData (required, true), includeParentFolder (true)
//   /api/v1/executions       limit, cursor, includeData (required, false), status (error or crashed), startedAfter, workflowId
//   /api/v1/workflows/<id>   excludePinnedData (required, true); only with toolSingleWorkflow, which only Claude's tool sets (U6)
//
// Answers become codes (6.2: errors cross as codes only, never as an Error object or a text):
//   200 with a JSON object                        { ok: true, body, bytes, attempts }
//   3xx                                           redirect (never followed)
//   400                                           unsupported (n8n refused a value; an option it does not know is ignored with 200, T3)
//   401, 403                                      key-refused
//   404 with an ngrok-error-code header           unreachable, with offline: true (ngrok's "endpoint is offline", amber at once in the
//                                                 reader, section 5; the header's value is never kept)
//   429                                           rate-limited, with retryAfterSec from Retry-After (60 when missing; 1 to 900)
//   5xx                                           unreachable
//   any other answer (other 404s too)             bad-answer
//   not JSON (an HTML page), JSON that cannot be read or is not an object, over 16 MB   bad-answer
//   no whole answer within 15 s (total, not only idle)                                   timeout
//   no connection, a TLS failure, a drop (after the one retry, or once the answer began)  unreachable
//   no usable key for the source                  key-missing (nothing is sent)
//   the budget says stop                          paused (nothing is sent)
// A failure is { ok: false, code, attempts }, plus retryAfterSec for rate-limited and offline: true for ngrok's offline answer.
//
// Retry: one immediate retry when the connection drops before an answer starts (ECONNRESET, which is also "socket hang up", and EPIPE).
// Nothing else is retried, and never twice.
//
// Counting (budget.js, task C5, plugs in as `budget`): before every send, retries included, `budget.allow(source, { background })` is
// asked; anything but true refuses with paused and nothing is sent. Then `budget.countRequest(source)` counts the send, and after the
// attempt `budget.countBytes(source, bytes)` counts the answer's body bytes that were read.
const http = require('node:http');
const https = require('node:https');
const { DEFAULT_PORT } = require('../hosts');
const { revealKey, keyUsable } = require('./keys.js');

/** The total time one request may take, from the send to the last byte of the answer (design section 5). */
const TOTAL_TIMEOUT_MS = 15000;
/** The most an answer may hold (DD128). */
const MAX_ANSWER_BYTES = 16 * 1024 * 1024;
const RETRY_AFTER_DEFAULT_SEC = 60;
const RETRY_AFTER_MAX_SEC = 900;
const USER_AGENT = 'ProjectBrain';
const DROP_CODES = Object.freeze(['ECONNRESET', 'EPIPE']);
const CODES = Object.freeze(['unreachable', 'timeout', 'key-missing', 'key-refused', 'rate-limited', 'redirect', 'bad-answer', 'unsupported', 'paused']);

const LIST_PATH = '/api/v1/workflows';
const RUNS_PATH = '/api/v1/executions';
const ONE_PATH_RE = /^\/api\/v1\/workflows\/([A-Za-z0-9]{1,64})$/;
const WORKFLOW_ID_RE = /^[A-Za-z0-9]{1,64}$/;
const CURSOR_RE = /^[A-Za-z0-9+/=_-]{1,4096}$/;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Each query key's rule: the text to send, or null when the value is not allowed. */
const VALUES = Object.freeze({
  limit: (v) => (Number.isInteger(v) && v >= 1 && v <= 250 ? String(v) : null),
  cursor: (v) => (typeof v === 'string' && CURSOR_RE.test(v) ? v : null),
  excludePinnedData: (v) => (v === true ? 'true' : null),
  includeParentFolder: (v) => (v === true ? 'true' : null),
  includeData: (v) => (v === false ? 'false' : null),
  status: (v) => (v === 'error' || v === 'crashed' ? v : null),
  startedAfter: (v) => (typeof v === 'string' && ISO_UTC_RE.test(v) && !Number.isNaN(Date.parse(v)) ? v : null),
  workflowId: (v) => (typeof v === 'string' && WORKFLOW_ID_RE.test(v) ? v : null),
});
/** Per path: the query keys allowed, in the order they are sent, and the ones that must be there. */
const ALLOWED = Object.freeze({
  list: { keys: ['limit', 'cursor', 'excludePinnedData', 'includeParentFolder'], required: ['excludePinnedData'] },
  runs: { keys: ['limit', 'cursor', 'includeData', 'status', 'startedAfter', 'workflowId'], required: ['includeData'] },
  one: { keys: ['excludePinnedData'], required: ['excludePinnedData'] },
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const DECODER = new TextDecoder('utf-8', { fatal: true });
const fail = (code, attempts, extra) => Object.freeze({ ok: false, code, attempts, ...extra });

/** The path and query to send, or a TypeError (fixed text) when the call is off the allow-list. */
function buildTarget(pathname, query, toolSingleWorkflow) {
  let kind = null;
  if (pathname === LIST_PATH) kind = 'list';
  else if (pathname === RUNS_PATH) kind = 'runs';
  else if (typeof pathname === 'string' && ONE_PATH_RE.test(pathname) && toolSingleWorkflow === true) kind = 'one';
  if (kind === null) throw new TypeError('net: the path is not on the allow-list');
  if (!isObject(query)) throw new TypeError('net: the query must be a plain object');
  const rule = ALLOWED[kind];
  for (const k of Object.keys(query)) if (!rule.keys.includes(k)) throw new TypeError('net: a query key is not on the allow-list');
  for (const k of rule.required) if (!Object.hasOwn(query, k)) throw new TypeError('net: a required query key is missing');
  const params = new URLSearchParams();
  for (const k of rule.keys) {
    if (!Object.hasOwn(query, k)) continue;
    const text = VALUES[k](query[k]);
    if (text === null) throw new TypeError('net: a query value is not allowed');
    params.append(k, text);
  }
  const q = params.toString();
  return q ? `${pathname}?${q}` : pathname;
}

/** A source as config.js checked it, for this kind of start: a real one only at https://<name>:443, a test one only at 127.0.0.1. */
function sourceFits(s, testStart) {
  if (!isObject(s) || typeof s.id !== 'string' || s.id === '' || typeof s.keyName !== 'string' || typeof s.ngrok !== 'boolean'
    || typeof s.url !== 'string' || typeof s.hostname !== 'string' || !Number.isInteger(s.port)) return false;
  if (testStart) return s.hostname === '127.0.0.1' && s.port >= 1 && s.port <= 65535 && s.port !== DEFAULT_PORT && s.url === `http://127.0.0.1:${s.port}`;
  const labels = s.hostname.split('.');
  return s.port === 443 && s.url === `https://${s.hostname}` && labels.length >= 2 && labels.every((l) => DNS_LABEL_RE.test(l))
    && /[a-z]/.test(labels[labels.length - 1]) && !s.hostname.endsWith('.localhost');
}

/** Retry-After in seconds: a number of seconds or an HTTP date; 60 when missing or unreadable; kept between 1 and 900. */
function retryAfterSec(value) {
  let sec = NaN;
  if (typeof value === 'string' && /^\s*\d{1,9}\s*$/.test(value)) sec = Number(value);
  else if (typeof value === 'string' && value.trim() !== '') sec = Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (!Number.isFinite(sec)) return RETRY_AFTER_DEFAULT_SEC;
  return Math.min(RETRY_AFTER_MAX_SEC, Math.max(1, sec));
}

/** The code for any answer but a 200, or null for a 200. */
function statusCode(status, headers) {
  if (status === 200) return null;
  if (status >= 300 && status < 400) return { code: 'redirect' };
  if (status === 400) return { code: 'unsupported' };
  if (status === 401 || status === 403) return { code: 'key-refused' };
  if (status === 404) return headers['ngrok-error-code'] !== undefined ? { code: 'unreachable', offline: true } : { code: 'bad-answer' };
  if (status === 429) return { code: 'rate-limited', retryAfterSec: retryAfterSec(headers['retry-after']) };
  if (status >= 500 && status < 600) return { code: 'unreachable' };
  return { code: 'bad-answer' };
}

const isJsonType = (v) => typeof v === 'string' && /^application\/json\s*(?:;|$)/i.test(v.trim());

/**
 * Makes the sender of one worker (or of Claude's tool).
 *   testStart            true or false (required)
 *   sources              config.n8n of the checked automations.json: the only hosts there are
 *   keys                 the key reader of keys.js (box(name) gives the box of a key name, or null)
 *   budget               { allow(source, { background }), countRequest(source), countBytes(source, bytes) } (budget.js, task C5)
 *   toolSingleWorkflow   true only in tools/automations-report.js: allows /api/v1/workflows/<id> (the worker never sets it, U6)
 *   timeoutMs            test start only, at most 15 s: a shorter total timer for U40
 * Gives { request(sourceId, { path, query, background }) }, which resolves an answer or a code as above, and never rejects for an answer
 * of the network. A call off the allow-list, or for a source that is not listed, throws a TypeError at once and sends nothing.
 */
function createNet({ testStart, sources, keys, budget, toolSingleWorkflow = false, timeoutMs } = {}) {
  if (typeof testStart !== 'boolean') throw new TypeError('createNet: testStart must be true or false');
  if (!Array.isArray(sources) || !sources.every((s) => sourceFits(s, testStart))) {
    throw new TypeError('createNet: every source must be one config.js checked, for this kind of start');
  }
  const byId = new Map();
  const seen = new Set();
  for (const s of sources) {
    const where = `${s.hostname}:${s.port}`;
    if (byId.has(s.id) || seen.has(where) || seen.has(`key:${s.keyName}`)) throw new TypeError('createNet: one id, one address and one key name per source');
    byId.set(s.id, s);
    seen.add(where);
    seen.add(`key:${s.keyName}`);
  }
  if (!keys || typeof keys.box !== 'function') throw new TypeError('createNet: keys must be the key reader of keys.js');
  if (!budget || ['allow', 'countRequest', 'countBytes'].some((f) => typeof budget[f] !== 'function')) {
    throw new TypeError('createNet: budget must give allow, countRequest and countBytes');
  }
  if (typeof toolSingleWorkflow !== 'boolean') throw new TypeError('createNet: toolSingleWorkflow must be true or false');
  if (timeoutMs !== undefined && (!testStart || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TOTAL_TIMEOUT_MS)) {
    throw new TypeError('createNet: a shorter timer is for a test start only, and never longer than 15 s');
  }
  const totalMs = timeoutMs === undefined ? TOTAL_TIMEOUT_MS : timeoutMs;
  const send = testStart ? http.request : https.request;

  /** One send and its answer: { ok, code, body, bytes, drop }. Never rejects. */
  function attempt(source, target, headers) {
    return new Promise((resolve) => {
      let done = false;
      let answered = false;
      let bytes = 0;
      let req = null;
      let res = null;
      let timer = null;
      const destroy = () => {
        if (res) res.destroy();
        if (req) req.destroy();
      };
      const finish = (r) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ bytes, ...r });
      };
      const timeUp = () => { finish({ ok: false, code: 'timeout' }); destroy(); };
      try {
        req = send({ method: 'GET', host: source.hostname, port: source.port, path: target, headers, agent: false, timeout: totalMs });
      } catch {
        finish({ ok: false, code: 'unreachable' });
        return;
      }
      timer = setTimeout(timeUp, totalMs);
      req.on('timeout', timeUp);
      req.on('error', (err) => {
        // a drop before any answer may be tried once more; a time-out has finished already, so it never is
        const drop = !answered && Boolean(err && DROP_CODES.includes(err.code));
        finish({ ok: false, code: 'unreachable', drop });
      });
      req.on('response', (answer) => {
        res = answer;
        answered = true;
        res.on('error', () => finish({ ok: false, code: 'unreachable' }));
        res.on('close', () => finish({ ok: false, code: 'unreachable' })); // closed before its end: a whole answer has finished already
        const mapped = statusCode(res.statusCode, res.headers);
        const declared = Number(res.headers['content-length']);
        if (mapped || !isJsonType(res.headers['content-type']) || (Number.isFinite(declared) && declared > MAX_ANSWER_BYTES)) {
          finish({ ok: false, code: 'bad-answer', ...mapped });
          destroy();
          return;
        }
        const chunks = [];
        res.on('data', (chunk) => {
          if (done) return;
          bytes += chunk.length;
          if (bytes > MAX_ANSWER_BYTES) {
            finish({ ok: false, code: 'bad-answer' });
            destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (done) return;
          let body;
          try { body = JSON.parse(DECODER.decode(Buffer.concat(chunks, bytes))); } catch { body = undefined; }
          finish(isObject(body) ? { ok: true, body } : { ok: false, code: 'bad-answer' });
        });
      });
      req.end();
    });
  }

  async function run(source, target, background) {
    const value = revealKey(keys.box(source.keyName));
    if (!keyUsable(value)) return fail('key-missing', 0);
    const headers = { 'X-N8N-API-KEY': value, Accept: 'application/json', 'User-Agent': USER_AGENT };
    if (source.ngrok === true) headers['ngrok-skip-browser-warning'] = '1';
    let attempts = 0;
    for (;;) {
      if ((await budget.allow(source, { background })) !== true) return fail('paused', attempts);
      budget.countRequest(source);
      attempts++;
      const r = await attempt(source, target, headers);
      budget.countBytes(source, r.bytes);
      if (r.ok) return Object.freeze({ ok: true, body: r.body, bytes: r.bytes, attempts });
      if (r.drop && attempts === 1) continue; // the one immediate retry
      const extra = r.code === 'rate-limited' ? { retryAfterSec: r.retryAfterSec } : r.offline === true ? { offline: true } : undefined;
      return fail(r.code, attempts, extra);
    }
  }

  return Object.freeze({
    /** One GET. `sourceId` is a listed source's id; `background` says whether the panel is closed (budget.js pauses those first). */
    request(sourceId, { path, query = {}, background } = {}) {
      const source = typeof sourceId === 'string' ? byId.get(sourceId) : undefined;
      if (!source) throw new TypeError('net: the source is not one of the listed sources');
      if (typeof background !== 'boolean') throw new TypeError('net: background must be true or false');
      return run(source, buildTarget(path, query, toolSingleWorkflow), background);
    },
  });
}

module.exports = {
  TOTAL_TIMEOUT_MS, MAX_ANSWER_BYTES, RETRY_AFTER_DEFAULT_SEC, RETRY_AFTER_MAX_SEC, USER_AGENT, CODES, LIST_PATH, RUNS_PATH,
  WORKFLOW_ID_RE, buildTarget, retryAfterSec, createNet,
};
