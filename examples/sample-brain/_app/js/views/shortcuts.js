/* Acme Brain - views/shortcuts.js
 * The shortcut sheet (press ?), the small app-log box, and the "How to change a note" box.
 * The page only shows notes. The How to change box says to tell Claude in the chat, and can copy the note's name and file
 * for Leon to paste into his message. It copies only to the clipboard: nothing is written anywhere else.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;

  function show() {
    const groups = T.shortcuts.groups.map((g) =>
      h(
        'section',
        { class: 'sc-group' },
        h('h3', { class: 'sc-title mono' }, g.title),
        g.items.map((it) => h('div', { class: 'sc-row' }, h('span', { class: 'sc-keys' }, it.keys.map((k, i) => [i ? h('span', { class: 'sc-or' }, T.shortcuts.or) : null, h('kbd', null, k)])), h('span', { class: 'sc-text' }, it.text)))
      )
    );
    ui.dialog({
      title: T.shortcuts.title,
      width: 'min(720px, 94vw)',
      body: [h('div', { class: 'sc-grid' }, groups), h('p', { class: 'dialog-note' }, T.shortcuts.note)],
      buttons: [{ label: T.close, value: true, kind: 'secondary' }],
    });
  }

  function showLog() {
    const text = ACB.log.text() || T.log.empty;
    const pre = h('pre', { class: 'log-text mono' }, text);
    ui.dialog({
      title: T.log.title,
      width: 'min(780px, 94vw)',
      body: [h('p', { class: 'dialog-note' }, T.log.note), pre],
      buttons: [
        { label: T.log.copy, value: false, kind: 'secondary', onClick: () => ui.copyText(ACB.log.text()).then(() => ui.toast(T.log.copied, { kind: 'ok' })) && false },
        { label: T.close, value: true, kind: 'primary' },
      ],
    });
  }

  /**
   * The How to change box. `note` is the open note (or null when the box is opened from the top bar with no note open).
   * With a note, "Copy note name" puts `Acme Brain note "Title" (path)` on the clipboard for Leon to paste into his message to Claude.
   * The box stays open after copying.
   */
  function showHowTo(note) {
    const body = [h('p', null, T.howTo.text1), h('p', null, T.howTo.text2)];
    if (note) body.push(h('p', { class: 'dialog-note' }, T.howTo.thisNote(note.title)));
    const buttons = [];
    if (note) {
      buttons.push({
        label: T.howTo.copy,
        value: false,
        kind: 'secondary',
        onClick: () => {
          ui.copyText(T.howTo.copyText(note.title, note.path)).then((ok) => ui.toast(ok ? T.toast.copiedForClaude : T.toast.copyFailed, { kind: ok ? 'ok' : 'error' }));
          return false; // keep the box open
        },
      });
    }
    buttons.push({ label: T.close, value: true, kind: 'primary' });
    ui.dialog({ title: T.howTo.title, width: 'min(520px, 94vw)', body, buttons });
  }

  ACB.views.shortcuts = { show, showLog, showHowTo };
})(window);
