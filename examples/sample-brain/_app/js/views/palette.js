/* Acme Brain - views/palette.js
 * The Ctrl+K box: one input that finds notes by title (fuzzy), finds words inside notes (with a snippet),
 * and runs commands. Start with ">" to see only commands. With nothing typed it shows recent notes and commands.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const SR = ACB.search;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const P = ACB.views.parts;
  const app = () => ACB.app;
  const store = () => ACB.store;

  const MAX_RESULTS = 50;
  let current = null;

  /** The commands. Nothing here changes a note: the page only shows notes, and "How to change a note" says whom to ask. */
  function commandList() {
    const A = app();
    const M = ACB.views.map;
    const note = A.state.noteId ? store().get(A.state.noteId) : null;
    const list = [
      { label: T.cmd.home, icon: 'home', hint: 'H', run: () => A.go({ page: 'home' }) },
      { label: T.cmd.map, icon: 'map', hint: 'M', run: () => A.go({ page: 'map' }) },
      { label: T.cmd.find, icon: 'search', run: () => A.findOnMap() },
      { label: T.cmd.items, icon: 'tasks', run: () => A.go({ page: 'items' }) },
      { label: T.cmd.health, icon: 'health', run: () => A.go({ page: 'health' }) },
      { label: T.cmd.archive, icon: 'archive', run: () => A.go({ page: 'archive' }) },
      { label: M.view() === '3d' ? T.cmd.to2d : T.cmd.to3d, icon: M.view() === '3d' ? 'square' : 'cube', hint: 'T', run: () => A.toggleView() },
      { label: T.cmd.labels, icon: 'tag', hint: 'L', run: () => A.cycleLabels() },
      { label: T.cmd.glow, icon: 'glow', hint: 'G', run: () => A.toggleGlow() },
      { label: T.cmd.theme, icon: A.theme() === 'dark' ? 'sun' : 'moon', run: () => A.toggleTheme() },
      { label: T.cmd.shortcuts, icon: 'keyboard', hint: '?', run: () => A.showShortcuts() },
      { label: T.cmd.howTo, icon: 'info', run: () => A.howToChange(note ? note.id : null) },
    ];
    if (note) list.push({ label: T.cmd.focusNote(note.title), icon: 'focus', hint: 'F', run: () => A.showOnMap(note.id) });
    list.push({ label: T.cmd.rescan, icon: 'refresh', run: () => A.refreshCopy({ announce: true }) });
    list.push({ label: T.cmd.log, icon: 'info', run: () => A.showLog() });
    return list;
  }

  function compute(raw) {
    const A = app();
    const q = raw.trim();
    const groups = [];
    const cmds = commandList();
    if (q.charAt(0) === '>') {
      const words = q.slice(1).toLowerCase().split(/\s+/).filter(Boolean);
      const items = cmds.filter((c) => words.every((w) => c.label.toLowerCase().indexOf(w) >= 0));
      groups.push({ label: T.palette.commands, items: items.map((c) => ({ kind: 'cmd', cmd: c })) });
    } else if (!q) {
      const recent = A.recent()
        .map((id) => store().get(id))
        .filter(Boolean)
        .slice(0, 6);
      if (recent.length) groups.push({ label: T.palette.recent, items: recent.map((n) => ({ kind: 'note', note: n, positions: [], text: n.title })) });
      groups.push({ label: T.palette.commands, items: cmds.map((c) => ({ kind: 'cmd', cmd: c })) });
    } else {
      const titles = SR.searchTitles(store(), q, { limit: 14, includeArchived: true });
      const seen = new Set(titles.map((r) => r.note.id));
      const text = SR.searchText(store(), q, { limit: 14, includeArchived: true }).filter((r) => !seen.has(r.note.id));
      if (titles.length) groups.push({ label: T.palette.notes, items: titles.map((r) => ({ kind: 'note', note: r.note, positions: r.positions, text: r.text, viaAlias: r.viaAlias })) });
      if (text.length) groups.push({ label: T.palette.textMatches, items: text.map((r) => ({ kind: 'text', note: r.note, html: r.html })) });
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = cmds.filter((c) => words.every((w) => c.label.toLowerCase().indexOf(w) >= 0)).slice(0, 4);
      if (hits.length) groups.push({ label: T.palette.commands, items: hits.map((c) => ({ kind: 'cmd', cmd: c })) });
    }
    // cap the total
    let left = MAX_RESULTS;
    groups.forEach((g) => {
      g.items = g.items.slice(0, Math.max(0, left));
      left -= g.items.length;
    });
    return groups.filter((g) => g.items.length);
  }

  function open(initial) {
    if (current) {
      current.input.focus(); // already open: just put the keyboard back in the box (the text is left alone)
      return;
    }
    const A = app();
    const previous = document.activeElement;
    const input = h('input', {
      type: 'text',
      class: 'palette-input',
      placeholder: T.palette.placeholder,
      'aria-label': T.palette.label,
      autocomplete: 'off',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'palette-list',
    });
    input.spellcheck = false;
    const list = h('div', { class: 'palette-list', id: 'palette-list', role: 'listbox' });
    const foot = h(
      'div',
      { class: 'palette-foot mono' },
      h('span', null, h('kbd', null, T.keys.up), ' ', h('kbd', null, T.keys.down), ' ', T.palette.move),
      h('span', null, h('kbd', null, T.keys.enter), ' ', T.palette.openIt),
      h('span', null, h('kbd', null, T.keys.esc), ' ', T.palette.closeIt),
      h('span', null, h('kbd', null, T.keys.greater), ' ', T.palette.commandsOnly)
    );
    const box = h(
      'div',
      { class: 'palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': T.palette.label },
      h('div', { class: 'palette-input-row' }, ACB.icons.icon('search', 18), input, h('kbd', { class: 'palette-esc' }, T.keys.esc)),
      list,
      foot
    );
    const scrim = h('div', { class: 'scrim scrim-top' }, box);
    (document.getElementById('overlay-root') || document.body).append(scrim);
    ACB.bus.emit('overlay', { kind: 'palette' }); // the map hides its hover card
    input.focus({ preventScroll: true }); // at once, so the first letters typed go into the box and not to the page

    let flat = [];
    let active = 0;

    function close() {
      if (!current) return;
      current = null;
      popEsc();
      scrim.classList.add('out');
      setTimeout(() => scrim.remove(), 120);
      if (previous && previous.focus && document.contains(previous)) previous.focus({ preventScroll: true });
    }

    function choose(item) {
      if (!item) return;
      close();
      if (item.kind === 'cmd') item.cmd.run();
      else A.openNote(item.note.id);
    }

    function setActive(i, scroll) {
      if (!flat.length) return;
      active = (i + flat.length) % flat.length;
      flat.forEach((f, k) => {
        f.el.classList.toggle('is-active', k === active);
        f.el.setAttribute('aria-selected', String(k === active));
      });
      input.setAttribute('aria-activedescendant', flat[active].el.id);
      if (scroll !== false) flat[active].el.scrollIntoView({ block: 'nearest' });
    }

    function drawItem(item, idx) {
      let main;
      let sub = null;
      let meta = null;
      let lead;
      if (item.kind === 'cmd') {
        lead = ACB.icons.icon(item.cmd.icon, 16);
        main = h('span', { class: 'pi-title' }, item.cmd.label);
        meta = item.cmd.hint ? h('kbd', null, item.cmd.hint) : null;
      } else {
        lead = P.dot(item.note.region);
        if (item.kind === 'note') {
          main = h('span', { class: 'pi-title' }, P.highlightPositions(item.text, item.positions), item.viaAlias ? h('span', { class: 'ac-alias' }, ' = ' + item.note.title) : null);
          sub = item.note.description ? h('span', { class: 'pi-sub' }, item.note.description) : null;
        } else {
          main = h('span', { class: 'pi-title' }, item.note.title);
          sub = h('span', { class: 'pi-sub pi-snippet' }, P.markToDom(item.html));
        }
        meta = h('span', { class: 'pi-meta' }, item.note.archived ? h('span', { class: 'chip chip-type' }, T.reader.archivedChip) : P.typeChip(item.note.type));
      }
      const el = h(
        'button',
        { type: 'button', class: 'palette-item', role: 'option', id: 'pi-' + idx, tabindex: '-1', 'aria-selected': 'false' },
        h('span', { class: 'pi-lead' }, lead),
        h('span', { class: 'pi-main' }, main, sub),
        meta
      );
      el.addEventListener('mousemove', () => {
        if (active !== idx) setActive(idx, false);
      });
      el.addEventListener('click', () => choose(item));
      return el;
    }

    function draw() {
      const groups = compute(input.value);
      ui.clear(list);
      flat = [];
      if (!groups.length) {
        list.append(h('div', { class: 'palette-empty' }, h('p', { class: 'empty-title' }, T.palette.noneTitle), h('p', { class: 'empty-text' }, T.palette.noneText)));
        return;
      }
      groups.forEach((g) => {
        list.append(h('div', { class: 'palette-group', role: 'presentation' }, g.label));
        g.items.forEach((item) => {
          const el = drawItem(item, flat.length);
          list.append(el);
          flat.push({ item, el });
        });
      });
      setActive(0, false);
      list.scrollTop = 0;
    }

    input.addEventListener('input', U.debounce(draw, 40));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive(active + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive(active - 1);
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        setActive(Math.min(flat.length - 1, active + 6));
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        setActive(Math.max(0, active - 6));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (flat[active]) choose(flat[active].item);
      } else if (e.key === 'Tab') {
        e.preventDefault();
      }
    });
    scrim.addEventListener('mousedown', (e) => {
      if (e.target === scrim) close();
    });
    const popEsc = ui.pushEscape(close);
    current = { input, close };
    input.value = initial || '';
    draw();
    // Nothing is deferred to the next frame: the box already holds the keyboard (see the focus call above), and a
    // select() a moment later would pick up letters typed in the meantime and the next letter would replace them.
    if (initial) input.setSelectionRange(input.value.length, input.value.length);
  }

  ACB.views.palette = { open, close: () => current && current.close(), isOpen: () => !!current, compute };
})(window);
