// Runs in the page head, before anything is drawn: reads the saved look and sets it on the page, so there is no flash of the
// wrong look (PRD criterion 12b). Only the exact word "light" gives light. Anything else, and any storage error, gives dark
// and never stops the page (unit test U17). The look is saved by the switch in shell.js under the key pb.theme.v1.
(function () {
  'use strict';
  var KEY = 'pb.theme.v1';

  function pickTheme(value) {
    return value === 'light' ? 'light' : 'dark';
  }

  function readTheme(storage) {
    try {
      return pickTheme(storage.getItem(KEY));
    } catch (e) {
      return 'dark';
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { KEY: KEY, pickTheme: pickTheme, readTheme: readTheme };
    return;
  }
  var storage = null;
  try { storage = window.localStorage; } catch (e) { storage = null; }
  document.documentElement.setAttribute('data-theme', readTheme(storage));
})();
