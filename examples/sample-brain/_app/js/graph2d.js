/* Acme Brain - graph2d.js
 * The flat map. Same notes, same colours, same regions as the 3D atlas, drawn on a canvas with
 * force-graph (bundled in vendor/brain-graph.js). Pan and zoom only. The regions sit where they do in a
 * side view of a brain: front on the left, back on the right.
 * Names never cover another dot, another name or a button on top of the map (mapmath.js does the placing), and the
 * hover card follows the real pointer only, as in the 3D map.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const GC = ACB.graphCommon;
  const SC = ACB.schema;
  const MM = ACB.mapmath;

  const SPREAD = 1.7;
  const PX_PER_UNIT = 1 / 0.6; // the 3D radius units back to pixels at zoom 1
  const CORE_FRACTION = 0.77; // how much of a core texture the disc fills
  const MAX_DOT_PX = MM.MAX_DOT_PX; // 22: no dot's solid core is ever drawn more than this many screen pixels in RADIUS, at any zoom
  const TEXT3 = { dark: [122, 132, 153], light: [104, 114, 138] };
  const TEXT2 = { dark: '#A6AFC2', light: '#47516A' };
  const TEXT1 = { dark: '#E6EAF2', light: '#151A26' };
  const FONT = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

  /** Side view: front (+z) on the left, up (+y) at the top. */
  function anchor2d(n) {
    return { x: -n.az * SPREAD, y: -n.ay * SPREAD };
  }

  function create() {
    const V = root.BrainVendor;
    const R = { kind: '2d', ready: false };
    let G = null;
    let host = null;
    let wrap = null;
    let theme = 'dark';
    let glowOn = true;
    let graph = null;
    let libNodes = [];
    let libLinks = [];
    let hl = null;
    let events = { click() {}, hover() {}, background() {}, fatal() {}, glowOff() {} };
    let width = 800;
    let height = 600;
    let engineRunning = false;
    let selectionSince = 0;
    let sprites = null;
    let redrawTimer = null;
    let firstFit = true;
    let labelOf = new Map(); // title -> the short name shown on the map
    let obstacles = []; // boxes on top of the map (legend, buttons), in map pixels
    // hover card: real pointer only (see graph3d.js)
    let pointerOnCanvas = false;
    let hoverArmed = false;
    let libHover = null;
    let flightUntil = 0;
    const posCache = new Map();
    const measureCtx = document.createElement('canvas').getContext('2d');
    const textWidthCache = new Map();

    /* ---------------------------------------------------------- sprites */

    function makeCanvas(size, draw) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      draw(c.getContext('2d'), size);
      return c;
    }

    function buildSprites() {
      const th = theme;
      sprites = { core: {}, halo: {}, glow: {}, archived: {} };
      SC.REGION_ORDER.forEach((key) => {
        const hex = GC.regionHex(key, th);
        sprites.core[key] = makeCanvas(128, (ctx, S) => GC.draw.core(ctx, S, hex, th));
        sprites.halo[key] = makeCanvas(128, (ctx, S) => GC.draw.halo(ctx, S, hex, th));
        sprites.glow[key] = makeCanvas(256, (ctx, S) => GC.draw.regionGlow(ctx, S, hex));
        sprites.archived[key] = makeCanvas(128, (ctx, S) => GC.draw.archived(ctx, S, hex));
      });
    }

    /* ---------------------------------------------------------- helpers */

    const rgba = (c, a) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
    const isHidden = (n) => !!(hl && hl.hiddenIds.has(n.id));
    const isDim = (n) => !!(hl && hl.dimIds.has(n.id));
    function radiusPx(n) {
      return n.r * PX_PER_UNIT;
    }
    /**
     * The radius a dot is drawn with, in map units, at this zoom (`scale` = screen pixels per map unit). Normally its own
     * radius (times 1.25 under the pointer), but never more than MAX_DOT_PX (22) pixels on the screen (architecture v3, 3.1; the
     * same rule as the 3D map): zoomed in, a dot would otherwise grow into a giant ball, because everything is drawn in map units.
     * The halo, the rings and the click area are worked out from this radius, so they shrink with the dot.
     */
    function dotRadius(n, scale, mult) {
      return Math.min(radiusPx(n) * (mult || 1), MAX_DOT_PX / scale);
    }
    function endNode(x) {
      return x && typeof x === 'object' ? x : null;
    }

    /* ---------------------------------------------------------- drawing */

    function drawLink(link, ctx, scale) {
      const a = endNode(link.source);
      const b = endNode(link.target);
      if (!a || !b || a.x == null || b.x == null) return;
      if (isHidden(a) || isHidden(b)) return;
      const dark = theme === 'dark';
      const dim = hl && (isDim(a) || isDim(b));
      const hot = hl && ((hl.hoverId && (a.id === hl.hoverId || b.id === hl.hoverId)) || (hl.selectedId && (a.id === hl.selectedId || b.id === hl.selectedId)));
      ctx.save();
      if (dark) ctx.globalCompositeOperation = 'lighter';
      if (link.kind === 'ghost') {
        ctx.setLineDash([4 / scale, 4 / scale]);
        ctx.strokeStyle = rgba(TEXT3[theme], dim && !hot ? (dark ? 0.03 : 0.06) : dark ? 0.22 : 0.35);
        ctx.lineWidth = 1 / scale;
      } else {
        let alpha = link.cross ? (dark ? 0.085 : 0.24) : dark ? 0.2 : 0.3;
        if (hot) alpha = dark ? 0.75 : 0.85;
        else if (dim) alpha = dark ? 0.03 : 0.06;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = (hot ? 1.5 : 1) / scale;
        if (link.cross && scale > 0.35) {
          const g = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
          g.addColorStop(0, GC.regionHex(a.region, theme));
          g.addColorStop(1, GC.regionHex(b.region, theme));
          ctx.strokeStyle = g;
        } else {
          ctx.strokeStyle = GC.regionHex(a.region, theme);
        }
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.restore();
    }

    function drawNode(node, ctx, scale) {
      if (node.x == null || isHidden(node)) return;
      const dark = theme === 'dark';
      const dim = isDim(node);
      const hover = hl && node.id === hl.hoverId;
      const r = dotRadius(node, scale, hover ? 1.25 : 1);
      const x = node.x;
      const y = node.y;
      if (node.kind === 'ghost') {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = 1 / scale;
        ctx.strokeStyle = rgba(TEXT3[theme], dim ? 0.05 : dark ? 0.55 : 0.6);
        ctx.stroke();
        return;
      }
      if (node.archived) {
        const s = (r * 2) / 0.62;
        ctx.globalAlpha = dim ? 0.1 : 1;
        ctx.drawImage(sprites.archived[node.region], x - s / 2, y - s / 2, s, s);
        ctx.globalAlpha = 1;
        return;
      }
      if (!dim && (dark ? glowOn : true)) {
        const hs = dark ? r * 6.4 : (r + 3 / scale) * 2.17;
        ctx.save();
        if (dark) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = hover ? 1 : 0.8;
        }
        ctx.drawImage(sprites.halo[node.region], x - hs / 2, y - hs / 2, hs, hs);
        ctx.restore();
      }
      const cs = (r * 2) / CORE_FRACTION;
      ctx.globalAlpha = dim ? 0.12 : 1;
      ctx.drawImage(sprites.core[node.region], x - cs / 2, y - cs / 2, cs, cs);
      ctx.globalAlpha = 1;
      if (node.home) {
        ctx.beginPath();
        ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
        ctx.lineWidth = 1.2 / scale;
        ctx.strokeStyle = dark ? 'rgba(230,236,245,' + (dim ? 0.08 : 0.5) + ')' : 'rgba(21,26,38,' + (dim ? 0.08 : 0.45) + ')';
        ctx.stroke();
      }
      if (hl && node.id === hl.selectedId) {
        ctx.beginPath();
        ctx.arc(x, y, r + 4 / scale, 0, Math.PI * 2);
        ctx.lineWidth = 2 / scale;
        ctx.strokeStyle = TEXT1[theme];
        ctx.stroke();
        const age = (performance.now() - selectionSince) / 1000;
        if (!GC.reducedMotion() && age < 5) {
          const k = (age % 1.6) / 1.6;
          ctx.beginPath();
          ctx.arc(x, y, (r + 4 / scale) * (1 + 0.9 * k), 0, Math.PI * 2);
          ctx.lineWidth = 1.5 / scale;
          ctx.globalAlpha = 0.5 * (1 - k);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    }

    function paintPointerArea(node, color, ctx, scale) {
      if (node.x == null || isHidden(node)) return;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x, node.y, Math.max(dotRadius(node, scale, 1) * 1.15, 7 / scale), 0, Math.PI * 2);
      ctx.fill();
    }

    function drawRegionGlows(ctx, scale) {
      if (theme !== 'dark' || !glowOn || !libNodes.length) return;
      const sums = {};
      libNodes.forEach((n) => {
        if (n.x == null || n.kind === 'ghost' || n.archived || isHidden(n)) return;
        const s = sums[n.region] || (sums[n.region] = { x: 0, y: 0, n: 0 });
        s.x += n.x;
        s.y += n.y;
        s.n += 1;
      });
      const faint = hl && (hl.focusActive || hl.searchActive);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = faint ? 0.04 : 0.1;
      Object.keys(sums).forEach((key) => {
        const s = sums[key];
        const cx = s.x / s.n;
        const cy = s.y / s.n;
        let sq = 0;
        libNodes.forEach((n) => {
          if (n.region === key && n.x != null && n.kind !== 'ghost' && !n.archived && !isHidden(n)) sq += (n.x - cx) * (n.x - cx) + (n.y - cy) * (n.y - cy);
        });
        const size = Math.max(160, Math.sqrt(sq / s.n) * 5 + 100);
        ctx.drawImage(sprites.glow[key], cx - size / 2, cy - size / 2, size, size);
      });
      ctx.restore();
    }

    function measure(text) {
      let w = textWidthCache.get(text);
      if (w == null) {
        measureCtx.font = '12px ' + FONT;
        w = measureCtx.measureText(text).width;
        textWidthCache.set(text, w);
        if (textWidthCache.size > 2000) textWidthCache.clear();
      }
      return w;
    }
    /** The short name shown on the map for a title (the full title is in the hover card). */
    const labelText = (t) => labelOf.get(t) || MM.fitText(t, MM.MAX_LABEL);

    /** A box in map pixels as a box in map units (what the labels are placed in). */
    function toWorld(r) {
      const a = G.screen2GraphCoords(r.x, r.y);
      const b = G.screen2GraphCoords(r.x + r.w, r.y + r.h);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    }

    function drawLabels(ctx, scale) {
      if (!hl || !G) return;
      const px = 1 / scale;
      const view = toWorld({ x: 0, y: 0, w: width, h: height });
      const dots = [];
      const cand = [];
      libNodes.forEach((n) => {
        if (n.x == null || isHidden(n)) return;
        if (n.x < view.x - 80 * px || n.x > view.x + view.w + 80 * px || n.y < view.y - 40 * px || n.y > view.y + view.h + 40 * px) return;
        const r = dotRadius(n, scale, n.id === hl.hoverId ? 1.25 : 1);
        if (!isDim(n)) dots.push({ id: n.id, x: n.x, y: n.y, r });
        if (GC.wantsLabel(n, hl)) cand.push({ n, r });
      });
      const prio = (n) => {
        if (n.id === hl.hoverId) return 1e9;
        if (n.id === hl.selectedId) return 1e9 - 1;
        if (hl.focusActive && hl.neighbourIds.has(n.id)) return 1e6 + n.degree;
        if (hl.neighbourIds.has(n.id)) return 1e5 + n.degree;
        return n.degree + (n.home ? 1000 : 0);
      };
      cand.sort((a, b) => prio(b.n) - prio(a.n));
      const list = cand.map((c) => {
        c.text = labelText(c.n.title);
        return { id: c.n.id, x: c.n.x, y: c.n.y, r: c.r, w: (measure(c.text) + 8) * px, h: 18 * px, forced: c.n.id === hl.hoverId || c.n.id === hl.selectedId };
      });
      const bounds = { x: view.x + 4 * px, y: view.y + 4 * px, w: view.w - 8 * px, h: view.h - 8 * px };
      const spots = MM.layoutLabels(list, dots, obstacles.map(toWorld), bounds, { max: 80, gap: 6 * px, pad: 2 * px, cell: 64 * px });
      ctx.save();
      ctx.font = 12 * px + 'px ' + FONT;
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      cand.forEach((c) => {
        const spot = spots.get(c.n.id);
        if (!spot) return;
        const hot = c.n.id === hl.hoverId || c.n.id === hl.selectedId;
        const tx = spot.x + 4 * px;
        const ty = spot.y + spot.h / 2;
        // a thin halo in the map colour keeps the text readable over links
        ctx.lineWidth = 3 * px;
        ctx.strokeStyle = theme === 'dark' ? 'rgba(11,14,20,0.85)' : 'rgba(238,241,247,0.9)';
        ctx.strokeText(c.text, tx, ty);
        ctx.fillStyle = hot ? TEXT1[theme] : TEXT2[theme];
        ctx.fillText(c.text, tx, ty);
      });
      ctx.restore();
    }

    function drawRegionTitles(ctx, scale) {
      const strength = Math.max(0, Math.min(1, (0.85 - scale) / 0.25)) * 0.75;
      if (strength <= 0.01) return;
      const sums = {};
      libNodes.forEach((n) => {
        if (n.x == null || n.kind === 'ghost' || n.archived || isHidden(n)) return;
        const s = sums[n.region] || (sums[n.region] = { x: 0, y: 0, n: 0, top: Infinity });
        s.x += n.x;
        s.y += n.y;
        s.n += 1;
        s.top = Math.min(s.top, n.y);
      });
      const px = 1 / scale;
      ctx.save();
      ctx.font = '500 ' + 11 * px + 'px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = strength;
      Object.keys(sums).forEach((key) => {
        const s = sums[key];
        ctx.fillStyle = GC.regionHex(key, theme);
        const name = SC.REGIONS[key].name.split('').join(String.fromCharCode(8202));
        ctx.fillText(name, s.x / s.n, s.top - 18 * px);
      });
      ctx.restore();
    }

    /* ---------------------------------------------------------- camera helpers */

    /** The hover card only follows a real pointer: on the map, moved since the last flight, and no flight under way. */
    function emitHover() {
      events.hover(pointerOnCanvas && hoverArmed && performance.now() > flightUntil ? libHover : null);
    }

    /** A flight moves dots under a pointer that has not moved: no hover card until it really moves again. */
    function startFlight(ms) {
      flightUntil = performance.now() + ms + 120;
      hoverArmed = false;
      emitHover();
    }

    function fitNodes(filter, ms, pad) {
      if (!G) return;
      const t = ms == null ? 700 : GC.reducedMotion() ? 0 : ms;
      startFlight(t);
      G.zoomToFit(t, pad == null ? 60 : pad, (n) => !isHidden(n) && (!filter || filter.has(n.id)));
    }

    /** Show these notes (a Set of ids) at a zoom that reads well: all of them in view, never zoomed in so far that dots are giant. */
    function frameNodes(ids, ms) {
      const pts = libNodes.filter((n) => n.x != null && !isHidden(n) && ids.has(n.id));
      if (!pts.length) return;
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      pts.forEach((n) => {
        const r = radiusPx(n);
        x0 = Math.min(x0, n.x - r);
        x1 = Math.max(x1, n.x + r);
        y0 = Math.min(y0, n.y - r);
        y1 = Math.max(y1, n.y + r);
      });
      const pad = 110;
      const k = Math.max(0.35, Math.min(1.6, Math.min((width - 2 * pad) / Math.max(1, x1 - x0), (height - 2 * pad) / Math.max(1, y1 - y0))));
      const t = ms == null ? 700 : GC.reducedMotion() ? 0 : ms;
      startFlight(t);
      G.centerAt((x0 + x1) / 2, (y0 + y1) / 2, t);
      G.zoom(k, t);
    }

    /* ---------------------------------------------------------- public API */

    R.mount = function (el, opts) {
      opts = opts || {};
      host = el;
      theme = opts.theme === 'light' ? 'light' : 'dark';
      glowOn = opts.glow !== false;
      events = Object.assign(events, opts.events || {});
      width = el.clientWidth || 800;
      height = el.clientHeight || 600;
      wrap = document.createElement('div');
      wrap.className = 'map2d';
      el.appendChild(wrap);
      buildSprites();

      G = V.ForceGraph()(wrap)
        .width(width)
        .height(height)
        .backgroundColor('rgba(0,0,0,0)')
        .nodeId('id')
        .nodeLabel(() => '')
        .linkLabel(() => '')
        .nodeRelSize(1)
        .nodeCanvasObjectMode(() => 'replace')
        .nodeCanvasObject(drawNode)
        .nodePointerAreaPaint(paintPointerArea)
        .linkCanvasObjectMode(() => 'replace')
        .linkCanvasObject(drawLink)
        .linkPointerAreaPaint(() => {})
        .linkDirectionalParticles(0)
        .enableNodeDrag(false)
        .minZoom(0.2)
        .maxZoom(8)
        .cooldownTicks(250)
        .warmupTicks(120)
        .d3AlphaDecay(0.03)
        .d3VelocityDecay(0.35)
        .autoPauseRedraw(true)
        .onRenderFramePre(drawRegionGlows)
        .onRenderFramePost((ctx, scale) => {
          drawRegionTitles(ctx, scale);
          drawLabels(ctx, scale);
        })
        .onNodeClick((n) => n && events.click(n.id))
        .onNodeHover((n) => {
          libHover = n ? n.id : null;
          emitHover();
        })
        .onBackgroundClick(() => events.background())
        .onEngineTick(() => {
          engineRunning = true;
        })
        .onEngineStop(() => {
          engineRunning = false;
          libNodes.forEach((n) => n.x != null && posCache.set(n.id, { x: n.x, y: n.y }));
          if (firstFit) {
            firstFit = false;
            fitNodes(null, 0, 70);
          }
        });

      const canvas = wrap.querySelector('canvas') || wrap;
      canvas.addEventListener('pointerenter', () => {
        pointerOnCanvas = true;
      });
      canvas.addEventListener('pointerleave', () => {
        pointerOnCanvas = false;
        emitHover();
      });
      canvas.addEventListener(
        'pointermove',
        (e) => {
          pointerOnCanvas = true;
          if (!hoverArmed && performance.now() > flightUntil && (e.pointerType !== 'mouse' || e.movementX !== 0 || e.movementY !== 0)) hoverArmed = true;
          emitHover();
        },
        { passive: true }
      );

      G.d3Force('center', null);
      const strengthOf = (n) => (n.kind === 'ghost' ? 0.03 : 0.085);
      G.d3Force('x', V.forceX((n) => anchor2d(n).x).strength(strengthOf));
      G.d3Force('y', V.forceY((n) => anchor2d(n).y).strength(strengthOf));
      G.d3Force('charge').strength(-70).distanceMax(220);
      G.d3Force('link')
        .distance(46)
        .strength((l) => (l.cross || l.kind === 'ghost' ? 0.002 : 0.1));
      G.d3Force('collide', V.forceCollide((n) => radiusPx(n) + 3).iterations(1));
      R.ready = true;
    };

    R.setData = function (g) {
      if (!G) return;
      const sameShape = graph && graph.signature === g.signature;
      graph = g;
      labelOf = MM.shortLabels(g.nodes.map((n) => n.title), MM.MAX_LABEL);
      if (sameShape) {
        g.nodes.forEach((n) => {
          const lib = libNodes.find((x) => x.id === n.id);
          if (!lib) return;
          lib.title = n.title;
          lib.description = n.description;
          lib.type = n.type;
          lib.status = n.status;
          lib.tags = n.tags;
        });
        return;
      }
      libNodes.forEach((n) => n.x != null && posCache.set(n.id, { x: n.x, y: n.y }));
      let missing = 0;
      libNodes = g.nodes.map((n) => {
        const o = Object.assign({}, n);
        const p = posCache.get(n.id);
        if (p) {
          o.x = p.x;
          o.y = p.y;
        } else {
          missing++;
          const a = anchor2d(n);
          o.x = a.x + (Math.random() - 0.5) * 20;
          o.y = a.y + (Math.random() - 0.5) * 20;
        }
        return o;
      });
      libLinks = g.links.map((l) => ({ source: l.source, target: l.target, kind: l.kind, cross: l.cross }));
      const fresh = missing > libNodes.length * 0.5;
      G.warmupTicks(fresh ? 120 : 0).cooldownTicks(fresh ? 250 : 140);
      if (fresh) firstFit = true;
      G.graphData({ nodes: libNodes, links: libLinks });
      engineRunning = true;
      // a first fit as soon as the warm-up has placed the dots; the one at engine stop then polishes it
      if (fresh) setTimeout(() => G && fitNodes(null, 0, 70), 350);
    };

    R.applyHighlight = function (next) {
      const prevSel = hl ? hl.selectedId : null;
      hl = next;
      if (hl.selectedId !== prevSel) selectionSince = performance.now();
      if (!G) return;
      // force a redraw now, keep redrawing during the short pulse, then go back to redrawing only on change
      G.autoPauseRedraw(false);
      clearTimeout(redrawTimer);
      const pulse = hl.selectedId && !GC.reducedMotion() ? Math.max(0, 5200 - (performance.now() - selectionSince)) : 0;
      redrawTimer = setTimeout(() => {
        if (G) G.autoPauseRedraw(true);
      }, Math.max(160, pulse));
    };

    R.setLabels = function () {};
    R.setGlow = function (on) {
      glowOn = !!on;
      if (hl && G) R.applyHighlight(hl);
    };
    R.setTheme = function (t) {
      theme = t === 'light' ? 'light' : 'dark';
      buildSprites();
      if (hl && G) R.applyHighlight(hl);
    };

    /** Fly to a note. Give its neighbours too (ids) and they are brought into view with it. */
    R.flyTo = function (id, neighbours) {
      if (!G) return;
      const n = libNodes.find((x) => x.id === id);
      if (!n || n.x == null || isHidden(n)) return;
      frameNodes(new Set([id].concat(Array.from(neighbours || []))), 700);
    };

    R.frame = function (ids, opts) {
      opts = opts || {};
      if (ids) frameNodes(ids, opts.ms);
      else fitNodes(null, opts.ms, 70);
    };

    R.fitTo = function (ids, opts) {
      opts = opts || {};
      if (ids) frameNodes(ids, opts.ms == null ? 700 : opts.ms);
      else fitNodes(null, opts.ms == null ? 700 : opts.ms, 70);
    };

    /** The zoom level (1 = one map unit per pixel). */
    R.cameraDistance = function () {
      return G ? G.zoom() : 0;
    };

    /** Boxes on top of the map (legend, buttons), in map pixels: names keep clear of them. */
    R.setObstacles = function (rects) {
      obstacles = (rects || []).map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
    };

    R.pause = function () {
      if (G) G.pauseAnimation();
    };
    R.resume = function () {
      if (G) G.resumeAnimation();
    };
    R.resize = function () {
      if (!G || !host) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      width = w;
      height = h;
      G.width(w).height(h);
    };
    R.visibleNodeCount = function () {
      return libNodes.filter((n) => !isHidden(n)).length;
    };
    R.stats = function () {
      return { nodes: libNodes.length, links: libLinks.length, engineRunning };
    };
    R.screenPosOf = function (id) {
      const n = libNodes.find((x) => x.id === id);
      if (!n || n.x == null || !G) return null;
      return G.graph2ScreenCoords(n.x, n.y);
    };
    R.isFlying = () => performance.now() < flightUntil;

    /** There is no cloud to keep out of on a flat map. (The 3D map has the real measure.) */
    R.cameraInfo = () => null;

    /**
     * How big every shown dot looks on the screen right now (for tests). Measured through the map's own screen transform (two
     * points on the edge of the core), not with the size limit's formula. Same shape as the 3D map's answer.
     */
    R.dotSizes = function () {
      const out = { count: 0, limit: MAX_DOT_PX, maxDotRadiusPx: 0, maxSpriteAcrossPx: 0, maxHaloAcrossPx: 0, maxId: null };
      if (!G) return out;
      const scale = G.zoom();
      libNodes.forEach((n) => {
        if (n.x == null || isHidden(n)) return;
        const r = dotRadius(n, scale, 1);
        const a = G.graph2ScreenCoords(n.x, n.y);
        const b = G.graph2ScreenCoords(n.x + r, n.y);
        const radius = Math.abs(b.x - a.x);
        out.count += 1;
        if (radius > out.maxDotRadiusPx) {
          out.maxDotRadiusPx = radius;
          out.maxId = n.id;
        }
        out.maxSpriteAcrossPx = Math.max(out.maxSpriteAcrossPx, (2 * radius) / CORE_FRACTION);
      });
      return out;
    };
    R.destroy = function () {
      clearTimeout(redrawTimer);
      if (G) G._destructor();
      G = null;
    };
    return R;
  }

  ACB.graph2d = { create };
})(window);
