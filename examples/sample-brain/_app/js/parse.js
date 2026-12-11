/* Acme Brain - parse.js
 * Finds [[wikilinks]], "- [ ]" tasks and headings in the text of a note, says which <...> is an HTML tag and which is just
 * text, and turns a line of markdown into plain words.
 * Code (fenced blocks and `inline code`) is masked first, so a link inside code is never a link.
 * All text has "\n" line endings. Offsets always refer to the text that was passed in.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});

  const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
  const INLINE_CODE_RE = /(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;
  const WIKILINK_RE = /\[\[([^[\]|#\n]+)(#[^[\]|\n]*)?(\|[^[\]\n]+)?\]\]/g;
  const TASK_RE = /^((?:\s*>)*\s*)[-*+] \[( |x|X)\] ?(.*)$/;
  const HEADING_RE = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;

  /**
   * Same-length copy of `text` where fenced code and inline code are replaced by spaces.
   * Line breaks are kept, so offsets and line numbers still match the original.
   */
  function maskCode(text) {
    const lines = text.split('\n');
    const out = new Array(lines.length);
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const m = FENCE_RE.exec(line);
      if (inFence) {
        out[i] = ' '.repeat(line.length);
        if (m && m[1][0] === fenceChar && m[1].length >= fenceLen && line.slice(m[0].length).trim() === '') {
          inFence = false;
        }
      } else if (m) {
        inFence = true;
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        out[i] = ' '.repeat(line.length);
      } else if (line.indexOf('`') === -1) {
        out[i] = line;
      } else {
        out[i] = line.replace(INLINE_CODE_RE, (s) => ' '.repeat(s.length));
      }
    }
    return out.join('\n');
  }

  /** Offsets where each line starts, for turning an offset into a line number. */
  function lineStartsOf(text) {
    const starts = [0];
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    return starts;
  }

  function lineOfOffset(starts, offset) {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo; // 0-based line index
  }

  /**
   * Every [[link]] in the body.
   * [{ raw, target, heading, alias, start, end, line (1-based), col (1-based) }]
   */
  function extractLinks(text, fromOffset, masked) {
    const m = masked || maskCode(text);
    const starts = lineStartsOf(text);
    const links = [];
    const re = new RegExp(WIKILINK_RE.source, 'g');
    re.lastIndex = fromOffset || 0;
    let mt;
    while ((mt = re.exec(m)) !== null) {
      const target = mt[1].trim();
      if (!target) continue;
      const line = lineOfOffset(starts, mt.index);
      links.push({
        raw: text.slice(mt.index, mt.index + mt[0].length),
        target,
        heading: mt[2] ? mt[2].slice(1).trim() : '',
        alias: mt[3] ? mt[3].slice(1).trim() : '',
        start: mt.index,
        end: mt.index + mt[0].length,
        line: line + 1,
        col: mt.index - starts[line] + 1,
      });
    }
    return links;
  }

  /**
   * Every task line ("- [ ] text" or "- [x] text"), outside code.
   * [{ line (0-based), done, text, raw, linkTargets[] }]
   */
  function extractTasks(text, fromOffset, masked) {
    const m = masked || maskCode(text);
    const origLines = text.split('\n');
    const maskLines = m.split('\n');
    const starts = lineStartsOf(text);
    const tasks = [];
    for (let i = 0; i < maskLines.length; i++) {
      if (starts[i] < (fromOffset || 0)) continue;
      const mt = TASK_RE.exec(maskLines[i]);
      if (!mt) continue;
      const prefixLen = mt[1].length;
      const orig = origLines[i];
      const afterBox = orig.slice(prefixLen).replace(/^[-*+] \[[ xX]\] ?/, '');
      const targets = [];
      const re = new RegExp(WIKILINK_RE.source, 'g');
      let lm;
      while ((lm = re.exec(maskLines[i])) !== null) {
        const t = lm[1].trim();
        if (t) targets.push(t);
      }
      tasks.push({ line: i, done: mt[2] !== ' ', text: afterBox.trim(), raw: orig, linkTargets: targets });
    }
    return tasks;
  }

  /** Make a heading into an anchor name: "Why we did it" -> "why-we-did-it". */
  function slugify(text) {
    return String(text)
      .normalize('NFC')
      .toLowerCase()
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (s, a, b) => b || a)
      .replace(/[*_`~]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '');
  }

  /** [{ level, text, line (0-based), slug }] outside code. */
  function extractHeadings(text, fromOffset, masked) {
    const m = masked || maskCode(text);
    const starts = lineStartsOf(text);
    const maskLines = m.split('\n');
    const out = [];
    for (let i = 0; i < maskLines.length; i++) {
      if (starts[i] < (fromOffset || 0)) continue;
      const mt = HEADING_RE.exec(maskLines[i]);
      if (!mt) continue;
      out.push({ level: mt[1].length, text: mt[2].trim(), line: i, slug: slugify(mt[2]) });
    }
    return out;
  }

  /**
   * Split a link target the way the resolver needs it.
   * "Folder/My Note.md" -> "My Note"
   */
  function cleanTarget(target) {
    let t = String(target).trim();
    const slash = t.lastIndexOf('/');
    if (slash >= 0) t = t.slice(slash + 1);
    return t.replace(/\.md$/i, '').trim();
  }

  /* ---------- which <...> is an HTML tag, and which is just text (architecture v3, 3.4) ---------- */

  /**
   * The one list of HTML tags a note may use. The reader keeps these (DOMPurify then cleans their attributes). A "<" starts
   * markup in only two cases: it opens an HTML comment ("<!--", which stays hidden), or it is followed by an optional "/", a name
   * from this list (any letter case) and then a space, a line break, "/" or ">". Every other "<...>" is text and shows exactly as
   * typed: <Full Name>, <file name>, and also <script>, <svg>, <video> and <style>. Left alone, the browser would read
   * "<Full Name>" as a tag called "full" and the sanitiser would throw it away, words and all.
   * Every name here is kept by DOMPurify with the settings in markdown.js (the browser test checks that against DOMPurify itself).
   */
  const ALLOWED_TAGS = [
    'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'div', 'dl', 'dt', 'em',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'samp', 'small', 'span',
    'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'var',
  ];
  const ALLOWED_SET = new Set(ALLOWED_TAGS);
  // what may follow a "<": an HTML comment, or an allowed tag (opening or closing, any letter case) then a space, a line break, "/" or ">"
  const MARKUP_AHEAD = '(?:!--|/?(?:' + ALLOWED_TAGS.join('|') + ')(?=[\\s/>]))';
  const NOT_MARKUP_LT = new RegExp('<(?!' + MARKUP_AHEAD + ')', 'gi');
  const STARTS_WITH_MARKUP = new RegExp('^ {0,3}<' + MARKUP_AHEAD, 'i');

  /** Is this name (any letter case) a tag notes may use? */
  function isAllowedTag(name) {
    return ALLOWED_SET.has(String(name).toLowerCase());
  }

  /**
   * In some HTML text, turn the "<" of everything that is not markup (see above) into "&lt;", so it shows as typed. Allowed tags and
   * comments are left exactly as they are. Code spans and code blocks never come here: they are text already.
   */
  function escapeUnknownTags(html) {
    return String(html == null ? '' : html).replace(NOT_MARKUP_LT, '&lt;');
  }

  /** Does this block of HTML text start with something that is NOT markup (so it is a line of words, not an HTML block)? */
  function startsWithUnknownTag(raw) {
    return !STARTS_WITH_MARKUP.test(String(raw == null ? '' : raw));
  }

  /* ---------- clean text for lists and search snippets ---------- */

  const NAMED_ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

  /** One line of markdown as plain words: [[Dana]] -> Dana, **bold** -> bold, table pipes and list marks gone. */
  function plainLine(line) {
    let s = String(line);
    if (/\|/.test(s) && /^[\s|:-]+$/.test(s) && /-/.test(s)) return ''; // a table's "---|---" row
    s = s
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/?([A-Za-z][A-Za-z0-9]*)(?=[\s/>])[^>\n]*>/g, (m, name) => (isAllowedTag(name) ? '' : m)) // allowed html tags: keep the words between them; any other <...> is words and stays
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // a picture shows its description
      .replace(/\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?\|([^\]\n]+)\]\]/g, '$2') // [[Note|shown]] -> shown
      .replace(/\[\[([^\]|#\n]+)#([^\]|\n]*)\]\]/g, '$1 › $2') // [[Note#Part]] -> Note > Part
      .replace(/\[\[([^\]|#\n]+)\]\]/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [words](address) -> words
      .replace(/^\s*(?:>\s*)+/, '') // quote marks
      .replace(/^\s*#{1,6}\s+/, '') // heading marks
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, '') // task box
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''); // list mark
    if (/^\s*\|/.test(s) || (s.match(/\|/g) || []).length >= 2) {
      s = s
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)
        .join(' · '); // table cells, with a dot between
    }
    s = s
      .replace(/`+([^`]+?)`+/g, '$1')
      .replace(/\*\*([^*]+?)\*\*/g, '$1')
      .replace(/__([^_]+?)__/g, '$1')
      .replace(/~~([^~]+?)~~/g, '$1')
      .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, '$1$2')
      .replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, '$1$2')
      .replace(/\*\*|~~/g, '') // a marker cut in half at the edge of a snippet
      .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => NAMED_ENTITIES[m]);
    return s.replace(/\s+/g, ' ').trim();
  }

  /** Markdown (one or more lines) as plain words in one line. */
  function plainText(text) {
    return String(text == null ? '' : text)
      .split('\n')
      .map(plainLine)
      .filter(Boolean)
      .join(' ');
  }

  const api = {
    ALLOWED_TAGS,
    isAllowedTag,
    escapeUnknownTags,
    startsWithUnknownTag,
    plainText,
    plainLine,
    maskCode,
    lineStartsOf,
    lineOfOffset,
    extractLinks,
    extractTasks,
    extractHeadings,
    slugify,
    cleanTarget,
    WIKILINK_SOURCE: WIKILINK_RE.source,
  };

  ACB.parse = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
