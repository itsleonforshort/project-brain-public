'use strict';
// Reads and checks automations.json, version 2 (design-automations-panel.md version 3, section 6.1 "Rules (U38)", with the
// floors of section 5; PRD 3.0 criteria 93, 95, 100 and 101; unit test U38).
//
// Pure: no file, no network, no environment value and no clock. The file lives in the helper's own folder, never in the repo
// (DD99). The caller reads it (through files.js's capped read, at most MAX_CONFIG_BYTES) at the start of each check and hands
// the bytes or the text here. Claude writes the real file; the helper only reads it.
//
// The answer is { ok: true, config } or { ok: false, code: 'auto-config', reason, where }:
//   reason  one of REASONS. The log line auto-config takes this and nothing else (design 6.7).
//   where   the place in the file, made only of this module's own key names, list places (n8n[1]) and entry places
//           (workflows#3). It never holds a text from the file: no name, address, id, key, or the name of an unknown key.
// Nothing here throws on any file: a text that is not UTF-8, not JSON, too big or too deep is a reason too. The one throw is
// a TypeError with a fixed message when the caller does not say whether this is a test start, or gives a bad folder list.
//
// What the checked config holds (all frozen, except each source's `workflows`, a Map from workflow id to its entry, so an id
// such as "constructor" can never reach an object's own methods):
//   { version: 2, clients: [{ id, name }], testWords: [..],
//     n8n: [{ id, name, url, hostname, port, ngrok, keyName, client, features, paces, budget, exclude: { workflows, folders },
//             workflows: Map(id -> { test, role, calls, successRunsSaved }) }],
//     windowsTasks: [{ name, client, test, resultFile: null | { path, kind } }], windowsTaskPrefixes: [{ prefix, client }],
//     excludeChangedAt }
//   An entry's `test`, `role` and `successRunsSaved` are null when the file does not set them (then the name's test words
//   decide, design 4.4, and the workflow's own setting decides, design 4.5). A job's `test` is null when not set.
const path = require('node:path');
const { DEFAULT_PORT } = require('../hosts');

const LOG_CODE = 'auto-config';
const VERSION = 2;
/** Version 1 files have no features, paces or budget: refused as old-config, so a stale file never runs with unsafe defaults. */
const OLD_VERSION = 1;
/** The most of the file the caller reads, and the most this module looks at. */
const MAX_CONFIG_BYTES = 256 * 1024;
/** The real shape is at most 6 levels deep (n8n, a source, workflows, an entry, calls, an id). */
const MAX_DEPTH = 8;

const ID_RE = /^[a-z][a-z0-9-]{0,30}$/; // client and source ids
const WORKFLOW_ID_RE = /^[A-Za-z0-9]{1,64}$/; // workflow and folder ids
const KEY_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** An n8n key is a JSON Web Token: it starts eyJ. A keyName that starts so is a value, not a name. */
const KEY_START = 'eyJ';
/** A token's shape anywhere in the file (any text or key name): its first part, then a dot. No id holds a dot. */
const KEY_SHAPE_RE = /eyJ[A-Za-z0-9_-]{8,}\./;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const TEST_WORD_RE = /^[A-Za-z0-9]{1,30}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** A real start: https:// and a host, nothing else (no path, query, fragment, user or port). The host is then checked label by label. */
const REAL_URL_RE = /^https:\/\/([^\/?#@:\s]{1,253})$/;
/** A test start: only the PC itself, by number, with a port. */
const TEST_URL_RE = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/;
const WINDOWS_DEVICE_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
/** The account's own Claude folder, for any account name: X:\Users\<name>\.claude and everything in it. */
const USERS_CLAUDE_RE = /^[a-z]:\\users\\[^\\]+\\\.claude(?:\\|$)/i;
const RESULT_PATH_RE = /^[A-Za-z]:\\[^:*?"<>|\/]+\.json$/i;
const MAX_PATH = 260;
const TASK_TEXT_MAX = 200;

const ROLES = Object.freeze(['main', 'sub', 'other']);
const RESULT_FILE_KINDS = Object.freeze(['brain-daily-check']);
/** The ngrok endings (design 6.3, DD123). A source on one of these needs a budget and may not ask for folders. */
const NGROK_SUFFIXES = Object.freeze(['.ngrok-free.dev', '.ngrok-free.app', '.ngrok.app', '.ngrok.dev', '.ngrok.io']);
/** The floors of design section 5, in whole minutes. */
const FLOORS = Object.freeze({ listMin: 5, runsPanelMin: 1, runsBackgroundMin: 5 });
/** The most a pace may be: one day. A longer wait would overflow a Node timer, which then fires at once. */
const MAX_PACE_MIN = 1440;
const BUDGET_MAX_REQUESTS = 20000;
const BUDGET_MAX_MB = 1000;

const REASONS = Object.freeze([
  'broken', 'too-big', 'shape', 'old-config', 'version', 'unknown-key', 'missing-key', 'looks-like-a-key', 'id', 'id-duplicate',
  'name', 'key-name', 'key-shared', 'client-unknown', 'hidden-and-listed', 'role', 'features', 'parent-folder-on-ngrok',
  'folders-need-parent-folder', 'paces', 'budget', 'budget-required', 'url', 'url-duplicate', 'test-words', 'task-name',
  'name-duplicate', 'result-file', 'date',
]);

/** The keys of 6.1, level by level. Every one listed as required must be there; nothing else may be. */
const KEYS = Object.freeze({
  top: ['version', 'clients', 'testWords', 'n8n', 'windowsTasks', 'windowsTaskPrefixes', 'excludeChangedAt'],
  client: ['id', 'name'],
  source: ['id', 'name', 'url', 'keyName', 'client', 'features', 'paces', 'budget', 'exclude', 'workflows'],
  features: ['includeParentFolder', 'startedAfter', 'newestFirst'],
  paces: ['listMin', 'runsPanelMin', 'runsBackgroundMin'],
  budget: ['pauseBackgroundAt', 'stopAllAt', 'pauseBackgroundAtMB'],
  exclude: ['workflows', 'folders'],
  entryOptional: ['test', 'role', 'calls', 'successRunsSaved'],
  task: ['name', 'client'],
  taskOptional: ['test', 'resultFile'],
  resultFile: ['path', 'kind'],
  prefix: ['prefix', 'client'],
});
/** Every key name this module knows. A place in the file is told with these and with places in lists only. */
const KNOWN_NAMES = new Set(Object.values(KEYS).flat());

/** A refusal inside the checks. Only its reason and its place (both made here) ever leave this module. */
class Refusal {
  constructor(reason, where) {
    this.reason = reason;
    this.where = where;
  }
}
const refuse = (reason, where) => { throw new Refusal(reason, where); };
const at = (where, key) => (where ? `${where}.${key}` : key);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined);

/** The object has every required key and no key that is neither required nor optional. */
function keysOnly(obj, where, required, optional = []) {
  if (!isObject(obj)) refuse('shape', where);
  for (const k of Object.keys(obj)) if (!required.includes(k) && !optional.includes(k)) refuse('unknown-key', where);
  for (const k of required) if (!Object.hasOwn(obj, k)) refuse('missing-key', at(where, k));
  return obj;
}

const list = (v, where) => (Array.isArray(v) ? v : refuse('shape', where));

/** A key pasted anywhere (a text or a key name, at any depth) is refused before anything else is looked at. Also caps the depth. */
function scanForKeys(root) {
  const stack = [{ v: root, depth: 0, where: '' }];
  while (stack.length > 0) {
    const { v, depth, where } = stack.pop();
    if (typeof v === 'string') {
      if (KEY_SHAPE_RE.test(v)) refuse('looks-like-a-key', where);
      continue;
    }
    if (v === null || typeof v !== 'object') continue;
    if (depth >= MAX_DEPTH) refuse('shape', where);
    if (Array.isArray(v)) {
      v.forEach((x, i) => stack.push({ v: x, depth: depth + 1, where: `${where}[${i}]` }));
      continue;
    }
    Object.keys(v).forEach((k, i) => {
      const w = KNOWN_NAMES.has(k) ? at(where, k) : `${where}#${i}`;
      if (KEY_SHAPE_RE.test(k)) refuse('looks-like-a-key', w);
      stack.push({ v: v[k], depth: depth + 1, where: w });
    });
  }
}

function takeId(v, where, re, taken) {
  if (typeof v !== 'string' || !re.test(v)) refuse('id', where);
  if (taken.has(v)) refuse('id-duplicate', where);
  taken.add(v);
  return v;
}

/** A list of workflow or folder ids, none twice. */
function idList(v, where) {
  const taken = new Set();
  list(v, where).forEach((id, i) => takeId(id, `${where}[${i}]`, WORKFLOW_ID_RE, taken));
  return Object.freeze([...v]);
}

function checkName(v, where) {
  if (typeof v !== 'string' || v.length < 1 || v.length > 60 || CONTROL_RE.test(v) || v.trim() === '') refuse('name', where);
  return v;
}

function optionalBoolean(obj, key, where) {
  if (!Object.hasOwn(obj, key)) return null;
  if (typeof obj[key] !== 'boolean') refuse('shape', at(where, key));
  return obj[key];
}

/**
 * Does this host name end in one of the ngrok endings? Used here only, to set a real source's `ngrok` field. net.js never calls it: it
 * reads `source.ngrok` (DD134), and so does budget.js, so a test stand-in marked as ngrok (`ngrokStandinPorts`) takes the same path.
 */
function isNgrokHost(hostname) {
  if (typeof hostname !== 'string') return false;
  const h = hostname.toLowerCase();
  return NGROK_SUFFIXES.some((s) => h.endsWith(s));
}

/**
 * The url rule: https://<host> in a real start; http://127.0.0.1:<port> in a test start (never the real helper's port). A test stand-in
 * on one of `standinPorts` counts as an ngrok source (DD134); in a real start only the host name decides.
 */
function checkUrl(v, where, testStart, standinPorts) {
  if (typeof v !== 'string') refuse('url', where);
  if (testStart) {
    const m = TEST_URL_RE.exec(v);
    const port = m ? Number(m[1]) : 0;
    if (!m || port > 65535 || port === DEFAULT_PORT) refuse('url', where);
    return { hostname: '127.0.0.1', port, ngrok: standinPorts.has(port) };
  }
  const m = REAL_URL_RE.exec(v);
  const host = m ? m[1] : '';
  const labels = host.split('.');
  // a name of two labels or more, in lower case, whose last label holds a letter (so never an IP address), never the PC's own names
  if (!m || labels.length < 2 || !labels.every((l) => DNS_LABEL_RE.test(l)) || !/[a-z]/.test(labels[labels.length - 1])
    || host.endsWith('.localhost')) refuse('url', where);
  return { hostname: host, port: 443, ngrok: isNgrokHost(host) };
}

function checkKeyName(v, where) {
  if (typeof v !== 'string') refuse('key-name', where);
  if (v.startsWith(KEY_START)) refuse('looks-like-a-key', where);
  if (!KEY_NAME_RE.test(v)) refuse('key-name', where);
  return v;
}

function checkFeatures(v, where) {
  keysOnly(v, where, KEYS.features);
  for (const k of KEYS.features) if (typeof v[k] !== 'boolean') refuse('features', at(where, k));
  return Object.freeze({ includeParentFolder: v.includeParentFolder, startedAfter: v.startedAfter, newestFirst: v.newestFirst });
}

function checkPaces(v, where) {
  keysOnly(v, where, KEYS.paces);
  for (const k of KEYS.paces) {
    const n = v[k];
    if (!Number.isInteger(n) || n < FLOORS[k] || n > MAX_PACE_MIN) refuse('paces', at(where, k));
  }
  return Object.freeze({ listMin: v.listMin, runsPanelMin: v.runsPanelMin, runsBackgroundMin: v.runsBackgroundMin });
}

/** null, or the three whole numbers with pauseBackgroundAt < stopAllAt <= 20,000 and pauseBackgroundAtMB <= 1,000. Required on ngrok. */
function checkBudget(v, where, ngrok) {
  if (v === null) {
    if (ngrok) refuse('budget-required', where);
    return null;
  }
  keysOnly(v, where, KEYS.budget);
  for (const k of KEYS.budget) if (!Number.isInteger(v[k]) || v[k] < 1) refuse('budget', at(where, k));
  if (!(v.pauseBackgroundAt < v.stopAllAt)) refuse('budget', at(where, 'pauseBackgroundAt'));
  if (v.stopAllAt > BUDGET_MAX_REQUESTS) refuse('budget', at(where, 'stopAllAt'));
  if (v.pauseBackgroundAtMB > BUDGET_MAX_MB) refuse('budget', at(where, 'pauseBackgroundAtMB'));
  return Object.freeze({ pauseBackgroundAt: v.pauseBackgroundAt, stopAllAt: v.stopAllAt, pauseBackgroundAtMB: v.pauseBackgroundAtMB });
}

/** The per-workflow entries of one source. An id may not be both hidden and listed (as an entry or as a target in `calls`). */
function checkEntries(v, where, hidden) {
  if (!isObject(v)) refuse('shape', where);
  const out = new Map();
  Object.keys(v).forEach((id, i) => {
    const w = `${where}#${i}`;
    if (!WORKFLOW_ID_RE.test(id)) refuse('id', w);
    if (hidden.has(id)) refuse('hidden-and-listed', w);
    const e = keysOnly(v[id], w, [], KEYS.entryOptional);
    const test = optionalBoolean(e, 'test', w);
    const successRunsSaved = optionalBoolean(e, 'successRunsSaved', w);
    const role = own(e, 'role');
    if (role !== undefined && !ROLES.includes(role)) refuse('role', at(w, 'role'));
    const calls = Object.hasOwn(e, 'calls') ? idList(e.calls, at(w, 'calls')) : Object.freeze([]);
    calls.forEach((target, j) => { if (hidden.has(target)) refuse('hidden-and-listed', `${at(w, 'calls')}[${j}]`); });
    out.set(id, Object.freeze({ test, role: role === undefined ? null : role, calls, successRunsSaved }));
  });
  return out;
}

/** The n8n sources: one client each (DD101), one address each, and one key name each (a key goes only to its own address). */
function checkSources(v, where, { testStart, clientIds, standinPorts }) {
  const ids = new Set();
  const urls = new Set();
  const keyNames = new Set();
  return Object.freeze(list(v, where).map((s, i) => {
    const w = `${where}[${i}]`;
    keysOnly(s, w, KEYS.source);
    const id = takeId(s.id, at(w, 'id'), ID_RE, ids);
    const name = checkName(s.name, at(w, 'name'));
    const url = checkUrl(s.url, at(w, 'url'), testStart, standinPorts);
    if (urls.has(s.url)) refuse('url-duplicate', at(w, 'url'));
    urls.add(s.url);
    const keyName = checkKeyName(s.keyName, at(w, 'keyName'));
    if (keyNames.has(keyName)) refuse('key-shared', at(w, 'keyName'));
    keyNames.add(keyName);
    if (!clientIds.has(s.client)) refuse('client-unknown', at(w, 'client'));
    const features = checkFeatures(s.features, at(w, 'features'));
    if (url.ngrok && features.includeParentFolder) refuse('parent-folder-on-ngrok', at(at(w, 'features'), 'includeParentFolder'));
    const paces = checkPaces(s.paces, at(w, 'paces'));
    const budget = checkBudget(s.budget, at(w, 'budget'), url.ngrok);
    const ew = at(w, 'exclude');
    const ex = keysOnly(s.exclude, ew, KEYS.exclude);
    const hiddenWorkflows = idList(ex.workflows, at(ew, 'workflows'));
    const hiddenFolders = idList(ex.folders, at(ew, 'folders'));
    // folders are only known where the list gives parentFolder (design 4.2): elsewhere a hidden folder would hide nothing
    if (hiddenFolders.length > 0 && !features.includeParentFolder) refuse('folders-need-parent-folder', at(ew, 'folders'));
    const workflows = checkEntries(s.workflows, at(w, 'workflows'), new Set(hiddenWorkflows));
    return Object.freeze({
      id, name, url: s.url, hostname: url.hostname, port: url.port, ngrok: url.ngrok, keyName, client: s.client, features, paces, budget,
      exclude: Object.freeze({ workflows: hiddenWorkflows, folders: hiddenFolders }), workflows,
    });
  }));
}

function checkTestWords(v, where) {
  const seen = new Set();
  list(v, where).forEach((word, i) => {
    if (typeof word !== 'string' || !TEST_WORD_RE.test(word) || seen.has(word.toUpperCase())) refuse('test-words', `${where}[${i}]`);
    seen.add(word.toUpperCase());
  });
  return Object.freeze([...v]);
}

/** A Windows job's name or a name prefix: plain text with a letter or digit, no backslash (a folder sign in Task Scheduler). */
function checkTaskText(v, where) {
  if (typeof v !== 'string' || v.length < 1 || v.length > TASK_TEXT_MAX || CONTROL_RE.test(v) || v.includes('\\') || !/[A-Za-z0-9]/.test(v)) {
    refuse('task-name', where);
  }
  return v;
}

/**
 * Is this result file path refused? It must be a full local .json path (a drive letter, no stream, no "..", no doubled or forward
 * slash, no short 8.3 name, no part ending in a dot or a space, no device name), and not at or under Claude's folder of any account
 * (X:\Users\<name>\.claude) or one of `claudeFolders`.
 */
function resultFileRefused(p, claudeFolders) {
  if (typeof p !== 'string' || p.length > MAX_PATH || CONTROL_RE.test(p) || !RESULT_PATH_RE.test(p)) return true;
  if (path.win32.normalize(p) !== p) return true;
  for (const part of p.slice(3).split('\\')) {
    if (part === '' || part.endsWith('.') || part.endsWith(' ') || /~\d/.test(part) || WINDOWS_DEVICE_RE.test(part.split('.')[0])) return true;
  }
  const lower = p.toLowerCase();
  if (USERS_CLAUDE_RE.test(lower)) return true;
  return claudeFolders.some((f) => lower === f || lower.startsWith(`${f}\\`));
}

function checkTasks(v, where, clientIds, claudeFolders) {
  const names = new Set();
  return Object.freeze(list(v, where).map((t, i) => {
    const w = `${where}[${i}]`;
    keysOnly(t, w, KEYS.task, KEYS.taskOptional);
    const name = checkTaskText(t.name, at(w, 'name'));
    if (names.has(name.toLowerCase())) refuse('name-duplicate', at(w, 'name'));
    names.add(name.toLowerCase());
    if (!clientIds.has(t.client)) refuse('client-unknown', at(w, 'client'));
    const test = optionalBoolean(t, 'test', w);
    let resultFile = null;
    if (Object.hasOwn(t, 'resultFile')) {
      const rw = at(w, 'resultFile');
      const rf = keysOnly(t.resultFile, rw, KEYS.resultFile);
      if (!RESULT_FILE_KINDS.includes(rf.kind)) refuse('result-file', at(rw, 'kind'));
      if (resultFileRefused(rf.path, claudeFolders)) refuse('result-file', at(rw, 'path'));
      resultFile = Object.freeze({ path: rf.path, kind: rf.kind });
    }
    return Object.freeze({ name, client: t.client, test, resultFile });
  }));
}

function checkPrefixes(v, where, clientIds) {
  const seen = new Set();
  return Object.freeze(list(v, where).map((p, i) => {
    const w = `${where}[${i}]`;
    keysOnly(p, w, KEYS.prefix);
    const prefix = checkTaskText(p.prefix, at(w, 'prefix'));
    if (seen.has(prefix.toLowerCase())) refuse('name-duplicate', at(w, 'prefix'));
    seen.add(prefix.toLowerCase());
    if (!clientIds.has(p.client)) refuse('client-unknown', at(w, 'client'));
    return Object.freeze({ prefix, client: p.client });
  }));
}

/** A real calendar date, YYYY-MM-DD. */
function checkDate(v, where) {
  const m = typeof v === 'string' ? DATE_RE.exec(v) : null;
  if (!m) refuse('date', where);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) refuse('date', where);
  return v;
}

function checkObject(obj, { testStart, claudeFolders, standinPorts }) {
  if (!isObject(obj)) refuse('shape', '');
  scanForKeys(obj);
  const version = own(obj, 'version');
  if (version === OLD_VERSION) refuse('old-config', 'version');
  if (version !== VERSION) refuse('version', 'version');
  keysOnly(obj, '', KEYS.top);
  const clientIds = new Set();
  const clients = Object.freeze(list(obj.clients, 'clients').map((c, i) => {
    const w = `clients[${i}]`;
    keysOnly(c, w, KEYS.client);
    return Object.freeze({ id: takeId(c.id, at(w, 'id'), ID_RE, clientIds), name: checkName(c.name, at(w, 'name')) });
  }));
  return Object.freeze({
    version,
    clients,
    testWords: checkTestWords(obj.testWords, 'testWords'),
    n8n: checkSources(obj.n8n, 'n8n', { testStart, clientIds, standinPorts }),
    windowsTasks: checkTasks(obj.windowsTasks, 'windowsTasks', clientIds, claudeFolders),
    windowsTaskPrefixes: checkPrefixes(obj.windowsTaskPrefixes, 'windowsTaskPrefixes', clientIds),
    excludeChangedAt: checkDate(obj.excludeChangedAt, 'excludeChangedAt'),
  });
}

const DECODER = new TextDecoder('utf-8', { fatal: true });

/** The caller's list of Claude folders, tidied for a text compare (lower case, no trailing backslash). */
function tidyFolders(folders) {
  if (!Array.isArray(folders) || folders.some((f) => typeof f !== 'string' || !/^[A-Za-z]:\\/.test(f))) {
    throw new TypeError('parseAutomationsConfig: claudeFolders must be a list of full folder paths');
  }
  return folders.map((f) => path.win32.normalize(f).replace(/\\+$/, '').toLowerCase());
}

/**
 * The test-only list of stand-in ports that count as ngrok sources (DD134), as a Set. Allowed only in a test start; each port a whole
 * number from 1 to 65535, never the real helper's. Anything else throws the fixed TypeError, like a missing testStart.
 */
function standinPortSet(ports, testStart) {
  if (ports === undefined) return new Set();
  if (testStart !== true || !Array.isArray(ports) || ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535 || p === DEFAULT_PORT)) {
    throw new TypeError('parseAutomationsConfig: ngrokStandinPorts is for a test start only, as whole port numbers, never the real helper port');
  }
  return new Set(ports);
}

/**
 * Reads and checks the file's bytes (a Buffer or Uint8Array) or text. `testStart` must be true or false: a test start takes only
 * http://127.0.0.1:<port> sources, a real start only https://<host> ones. `claudeFolders` lists Claude's folder(s) of the helper's
 * home and account, which a result file may not be in (X:\Users\<name>\.claude is refused whatever this list holds).
 * `ngrokStandinPorts` (test start only, DD134) lists stand-in ports whose sources get `ngrok: true`, so the ngrok rules (budget required,
 * no includeParentFolder), net.js's skip-warning header and budget.js's pause can be tested; the helper's flag --automations-ngrok-port
 * (task C7) passes one.
 * Returns { ok: true, config } or { ok: false, code: 'auto-config', reason, where }. Never throws on any input.
 */
function parseAutomationsConfig(input, { testStart, claudeFolders = [], ngrokStandinPorts } = {}) {
  if (typeof testStart !== 'boolean') throw new TypeError('parseAutomationsConfig: testStart must be true or false');
  const folders = tidyFolders(claudeFolders);
  const standinPorts = standinPortSet(ngrokStandinPorts, testStart);
  try {
    let text;
    if (typeof input === 'string') {
      if (Buffer.byteLength(input, 'utf8') > MAX_CONFIG_BYTES) refuse('too-big', '');
      text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    } else if (input instanceof Uint8Array) {
      if (input.length > MAX_CONFIG_BYTES) refuse('too-big', '');
      text = DECODER.decode(input); // not UTF-8 throws, and is 'broken' below; a byte order mark is dropped
    } else {
      refuse('broken', '');
    }
    let obj;
    try { obj = JSON.parse(text); } catch { refuse('broken', ''); }
    return { ok: true, config: checkObject(obj, { testStart, claudeFolders: folders, standinPorts }) };
  } catch (err) {
    // a refusal gives its own reason and place; anything else (bad UTF-8, a stack too deep) is 'broken'. Never an error's text.
    if (err instanceof Refusal) return { ok: false, code: LOG_CODE, reason: err.reason, where: err.where || '(file)' };
    return { ok: false, code: LOG_CODE, reason: 'broken', where: '(file)' };
  }
}

module.exports = {
  LOG_CODE, VERSION, MAX_CONFIG_BYTES, FLOORS, MAX_PACE_MIN, BUDGET_MAX_REQUESTS, BUDGET_MAX_MB, ROLES, RESULT_FILE_KINDS,
  NGROK_SUFFIXES, REASONS, ID_RE, WORKFLOW_ID_RE, KEY_NAME_RE, isNgrokHost, parseAutomationsConfig,
};
