/* Acme Brain - views/items.js
 * The "Waiting for" board: every open "- [ ]" item in the notes, grouped by project.
 * Used on the Home page (short) and on the Open items page (everything, with a filter).
 * The page only shows notes, so the boxes only show: nothing happens when one is clicked. To mark an item done, Leon asks Claude.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const P = ACB.views.parts;
  const app = () => ACB.app;
  const store = () => ACB.store;

  /**
   * The board. opts: { limit: items shown per project before "Show more" (0 = all), filter: () => text }
   * Returns { el, update() }.
   */
  function board(opts) {
    opts = opts || {};
    const el = h('div', { class: 'board' });
    const expanded = new Set();

    function itemRow(group, item) {
      const A = app();
      // a box that only shows: not done, not focusable, no click and no key. The tip says whom to ask.
      const box = h('span', {
        class: 'task-box',
        role: 'checkbox',
        'aria-checked': 'false',
        'aria-disabled': 'true',
        'aria-label': T.board.openItem(ACB.markdown.plainText(item.task.text)),
        title: T.board.boxTip,
      });
      return h(
        'div',
        { class: 'board-item' },
        box,
        h('span', { class: 'board-text' }, ACB.markdown.plainText(item.task.text) || T.board.emptyItem),
        item.note.id !== group.note.id ? h('a', { class: 'board-from', href: A.hrefFor(item.note), title: T.board.fromTip }, item.note.title) : null
      );
    }

    function update() {
      const A = app();
      const filter = String((opts.filter && opts.filter()) || '')
        .trim()
        .toLowerCase();
      const groups = store().tasksBoard();
      ui.clear(el);
      let shownGroups = 0;
      groups.forEach((g) => {
        let open = g.open;
        if (filter) {
          const titleHit = g.note.title.toLowerCase().indexOf(filter) >= 0;
          open = open.filter((it) => titleHit || ACB.markdown.plainText(it.task.text).toLowerCase().indexOf(filter) >= 0 || it.note.title.toLowerCase().indexOf(filter) >= 0);
        }
        if (!open.length) return;
        shownGroups++;
        const limit = opts.limit && !expanded.has(g.note.id) && !filter ? opts.limit : 0;
        const rows = limit ? open.slice(0, limit) : open;
        const group = h(
          'section',
          { class: 'board-group' },
          h(
            'header',
            { class: 'board-group-head' },
            P.dot(g.note.region),
            h('a', { class: 'board-group-title', href: A.hrefFor(g.note) }, g.note.title),
            g.note.type === 'project' ? P.statusChip(g.note.status) : P.typeChip(g.note.type),
            h('span', { class: 'spacer' }),
            h('span', { class: 'board-count mono', title: T.board.countTip }, T.board.openCount(open.length)),
            g.done ? h('span', { class: 'board-done mono', title: T.board.doneTip }, T.board.doneCount(g.done)) : null
          ),
          h('div', { class: 'board-items' }, rows.map((it) => itemRow(g, it)))
        );
        if (limit && open.length > limit) {
          group.append(
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-sm board-more',
                onClick: () => {
                  expanded.add(g.note.id);
                  update();
                },
              },
              T.board.showMore(open.length - limit)
            )
          );
        }
        el.append(group);
      });
      if (!shownGroups) {
        el.append(
          P.emptyState({
            icon: filter ? 'search' : 'check',
            title: filter ? T.board.noMatchTitle : T.board.emptyTitle,
            text: filter ? T.board.noMatchText : T.board.emptyText,
          })
        );
      }
    }

    update();
    return { el, update };
  }

  /** The Open items page. */
  function renderPage(container) {
    let filterText = '';
    const find = h('input', { type: 'text', class: 'field-input page-find', placeholder: T.items.findPlaceholder, 'aria-label': T.items.findLabel, autocomplete: 'off' });
    find.spellcheck = false;
    const b = board({ limit: 0, filter: () => filterText });
    const summary = h('p', { class: 'page-sub' });
    find.addEventListener(
      'input',
      ACB.util.debounce(() => {
        filterText = find.value;
        b.update();
      }, 120)
    );

    function totals() {
      const groups = store().tasksBoard();
      const open = groups.reduce((n, g) => n + g.open.length, 0);
      const done = groups.reduce((n, g) => n + g.done, 0);
      summary.textContent = T.items.summary(open, groups.filter((g) => g.open.length).length, done);
    }

    const page = h(
      'div',
      { class: 'page page-items' },
      h(
        'div',
        { class: 'page-inner' },
        h('header', { class: 'page-head' }, h('div', null, h('h1', { class: 'page-title' }, T.items.title), summary), find),
        b.el
      )
    );
    container.append(page);
    totals();
    return {
      update() {
        totals();
        b.update();
      },
      focus: () => find.focus(),
    };
  }

  ACB.views.board = board;
  ACB.views.items = { render: renderPage };
})(window);
