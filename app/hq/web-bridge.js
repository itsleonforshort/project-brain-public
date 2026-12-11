// The HQ's bridge (architecture-v4, 10.2; PRD criterion 84). The copied office was made for an Electron window and asks for
// window.officeAPI. This file gives it the same three functions through the helper, so no copied file changes:
//   setMode(mode)  'live' opens the live news stream and resolves 'live'; anything else closes it and resolves 'demo'
//   onLive(cb)     each snapshot from the helper goes to cb (the office's own applyLive)
//   setOnTop(on)   asks the helper to keep the browser window on top; resolves the new state (false if it could not)
// It also passes Alt+1 to Alt+9 up to the Project Brain page, which switches section.
// It makes requests only to its own address (the live stream and On top). It must load before team.js (web.html does that).
(function () {
  'use strict';

  var pageOrigin = window.location.protocol + '//projectbrain.localhost:' + window.location.port;
  var liveCallback = null;
  var source = null;
  var wantLive = false;
  var retries = 0;

  function closeStream() {
    if (source) { source.close(); source = null; }
  }

  // The news stream. A network error is retried by the browser itself. An answer other than 200 (a refusal, or too many
  // streams) is final, so a new stream is made after a short wait.
  function openStream() {
    closeStream();
    var es = new EventSource('live');
    source = es;
    es.onopen = function () { retries = 0; };
    es.addEventListener('snapshot', function (ev) {
      var snap = null;
      try { snap = JSON.parse(ev.data); } catch (e) { return; }
      if (liveCallback && wantLive) liveCallback(snap);
    });
    es.onerror = function () {
      if (es.readyState === EventSource.CLOSED && wantLive && source === es) {
        var wait = retries++ === 0 ? 2000 : 5000;
        setTimeout(function () { if (wantLive && source === es) openStream(); }, wait);
      }
    };
  }

  window.officeAPI = {
    setMode: function (mode) {
      if (mode === 'live') { wantLive = true; openStream(); return Promise.resolve('live'); }
      wantLive = false;
      closeStream();
      return Promise.resolve('demo');
    },
    onLive: function (cb) {
      liveCallback = cb;
    },
    setOnTop: function (on) {
      return fetch('on-top', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Project-Brain': '1' },
        credentials: 'same-origin',
        body: JSON.stringify({ on: !!on }),
      }).then(function (res) { return res.ok ? res.json() : { on: false }; })
        .then(function (answer) { return !!answer && answer.on === true; })
        .catch(function () { return false; });
    },
  };

  document.addEventListener('keydown', function (e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    var m = /^Digit([1-9])$/.exec(String(e.code));
    if (!m) return;
    e.preventDefault();
    window.parent.postMessage({ pb: 1, kind: 'key', combo: 'alt+' + m[1] }, pageOrigin);
  });
})();
