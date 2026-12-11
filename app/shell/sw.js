// The page keeper: a service worker at the fixed link (architecture-v4, 6.6; integrator-v3 change 2; unit test U26).
//
// It is for one moment only: when the helper does not answer. Then a tab opened or restored at the fixed link still shows
// the bar with "Waiting for the helper...", instead of the browser's own "cannot connect" page.
//
// It keeps a copy of the bar's own files and nothing else, ever: no note, no answer from the helper's functions (/api/...),
// nothing from another address (a service worker only ever sees its own address). For the page "/" and the bar's own files it
// asks the helper first and uses its copy only if the helper does not answer, or answers with something other than a good
// 200 (a refusal is never kept). For /api/... and everything else it does nothing at all, so those are never kept.
//
// A helper that accepts the connection and never answers (hung, or another program on the port) gets 3 seconds, no more
// (Tester F1, 7 November 2026). Every question to the helper is cut off after 3 seconds, and the cut-off question is aborted, so
// it does not hang on for a minute. When one question went unanswered, the helper is judged down for 8 seconds, and the bar's
// other files of that load (its scripts, styles, fonts) come from the copies at once instead of each waiting 3 seconds in turn.
// A new page load always asks the helper again, so a helper that is back is found at once (and the pass is handed out again).
(function () {
  'use strict';

  // v2 since the section chooser (architecture-v4 6.8): a new name makes the new worker copy all the files together and drop the old
  // copies, so a kept copy of the old page never runs with the new script while the helper is down.
  var CACHE = 'pb-keeper-v2';
  var ASK_MS = 3000; // how long the helper gets to answer one question; then it is cut off and aborted
  var DOWN_FOR_MS = 8000; // after a question went unanswered: how long the bar's other files come from the copies at once
  // The bar's own files (6.6). "/" and "/index.html" are one page and share one copy.
  var KEEP = [
    '/', '/index.html', '/theme-boot.js', '/shell.js', '/shell.css', '/look.css', '/strings.js',
    '/fonts/michroma-latin-400-normal.woff2', '/fonts/michroma-latin-ext-400-normal.woff2',
    '/fonts/chivo-latin-wght-normal.woff2', '/fonts/chivo-latin-ext-wght-normal.woff2',
    '/fonts/chivo-mono-latin-wght-normal.woff2', '/fonts/chivo-mono-latin-ext-wght-normal.woff2',
    '/icons/favicon.ico', '/favicon.ico',
  ];

  function isKept(pathname) {
    return KEEP.indexOf(pathname) !== -1;
  }

  /** "/" and "/index.html" share one copy. */
  function cacheKey(pathname) {
    return pathname === '/index.html' ? '/' : pathname;
  }

  /** Did the helper really answer? A page load needs a 200 that is HTML; a file needs a 200. Anything else is not kept. */
  function isAnswered(status, contentType, isPageLoad) {
    if (status !== 200) return false;
    if (isPageLoad) return /^text\/html/i.test(String(contentType || ''));
    return true;
  }

  /** Chooses what to show: the helper's answer when it answered, else the copy, else whatever the helper said (or an error). */
  function pickAnswer(helperAnswered, haveCopy) {
    if (helperAnswered) return 'helper';
    return haveCopy ? 'copy' : 'helper-or-error';
  }

  /** Until when is the helper judged down, after a question went unanswered at `now`? */
  function downUntilAfterFailure(now) {
    return now + DOWN_FOR_MS;
  }

  /**
   * Is a file taken from its copy at once, without asking the helper? Only a file that is not a page load, and only while the
   * helper is judged down. A page load always asks again (and a good answer clears the judgement), so a helper that is back is
   * found by the next load, and the pass is handed out again.
   */
  function copyAtOnce(isPageLoad, now, downUntil) {
    return !isPageLoad && now < downUntil;
  }

  if (typeof self === 'undefined' || typeof self.addEventListener !== 'function' || (typeof module !== 'undefined' && module.exports)) {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = {
        CACHE: CACHE, KEEP: KEEP, ASK_MS: ASK_MS, DOWN_FOR_MS: DOWN_FOR_MS, isKept: isKept, cacheKey: cacheKey, isAnswered: isAnswered,
        pickAnswer: pickAnswer, downUntilAfterFailure: downUntilAfterFailure, copyAtOnce: copyAtOnce,
      };
    }
    return;
  }

  var downUntil = 0; // see "judged down" at the top

  function fromCopy(key) {
    return caches.open(CACHE).then(function (c) { return c.match(key); });
  }

  /**
   * One question to the helper, cut off and aborted after ASK_MS. `init` is the request's own settings. Returns the promise of the
   * answer; it fails when the helper does not answer in time (the aborted question ends, so nothing hangs on).
   */
  function askHelper(input, init) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ASK_MS) : null;
    var settings = init || {};
    if (controller) settings.signal = controller.signal;
    var done = function () { if (timer) clearTimeout(timer); };
    return fetch(input, settings).then(function (res) { done(); return res; }, function (err) { done(); throw err; });
  }

  function answer(event, url) {
    var req = event.request;
    var key = cacheKey(url.pathname);
    var pageLoad = req.mode === 'navigate';
    // the helper was judged down a moment ago: a style or script of the same load comes from its copy at once (no waiting 3 more
    // seconds for each); with no copy of it, it is asked after all
    if (copyAtOnce(pageLoad, Date.now(), downUntil)) {
      return fromCopy(key).then(function (c) { return c || ask(event, key, pageLoad); });
    }
    return ask(event, key, pageLoad);
  }

  function ask(event, key, pageLoad) {
    return askHelper(event.request).then(function (res) {
      if (isAnswered(res.status, res.headers.get('content-type'), pageLoad)) {
        downUntil = 0; // it answered: it is up
        var copy = res.clone();
        event.waitUntil(caches.open(CACHE).then(function (c) { return c.put(key, copy); }));
        return res;
      }
      // a refusal or an error page: show the copy if there is one, and never keep what the helper said
      return fromCopy(key).then(function (c) { return c || res; });
    }, function () {
      // it did not answer (nobody there, or it never replied and was cut off): judged down for a while, and the copy is shown
      downUntil = downUntilAfterFailure(Date.now());
      return fromCopy(key).then(function (c) { return c || Response.error(); });
    });
  }

  self.addEventListener('install', function (event) {
    self.skipWaiting();
    var keys = KEEP.filter(function (p) { return p !== '/index.html'; });
    event.waitUntil(caches.open(CACHE).then(function (c) {
      return Promise.all(keys.map(function (p) {
        // each file is asked with the same 3 second limit, so a helper that never answers cannot hold the install for ever
        return askHelper(p, { cache: 'no-store' }).then(function (r) { return isAnswered(r.status, r.headers.get('content-type'), p === '/') ? c.put(p, r) : undefined; }).catch(function () { /* the copy is made on the next visit */ });
      }));
    }));
  });

  self.addEventListener('activate', function (event) {
    event.waitUntil(Promise.all([
      self.clients.claim(),
      caches.keys().then(function (names) {
        return Promise.all(names.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
      }),
    ]));
  });

  self.addEventListener('fetch', function (event) {
    var req = event.request;
    if (req.method !== 'GET') return;
    var url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (!isKept(url.pathname)) return; // /api/... and everything else: not touched, never kept
    event.respondWith(answer(event, url));
  });
})();
