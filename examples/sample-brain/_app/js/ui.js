/* Acme Brain - ui.js
 * Small building blocks: the event bus, a safe DOM builder (h), toasts, dialogs, the Escape stack,
 * and clipboard copy.
 * h() never sets innerHTML. Note text always goes in as text.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const log = ACB.log;
  const T = ACB.T;

  /* ---------- event bus ---------- */

  const handlers = {};
  ACB.bus = {
    on(evt, fn) {
      (handlers[evt] = handlers[evt] || []).push(fn);
      return () => {
        handlers[evt] = (handlers[evt] || []).filter((f) => f !== fn);
      };
    },
    emit(evt, data) {
      (handlers[evt] || []).slice().forEach((fn) => {
        try {
          fn(data);
        } catch (e) {
          log.error('A handler for "' + evt + '" failed', e && e.message);
        }
      });
    },
  };

  /* ---------- DOM builder ---------- */

  const PROP_KEYS = new Set([
    'type', 'value', 'checked', 'disabled', 'title', 'id', 'href', 'placeholder', 'tabIndex', 'rows', 'cols', 'readOnly',
    'selected', 'open', 'hidden', 'spellcheck', 'autocomplete', 'htmlFor', 'name', 'min', 'max', 'step', 'src', 'alt', 'maxLength',
  ]);

  function append(el, kids) {
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  /** h('div', { class: 'x', onClick: fn }, child, 'text', [more]) */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'class' || k === 'className') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k.length > 2 && k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (PROP_KEYS.has(k)) el[k] = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    return append(el, kids);
  }

  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    return el;
  }

  /** An icon button with an accessible name and a tooltip. */
  function iconButton(iconName, label, onClick, extra) {
    return h(
      'button',
      Object.assign({ type: 'button', class: 'btn btn-ghost btn-icon', title: label, 'aria-label': label, onClick }, extra || {}),
      ACB.icons.icon(iconName, 16)
    );
  }

  /* ---------- Escape stack ---------- */

  const escStack = [];
  function pushEscape(fn) {
    escStack.push(fn);
    return () => {
      const i = escStack.indexOf(fn);
      if (i >= 0) escStack.splice(i, 1);
    };
  }
  /** Run the most recent Escape handler. Returns true if something handled the key. */
  function runEscape() {
    const fn = escStack[escStack.length - 1];
    if (!fn) return false;
    fn();
    return true;
  }

  /* ---------- toasts ---------- */

  function toast(message, opts) {
    opts = opts || {};
    const host = document.getElementById('toasts');
    if (!host) return null;
    const kind = opts.kind || 'info';
    const el = h('div', { class: 'toast toast-' + kind, role: kind === 'error' ? 'alert' : 'status' });
    el.append(h('span', { class: 'toast-text' }, message));
    let timer = null;
    const close = () => {
      if (timer) clearTimeout(timer);
      el.classList.add('out');
      setTimeout(() => el.remove(), 180);
    };
    if (opts.action) {
      el.append(
        h(
          'button',
          {
            type: 'button',
            class: 'toast-action',
            onClick: () => {
              try {
                opts.action.onClick();
              } finally {
                close();
              }
            },
          },
          opts.action.label
        )
      );
    }
    if (opts.copyText) {
      el.append(h('button', { type: 'button', class: 'toast-action', onClick: () => copyText(opts.copyText).then(() => toast(T.toast.detailsCopied, { kind: 'ok' })) }, T.toast.copyDetails));
    }
    host.append(el);
    while (host.children.length > 4) host.firstChild.remove();
    const ms = opts.ms || (kind === 'error' ? 9000 : opts.action ? 6500 : 3200);
    timer = setTimeout(close, ms);
    return { close };
  }

  /* ---------- dialogs ---------- */

  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Open a dialog.
   * opts: { title, body (Node or array), buttons: [{ label, value, kind, onClick }], width, dismissible, onOpen }
   * Returns { el, close(value), promise }. The promise resolves with the clicked button's value, or
   * undefined when the dialog is dismissed (Escape, the cross, or a click outside).
   */
  function dialog(opts) {
    const host = document.getElementById('overlay-root') || document.body;
    const dismissible = opts.dismissible !== false;
    const previouslyFocused = document.activeElement;
    let resolveFn;
    const promise = new Promise((r) => (resolveFn = r));
    let closed = false;
    const titleId = U.uid('dlg');
    const scrim = h('div', { class: 'scrim' });
    const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId });
    if (opts.width) box.style.width = opts.width;
    const head = h('div', { class: 'dialog-head' }, h('h2', { id: titleId, class: 'dialog-title' }, opts.title || ''));
    if (dismissible) head.append(iconButton('close', T.close, () => ctrl.close(undefined)));
    const body = h('div', { class: 'dialog-body' });
    append(body, [].concat(opts.body || []));
    const foot = h('div', { class: 'dialog-foot' });
    const ctrl = {
      el: box,
      promise,
      body,
      buttons: {},
      close(value) {
        if (closed) return;
        closed = true;
        popEsc();
        box.classList.add('out');
        scrim.classList.add('out');
        setTimeout(() => scrim.remove(), 130);
        if (previouslyFocused && previouslyFocused.focus && document.contains(previouslyFocused)) {
          try {
            previouslyFocused.focus({ preventScroll: true });
          } catch (e) {
            /* the old element is gone; nothing to restore */
          }
        }
        resolveFn(value);
      },
    };
    (opts.buttons || []).forEach((b) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'btn ' + (b.kind === 'primary' ? 'btn-primary' : b.kind === 'ghost' ? 'btn-ghost' : 'btn-secondary'),
          disabled: !!b.disabled,
          onClick: async () => {
            if (b.onClick) {
              const keep = await b.onClick(ctrl);
              if (keep === false) return;
            }
            ctrl.close(b.value);
          },
        },
        b.label
      );
      if (b.id) ctrl.buttons[b.id] = btn;
      foot.append(btn);
    });
    box.append(head, body);
    if ((opts.buttons || []).length) box.append(foot);
    scrim.append(box);
    scrim.addEventListener('mousedown', (e) => {
      if (e.target === scrim && dismissible) ctrl.close(undefined);
    });
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const items = Array.from(box.querySelectorAll(FOCUSABLE)).filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
    const popEsc = pushEscape(() => {
      if (dismissible) ctrl.close(undefined);
    });
    host.append(scrim);
    ACB.bus.emit('overlay', { kind: 'dialog' }); // the map hides its hover card
    const focusFirst = () => {
      const target = (opts.initialFocus && box.querySelector(opts.initialFocus)) || box.querySelector('input, textarea, select') || foot.querySelector('.btn-primary') || foot.querySelector('button') || box;
      if (target && target.focus) target.focus({ preventScroll: true });
    };
    focusFirst(); // at once, so letters typed right after the box opens are not lost
    requestAnimationFrame(() => {
      // never take the focus back from where Leon has already moved it, and never touch what he has typed
      if (!box.contains(document.activeElement)) focusFirst();
      if (opts.onOpen) opts.onOpen(ctrl);
    });
    return ctrl;
  }

  /** Ask a yes or no question. Resolves true or false. */
  function confirmDialog(opts) {
    const d = dialog({
      title: opts.title,
      body: [].concat(opts.body || []),
      width: opts.width,
      buttons: [
        { label: opts.cancelLabel || T.cancel, value: false, kind: 'secondary' },
        { label: opts.confirmLabel || T.ok, value: true, kind: 'primary' },
      ],
    });
    return d.promise.then((v) => v === true);
  }

  /* ---------- clipboard ---------- */

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = h('textarea', { value: text, style: { position: 'fixed', left: '-9999px', top: '0' } });
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (err) {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  }

  ACB.ui = { h, append, clear, iconButton, pushEscape, runEscape, toast, dialog, confirmDialog, copyText };
})(window);
