/* Acme Brain - views/parts.js
 * Small building blocks the views share: chips, rows, a pop-up menu, empty states, and two helpers that
 * turn search results into DOM without ever using innerHTML on note text.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const SC = ACB.schema;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  ACB.views = ACB.views || {};

  const app = () => ACB.app;
  const regionKeyOf = (r) => (SC.REGIONS[r] ? r : 'stem');

  /* ---------- chips ---------- */

  function dot(region) {
    return h('i', { class: 'dot reg-' + regionKeyOf(region), 'aria-hidden': 'true' });
  }

  /** Region chip: a dot in the region colour and the region's name (so colour is never the only clue). The hint is the tooltip. */
  function regionChip(region) {
    const r = SC.REGIONS[regionKeyOf(region)];
    return h(
      'span',
      { class: 'chip chip-region reg-' + r.key, title: T.chips.regionTip(r.label, r.holds) },
      h('i', { class: 'dot', 'aria-hidden': 'true' }),
      h('span', { class: 'chip-long' }, r.label)
    );
  }

  /** The kind of note in plain words ("Day log"). A kind the app does not know is shown as it is written in the note. */
  function typeChip(type) {
    return type ? h('span', { class: 'chip chip-type', title: T.chips.typeTip }, SC.typeName(type)) : null;
  }

  function statusChip(status) {
    if (!status) return null;
    return h('span', { class: 'chip chip-status st-' + String(status).replace(/[^a-z0-9-]/gi, '').toLowerCase(), title: T.chips.statusTip }, status);
  }

  function tagList(tags) {
    if (!tags || !tags.length) return null;
    return h('span', { class: 'tags' }, tags.map((t) => h('span', { class: 'tag mono' }, '#' + t)));
  }

  /**
   * "updated 45 days ago". The chip is grey at every age, and also when the date is missing (architecture v3, 3.3): an old note
   * is not a problem (Leon's decision D2), so it must not look like one. The tooltip still says when it is over 30 days old.
   */
  function updatedChip(note) {
    if (!note.updated) return h('span', { class: 'chip chip-updated mono', title: T.chips.noUpdateTip }, T.chips.noUpdate);
    const days = U.daysSince(note.updated);
    const old = days != null && days > ACB.storeLib.STALE_DAYS;
    return h('span', { class: 'chip chip-updated mono', title: T.chips.updatedTip(note.updated, old ? ACB.storeLib.STALE_DAYS : 0) }, T.chips.updated(U.agoText(days)));
  }

  /* ---------- safe text with highlights ---------- */

  const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

  /**
   * search.js makes snippets as escaped text with <mark> tags. This turns that into real DOM nodes
   * (text nodes and <mark> elements) so no note text is ever given to innerHTML.
   */
  function markToDom(html) {
    const frag = document.createDocumentFragment();
    let inMark = false;
    String(html)
      .split(/(<mark>|<\/mark>)/)
      .forEach((part) => {
        if (part === '<mark>') inMark = true;
        else if (part === '</mark>') inMark = false;
        else if (part) {
          const text = part.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]);
          frag.append(inMark ? h('mark', null, text) : document.createTextNode(text));
        }
      });
    return frag;
  }

  /** The text with the letters at `positions` wrapped in <mark> (a fuzzy title match). */
  function highlightPositions(text, positions) {
    const frag = document.createDocumentFragment();
    if (!positions || !positions.length) {
      frag.append(document.createTextNode(text));
      return frag;
    }
    const set = new Set(positions);
    let run = '';
    let on = false;
    const flush = () => {
      if (run) frag.append(on ? h('mark', null, run) : document.createTextNode(run));
      run = '';
    };
    for (let i = 0; i < text.length; i++) {
      const m = set.has(i);
      if (m !== on) {
        flush();
        on = m;
      }
      run += text[i];
    }
    flush();
    return frag;
  }

  /* ---------- rows and empty states ---------- */

  /** A clickable row for a note: region dot, title, optional second line and right-hand part. */
  function noteRow(note, opts) {
    opts = opts || {};
    return h(
      'a',
      { class: 'row' + (opts.class ? ' ' + opts.class : ''), href: app().hrefFor(note), title: opts.title || null },
      dot(note.region),
      h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, note.title), opts.sub ? h('span', { class: 'row-sub' }, opts.sub) : null),
      opts.meta || null
    );
  }

  function sectionLabel(text, count) {
    return h('div', { class: 'section-label' }, h('span', null, text), count != null ? h('span', { class: 'count mono' }, String(count)) : null);
  }

  function emptyState(opts) {
    return h(
      'div',
      { class: 'empty' },
      ACB.icons.icon(opts.icon || 'brain', 44),
      h('p', { class: 'empty-title' }, opts.title),
      opts.text ? h('p', { class: 'empty-text' }, opts.text) : null,
      opts.button ? h('button', { type: 'button', class: 'btn btn-secondary', onClick: opts.button.onClick }, opts.button.label) : null
    );
  }

  /* ---------- pop-up menu ---------- */

  let openMenu = null;

  function closeMenu() {
    if (!openMenu) return;
    const m = openMenu;
    openMenu = null;
    m.popEsc();
    document.removeEventListener('mousedown', m.outside, true);
    window.removeEventListener('blur', m.close);
    m.el.remove();
    if (m.returnFocus && document.contains(m.returnFocus)) m.returnFocus.focus({ preventScroll: true });
  }

  /**
   * Show a menu under `anchor`. items: [{ label, icon, hint, disabled, title, onClick }] or '-' for a line.
   * Closes on a click outside, Escape, or when an item is chosen.
   */
  function menu(anchor, items) {
    closeMenu();
    const el = h('div', { class: 'menu', role: 'menu' });
    items.forEach((it) => {
      if (it === '-') {
        el.append(h('div', { class: 'menu-sep', role: 'separator' }));
        return;
      }
      el.append(
        h(
          'button',
          {
            type: 'button',
            class: 'menu-item',
            role: 'menuitem',
            disabled: !!it.disabled,
            title: it.title || null,
            onClick: () => {
              closeMenu();
              if (it.onClick) it.onClick();
            },
          },
          it.icon ? ACB.icons.icon(it.icon, 16) : h('span', { class: 'menu-icon-space' }),
          h('span', { class: 'menu-label' }, it.label),
          it.hint ? h('kbd', null, it.hint) : null
        )
      );
    });
    (document.getElementById('overlay-root') || document.body).append(el);
    ACB.bus.emit('overlay', { kind: 'menu' }); // the map hides its hover card
    const a = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const hgt = el.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, a.right - w));
    let top = a.bottom + 6;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, a.top - hgt - 6);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    const outside = (e) => {
      if (!el.contains(e.target) && !anchor.contains(e.target)) closeMenu();
    };
    const popEsc = ui.pushEscape(closeMenu);
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', closeMenu);
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const list = Array.from(el.querySelectorAll('.menu-item:not([disabled])'));
      const i = list.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length - 1 : i - 1);
      if (list[next]) list[next].focus();
    });
    openMenu = { el, popEsc, outside, close: closeMenu, returnFocus: document.activeElement };
    const first = el.querySelector('.menu-item:not([disabled])');
    if (first) first.focus({ preventScroll: true });
    return { close: closeMenu };
  }

  /* ---------- keyboard key caps ---------- */

  function kbd(text) {
    return h('kbd', null, text);
  }

  ACB.views.parts = {
    dot,
    regionChip,
    typeChip,
    statusChip,
    tagList,
    updatedChip,
    markToDom,
    highlightPositions,
    noteRow,
    sectionLabel,
    emptyState,
    menu,
    closeMenu,
    kbd,
  };
})(window);
