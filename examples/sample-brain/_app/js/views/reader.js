/* Acme Brain - views/reader.js
 * The note reader in the side panel: title, chips, description, the note as safe HTML, clickable [[links]],
 * task boxes (they only show done or not done), and the "Linked from" and "Links to" lists.
 * The page only shows notes: the header has "How to change" (it says how to get a note changed) and no Edit.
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

  /** The reader for one note. ctx = { head, body, noteId }. Returns { update(), destroy() }. */
  function mount(ctx) {
    let shownVersion = -1;
    let shownHash = '';

    function header(note) {
      const A = app();
      ui.clear(ctx.head);
      // only what reads: copy the [[link]] and copy the file path (the clipboard, nothing is changed)
      const items = [
        { label: T.reader.copyLink, icon: 'link', onClick: () => A.copyLink(note.id) },
        { label: T.reader.copyFileName, icon: 'copy', onClick: () => A.copyFileName(note.id) },
      ];
      const moreBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', title: T.reader.more, 'aria-label': T.reader.more, 'aria-haspopup': 'menu' }, ACB.icons.icon('more', 16));
      moreBtn.addEventListener('click', () => P.menu(moreBtn, items));
      ctx.head.append(
        ui.iconButton('back', T.reader.back, () => A.back(), { disabled: !A.canBack() }),
        ui.iconButton('forward', T.reader.forward, () => A.forward(), { disabled: !A.canForward() }),
        P.regionChip(note.region),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', title: T.reader.howToTip, onClick: () => A.howToChange(note.id) }, ACB.icons.icon('info', 14), T.reader.howTo),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', title: T.reader.focusTip, onClick: () => A.showOnMap(note.id) }, ACB.icons.icon('focus', 14), T.reader.focus),
        moreBtn,
        ui.iconButton('close', T.reader.close, () => A.closeDrawer())
      );
    }

    function linksPanels(note) {
      const back = store().backlinksOf(note.id);
      const out = store().outgoingOf(note.id);

      const backList = h('div', { class: 'rows' });
      if (!back.length) backList.append(h('p', { class: 'panel-empty' }, T.reader.noBacklinks));
      back.forEach((b) => {
        const sub = store().lineText(b.note.id, b.lines[0]);
        backList.append(P.noteRow(b.note, { sub, meta: b.note.archived ? h('span', { class: 'chip chip-type' }, T.reader.archivedChip) : P.typeChip(b.note.type) }));
      });

      const outList = h('div', { class: 'rows' });
      if (!out.length) outList.append(h('p', { class: 'panel-empty' }, T.reader.noOutgoing));
      out.forEach((o) => {
        if (o.note) {
          outList.append(P.noteRow(o.note, { meta: o.note.archived ? h('span', { class: 'chip chip-type' }, T.reader.archivedChip) : P.typeChip(o.note.type) }));
        } else {
          // a link to a note that is not written yet: the row says so (no button: the page cannot create notes)
          outList.append(
            h(
              'div',
              { class: 'row row-missing' },
              h('i', { class: 'dot dot-ghost', 'aria-hidden': 'true' }),
              h('span', { class: 'row-main' }, h('span', { class: 'row-title is-missing' }, o.target), h('span', { class: 'row-sub' }, T.reader.notWritten))
            )
          );
        }
      });
      return h(
        'div',
        { class: 'reader-panels' },
        h('section', { class: 'panel' }, P.sectionLabel(T.reader.linkedFrom, back.length), backList),
        h('section', { class: 'panel' }, P.sectionLabel(T.reader.linksTo, out.length), outList)
      );
    }

    function render() {
      const note = store().get(ctx.noteId);
      if (!note) return;
      const scroll = ctx.body.scrollTop;
      header(note);
      ui.clear(ctx.body);

      const chips = h(
        'div',
        { class: 'chips-row' },
        P.regionChip(note.region),
        P.typeChip(note.type),
        P.statusChip(note.status),
        P.updatedChip(note),
        note.hasFm ? null : h('span', { class: 'chip chip-warn', title: T.reader.noFmTip }, T.reader.noFm)
      );
      const rendered = ACB.markdown.render(ACB.markdown.stripLeadingTitle(note.text.slice(note.bodyStart), note.title));
      const md = h('div', { class: 'md' });
      md.innerHTML = rendered.html; // sanitised by DOMPurify inside markdown.js; this is the only innerHTML with note text
      // task boxes only show done or not done: no click, no key, not focusable. The tip says whom to ask.
      md.querySelectorAll('.task-box').forEach((b) => {
        b.title = T.reader.taskTip;
      });

      const wrap = h('article', { class: 'reader' });
      if (note.archived) {
        wrap.append(
          h(
            'div',
            { class: 'reader-archived' },
            ACB.icons.icon('archive', 16),
            h('span', null, T.reader.archivedNotice(note.fm.archived, note.fm.archived_from) + ' ' + T.reader.archivedAsk)
          )
        );
      }
      ui.append(wrap, [
        h('h1', { class: 'note-title' }, note.title),
        chips,
        note.tags.length ? h('div', { class: 'tags-row' }, P.tagList(note.tags)) : null,
        note.description ? h('p', { class: 'note-desc' }, note.description) : null,
        md,
        linksPanels(note),
      ]);
      ctx.body.append(wrap);
      ctx.body.scrollTop = scroll;
      shownVersion = store().version;
      shownHash = note.baseHash;
    }

    render();

    return {
      update() {
        const note = store().get(ctx.noteId);
        if (!note) return;
        if (store().version !== shownVersion || note.baseHash !== shownHash) render();
        else header(note); // the back and forward buttons may have changed
      },
      /** Scroll to the heading a link like [[Note#Heading]] points at. */
      scrollToHeading(heading) {
        if (!heading) return;
        const want = ACB.parse.slugify(heading);
        const node = Array.from(ctx.body.querySelectorAll('.md h1, .md h2, .md h3, .md h4, .md h5, .md h6')).find((x) => ACB.parse.slugify(x.textContent) === want);
        if (node) node.scrollIntoView({ block: 'start', behavior: ACB.graphCommon.reducedMotion() ? 'auto' : 'smooth' });
      },
      destroy() {},
    };
  }

  /** The panel for a link to a note that is not written yet: the title and plain words. No button: the page cannot create notes. */
  function mountMissing(ctx, title) {
    const A = app();
    ui.clear(ctx.head);
    ui.clear(ctx.body);
    ctx.head.append(
      ui.iconButton('back', T.reader.back, () => A.back(), { disabled: !A.canBack() }),
      ui.iconButton('forward', T.reader.forward, () => A.forward(), { disabled: !A.canForward() }),
      h('span', { class: 'spacer' }),
      ui.iconButton('close', T.reader.close, () => A.closeDrawer())
    );
    ctx.body.append(
      h(
        'div',
        { class: 'reader reader-missing' },
        h('h1', { class: 'note-title is-missing' }, title),
        P.emptyState({
          icon: 'file',
          title: T.reader.missingTitle,
          text: T.reader.missingText,
        })
      )
    );
    return { update() {}, destroy() {}, scrollToHeading() {} };
  }

  ACB.views.reader = { mount, mountMissing };
})(window);
