/* Acme Brain - route.js
 * The address in the browser bar says which page is open and which note is open beside it:
 *   #/map                      the brain map
 *   #/home/note/Sales%20Report the Home page, with the note "Sales Report" open in the side panel
 *   #/map/file/_archived%2F...  an archived note, by its file path (its title may be taken by a live note)
 * Short forms without a page ("#/note/Title") are what links inside notes use. They keep the page that is open.
 * The page only shows notes (view only), so there is no editor and no "new note" box. An address from the editable version
 * (#/map/edit/Title or #/map/new/Title) is read as #/map/note/Title: it opens the note to read, or the "not written yet" panel.
 * format() never writes "edit" or "new".
 * Pure: no DOM. Works in the browser and in Node.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});

  const PAGES = ['map', 'home', 'items', 'health', 'archive'];
  const KINDS = ['note', 'file'];
  /** Kinds an older version of the page wrote. They are read as "note". */
  const OLD_KINDS = ['edit', 'new'];

  function safeDecode(s) {
    try {
      return decodeURIComponent(s);
    } catch (e) {
      return s;
    }
  }

  /** "#/map/note/Sales%20Report" -> { page: "map", kind: "note", arg: "Sales Report" }. Missing parts are null or "". */
  function parse(hash) {
    const raw = String(hash == null ? '' : hash)
      .replace(/^#\/?/, '')
      .replace(/\/+$/, '');
    const parts = raw ? raw.split('/') : [];
    let page = null;
    if (parts.length && PAGES.indexOf(parts[0]) >= 0) page = parts.shift();
    let kind = null;
    let arg = '';
    if (parts.length && (KINDS.indexOf(parts[0]) >= 0 || OLD_KINDS.indexOf(parts[0]) >= 0)) {
      kind = OLD_KINDS.indexOf(parts[0]) >= 0 ? 'note' : parts[0];
      parts.shift();
      arg = safeDecode(parts.join('/'));
      if (!arg.trim()) {
        kind = null;
        arg = '';
      }
    }
    return { page, kind, arg };
  }

  /** The reverse of parse. A missing page becomes "map". Only "note" and "file" are ever written. */
  function format(r) {
    const page = r && r.page && PAGES.indexOf(r.page) >= 0 ? r.page : 'map';
    let out = '#/' + page;
    if (r && r.kind && KINDS.indexOf(r.kind) >= 0 && r.arg) out += '/' + r.kind + '/' + encodeURIComponent(r.arg);
    return out;
  }

  /** Is this the same place? (page, kind and argument all equal) */
  function same(a, b) {
    return (a.page || 'map') === (b.page || 'map') && (a.kind || '') === (b.kind || '') && (a.arg || '') === (b.arg || '');
  }

  const api = { PAGES, KINDS, parse, format, same };
  ACB.route = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
