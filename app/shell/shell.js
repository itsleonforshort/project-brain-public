// The Project Brain page: the bar along the bottom and one frame per section (architecture-v4, 5, 6 and Appendix D).
// Plain JavaScript, no framework, no network except the helper at its own address. Words come from strings.js.
//
// The first part is pure (no page needed), so Node can test it (unit tests U4, U17, U24). The second part draws the page.
// This file never builds markup from text: names and notes are shown with textContent only (PRD criterion on names, E21).
(function () {
  'use strict';

  // ===================================================================================================================
  // Pure parts
  // ===================================================================================================================
  var THEME_KEY = 'pb.theme.v1';
  var HQ_BACKGROUND = '#0d0f1a'; // the office's own background
  var PASS_RELOAD_MS = 30000; // the page may reload itself once (to get the pass, or because its first load had to wait: DD78), at most once in 30 seconds
  // How often the page asks the helper whether it is back. Every wait is 4 seconds or less, so a helper that comes back after any
  // outage is found within the 5 seconds of criterion 87 (QA M4: the design said 5 seconds after a minute, which could go over).
  var ASK_FAST_MS = 2000;
  var ASK_SLOW_MS = 4000;
  // How long the helper gets to answer one question from the page. A helper that accepts the connection and never answers (hung, or
  // another program on the port) must not hold the page for ever with no note (Tester F1, 7 November 2026): after this long the
  // question is cut off and counts as "not answering", so the waiting line shows and the page asks again. Short on purpose: the
  // helper is on this PC and answers in a few milliseconds.
  var ASK_LIMIT_MS = 2000;
  // The freeze check (DD59, DD83 (1); architecture 6.5). The helper sends a `beat` event on the page's stream every 5 seconds. A helper that is
  // frozen keeps the connection open and says nothing, so the stream never fails: the page itself judges the silence. Once a second it looks;
  // a visible tab whose open stream has had its `hello` and has heard nothing for 15 seconds is judged frozen.
  var FREEZE_CHECK_MS = 1000;
  var FREEZE_AFTER_MS = 15000;
  // A look that comes more than this long after the look before it was held back: the tab was hidden, frozen or asleep, and its timers were
  // slowed or held (a timer that was held fires once, late). The page did not see that time, so it does not judge on it.
  var LATE_CHECK_MS = 2500;
  // A long wait (DD88; architecture 6.5). When the helper has not answered for this long, counted from the first question that went
  // unanswered (on the first load too), the note says how to start it, with the words shown after Stop. Longer than a freeze restart
  // (at most 40 seconds) and an ordinary restart.
  var LONG_WAIT_MS = 60000;
  // The Automations panel's slide in and out (design 3.1 and 6.4): the box's transform transition in shell.css takes this long, and the page
  // hides the box only after it. Under prefers-reduced-motion there is no slide, and the box is hidden at once.
  var PANEL_SLIDE_MS = 160;

  // Frame attributes (Appendix D.2). No frame gets allow-downloads, allow-forms, allow-modals or allow-top-navigation.
  var FRAME_ATTRIBUTES = {
    hq: { sandbox: 'allow-scripts allow-same-origin', allow: '' },
    brain: { sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox', allow: 'clipboard-write' },
    placeholder: { sandbox: 'allow-scripts allow-same-origin', allow: '' },
    // The Automations panel (design 6.4): its links open n8n in a new tab, so it may open one; it never writes to the clipboard.
    automations: { sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox', allow: '' },
  };

  function frameAttributes(kind) {
    var a = FRAME_ATTRIBUTES[kind] || FRAME_ATTRIBUTES.placeholder;
    return { sandbox: a.sandbox, allow: a.allow };
  }

  /** Only the exact word "light" gives light. */
  function pickTheme(value) {
    return value === 'light' ? 'light' : 'dark';
  }

  /** The words the page's own address may carry for the HQ (snapshot tool and tests). Everything else is ignored. */
  function hqWordsFromSearch(search) {
    var out = {};
    var p = new URLSearchParams(search || '');
    var hour = p.get('hq.hour');
    if (hour !== null && /^(?:[0-9]|1[0-9]|2[0-3])(?:\.[0-9]{1,3})?$/.test(hour)) out.hour = hour;
    if (p.get('hq.snapshot') === '1') out.snapshot = '1';
    if (p.get('hq.check') === '1') out.check = '1';
    var cam = p.get('hq.cam');
    if (cam !== null && /^-?[0-9]{1,5}(?:\.[0-9]{1,4})?(?:,-?[0-9]{1,5}(?:\.[0-9]{1,4})?){5}$/.test(cam)) out.cam = cam;
    if (p.get('hq.mode') === 'demo') out.mode = 'demo';
    return out;
  }

  /** The HQ frame's address: the helper's address (which starts the HQ in Live, D23) plus the checked words. */
  function hqFrameUrl(base, words) {
    var url = base;
    if (words.mode === 'demo') url = url.replace(/([?&])mode=live(&|$)/, '$1mode=demo$2');
    var extra = [];
    if (words.hour) extra.push('hour=' + words.hour);
    if (words.cam) extra.push('cam=' + words.cam);
    if (words.snapshot) extra.push('snapshot=1');
    if (words.check) extra.push('check=1');
    return extra.length ? url + '&' + extra.join('&') : url;
  }

  /** Puts the look in use into a section's address (the helper's address carries theme=dark where a look applies). */
  function withTheme(url, theme) {
    return String(url).replace(/([?&])theme=(?:dark|light)(&|$)/, '$1theme=' + pickTheme(theme) + '$2');
  }

  /**
   * The Automations panel frame's address (rulings 21.7 (3), DD170): the helper's address for it, with the look in use as theme=, like the
   * other frames. The helper's address has no theme= of its own, so the page adds one; one it already has is changed, never added twice.
   */
  function panelFrameUrl(url, theme) {
    var u = String(url);
    if (/[?&]theme=(?:dark|light)(?:&|$)/.test(u)) return withTheme(u, theme);
    return u + (u.indexOf('?') === -1 ? '?' : '&') + 'theme=' + pickTheme(theme);
  }

  /**
   * What the section chooser lists (architecture-v4 6.8): every section, in order, the one on show among them and marked (current),
   * with a group caption before the first section of each group, never left out. HQ has no group. A row is inGroup (it sits in the
   * box of the caption before it) only while the rows after that caption belong to its group; a row with no group, or of a group
   * whose caption came earlier, sits directly in the list, and its caption is not repeated.
   */
  function chooserItems(sections, shownId) {
    var items = [];
    var seen = Object.create(null);
    var open = null; // the group whose box the rows go into, or null
    for (var i = 0; i < sections.length; i++) {
      var s = sections[i];
      var group = s.group || null;
      if (group !== null && !Object.prototype.hasOwnProperty.call(seen, group)) {
        seen[group] = true;
        open = group;
        items.push({ type: 'caption', text: group });
      } else if (group !== open) {
        open = null;
      }
      items.push({ type: 'name', section: s, current: s.id === shownId, inGroup: open !== null });
    }
    return items;
  }

  /** The name the page shows for a section: the HQ's is the one word shell.hq (PRD D31), every other section's is its own name. */
  function shownName(section, strings) {
    return section.id === 'hq' ? strings['shell.hq'] : section.name;
  }

  /** The helper's built-in Automations row (design 3.2, DD98): it opens the side panel, in either state, and is never a section on show. */
  function isPanelRow(section) {
    return !!section && section.kind === 'automations';
  }

  /** The list without the Automations row. */
  function withoutPanelRow(sections) {
    var out = [];
    for (var i = 0; i < sections.length; i++) { if (!isPanelRow(sections[i])) out.push(sections[i]); }
    return out;
  }

  /** Alt+1 to Alt+9: the digit from the key's code (Digit1 to Digit9), or 0. */
  function sectionDigit(code) {
    var m = /^Digit([1-9])$/.exec(String(code));
    return m ? Number(m[1]) : 0;
  }

  /**
   * Which row of the open list gets focus after a key on a row: Down and Up move one row and stop at the ends, Home and End go to
   * the first and the last row. Left and Right do nothing (the list is a column). Returns the new index, or -1 for no move.
   */
  function arrowTarget(count, index, key) {
    if (count < 1) return -1;
    if (key === 'ArrowDown') return Math.min(count - 1, index + 1);
    if (key === 'ArrowUp') return Math.max(0, index - 1);
    if (key === 'Home') return 0;
    if (key === 'End') return count - 1;
    return -1;
  }

  /**
   * The page's message gate (unit test U24). A message counts only if it comes from the window of one of the page's own frames,
   * with that frame's exact origin, as a plain object with pb === 1 and a known kind, from a kind of frame allowed to send it.
   * Only the HQ and placeholders may send a section key; brains send nothing. Everything else is ignored.
   * The page never passes anything from one frame to another. `frames` is [{ id, kind, origin, window }].
   */
  function acceptMessage(event, frames) {
    var f = null;
    for (var i = 0; i < frames.length; i++) { if (frames[i].window === event.source) { f = frames[i]; break; } }
    if (!f || event.origin !== f.origin) return null;
    var d = event.data;
    if (!d || typeof d !== 'object' || Array.isArray(d) || d.pb !== 1 || typeof d.kind !== 'string') return null;
    if (d.kind === 'key') {
      if (f.kind !== 'hq' && f.kind !== 'placeholder') return null;
      var m = typeof d.combo === 'string' ? /^alt\+([1-9])$/.exec(d.combo) : null;
      return m ? { type: 'key', digit: Number(m[1]), from: f.id } : null;
    }
    return null;
  }

  /**
   * The one message the page takes from the Automations panel (design 3.1, DD118, DD170): { pb: 1, kind: 'close' }, only from the panel
   * frame's own window, with its exact origin, as a plain object with exactly those two keys. Anything else from it is ignored, and the
   * section gate above never sees the panel (it is not one of the section frames). frame is { origin, window }.
   */
  function acceptPanelMessage(event, frame) {
    if (!event || !frame || !frame.window || event.source !== frame.window || event.origin !== frame.origin) return null;
    var d = event.data;
    if (!d || typeof d !== 'object' || Array.isArray(d) || Object.prototype.toString.call(d) !== '[object Object]') return null;
    return Object.keys(d).sort().join(',') === 'kind,pb' && d.pb === 1 && d.kind === 'close' ? { type: 'close' } : null;
  }

  /** May the page reload itself once to get the pass? At most once in 30 seconds. */
  function mayReloadForPass(now, lastReloadAt) {
    return typeof lastReloadAt !== 'number' || !isFinite(lastReloadAt) || now - lastReloadAt >= PASS_RELOAD_MS;
  }

  /** How long to wait before asking the helper again: every 2 seconds, then every 4 seconds after a minute (never more than 4). */
  function retryDelay(downForMs) {
    return downForMs < 60000 ? ASK_FAST_MS : ASK_SLOW_MS;
  }

  /** The wait before a new event stream is made after one was closed for good: 2 seconds the first time, then 4 (never more than 4). */
  function reopenDelay(timesBefore) {
    return timesBefore === 0 ? ASK_FAST_MS : ASK_SLOW_MS;
  }

  /**
   * Which brains' notes moved (phase 2, architecture 3.7 and 5.4). `known` is { id: number }, the numbers the page last knew;
   * `incoming` is { id: number } from the helper's `hello`. A brain counts only if the page knew it before and its number is
   * different now: the page was away (its stream dropped) while that brain's notes changed. The ids come back in the helper's order.
   * A number the page never knew is a starting point, not a change.
   */
  function notesMoved(known, incoming) {
    var ids = [];
    if (!known || !incoming || typeof incoming !== 'object') return ids;
    for (var id in incoming) {
      if (!Object.prototype.hasOwnProperty.call(incoming, id)) continue;
      var n = incoming[id];
      if (typeof n !== 'number' || !isFinite(n)) continue;
      if (Object.prototype.hasOwnProperty.call(known, id) && known[id] !== n) ids.push(id);
    }
    return ids;
  }

  /**
   * What the page shows of one section (architecture 6.7, DD73): its id, kind, name, group, state and address (the address it was
   * made at and the full address of its frame, which holds the entry page and the words the frame is given).
   */
  function sectionKey(s) {
    return [s.id, s.kind, s.name, s.group === undefined ? null : s.group, s.state, s.origin, s.url];
  }

  /**
   * Does the helper's list differ from the one the page shows (DD73)? Same sections in the same order (the order is the chooser's list
   * and the Alt+digit keys), each with the same id, kind, name, group, state and address, and the same yes or no for "the client list
   * has a problem". Then the page shows nothing new. If anything differs the page keeps its list and its frames and only says so.
   */
  function sectionsDiffer(shown, shownProblem, next, nextProblem) {
    if (!!shownProblem !== !!nextProblem || shown.length !== next.length) return true;
    for (var i = 0; i < shown.length; i++) {
      var a = sectionKey(shown[i]);
      var b = sectionKey(next[i]);
      for (var k = 0; k < a.length; k++) { if (a[k] !== b[k]) return true; }
    }
    return false;
  }

  /**
   * Is the Automations row the ONLY difference (rulings 21.7 (1), DD170)? It appeared, went, or changed (its state: ok, or error for a
   * broken file), and every other section and the yes or no for "the client list has a problem" are the same. Then the page takes the
   * new row at once, with no "Press F5" note. Any other difference keeps today's note (DD73).
   */
  function onlyPanelRowDiffers(shown, shownProblem, next, nextProblem) {
    return sectionsDiffer(shown, shownProblem, next, nextProblem) && !sectionsDiffer(withoutPanelRow(shown), shownProblem, withoutPanelRow(next), nextProblem);
  }

  /** The list's Automations row, or null. */
  function panelRowOf(sections) {
    for (var i = 0; i < sections.length; i++) { if (isPanelRow(sections[i])) return sections[i]; }
    return null;
  }

  /**
   * DD176 (rulings 28.6): did the Automations row appear, go, or change (its state, its address, or anything else the page shows of a
   * section)? Then the page follows it on its own, at once, whatever else changed in the list.
   */
  function panelRowChanged(shown, next) {
    var a = panelRowOf(shown);
    var b = panelRowOf(next);
    if (!a || !b) return a !== b;
    return sectionsDiffer([a], false, [b], false);
  }

  /**
   * DD176: the shown list with the new list's Automations row (or none) in place of its own, at the place the row has in the new list
   * (at most the end of the shown list). Every other shown row stays exactly as it is, in its order.
   */
  function withPanelRowOf(shown, next) {
    var out = withoutPanelRow(shown);
    for (var i = 0; i < next.length; i++) {
      if (isPanelRow(next[i])) { out.splice(Math.min(i, out.length), 0, next[i]); break; }
    }
    return out;
  }

  /** The helper's red count (hello.automations.red, the automations event): a whole number of 0 or more, or null when it is not one. */
  function redCount(value) {
    return typeof value === 'number' && isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }

  /**
   * The warning (design 3.2 and 3.4): the triangle and "N failed" only when the red count is above 0 and the list has the Automations row
   * (amber never counts: the helper's number is red only). name is the AUTOMATIONS button's name for screen readers. words holds
   * strings.js's word functions.
   */
  function panelWarning(red, hasRow, words) {
    var n = hasRow ? redCount(red) || 0 : 0;
    return { on: n > 0, count: n > 0 ? words['shell.failedCount'](n) : '', name: words['shell.automationsName'](n) };
  }

  /**
   * The page's freeze rule, pure (unit test U30): it holds no clock and touches no page. Every time is an argument, taken by the caller from
   * performance.now() and never from Date.now(), which jumps when the PC's clock is changed. One watch follows one tab.
   *   hello(now)   the stream's `hello` came: news, and from now on this stream may be judged. Also lets a stream that was judged be judged again.
   *   news(now)    any other event of the stream (`beat`, `notes`, `sections`) is news: the 15 seconds start again.
   *   bye(now)     the helper said it stops: news, and nothing is judged until the next `hello` (the "stopped" line stays).
   *   wake(now)    a sign that the browser woke the page or the tab: the tab turned visible (`visibilitychange`), `resume`, or `pageshow` (with
   *                `persisted` true or false). The 15 seconds start again. Chrome documents no order between these signs, so none is assumed.
   *   lost()       a stream was made, or it broke: nothing is judged until its `hello`. (A stream that dropped has its own route: the browser
   *                tries again by itself, and the page's session poll asks.)
   *   look(now, visible, open)   the look, once a second. Gives true ONCE when the helper is judged frozen: the tab is visible, the stream is
   *                open (readyState 1) and has had its `hello`, no `bye` came, and 15 seconds have passed since the last news. A look that comes
   *                more than 2.5 seconds after the look before it resets the 15 seconds and judges nothing. After a true, nothing is judged
   *                until the next `hello`.
   */
  function createFreezeWatch() {
    var newsAt = null;
    var lookAt = null;
    var helloSeen = false;
    var byeSeen = false;
    var judged = false;
    return {
      hello: function (now) { newsAt = now; helloSeen = true; byeSeen = false; judged = false; },
      news: function (now) { newsAt = now; },
      bye: function (now) { newsAt = now; byeSeen = true; },
      wake: function (now) { newsAt = now; },
      lost: function () { helloSeen = false; },
      look: function (now, visible, open) {
        var late = lookAt !== null && now - lookAt > LATE_CHECK_MS;
        lookAt = now;
        if (late) { newsAt = now; return false; }
        if (!visible || !open || !helloSeen || byeSeen || judged || newsAt === null) return false;
        if (now - newsAt < FREEZE_AFTER_MS) return false;
        judged = true;
        return true;
      },
    };
  }

  /**
   * The line for the right end of the bar: the most important note that applies, or an empty text. One note at a time, in this order:
   * the cookie note, the stopped note, "Waiting for the helper...", the client list changed (DD73), "also open in another tab", and
   * the client list problem (architecture 6.7).
   */
  function pickNote(flags, strings) {
    if (flags.needCookies) return { text: strings['shell.needCookies'], tip: '' };
    if (flags.stopped) return { text: strings['shell.helperStopped'], tip: '' };
    if (flags.waiting) return { text: strings['shell.waiting'], tip: '' };
    if (flags.sectionsChanged) return { text: strings['shell.sectionsChanged'], tip: '' };
    if (flags.otherTab) return { text: strings['shell.otherTab'], tip: '' };
    if (flags.configProblem) return { text: strings['shell.configNote'], tip: strings['shell.configNoteTip'] };
    return { text: '', tip: '' };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      THEME_KEY: THEME_KEY, HQ_BACKGROUND: HQ_BACKGROUND, PASS_RELOAD_MS: PASS_RELOAD_MS, FRAME_ATTRIBUTES: FRAME_ATTRIBUTES,
      frameAttributes: frameAttributes, pickTheme: pickTheme, hqWordsFromSearch: hqWordsFromSearch, hqFrameUrl: hqFrameUrl,
      withTheme: withTheme, chooserItems: chooserItems, shownName: shownName, sectionDigit: sectionDigit, arrowTarget: arrowTarget, acceptMessage: acceptMessage,
      mayReloadForPass: mayReloadForPass, retryDelay: retryDelay, reopenDelay: reopenDelay, pickNote: pickNote, notesMoved: notesMoved,
      sectionKey: sectionKey, sectionsDiffer: sectionsDiffer, createFreezeWatch: createFreezeWatch,
      panelFrameUrl: panelFrameUrl, isPanelRow: isPanelRow, withoutPanelRow: withoutPanelRow, onlyPanelRowDiffers: onlyPanelRowDiffers,
      panelRowChanged: panelRowChanged, withPanelRowOf: withPanelRowOf,
      redCount: redCount, panelWarning: panelWarning, acceptPanelMessage: acceptPanelMessage, PANEL_SLIDE_MS: PANEL_SLIDE_MS,
      ASK_FAST_MS: ASK_FAST_MS, ASK_SLOW_MS: ASK_SLOW_MS, ASK_LIMIT_MS: ASK_LIMIT_MS,
      FREEZE_CHECK_MS: FREEZE_CHECK_MS, FREEZE_AFTER_MS: FREEZE_AFTER_MS, LATE_CHECK_MS: LATE_CHECK_MS, LONG_WAIT_MS: LONG_WAIT_MS,
    };
    return;
  }

  // ===================================================================================================================
  // The page
  // ===================================================================================================================
  var S = window.PB_STRINGS;
  var doc = document;
  var stage = doc.getElementById('stage');
  var namesEl = doc.getElementById('names');
  var noteEl = doc.getElementById('note');
  var themeBtn = doc.getElementById('theme');
  var SVG_NS = 'http://www.w3.org/2000/svg';
  // The section chooser's parts (architecture-v4 6.8). A part the page lacks (a copy of the page from before the chooser) gets a
  // stand-in that is never shown, so the frames and the notes still work, and one error in the console names the missing part.
  var chooserEl = part('chooser');
  var chooserBtn = part('chooser-button');
  var coverEl = part('cover');
  var chooserCurrent = null; // span.current in the button: the name on show
  var chevronPath = null; // the chevron's line: up while the list is closed, down while it is open
  var chooser = { open: false, held: false }; // held: the press on the cover that closed the list is not over yet
  // The Automations side panel (design 3.1, 3.2 and 6.4; DD170): its button in the bar after the chooser, and its box, which holds its one
  // frame. A page without these parts gets stand-ins, as for the chooser. Its words with a number are functions (strings.js, PB_WORDS).
  var W = window.PB_WORDS || {};
  var autoBtn = part('automations-button');
  var panelBox = part('automations-panel');
  var chooserWarn = null; // the triangle on the SECTION button
  var autoWarn = null; // the AUTOMATIONS button's triangle and "N failed"
  var autoCount = null;
  var rowWarn = null; // the Automations row's triangle and "N FAILED" in the chooser's list, while the list holds that row
  var rowCount = null;
  // open: the panel is shown; opener: what gets focus back when it closes; rec: its frame { section, el, loaded }, or null before the first
  // open; red: the helper's red count; hideTimer: the wait for the slide out before the box is hidden
  var panel = { open: false, opener: null, rec: null, red: 0, hideTimer: null };

  var state = {
    frameKey: null,
    startId: null,
    sections: [],
    configProblem: false,
    shownId: null,
    frames: {}, // id -> { section, el, loaded }
    theme: pickTheme(doc.documentElement.getAttribute('data-theme')),
    hqWords: hqWordsFromSearch(location.search),
    notes: {}, // brain id -> the number of its notes copy, as the helper last told this page (architecture 3.7)
  };
  var flags = { waiting: false, stopped: false, otherTab: false, needCookies: false, configProblem: false, sectionsChanged: false };
  // `loaded` becomes true when the first load is done: the sections list is in place and the event stream is open (DD74).
  // `longWaitFrom` and `longWaitTimer` are the long wait's (DD88): the performance.now() of the first unanswered question, and its one timer.
  var helper = { firstFailAt: null, waitTimer: null, pollTimer: null, es: null, reopenTimer: null, reopens: 0, bootTimer: null, loaded: false, longWaitFrom: null, longWaitTimer: null };
  // The freeze rule's state for this tab (DD59, DD83 (1)). Its times come from performance.now(), which does not jump when the PC's clock is changed.
  var freeze = createFreezeWatch();
  function sinceStart() { return performance.now(); }

  // ---- small helpers ----
  function el(tag, className, text) {
    var e = doc.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /**
   * One of the page's parts by its id. If the page has none, a stand-in that is never shown, and one error in the console that names
   * the missing part, so a page that lost a part is not silent (every browser test fails on a console error; QA phase 5b, finding 5).
   */
  function part(id) {
    var found = doc.getElementById(id);
    if (found) return found;
    console.error('Project Brain: the page has no #' + id + ', so a stand-in that is never shown takes its place.');
    return el('div');
  }

  function svg(tag, attrs) {
    var e = doc.createElementNS(SVG_NS, tag);
    for (var k in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]); }
    return e;
  }

  /**
   * One question to the helper. It gets ASK_LIMIT_MS to answer in full (the answer's text included); after that the question is
   * aborted and this fails, the same as when nobody is there. So every caller's "the helper does not answer" path also runs when the
   * helper takes the connection and never replies (Tester F1).
   */
  function getJson(path) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ASK_LIMIT_MS) : null;
    var finish = function () { if (timer) clearTimeout(timer); };
    var init = { headers: { 'X-Project-Brain': '1' }, credentials: 'same-origin', cache: 'no-store' };
    if (controller) init.signal = controller.signal;
    return fetch(path, init).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = JSON.parse(text); } catch (e) { json = null; }
        return { status: res.status, json: json };
      });
    }).then(function (out) { finish(); return out; }, function (err) { finish(); throw err; });
  }

  function sectionById(id) {
    for (var i = 0; i < state.sections.length; i++) { if (state.sections[i].id === id) return state.sections[i]; }
    return null;
  }

  // ---- the quiet line, the switch and the bar ----
  function renderNote() {
    flags.configProblem = state.configProblem;
    var n = pickNote(flags, S);
    noteEl.textContent = n.text;
    if (n.tip) noteEl.setAttribute('title', n.tip); else noteEl.removeAttribute('title');
  }

  function renderThemeButton() {
    var toLight = state.theme === 'dark';
    var label = toLight ? S['shell.toLight'] : S['shell.toDark'];
    themeBtn.setAttribute('aria-label', label);
    themeBtn.setAttribute('title', label);
    while (themeBtn.firstChild) themeBtn.removeChild(themeBtn.firstChild);
    var icon = svg('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' });
    if (toLight) { // a sun
      icon.appendChild(svg('circle', { cx: '8', cy: '8', r: '3' }));
      icon.appendChild(svg('path', { d: 'M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6L13 13M13 3l-1.4 1.4M4.4 11.6L3 13' }));
    } else { // a moon
      icon.appendChild(svg('path', { d: 'M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z' }));
    }
    themeBtn.appendChild(icon);
  }

  // ---- the section chooser (architecture-v4 6.8; PRD D29 and D30) ----
  // The button at the bar's left shows the section on show and opens the list of every section. The list closes on a choice, Esc, a
  // press anywhere outside the chooser, focus that leaves it, Alt+1 to Alt+9, or the tab or the window going to the background.
  // Every close moves focus on purpose (to the button, or into the new frame), so nothing depends on where Chrome puts focus when a
  // focused row is hidden.
  var CHEVRON_UP = 'M1 7L5 3L9 7';
  var CHEVRON_DOWN = 'M1 3L5 7L9 3';

  /** The button's parts, made once: the SECTION caption, the name on show and the drawn chevron. Its words come from strings.js. */
  function buildChooserButton() {
    chooserEl.setAttribute('aria-label', S['shell.navLabel']);
    chooserBtn.setAttribute('title', S['shell.chooserTip']);
    chooserBtn.setAttribute('aria-expanded', 'false');
    chooserCurrent = el('span', 'current');
    chevronPath = svg('path', { d: CHEVRON_UP });
    var icon = svg('svg', { viewBox: '0 0 10 10', 'class': 'chevron', 'aria-hidden': 'true', focusable: 'false' });
    icon.appendChild(chevronPath);
    chooserWarn = el('span', 'warn'); // the failed warning before SECTION (design 3.2), shown by renderWarning
    chooserWarn.setAttribute('aria-hidden', 'true');
    chooserWarn.hidden = true;
    chooserBtn.appendChild(chooserWarn);
    chooserBtn.appendChild(el('span', 'caption-small', S['shell.chooserCaption']));
    chooserBtn.appendChild(doc.createTextNode(' ')); // so a screen reader says the caption and the name as separate words
    chooserBtn.appendChild(chooserCurrent);
    chooserBtn.appendChild(icon);
  }

  /** One row: the problem mark (if any), the name, and YOU ARE HERE (shown only on the row on show), with today's tooltip. */
  function makeRow(s, current) {
    var name = shownName(s, S);
    // DD170: the Automations row opens the panel in either state (ok, or error for a broken file), so it has no mark and no tooltip
    var opensPanel = isPanelRow(s);
    var tip = opensPanel ? '' : s.state === 'error' ? S['shell.tipError'] : s.state === 'notbuilt' ? S['shell.tipNotBuilt'] : '';
    var row = el('button', 'name');
    row.type = 'button';
    row.dataset.id = s.id;
    if (s.state === 'error' && !opensPanel) row.appendChild(el('span', 'mark'));
    row.appendChild(el('span', 'text', name));
    if (opensPanel) { // the triangle and "N FAILED" after its name (design 3.2), shown by renderWarning
      rowWarn = el('span', 'warn');
      rowWarn.setAttribute('aria-hidden', 'true');
      rowCount = el('span', 'row-count');
      row.appendChild(rowWarn);
      row.appendChild(doc.createTextNode(' ')); // so a screen reader says the name and the count as separate words
      row.appendChild(rowCount);
    }
    var here = el('span', 'here', S['shell.youAreHere']);
    here.setAttribute('aria-hidden', 'true');
    row.appendChild(here);
    row.setAttribute('title', name + (tip ? ': ' + tip : ''));
    if (current) row.setAttribute('aria-current', 'page');
    row.addEventListener('click', onRowClick);
    return row;
  }

  /**
   * Draws the list from the sections the page was loaded with, and puts the name on show in the button (textContent only, never
   * markup from text). Each group's rows sit in a box named by its caption, whose id comes from its place, never from its text.
   */
  function drawChooser() {
    rowWarn = null; // the Automations row is made again below, when the list has it
    rowCount = null;
    while (namesEl.firstChild) namesEl.removeChild(namesEl.firstChild);
    var items = chooserItems(state.sections, state.shownId);
    var box = null;
    var groups = 0;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.type === 'caption') {
        groups++;
        var caption = el('div', 'caption', it.text);
        caption.id = 'pb-group-' + groups;
        box = el('div', 'group');
        box.setAttribute('role', 'group');
        box.setAttribute('aria-labelledby', caption.id);
        box.appendChild(caption);
        namesEl.appendChild(box);
        continue;
      }
      if (!it.inGroup) box = null;
      (box || namesEl).appendChild(makeRow(it.section, it.current));
    }
    var shown = sectionById(state.shownId);
    chooserCurrent.textContent = shown ? shownName(shown, S) : '';
    chooserBtn.hidden = false;
    renderPanelButton();
    renderWarning();
  }

  function listRows() { return Array.prototype.slice.call(namesEl.querySelectorAll('.name')); }
  function rowOnShow() { return namesEl.querySelector('.name[aria-current="page"]'); }

  /** Opens the list: the cover shows, the chevron points down, and focus moves to the row of the section on show. */
  function openList() {
    if (chooser.open) return;
    chooser.open = true;
    namesEl.hidden = false;
    coverEl.hidden = false;
    chooserBtn.setAttribute('aria-expanded', 'true');
    chevronPath.setAttribute('d', CHEVRON_DOWN);
    var row = rowOnShow();
    if (row) row.focus();
  }

  /** Closes the list if it is open, and moves focus to the button when asked. While the press that closed it is held, the cover stays. */
  function closeList(focusButton) {
    if (chooser.open) {
      chooser.open = false;
      namesEl.hidden = true;
      if (!chooser.held) coverEl.hidden = true;
      chooserBtn.setAttribute('aria-expanded', 'false');
      chevronPath.setAttribute('d', CHEVRON_UP);
    }
    if (focusButton) chooserBtn.focus();
  }

  /** A row's click chooses its section, whether the list is shown or not (probe P3 and U32 click rows by script). */
  function onRowClick(e) {
    var id = e.currentTarget.dataset.id;
    // The Automations row opens the panel (it never closes it), and the section on show stays (design 3.1). The row goes with the list,
    // so focus comes back to the SECTION button when the panel closes.
    if (isPanelRow(sectionById(id))) { closeList(false); openPanel(chooserBtn); return; }
    if (id === state.shownId) { closeList(true); return; } // the section on show: the list closes and nothing else changes
    activate(id, true);
  }

  chooserBtn.addEventListener('click', function () { if (chooser.open) closeList(true); else openList(); });
  // Up or Down on the button opens the list, or goes to the row on show when it is open (Enter and Space click the button).
  chooserBtn.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!chooser.open) { openList(); return; }
    var row = rowOnShow();
    if (row) row.focus();
  });

  // The clear cover takes every press outside the chooser while the list is open: a press inside a frame is that frame's own, and the
  // page would never see it. The press closes the list and goes no further. The cover holds it until the mouse button is let go, the
  // browser's own events of that press (its click, its context menu) have landed on the cover, and DOUBLE_CLICK_MS have passed since
  // the press began; then it goes. A press on the cover in that time (the second click of a double-click) is taken the same way and
  // starts the wait again, so the office never gets a double-click that puts its camera back to the full view (addendum Y2, C28).
  // 500 ms is Windows' default double-click time (Microsoft Learn, SetDoubleClickTime), and Chromium counts a second press as a
  // double-click only within it (ui/events/event_constants.h, kDoubleClickTimeMs: "These value match the Windows default").
  var DOUBLE_CLICK_MS = 500;
  var pressAt = 0; // when the last press on the cover began, from sinceStart(): performance.now(), which does not jump (WM60)
  var letGoTimer = null; // the wait after that press is let go; the next press on the cover, or endHeldPress, stops it
  function stopLetGoWait() {
    if (letGoTimer) { clearTimeout(letGoTimer); letGoTimer = null; }
  }
  coverEl.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    pressAt = sinceStart();
    stopLetGoWait();
    chooser.held = true;
    closeList(true);
  });
  coverEl.addEventListener('mousedown', function (e) { e.preventDefault(); });
  coverEl.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  function letGo() {
    if (!chooser.held) return;
    stopLetGoWait();
    letGoTimer = setTimeout(function () {
      letGoTimer = null;
      chooser.held = false;
      if (!chooser.open) coverEl.hidden = true;
      if (doc.activeElement === doc.body) chooserBtn.focus();
    }, Math.max(0, pressAt + DOUBLE_CLICK_MS - sinceStart()));
  }
  window.addEventListener('pointerup', letGo, true);
  window.addEventListener('pointercancel', letGo, true);

  // Focus that leaves the chooser for another part of the page (Tab from the last row to the sun) closes the list. Focus that goes into
  // a frame or out of the window blurs the window, which closes it too, and so does the tab going to the background.
  chooserEl.addEventListener('focusout', function (e) {
    if (chooser.open && e.relatedTarget && !chooserEl.contains(e.relatedTarget)) closeList(false);
  });
  window.addEventListener('blur', function () { closeList(false); });
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState !== 'visible') closeList(false); });
  // A press still held on the cover when the window loses focus or the tab goes to the background (Alt+Tab or the Windows key with the
  // mouse button down) may never get its button-up. So it ends here too, and so does the wait after a let-go (addendum Y2): the cover
  // goes if the list is closed, and the hover, the wheel and the next press reach the page again (QA phase 5b, finding 4). Its own
  // listeners, so each close above can still be proved alone.
  function endHeldPress() {
    if (!chooser.held) return;
    stopLetGoWait();
    chooser.held = false;
    if (!chooser.open) coverEl.hidden = true;
  }
  window.addEventListener('blur', endHeldPress);
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState !== 'visible') endHeldPress(); });

  buildChooserButton();
  buildAutomationsButton();

  // ---- frames ----
  function frameRecords() {
    var out = [];
    for (var id in state.frames) { if (Object.prototype.hasOwnProperty.call(state.frames, id)) out.push(state.frames[id]); }
    return out;
  }

  function post(rec, message) {
    // A frame that has not finished loading has no page of its own yet, so the browser would refuse the message (wrong target
    // origin) and write a warning to the console (Tester F2). Its load handler sends "shown" and the look once it has loaded.
    if (!rec.loaded) return;
    try { if (rec.el.contentWindow) rec.el.contentWindow.postMessage(message, rec.section.origin); } catch (e) { /* the frame is gone */ }
  }

  function setShown(rec, shown) {
    rec.el.classList.toggle('hidden', !shown);
    if (shown) { rec.el.removeAttribute('inert'); rec.el.removeAttribute('aria-hidden'); } else { rec.el.setAttribute('inert', ''); rec.el.setAttribute('aria-hidden', 'true'); }
  }

  function notifyShown(rec) { post(rec, { pb: 1, kind: 'shown', shown: rec.section.id === state.shownId }); }
  function notifyTheme(rec) { if (rec.section.kind !== 'hq') post(rec, { pb: 1, kind: 'theme', theme: state.theme }); }
  /**
   * Tells ONE brain's frame that its own notes changed (architecture 5.4): only a brain, only the brain whose notes they are, and
   * nothing but the fixed notice. A frame that has not finished loading is not told: it reads the newest copy when it loads.
   */
  function notifyNotes(id) {
    if (!Object.prototype.hasOwnProperty.call(state.frames, id)) return;
    var rec = state.frames[id];
    if (rec.section.kind === 'brain') post(rec, { pb: 1, kind: 'notes-changed' });
  }

  function frameSrc(section) {
    if (section.kind === 'hq') return hqFrameUrl(section.url, state.hqWords);
    return withTheme(section.url, state.theme);
  }

  function ensureFrame(section) {
    var rec = state.frames[section.id];
    if (rec) return rec;
    var attrs = frameAttributes(section.kind);
    var f = el('iframe', 'frame hidden');
    f.setAttribute('title', shownName(section, S));
    f.dataset.id = section.id;
    f.dataset.kind = section.kind;
    f.setAttribute('sandbox', attrs.sandbox); // before src, so it holds for the first load
    if (attrs.allow) f.setAttribute('allow', attrs.allow);
    f.setAttribute('referrerpolicy', 'origin');
    if (section.kind === 'hq') f.style.backgroundColor = HQ_BACKGROUND; else f.style.colorScheme = state.theme;
    rec = { section: section, el: f, loaded: false };
    state.frames[section.id] = rec;
    setShown(rec, false);
    f.addEventListener('load', function () { rec.loaded = true; notifyShown(rec); notifyTheme(rec); });
    f.src = frameSrc(section);
    stage.appendChild(f);
    return rec;
  }

  function removeAllFrames() {
    closePanel(chooserBtn); // the panel's frame was made with the old frame key too: it goes with the others, and the next open makes a new one
    dropPanelFrame();
    frameRecords().forEach(function (rec) { if (rec.el.parentNode) rec.el.parentNode.removeChild(rec.el); });
    state.frames = {};
  }

  /**
   * Shows a section: make its frame if needed, show it, then hide the old one (so nothing flashes), tell every frame. The list closes
   * and the chooser is drawn again. Focus moves into the new frame when asked; when the list was open and focus did not move into a
   * new frame, it goes back to the button.
   */
  function activate(id, moveFocus) {
    var section = sectionById(id);
    if (!section || isPanelRow(section)) return; // the Automations row is never a section on show: it opens the panel (openPanel)
    var wasOpen = chooser.open;
    closeList(false);
    var rec = ensureFrame(section);
    var previous = state.shownId;
    state.shownId = id;
    setShown(rec, true);
    frameRecords().forEach(function (r) { if (r !== rec) setShown(r, false); });
    frameRecords().forEach(notifyShown);
    doc.title = window.PB_TITLE(shownName(section, S));
    drawChooser();
    if (moveFocus && previous !== id) {
      try { rec.el.focus(); if (rec.el.contentWindow) rec.el.contentWindow.focus(); } catch (e) { /* ignore */ }
    } else if (wasOpen) {
      chooserBtn.focus();
    }
  }

  // ---- the Automations panel (design 3.1, 3.2 and 6.4; DD170) ----
  // Its own frame at the panel's address, in a box at the left, over the section on show and under the bar. The frame is made on the first
  // open and stays loaded while the box is hidden, so the next open is instant. The page tells it shown (with on) and the look; the
  // panel may send one thing, close (acceptPanelMessage).
  function panelRow() {
    for (var i = 0; i < state.sections.length; i++) { if (isPanelRow(state.sections[i])) return state.sections[i]; }
    return null;
  }

  /** The button's parts, made once: the triangle, the word and the count. Its words, and the box's label, come from strings.js. */
  function buildAutomationsButton() {
    autoBtn.setAttribute('title', S['shell.automationsTip']);
    autoBtn.setAttribute('aria-expanded', 'false');
    autoBtn.setAttribute('aria-controls', 'automations-panel');
    autoWarn = el('span', 'warn');
    autoWarn.setAttribute('aria-hidden', 'true');
    autoWarn.hidden = true;
    autoCount = el('span', 'auto-count');
    autoCount.hidden = true;
    autoBtn.appendChild(autoWarn);
    autoBtn.appendChild(el('span', 'auto-word', S['shell.automations']));
    autoBtn.appendChild(autoCount);
    autoBtn.addEventListener('click', function () { togglePanel(autoBtn); });
    panelBox.setAttribute('role', 'region');
    panelBox.setAttribute('aria-label', S['shell.automations']);
  }

  /** The AUTOMATIONS button shows only while the list has the Automations row (design 3.2), and says whether the panel is open. */
  function renderPanelButton() {
    autoBtn.hidden = !panelRow();
    autoBtn.setAttribute('aria-expanded', panel.open ? 'true' : 'false');
  }

  /** The triangle and "N failed" on the AUTOMATIONS button, the SECTION button and the Automations row, from the red count (3.2). */
  function renderWarning() {
    var ready = typeof W['shell.failedCount'] === 'function' && typeof W['shell.automationsName'] === 'function';
    var w = ready ? panelWarning(panel.red, !!panelRow(), W) : { on: false, count: '', name: S['shell.automations'] || '' };
    autoWarn.hidden = !w.on;
    autoCount.hidden = !w.on;
    autoCount.textContent = w.count;
    autoBtn.setAttribute('aria-label', w.name);
    chooserWarn.hidden = !w.on;
    if (rowWarn) { rowWarn.hidden = !w.on; rowCount.hidden = !w.on; rowCount.textContent = w.count; }
  }

  /** A new red count from the helper; null (not a whole count) changes nothing. */
  function takeRed(n) {
    if (n === null || n === panel.red) return;
    panel.red = n;
    renderWarning();
  }

  function notifyPanelShown() { if (panel.rec) post(panel.rec, { pb: 1, kind: 'shown', on: panel.open }); }

  /**
   * The panel's frame, made on the first open (design 3.1 and 6.4): the row's address with theme= (DD170), the sandbox set before the
   * address so it holds for the first load, no allow, the origin as referrer, its title from strings.js. Its load handler sends shown and
   * the look, as for the section frames: nothing is posted to a frame that has not loaded.
   */
  function ensurePanelFrame(row) {
    if (panel.rec) return panel.rec;
    var attrs = frameAttributes('automations');
    var f = el('iframe', 'panel-frame');
    f.setAttribute('title', S['shell.automations']);
    f.dataset.id = row.id;
    f.dataset.kind = row.kind;
    f.setAttribute('sandbox', attrs.sandbox); // before src, so it holds for the first load
    f.setAttribute('referrerpolicy', 'origin');
    f.style.colorScheme = state.theme;
    var rec = { section: row, el: f, loaded: false };
    panel.rec = rec;
    f.addEventListener('load', function () { rec.loaded = true; if (panel.rec === rec) { notifyPanelShown(); notifyTheme(rec); } });
    f.src = panelFrameUrl(row.url, state.theme);
    panelBox.appendChild(f);
    return rec;
  }

  /** Takes the panel's frame away (its row went, its address changed, or a new frame key came); the next open makes a new one. */
  function dropPanelFrame() {
    var rec = panel.rec;
    panel.rec = null;
    if (rec && rec.el.parentNode) rec.el.parentNode.removeChild(rec.el);
  }

  function reducedMotion() {
    try { return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  /** Shows the box and slides it in: the box is laid out at its closed place first, so the slide runs (design 3.1). */
  function showPanelBox() {
    if (panel.hideTimer) { clearTimeout(panel.hideTimer); panel.hideTimer = null; }
    panelBox.hidden = false;
    void panelBox.offsetWidth;
    panelBox.classList.toggle('open', true);
  }

  /** Slides the box out, then hides it: after PANEL_SLIDE_MS, or at once under prefers-reduced-motion, where the style has no slide. */
  function hidePanelBox() {
    panelBox.classList.toggle('open', false);
    if (panel.hideTimer) { clearTimeout(panel.hideTimer); panel.hideTimer = null; }
    if (reducedMotion()) { panelBox.hidden = true; return; }
    panel.hideTimer = setTimeout(function () { panel.hideTimer = null; if (!panel.open) panelBox.hidden = true; }, PANEL_SLIDE_MS);
  }

  /** Focus to an element; into a frame, also into its page (as activate does for a section). */
  function focusInto(target) {
    try { target.focus(); if (target.tagName === 'IFRAME' && target.contentWindow) target.contentWindow.focus(); } catch (e) { /* ignore */ }
  }

  /** Something focus can go back to: still in the page, not the page's body, not hidden, and not a hidden section frame. */
  function canTakeFocus(target) {
    return !!target && target !== doc.body && target.isConnected !== false && !target.hidden && !(target.classList && target.classList.contains('hidden'));
  }

  /** Opens the panel, or moves focus into it when it is open. Focus goes into its frame, and the frame puts it on its heading (3.1). */
  function openPanel(opener) {
    var row = panelRow();
    if (!row) return;
    var rec = ensurePanelFrame(row);
    if (!panel.open) {
      panel.open = true;
      panel.opener = opener || null;
      showPanelBox();
      autoBtn.setAttribute('aria-expanded', 'true');
      notifyPanelShown();
    }
    focusInto(rec.el);
  }

  /**
   * Closes the panel. Focus goes back to what opened it (3.1), or to focusTo when given. One that is gone or hidden gives way to the
   * AUTOMATIONS button, or to the SECTION button when that is hidden too.
   */
  function closePanel(focusTo) {
    if (!panel.open) return;
    panel.open = false;
    var back = focusTo || panel.opener;
    panel.opener = null;
    hidePanelBox();
    autoBtn.setAttribute('aria-expanded', 'false');
    notifyPanelShown();
    if (!canTakeFocus(back)) back = canTakeFocus(autoBtn) ? autoBtn : chooserBtn;
    focusInto(back);
  }

  function togglePanel(opener) {
    if (panel.open) closePanel(); else openPanel(opener);
  }

  /**
   * DD170 (rulings 21.7 (1)) and DD176 (rulings 28.6): the Automations row is taken at once whenever it changed, even while another change
   * waits for F5. `next` is the shown list with the new row in place (withPanelRowOf). Every other row stays the very one the page shows,
   * so each frame keeps its record. The button and the chooser's row follow; an open list keeps
   * focus on the same row. When the row went while the panel was open, the panel closes and focus goes to the SECTION button. A frame whose
   * row went, or whose address changed, is taken away; the next open makes a new one.
   */
  function followPanelRow(next) {
    var kept = [];
    for (var i = 0; i < next.length; i++) kept.push(isPanelRow(next[i]) ? next[i] : sectionById(next[i].id));
    state.sections = kept;
    var after = panelRow();
    if (!after) {
      closePanel(chooserBtn);
      dropPanelFrame();
    } else if (panel.rec && (panel.rec.section.url !== after.url || panel.rec.section.origin !== after.origin)) {
      closePanel();
      dropPanelFrame();
    } else if (panel.rec) {
      panel.rec.section = after;
    }
    var active = doc.activeElement;
    var focusedId = chooser.open && active && active.dataset && namesEl.contains(active) ? active.dataset.id : null;
    drawChooser();
    if (focusedId === null) return;
    var rows = listRows();
    for (var j = 0; j < rows.length; j++) { if (rows[j].dataset.id === focusedId) { rows[j].focus(); return; } }
    var onShow = rowOnShow();
    if (onShow) onShow.focus();
  }

  // ---- theme ----
  function applyTheme(theme) {
    state.theme = pickTheme(theme);
    doc.documentElement.setAttribute('data-theme', state.theme);
    try { window.localStorage.setItem(THEME_KEY, state.theme); } catch (e) { /* the look still changes for this tab */ }
    frameRecords().forEach(function (rec) {
      if (rec.section.kind !== 'hq') rec.el.style.colorScheme = state.theme;
      notifyTheme(rec);
    });
    if (panel.rec) { panel.rec.el.style.colorScheme = state.theme; notifyTheme(panel.rec); } // the panel is told too (DD170)
    renderThemeButton();
  }

  themeBtn.addEventListener('click', function () { applyTheme(state.theme === 'dark' ? 'light' : 'dark'); });

  // ---- keys and messages ----
  /**
   * Alt+digit: the section at that place in the list. The Automations row's place (second, so Alt+2) opens and closes the panel instead
   * (design 3.2); opener is what gets focus back when the panel closes.
   */
  function switchByDigit(digit, opener) {
    var s = state.sections[digit - 1];
    if (!s) return;
    if (isPanelRow(s)) { closeList(false); togglePanel(opener); return; }
    activate(s.id, true);
  }

  doc.addEventListener('keydown', function (e) {
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      var digit = sectionDigit(e.code);
      if (digit) { e.preventDefault(); switchByDigit(digit, chooser.open ? chooserBtn : doc.activeElement); return; }
    }
    if (!chooser.open) {
      // Esc with focus on the page closes the panel (design 3.1); with focus in the panel, the panel's own Esc sends close
      if (e.key === 'Escape' && panel.open && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); closePanel(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); closeList(true); return; }
    // Up, Down, Home and End on a row move between the rows (a caption is not a row, so it is skipped) and stop at the ends
    var rows = listRows();
    var at = rows.indexOf(e.target);
    if (at === -1) return;
    var next = arrowTarget(rows.length, at, e.key);
    if (next >= 0) { e.preventDefault(); rows[next].focus(); }
  });

  window.addEventListener('message', function (event) {
    // the panel's one message, close (design 3.1, DD118), through its own gate: nothing else from the panel is ever taken
    var p = panel.rec;
    if (p && acceptPanelMessage(event, { origin: p.section.origin, window: p.el.contentWindow })) { closePanel(); return; }
    var accepted = acceptMessage(event, frameRecords().map(function (r) {
      return { id: r.section.id, kind: r.section.kind, origin: r.section.origin, window: r.el.contentWindow };
    }));
    if (accepted && accepted.type === 'key') {
      var from = Object.prototype.hasOwnProperty.call(state.frames, accepted.from) ? state.frames[accepted.from].el : null;
      switchByDigit(accepted.digit, from);
    }
  });

  // ---- talking to the helper ----
  /**
   * The long wait (DD88): one timer, started at the first question that went unanswered (markDown, where firstFailAt is set), on the first
   * load too. The time comes from performance.now(), as for the freeze check, never from Date.now(), which jumps when the PC's clock is set:
   * when the timer fires it looks at the time that really passed, and if a little is left (a timer may fire a moment early) it waits for the
   * rest. At 60 seconds the note says how to start the helper: the same flag, and so the same words, as after `bye`. clearWaiting clears it
   * with the waiting line, so a good answer takes both away and no old timer can bring the note back.
   */
  function startLongWait() {
    helper.longWaitFrom = sinceStart();
    if (helper.longWaitTimer) clearTimeout(helper.longWaitTimer);
    helper.longWaitTimer = setTimeout(checkLongWait, LONG_WAIT_MS);
  }

  function checkLongWait() {
    helper.longWaitTimer = null;
    if (helper.longWaitFrom === null) return;
    var left = LONG_WAIT_MS - (sinceStart() - helper.longWaitFrom);
    if (left > 0) { helper.longWaitTimer = setTimeout(checkLongWait, left); return; }
    flags.stopped = true;
    renderNote();
  }

  function clearWaiting() {
    helper.firstFailAt = null;
    helper.longWaitFrom = null;
    if (helper.longWaitTimer) { clearTimeout(helper.longWaitTimer); helper.longWaitTimer = null; }
    if (helper.waitTimer) { clearTimeout(helper.waitTimer); helper.waitTimer = null; }
    if (helper.pollTimer) { clearInterval(helper.pollTimer); helper.pollTimer = null; }
    flags.waiting = false;
    flags.stopped = false;
    renderNote();
  }

  /**
   * The helper does not answer. At the start the line shows at once; later only after 3 seconds without the stream. The first question that
   * goes unanswered also starts the long wait (DD88).
   */
  function markDown(immediate) {
    if (helper.firstFailAt === null) { helper.firstFailAt = Date.now(); startLongWait(); }
    if (immediate) { flags.waiting = true; renderNote(); } else if (!helper.waitTimer && !flags.waiting) {
      helper.waitTimer = setTimeout(function () { helper.waitTimer = null; flags.waiting = true; renderNote(); }, 3000);
    }
    startPoll();
  }

  /**
   * Starts the session poll: the page asks for the session every 4 seconds (ASK_SLOW_MS) until the helper answers. A good answer goes to
   * onHelperBack, and clearWaiting stops the poll. This is the one place that makes it. It is called when the helper stops answering
   * (markDown) and when the session question that follows a helper restart has failed twice (pollSession; second phase 3 sign-off,
   * difference 53). It does nothing before the first load is done (the list in place and the stream open): until then only the first
   * load's own retry (trySession) asks, because a second asker that found the session answering would open the stream before the list is
   * in place (DD57) and would hide the waiting line (DD74). It does nothing when the poll already runs.
   */
  function startPoll() {
    if (helper.loaded && !helper.pollTimer) helper.pollTimer = setInterval(pollSession, ASK_SLOW_MS);
  }

  /**
   * Asks the helper for the session once; a good answer goes to onHelperBack. `attempt` says what a question that gets no answer, or a bad
   * one, leads to. The event stream's `hello` with a new start id asks here with 'first', and nothing else asks for the session until the
   * next `hello` (that `hello` has just stopped the poll: clearWaiting), so a lost question would leave the page with the old list and
   * every open brain not told to look again (Tester phase 3, F2):
   *   'first'    asked once more ASK_FAST_MS later, as DD76 (4) does for the list, with 'second'.
   *   'second'   if that one is lost too, the 4-second poll starts (startPoll) and asks until the helper answers, so the page does not
   *              wait for a `hello` that may be hours away (second phase 3 sign-off, difference 53).
   *   nothing    the poll's own questions: they never start the poll again, it repeats by itself.
   * A good answer to any of them compares the list and tells every open brain once (onHelperBack), and clearWaiting stops the poll.
   */
  function pollSession(attempt) {
    getJson('/api/session').then(function (r) {
      if (r.status === 200 && r.json) { onHelperBack(r.json); return; }
      throw new Error('not ready');
    }).catch(function () {
      if (attempt === 'first') setTimeout(function () { pollSession('second'); }, ASK_FAST_MS); // still down: one more try
      else if (attempt === 'second') startPoll(); // still down: ask every ASK_SLOW_MS until it answers
    });
  }

  /** The helper answered again (after a restart). Open frames keep working because the frame key does not change. */
  function onHelperBack(session) {
    var restarted = session.startId !== state.startId;
    var newKey = session.frameKey !== state.frameKey;
    state.startId = session.startId;
    clearWaiting();
    if (newKey) { // only after Claude made a new install secret: rebuild the frames, HQ first
      state.frameKey = session.frameKey;
      removeAllFrames();
      state.shownId = null;
      loadSections(true);
    } else if (restarted) {
      compareSections();
      // The helper keeps its notes numbers in memory only, so a restart loses them, and a change made while it was away was never
      // seen. Every open brain is told to look again (Acme Brain compares the copies and says nothing when they are the same).
      for (var id in state.frames) { if (Object.prototype.hasOwnProperty.call(state.frames, id)) notifyNotes(id); }
    }
    if (!helper.es || helper.es.readyState === 2) openEvents();
  }

  var sectionsAsk = 0; // each question for the list is numbered, so an answer that arrives after a newer one is not used

  /**
   * Reads the sections list. Gives back true when the list was read, false when it was not.
   * The first load (and a rebuild after a new install secret) makes the list the page shows: it draws the chooser from it and makes the
   * HQ frame. Later (the helper's `sections` news, or the helper's restart) the page does NOT draw the new list: its own policies
   * were fixed when it loaded (its frame-src names exactly the section addresses it knew, its Permissions-Policy the brains that may
   * write to the clipboard), so a section added later could not load in a frame, and a placeholder that became a brain could not copy
   * a note name, until the page loads again. So the list and the frames stay exactly as they are, and the page only says, quietly, that
   * the list changed and F5 shows it (architecture 6.7, DD73). If a later list is the same as the shown one again, the note goes.
   * One exception (DD170, DD176): the Automations row is followed on its own, at once, every time it appeared, went or changed
   * (followPanelRow), and every other shown row is kept; then the rest is compared as above, so the F5 note can show as well. The
   * page's frame-src always names the panel's address (C8, DD164), so a panel that appears later can load.
   */
  function loadSections(rebuild) {
    var mine = ++sectionsAsk;
    return getJson('/api/sections').then(function (r) {
      if (r.status !== 200 || !r.json || !Array.isArray(r.json.sections)) return false;
      var problem = !!r.json.configProblem;
      if (rebuild || !state.shownId) {
        state.sections = r.json.sections;
        state.configProblem = problem;
        flags.sectionsChanged = false;
        renderNote();
        activate(state.shownId && sectionById(state.shownId) ? state.shownId : 'hq', false);
        return true;
      }
      if (mine === sectionsAsk) { // an answer that was overtaken by a newer question says nothing
        // DD176: the Automations row first, on its own; then the F5 note from the rest of the list (DD73)
        if (panelRowChanged(state.sections, r.json.sections)) followPanelRow(withPanelRowOf(state.sections, r.json.sections));
        flags.sectionsChanged = sectionsDiffer(state.sections, state.configProblem, r.json.sections, problem);
        renderNote();
      }
      return true;
    }).catch(function () { return false; /* the next try will do */ });
  }

  /**
   * Reads the list again and compares it with the one the page shows (DD73, DD76 (4)): when the helper's `sections` news comes, each time
   * the event stream connects (every `hello`), and after a helper restart. It never draws. A question that got no answer, or a bad one,
   * is asked once more ASK_FAST_MS later; if that fails too, the next `hello` or `sections` asks again. (The newest answer is the one
   * that counts: loadSections ignores an answer that a newer question overtook.)
   */
  function compareSections() {
    loadSections(false).then(function (read) {
      if (read) return;
      setTimeout(function () { loadSections(false); }, ASK_FAST_MS);
    });
  }

  /**
   * The helper's `hello` carries every brain's number. A brain whose number moved while this page was away (its stream dropped) is
   * told to look again. After a helper restart the numbers start again, so onHelperBack tells every open brain instead.
   */
  function takeNotes(incoming, restarted) {
    var next = {};
    for (var id in incoming) {
      if (Object.prototype.hasOwnProperty.call(incoming, id) && /^[a-z][a-z0-9-]{0,30}$/.test(id) && typeof incoming[id] === 'number' && isFinite(incoming[id])) next[id] = incoming[id];
    }
    var moved = restarted ? [] : notesMoved(state.notes, next);
    state.notes = next;
    moved.forEach(notifyNotes);
  }

  function reopenLater() {
    if (helper.reopenTimer) return;
    var delay = reopenDelay(helper.reopens++);
    helper.reopenTimer = setTimeout(function () { helper.reopenTimer = null; openEvents(); }, delay);
  }

  /** The event stream. A network error retries by itself; an answer other than 200 is final, so a new stream is made later. */
  function openEvents() {
    if (helper.es) { try { helper.es.close(); } catch (e) { /* ignore */ } }
    var es = new EventSource('/api/events');
    helper.es = es;
    freeze.lost(); // a new stream: it is judged only after its own `hello`
    es.addEventListener('hello', function (ev) {
      freeze.hello(sinceStart());
      var d = null;
      try { d = JSON.parse(ev.data); } catch (e) { d = null; }
      helper.reopens = 0;
      clearWaiting();
      var restarted = !!(d && typeof d.startId === 'string' && d.startId !== state.startId);
      if (d && d.notes && typeof d.notes === 'object' && !Array.isArray(d.notes)) takeNotes(d.notes, restarted);
      // The red count rides in hello while it is a number (C8 item 3); a hello without one (no automations.json) means no warning.
      var red = d && d.automations && typeof d.automations === 'object' ? redCount(d.automations.red) : null;
      takeRed(red === null ? 0 : red);
      // Every time the stream connects, the list is read again and compared (DD76 (4)): a `sections` news the helper sent while the
      // stream was down, or between the page's first reading and the stream opening, was never heard. After a helper restart the
      // reading is the one onHelperBack makes, after the session question. That question is asked once more 2 seconds later if it gets
      // no answer (Tester F2), and if the second try fails too the 4-second poll starts and asks until the helper answers (second phase 3
      // sign-off, difference 53): this handler has just stopped the poll (clearWaiting), and the next `hello` may be hours away, so the
      // page does not wait for it. Otherwise the reading is made here. Either way it only compares: it never draws.
      if (restarted) pollSession('first'); else compareSections();
    });
    // The helper's `beat` (every 5 seconds) has no other job: it is news, and it shows the helper is not frozen (DD59, DD83 (1)).
    es.addEventListener('beat', function () { freeze.news(sinceStart()); });
    es.addEventListener('sections', function () { freeze.news(sinceStart()); compareSections(); });
    // One brain's notes copy changed: tell that brain's frame, and no other (criteria 29 and 36a).
    es.addEventListener('notes', function (ev) {
      freeze.news(sinceStart());
      var d = null;
      try { d = JSON.parse(ev.data); } catch (e) { d = null; }
      if (!d || typeof d.id !== 'string' || !/^[a-z][a-z0-9-]{0,30}$/.test(d.id) || typeof d.n !== 'number' || !isFinite(d.n)) return;
      if (Object.prototype.hasOwnProperty.call(state.notes, d.id) && state.notes[d.id] === d.n) return; // already told
      state.notes[d.id] = d.n;
      notifyNotes(d.id);
    });
    // The helper's red count changed (design 6.4): the triangle and "N failed" follow it. A value that is not a whole count is ignored.
    es.addEventListener('automations', function (ev) {
      freeze.news(sinceStart());
      var d = null;
      try { d = JSON.parse(ev.data); } catch (e) { d = null; }
      takeRed(d && typeof d === 'object' ? redCount(d.red) : null);
    });
    es.addEventListener('bye', function () { freeze.bye(sinceStart()); flags.stopped = true; flags.waiting = false; renderNote(); markDown(false); });
    es.onerror = function () {
      freeze.lost(); // the stream dropped: the browser tries again by itself, and nothing is judged until the next `hello`
      markDown(false);
      if (es.readyState !== 2) return; // a network error: the browser tries again by itself
      // closed for good (401, 403, 404, 429). If the pass is gone (cookies cleared), get it again; otherwise a new stream later.
      getJson('/api/session').then(function (r) {
        if (r.status === 401) passMissing(); else reopenLater();
      }).catch(function () { reopenLater(); });
    };
  }

  // ---- the freeze check (DD59, DD83 (1)) ----
  /**
   * Once a second: has the helper gone quiet? A frozen helper keeps the stream open and says nothing, so the stream never fails and the HQ just
   * stands still. When the rule (createFreezeWatch) says frozen: the stream is closed, the waiting line shows at once, and the session poll asks
   * every 4 seconds until the helper answers; a good answer opens a new stream (onHelperBack does so when the stream is closed). Only a visible tab
   * is judged. A tab that was hidden, frozen or asleep is never judged on time it did not see: the look that comes late and the wake-up signs
   * below each start the 15 seconds again.
   */
  function checkFreeze() {
    var es = helper.es;
    var open = !!es && es.readyState === 1;
    if (!freeze.look(sinceStart(), doc.visibilityState === 'visible', open)) return;
    try { es.close(); } catch (e) { /* ignore */ }
    markDown(true);
  }

  // The browser's signs that it woke the page or the tab. Chrome documents no order between them, so each one alone starts the 15 seconds again.
  doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'visible') freeze.wake(sinceStart()); });
  doc.addEventListener('resume', function () { freeze.wake(sinceStart()); });
  window.addEventListener('pageshow', function () { freeze.wake(sinceStart()); });

  // ---- the page keeper ----
  function registerKeeper() {
    if (!('serviceWorker' in navigator)) return;
    try { navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(function () { /* the page works without it */ }); } catch (e) { /* ignore */ }
  }

  // ---- another tab? ----
  function watchOtherTabs() {
    if (typeof BroadcastChannel === 'undefined') return;
    var me = Math.random().toString(36).slice(2);
    var ch = new BroadcastChannel('project-brain');
    var openedAt = Date.now();
    ch.onmessage = function (m) {
      var d = m.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'hello' && d.id !== me) ch.postMessage({ type: 'here', to: d.id });
      if (d.type === 'here' && d.to === me && Date.now() - openedAt < 500) { flags.otherTab = true; renderNote(); }
    };
    ch.postMessage({ type: 'hello', id: me });
  }

  // ---- the first load ----
  // When the pass is missing, or when the first load had to wait for the helper (DD78), the page reloads itself once, at most once in
  // 30 seconds for either reason. The time of the last reload is kept in the tab's session storage, and also in the tab's name: with
  // cookies blocked the browser blocks storage too, and without the second place the page would reload for ever.
  var RELOAD_KEY = 'pb.passReload';
  function readReloadStamp() {
    try { var v = Number(window.sessionStorage.getItem(RELOAD_KEY)); if (isFinite(v) && v > 0) return v; } catch (e) { /* blocked */ }
    var m = /(?:^|;)pb\.passReload=(\d+)/.exec(window.name || '');
    return m ? Number(m[1]) : null;
  }
  function writeReloadStamp(t) {
    try { window.sessionStorage.setItem(RELOAD_KEY, String(t)); } catch (e) { /* blocked */ }
    window.name = 'pb.passReload=' + t;
  }

  /**
   * Reloads the page, if it may: at most once in 30 seconds, whatever the reason. Gives true when it reloaded. A reload is a normal page
   * load, which the page keeper always asks of the helper first: it gets the pass, and the page and its rules come from the helper.
   */
  function reloadOnce() {
    if (!mayReloadForPass(Date.now(), readReloadStamp())) return false;
    writeReloadStamp(Date.now());
    window.location.reload();
    return true;
  }

  function passMissing() {
    if (reloadOnce()) return;
    flags.needCookies = true;
    renderNote();
  }

  // DD78: becomes true when the FIRST question for the session of the first load got no answer (nobody there, cut off after ASK_LIMIT_MS, or an
  // answer that was neither 200 nor 401). The page may then have come from the page keeper's copy, which carries the page rules of the last
  // good load (its frame-src names the sections of that time, its Permissions-Policy the brains that could then copy), not of the current
  // list. A first load whose first session question was answered never sets it: the helper was there when the page was asked for, so the
  // page came from the helper. That holds even if its list question fails (DD57, E35 (c)) and a later session question fails too (Tester
  // phase 3, F3): once the session has been answered in this load, `sessionAnswered` keeps the flag from being set.
  var sessionWasMissed = false;
  var sessionAnswered = false; // some session question of this first load got a good answer (200, with a frame key)

  function boot() {
    renderThemeButton();
    renderNote();
    registerKeeper();
    watchOtherTabs();
    setInterval(checkFreeze, FREEZE_CHECK_MS); // once a second, for as long as the page is open; it judges nothing while there is no stream
    trySession();
  }

  function trySession() {
    getJson('/api/session').then(function (r) {
      if (r.status === 401) { passMissing(); return; }
      if (r.status !== 200 || !r.json || typeof r.json.frameKey !== 'string') throw new Error('not ready');
      sessionAnswered = true;
      // DD78: the helper answers now, but this page's first session question went unanswered, so it may be the page keeper's copy with
      // the rules of an older list. Reload once instead of going on, and draw nothing before: the reloaded page and its rules come from
      // the helper. Within 30 seconds of another reload (the pass reload's own limit) the page goes on as before.
      if (sessionWasMissed && reloadOnce()) return;
      state.frameKey = r.json.frameKey;
      state.startId = r.json.startId;
      // An answered session alone does not end the waiting line (DD74): only the list in place does. So nothing is cleared here.
      return loadSections(true).then(function (loaded) {
        // The session answered but the list did not (it was cut off after ASK_LIMIT_MS, or came back wrong): not ready. Say so and
        // ask again, as for a helper that does not answer. Without this the page would stay empty with no note. The line that shows
        // stays until the list is in place, so it does not go off and on between tries.
        if (!loaded) throw new Error('sections not ready');
        clearWaiting();
        openEvents();
        helper.loaded = true; // the first load is done: now the 4-second session poll may start (markDown)
      });
    }).catch(function () {
      if (!sessionAnswered) sessionWasMissed = true; // no session question has been answered yet in this load, and this one was not (DD78)
      markDown(true);
      var failedFor = Date.now() - (helper.firstFailAt || Date.now());
      helper.bootTimer = setTimeout(trySession, retryDelay(failedFor));
    });
  }

  boot();
})();
