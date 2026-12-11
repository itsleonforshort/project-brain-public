/* Acme Brain - views/map.js
 * The Brain Map screen: the 3D atlas and the flat 2D map (graph3d.js, graph2d.js), and everything drawn over them:
 * the region legend with real counts, the pill buttons, the hover card, the find box, focus mode and the empty states.
 * The map is always mounted. A page (Home, Health ...) can cover it; then the map is paused to save power.
 *
 * Rules kept here:
 *  - The hover card shows only for a REAL pointer on the map. It is cleared when the pointer leaves the map, goes onto a
 *    button, the legend, the side panel, a menu or a box, and during every camera flight.
 *  - Opening a note flies to a comfortable distance that shows the note and its neighbours. The camera never stands inside the
 *    cloud of dots, and no dot ever looks bigger than 22 pixels (graph3d.js and graph2d.js keep both rules; mapmath.js has the maths).
 *  - The find box brings the matches into view, and Enter goes to the next match. Clearing it, a new theme, Labels, Glow and
 *    showing or hiding regions leave the camera where it is.
 *  - What the app does by itself lasts for this visit only and is never saved as Leon's choice: the glow turned off on a slow
 *    computer, the flat map after a 3D failure, the Archived dots that show while an archived note is open, and a region that is
 *    shown again while one of its notes is open. Only his own click on a control is saved.
 *  - Names on the map keep clear of the boxes on top of it (legend, buttons, counts): their places are handed to the maps.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const SC = ACB.schema;
  const GC = ACB.graphCommon;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const log = ACB.log;
  const P = ACB.views.parts;
  const app = () => ACB.app;
  const store = () => ACB.store;

  const M = {};
  const LABEL_MODES = ['hubs', 'all', 'off'];

  /* ---------- state owned by the map ---------- */
  const st = {
    hidden: new Set(),
    search: '',
    focusId: null,
    focusDepth: 1,
    hoverId: null,
    selectedId: null,
    labels: 'hubs',
    glow: true,
    view: '3d',
    showArchived: false,
    showGhosts: true,
  };
  let host = null;
  let host3 = null;
  let host2 = null;
  let R3 = null;
  let R2 = null;
  let R = null;
  let graph = null;
  let hl = null;
  let covered = false;
  let tipTimer = null;
  let findTimer = null;
  let obstacleRaf = 0;
  let resizeRaf = 0;
  let matchIdx = -1; // which match Enter went to last (-1: none yet)
  const pointer = { x: 0, y: 0, cx: 0, cy: 0, down: false };
  const el = {};
  const fedKey = new Map(); // renderer -> graph key it has already been given

  /* ---------- helpers ---------- */

  let webglCache = null;
  /** Does this computer give us WebGL? Asked once, then remembered. The test context is released at once. */
  function webglOk() {
    if (webglCache !== null) return webglCache;
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      webglCache = !!gl;
      const lose = gl && gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    } catch (e) {
      webglCache = false;
    }
    return webglCache;
  }

  function rendererOpts() {
    return {
      theme: app().theme(),
      glow: st.glow,
      labelMode: st.labels,
      noAutoOff: U.testMode && !U.keepMeter, // test mode switches the glow speed check off, unless the test asks to keep it (?test=1&meter=1)
      events: {
        click: onNodeClick,
        hover: onNodeHover,
        background: onBackground,
        fatal: onFatal,
        glowOff: onGlowOff,
      },
    };
  }

  function ensure(kind) {
    if (kind === '3d') {
      if (R3) return R3;
      if (!(root.BrainVendor && root.BrainVendor.ForceGraph3D) || !webglOk()) return null;
      try {
        const r = ACB.graph3d.create();
        r.mount(host3, rendererOpts());
        R3 = r;
      } catch (e) {
        log.error('The 3D map could not start', e && e.message);
        return null;
      }
      scheduleObstacles();
      return R3;
    }
    if (R2) return R2;
    if (!(root.BrainVendor && root.BrainVendor.ForceGraph)) return null;
    try {
      const r = ACB.graph2d.create();
      r.mount(host2, rendererOpts());
      R2 = r;
    } catch (e) {
      log.error('The 2D map could not start', e && e.message);
      return null;
    }
    scheduleObstacles();
    return R2;
  }

  function buildGraph() {
    graph = GC.buildGraph(store(), { showArchived: st.showArchived, showGhosts: st.showGhosts });
    return graph;
  }

  const graphKey = () => graph.signature + ':' + graph.metaSignature;

  function stateForHighlight() {
    return {
      hiddenRegions: st.hidden,
      search: st.search,
      focusId: st.focusId,
      focusDepth: st.focusDepth,
      selectedId: st.selectedId,
      hoverId: st.hoverId,
      labelMode: st.labels,
    };
  }

  /** Give the active renderer the newest graph (only when it changed) and the newest look. */
  function feed() {
    if (!R || !graph) return;
    const key = graphKey();
    if (fedKey.get(R) !== key) {
      R.setData(graph);
      fedKey.set(R, key);
    }
    R.applyHighlight(hl);
  }

  function refreshHighlight(hoverOnly) {
    if (!graph) return;
    hl = GC.computeHighlight(graph, store(), stateForHighlight());
    if (R) R.applyHighlight(hl);
    if (!hoverOnly) updateOverlays();
  }

  function persistHidden() {
    ACB.prefs.set('hidden', Array.from(st.hidden));
  }

  /** The notes next to a note on the map (the ones its links join), as a Set of ids. */
  function neighboursOf(id) {
    return graph && graph.adj.has(id) ? new Set(graph.adj.get(id)) : new Set();
  }

  /* ---------- renderer events ---------- */

  function onNodeClick(id) {
    const node = graph && graph.byId.get(id);
    if (!node) return;
    hideTip();
    if (node.kind === 'ghost') app().go({ kind: 'note', arg: node.title }); // a note not written yet: the "not written yet" panel
    else app().openNote(id);
  }

  /** Is the pointer really over the map itself (not over a button, the legend, the side panel, a menu or a box)? */
  function pointerIsOnMap() {
    const top = document.elementFromPoint(pointer.cx, pointer.cy);
    return !!top && (host3.contains(top) || host2.contains(top));
  }

  function onNodeHover(id) {
    if (id && !pointerIsOnMap()) id = null;
    if (id === st.hoverId) return;
    st.hoverId = id;
    refreshHighlight(true);
    clearTimeout(tipTimer);
    if (!id) {
      hideTip();
      return;
    }
    tipTimer = setTimeout(() => showTip(id), 80);
  }

  function onBackground() {
    if (st.focusId) {
      M.setFocus(false);
      return;
    }
    if (app().state.noteId && app().state.drawer === 'reader') app().closeDrawer();
  }

  function onFatal(message) {
    log.warn('The 3D map stopped', message);
    ui.toast(T.map.lost3d, { kind: 'warn' });
    if (st.view === '3d') M.setView('2d', true);
  }

  /** The 3D map turned the glow off because frames were slow. Only for this visit: it is not saved as Leon's choice. */
  function onGlowOff() {
    st.glow = false;
    ui.toast(T.map.glowOff, { kind: 'info' });
    updateOverlays();
  }

  /* ---------- hover card ---------- */

  function showTip(id) {
    if (pointer.down || !graph) return;
    if (id !== st.hoverId || !pointerIsOnMap()) {
      // the pointer left the map (or a box opened over it) in the moment since the dot was hovered
      if (st.hoverId) onNodeHover(null);
      return;
    }
    const n = graph.byId.get(id);
    if (!n) return;
    ui.clear(el.tip);
    if (n.kind === 'ghost') {
      el.tip.append(
        h('div', { class: 'tip-title' }, n.title),
        h('div', { class: 'tip-desc' }, T.map.ghostTip),
        h('div', { class: 'tip-chips' }, P.regionChip(n.region), h('span', { class: 'chip chip-type' }, T.map.ghostChip))
      );
    } else {
      ui.append(el.tip, [
        h('div', { class: 'tip-title' }, n.title),
        n.description ? h('div', { class: 'tip-desc' }, n.description) : null,
        h('div', { class: 'tip-chips' }, P.regionChip(n.region), P.typeChip(n.type), h('span', { class: 'tip-links mono' }, T.chips.links(n.degree))),
      ]);
    }
    el.tip.classList.add('is-on');
    positionTip();
  }

  function positionTip() {
    const w = el.tip.offsetWidth;
    const hh = el.tip.offsetHeight;
    const W = host.clientWidth;
    const H = host.clientHeight;
    let x = pointer.x + 14;
    let y = pointer.y + 16;
    if (x + w > W - 8) x = Math.max(8, pointer.x - w - 14);
    if (y + hh > H - 8) y = Math.max(8, pointer.y - hh - 14);
    el.tip.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
  }

  function hideTip() {
    clearTimeout(tipTimer);
    if (el.tip) el.tip.classList.remove('is-on');
  }

  /** Forget any dot the pointer was on, and hide the card (the pointer left the map, or something opened over it). */
  function clearHover() {
    hideTip();
    if (st.hoverId) onNodeHover(null);
  }

  /* ---------- the overlays: legend, pills, hint, counts, empty states ---------- */

  function noteNodes() {
    return graph ? graph.nodes.filter((n) => n.kind === 'note') : [];
  }

  function renderLegend() {
    const counts = store().regionCounts();
    const notes = noteNodes();
    const shown = notes.filter((n) => !st.hidden.has(n.region)).length;
    ui.clear(el.legendRows);
    SC.REGION_ORDER.forEach((key) => {
      const r = SC.REGIONS[key];
      const off = st.hidden.has(key);
      el.legendRows.append(
        h(
          'button',
          {
            type: 'button',
            class: 'legend-row reg-' + key + (off ? ' is-off' : ''),
            'aria-pressed': String(!off),
            title: (off ? T.map.showRegion : T.map.hideRegion) + ' ' + r.label,
            dataset: { region: key },
            onClick: () => M.toggleRegion(key),
          },
          h('i', { class: 'legend-dot', 'aria-hidden': 'true' }),
          h('span', { class: 'legend-text' }, h('span', { class: 'legend-name' }, r.label), h('span', { class: 'legend-holds' }, r.holds)),
          h('span', { class: 'legend-count mono' }, String(counts[key].count))
        )
      );
    });
    el.legendTotal.textContent = T.map.showing(shown, notes.length);
    const searching = !!(hl && hl.searchActive);
    el.findNote.textContent = searching ? (matchIdx >= 0 && hl.matchCount > 0 ? T.map.matchAt(matchIdx + 1, hl.matchCount) : T.map.found(hl.matchCount)) : '';
    el.findClear.hidden = !st.search;
  }

  function pill(label, opts) {
    return h(
      'button',
      Object.assign(
        { type: 'button', class: 'pill' + (opts.class ? ' ' + opts.class : '') },
        opts.attrs || {},
        { onClick: opts.onClick }
      ),
      opts.dot ? h('i', { class: 'pill-dot', 'aria-hidden': 'true' }) : null,
      label
    );
  }

  function buildPills() {
    ui.clear(el.pills);
    // Row 1: which regions show (with their plain names). Row 2: how the map looks. (All and None are in the legend.)
    const row1 = h('div', { class: 'pill-row', role: 'group', 'aria-label': T.map.regionPills });
    const row2 = h('div', { class: 'pill-row', role: 'group', 'aria-label': T.map.viewPills });

    el.pRegions = {};
    SC.REGION_ORDER.forEach((key) => {
      const r = SC.REGIONS[key];
      el.pRegions[key] = pill(r.label, {
        class: 'pill-region reg-' + key,
        dot: true,
        onClick: () => M.toggleRegion(key),
        attrs: { title: T.map.regionPillTip(r.label, r.holds, true), 'aria-pressed': 'true' },
      });
      row1.append(el.pRegions[key]);
    });

    el.pLabels = pill(T.map.pillLabels, { onClick: () => M.cycleLabels(), attrs: { title: T.map.labelsTip } });
    el.p3d = pill(T.map.pill3d, { class: 'pill-seg-l', onClick: () => M.setView('3d'), attrs: { title: T.map.view3d } });
    el.p2d = pill(T.map.pill2d, { class: 'pill-seg-r', onClick: () => M.setView('2d'), attrs: { title: T.map.view2d } });
    el.pGlow = pill(T.map.pillGlow, { onClick: () => M.toggleGlow(), attrs: { title: T.map.glowTip, 'aria-pressed': 'true' } });
    el.pArchived = pill(T.map.pillArchived, { onClick: () => M.toggleArchived(), attrs: { title: T.map.archivedTip, 'aria-pressed': 'false' } });
    el.pGhosts = pill(T.map.pillGhosts, { onClick: () => M.toggleGhosts(), attrs: { title: T.map.ghostsTip, 'aria-pressed': 'true' } });
    el.pFocus = pill(T.map.pillFocus, { onClick: () => M.toggleFocus(), attrs: { title: T.map.focusTip, 'aria-pressed': 'false' } });
    el.pDepth1 = pill(T.map.pillStep1, { class: 'pill-seg-l', onClick: () => M.setFocus(true, 1), attrs: { title: T.map.depth1 } });
    el.pDepth2 = pill(T.map.pillStep2, { class: 'pill-seg-r', onClick: () => M.setFocus(true, 2), attrs: { title: T.map.depth2 } });
    el.segView = h('span', { class: 'pill-seg' }, el.p3d, el.p2d);
    el.segDepth = h('span', { class: 'pill-seg', hidden: true }, el.pDepth1, el.pDepth2);
    row2.append(el.pLabels, el.segView, el.pGlow, el.pArchived, el.pGhosts, el.pFocus, el.segDepth);
    el.pills.append(row1, row2);
  }

  function updatePills() {
    if (!el.pLabels) return;
    const modeText = st.labels === 'hubs' ? T.map.pillLabels : st.labels === 'all' ? T.map.pillLabelsAll : T.map.pillLabelsOff;
    el.pLabels.textContent = modeText;
    el.pLabels.classList.toggle('is-on', st.labels !== 'off');
    el.pLabels.setAttribute('aria-pressed', String(st.labels !== 'off'));
    SC.REGION_ORDER.forEach((key) => {
      const on = !st.hidden.has(key);
      const r = SC.REGIONS[key];
      el.pRegions[key].classList.toggle('is-on', on);
      el.pRegions[key].setAttribute('aria-pressed', String(on));
      el.pRegions[key].title = T.map.regionPillTip(r.label, r.holds, on);
    });
    el.p3d.classList.toggle('is-on', st.view === '3d');
    el.p2d.classList.toggle('is-on', st.view === '2d');
    el.p3d.setAttribute('aria-pressed', String(st.view === '3d'));
    el.p2d.setAttribute('aria-pressed', String(st.view === '2d'));
    el.p3d.disabled = !R3 && !(root.BrainVendor && webglOk());
    el.pGlow.classList.toggle('is-on', st.glow);
    el.pGlow.setAttribute('aria-pressed', String(st.glow));
    el.pArchived.classList.toggle('is-on', st.showArchived);
    el.pArchived.setAttribute('aria-pressed', String(st.showArchived));
    el.pGhosts.classList.toggle('is-on', st.showGhosts);
    el.pGhosts.setAttribute('aria-pressed', String(st.showGhosts));
    const hasNote = !!st.selectedId;
    el.pFocus.disabled = !hasNote && !st.focusId;
    el.pFocus.classList.toggle('is-on', !!st.focusId);
    el.pFocus.setAttribute('aria-pressed', String(!!st.focusId));
    el.segDepth.hidden = !st.focusId;
    el.pDepth1.classList.toggle('is-on', st.focusDepth === 1);
    el.pDepth2.classList.toggle('is-on', st.focusDepth === 2);
    el.hint.textContent = st.view === '3d' ? T.map.hint3d : T.map.hint2d;
  }

  function updateEmpty() {
    const notes = noteNodes();
    let kind = '';
    if (!store().notes.size) kind = 'none';
    else if (notes.length && notes.every((n) => st.hidden.has(n.region))) kind = 'hidden';
    else if (hl && hl.searchActive && hl.matchCount === 0) kind = 'nomatch';
    else if (!R) kind = 'broken';
    ui.clear(el.empty);
    el.empty.hidden = !kind;
    if (!kind) return;
    let node;
    if (kind === 'none') {
      // no notes: the words say to ask Claude (there is no button; the page cannot load a folder)
      node = P.emptyState({ icon: 'brain', title: T.map.emptyNoneTitle, text: T.map.emptyNoneText });
    } else if (kind === 'hidden') {
      node = P.emptyState({ icon: 'eyeoff', title: T.map.emptyHiddenTitle, text: T.map.emptyHiddenText, button: { label: T.map.showAll, onClick: () => M.showAll() } });
    } else if (kind === 'nomatch') {
      node = P.emptyState({ icon: 'search', title: T.map.emptyNoMatchTitle, text: T.map.emptyNoMatchText });
    } else {
      node = P.emptyState({ icon: 'warn', title: T.map.emptyBrokenTitle, text: T.map.emptyBrokenText });
    }
    el.empty.append(node);
  }

  function updateOverlays() {
    renderLegend();
    updatePills();
    updateEmpty();
    const links = graph ? graph.links.filter((l) => l.kind === 'link').length : 0;
    el.stats.textContent = T.map.stats(noteNodes().length, links);
    scheduleObstacles();
  }

  /**
   * Tell the maps where the boxes on top of them are (legend, buttons, counts, hint), in map pixels, so no name is drawn
   * under one of them. Read a moment after the screen changed, and again whenever the map is resized.
   */
  function scheduleObstacles() {
    if (obstacleRaf || !host) return;
    obstacleRaf = requestAnimationFrame(() => {
      obstacleRaf = 0;
      const hb = host.getBoundingClientRect();
      if (!hb.width) return;
      const rects = [];
      const add = (node) => {
        if (!node || node.hidden) return;
        const b = node.getBoundingClientRect();
        if (b.width < 2 || b.height < 2) return;
        rects.push({ x: b.left - hb.left - 3, y: b.top - hb.top - 3, w: b.width + 6, h: b.height + 6 });
      };
      add(el.legend);
      add(el.hint);
      add(el.statsBox);
      el.pills.querySelectorAll('.pill').forEach(add);
      if (R3) R3.setObstacles(rects);
      if (R2) R2.setObstacles(rects);
      M._obstacles = rects;
    });
  }

  /* ---------- building the screen ---------- */

  M.init = function (container) {
    host = container;
    host.classList.add('map-host');
    host3 = h('div', { class: 'map-r3d' });
    host2 = h('div', { class: 'map-r2d', hidden: true });
    el.stage = h('div', { class: 'map-stage' }, host3, host2);

    el.find = h('input', {
      type: 'text',
      class: 'legend-find',
      placeholder: T.map.findPlaceholder,
      'aria-label': T.map.findLabel,
      spellcheck: false,
      autocomplete: 'off',
    });
    el.findClear = h('button', { type: 'button', class: 'btn btn-ghost btn-icon legend-find-clear', title: T.map.findClear, 'aria-label': T.map.findClear, hidden: true, onClick: () => M.setSearch('') }, ACB.icons.icon('close', 14));
    el.findNote = h('div', { class: 'legend-find-note mono', 'aria-live': 'polite' });
    const onFind = U.debounce(() => M.setSearch(el.find.value, true), 120);
    el.find.addEventListener('input', onFind);
    el.find.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && el.find.value) {
        e.stopPropagation();
        M.setSearch('');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        onFind.flush(); // use what is typed right now
        M.nextMatch(e.shiftKey ? -1 : 1);
      }
    });
    el.legendRows = h('div', { class: 'legend-rows' });
    el.legendTotal = h('div', { class: 'legend-total mono' });
    el.pAll = pill(T.map.pillAll, { class: 'pill-mini', onClick: () => M.showAll(), attrs: { title: T.map.allTip } });
    el.pNone = pill(T.map.pillNone, { class: 'pill-mini', onClick: () => M.hideAll(), attrs: { title: T.map.noneTip } });
    el.legend = h(
      'section',
      { class: 'legend glass', 'aria-label': T.map.legendTitle },
      h('div', { class: 'legend-head' }, h('div', { class: 'legend-title' }, T.map.legendTitle), h('div', { class: 'legend-bulk' }, el.pAll, el.pNone)),
      h('div', { class: 'legend-find-row' }, el.find, el.findClear),
      el.findNote,
      el.legendRows,
      el.legendTotal
    );
    el.pills = h('div', { class: 'map-pills glass-soft' });
    el.hint = h('div', { class: 'map-hint glass-soft' });
    el.fit = h('button', { type: 'button', class: 'pill', title: T.map.fitTip, onClick: () => M.fit() }, T.map.pillFit);
    el.stats = h('span', { class: 'map-stats-text mono' });
    el.statsBox = h('div', { class: 'map-stats glass-soft' }, el.stats, el.fit);
    el.tip = h('div', { class: 'map-tooltip', role: 'tooltip' });
    el.empty = h('div', { class: 'map-empty', hidden: true });
    host.append(el.stage, el.legend, el.pills, el.hint, el.statsBox, el.empty, el.tip);
    buildPills();

    // remembered choices
    const p = ACB.prefs;
    st.view = p.get('view') === '2d' ? '2d' : '3d';
    st.labels = LABEL_MODES.indexOf(p.get('labels')) >= 0 ? p.get('labels') : 'hubs';
    st.glow = p.get('glow') !== false;
    st.showArchived = !!p.get('showArchived');
    st.showGhosts = p.get('showGhosts') !== false;
    st.hidden = new Set((p.get('hidden') || []).filter((k) => SC.isRegion(k)));

    // pointer position for the hover card, and "no card while dragging"
    host.addEventListener('pointermove', (e) => {
      const r = host.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.cx = e.clientX;
      pointer.cy = e.clientY;
      if (el.tip.classList.contains('is-on')) positionTip();
    });
    host.addEventListener('pointerdown', () => {
      pointer.down = true;
      hideTip();
    });
    window.addEventListener('pointerup', () => {
      pointer.down = false;
    });
    host.addEventListener('pointerleave', clearHover);
    ACB.bus.on('overlay', clearHover); // a box, menu or the search opened over the map
    // a box or menu opening over a pointer that has not moved, or the pointer going to a button: the card goes
    ['pointerover'].forEach((t) =>
      host.addEventListener(t, (e) => {
        if (e.target && !host3.contains(e.target) && !host2.contains(e.target)) clearHover();
      })
    );
    host.addEventListener('wheel', hideTip, { passive: true });

    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => {
          if (R) R.resize();
          scheduleObstacles();
        });
      }).observe(host);
    }

    buildGraph();
    hl = GC.computeHighlight(graph, store(), stateForHighlight());
    M.setView(st.view, true);
    updateOverlays();
  };

  /* ---------- public: data and look ---------- */

  /** The notes changed (a newer copy of the notes was loaded). Rebuild the graph; the renderers skip work if nothing moved. */
  M.update = function () {
    if (!host) return;
    // a focus note that no longer exists ends focus mode
    if (st.focusId && !store().get(st.focusId)) st.focusId = null;
    if (st.selectedId && !store().get(st.selectedId)) st.selectedId = null;
    buildGraph();
    hl = GC.computeHighlight(graph, store(), stateForHighlight());
    feed();
    updateOverlays();
  };

  M.setTheme = function (theme) {
    if (R3) R3.setTheme(theme);
    if (R2) R2.setTheme(theme);
    if (hl && R) R.applyHighlight(hl); // (a new look does not move the camera; the 3D map keeps it outside the cloud of dots by itself)
  };

  /** Switch between 3D and 2D. `quiet`: not a click by Leon (start-up or a fallback), so no message and nothing is remembered. */
  M.setView = function (kind, quiet) {
    let k = kind === '2d' ? '2d' : '3d';
    let r = ensure(k);
    if (!r && k === '3d') {
      if (!quiet) ui.toast(T.map.no3d, { kind: 'warn' });
      k = '2d';
      r = ensure('2d');
      quiet = true; // a fallback must never become Leon's saved choice
    }
    const prev = R;
    R = r;
    st.view = k;
    if (!quiet) ACB.prefs.set('view', k);
    host3.hidden = k !== '3d';
    host2.hidden = k !== '2d';
    if (prev && prev !== R) prev.pause();
    if (R) {
      R.resize();
      if (graph) feed();
      if (!covered) R.resume();
      // the flat map fits itself after its first layout; the 3D map starts from its own camera
      if (st.selectedId && !covered) R.flyTo(st.selectedId, neighboursOf(st.selectedId));
    }
    updateOverlays();
  };

  M.setCovered = function (isCovered) {
    if (covered === isCovered) return;
    covered = isCovered;
    if (!R) return;
    if (covered) {
      clearHover();
      R.pause();
    } else {
      R.resize();
      R.resume();
      M.restoreView();
    }
  };

  /**
   * Coming back to the map from another page: if the camera was left right up close, bring it back to a sensible view.
   * With a note open that is the note and its neighbours; with none open it is the whole brain.
   * (The 3D camera cannot be closer than the cloud's radius + 60 to the middle of the brain any more, so this rarely has
   * anything to do there; the flat map can still be zoomed in.)
   */
  M.restoreView = function () {
    if (!R || st.focusId) return;
    const d = R.cameraDistance ? R.cameraDistance() : 0;
    const tooClose = st.view === '3d' ? d > 0 && d < 300 : d > 2.5;
    if (!tooClose) return;
    if (st.selectedId) R.flyTo(st.selectedId, neighboursOf(st.selectedId));
    else R.fitTo(null);
  };

  /** The note open in the side panel. `fly`: move the camera to it (and its neighbours). */
  M.setSelected = function (id, fly) {
    const changed = id !== st.selectedId;
    st.selectedId = id || null;
    if (id) {
      const n = store().get(id);
      if (n && st.hidden.has(n.region)) {
        // Its region has to show while its note is open. That is for this visit only: it is NOT saved. (A click on a region saves
        // the set of hidden regions as it looks then.)
        st.hidden.delete(n.region);
      }
      if (n && n.archived && !st.showArchived) {
        // An archived note is open, so its dot has to be on the map. That is for this visit only: it is NOT saved as Leon's
        // choice (the Archived button still saves what he clicks). After a reload the map is as he left it.
        st.showArchived = true;
        M.update();
      }
    }
    if (st.focusId) st.focusId = id || null;
    refreshHighlight();
    if (!R || !id || !fly || covered) return;
    if (st.focusId) M.refit();
    else if (changed || fly === 'force') R.flyTo(id, neighboursOf(id));
  };

  /** What the find box matches: the dots that are shown and not faded. */
  function matchIds() {
    if (!graph || !hl || !hl.searchActive) return [];
    return graph.nodes.filter((n) => !hl.hiddenIds.has(n.id) && !hl.dimIds.has(n.id)).map((n) => n.id);
  }

  /** Bring every match into view (after Leon stopped typing), so a match is never off screen. */
  function frameMatches() {
    if (!R || covered || !hl || !hl.searchActive) return;
    const ids = matchIds();
    if (ids.length) R.fitTo(new Set(ids));
  }

  M.setSearch = function (text, fromInput) {
    st.search = String(text || '');
    if (!fromInput && el.find) el.find.value = st.search;
    matchIdx = -1;
    refreshHighlight();
    clearTimeout(findTimer);
    if (hl && hl.searchActive && hl.matchCount > 0) findTimer = setTimeout(frameMatches, fromInput ? 250 : 0);
    // (clearing the find box leaves the camera where it is: the 3D camera is never inside the cloud of dots, so there is nothing to put right)
  };

  /**
   * Go to the next match of the find box (dir = 1) or the one before (dir = -1). A note opens in the side panel and the
   * map flies to it; a note that is not written yet is only centred. Returns true if there was a match.
   */
  M.nextMatch = function (dir) {
    const ids = matchIds().sort((a, b) => graph.byId.get(a).title.localeCompare(graph.byId.get(b).title));
    if (!ids.length) return false;
    clearTimeout(findTimer); // going to one match: the "show all matches" move would only pull the camera away again
    matchIdx = matchIdx < 0 ? (dir > 0 ? 0 : ids.length - 1) : (matchIdx + dir + ids.length) % ids.length;
    const id = ids[matchIdx];
    el.findNote.textContent = T.map.matchAt(matchIdx + 1, ids.length);
    const node = graph.byId.get(id);
    if (node.kind === 'ghost') {
      if (R) R.flyTo(id, neighboursOf(id));
    } else app().openNote(id);
    return true;
  };

  M.focusSearch = function () {
    if (el.find) {
      el.find.focus();
      el.find.select();
    }
  };

  /* ---------- public: regions, labels, glow ---------- */

  M.toggleRegion = function (key) {
    if (st.hidden.has(key)) st.hidden.delete(key);
    else st.hidden.add(key);
    persistHidden();
    refreshHighlight();
  };
  M.showAll = function () {
    st.hidden = new Set();
    persistHidden();
    refreshHighlight();
  };
  M.hideAll = function () {
    st.hidden = new Set(SC.REGION_ORDER);
    persistHidden();
    refreshHighlight();
  };
  M.showOnly = function (key) {
    st.hidden = new Set(SC.REGION_ORDER.filter((k) => k !== key));
    persistHidden();
    refreshHighlight();
  };

  M.cycleLabels = function () {
    st.labels = LABEL_MODES[(LABEL_MODES.indexOf(st.labels) + 1) % LABEL_MODES.length];
    ACB.prefs.set('labels', st.labels);
    if (R3) R3.setLabels(st.labels);
    if (R2) R2.setLabels(st.labels);
    refreshHighlight();
    return st.labels;
  };

  M.toggleGlow = function () {
    st.glow = !st.glow;
    ACB.prefs.set('glow', st.glow);
    if (R3) R3.setGlow(st.glow);
    if (R2) R2.setGlow(st.glow);
    updatePills();
    return st.glow;
  };

  M.toggleArchived = function () {
    st.showArchived = !st.showArchived;
    ACB.prefs.set('showArchived', st.showArchived);
    M.update();
  };

  M.toggleGhosts = function () {
    st.showGhosts = !st.showGhosts;
    ACB.prefs.set('showGhosts', st.showGhosts);
    M.update();
  };

  /* ---------- public: focus and camera ---------- */

  function focusSet() {
    if (!st.focusId || !graph || !hl) return null;
    return GC.neighbourhood(graph, st.focusId, st.focusDepth, hl.hiddenIds);
  }

  M.setFocus = function (on, depth) {
    if (depth) st.focusDepth = depth === 2 ? 2 : 1;
    if (on) {
      if (!st.selectedId || !graph.byId.has(st.selectedId)) {
        ui.toast(T.map.focusNeedsNote, { kind: 'info' });
        return;
      }
      if (!(graph.adj.get(st.selectedId) || new Set()).size) {
        ui.toast(T.map.focusNoLinks, { kind: 'info' });
        return;
      }
      st.focusId = st.selectedId;
    } else {
      st.focusId = null;
    }
    refreshHighlight();
    if (on) M.refit();
    else if (R && st.selectedId) R.flyTo(st.selectedId, neighboursOf(st.selectedId));
  };

  M.toggleFocus = function () {
    M.setFocus(!st.focusId, st.focusDepth);
  };

  M.isFocus = () => !!st.focusId;

  /** Fit the camera to the focus neighbourhood. */
  M.refit = function () {
    const set = focusSet();
    if (R && set) R.fitTo(set);
  };

  /** Show the whole brain again from the starting angle. */
  M.fit = function () {
    if (!R) return;
    const set = focusSet();
    if (set) R.fitTo(set);
    else R.fitTo(null, { resetAngle: true });
  };

  M.focusNote = (id) => {
    if (R && id) R.flyTo(id, neighboursOf(id));
  };

  M.view = () => st.view;
  M.labelsMode = () => st.labels;
  M.glowOn = () => st.glow;

  /** Read-only facts for the browser tests. This function exists only when the page is opened with ?test=1 (see the end of this file). */
  function debugFacts() {
    const dots = R && R.dotSizes ? R.dotSizes() : null;
    const cam = R && R.cameraInfo ? R.cameraInfo() : null;
    return {
      view: st.view,
      hidden: Array.from(st.hidden),
      search: st.search,
      focusId: st.focusId,
      selectedId: st.selectedId,
      hoverId: st.hoverId,
      tipOn: !!(el.tip && el.tip.classList.contains('is-on')),
      labels: st.labels,
      glow: st.glow,
      nodes: graph ? graph.nodes.length : 0,
      visibleNodes: R ? R.visibleNodeCount() : 0,
      matchCount: hl ? hl.matchCount : 0,
      dimCount: hl ? hl.dimIds.size : 0,
      stats: R ? R.stats() : null,
      cameraDistance: R && R.cameraDistance ? R.cameraDistance() : 0,
      // the biggest drawn dot core in CSS pixels (radius), and where the camera is compared with the cloud of dots
      maxDotRadiusPx: dots ? dots.maxDotRadiusPx : 0,
      dots,
      cameraClearance: cam ? cam.cameraClearance : null,
      cameraToFramed: cam ? cam.cameraToFramed : null,
      cloudRadius: cam ? cam.cloudRadius : null,
      cloudCenter: cam ? cam.center : null,
      cameraPosition: cam ? cam.position : null,
      flying: !!(R && R.isFlying && R.isFlying()),
      showArchived: st.showArchived,
      clusters: R && R.regionClusters ? R.regionClusters() : [],
      obstacles: M._obstacles || [],
      has3d: !!R3,
      has2d: !!R2,
      screenPosOf: (id) => (R ? R.screenPosOf(id) : null),
      worldPosOf: (id) => (R && R.worldPosOf ? R.worldPosOf(id) : null),
    };
  }
  if (U.testMode) M.debug = debugFacts;

  ACB.views.map = M;
})(window);
