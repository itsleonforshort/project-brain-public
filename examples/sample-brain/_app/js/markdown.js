/* Acme Brain - markdown.js
 * Turns a note body into safe HTML: marked (with [[wikilinks]] and task boxes), then a pass that drops event-handler
 * attributes from the HTML text, then DOMPurify. Nothing leaves this file unsanitised.
 * Nothing is ever loaded from the internet: no pictures, no video or sound, no frames, no background images.
 * A "<...>" in a note that is not a tag notes may use (parse.js lists them) is shown as the plain text it was typed as,
 * so "<Full Name> Orders" is not thrown away as an unknown tag. Only "#" addresses, http(s) and mailto links keep their address
 * (web and mail links open in a new tab); every other link address is removed and its words stay as plain text.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const P = ACB.parse;
  const T = ACB.T;
  const marked = root.marked;
  const DOMPurify = root.DOMPurify;

  let resolver = null; // (target) => { note, via } | null
  let taskCounter = 0;
  let headingSeen = new Map();

  const WIKI_RE = new RegExp('^' + P.WIKILINK_SOURCE);

  const wikilink = {
    name: 'wikilink',
    level: 'inline',
    start(src) {
      const i = src.indexOf('[[');
      return i < 0 ? undefined : i;
    },
    tokenizer(src) {
      const m = WIKI_RE.exec(src);
      if (!m) return undefined;
      const target = m[1].trim();
      if (!target) return undefined;
      return {
        type: 'wikilink',
        raw: m[0],
        target,
        heading: m[2] ? m[2].slice(1).trim() : '',
        alias: m[3] ? m[3].slice(1).trim() : '',
      };
    },
    renderer(tok) {
      const shown = tok.alias || (tok.heading ? tok.target + ' › ' + tok.heading : tok.target);
      const hit = resolver ? resolver(tok.target) : null;
      const esc = U.escapeHtml;
      if (hit && hit.note) {
        const cls = hit.note.archived ? 'wikilink archived' : 'wikilink';
        const tip = hit.note.archived ? ' title="' + esc(T.md.archivedTip) + '"' : '';
        return (
          '<a href="#/note/' + encodeURIComponent(hit.note.title) + '" class="' + cls + '" data-region="' + esc(hit.note.region || '') + '" data-wikilink="' + esc(tok.target) + '"' +
          (tok.heading ? ' data-heading="' + esc(tok.heading) + '"' : '') + tip + '>' + esc(shown) + '</a>'
        );
      }
      // a note that is not written yet: the address opens the "not written yet" panel (no way to create it from the page)
      return (
        '<a href="#/note/' + encodeURIComponent(tok.target) + '" class="wikilink missing" data-wikilink="' + esc(tok.target) +
        '" data-missing="1" title="' + esc(T.md.missingTip) + '">' + esc(shown) + '</a>'
      );
    },
  };

  const baseHtmlBlock = marked.Tokenizer.prototype.html; // marked's own rule for a block of HTML

  /* One marked instance so other code that uses marked is not affected. */
  const md = new marked.Marked({ gfm: true, breaks: false, async: false });
  md.use({
    extensions: [wikilink],
    tokenizer: {
      /**
       * A line that starts with something like <file name> is not a block of HTML (marked would stop reading markdown for the
       * rest of the block). Only tags notes may use start an HTML block. Returning nothing (not false) means "not here".
       */
      html(src) {
        const tok = baseHtmlBlock.call(this, src);
        return tok && P.startsWithUnknownTag(tok.raw) ? undefined : tok;
      },
    },
    renderer: {
      /**
       * Every piece of HTML in a note, a block or one tag inside a line, passes here. A "<...>" that is not a tag notes may use
       * (like <Full Name>) is turned into plain text, so it shows as typed instead of being thrown away by the sanitiser.
       */
      html({ text }) {
        return P.escapeUnknownTags(text);
      },
      // A task box is a styled span with role=checkbox, so no <input> ever reaches the page. The page only shows notes, so every box is
      // display only: it says done or not done, it is not focusable, and a click does nothing.
      checkbox({ checked }) {
        const idx = taskCounter++;
        return '<span class="task-box" role="checkbox" aria-checked="' + (checked ? 'true' : 'false') + '" aria-disabled="true" data-task="' + idx + '"></span> ';
      },
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const plain = this.parser.parseInline(tokens, this.parser.textRenderer);
        let slug = P.slugify(plain) || 'section';
        const n = headingSeen.get(slug) || 0;
        headingSeen.set(slug, n + 1);
        if (n > 0) slug += '-' + (n + 1);
        return '<h' + depth + ' id="h-' + slug + '">' + html + '</h' + depth + '>\n';
      },
      image({ href, text }) {
        if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(href || '')) {
          return '<img src="' + U.escapeHtml(href) + '" alt="' + U.escapeHtml(text || '') + '">';
        }
        return '<span class="img-blocked" title="' + U.escapeHtml(T.md.pictureTip) + '">' + U.escapeHtml(T.md.pictureNotShown) + (text ? ': ' + U.escapeHtml(text) : '') + '</span>';
      },
    },
  });

  /* ---------- sanitiser ---------- */

  /* Elements that can fetch something from the internet (or run something) are not allowed at all. */
  const CONFIG = {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      'style', 'script', 'link', 'meta', 'base', 'form', 'input', 'button', 'select', 'textarea', 'option',
      'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg', 'math',
      'video', 'audio', 'source', 'track', 'picture', 'canvas',
    ],
    // `download` is forbidden too: a link in a note must never start a download (PRD criterion 71, open item 6a)
    FORBID_ATTR: ['style', 'srcset', 'formaction', 'poster', 'background', 'ping', 'action', 'srcdoc', 'longdesc', 'lowsrc', 'dynsrc', 'download'],
    ALLOW_DATA_ATTR: true,
    // A note may use `id` and `name` on the tags it is allowed (div, span, a ...). Without this, a note could write
    // <div id="overlay-root"> or <span id="toasts"> and the app's boxes and messages would be put inside the note's text
    // (the page finds them with getElementById). With it, every id and name a note sets gets "user-content-" in front, so it can
    // never be the same as the app's own. The headings' own ids ("h-...") get the prefix too; nothing in the app uses them.
    SANITIZE_NAMED_PROPS: true,
  };

  /* Attributes that point at something to load. After cleaning, only a small embedded picture may keep one (img src). */
  const REMOTE_ATTRS = ['src', 'srcset', 'poster', 'background', 'data', 'ping', 'action', 'formaction', 'longdesc', 'lowsrc', 'dynsrc', 'srcdoc', 'manifest', 'codebase', 'xlink:href'];
  const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,/i;

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (!node.tagName || !node.hasAttribute) return;
    for (let i = 0; i < REMOTE_ATTRS.length; i++) {
      const name = REMOTE_ATTRS[i];
      if (!node.hasAttribute(name)) continue;
      if (node.tagName === 'IMG' && name === 'src' && DATA_IMAGE.test(node.getAttribute('src') || '')) continue;
      node.removeAttribute(name);
    }
    if (node.tagName === 'A' || node.tagName === 'AREA') {
      // The link rule (util.js classifyHref): only "#" addresses, http://, https:// and mailto: keep an address. Web and mail
      // links open in a new tab, apart from this page. Every other address is removed ("//host", "\\host", file:, javascript:,
      // data:, relative paths, any other scheme) and the link's words stay as plain text: on a page opened from a file, "//host/x"
      // would be read as a Windows network path.
      const link = U.classifyHref(node.getAttribute('href'));
      if (link.kind === 'none') node.removeAttribute('href');
      else {
        if (link.href !== node.getAttribute('href')) node.setAttribute('href', link.href);
        if (link.kind !== 'app') {
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
          node.classList.add('ext');
        }
      }
    } else if (node.tagName === 'IMG' && !node.hasAttribute('src')) {
      // a picture that is not allowed to load: show that in words instead of an empty box
      node.classList.add('img-blocked');
      const alt = (node.getAttribute('alt') || '').trim();
      node.setAttribute('alt', T.md.pictureNotShown + (alt ? ': ' + alt : ''));
      node.setAttribute('title', T.md.pictureTip);
    }
  });

  /**
   * Clean HTML text. The event-handler attributes (onclick, onerror ...) are dropped from the TEXT first. DOMPurify would
   * remove them too, but the browser reports every one it meets while reading the text ("Executing inline event handler
   * violates the Content Security Policy"), which would fill the console for a note that only holds a bit of HTML.
   */
  function sanitize(html) {
    return DOMPurify.sanitize(U.stripEventHandlers(html), CONFIG);
  }

  /* ---------- public ---------- */

  function setResolver(fn) {
    resolver = fn;
  }

  /** The body of a note without a first heading that only repeats the title. */
  function stripLeadingTitle(body, title) {
    const m = /^\s*#\s+(.+?)\s*#*\s*(?:\n|$)/.exec(body);
    if (m && U.normTitle(m[1]) === U.normTitle(title)) return body.slice(m[0].length);
    return body;
  }

  /**
   * Render markdown to safe HTML. Task boxes are always display only.
   * Returns { html, taskCount }.
   */
  function render(markdown) {
    taskCounter = 0;
    headingSeen = new Map();
    let html;
    try {
      html = md.parse(String(markdown || ''), { async: false });
    } catch (e) {
      ACB.log.error('Could not render a note', e && e.message);
      html = '<p>' + U.escapeHtml(T.md.cannotShow) + '</p>';
    }
    const count = taskCounter;
    return { html: sanitize(html), taskCount: count };
  }

  /** Plain words for a line of markdown ([[links]] become their words, marks removed). The work is done in parse.js. */
  const plainText = (line) => P.plainText(line);

  ACB.markdown = { render, setResolver, sanitize, stripLeadingTitle, plainText };
})(window);
