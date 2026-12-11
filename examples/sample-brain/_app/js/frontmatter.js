/* Acme Brain - frontmatter.js
 * A small, line-based reader for the YAML block at the top of a note, and a writer that changes
 * ONE key in place without touching the rest. No YAML library.
 * All functions work on text with "\n" line endings (the app converts "\r\n" before it gets here).
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});

  const KEY_RE = /^([A-Za-z0-9_][A-Za-z0-9_ .-]*?)\s*:(?:\s+(.*)|\s*)$/;
  const isIndented = (t) => /^\s+\S/.test(t);
  const isDash = (t) => /^\s*-(\s|$)/.test(t);

  /* ---------- reading ---------- */

  function parseScalar(raw) {
    let s = String(raw).trim();
    if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
      return s
        .slice(1, -1)
        .replace(/\\(["\\nt/])/g, (m, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
    }
    if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
      return s.slice(1, -1).replace(/''/g, "'");
    }
    return s;
  }

  /** Split "a, 'b, c', d" on commas that are not inside quotes. */
  function splitInline(s) {
    const out = [];
    let cur = '';
    let q = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        cur += c;
        if (c === q) q = '';
        else if (c === '\\' && q === '"') {
          cur += s[i + 1] || '';
          i++;
        }
      } else if (c === '"' || c === "'") {
        q = c;
        cur += c;
      } else if (c === ',') {
        out.push(cur);
        cur = '';
      } else cur += c;
    }
    out.push(cur);
    return out;
  }

  function parseInlineArray(s) {
    let inner = s.trim();
    if (inner.startsWith('[')) inner = inner.slice(1);
    if (inner.endsWith(']')) inner = inner.slice(0, -1);
    return splitInline(inner)
      .map(parseScalar)
      .filter((x) => x !== '');
  }

  function parseValue(inline, cont) {
    if (inline === '' && cont.length) {
      const items = cont.filter(isDash).map((c) => parseScalar(c.replace(/^\s*-\s?/, '')));
      if (items.length) return items;
      return cont.map((c) => c.trim()).join(' ');
    }
    if (/^[|>][+-]?$/.test(inline)) {
      const lines = cont.map((c) => c.replace(/^\s+/, ''));
      return inline[0] === '|' ? lines.join('\n') : lines.join(' ');
    }
    if (inline.startsWith('[')) {
      let s = inline;
      if (!/\]\s*$/.test(s) && cont.length) s += ' ' + cont.map((c) => c.trim()).join(' ');
      return parseInlineArray(s);
    }
    if (cont.length) return parseScalar([inline].concat(cont.map((c) => c.trim())).join(' '));
    return parseScalar(inline);
  }

  /**
   * Parse the frontmatter at the top of `text`.
   * Returns { has, fm, entries, lines, start, closeAt, end, bodyStart }.
   *   fm        plain object of values (strings or arrays)
   *   entries   [{ key, value, lineStart, lineEnd }]  line numbers inside the block
   *   start     0, closeAt  offset of the closing --- line, end  offset just after it
   *   bodyStart offset where the note body begins (same as end)
   */
  function parse(text) {
    const none = { has: false, fm: {}, entries: [], lines: [], start: 0, closeAt: 0, end: 0, bodyStart: 0 };
    if (text.charCodeAt(0) !== 45) return none;
    const nl0 = text.indexOf('\n');
    if (nl0 < 0 || text.slice(0, nl0).trimEnd() !== '---') return none;

    const lines = [];
    let pos = nl0 + 1;
    let closeAt = -1;
    let end = -1;
    while (pos <= text.length) {
      let nl = text.indexOf('\n', pos);
      const isLast = nl < 0;
      if (isLast) nl = text.length;
      const raw = text.slice(pos, nl);
      const trimmed = raw.trimEnd();
      if (trimmed === '---' || trimmed === '...') {
        closeAt = pos;
        end = isLast ? text.length : nl + 1;
        break;
      }
      lines.push({ start: pos, end: nl, text: raw });
      if (isLast) break;
      pos = nl + 1;
    }
    if (closeAt < 0) return none;

    const entries = [];
    const fm = {};
    for (let i = 0; i < lines.length; ) {
      const L = lines[i].text;
      if (!L.trim() || /^\s*#/.test(L) || /^\s/.test(L)) {
        i++;
        continue;
      }
      const m = KEY_RE.exec(L);
      if (!m) {
        i++;
        continue;
      }
      const key = m[1].trim();
      const inline = (m[2] || '').trim();
      const allowDash = inline === '' || /^[|>][+-]?$/.test(inline);
      const cont = [];
      let j = i + 1;
      let lastContent = i;
      while (j < lines.length) {
        const T = lines[j].text;
        if (T.trim() === '') {
          let k = j + 1;
          while (k < lines.length && lines[k].text.trim() === '') k++;
          if (k < lines.length && (isIndented(lines[k].text) || (allowDash && isDash(lines[k].text)))) {
            j = k;
            continue;
          }
          break;
        }
        if (isIndented(T) || (allowDash && isDash(T))) {
          cont.push(T);
          lastContent = j;
          j++;
          continue;
        }
        break;
      }
      const value = parseValue(inline, cont);
      entries.push({ key, value, lineStart: i, lineEnd: lastContent });
      fm[key] = value;
      i = lastContent + 1;
    }
    return { has: true, fm, entries, lines, start: 0, closeAt, end, bodyStart: end };
  }

  function get(text, key) {
    const p = parse(text);
    return p.has ? p.fm[key] : undefined;
  }

  /** tags: a list, or "a, b c". Leading # removed. */
  function asTags(v) {
    if (v == null || v === '') return [];
    const list = Array.isArray(v) ? v : String(v).split(/[,\s]+/);
    return list.map((x) => String(x).trim().replace(/^#/, '')).filter(Boolean);
  }

  /** aliases: a list, or "a, b". */
  function asAliases(v) {
    if (v == null || v === '') return [];
    const list = Array.isArray(v) ? v : String(v).split(',');
    return list.map((x) => String(x).trim()).filter(Boolean);
  }

  /* ---------- writing ---------- */

  function quote(s) {
    return (
      '"' +
      s
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\t/g, '\\t') +
      '"'
    );
  }

  function formatScalar(raw, inArray) {
    const s = String(raw);
    if (s === '') return '""';
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f]/.test(s)) return quote(s);
    if (/^\s|\s$/.test(s)) return quote(s);
    if (/^[[\]{}>|*&!%@`#,'"]/.test(s)) return quote(s);
    if (/^[-?:](\s|$)/.test(s)) return quote(s);
    if (/:\s|:$|\s#/.test(s)) return quote(s);
    if (inArray && /[,[\]{}]/.test(s)) return quote(s);
    if (/^(true|false|yes|no|on|off|null|~)$/i.test(s)) return quote(s);
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) || /^0x[0-9a-f]+$/i.test(s)) return quote(s);
    return s;
  }

  function formatValue(v) {
    if (Array.isArray(v)) return '[' + v.map((x) => formatScalar(x, true)).join(', ') + ']';
    return formatScalar(v, false);
  }

  /**
   * Set one key. The key line (and any lines that belong to it) is replaced; every other line stays
   * byte-for-byte. If the key is new it is added just before the closing ---.
   * If the text has no frontmatter it is returned unchanged (callers decide what to do about that).
   */
  function setKey(text, key, value) {
    const p = parse(text);
    if (!p.has) return text;
    const line = key + ': ' + formatValue(value);
    let ent = null;
    for (const e of p.entries) if (e.key === key) ent = e; // last one wins, like the parser
    if (ent) {
      const same = Array.isArray(value)
        ? Array.isArray(ent.value) && ent.value.length === value.length && ent.value.every((x, i) => x === String(value[i]))
        : ent.value === String(value);
      if (same) return text;
      const from = p.lines[ent.lineStart].start;
      const to = p.lines[ent.lineEnd].end;
      return text.slice(0, from) + line + text.slice(to);
    }
    return text.slice(0, p.closeAt) + line + '\n' + text.slice(p.closeAt);
  }

  /** Remove one key and the lines that belong to it. */
  function removeKey(text, key) {
    const p = parse(text);
    if (!p.has) return text;
    let ent = null;
    for (const e of p.entries) if (e.key === key) ent = e;
    if (!ent) return text;
    const from = p.lines[ent.lineStart].start;
    let to = p.lines[ent.lineEnd].end;
    if (text[to] === '\n') to += 1;
    return text.slice(0, from) + text.slice(to);
  }

  /** Make a new frontmatter block. `pairs` is an array of [key, value] to keep the order. */
  function build(pairs) {
    const body = pairs
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => k + ': ' + formatValue(v))
      .join('\n');
    return '---\n' + body + '\n---\n';
  }

  const api = {
    parse,
    get,
    setKey,
    removeKey,
    build,
    formatValue,
    parseScalar,
    asTags,
    asAliases,
  };

  ACB.frontmatter = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
