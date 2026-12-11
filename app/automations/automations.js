// The Automations panel page (design-automations-panel.md 3.1 to 3.5 and 6.4; the Designer's rulings part 5, DD166 to DD172).
// It shows the helper's snapshot of the n8n workflows and the Windows jobs. Every word comes from strings.js; rows are built with
// textContent only, never as markup. The status stream is open only while the Project Brain page says the panel is shown and the
// tab is visible; when it ends the panel keeps what it showed and opens a new one 5 s later, never two at a time. The page sends
// two messages (shown, theme), each accepted only from the Project Brain page's window and address with exactly its keys; the panel
// sends one (close). Open rows and the Off or test lists' Show or Hide are kept in this frame's own storage, by opaque keys only;
// open rows only under the helper start that counted their keys (the snapshot's keySet, DD174).
(function () {
  'use strict';

  /** The words of each code (rulings part 5, section 23). null: the code has no words of its own (23.I). U8 checks every code. */
  var STATE_WORDS = {
    working: 'state.working', failed: 'state.failed', 'cant-check': 'state.cantCheck', off: 'state.off', test: 'state.test',
    'not-published': 'state.notPublished', 'sub-not-published': 'state.subNotPublished', 'not-run': 'state.notRun', missing: 'state.missing',
  };
  var ROLE_WORDS = { main: null, other: null, sub: 'role.sub', error: 'role.error' };
  var RUN_WORDS = { time: 'time.today', 'no-runs': 'run.noRuns', 'no-saved-successes': 'run.noSaved', 'failed-lately': 'run.failedLately' };
  var RESULT_WORDS = {
    worked: 'time.today', ready: 'time.today', running: 'run.runningNow', 'no-runs': 'run.noRuns', queued: 'job.queued',
    'already-running': 'job.alreadyRunning', 'condition-not-met': 'job.conditionNotMet', stopped: 'job.stopped', failed: 'job.failed',
    unreadable: 'job.cantRead', missing: 'job.missing',
  };
  var NOTE_WORDS = { worked: 'time.today', failed: 'job.noteFailed', waiting: 'job.noteWaiting', unreadable: 'job.noteUnreadable' };
  var REASON_WORDS = {
    unreachable: 'src.unreachable', timeout: 'src.unreachable', 'key-missing': 'src.keyMissing', 'settings-unreadable': 'src.settingsUnreadable',
    'key-refused': 'src.keyRefused', unsupported: 'src.unsupported', 'rate-limited': 'src.rateLimited', 'bad-answer': 'src.badAnswer',
    redirect: 'src.badAnswer', 'too-many': 'src.tooMany', paused: 'src.pausedLimit', stopped: 'src.stoppedLimit',
  };
  var LIGHTS = ['green', 'red', 'amber', 'grey'];
  /** A state code the page does not know takes its word from the row's light (DD168: never a blank, never the code). */
  var WORD_OF_LIGHT = { green: 'state.working', red: 'state.failed', amber: 'state.cantCheck', grey: 'state.off' };
  var WORKFLOW_ID_RE = /^[A-Za-z0-9]{1,64}$/;
  /** A listed source's address: scheme, host and port only (the helper checked it; this keeps any other text out of an href). */
  var SOURCE_URL_RE = /^https?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/;
  var CHAIN_RE = /^[0-9]{1,9}(-[0-9]{1,9}){0,4}$/;
  var CLIENT_ID_RE = /^[a-z][a-z0-9-]{0,30}$/;
  var RETRY_MS = 5000;
  var MAX_DEPTH = 4;
  /** DD174: open rows are saved as { set, open } under this name; the older pb.automations.open.v1 is no longer read and is left as it is. */
  var OPEN_KEY = 'pb.automations.open.v2';
  var MAX_OPEN = 500;

  var has = function (o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); };
  var isNum = function (v) { return typeof v === 'number' && isFinite(v); };
  var whole = function (v) { return isNum(v) && v > 0 ? Math.floor(v) : 0; };
  var str = function (v) { return typeof v === 'string' ? v : ''; };
  var arr = function (v) { return Array.isArray(v) ? v : []; };
  var obj = function (v) { return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null; };

  /** DD167: a snapshot that differs from the last one only in `checkedAt` (at any depth; the page never shows one) is not a change. */
  function dropCheckedAt(key, value) { return key === 'checkedAt' ? undefined : value; }
  function sameSnapshot(a, b) {
    if (!a || !b) return false;
    return JSON.stringify(a, dropCheckedAt) === JSON.stringify(b, dropCheckedAt);
  }

  /**
   * DD174: the open rows a snapshot may use. `saved` is what the frame's storage holds under OPEN_KEY (any value, as read), `keySet`
   * the snapshot's. Gives { set, open, save }: the set and the chains to use now, and whether to save them. The same keySet uses the
   * saved chains (well formed ones, at most MAX_OPEN); a different one drops them and saves the new set, so after a helper restart every
   * main row starts closed. A snapshot with no number keySet opens no saved row and saves nothing.
   */
  function openRowsFor(saved, keySet) {
    if (!isNum(keySet)) return { set: null, open: [], save: false };
    var s = obj(saved);
    if (!s || s.set !== keySet) return { set: keySet, open: [], save: true };
    return { set: keySet, open: arr(s.open).filter(function (c) { return typeof c === 'string' && CHAIN_RE.test(c); }).slice(-MAX_OPEN), save: false };
  }

  /** DD180: true when the window's selection `sel` holds no text, so a click on a row may open or close it. */
  function selectionEmpty(sel) {
    return !sel || sel.isCollapsed === true || String(sel) === '';
  }

  /** The page's notice, or null (DD170): only from the Project Brain page's window and address, exactly `shown` or `theme`. */
  function acceptMessage(event, parentWindow, pageOrigin) {
    if (!event || event.source !== parentWindow || event.origin !== pageOrigin) return null;
    var d = event.data;
    if (!d || typeof d !== 'object' || Array.isArray(d) || Object.getPrototypeOf(d) !== Object.prototype || d.pb !== 1) return null;
    var keys = Object.keys(d).sort().join(',');
    if (d.kind === 'shown' && keys === 'kind,on,pb' && typeof d.on === 'boolean') return { kind: 'shown', on: d.on };
    if (d.kind === 'theme' && keys === 'kind,pb,theme' && (d.theme === 'light' || d.theme === 'dark')) return { kind: 'theme', theme: d.theme };
    return null;
  }

  /** The Windows code as 0x and 8 hex digits in capitals (23.F). */
  function windowsCode(n) { return '0x' + ('00000000' + (n >>> 0).toString(16).toUpperCase()).slice(-8); }

  /** The listed sources' addresses, and a row's href: a listed address, /workflow/, then 1 to 64 letters or digits; else null (6.4). */
  function sourceUrls(snap) {
    return arr(snap && snap.sources).map(function (s) { return str(s && s.url); }).filter(function (u) { return SOURCE_URL_RE.test(u); });
  }
  function linkOf(link, urls) {
    var l = str(link);
    for (var i = 0; i < urls.length; i++) {
      var base = urls[i] + '/workflow/';
      if (l.slice(0, base.length) === base && WORKFLOW_ID_RE.test(l.slice(base.length))) return l;
    }
    return null;
  }

  /** Everything that turns a snapshot into words. `lang` is strings.js: { strings, words, months }. Pure: no page, no storage. */
  function createCore(lang) {
    var S = lang.strings;
    var W = lang.words;
    var M = lang.months;

    // ---- times (23.H): local PC time, written by hand in fixed English ----
    function clockOf(d) {
      var h = d.getHours();
      var m = d.getMinutes();
      return (h % 12 === 0 ? 12 : h % 12) + ':' + (m < 10 ? '0' : '') + m + ' ' + (h < 12 ? S['time.am'] : S['time.pm']);
    }
    function dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
    function partsOf(ms, now) {
      var d = new Date(ms);
      var n = new Date(now);
      return {
        clock: clockOf(d), diff: Math.round((dayStart(d) - dayStart(n)) / 86400000), day: String(d.getDate()), month: M[d.getMonth()],
        year: String(d.getFullYear()), sameYear: d.getFullYear() === n.getFullYear(),
      };
    }
    /** <when> at the start of a line: "Today 7:02 AM", "Yesterday 9:00 PM", "28 Nov, 5:00 AM", "28 Nov 2025, 5:00 AM". */
    function when(ms, now) {
      var p = partsOf(ms, now);
      if (p.diff === 0) return W['time.today'](p.clock);
      if (p.diff === -1) return W['time.yesterday'](p.clock);
      return p.sameYear ? W['time.date'](p.day, p.month, p.clock) : W['time.dateYear'](p.day, p.month, p.year, p.clock);
    }
    /** <when> inside a sentence: "today 7:02 AM", "yesterday 9:00 PM", or the date form. */
    function whenIn(ms, now) {
      var p = partsOf(ms, now);
      if (p.diff === 0) return W['time.todayIn'](p.clock);
      if (p.diff === -1) return W['time.yesterdayIn'](p.clock);
      return p.sameYear ? W['time.date'](p.day, p.month, p.clock) : W['time.dateYear'](p.day, p.month, p.year, p.clock);
    }
    /** <at>, after "Last checked": "9:40 AM", "yesterday at 9:40 PM", "28 Nov at 9:40 AM". */
    function atWords(ms, now) {
      var p = partsOf(ms, now);
      if (p.diff === 0) return W['time.atToday'](p.clock);
      if (p.diff === -1) return W['time.atYesterday'](p.clock);
      return p.sameYear ? W['time.atDate'](p.day, p.month, p.clock) : W['time.atDateYear'](p.day, p.month, p.year, p.clock);
    }
    /** The whole <at phrase>: "at 9:40 AM", "yesterday at 9:40 PM", "tomorrow at 12:05 AM", "on 28 Nov at 9:40 AM". */
    function atPhrase(ms, now) {
      var p = partsOf(ms, now);
      if (p.diff === 0) return W['time.phraseToday'](p.clock);
      if (p.diff === -1) return W['time.phraseYesterday'](p.clock);
      if (p.diff === 1) return W['time.phraseTomorrow'](p.clock);
      return p.sameYear ? W['time.phraseDate'](p.day, p.month, p.clock) : W['time.phraseDateYear'](p.day, p.month, p.year, p.clock);
    }

    // ---- the header (DD167) ----
    function headerOf(sources, now) {
      var newest = null;
      var pace = null;
      sources.forEach(function (s) {
        if (isNum(s.lastGoodAt) && (newest === null || s.lastGoodAt > newest)) newest = s.lastGoodAt;
        if (s.state === 'ok' && whole(s.paceNote) > 0 && (pace === null || whole(s.paceNote) < pace)) pace = whole(s.paceNote);
      });
      var at = newest === null ? null : atWords(newest, now);
      return { at: at, lastChecked: at === null ? null : W['panel.lastChecked'](at), pace: pace, paceWords: pace === null ? null : W['panel.pace'](pace) };
    }

    // ---- the summary lines (DD172) ----
    function summaryOf(sources, clients, tasks) {
      var items = [];
      var red = 0;
      var notPublished = 0;
      var notRun = 0;
      var missing = 0;
      sources.forEach(function (s) {
        var c = obj(s.counts);
        if (c) { red += whole(c.red); notPublished += whole(c.notPublished); }
      });
      clients.forEach(function (c) {
        arr(c.live).forEach(function (r) {
          if (!obj(r) || r.kind !== 'task') return;
          if (r.light === 'red') red += 1;
          if (r.state === 'not-run') notRun += 1;
          if (r.state === 'missing') missing += 1;
        });
      });
      if (red > 0) items.push({ shape: 'red', text: W['sum.failed'](red) });
      if (notPublished > 0) items.push({ shape: 'amber', text: W['sum.subsNotPublished'](notPublished) });
      sources.forEach(function (s) {
        if (s.state === 'ok' || s.state === 'checking') return;
        var name = str(s.name);
        if (s.state === 'paused' && s.reason === 'paused') items.push({ shape: 'amber', text: W['sum.paused'](name) });
        else if (s.state === 'paused' && s.reason === 'stopped') items.push({ shape: 'amber', text: W['sum.stopped'](name) });
        else items.push({ shape: 'amber', text: W['sum.cantCheck'](name) });
      });
      if (tasks && tasks.state === 'cant-check') items.push({ shape: 'amber', text: S['sum.jobsCantRead'] });
      if (notRun > 0) items.push({ shape: 'amber', text: W['sum.jobsNotRun'](notRun) });
      if (missing > 0) items.push({ shape: 'amber', text: W['sum.jobsMissing'](missing) });
      var allOk = sources.every(function (s) { return s.state === 'ok'; });
      if (items.length === 0 && allOk) items.push({ shape: 'green', text: S['sum.allWorking'] });
      return items;
    }

    // ---- a source's lines (23.D), in its client's part (DD166) ----
    function sourceLinesOf(s, now) {
      var name = str(s.name);
      var hasRows = obj(s.counts) !== null;
      var said = false;
      var shown = function () {
        if (!hasRows) return S['src.nothingYet'];
        if (!isNum(s.lastGoodAt)) return null;
        said = true;
        return W['src.shownAt'](atPhrase(s.lastGoodAt, now));
      };
      if (s.state === 'ok') return null;
      if (s.state === 'checking') return { amber: false, said: false, lines: [S['panel.checking']] };
      var lines = [];
      if (s.state === 'paused' && s.reason === 'paused') {
        if (s.countLost === true) lines.push(W['src.pausedLost'](name), S['src.countLost'], S['src.panelOnly'], S['src.noBarWarning'], S['src.askClaude']);
        else lines.push(W['src.pausedLimit'](name), S['src.panelOnly'], S['src.noBarWarning']);
      } else if (s.state === 'paused' && s.reason === 'stopped') {
        if (s.countLost === true) lines.push(W['src.stopped'](name), S['src.countLost'], shown(), S['src.askClaude']);
        else lines.push(W['src.stoppedLimit'](name), shown());
      } else if (s.state === 'cant-check') {
        var key = has(REASON_WORDS, s.reason) && s.reason !== 'paused' && s.reason !== 'stopped' ? REASON_WORDS[s.reason] : 'src.unknown';
        if (key === 'src.rateLimited') lines.push(isNum(s.nextTryAt) ? W['src.rateLimited'](name, atPhrase(s.nextTryAt, now)) : W['src.rateLimitedSoon'](name));
        else lines.push(W[key](name));
        if (key === 'src.unreachable' && s.ngrok === true) lines.push(S['src.linkMayBeOff']);
        lines.push(shown());
      } else {
        lines.push(W['src.unknown'](name)); // a state the page does not know: the fallback line (DD168)
      }
      return { amber: true, said: said, lines: lines.filter(function (l) { return typeof l === 'string' && l !== ''; }) };
    }

    // ---- a row (23.E, 23.F) ----
    function flag(text) { return { cls: 'flag', text: text }; }
    function rowOf(r, chain, now, urls, depth) {
      var light = LIGHTS.indexOf(r.light) >= 0 ? r.light : 'amber';
      var isTask = r.kind === 'task';
      var name = str(r.name);
      var tip = null;
      if (light === 'grey') {
        if (isTask) tip = r.why === 'off' ? S['tip.offJob'] : r.why === 'test' ? S['tip.testJob'] : null;
        else if (r.why === 'off') tip = S['tip.offN8n'];
        else if (r.why === 'test') tip = S['tip.testN8n'];
        else if (r.why === null) tip = r.state === 'off' ? S['tip.mainOff'] : r.state === 'test' ? S['tip.mainTest'] : null;
      }
      var meta = [];
      var details = [];
      if (has(ROLE_WORDS, r.role) && ROLE_WORDS[r.role] !== null) meta.push({ cls: 'role', text: S[ROLE_WORDS[r.role]] });
      var run = obj(r.lastRun);
      var timed = run !== null && run.kind === 'time' && isNum(run.at);
      if (isTask) {
        if (timed) meta.push({ cls: 'when', text: when(run.at, now) });
        else if (run !== null && run.kind === 'no-runs') meta.push(flag(S['run.noRuns']));
        if (r.runningNow === true) meta.push(flag(S['run.runningNow']));
        if (['queued', 'already-running', 'condition-not-met', 'stopped', 'missing'].indexOf(r.result) >= 0) details.push(S[RESULT_WORDS[r.result]]);
        else if (r.result === 'failed' && isNum(r.windowsCode)) details.push(W['job.failed'](windowsCode(r.windowsCode)));
        else if (r.result === 'unreadable' && !isNum(r.asOf)) details.push(S['job.cantRead']);
        if (r.note === 'failed' || r.note === 'waiting' || r.note === 'unreadable') details.push(S[NOTE_WORDS[r.note]]);
        if (isNum(r.asOf)) details.push(S['job.cantRead'] + ' ' + W['src.shownAt'](atPhrase(r.asOf, now))); // DD152: each job row says it
      } else {
        var redNoSub = r.state === 'failed' && whole(r.subsFailed) === 0;
        if (timed && r.state === 'failed' && run.failed === false) {
          meta.push(flag(W['run.lastWorked'](whenIn(run.at, now)))); // DD172: a red row whose last run worked
          if (redNoSub) details.push(S['run.failedIn24h']);
        } else if (timed) {
          meta.push({ cls: 'when', text: when(run.at, now) });
        } else if (run !== null && run.kind === 'no-runs') {
          meta.push(flag(S['run.noRuns']));
        } else if (run !== null && run.kind === 'no-saved-successes') {
          meta.push(flag(S['run.noSaved']));
          if (redNoSub) details.push(S['run.failedIn24h']);
        } else if (run !== null && run.kind === 'failed-lately' && isNum(run.at)) {
          meta.push(flag(W['run.failedLately'](whenIn(run.at, now))));
        }
        if (r.runningNow === true) meta.push(flag(S['run.runningNow']));
        if (r.manyFailures === true) meta.push(flag(S['run.manyFailures']));
        if (r.why === 'unpublished' && r.role === 'sub') details.push(S['why.callsFail']);
        else if (r.why === 'unpublished' && r.role === 'error') details.push(S['why.alertsOff']);
        if (whole(r.subCount) > 0) {
          var subLine = [W['sub.count'](whole(r.subCount))];
          if (whole(r.subsFailed) > 0) subLine.push(W['sub.failed'](whole(r.subsFailed)));
          if (whole(r.subsNotPublished) > 0) subLine.push(W['sub.notPublished'](whole(r.subsNotPublished)));
          details.push(subLine.join(' '));
        }
        if (whole(r.unseenCalls) > 0) details.push(W['row.unseen'](whole(r.unseenCalls)));
      }
      var href = isTask ? null : linkOf(r.link, urls);
      var subs = depth >= MAX_DEPTH ? [] : arr(r.subs).filter(obj).map(function (s, i) {
        return rowOf(s, chain + '-' + (isNum(s.key) ? String(Math.floor(Math.abs(s.key))) : 'x' + i), now, urls, depth + 1);
      });
      return {
        chain: chain, name: name, light: light, depth: depth,
        state: { text: S[has(STATE_WORDS, r.state) ? STATE_WORDS[r.state] : WORD_OF_LIGHT[light]], light: light, tip: tip },
        meta: meta, details: details, onPc: isTask, link: href === null ? null : { href: href, label: W['row.openLabel'](name), text: S['row.open'] },
        showLabel: W['row.showSubs'](name), hideLabel: W['row.hideSubs'](name), subs: subs,
      };
    }
    function rowsOf(list, now, urls) {
      return arr(list).filter(obj).map(function (r, i) { return rowOf(r, isNum(r.key) ? String(Math.floor(Math.abs(r.key))) : 'x' + i, now, urls, 0); });
    }

    // ---- a client's part (3.3) ----
    function partOf(c, sources, header, now, urls) {
      var own = sources.filter(function (s) { return s.client === c.id; });
      var notes = [];
      own.forEach(function (s) {
        var name = str(s.name);
        var lines = sourceLinesOf(s, now);
        if (lines) notes.push(lines);
        var at = isNum(s.lastGoodAt) ? atWords(s.lastGoodAt, now) : null;
        if (at !== null && header.at !== null && at !== header.at && !(lines && lines.said)) notes.push({ amber: false, lines: [W['part.lastChecked'](at)] });
        var pace = whole(s.paceNote);
        if (header.pace !== null && pace > header.pace && !(s.state === 'paused' && s.reason === 'stopped')) {
          notes.push({ amber: false, lines: [s.ngrok === true ? W['part.paceNgrok'](name, pace) : W['part.pace'](name, pace)] });
        }
      });
      var live = rowsOf(c.live, now, urls);
      var other = rowsOf(c.other, now, urls);
      var offOrTest = rowsOf(c.offOrTest, now, urls);
      if (notes.length === 0 && live.length + other.length + offOrTest.length === 0) return null; // a part with nothing in it does not show
      var tail = [];
      var anyJob = [c.live, c.other, c.offOrTest].some(function (l) { return arr(l).some(function (r) { return obj(r) && r.kind === 'task'; }); });
      if (anyJob) tail.push(S['part.jobsNote']);
      if (c.note === 'ngrok-warning') tail.push(W['part.ngrokNote'](str(c.name)));
      return { id: CLIENT_ID_RE.test(str(c.id)) ? c.id : '', name: str(c.name), notes: notes, live: live, other: other, offOrTest: offOrTest, tail: tail };
    }

    /** What the panel shows for a snapshot (null: none yet): { head, summary, lines, parts }. */
    function viewOf(snap, now) {
      if (!obj(snap)) return { head: null, summary: [], lines: [S['panel.checking']], parts: [] };
      if (snap.config !== 'ok') {
        var lines = [S['panel.configBroken']];
        if (whole(snap.red) > 0) lines.push(W['panel.configBrokenRed'](whole(snap.red)));
        return { head: null, summary: [], lines: lines, parts: [] };
      }
      var sources = arr(snap.sources).filter(obj);
      var clients = arr(snap.clients).filter(obj);
      var urls = sourceUrls(snap);
      var head = headerOf(sources, now);
      var summary = summaryOf(sources, clients, obj(snap.tasks));
      var parts = clients.map(function (c) { return partOf(c, sources, head, now, urls); }).filter(Boolean);
      var empty = sources.every(function (s) { return s.state === 'ok'; }) &&
        clients.every(function (c) { return arr(c.live).length + arr(c.other).length + arr(c.offOrTest).length === 0; });
      if (empty) summary = summary.filter(function (i) { return i.shape !== 'green'; }); // "No automations to show." says it instead
      return { head: head, summary: summary, lines: empty ? [S['panel.nothing']] : [], parts: parts };
    }

    return { clockOf: clockOf, when: when, whenIn: whenIn, atWords: atWords, atPhrase: atPhrase, viewOf: viewOf };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      createCore: createCore, sameSnapshot: sameSnapshot, acceptMessage: acceptMessage, linkOf: linkOf, sourceUrls: sourceUrls,
      windowsCode: windowsCode, RETRY_MS: RETRY_MS, openRowsFor: openRowsFor, selectionEmpty: selectionEmpty, OPEN_KEY: OPEN_KEY, MAX_OPEN: MAX_OPEN,
      CODE_WORDS: { STATE_WORDS: STATE_WORDS, ROLE_WORDS: ROLE_WORDS, RUN_WORDS: RUN_WORDS, RESULT_WORDS: RESULT_WORDS, NOTE_WORDS: NOTE_WORDS, REASON_WORDS: REASON_WORDS },
    };
    return;
  }

  // ---- the page ----
  var S = window.PB_AUTO_STRINGS;
  var W = window.PB_AUTO_WORDS;
  var core = createCore({ strings: S, words: W, months: window.PB_AUTO_MONTHS });
  var params = new URLSearchParams(window.location.search);
  // The look goes on at once (this script is in the head), so there is no flash of the wrong look.
  document.documentElement.setAttribute('data-theme', params.get('theme') === 'light' ? 'light' : 'dark');
  var pageOrigin = window.location.protocol + '//projectbrain.localhost:' + window.location.port;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SHOW_KEY = 'pb.automations.offOrTest.v1';

  var shown = false;
  var stream = null;
  var retryTimer = null;
  var last = null;
  var els = null;

  // ---- the frame's own storage: open rows by their chain of keys, and the Off or test lists shown, by client id ----
  function loadList(key, re) {
    try {
      var v = JSON.parse(window.localStorage.getItem(key) || '[]');
      return Array.isArray(v) ? v.filter(function (s) { return typeof s === 'string' && re.test(s); }).slice(-500) : [];
    } catch (e) { return []; }
  }
  function saveList(key, list) {
    try { window.localStorage.setItem(key, JSON.stringify(list.slice(-500))); } catch (e) { /* storage refused: the choice lasts until the page reloads */ }
  }
  var shownLists = loadList(SHOW_KEY, CLIENT_ID_RE);
  // DD174: the open rows belong to one helper start, the snapshot's keySet. Until a snapshot with one comes, no saved row is open.
  var openSet = null;
  var openRows = [];
  function loadOpen() {
    try { return JSON.parse(window.localStorage.getItem(OPEN_KEY) || 'null'); } catch (e) { return null; }
  }
  function saveOpen() {
    if (openSet === null) return; // no keySet: the choice lasts until the keySet changes or the page reloads
    try { window.localStorage.setItem(OPEN_KEY, JSON.stringify({ set: openSet, open: openRows.slice(-MAX_OPEN) })); } catch (e) { /* as saveList */ }
  }
  /** A snapshot's keySet that differs from the one in use (the first one too) takes the saved rows again through openRowsFor. */
  function useKeySet(snap) {
    var k = isNum(snap.keySet) ? snap.keySet : null;
    if (k === openSet) return;
    var pick = openRowsFor(loadOpen(), k);
    openSet = pick.set;
    openRows = pick.open;
    if (pick.save) saveOpen();
  }
  function remember(list, key, item, on) {
    var at = list.indexOf(item);
    if (at >= 0) list.splice(at, 1);
    if (on) list.push(item);
    if (key === OPEN_KEY) saveOpen();
    else saveList(key, list);
  }

  // ---- drawing, with textContent only ----
  function el(tag, cls, words) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (typeof words === 'string') e.textContent = words;
    return e;
  }
  function icon(d) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    return svg;
  }
  var CHEVRON = 'M3.5 1.5 L7 5 L3.5 8.5';
  var CROSS = 'M1 1 L9 9 M9 1 L1 9';
  var ARROW = 'M2 8 L8 2 M3.5 2 L8 2 L8 6.5';

  function shape(light) {
    var s = el('span', 'shape ' + light);
    s.setAttribute('aria-hidden', 'true'); // the word beside it says the same (3.4)
    return s;
  }

  function drawRow(v, into) {
    var row = el('div', 'row' + (v.light === 'red' ? ' failed' : '') + (v.light === 'grey' ? ' grey' : '') + (v.subs.length ? ' has-subs' : '') + (v.depth ? ' sub' : ''));
    row.setAttribute('data-level', String(Math.min(v.depth, 3)));
    var discCol = el('span', 'disc-col');
    row.appendChild(discCol);
    row.appendChild(shape(v.light));
    // DD175, the S1 picture: the name, the detail lines, then the status line (the role, the word, the run words and flags) with
    // "Open in n8n" or "On this PC" at its right end. The DOM order is the screen order.
    var main = el('div', 'main-col');
    main.appendChild(el('span', 'nm', v.name));
    v.details.forEach(function (d) { main.appendChild(el('p', 'detail', d)); });
    var meta = el('div', 'meta');
    v.meta.filter(function (m) { return m.cls === 'role'; }).forEach(function (m) { meta.appendChild(el('span', m.cls, m.text)); });
    var word = el('span', 'state ' + v.state.light, v.state.text);
    if (v.state.tip) word.title = v.state.tip;
    meta.appendChild(word);
    v.meta.filter(function (m) { return m.cls !== 'role'; }).forEach(function (m) { meta.appendChild(el('span', m.cls, m.text)); });
    main.appendChild(meta);
    if (v.onPc) {
      meta.appendChild(el('span', 'link-end on-pc', S['job.onPc']));
    } else if (v.link) {
      var line = el('span', 'link-end');
      var a = el('a', 'n8n-link', v.link.text);
      a.href = v.link.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('aria-label', v.link.label);
      a.setAttribute('data-focus', 'link:' + v.chain);
      a.appendChild(icon(ARROW));
      line.appendChild(a);
      meta.appendChild(line);
    }
    row.appendChild(main);
    into.appendChild(row);
    if (!v.subs.length) return;
    var open = openRows.indexOf(v.chain) >= 0;
    var box = el('div', 'subs');
    box.id = 'subs-' + v.chain;
    box.hidden = !open;
    var button = el('button', 'disc');
    button.type = 'button';
    button.setAttribute('aria-controls', box.id);
    button.setAttribute('data-focus', 'disc:' + v.chain);
    button.appendChild(icon(CHEVRON));
    var set = function (on) {
      button.setAttribute('aria-expanded', on ? 'true' : 'false');
      button.setAttribute('aria-label', on ? v.hideLabel : v.showLabel);
      box.hidden = !on;
    };
    set(open);
    var toggle = function () {
      var on = box.hidden;
      set(on);
      if (CHAIN_RE.test(v.chain)) remember(openRows, OPEN_KEY, v.chain, on);
    };
    button.addEventListener('click', toggle);
    row.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('a, button')) return;
      if (!selectionEmpty(window.getSelection ? window.getSelection() : null)) return; // DD180: the click ended a text selection
      toggle();
    });
    discCol.appendChild(button);
    v.subs.forEach(function (s) { drawRow(s, box); });
    into.appendChild(box);
  }

  function drawGroup(part, into, label, count, rows, toggleable) {
    var head = el('div', 'group-label');
    head.appendChild(el('span', 'group-name', label));
    if (count !== null) head.appendChild(el('span', 'count', String(count)));
    var box = el('div', 'rows');
    if (toggleable) {
      box.id = 'off-' + part.id;
      var on = part.id !== '' && shownLists.indexOf(part.id) >= 0;
      var button = el('button', 'toggle');
      button.type = 'button';
      button.setAttribute('aria-controls', box.id);
      button.setAttribute('data-focus', 'show:' + part.id);
      var set = function (show) {
        button.textContent = show ? S['part.hide'] : S['part.show'];
        button.setAttribute('aria-label', show ? S['part.hideLabel'] : S['part.showLabel']);
        button.setAttribute('aria-expanded', show ? 'true' : 'false');
        box.hidden = !show;
      };
      set(on);
      button.addEventListener('click', function () {
        var show = box.hidden;
        set(show);
        if (part.id !== '') remember(shownLists, SHOW_KEY, part.id, show);
      });
      head.appendChild(button);
    }
    rows.forEach(function (r) { drawRow(r, box); });
    into.appendChild(head);
    into.appendChild(box);
  }

  function drawPart(p, into) {
    var part = el('section', 'part');
    part.appendChild(el('h2', 'client-name', p.name));
    p.notes.forEach(function (n) {
      if (!n.amber) { n.lines.forEach(function (l) { part.appendChild(el('p', 'part-line', l)); }); return; }
      var note = el('div', 'source-note');
      note.appendChild(shape('amber'));
      note.appendChild(el('p', null, n.lines.join(' ')));
      part.appendChild(note);
    });
    if (p.live.length + p.other.length + p.offOrTest.length > 0) drawGroup(p, part, S['part.live'], p.live.length, p.live, false);
    if (p.other.length) drawGroup(p, part, S['part.other'], null, p.other, false);
    if (p.offOrTest.length) drawGroup(p, part, S['part.offOrTest'], p.offOrTest.length, p.offOrTest, true);
    p.tail.forEach(function (t) { part.appendChild(el('p', 'part-note', t)); });
    into.appendChild(part);
  }

  /** Draws the last snapshot again, keeping focus, the scroll place, the open rows and Show or Hide (24.6). */
  function redraw() {
    var view = core.viewOf(last, Date.now());
    var active = document.activeElement;
    var focusKey = active && els.content.contains(active) ? active.getAttribute('data-focus') : null;
    var hadFocus = active !== null && els.content.contains(active);
    var top = els.body.scrollTop;
    els.checked.textContent = view.head ? [view.head.lastChecked, view.head.paceWords].filter(Boolean).join(' ') : '';
    els.checked.hidden = els.checked.textContent === '';
    var frag = document.createDocumentFragment();
    if (view.summary.length) {
      var sum = el('div', 'summary');
      view.summary.forEach(function (i) {
        var item = el('p', 'item');
        item.appendChild(shape(i.shape));
        item.appendChild(el('span', null, i.text));
        sum.appendChild(item);
      });
      frag.appendChild(sum);
    }
    view.lines.forEach(function (l) { frag.appendChild(el('p', 'line', l)); });
    view.parts.forEach(function (p) { drawPart(p, frag); });
    els.content.replaceChildren(frag);
    els.body.scrollTop = top;
    if (!hadFocus) return;
    var again = null;
    if (focusKey) {
      els.content.querySelectorAll('[data-focus]').forEach(function (e) { if (again === null && e.getAttribute('data-focus') === focusKey) again = e; });
    }
    (again || els.heading).focus({ preventScroll: true });
  }

  function take(snap) {
    if (!obj(snap) || sameSnapshot(last, snap)) return; // DD167: a new checkedAt alone draws nothing new
    useKeySet(snap); // DD174: before drawing, so a new helper start draws every main row closed
    last = snap;
    if (els) redraw();
  }

  // ---- the status stream (DD167, point 5) ----
  function wanted() { return shown && document.visibilityState === 'visible'; }
  function closeStream() {
    if (stream) { stream.close(); stream = null; }
  }
  function syncStream() {
    if (!wanted()) {
      closeStream();
      if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; }
      return;
    }
    if (stream || retryTimer !== null) return; // never two at a time
    var es = new EventSource('status');
    stream = es;
    es.addEventListener('snapshot', function (e) {
      if (stream !== es) return;
      var snap;
      try { snap = JSON.parse(e.data); } catch (x) { return; }
      take(snap);
    });
    es.addEventListener('error', function () {
      if (stream !== es) return;
      closeStream(); // the panel keeps what it showed (3.5) and opens a new stream itself, 5 s later
      retryTimer = setTimeout(function () { retryTimer = null; syncStream(); }, RETRY_MS);
    });
  }
  document.addEventListener('visibilitychange', syncStream);

  // ---- messages (DD170) ----
  function sendClose() { window.parent.postMessage({ pb: 1, kind: 'close' }, pageOrigin); }
  window.addEventListener('message', function (event) {
    var m = acceptMessage(event, window.parent, pageOrigin);
    if (!m) return;
    if (m.kind === 'theme') { document.documentElement.setAttribute('data-theme', m.theme); return; }
    var was = shown;
    shown = m.on;
    if (shown && !was && els) els.heading.focus({ preventScroll: true }); // on open, focus goes to the panel's heading (3.1)
    syncStream();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    sendClose();
  });

  function start() {
    document.title = S['panel.heading'];
    els = {
      heading: document.getElementById('heading'), close: document.getElementById('close'), checked: document.getElementById('checked'),
      body: document.getElementById('body'), content: document.getElementById('content'),
    };
    els.heading.textContent = S['panel.heading'];
    els.close.setAttribute('aria-label', S['panel.close']);
    els.close.title = S['panel.close'];
    els.close.appendChild(icon(CROSS));
    els.close.addEventListener('click', sendClose);
    redraw();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
