/* Acme Brain - app.js
 * Starts everything and holds the app-wide state: which page and which note are open (the address bar),
 * the page frame (top bar, banners, map, pages, side panel), keyboard shortcuts, theme, and picking up a newer copy of the notes.
 *
 * The page only shows notes (view only, 5 Nov 2026). Its one data source is the copy _app/brain-data.js, loaded by a plain script
 * tag (so it works on file://). It reads no other file and writes nothing: no folder, no file, no download. Claude edits the notes
 * and runs build-snapshot.js, the only thing that writes the copy. When Leon comes back to the page, it loads the copy again
 * (A.refreshCopy) and shows what changed.
 *
 * Browser memory the page still uses: localStorage "acmebrain.ui.v1" (choices, see prefs.js) and "acmebrain.recent.v1" (recent notes).
 * It never reads, shows, changes or removes the drafts the editable version left in localStorage ("acmebrain.draft.v1.*").
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const SC = ACB.schema;
  const SL = ACB.storeLib;
  const SNAP = ACB.snapshot;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const log = ACB.log;
  const prefs = ACB.prefs;
  const route = ACB.route;
  const V = ACB.views;

  const A = (ACB.app = {});
  const S = (A.state = {
    route: { page: 'map', kind: null, arg: '' },
    page: 'map',
    noteId: null,
    drawer: 'none', // 'none' | 'reader' | 'missing'
    copy: { ok: false, generated: '', count: 0, digest: '' }, // the copy of the notes the page shows now
  });
  A.testMode = U.testMode; // only a page opened with ?test=1 gets the test hooks (ACB.debug and friends)
  A.pendingHeading = '';

  const REFRESH_EVERY_MS = 15000; // a newer copy is looked for at most this often when Leon comes back to the page
  const REFRESH_LIMIT_MS = 10000; // a check that gets no answer at all (the script neither loads nor fails) is ended after this long
  const OLD_ADDRESS = /^#\/(?:[a-z]+\/)?(?:edit|new)\//; // an address the editable version wrote

  const store = () => ACB.store;
  const el = {};
  let pageCtl = null;
  let pageName = null;
  let drawerCtl = null;
  let drawerKey = '';
  let histIndex = 0;
  let histMax = 0;
  let recentIds = [];
  let copyLoading = false; // true while a newer copy is being loaded
  let lastCopyCheck = Date.now(); // the start of the page counts as a check

  /* ---------------------------------------------------------------- theme */

  A.theme = () => (prefs.get('theme') === 'light' ? 'light' : 'dark');

  /** Region colours come from schema.js only. They are copied into CSS variables so CSS and canvas always agree. */
  function applyTheme(theme) {
    const docEl = document.documentElement;
    docEl.dataset.theme = theme;
    SC.REGION_ORDER.forEach((k) => docEl.style.setProperty('--r-' + k, SC.REGIONS[k][theme]));
    if (el.logo) {
      ui.clear(el.logo);
      el.logo.append(ACB.icons.logoMark(26, theme));
    }
    if (el.themeBtn) {
      ui.clear(el.themeBtn);
      el.themeBtn.append(ACB.icons.icon(theme === 'dark' ? 'sun' : 'moon', 16));
      el.themeBtn.title = theme === 'dark' ? T.nav.toLight : T.nav.toDark;
      el.themeBtn.setAttribute('aria-label', el.themeBtn.title);
    }
  }

  A.setTheme = function (theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    prefs.set('theme', t);
    applyTheme(t);
    V.map.setTheme(t);
  };
  A.toggleTheme = () => A.setTheme(A.theme() === 'dark' ? 'light' : 'dark');

  /* ---------------------------------------------------------------- small helpers */

  /** The address for a note: its title when the title is its own, else its file path. */
  A.hrefFor = function (note) {
    const owner = store().titleIndex.get(U.normTitle(note.title));
    if (owner === note.id) return '#/note/' + encodeURIComponent(note.title);
    return '#/file/' + encodeURIComponent(note.id);
  };

  A.recent = () => recentIds.filter((id) => store().get(id));

  function pushRecent(id) {
    recentIds = [id].concat(recentIds.filter((x) => x !== id)).slice(0, 12);
    U.storage.set('acmebrain.recent.v1', recentIds);
  }

  function formatWhen(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  /** When the copy of the notes was made, in plain words ('' when the date is not known). */
  A.copyWhen = () => (S.copy.generated ? formatWhen(S.copy.generated) : '');

  A.updateTitle = function () {
    const note = S.noteId ? store().get(S.noteId) : null;
    document.title = (note ? note.title + ' - ' : '') + T.app.name;
  };

  /* ---------------------------------------------------------------- the page frame */

  function badge(text, tone) {
    return h('span', { class: 'badge mono' + (tone ? ' tone-' + tone : ''), hidden: !text }, text || '');
  }

  function buildShell() {
    const host = document.getElementById('app');
    ui.clear(host);

    el.logo = h('span', { class: 'brand-logo' });
    const brand = h('a', { class: 'brand', href: '#/map', title: T.nav.brandTip }, el.logo, h('span', { class: 'brand-name' }, T.app.name));

    el.tabs = {};
    const defs = [
      ['map', 'map', T.nav.map],
      ['home', 'home', T.nav.home],
      ['items', 'tasks', T.nav.items],
      ['health', 'health', T.nav.health],
    ];
    el.healthBadge = badge('');
    const nav = h(
      'nav',
      { class: 'tabs', 'aria-label': T.nav.label },
      defs.map(([page, icon, label]) => {
        const b = h('button', { type: 'button', class: 'tab', title: label, 'aria-label': label, dataset: { page }, onClick: () => A.go({ page }) }, ACB.icons.icon(icon, 16), h('span', { class: 'tab-label' }, label));
        if (page === 'health') b.append(el.healthBadge);
        el.tabs[page] = b;
        return b;
      })
    );

    const search = h(
      'button',
      { type: 'button', class: 'search-field', title: T.nav.searchTip, 'aria-label': T.nav.searchLabel, onClick: () => V.palette.open() },
      ACB.icons.icon('search', 16),
      h('span', { class: 'search-text' }, T.nav.search),
      h('kbd', null, T.keys.ctrlK)
    );

    el.archiveBadge = badge('');
    el.archiveBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-icon has-badge', title: T.nav.archive, 'aria-label': T.nav.archive, onClick: () => A.go({ page: 'archive' }) }, ACB.icons.icon('archive', 16), el.archiveBadge);
    el.themeBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', onClick: () => A.toggleTheme() });
    el.moreBtn = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', title: T.nav.more, 'aria-label': T.nav.more, 'aria-haspopup': 'menu', onClick: () => openMoreMenu() }, ACB.icons.icon('more', 16));
    // the calm label where the connection pill used to be: it says the page only shows notes, and opens the How to change box
    el.view = h(
      'button',
      { type: 'button', class: 'view-pill', 'aria-haspopup': 'dialog', 'aria-label': T.nav.viewOnly, onClick: () => A.howToChange(S.noteId) },
      ACB.icons.icon('eye', 14),
      h('span', { class: 'view-text mono' }, T.nav.viewOnly)
    );

    const actions = h('div', { class: 'top-actions' }, el.archiveBtn, el.themeBtn, ui.iconButton('help', T.nav.help, () => A.showShortcuts()), el.moreBtn, el.view);
    el.topbar = h('header', { id: 'topbar', class: 'topbar' }, brand, nav, search, h('span', { class: 'spacer' }), actions);

    el.banners = h('div', { id: 'banner', class: 'banners', role: 'region', 'aria-label': T.banner.label });

    el.mapHost = h('div', { id: 'map-host' });
    el.pageHost = h('div', { id: 'page-host', class: 'page-host', hidden: true });
    el.stage = h('section', { id: 'stage', class: 'stage' }, el.mapHost, el.pageHost);

    el.resizer = h('div', { class: 'drawer-resizer', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': T.drawer.resize, tabindex: '0', title: T.drawer.resize });
    el.drawerHead = h('header', { class: 'drawer-head' });
    el.drawerBody = h('div', { class: 'drawer-body' });
    el.drawer = h('aside', { id: 'drawer', class: 'drawer', hidden: true, 'aria-label': T.drawer.label }, el.resizer, el.drawerHead, el.drawerBody);
    el.work = h('main', { id: 'work', class: 'work' }, el.stage, el.drawer);

    host.append(el.topbar, el.banners, el.work);
    bindResizer();
  }

  function openMoreMenu() {
    const items = [
      { label: T.menu.rescan, icon: 'refresh', onClick: () => A.refreshCopy({ announce: true }) },
      { label: T.menu.log, icon: 'info', onClick: () => A.showLog() },
      { label: T.menu.shortcuts, icon: 'keyboard', hint: '?', onClick: () => A.showShortcuts() },
      '-',
      { label: T.menu.resetLayout, icon: 'collapse', onClick: () => resetLayout() },
    ];
    V.parts.menu(el.moreBtn, items);
  }

  async function resetLayout() {
    const ok = await ui.confirmDialog({ title: T.menu.resetTitle, body: [h('p', null, T.menu.resetText)], confirmLabel: T.menu.resetConfirm });
    if (!ok) return;
    prefs.reset();
    root.location.reload();
  }

  /* ---------------------------------------------------------------- tabs, badges, banners, the View only label */

  function updateTabs() {
    Object.keys(el.tabs).forEach((k) => {
      const on = k === S.page;
      el.tabs[k].classList.toggle('is-active', on);
      if (on) el.tabs[k].setAttribute('aria-current', 'page');
      else el.tabs[k].removeAttribute('aria-current');
    });
    el.archiveBtn.classList.toggle('is-active', S.page === 'archive');
  }

  /** The tip of the View only label says when the notes it shows were made (when that is known). */
  function updateViewTip() {
    const when = A.copyWhen();
    el.view.title = when ? T.nav.viewOnlyTip(when) : T.nav.viewOnlyTipNoDate;
  }

  function updateBadges() {
    const hh = store().health();
    const n = hh.problemCount;
    el.healthBadge.hidden = !n;
    el.healthBadge.textContent = n > 99 ? '99+' : String(n);
    el.healthBadge.classList.toggle('tone-danger', hh.secrets.length > 0);
    el.healthBadge.classList.toggle('tone-warn', hh.secrets.length === 0);
    el.healthBadge.title = hh.secrets.length ? T.nav.healthSecret : T.nav.healthProblems(n);
    const arch = hh.archivedCount;
    el.archiveBadge.hidden = !arch;
    el.archiveBadge.textContent = String(arch);
    updateViewTip();
  }

  function strip(kind, icon, children) {
    return h('div', { class: 'banner banner-' + kind, role: kind === 'danger' ? 'alert' : 'status' }, ACB.icons.icon(icon, 16), children);
  }

  function renderBanners() {
    ui.clear(el.banners);
    // 1. the copy of the notes is missing or broken: say whom to ask. It goes away by itself when a good copy is picked up.
    if (!S.copy.ok) {
      el.banners.append(strip('warn', 'warn', [h('span', { class: 'banner-text' }, T.banner.noCopy)]));
    }
    // 2. a secret key found in a note (Claude takes it out)
    const secrets = store().health().secrets;
    if (secrets.length) {
      el.banners.append(
        strip('danger', 'shield', [
          h('span', { class: 'banner-text' }, T.banner.secrets(secrets.length)),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onClick: () => A.go({ page: 'health' }) }, T.banner.seeWhere),
        ])
      );
    }
  }

  /* ---------------------------------------------------------------- pages and the side panel */

  function showPage(name) {
    if (name === pageName) {
      if (pageCtl && pageCtl.update) pageCtl.update();
      return;
    }
    ui.clear(el.pageHost);
    pageCtl = null;
    pageName = name;
    if (name === 'map' || !V[name]) {
      el.pageHost.hidden = true;
      V.map.setCovered(false);
      return;
    }
    el.pageHost.hidden = false;
    V.map.setCovered(true);
    pageCtl = V[name].render(el.pageHost);
    el.pageHost.firstElementChild.scrollTop = 0;
  }

  function drawerWidthPx() {
    const vw = root.innerWidth;
    const saved = Number(prefs.get('drawerWidth')) || 0;
    const base = saved > 0 ? saved : vw >= 1800 ? 560 : vw >= 1400 ? 480 : 420;
    return U.clamp(base, 360, Math.max(360, Math.floor(vw * 0.6)));
  }

  function applyDrawerWidth() {
    const open = S.drawer !== 'none';
    el.work.classList.toggle('has-drawer', open);
    el.work.style.setProperty('--drawer-w', open ? drawerWidthPx() + 'px' : '0px');
    el.drawer.hidden = !open;
  }

  function showDrawer(res) {
    const key = res.drawer + ':' + (res.noteId || res.title || '');
    if (key === drawerKey && drawerCtl) {
      drawerCtl.update();
      return;
    }
    if (drawerCtl) {
      drawerCtl.destroy();
      drawerCtl = null;
    }
    ui.clear(el.drawerHead);
    ui.clear(el.drawerBody);
    drawerKey = key;
    if (res.drawer === 'none') {
      applyDrawerWidth();
      return;
    }
    const ctx = { head: el.drawerHead, body: el.drawerBody, noteId: res.noteId };
    if (res.drawer === 'reader') drawerCtl = V.reader.mount(ctx);
    else drawerCtl = V.reader.mountMissing(ctx, res.title || '');
    el.drawerBody.scrollTop = 0;
    el.drawer.dataset.mode = res.drawer;
    applyDrawerWidth();
  }

  function bindResizer() {
    const setWidth = (w) => {
      prefs.set('drawerWidth', Math.round(U.clamp(w, 360, Math.floor(root.innerWidth * 0.6))));
      applyDrawerWidth();
    };
    el.resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.resizer.setPointerCapture(e.pointerId);
      document.body.classList.add('is-resizing');
      const move = (ev) => setWidth(root.innerWidth - ev.clientX);
      const up = () => {
        el.resizer.removeEventListener('pointermove', move);
        el.resizer.removeEventListener('pointerup', up);
        el.resizer.removeEventListener('pointercancel', up);
        document.body.classList.remove('is-resizing');
      };
      el.resizer.addEventListener('pointermove', move);
      el.resizer.addEventListener('pointerup', up);
      el.resizer.addEventListener('pointercancel', up);
    });
    el.resizer.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      setWidth(drawerWidthPx() + (e.key === 'ArrowLeft' ? 24 : -24));
    });
  }

  /* ---------------------------------------------------------------- the address bar (router) */

  /** Which side panel does this address need? A note that is not in the copy gets the "not written yet" panel. */
  function resolveDrawer(r) {
    if (!r.kind) return { drawer: 'none', noteId: null };
    const note = r.kind === 'file' ? store().get(r.arg) : store().noteByTitle(r.arg);
    if (!note) return { drawer: 'missing', noteId: null, title: r.kind === 'file' ? U.stripMd(U.fileNameOf(r.arg)) : r.arg };
    return { drawer: 'reader', noteId: note.id };
  }

  function applyRoute(r, opts) {
    opts = opts || {};
    const prevNote = S.noteId;
    const prevPage = S.page;
    const page = r.page || S.page || 'map';
    S.route = { page, kind: r.kind || null, arg: r.arg || '' };
    S.page = page;
    const res = resolveDrawer(S.route);
    S.noteId = res.noteId;
    S.drawer = res.drawer;
    // an address from the editable version (#/map/edit/Title, #/map/new/Title) opened the note to read: write it as the note address
    if (OLD_ADDRESS.test(root.location.hash)) root.history.replaceState({ i: histIndex }, '', route.format(S.route));
    showPage(page);
    showDrawer(res);
    updateTabs();
    A.updateTitle();
    if (S.noteId) {
      pushRecent(S.noteId);
      prefs.set('lastNote', S.noteId);
    }
    const fly = page === 'map' && S.noteId && (S.noteId !== prevNote || prevPage !== 'map' || opts.again);
    V.map.setSelected(S.noteId, fly ? (opts.again ? 'force' : true) : false);
    if (A.pendingHeading && drawerCtl && drawerCtl.scrollToHeading) {
      const heading = A.pendingHeading;
      A.pendingHeading = '';
      requestAnimationFrame(() => drawerCtl && drawerCtl.scrollToHeading(heading));
    }
  }

  /**
   * Go somewhere. `partial` can hold page, kind and arg (see route.js); what is left out stays as it is.
   * To close the side panel: A.go({ kind: null, arg: '' }). Always answers true (it used to answer false when unsaved text stopped it).
   */
  A.go = async function (partial, opts) {
    opts = opts || {};
    partial = partial || {};
    const base = S.route;
    const next = {
      page: partial.page || base.page || 'map',
      kind: 'kind' in partial ? partial.kind : base.kind,
      arg: 'arg' in partial ? partial.arg : base.arg,
    };
    if (next.kind === 'edit' || next.kind === 'new') next.kind = 'note'; // there is no editor and no New note box: a note opens to read
    if (!next.kind) {
      next.kind = null;
      next.arg = '';
    }
    const hash = route.format(next);
    if (opts.replace) root.history.replaceState({ i: histIndex }, '', hash);
    else if (hash !== root.location.hash) {
      histIndex += 1;
      histMax = histIndex;
      root.history.pushState({ i: histIndex }, '', hash);
    }
    applyRoute(next);
    return true;
  };

  A.openNote = function (idOrPath) {
    const note = store().get(idOrPath) || store().noteByTitle(idOrPath);
    if (!note) return Promise.resolve(false);
    const owner = store().titleIndex.get(U.normTitle(note.title));
    const byTitle = owner === note.id;
    const sameNoteOpen = S.noteId === note.id;
    return A.go({ kind: byTitle ? 'note' : 'file', arg: byTitle ? note.title : note.id }).then((ok) => {
      // clicking the note that is already open flies the camera to it again
      if (ok && sameNoteOpen && S.page === 'map') V.map.setSelected(note.id, 'force');
      return ok;
    });
  };

  A.back = () => root.history.back();
  A.forward = () => root.history.forward();
  A.canBack = () => histIndex > 0;
  A.canForward = () => histIndex < histMax;

  A.closeDrawer = () => A.go({ kind: null, arg: '' });

  /* ---------------------------------------------------------------- actions (the views call these) */

  A.showShortcuts = () => V.shortcuts.show();
  A.showLog = () => V.shortcuts.showLog();
  /** The How to change box. `noteId` is the open note, or nothing when no note is open. */
  A.howToChange = (noteId) => V.shortcuts.showHowTo(noteId ? store().get(noteId) : null);

  A.copyLink = async function (id) {
    const n = store().get(id);
    if (!n) return;
    const ok = await ui.copyText('[[' + n.title + ']]');
    ui.toast(ok ? T.toast.linkCopied : T.toast.copyFailed, { kind: ok ? 'ok' : 'error' });
  };
  A.copyFileName = async function (id) {
    const n = store().get(id);
    if (!n) return;
    const ok = await ui.copyText(n.path);
    ui.toast(ok ? T.toast.pathCopied : T.toast.copyFailed, { kind: ok ? 'ok' : 'error' });
  };

  /** Show a note on the map with its neighbours (focus mode). */
  A.showOnMap = async function (id) {
    const ok = await A.go({ page: 'map' });
    if (ok === false) return;
    V.map.setSelected(id, 'force');
    V.map.setFocus(true, 1);
  };

  A.showRegionOnMap = async function (key) {
    await A.go({ page: 'map', kind: null, arg: '' });
    V.map.showOnly(key);
    ui.toast(T.toast.onlyRegion(SC.REGIONS[key].label), { kind: 'info' });
  };

  A.toggleView = async function () {
    await A.go({ page: 'map' });
    V.map.setView(V.map.view() === '3d' ? '2d' : '3d');
  };
  A.cycleLabels = async function () {
    await A.go({ page: 'map' });
    ui.toast(T.toast.labels(V.map.cycleLabels()), { kind: 'info', ms: 1600 });
  };
  A.toggleGlow = async function () {
    await A.go({ page: 'map' });
    ui.toast(V.map.toggleGlow() ? T.toast.glowOn : T.toast.glowOff, { kind: 'info', ms: 1600 });
  };
  A.findOnMap = async function () {
    await A.go({ page: 'map' });
    V.map.focusSearch();
  };

  /* ---------------------------------------------------------------- keeping the screen in step with the notes */

  function reconcileDrawer() {
    if (S.drawer === 'none') return;
    if (S.noteId && store().get(S.noteId)) {
      if (drawerCtl) drawerCtl.update();
      return;
    }
    // the note is not in the new copy (or a note that was not written yet is now): look for it again, else say it is not written yet
    const res = resolveDrawer(S.route);
    S.noteId = res.noteId;
    S.drawer = res.drawer;
    showDrawer(res);
    V.map.setSelected(S.noteId, false);
  }

  function refreshAll() {
    updateBadges();
    renderBanners();
    V.map.update();
    reconcileDrawer();
    if (pageCtl && pageCtl.update) pageCtl.update();
    A.updateTitle();
  }
  const scheduleRefresh = (() => {
    let raf = 0;
    return () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        try {
          refreshAll();
        } catch (e) {
          log.error('Could not refresh the screen', e && e.message);
        }
      });
    };
  })();

  /* ---------------------------------------------------------------- picking up a newer copy of the notes */

  /** What the page keeps about the copy it shows: whether it could be read, when it was made, how many notes, and a fingerprint. */
  function copyFacts(data) {
    return { ok: data.ok, generated: data.generated, count: data.notes.length, digest: SNAP.digest(data.notes) };
  }

  /**
   * Load _app/brain-data.js again, with a script tag whose address is fixed in this file plus a number (so the browser does not hand
   * back an old file). That is not a network request: it is a script from the folder, which the page's policy allows.
   * If the notes changed, the store takes them and the screen redraws: the open note and page stay (a note that is gone shows the
   * "not written yet" panel). If nothing changed, nothing happens. If the new copy cannot be read, the notes the page has are kept.
   * `announce`: Leon asked (More, Refresh notes; Health, Check again), so every answer is said in plain words. Without it (the page
   * looked by itself) only a change is said. Resolves with 'changed', 'same', 'unreadable' or 'busy' (a check is already running).
   * A check ends after the script loads, after it fails, or after REFRESH_LIMIT_MS when neither happens, whichever comes first. It ends
   * only once (a late answer after the time limit is ignored), so one stuck check can never block the next ones or hide later errors.
   */
  A.refreshCopy = function (opts) {
    const announce = !!(opts && opts.announce);
    if (copyLoading) {
      // a check is already running: a click says so (Leon would otherwise see nothing happen), an automatic look says nothing
      if (announce) ui.toast(T.toast.refreshBusy, { kind: 'info' });
      return Promise.resolve('busy');
    }
    copyLoading = true;
    lastCopyCheck = Date.now();
    const kept = root.ACME_BRAIN_DATA; // the copy the page shows now: put back when the new one cannot be read
    root.ACME_BRAIN_DATA = undefined;
    return new Promise((resolve) => {
      const script = document.createElement('script');
      let ended = false; // set by the first of: load, error, time limit. The others then do nothing.
      let timer = 0;
      const finish = () => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        script.remove();
        copyLoading = false;
        let verdict = 'unreadable';
        try {
          const data = SNAP.readData(root.ACME_BRAIN_DATA);
          verdict = SNAP.compare(S.copy, data);
          if (verdict === 'changed') {
            store().load(data.notes);
            // the build's freshness list comes with the notes (compare looks at the notes only: when the list changes, the auto
            // note "What Is Happening Now" changes too, so the copy counts as changed; auto-update design.md section 9)
            store().setFreshness(data.freshness);
            S.copy = copyFacts(data);
            ACB.bus.emit('store', { all: true }); // the screen redraws on the next frame
            ui.toast(announce ? T.toast.rescanned(data.notes.length) : T.toast.notesUpdated, { kind: 'ok' });
          } else if (verdict === 'same') {
            const dateChanged = S.copy.generated !== data.generated;
            S.copy.generated = data.generated; // only the date it was made may differ
            updateViewTip();
            // Home says when the notes were made, so it is drawn again when that date is new (nothing else on it changes)
            if (dateChanged && S.page === 'home' && pageCtl && pageCtl.update) pageCtl.update();
            if (announce) ui.toast(T.toast.nothingNew, { kind: 'info' });
          }
        } catch (e) {
          log.error('Could not use the new copy of the notes', e && e.message);
          verdict = 'unreadable';
        }
        if (verdict === 'unreadable') {
          root.ACME_BRAIN_DATA = kept;
          log.warn('The new copy of the notes could not be read');
          // "you still see the earlier version" is only true when there was an earlier version
          if (announce) ui.toast(S.copy.ok ? T.toast.refreshFailed : T.toast.refreshFailedNoCopy, { kind: 'warn' });
        }
        resolve(verdict);
      };
      script.addEventListener('load', finish);
      script.addEventListener('error', finish);
      timer = setTimeout(finish, REFRESH_LIMIT_MS);
      script.src = '_app/brain-data.js?v=' + Date.now();
      document.head.append(script);
    });
  };

  /** When Leon comes back to the page (it gets focus, or its tab is shown again): look for a newer copy, at most every 15 seconds. */
  function maybeRefreshCopy() {
    if (copyLoading || Date.now() - lastCopyCheck < REFRESH_EVERY_MS) return;
    A.refreshCopy({ announce: false });
  }

  /**
   * The editable version kept a remembered folder and an unfinished-rename record in the browser database "acme-brain". Nothing in
   * this page can use or finish them. Every page opened from a file in the same browser profile can read that database, so another
   * page could find the remembered folder and ask the browser for write access to it. (Whether Chrome's "Allow on every visit"
   * choice applies to pages opened from a file is not confirmed. Clearing the record is safe either way.) So the database is cleared
   * once, only when it is there (Leon said yes on 5 Nov 2026). It holds no note text. This is the page's only use of IndexedDB.
   * Drafts (localStorage "acmebrain.draft.v1.*") are never touched. Nothing is shown on screen.
   */
  function clearOldFolderData() {
    let listing;
    try {
      listing = root.indexedDB.databases(); // a browser without it: nothing to clear
    } catch (e) {
      return;
    }
    Promise.resolve(listing)
      .then((list) => {
        if (!Array.isArray(list) || !list.some((d) => d && d.name === 'acme-brain')) return;
        const rq = root.indexedDB.deleteDatabase('acme-brain');
        rq.onsuccess = () => log.info('The old remembered folder was cleared');
        rq.onerror = () => log.warn('The old remembered folder could not be cleared');
        rq.onblocked = () => log.warn('The old remembered folder is still in use by another tab. It is cleared when that tab closes');
      })
      .catch((e) => log.warn('Could not look for the old remembered folder', e && e.name));
  }

  /* ---------------------------------------------------------------- keyboard, links, errors */

  function isTyping(t) {
    return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
  }

  function escapeKey() {
    if (V.map.isFocus() && S.page === 'map') {
      V.map.setFocus(false);
      return;
    }
    if (S.drawer === 'reader' || S.drawer === 'missing') {
      A.closeDrawer();
      return;
    }
    if (S.page !== 'map' && S.drawer === 'none') A.go({ page: 'map' });
  }

  function onKeydown(e) {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && !e.altKey && !e.shiftKey && (k === 'k' || k === 'K' || k === 'p' || k === 'P')) {
      e.preventDefault();
      V.palette.open();
      return;
    }
    if (mod && !e.altKey && !e.shiftKey && (k === 's' || k === 'S')) {
      e.preventDefault(); // cancels Ctrl S, so the browser should not open its "Save page" box (a real key press checks it)
      if (!e.repeat) ui.toast(T.toast.viewOnly, { kind: 'info' });
      return;
    }
    if (k === 'Escape') {
      if (ui.runEscape()) {
        e.preventDefault();
        return;
      }
      if (!isTyping(e.target)) escapeKey();
      return;
    }
    if (mod || e.altKey || isTyping(e.target) || document.querySelector('.scrim:not(.out)')) return;
    switch (k) {
      case '/':
        e.preventDefault();
        V.palette.open();
        break;
      case '?':
        e.preventDefault();
        A.showShortcuts();
        break;
      case 'n':
      case 'N':
      case 'e':
      case 'E':
        // the page only shows notes: say whom to ask (the same words as Ctrl S)
        if (!e.repeat) ui.toast(T.toast.viewOnly, { kind: 'info' });
        break;
      case 'h':
      case 'H':
        A.go({ page: 'home' });
        break;
      case 'm':
      case 'M':
        A.go({ page: 'map' });
        break;
      case 't':
      case 'T':
        A.toggleView();
        break;
      case 'l':
      case 'L':
        A.cycleLabels();
        break;
      case 'f':
      case 'F':
        if (S.page === 'map') V.map.toggleFocus();
        else if (S.noteId) A.showOnMap(S.noteId);
        break;
      case 'g':
      case 'G':
        A.toggleGlow();
        break;
      default:
    }
  }

  /** Links like [[Note]] are plain #/ addresses. Handle them here so the page keeps its place and history stays right. */
  function onLinkClick(e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="#/"]');
    if (!a) return;
    e.preventDefault();
    const r = route.parse(a.getAttribute('href'));
    A.pendingHeading = a.getAttribute('data-heading') || '';
    const same = r.kind && route.same({ page: r.page || S.page, kind: r.kind, arg: r.arg }, S.route);
    A.go({ page: r.page || S.page, kind: r.kind, arg: r.arg }).then((ok) => {
      if (ok && same && S.page === 'map') V.map.setSelected(S.noteId, 'force');
    });
  }

  let lastOops = 0;
  function onUnexpected(message, detail) {
    if (/ResizeObserver loop/i.test(message || '')) return;
    if (copyLoading) {
      // a broken new copy of the notes makes the browser report a script error while it is being loaded. The refresh handles it
      // (it keeps the notes the page has), so this is not "something went wrong".
      log.warn('The new copy of the notes gave an error while it was loaded');
      return;
    }
    log.error('Unexpected problem', message);
    const now = Date.now();
    if (now - lastOops < 6000) return;
    lastOops = now;
    ui.toast(T.toast.oops, { kind: 'error', copyText: (message || '') + (detail ? '\n' + detail : '') });
  }

  /* ---------------------------------------------------------------- start */

  function showFatal(message) {
    const host = document.getElementById('app');
    if (!host) return;
    ui.clear(host);
    host.append(
      h(
        'div',
        { class: 'fatal' },
        h('h1', null, T.fatal.title),
        h('p', null, T.fatal.text),
        h('pre', { class: 'mono' }, message || ''),
        h('button', { type: 'button', class: 'btn btn-primary', onClick: () => root.location.reload() }, T.fatal.reload)
      )
    );
  }

  A.boot = async function () {
    applyTheme(A.theme());
    ACB.store = SL.createStore();
    ACB.markdown.setResolver((target) => {
      const r = store().resolve(target);
      return r ? { note: store().get(r.id), via: r.via } : null;
    });
    recentIds = (U.storage.get('acmebrain.recent.v1', []) || []).filter((x) => typeof x === 'string');

    // the copy of the notes: the only thing the page reads
    const data = SNAP.readData(root.ACME_BRAIN_DATA);
    S.copy = copyFacts(data);
    if (!data.ok) log.warn('No copy of the notes was found (brain-data.js is missing or broken)');
    store().load(data.notes);
    store().setFreshness(data.freshness); // what the build worked out for Health ("Maybe out of date", "Facts that do not match")

    buildShell();
    applyTheme(A.theme());
    V.map.init(el.mapHost);
    updateBadges();
    renderBanners();

    ACB.bus.on('store', scheduleRefresh);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('click', onLinkClick);
    root.addEventListener('popstate', (e) => {
      histIndex = e.state && typeof e.state.i === 'number' ? e.state.i : histIndex;
      applyRoute(route.parse(root.location.hash));
    });
    root.addEventListener('hashchange', () => {
      const r = route.parse(root.location.hash);
      if (OLD_ADDRESS.test(root.location.hash) || !route.same({ page: r.page || S.page, kind: r.kind, arg: r.arg }, S.route)) applyRoute(r);
    });
    root.addEventListener('resize', U.debounce(applyDrawerWidth, 60));
    // Leon comes back to the page: look for a newer copy of the notes
    root.addEventListener('focus', maybeRefreshCopy);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) maybeRefreshCopy();
    });
    root.addEventListener('error', (e) => onUnexpected(e.message, e.error && e.error.stack));
    root.addEventListener('unhandledrejection', (e) => onUnexpected(String((e.reason && e.reason.message) || e.reason), e.reason && e.reason.stack));

    // first address (an old edit or new address opens the note to read: route.js reads it as a note address)
    const first = route.parse(root.location.hash);
    root.history.replaceState({ i: 0 }, '', route.format({ page: first.page || 'map', kind: first.kind, arg: first.arg }));
    applyRoute(first);

    if (A.testMode) {
      ACB.debug = {
        route: () => Object.assign({}, S.route),
        state: () => ({ page: S.page, noteId: S.noteId, drawer: S.drawer, copy: Object.assign({}, S.copy) }),
        map: () => V.map.debug(),
        health: () => store().health(),
        store: () => store(),
        copy: () => Object.assign({}, S.copy),
        refreshCopy: (opts) => A.refreshCopy(opts || { announce: false }),
      };
    }

    clearOldFolderData();
    log.info('Acme Brain started - view only, ' + store().notes.size + ' notes');
  };

  function start() {
    A.boot().catch((e) => {
      log.error('Acme Brain could not start', e && e.message);
      showFatal((e && e.message) || String(e));
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
