/* Acme Brain - prefs.js
 * Remembered layout and choices (theme, 3D or 2D, labels, glow, hidden regions, drawer width).
 * Stored in localStorage under one key. Every call is safe: if storage is blocked the app just uses
 * the defaults and keeps working.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const KEY = 'acmebrain.ui.v1';

  const defaults = {
    theme: 'dark',
    view: '3d',
    labels: 'hubs',
    glow: true,
    hidden: [],
    drawerWidth: 0,
    lastNote: '',
    showArchived: false,
    showGhosts: true,
  };

  let data = Object.assign({}, defaults);
  const saved = U.storage.get(KEY, null);
  if (saved && typeof saved === 'object') {
    Object.keys(defaults).forEach((k) => {
      if (saved[k] !== undefined && typeof saved[k] === typeof defaults[k]) data[k] = saved[k];
    });
    if (data.theme !== 'light' && data.theme !== 'dark') data.theme = 'dark';
    if (data.view !== '2d' && data.view !== '3d') data.view = '3d';
    if (['hubs', 'all', 'off'].indexOf(data.labels) < 0) data.labels = 'hubs';
    if (!Array.isArray(data.hidden)) data.hidden = [];
  }

  const persist = U.debounce(() => U.storage.set(KEY, data), 250);
  // a choice made a moment before the page closes or is reloaded must still be kept
  root.addEventListener('pagehide', () => persist.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persist.flush();
  });

  ACB.prefs = {
    get: (k) => data[k],
    set(k, v) {
      data[k] = v;
      persist();
    },
    all: () => Object.assign({}, data),
    reset() {
      data = Object.assign({}, defaults);
      U.storage.remove(KEY);
    },
    defaults,
  };
})(window);
