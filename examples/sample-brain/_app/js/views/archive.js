/* Acme Brain - views/archive.js
 * The Archived notes page: a list of the notes in _archived/ (read from the copy of the notes), newest first, with Find and Open.
 * The page only shows notes. Claude archives a note and brings one back; there is no Restore here and no delete anywhere in the app.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const P = ACB.views.parts;
  const app = () => ACB.app;
  const store = () => ACB.store;

  function render(container) {
    let filterText = '';
    const find = h('input', { type: 'text', class: 'field-input page-find', placeholder: T.archive.findPlaceholder, 'aria-label': T.archive.findLabel, autocomplete: 'off' });
    find.spellcheck = false;
    const list = h('div', { class: 'archive-list' });
    const sub = h('p', { class: 'page-sub' });
    const holder = h(
      'div',
      { class: 'page-inner' },
      h('header', { class: 'page-head' }, h('div', null, h('h1', { class: 'page-title' }, T.archive.title), sub), find),
      list
    );
    container.append(h('div', { class: 'page page-archive' }, holder));

    function draw() {
      const A = app();
      // newest archive date first, then by title
      const all = store()
        .archivedList()
        .sort((a, b) => String(b.fm.archived || '').localeCompare(String(a.fm.archived || '')) || a.title.localeCompare(b.title));
      const f = filterText.trim().toLowerCase();
      const rows = f ? all.filter((n) => (n.title + ' ' + n.description + ' ' + n.tags.join(' ')).toLowerCase().indexOf(f) >= 0) : all;
      sub.textContent = T.archive.sub(all.length);
      ui.clear(list);
      if (!rows.length) {
        list.append(
          P.emptyState({
            icon: all.length ? 'search' : 'archive',
            title: all.length ? T.archive.noMatchTitle : T.archive.emptyTitle,
            text: all.length ? T.archive.noMatchText : T.archive.emptyText,
          })
        );
        return;
      }
      rows.forEach((n) => {
        const from = typeof n.fm.archived_from === 'string' ? n.fm.archived_from : '';
        const when = typeof n.fm.archived === 'string' ? n.fm.archived : '';
        list.append(
          h(
            'article',
            { class: 'archive-item' },
            P.dot(n.region),
            h(
              'div',
              { class: 'archive-main' },
              h('a', { class: 'archive-title', href: A.hrefFor(n) }, n.title),
              h('div', { class: 'archive-meta mono' }, [when ? T.archive.archivedOn(when) : null, from ? T.archive.cameFrom(from === '(root)' ? T.archive.rootFolder : from) : null].filter(Boolean).join('  ·  ')),
              n.description ? h('p', { class: 'archive-desc' }, n.description) : null
            ),
            h('div', { class: 'archive-actions' }, h('a', { class: 'btn btn-secondary btn-sm', href: A.hrefFor(n), title: T.archive.openTip }, T.archive.open))
          )
        );
      });
    }

    find.addEventListener(
      'input',
      U.debounce(() => {
        filterText = find.value;
        draw();
      }, 120)
    );
    draw();
    return { update: draw, focus: () => find.focus() };
  }

  ACB.views.archive = { render };
})(window);
