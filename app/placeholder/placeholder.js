// The placeholder page (architecture-v4, 12; architecture-v3, 5.4). It reads four words from its own address (state, name,
// group, theme), shows them with textContent only (never as markup), follows the look by a one-way notice from the Project
// Brain page, and passes section keys (Alt+1 to Alt+9) up to the page. It stores nothing and makes no request.
(function () {
  'use strict';

  /** Cuts a word from the address to a length and removes control characters. */
  function clean(text, max) {
    return String(text === null || text === undefined ? '' : text).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
  }

  /** The four words. state is notbuilt or error (anything else is notbuilt); name at most 60, group at most 20 characters. */
  function readWords(search) {
    var p = new URLSearchParams(search || '');
    return {
      state: p.get('state') === 'error' ? 'error' : 'notbuilt',
      name: clean(p.get('name'), 60),
      group: clean(p.get('group'), 20),
      theme: p.get('theme') === 'light' ? 'light' : 'dark',
    };
  }

  /** The look from a notice, or null. Accepted only from the Project Brain page: its window and its exact origin. */
  function acceptTheme(event, parentWindow, pageOrigin) {
    if (event.source !== parentWindow || event.origin !== pageOrigin) return null;
    var d = event.data;
    if (!d || typeof d !== 'object' || Array.isArray(d) || d.pb !== 1 || d.kind !== 'theme') return null;
    return d.theme === 'light' || d.theme === 'dark' ? d.theme : null;
  }

  /** "alt+1" to "alt+9" for an Alt+digit key press, or null. */
  function keyCombo(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
    var m = /^Digit([1-9])$/.exec(String(e.code));
    return m ? 'alt+' + m[1] : null;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { clean: clean, readWords: readWords, acceptTheme: acceptTheme, keyCombo: keyCombo };
    return;
  }

  var words = readWords(window.location.search);
  // The look goes on at once (this script is in the head), so there is no flash of the wrong look.
  document.documentElement.setAttribute('data-theme', words.theme);
  var S = window.PB_PLACE_STRINGS;
  var pageOrigin = window.location.protocol + '//projectbrain.localhost:' + window.location.port;

  function fill() {
    var small = document.getElementById('small');
    small.textContent = S['place.brand'] + (words.group ? '   ' + words.group : '');
    document.getElementById('big').textContent = words.name;
    document.getElementById('line1').textContent = words.state === 'error' ? S['place.error1'] : S['place.notBuilt1'];
    document.getElementById('line2').textContent = words.state === 'error' ? S['place.error2'] : S['place.notBuilt2'];
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();

  window.addEventListener('message', function (event) {
    var theme = acceptTheme(event, window.parent, pageOrigin);
    if (theme) document.documentElement.setAttribute('data-theme', theme);
  });

  document.addEventListener('keydown', function (e) {
    var combo = keyCombo(e);
    if (!combo) return;
    e.preventDefault();
    window.parent.postMessage({ pb: 1, kind: 'key', combo: combo }, pageOrigin);
  });
})();
