/* Acme Brain - graph-common.js
 * What both map renderers share: building the node and link lists from the store, the
 * highlight state (hidden regions, search dimming, focus mode, hover), and colour helpers.
 * No drawing here.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const SC = ACB.schema;
  const SR = ACB.search;
  const T = ACB.T;
  let GC = null; // this module's own exports; the sprite drawing functions below use it (set at the bottom)

  /** Dot radius in world units: 3 + 2.4 * sqrt(links) "pixels at distance 520", about 0.6 units per pixel. */
  function radiusFor(degree, isHome) {
    if (isHome) return 10.2;
    return Math.min(10.2, (3 + 2.4 * Math.sqrt(degree)) * 0.6);
  }
  const GHOST_RADIUS = 2.1;

  /**
   * Build the map data.
   * opts: { showArchived, showGhosts }
   * Returns { nodes, links, byId, adj, signature, metaSignature }
   *   node: { id, title, kind: 'note'|'ghost', region, type, status, description, degree, r, home, archived, ax, ay, az, tags }
   *   link: { source: id, target: id, kind: 'link'|'ghost', cross: bool }
   */
  function buildGraph(store, opts) {
    opts = opts || {};
    const showArchived = !!opts.showArchived;
    const showGhosts = opts.showGhosts !== false;
    const notes = store
      .all()
      .filter((n) => showArchived || !n.archived)
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const idSet = new Set(notes.map((n) => n.id));
    const nodes = [];
    const links = [];
    const byId = new Map();
    const pairs = new Set();

    for (const n of notes) {
      const isHome = n.type === 'home' || n.path.toLowerCase() === 'home.md';
      const a = SC.anchorFor(n.region, n.id, isHome, U.hash32);
      const degree = store.degreeOf(n.id);
      const node = {
        id: n.id,
        title: n.title,
        kind: 'note',
        region: n.region,
        type: n.type,
        status: n.status,
        description: n.description,
        tags: n.tags,
        degree,
        r: radiusFor(degree, isHome),
        home: isHome,
        archived: n.archived,
        ax: a.x,
        ay: a.y,
        az: a.z,
      };
      nodes.push(node);
      byId.set(node.id, node);
    }
    for (const n of notes) {
      for (const l of n.links) {
        const tid = l.resolvedId;
        if (!tid || tid === n.id || !idSet.has(tid)) continue;
        const key = n.id < tid ? n.id + '\n' + tid : tid + '\n' + n.id;
        if (pairs.has(key)) continue;
        pairs.add(key);
        const a = byId.get(n.id);
        const b = byId.get(tid);
        links.push({ source: a.id, target: b.id, kind: 'link', cross: a.region !== b.region });
      }
    }
    if (showGhosts) {
      const ghosts = Array.from(store.ghosts.values()).sort((a, b) => (a.key < b.key ? -1 : 1));
      for (const g of ghosts) {
        const from = Array.from(g.fromIds).sort();
        const first = byId.get(from[0]);
        if (!first) continue;
        const node = {
          id: 'ghost:' + g.key,
          title: g.title,
          kind: 'ghost',
          region: first.region,
          type: '',
          status: '',
          description: T.reader.notWritten,
          tags: [],
          degree: g.fromIds.size,
          r: GHOST_RADIUS,
          home: false,
          archived: false,
          ax: first.ax,
          ay: first.ay,
          az: first.az,
        };
        nodes.push(node);
        byId.set(node.id, node);
        for (const fid of from) {
          const f = byId.get(fid);
          if (f) links.push({ source: f.id, target: node.id, kind: 'ghost', cross: false });
        }
      }
    }
    const adj = new Map();
    nodes.forEach((n) => adj.set(n.id, new Set()));
    links.forEach((l) => {
      adj.get(l.source).add(l.target);
      adj.get(l.target).add(l.source);
    });
    const signature = U.hash32(
      nodes.map((n) => n.id + '|' + n.region + '|' + n.degree + '|' + (n.archived ? 1 : 0)).join('\n') +
        '\n#\n' +
        links.map((l) => l.source + '>' + l.target + ':' + l.kind).join('\n')
    );
    const metaSignature = U.hash32(nodes.map((n) => n.id + '|' + n.title + '|' + n.description + '|' + n.type + '|' + n.status + '|' + n.tags.join(',')).join('\n'));
    return { nodes, links, byId, adj, signature, metaSignature };
  }

  /** Walk `depth` steps out from `startId`, both directions, never through hidden nodes. */
  function neighbourhood(graph, startId, depth, hiddenIds) {
    const seen = new Set([startId]);
    let frontier = [startId];
    for (let d = 0; d < depth; d++) {
      const next = [];
      for (const id of frontier) {
        for (const nb of graph.adj.get(id) || []) {
          if (seen.has(nb) || (hiddenIds && hiddenIds.has(nb))) continue;
          seen.add(nb);
          next.push(nb);
        }
      }
      frontier = next;
    }
    return seen;
  }

  /**
   * Work out how every node should look.
   * st: { hiddenRegions:Set, search, focusId, focusDepth, selectedId, hoverId, labelMode }
   */
  function computeHighlight(graph, store, st) {
    const hiddenIds = new Set();
    const dimIds = new Set();
    for (const n of graph.nodes) if (st.hiddenRegions.has(n.region)) hiddenIds.add(n.id);

    const words = String(st.search || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    let matchCount = 0;
    let visibleCount = 0;
    if (words.length) {
      for (const n of graph.nodes) {
        if (hiddenIds.has(n.id)) continue;
        let m;
        if (n.kind === 'ghost') m = words.every((w) => n.title.toLowerCase().indexOf(w) >= 0);
        else {
          const note = store.get(n.id);
          m = note ? SR.quickMatch(note, words) : false;
        }
        if (m) matchCount++;
        else dimIds.add(n.id);
      }
    }
    let focusSet = null;
    if (st.focusId && graph.byId.has(st.focusId)) {
      focusSet = neighbourhood(graph, st.focusId, st.focusDepth === 2 ? 2 : 1, hiddenIds);
      for (const n of graph.nodes) if (!hiddenIds.has(n.id) && !focusSet.has(n.id)) dimIds.add(n.id);
    }
    const neighbourIds = new Set();
    const centre = st.hoverId || st.selectedId;
    if (centre && graph.adj.has(centre)) graph.adj.get(centre).forEach((x) => neighbourIds.add(x));
    if (focusSet) focusSet.forEach((x) => neighbourIds.add(x));

    // hubs: the 40 best linked notes, plus Home
    const hubIds = new Set();
    graph.nodes
      .filter((n) => n.kind === 'note' && !hiddenIds.has(n.id) && !n.archived)
      .sort((a, b) => b.degree - a.degree || (a.title < b.title ? -1 : 1))
      .slice(0, 40)
      .forEach((n) => hubIds.add(n.id));
    graph.nodes.forEach((n) => {
      if (n.home) hubIds.add(n.id);
      if (!hiddenIds.has(n.id)) visibleCount++;
    });
    return {
      hiddenIds,
      dimIds,
      neighbourIds,
      hubIds,
      hoverId: st.hoverId || null,
      selectedId: st.selectedId || null,
      focusActive: !!focusSet,
      focusId: focusSet ? st.focusId : null,
      searchActive: words.length > 0,
      matchCount,
      visibleCount,
      labelMode: st.labelMode || 'hubs',
    };
  }

  /** Should this node have a text label now? */
  function wantsLabel(node, hl) {
    if (hl.hiddenIds.has(node.id)) return false;
    if (node.id === hl.hoverId || node.id === hl.selectedId) return true;
    if (hl.focusActive && hl.neighbourIds.has(node.id)) return true;
    if (hl.searchActive && !hl.dimIds.has(node.id)) return node.kind === 'note';
    if (node.kind === 'ghost') return false;
    if (hl.dimIds.has(node.id)) return false;
    if (hl.neighbourIds.has(node.id) && (hl.hoverId || hl.selectedId)) return true;
    if (hl.labelMode === 'off') return false;
    if (hl.labelMode === 'all') return true;
    return hl.hubIds.has(node.id);
  }

  /* ---------- colour helpers ---------- */

  function hexToRgb(hex) {
    const h = String(hex).replace('#', '');
    const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function rgbCss(c, a) {
    return a == null || a >= 1
      ? 'rgb(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ')'
      : 'rgba(' + Math.round(c.r) + ',' + Math.round(c.g) + ',' + Math.round(c.b) + ',' + a + ')';
  }
  /** Mix colour a toward colour b by t (0..1). Both are #hex. Returns { r, g, b }. */
  function mix(a, b, t) {
    const x = hexToRgb(a);
    const y = hexToRgb(b);
    return { r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t };
  }
  function regionHex(region, theme) {
    const r = SC.REGIONS[region] || SC.REGIONS.stem;
    return theme === 'light' ? r.light : r.dark;
  }

  /** The map background colours for each theme. */
  const BG = {
    dark: { inner: '#121826', mid: '#0B0E14', outer: '#080A10', flat: '#0B0E14' },
    light: { inner: '#F4F6FB', mid: '#EEF1F7', outer: '#E6EAF2', flat: '#EEF1F7' },
  };

  const reducedMotion = () => {
    try {
      return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {
      return false;
    }
  };

  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  /* ---------- sprite drawing (canvas 2D), used by the 3D sprites and the 2D view ---------- */

  function core(ctx, S, hex, th) {
    const c = S / 2;
    const rad = S * 0.385;
    if (th === 'light') {
      ctx.beginPath();
      ctx.arc(c, c, rad, 0, Math.PI * 2);
      ctx.fillStyle = hex;
      ctx.fill();
      ctx.lineWidth = S * 0.02;
      ctx.strokeStyle = GC.rgbCss(GC.mix(hex, '#000000', 0.3));
      ctx.stroke();
      return;
    }
    const g = ctx.createRadialGradient(c, c, 0, c, c, rad);
    g.addColorStop(0, GC.rgbCss(GC.mix(hex, '#ffffff', 0.5)));
    g.addColorStop(0.45, GC.rgbCss(GC.mix(hex, '#ffffff', 0.24)));
    g.addColorStop(0.7, GC.rgbCss(GC.mix(hex, '#ffffff', 0.04)));
    g.addColorStop(1, hex);
    ctx.beginPath();
    ctx.arc(c, c, rad, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = S * 0.014;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.stroke();
  }

  function halo(ctx, S, hex, th) {
    const c = S / 2;
    const rgb = GC.hexToRgb(hex);
    const css = (a) => 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + a + ')';
    if (th === 'light') {
      const g = ctx.createRadialGradient(c, c, 0, c, c, S * 0.46);
      g.addColorStop(0, css(0.18));
      g.addColorStop(0.9, css(0.18));
      g.addColorStop(1, css(0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
      return;
    }
    const g = ctx.createRadialGradient(c, c, 0, c, c, S / 2);
    g.addColorStop(0, css(0.24));
    g.addColorStop(0.2, css(0.15));
    g.addColorStop(0.45, css(0.06));
    g.addColorStop(0.72, css(0.018));
    g.addColorStop(1, css(0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }

  function regionGlow(ctx, S, hex) {
    const c = S / 2;
    const rgb = GC.hexToRgb(hex);
    const css = (a) => 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + a + ')';
    const g = ctx.createRadialGradient(c, c, 0, c, c, S / 2);
    g.addColorStop(0, css(1));
    g.addColorStop(0.3, css(0.55));
    g.addColorStop(0.62, css(0.17));
    g.addColorStop(1, css(0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }

  function ring(ctx, S, color, radiusFrac, widthFrac, dash) {
    const c = S / 2;
    ctx.beginPath();
    ctx.arc(c, c, S * radiusFrac, 0, Math.PI * 2);
    ctx.lineWidth = S * widthFrac;
    ctx.strokeStyle = color;
    if (dash) ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function archived(ctx, S, hex) {
    const c = S / 2;
    ctx.beginPath();
    ctx.arc(c, c, S * 0.3, 0, Math.PI * 2);
    const rgb = GC.hexToRgb(hex);
    ctx.fillStyle = 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',0.4)';
    ctx.fill();
    ring(ctx, S, 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',0.7)', 0.38, 0.018, [S * 0.05, S * 0.04]);
  }


  const draw = { core, halo, regionGlow, ring, archived };

  GC = ACB.graphCommon = {
    draw,
    buildGraph,
    neighbourhood,
    computeHighlight,
    wantsLabel,
    radiusFor,
    hexToRgb,
    rgbCss,
    mix,
    regionHex,
    BG,
    reducedMotion,
    easeInOutCubic,
    GHOST_RADIUS,
  };
})(window);
