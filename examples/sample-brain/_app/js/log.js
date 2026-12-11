/* Acme Brain - log.js
 * A tiny in-app log: the last 200 lines, kept in memory and written to the console.
 * It never holds note content: only what happened, which path, and the error name.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const MAX = 200;
  const lines = [];
  const listeners = [];

  function push(level, msg, extra) {
    const entry = {
      time: new Date().toTimeString().slice(0, 8),
      level,
      msg: String(msg),
      extra: extra === undefined ? '' : String(extra),
    };
    lines.push(entry);
    if (lines.length > MAX) lines.shift();
    try {
      const fn = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';
      if (root.console && root.console[fn]) root.console[fn]('[Acme Brain] ' + entry.msg + (entry.extra ? ' - ' + entry.extra : ''));
    } catch (e) {
      /* console is not available; nothing to do */
    }
    listeners.forEach((fn) => {
      try {
        fn(entry);
      } catch (e) {
        /* a listener must never break logging */
      }
    });
  }

  const log = {
    info: (m, x) => push('info', m, x),
    warn: (m, x) => push('warn', m, x),
    error: (m, x) => push('error', m, x),
    lines: () => lines.slice(),
    text: () => lines.map((l) => l.time + ' ' + l.level.toUpperCase() + ' ' + l.msg + (l.extra ? ' - ' + l.extra : '')).join('\n'),
    onLine: (fn) => listeners.push(fn),
  };

  ACB.log = log;
  if (typeof module === 'object' && module.exports) module.exports = log;
})(typeof window !== 'undefined' ? window : globalThis);
