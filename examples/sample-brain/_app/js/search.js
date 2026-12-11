/* Acme Brain - search.js
 * A small fuzzy title scorer and a full-text search with snippets. No library, no DOM.
 * Fuzzy match: the letters of the query must appear in order. Bonus for the start of the title,
 * the start of a word, letters that follow each other, and a whole-word or prefix match.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const isNode = typeof require === 'function' && typeof module === 'object' && module.exports;
  const U = isNode ? require('./util.js') : ACB.util;
  const P = isNode ? require('./parse.js') : ACB.parse;

  const GAP = 0.6; // lost for each skipped letter between two matched letters
  const LEAD = 0.15; // lost for each letter before the first match
  const CONSEC = 6; // gained when a matched letter directly follows the one before it
  const NEG = -1e9;

  function isWordStart(t, i) {
    if (i === 0) return true;
    const p = t[i - 1];
    if (/[\s\-_./()[\]:,;]/.test(p)) return true;
    return p === p.toLowerCase() && t[i] !== t[i].toLowerCase() && t[i] === t[i].toUpperCase();
  }

  /**
   * Fuzzy match `query` against `target`.
   * Returns { score, positions } or null when the letters are not all there in order.
   */
  function fuzzyMatch(query, target) {
    const q = String(query).toLowerCase().replace(/\s+/g, '');
    const m = q.length;
    const n = target.length;
    if (m === 0) return { score: 0, positions: [] };
    if (m > n) return null;
    const t = target.toLowerCase();
    let qi = 0;
    for (let i = 0; i < n && qi < m; i++) if (t[i] === q[qi]) qi++;
    if (qi < m) return null;

    const best = [];
    const from = [];
    for (let i = 0; i < m; i++) {
      best.push(new Float64Array(n).fill(NEG));
      from.push(new Int32Array(n).fill(-1));
    }
    const bonus = new Float64Array(n);
    for (let j = 0; j < n; j++) bonus[j] = j === 0 ? 10 : isWordStart(target, j) ? 7 : 0;

    for (let i = 0; i < m; i++) {
      // carry[j]: best score of query[0..i-1] ending at or before j, minus the gap cost to reach j
      let carry = null;
      let carryIdx = null;
      if (i > 0) {
        carry = new Float64Array(n).fill(NEG);
        carryIdx = new Int32Array(n).fill(-1);
        for (let j = 0; j < n; j++) {
          const here = best[i - 1][j];
          const prevC = j > 0 ? carry[j - 1] - GAP : NEG;
          if (here >= prevC) {
            carry[j] = here;
            carryIdx[j] = here > NEG ? j : -1;
          } else {
            carry[j] = prevC;
            carryIdx[j] = carryIdx[j - 1];
          }
        }
      }
      for (let j = i; j < n; j++) {
        if (t[j] !== q[i]) continue;
        let base;
        let prevJ = -1;
        if (i === 0) {
          base = -Math.min(j, 20) * LEAD;
        } else {
          let c1 = NEG;
          if (j >= 1 && best[i - 1][j - 1] > NEG) c1 = best[i - 1][j - 1] + CONSEC;
          let c2 = NEG;
          if (j >= 2 && carry[j - 2] > NEG) c2 = carry[j - 2] - GAP;
          if (c1 === NEG && c2 === NEG) continue;
          if (c1 >= c2) {
            base = c1;
            prevJ = j - 1;
          } else {
            base = c2;
            prevJ = carryIdx[j - 2];
          }
        }
        best[i][j] = base + 1 + bonus[j];
        from[i][j] = prevJ;
      }
    }
    let bestJ = -1;
    let bestScore = NEG;
    for (let j = 0; j < n; j++) {
      if (best[m - 1][j] > bestScore) {
        bestScore = best[m - 1][j];
        bestJ = j;
      }
    }
    if (bestJ < 0) return null;
    const positions = new Array(m);
    let j = bestJ;
    for (let i = m - 1; i >= 0; i--) {
      positions[i] = j;
      j = from[i][j];
    }
    let score = bestScore - n * 0.05;
    const flat = String(query).toLowerCase().trim().replace(/\s+/g, ' ');
    const tl = t.replace(/\s+/g, ' ');
    if (tl === flat) score += 100;
    else if (tl.startsWith(flat)) score += 40;
    else if (tl.indexOf(flat) >= 0) score += 25;
    return { score, positions };
  }

  /**
   * Fuzzy search over titles and aliases.
   * Returns [{ note, score, positions, text, viaAlias }] best first.
   */
  function searchTitles(store, query, opts) {
    opts = opts || {};
    const limit = opts.limit || 30;
    const q = String(query || '').trim();
    const out = [];
    for (const note of store.notes.values()) {
      if (note.archived && !opts.includeArchived) continue;
      let r = q ? fuzzyMatch(q, note.title) : { score: 0, positions: [] };
      let text = note.title;
      let viaAlias = false;
      if (!r && q) {
        for (const a of note.aliases) {
          const ra = fuzzyMatch(q, a);
          if (ra && (!r || ra.score > r.score)) {
            r = ra;
            text = a;
            viaAlias = true;
          }
        }
        if (r) r = { score: r.score * 0.9, positions: r.positions };
      }
      if (!r) continue;
      out.push({ note, score: r.score, positions: r.positions, text, viaAlias });
    }
    out.sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
    return out.slice(0, limit);
  }

  /** Escape the snippet and wrap every search word in <mark>. Safe to use as HTML. */
  function markHtml(snippet, words) {
    if (!words.length) return U.escapeHtml(snippet);
    const re = new RegExp('(' + words.map(U.escapeRegExp).join('|') + ')', 'gi');
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(snippet)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      out += U.escapeHtml(snippet.slice(last, m.index)) + '<mark>' + U.escapeHtml(m[0]) + '</mark>';
      last = m.index + m[0].length;
    }
    return out + U.escapeHtml(snippet.slice(last));
  }

  /** A short stretch of plain words around the first search word (no markdown marks), with the words marked. */
  function makeSnippet(note, words) {
    const body = note.text.slice(note.bodyStart);
    const re = new RegExp(U.escapeRegExp(words[0]), 'i');
    for (const src of [body, note.description, note.title]) {
      if (!src) continue;
      const m = re.exec(src);
      if (!m) continue;
      // clean up only the line the word is on (a big note stays quick), then look for the word in the clean text
      let a = src.lastIndexOf('\n', m.index) + 1;
      let b = src.indexOf('\n', m.index);
      if (b < 0) b = src.length;
      if (b - a > 1500) {
        a = Math.max(a, m.index - 700);
        b = Math.min(b, m.index + 700);
      }
      const plain = P.plainText(src.slice(a, b));
      const pm = re.exec(plain);
      if (!pm) continue; // the word was only in a link address or a mark: try the next place
      const start = Math.max(0, pm.index - 32);
      const end = Math.min(plain.length, pm.index + 56);
      let s = plain.slice(start, end);
      if (start > 0) s = '…' + s.replace(/^\S*\s/, '');
      if (end < plain.length) s = s.replace(/\s\S*$/, '') + '…';
      return markHtml(s, words);
    }
    return markHtml(P.plainText(note.description || note.title).slice(0, 80), words);
  }

  /**
   * Full-text search. Every word must appear somewhere in the note.
   * Returns [{ note, score, html }] best first. `html` is already escaped.
   */
  function searchText(store, query, opts) {
    opts = opts || {};
    const limit = opts.limit || 30;
    const words = String(query || '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!words.length) return [];
    const out = [];
    for (const note of store.notes.values()) {
      if (note.archived && !opts.includeArchived) continue;
      let ok = true;
      let score = 0;
      for (const w of words) {
        const idx = note.lower.indexOf(w);
        if (idx < 0) {
          ok = false;
          break;
        }
        let count = 0;
        for (let p = idx; p >= 0 && count < 20; p = note.lower.indexOf(w, p + w.length)) count++;
        score += Math.min(count, 10);
        if (note.title.toLowerCase().indexOf(w) >= 0) score += 8;
        if (note.tags.some((t) => t.toLowerCase() === w)) score += 4;
      }
      if (!ok) continue;
      out.push({ note, score, words });
    }
    out.sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));
    return out.slice(0, limit).map((r) => ({ note: r.note, score: r.score, html: makeSnippet(r.note, words) }));
  }

  /** Does a note match for dimming on the map? Words must all be in the title, aliases, tags or type. */
  function quickMatch(note, words) {
    if (!words.length) return true;
    const hay = (note.title + ' ' + note.aliases.join(' ') + ' ' + note.tags.join(' ') + ' ' + note.type + ' ' + note.status).toLowerCase();
    return words.every((w) => hay.indexOf(w) >= 0);
  }

  const api = { fuzzyMatch, searchTitles, searchText, markHtml, quickMatch };
  ACB.search = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
