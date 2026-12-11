/* Acme Brain - theme-boot.js
 * Runs first, before anything is drawn, so the saved theme is on the page from the first frame (no flash).
 * It is a file and not an inline script because the page's security policy does not allow inline scripts.
 */
(function () {
  'use strict';
  var theme = 'dark';
  try {
    var saved = JSON.parse(window.localStorage.getItem('acmebrain.ui.v1') || 'null');
    if (saved && saved.theme === 'light') theme = 'light';
  } catch (e) {
    /* storage is blocked: the dark theme is the default */
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
