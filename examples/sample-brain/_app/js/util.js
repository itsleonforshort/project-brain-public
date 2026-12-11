/* Acme Brain - util.js
 * Small pure helpers shared by the app, the snapshot builder and the tests.
 * No DOM here. Works in the browser (window.ACB.util) and in Node (module.exports).
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const isNode = typeof require === 'function' && typeof module === 'object' && module.exports;
  const T = isNode ? require('./strings.js') : ACB.T; // the words for dates and for title errors live in strings.js

  /** NFC-normalise, trim, collapse spaces, lower-case. The key used for every title lookup. */
  function normTitle(s) {
    return String(s == null ? '' : s)
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /** 32-bit FNV-1a hash of a string, as 8 hex characters. */
  function hash32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** Hash plus length. Used for the "did the file change on disk" check. */
  function fingerprint(str) {
    return hash32(str) + '.' + str.length.toString(36);
  }

  const pad2 = (n) => String(n).padStart(2, '0');

  /** Local date as YYYY-MM-DD. */
  function todayLocal(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /**
   * Is this WHOLE value a real calendar date, YYYY-MM-DD, and nothing else? 2026-02-30 and 2026-13-01 are not, and neither is a date
   * with more after it ("2026-11-04 moved", "2026-11-04T10:00") or with a space in front. (The date at the start of such a value is
   * still a date: the store takes it with its own pattern, and Health lists the extra text as a problem.)
   */
  function isRealDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso == null ? '' : iso));
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return !isNaN(d.getTime()) && d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }

  /** Whole days between a YYYY-MM-DD date and today (local). Null if the date is not a real date. */
  function daysSince(iso, now) {
    if (!isRealDate(iso)) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
    const then = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    now = now || new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((today - then) / 86400000);
  }

  /** "today", "yesterday", "12 days ago". The words are in strings.js. */
  function agoText(days) {
    if (days == null) return T.ago.never;
    if (days <= 0) return T.ago.today;
    if (days === 1) return T.ago.yesterday;
    if (days < 60) return T.ago.days(days);
    const months = Math.round(days / 30);
    if (months < 24) return T.ago.months(months);
    return T.ago.years(Math.round(days / 365));
  }

  function debounce(fn, ms) {
    let t = null;
    let lastArgs = null;
    const wrapped = function (...args) {
      lastArgs = args;
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        t = null;
        const a = lastArgs;
        lastArgs = null;
        fn.apply(null, a);
      }, ms);
    };
    wrapped.cancel = () => {
      if (t) clearTimeout(t);
      t = null;
      lastArgs = null;
    };
    wrapped.flush = () => {
      if (t) {
        clearTimeout(t);
        t = null;
        const a = lastArgs;
        lastArgs = null;
        if (a) fn.apply(null, a);
      }
    };
    wrapped.pending = () => t !== null;
    return wrapped;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Take the event-handler attributes (onclick, onerror, onload ...) out of the start tags in some HTML text.
   * Only text inside <...> start tags is touched: words, code and links in the note are left exactly as they are.
   * This is a clean-up before DOMPurify, never a replacement for it: it can only REMOVE attributes.
   * It reads tags the way the browser does: quotes, spaces and "/" between attributes, unquoted values, any letter case.
   */
  function stripEventHandlers(html) {
    const src = String(html == null ? '' : html);
    if (!/[\s"'/]on[a-z]/i.test(src)) return src; // nothing that looks like a handler: skip the work
    const n = src.length;
    const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
    let out = '';
    let i = 0;
    while (i < n) {
      const lt = src.indexOf('<', i);
      if (lt < 0) {
        out += src.slice(i);
        break;
      }
      out += src.slice(i, lt);
      if (!/[A-Za-z]/.test(src.charAt(lt + 1))) {
        out += '<'; // a "<" that is not a start tag (for example "a < b")
        i = lt + 1;
        continue;
      }
      let j = lt + 1;
      while (j < n && !isSpace(src[j]) && src[j] !== '/' && src[j] !== '>') j++;
      let tag = src.slice(lt, j);
      while (j < n && src[j] !== '>') {
        if (isSpace(src[j]) || src[j] === '/') {
          tag += src[j];
          j++;
          continue;
        }
        let k = j; // the attribute name
        while (k < n && !isSpace(src[k]) && src[k] !== '/' && src[k] !== '>' && src[k] !== '=') k++;
        if (k === j) k = j + 1; // a stray "=": step over it
        const name = src.slice(j, k);
        let m = k; // an optional value
        while (m < n && isSpace(src[m])) m++;
        let end = k;
        if (src[m] === '=') {
          m++;
          while (m < n && isSpace(src[m])) m++;
          const q = src[m];
          if (q === '"' || q === "'") {
            const close = src.indexOf(q, m + 1);
            m = close < 0 ? n : close + 1;
          } else {
            while (m < n && !isSpace(src[m]) && src[m] !== '>') m++;
          }
          end = m;
        }
        if (!/^on/i.test(name)) tag += src.slice(j, end);
        j = end;
      }
      out += tag;
      if (j < n) {
        out += '>';
        j++;
      }
      i = j;
    }
    return out;
  }

  /**
   * The link rule (architecture v3, 3.5; PRD rule 4). Read a link address the way the browser does and say what to do with it:
   * { kind, href }.
   *   app    starts with "#": an address inside the app (#/note/...) or a heading. Kept.
   *   web    starts with http:// or https:// (any letter case). Kept; it opens in a new tab with noopener noreferrer.
   *   mail   starts with mailto:. Kept, the same way.
   *   none   everything else: the address is removed and the words stay as plain text. That is "//host", "\\host", "/\host",
   *          file:, javascript:, data:, vbscript:, relative paths (x.md, ./x, ../x), absolute paths (/C:/x) and every other scheme.
   *          On a page opened from a file, "//host/x" becomes a Windows network path and could make the computer contact another
   *          machine, so no address is trusted unless it is one of the three kinds above.
   * The browser drops tabs and line breaks anywhere in an address and spaces or control characters in front of it, so the check is
   * done on the address with those taken out ("java<tab>script:x" and " //host" cannot slip past).
   */
  function classifyHref(raw) {
    // eslint-disable-next-line no-control-regex
    const href = String(raw == null ? '' : raw).replace(/[\t\n\r]/g, '').replace(/^[\x00-\x20]+/, '');
    if (href.charAt(0) === '#') return { kind: 'app', href };
    if (/^https?:\/\//i.test(href)) return { kind: 'web', href };
    if (/^mailto:/i.test(href)) return { kind: 'mail', href };
    return { kind: 'none', href: '' };
  }

  /* ---------- line endings and BOM ---------- */

  /** "\r\n" if the first line break in the text is CRLF, else "\n". */
  function detectEol(text) {
    const i = text.indexOf('\n');
    if (i > 0 && text.charCodeAt(i - 1) === 13) return '\r\n';
    return '\n';
  }
  function toLF(text) {
    return text.indexOf('\r') === -1 ? text : text.replace(/\r\n?/g, '\n');
  }
  function fromLF(text, eol) {
    return eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
  }
  /** Split a leading byte-order mark off a string. */
  function stripBom(text) {
    if (text.charCodeAt(0) === 0xfeff) return { text: text.slice(1), bom: true };
    return { text, bom: false };
  }

  /* ---------- paths ---------- */

  function fileNameOf(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? path : path.slice(i + 1);
  }
  function dirOf(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i);
  }
  function stripMd(name) {
    return name.replace(/\.md$/i, '');
  }
  function joinPath(dir, name) {
    return dir ? dir + '/' + name : name;
  }

  /* ---------- titles ---------- */

  const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const ILLEGAL_TITLE_CHARS = /[\\/:*?"<>|#^[\]'`]/;

  /**
   * Is this a safe note title (it becomes the file name)?
   * Returns { ok: true } or { ok: false, reason: "plain words" } (the words are in strings.js).
   */
  function checkTitle(title) {
    const t = String(title == null ? '' : title);
    if (!t.trim()) return { ok: false, reason: T.title.empty };
    if (t.length > 120) return { ok: false, reason: T.title.tooLong };
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f]/.test(t)) return { ok: false, reason: T.title.lineBreak };
    const bad = ILLEGAL_TITLE_CHARS.exec(t);
    if (bad) return { ok: false, reason: T.title.badChar(bad[0]) };
    if (/[. ]$/.test(t)) return { ok: false, reason: T.title.endsBad };
    if (/^\s/.test(t)) return { ok: false, reason: T.title.startsSpace };
    if (RESERVED.test(t.trim())) return { ok: false, reason: T.title.reserved };
    return { ok: true };
  }

  /* ---------- storage (never throws) ---------- */

  const storage = {
    get(key, fallback) {
      try {
        const v = root.localStorage.getItem(key);
        return v == null ? fallback : JSON.parse(v);
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        root.localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
    remove(key) {
      try {
        root.localStorage.removeItem(key);
      } catch (e) {
        /* storage is unavailable; nothing to do */
      }
    },
  };

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let uidCounter = 0;
  function uid(prefix) {
    uidCounter += 1;
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + uidCounter.toString(36);
  }

  /* ---------- test mode (only the browser tests use it) ---------- */

  /** Is "name=1" in the address of the page? Always false in Node, so no test hook exists outside a browser test. */
  function urlFlag(name) {
    try {
      return !!(root.location && new RegExp('[?&]' + name + '=1(?:&|$)').test(root.location.search || ''));
    } catch (e) {
      return false;
    }
  }
  /** True only when the page was opened with ?test=1. The test hooks (ACB.debug and the map's debug facts) exist only then. */
  const testMode = urlFlag('test');
  /** True only with ?test=1&meter=1: test mode that still runs the glow speed check (the check is off in plain test mode). */
  const keepMeter = testMode && urlFlag('meter');

  const api = {
    testMode,
    keepMeter,
    normTitle,
    hash32,
    fingerprint,
    todayLocal,
    isRealDate,
    daysSince,
    agoText,
    debounce,
    escapeHtml,
    escapeRegExp,
    stripEventHandlers,
    classifyHref,
    detectEol,
    toLF,
    fromLF,
    stripBom,
    fileNameOf,
    dirOf,
    stripMd,
    joinPath,
    checkTitle,
    storage,
    clamp,
    sleep,
    uid,
  };

  ACB.util = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
