/* Acme Brain - graph3d.js
 * The 3D "brain atlas": notes as glowing dots, each region a cluster in its own part of space.
 * Built on 3d-force-graph (bundled in vendor/brain-graph.js together with ONE copy of three).
 *
 * Dots are sprites (one lit core + one soft halo each). Links are thin lines with a colour gradient.
 * Labels are HTML laid over the canvas, so text stays sharp and bloom never blurs it. A name never covers another dot,
 * another name, or a button on top of the map (mapmath.js does the placing).
 * Each region's name sits on the live middle of its dots and follows them while the layout settles.
 * The loop stops when nothing moves and starts again on any input.
 *
 * Two rules the camera and the dots always keep (architecture v3, 3.1 and 3.2; the maths is in mapmath.js, tested in Node):
 *  - No dot's solid core is ever drawn more than 22 px in radius (44 across). Before every frame each dot is shrunk if the camera
 *    is close enough to make it bigger; its glow, rings and click area shrink with it. Leon can zoom in as far as the map allows
 *    and no dot turns into a giant ball.
 *  - The camera is never inside the cloud of dots. The camera looks at the middle C of the cloud. A flight to some notes puts the
 *    camera on the line from C through the notes, beyond them (the brain turns so the notes face Leon) and goes AROUND the brain,
 *    not through it. Zooming in stops at the cloud's radius + 60 from C, and a guard before every frame puts the camera back out
 *    if a pan or a bigger cloud ever brings it closer.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const GC = ACB.graphCommon;
  const SC = ACB.schema;
  const MM = ACB.mapmath;
  const log = ACB.log;

  const noopRaycast = function () {};
  const TEXT3 = { dark: '#7A8499', light: '#68728A' };
  const TEXT1 = { dark: '#E6EAF2', light: '#151A26' };
  const DIM_OPACITY = 0.1;
  /* How far apart the region clusters sit. The anchors in schema.js are the design values; this widens them a little
     so six clusters of up to 300 dots stay readable. */
  const SPREAD = 1.3;
  /* The layout forces. Each dot is pulled toward its region's place (ANCHOR_PULL); a link between two regions only pulls
     weakly (CROSS_LINK), so a note linked to many other regions is not dragged out of its own cluster. */
  const ANCHOR_PULL = 0.16;
  const CROSS_LINK = 0.0008;
  const MAX_DOT_PX = MM.MAX_DOT_PX; // 22: the biggest RADIUS, in screen pixels, a dot's solid core is ever drawn with
  const CLOUD_MARGIN = MM.CLOUD_MARGIN; // 60: space kept between the camera and the outside of the cloud of dots

  function create() {
    const V = root.BrainVendor;
    const THREE = V.THREE;

    const R = { kind: '3d', ready: false };
    let Graph = null;
    let host = null;
    let wrap = null;
    let labelLayer = null;
    let theme = 'dark';
    let glowOn = true;
    let bloomOn = false;
    let bloomPass = null;
    let outputPass = null;
    let labelMode = 'hubs';
    let graph = null;
    let libNodes = [];
    let libLinks = [];
    let hl = null;
    let events = { click() {}, hover() {}, background() {}, fatal() {}, glowOff() {} };
    let width = 800;
    let height = 600;
    let paused = false;
    let hiddenByPage = false;
    let lastWake = 0;
    let engineRunning = false;
    let tween = null;
    let idleTimer = null;
    let selectionSince = 0;
    let noAutoOff = false;
    let M = null; // materials
    let assetsTheme = '';
    let bgTexture = null;
    let fog = null;
    let selRing = null;
    let glowBase = 0.065; // opacity of the big soft region glows
    let glowNear = 1; // 1 far away, down to 0.3 when the camera is close (so zooming in never fogs the screen)
    let pulseRing = null;
    let clusters = {}; // where each region's dots are right now (world units), from mapmath.regionClusters
    let cloud = null; // the cloud of every shown dot { center, radius } (mapmath.cloudOf), worked out together with the clusters
    let framedAt = null; // the middle of the notes the camera was last sent to show (for tests: cameraToFramed)
    let labelOf = new Map(); // title -> the short name shown on the map
    let obstacles = []; // boxes on top of the map (legend, buttons) that names must keep clear of
    // The hover card follows the REAL pointer only. The library keeps the last pointer position it saw, so after a camera
    // flight, or while the pointer is over the legend or the side panel, it would "hover" a dot the pointer is not on.
    let pointerOnCanvas = false;
    let hoverArmed = false; // set by a real pointer move on the map, cleared by every camera flight
    let libHover = null; // what the library says is under its last pointer position
    const regionGlow = new Map(); // "frontal" ... and "temporal:1" (the second lobe)
    const regionTitleEls = new Map();
    const nodeObjs = new Map();
    const labelEls = new Map();
    const posCache = new Map();
    const tmpV = new THREE.Vector3();
    const tmpV2 = new THREE.Vector3();
    const tmpV3 = new THREE.Vector3();
    const measureCtx = document.createElement('canvas').getContext('2d');
    const textWidthCache = new Map();
    const meter = MM.createFrameMeter({ windowMs: 3000, limitMs: 34, maxGapMs: 1000 });

    /* ------------------------------------------------------------ assets */

    function canvasTexture(size, draw) {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      draw(c.getContext('2d'), size);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = 4;
      t.needsUpdate = true;
      return t;
    }

    function spriteMat(map, o) {
      return new THREE.SpriteMaterial(
        Object.assign(
          { map, transparent: true, depthWrite: false, depthTest: true, blending: THREE.NormalBlending, opacity: 1, fog: true },
          o || {}
        )
      );
    }

    /** Make (or remake after a theme change) every texture and material. */
    function buildAssets() {
      const th = theme;
      const dark = th === 'dark';
      const disposeList = [];
      const old = M;
      M = {
        core: {},
        coreDim: {},
        halo: {},
        haloHot: {},
        archived: {},
        archivedDim: {},
        glow: {},
      };
      SC.REGION_ORDER.forEach((key) => {
        const hex = GC.regionHex(key, th);
        const coreTex = canvasTexture(128, (ctx, S) => GC.draw.core(ctx, S, hex, th));
        const haloTex = canvasTexture(128, (ctx, S) => GC.draw.halo(ctx, S, hex, th));
        M.core[key] = spriteMat(coreTex);
        M.coreDim[key] = spriteMat(coreTex, { opacity: DIM_OPACITY });
        M.halo[key] = spriteMat(haloTex, { blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending });
        M.haloHot[key] = spriteMat(haloTex, { blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending, opacity: dark ? 1.7 : 1 });
        const arcTex = canvasTexture(128, (ctx, S) => GC.draw.archived(ctx, S, hex));
        M.archived[key] = spriteMat(arcTex);
        M.archivedDim[key] = spriteMat(arcTex, { opacity: DIM_OPACITY });
        M.glow[key] = spriteMat(canvasTexture(256, (ctx, S) => GC.draw.regionGlow(ctx, S, hex)), {
          blending: THREE.AdditiveBlending,
          opacity: 0.065,
        });
      });
      const ghostColor = dark ? 'rgba(122,132,153,0.55)' : 'rgba(104,114,138,0.6)';
      const ghostTex = canvasTexture(64, (ctx, S) => GC.draw.ring(ctx, S, ghostColor, 0.34, 0.07));
      M.ghost = spriteMat(ghostTex);
      M.ghostDim = spriteMat(ghostTex, { opacity: DIM_OPACITY });
      const homeTex = canvasTexture(128, (ctx, S) => GC.draw.ring(ctx, S, dark ? 'rgba(230,236,245,0.55)' : 'rgba(21,26,38,0.5)', 0.4, 0.022));
      M.homeRing = spriteMat(homeTex);
      M.homeRingDim = spriteMat(homeTex, { opacity: DIM_OPACITY });
      const selTex = canvasTexture(128, (ctx, S) => GC.draw.ring(ctx, S, TEXT1[th], 0.42, 0.034));
      M.selRing = spriteMat(selTex, { depthTest: false });
      M.pulseRing = spriteMat(selTex, { depthTest: false, opacity: 0 });

      // links: one shared material per look; colours come from the vertices
      const lineBase = { vertexColors: true, transparent: true, depthWrite: false, fog: true, blending: dark ? THREE.AdditiveBlending : THREE.NormalBlending };
      M.lineSame = new THREE.LineBasicMaterial(Object.assign({ opacity: dark ? 0.2 : 0.3 }, lineBase));
      M.lineCross = new THREE.LineBasicMaterial(Object.assign({ opacity: dark ? 0.085 : 0.24 }, lineBase));
      M.lineHot = new THREE.LineBasicMaterial(Object.assign({ opacity: dark ? 0.75 : 0.85 }, lineBase));
      M.lineDim = new THREE.LineBasicMaterial(Object.assign({ opacity: dark ? 0.03 : 0.06 }, lineBase));
      const ghostLine = { color: TEXT3[th], transparent: true, depthWrite: false, fog: true, dashSize: 4, gapSize: 4 };
      M.lineGhost = new THREE.LineDashedMaterial(Object.assign({ opacity: dark ? 0.22 : 0.35 }, ghostLine));
      M.lineGhostDim = new THREE.LineDashedMaterial(Object.assign({ opacity: dark ? 0.03 : 0.06 }, ghostLine));

      if (old) {
        Object.keys(old).forEach((k) => {
          const v = old[k];
          if (v && v.isMaterial) disposeList.push(v);
          else if (v && typeof v === 'object') Object.keys(v).forEach((kk) => v[kk] && v[kk].isMaterial && disposeList.push(v[kk]));
        });
        disposeList.forEach((m) => {
          if (m.map) m.map.dispose();
          m.dispose();
        });
      }
      assetsTheme = th;
    }

    function makeBackground() {
      const S = 512;
      const c = document.createElement('canvas');
      c.width = S;
      c.height = S;
      const ctx = c.getContext('2d');
      const bg = GC.BG[theme];
      const g = ctx.createRadialGradient(S / 2, S * 0.45, 0, S / 2, S * 0.45, S * 0.75);
      g.addColorStop(0, bg.inner);
      g.addColorStop(0.55, bg.mid);
      g.addColorStop(1, bg.outer);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
      if (theme === 'dark') {
        // 60 faint, fixed specks (no animation)
        let seed = 7;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        for (let i = 0; i < 60; i++) ctx.fillRect(Math.floor(rnd() * S), Math.floor(rnd() * S), 1, 1);
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      if (bgTexture) bgTexture.dispose();
      bgTexture = t;
      return t;
    }

    /* ------------------------------------------------------------ node objects */

    function haloScale(r) {
      return theme === 'dark' ? r * 4.8 : (r + 2.2) * 2.17;
    }

    function sphereRaycast(raycaster, intersects) {
      const o = raycaster.ray.origin;
      const d = raycaster.ray.direction;
      tmpV.setFromMatrixPosition(this.matrixWorld);
      const t = tmpV2.subVectors(tmpV, o).dot(d);
      if (t <= 0) return;
      tmpV3.copy(d).multiplyScalar(t).add(o);
      const dist = tmpV3.distanceTo(tmpV);
      const cam = Graph.camera();
      const worldPerPx = (2 * t * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, height);
      // the hit area follows the dot as it is drawn (a dot shrunk to its biggest size is not hit from far outside it)
      const rad = Math.max((this.__hitR || 2) * this.parent.scale.x, 7 * worldPerPx);
      if (dist <= rad) intersects.push({ distance: t, point: tmpV3.clone(), object: this });
    }

    function makeNodeObject(node) {
      const group = new THREE.Group();
      // mult: how much bigger than normal the dot wants to be (1.25 under the pointer). applyDotCap sets the real scale.
      const o = { node, group, core: null, halo: null, ring: null, mult: 1, depth: 0 };
      let core;
      if (node.kind === 'ghost') {
        core = new THREE.Sprite(M.ghost);
        core.scale.setScalar(node.r * 2.94);
      } else if (node.archived) {
        core = new THREE.Sprite(M.archived[node.region]);
        core.scale.setScalar(node.r * 2.6);
      } else {
        const halo = new THREE.Sprite(M.halo[node.region]);
        halo.scale.setScalar(haloScale(node.r));
        halo.renderOrder = 15;
        halo.raycast = noopRaycast;
        halo.visible = glowOn || theme === 'light';
        group.add(halo);
        o.halo = halo;
        core = new THREE.Sprite(M.core[node.region]);
        core.scale.setScalar(node.r * 2.6);
      }
      core.renderOrder = 20;
      core.__hitR = node.r * 1.25;
      core.raycast = sphereRaycast;
      group.add(core);
      o.core = core;
      if (node.home) {
        const ring = new THREE.Sprite(M.homeRing);
        ring.scale.setScalar(node.r * 2 * 1.5);
        ring.renderOrder = 21;
        ring.raycast = noopRaycast;
        group.add(ring);
        o.ring = ring;
      }
      nodeObjs.set(node.id, o);
      return group;
    }

    function clearObjects() {
      nodeObjs.clear();
    }

    /* ------------------------------------------------------------ links */

    function endId(x) {
      return x && typeof x === 'object' ? x.id : x;
    }

    function setLinkColors(link) {
      const lo = link.__lineObj;
      if (!lo) return;
      const a = typeof link.source === 'object' ? link.source : null;
      const b = typeof link.target === 'object' ? link.target : null;
      if (!a || !b) return;
      const ca = new THREE.Color(GC.regionHex(a.region, theme));
      const cb = new THREE.Color(GC.regionHex(b.region, theme));
      let attr = lo.geometry.getAttribute('color');
      if (!attr) {
        attr = new THREE.BufferAttribute(new Float32Array(6), 3);
        lo.geometry.setAttribute('color', attr);
      }
      attr.array[0] = ca.r;
      attr.array[1] = ca.g;
      attr.array[2] = ca.b;
      attr.array[3] = cb.r;
      attr.array[4] = cb.g;
      attr.array[5] = cb.b;
      attr.needsUpdate = true;
    }

    function linkMaterialFor(link) {
      if (link.kind === 'ghost') return hl && hlDimLink(link) ? M.lineGhostDim : M.lineGhost;
      if (hl) {
        if (hlHotLink(link)) return M.lineHot;
        if (hlDimLink(link)) return M.lineDim;
      }
      return link.cross ? M.lineCross : M.lineSame;
    }
    function hlHotLink(link) {
      const a = endId(link.source);
      const b = endId(link.target);
      return (hl.hoverId && (a === hl.hoverId || b === hl.hoverId)) || (hl.selectedId && (a === hl.selectedId || b === hl.selectedId));
    }
    function hlDimLink(link) {
      return hl.dimIds.has(endId(link.source)) || hl.dimIds.has(endId(link.target));
    }

    function onLinkPosition(lineObj, coords, link) {
      if (!lineObj.__acbInit) {
        lineObj.__acbInit = true;
        lineObj.raycast = noopRaycast;
        link.__lineObj = lineObj;
        if (link.kind !== 'ghost') setLinkColors(link);
        lineObj.material = linkMaterialFor(link);
        if (hl && (hl.hiddenIds.has(endId(link.source)) || hl.hiddenIds.has(endId(link.target)))) lineObj.visible = false;
      }
      return false; // let the library write the positions
    }

    /* ------------------------------------------------------------ applying highlight */

    function glowActive() {
      return glowOn && theme === 'dark';
    }

    function applyHighlight() {
      if (!Graph || !hl) return;
      const dark = theme === 'dark';
      nodeObjs.forEach((o, id) => {
        const n = o.node;
        const hidden = hl.hiddenIds.has(id);
        const dim = hl.dimIds.has(id);
        o.group.visible = !hidden;
        o.core.raycast = hidden ? noopRaycast : sphereRaycast;
        if (hidden) return;
        const isHover = id === hl.hoverId;
        if (n.kind === 'ghost') o.core.material = dim ? M.ghostDim : M.ghost;
        else if (n.archived) o.core.material = dim ? M.archivedDim[n.region] : M.archived[n.region];
        else {
          o.core.material = dim ? M.coreDim[n.region] : M.core[n.region];
          if (o.halo) {
            o.halo.visible = !dim && (dark ? glowOn : true);
            o.halo.material = isHover ? M.haloHot[n.region] : M.halo[n.region];
          }
        }
        if (o.ring) o.ring.material = dim ? M.homeRingDim : M.homeRing;
        o.mult = isHover ? 1.25 : 1; // the real size is set before each frame is drawn (applyDotCap), never above 22 px
      });
      libLinks.forEach((l) => {
        const lo = l.__lineObj;
        if (!lo) return;
        lo.visible = !(hl.hiddenIds.has(endId(l.source)) || hl.hiddenIds.has(endId(l.target)));
        lo.material = linkMaterialFor(l);
      });
      updateClusters();
      wake();
    }

    const glowRegion = (glowKey) => glowKey.split(':')[0];

    /**
     * Find where each region's dots are right now, and put the region's soft glow there (sized by how spread out the dots
     * are). The region NAMES use the same centres. Called a few times a second while the layout moves, and whenever the
     * look changes, so the glow and the name stay on the dots instead of on a fixed spot.
     */
    function updateClusters() {
      if (!Graph) return;
      cloud = MM.cloudOf(visiblePoints(null)); // the cloud the camera keeps out of (every shown dot, ghosts and archived ones too)
      const pts = [];
      nodeObjs.forEach((o, id) => {
        if (hl && hl.hiddenIds.has(id)) return;
        const n = o.node;
        if (n.kind === 'ghost' || n.archived) return;
        const p = o.group.position;
        pts.push({ region: n.region, x: p.x, y: p.y, z: p.z, side: n.ax < 0 ? -1 : 1 });
      });
      clusters = MM.regionClusters(pts);
      glowBase = hl && (hl.focusActive || hl.searchActive) ? 0.03 : 0.065;
      regionGlow.forEach((spr, glowKey) => {
        const cl = clusters[glowRegion(glowKey)];
        const part = cl && cl.parts[glowKey.indexOf(':') >= 0 ? Number(glowKey.split(':')[1]) : 0];
        if (!part) {
          spr.visible = false;
          return;
        }
        spr.visible = glowActive();
        spr.position.set(part.x, part.y, part.z);
        spr.scale.setScalar(Math.max(70, part.rms * 3.8 + 50));
        spr.material.opacity = glowBase * glowNear;
      });
    }

    /* ------------------------------------------------------------ camera */

    function reduced() {
      return GC.reducedMotion();
    }

    function cancelTween() {
      if (tween) {
        cancelAnimationFrame(tween.raf);
        tween = null;
      }
    }

    /** The cloud of dots, as last worked out (see updateClusters). */
    function currentCloud() {
      if (!cloud) cloud = MM.cloudOf(visiblePoints(null));
      return cloud;
    }

    const vec = (p) => new THREE.Vector3(p.x, p.y, p.z);

    /**
     * Fly the camera to `toPos`, looking at `toTarget` (the middle of the cloud). The flight goes AROUND the cloud of dots: the
     * camera's direction from the middle turns smoothly and its distance from the middle changes evenly (mapmath.orbitBetween),
     * and the point it looks at moves to the middle. A flight to the far side circles the brain and never cuts through it.
     */
    function tweenCamera(toPos, toTarget, ms) {
      cancelTween();
      hoverArmed = false; // dots move under a pointer that has not moved: no hover card until it really moves again
      emitHover();
      const cam = Graph.camera();
      const ctl = Graph.controls();
      if (!ms || reduced()) {
        cam.position.copy(toPos);
        ctl.target.copy(toTarget);
        ctl.update();
        wake();
        return;
      }
      const p0 = cam.position.clone();
      const t0 = ctl.target.clone();
      const around = currentCloud(); // the middle of the cloud as it is when the flight starts
      const start = performance.now();
      const state = { raf: 0 };
      tween = state;
      wake();
      const step = (now) => {
        if (tween !== state) return;
        const k = Math.min(1, (now - start) / ms);
        const e = GC.easeInOutCubic(k);
        if (around) {
          const p = MM.orbitBetween(p0, toPos, around.center, e);
          cam.position.set(p.x, p.y, p.z);
        } else cam.position.lerpVectors(p0, toPos, e);
        ctl.target.lerpVectors(t0, toTarget, e);
        lastWake = performance.now();
        if (k < 1) state.raf = requestAnimationFrame(step);
        else tween = null;
      };
      state.raf = requestAnimationFrame(step);
    }

    /** Where the dots that are shown are, in world units: [{ x, y, z, r }]. idSet limits it to those notes. */
    function visiblePoints(idSet) {
      const pts = [];
      nodeObjs.forEach((o, id) => {
        if (hl && hl.hiddenIds.has(id)) return;
        if (idSet && !idSet.has(id)) return;
        const p = o.group.position;
        pts.push({ x: p.x, y: p.y, z: p.z, r: o.node.r });
      });
      return pts;
    }

    /** The middle and the reach of these notes (every shown dot when idSet is null). */
    function boundsOf(idSet) {
      const c = MM.cloudOf(visiblePoints(idSet));
      return c ? { center: vec(c.center), radius: c.radius } : null;
    }

    /**
     * The camera is never inside the cloud of dots, whatever Leon or the app does (architecture v3, 3.2 rule 4). Zooming in stops
     * at the safe distance (the cloud's radius + 60) from the cloud's middle C, zooming out at max(1200, 2 x that) (OrbitControls
     * limits, set here each frame because the cloud changes), and this guard runs before every frame is drawn: a camera that is
     * closer than the safe distance to C (after a pan with Shift, or when more dots are switched on around it) is put back out,
     * straight away from C. During a flight the limits are off: the flight itself goes around the brain.
     */
    function guardCloud(cam, ctl) {
      const c = currentCloud();
      if (!c) return;
      const safe = c.radius + CLOUD_MARGIN;
      if (tween) {
        ctl.minDistance = 1;
        ctl.maxDistance = 1e6;
      } else {
        const off = ctl.target.distanceTo(vec(c.center)); // how far from C the camera is orbiting
        ctl.minDistance = off <= 60 ? safe + off : 120; // (|camera - C| is at least |camera - orbit centre| - off)
        ctl.maxDistance = Math.max(1200, 2 * safe);
      }
      const p = cam.position;
      const d = Math.hypot(p.x - c.center.x, p.y - c.center.y, p.z - c.center.z);
      if (d < safe - 1) {
        const q = MM.keepOutside({ x: p.x, y: p.y, z: p.z }, c, CLOUD_MARGIN);
        cam.position.set(q.x, q.y, q.z);
        cam.lookAt(ctl.target);
      }
    }

    /**
     * Send the camera to show some notes (or the whole brain) with the pose mapmath.cameraFor works out: it looks at the middle of
     * the cloud, from the line through the notes, outside the cloud.
     */
    function flyToPose(pose, ms) {
      tweenCamera(vec(pose.position), vec(pose.lookAt), ms);
    }

    /** The hover card only follows a real pointer: on the map, moved since the last flight, and no flight under way. */
    function emitHover() {
      events.hover(pointerOnCanvas && hoverArmed && !tween ? libHover : null);
    }

    /* ------------------------------------------------------------ labels */

    function measure(text) {
      let w = textWidthCache.get(text);
      if (w == null) {
        measureCtx.font = '12px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
        w = measureCtx.measureText(text).width;
        textWidthCache.set(text, w);
        if (textWidthCache.size > 2000) textWidthCache.clear();
      }
      return w;
    }
    /** The short name shown on the map for a title (the full title is in the hover card). */
    const labelText = (t) => labelOf.get(t) || MM.fitText(t, MM.MAX_LABEL);

    const REGION_TITLE_CHAR_PX = 8.4; // 11px mono capitals with the wide letter spacing
    const titleMove = new Map(); // element key -> the move it used last time, so a name does not jump about

    /**
     * Where every visible dot is on screen (dots), and which of them want a name (cand). Worked out once per frame and shared
     * by the region names and the node names.
     */
    function projectNodes(cam) {
      const cand = [];
      const dots = [];
      const halfFov = Math.tan((cam.fov * Math.PI) / 360);
      nodeObjs.forEach((o, id) => {
        if (hl.hiddenIds.has(id)) return;
        tmpV.copy(o.group.position);
        const viewZ = tmpV2.copy(tmpV).applyMatrix4(cam.matrixWorldInverse).z;
        if (viewZ > -1) return;
        tmpV.project(cam);
        const x = ((tmpV.x + 1) / 2) * width;
        const y = ((1 - tmpV.y) / 2) * height;
        if (x < -60 || x > width + 60 || y < -20 || y > height + 20) return;
        // the dot as it is drawn now: its size factor already holds the pointer's 1.25 and the 22 px limit (applyDotCap)
        const rpx = o.node.r * o.group.scale.x * (height / (2 * -viewZ * halfFov));
        if (!hl.dimIds.has(id)) dots.push({ id, x, y, r: rpx }); // a name must not cover a dot that can be seen
        if (GC.wantsLabel(o.node, hl)) cand.push({ o, id, x, y, r: rpx, viewZ });
      });
      return { dots, cand };
    }

    /**
     * Put each region's name on the middle of that region's dots (the live centres from updateClusters). It may move a few
     * pixels to keep off the dots and off the other names (mapmath.placeTitles). The two temporal lobes get a name each when
     * they are apart on screen, and one name between them when they overlap. Returns the boxes the names take, so node
     * names keep clear of them.
     */
    function updateRegionTitles(cam, dist, dots) {
      const rects = [];
      if (!labelLayer || !hl) return rects;
      const strength = Math.max(0, Math.min(1, (dist - 330) / 130)) * 0.8;
      const wanted = [];
      if (strength > 0.01) {
        const project = (p) => {
          tmpV.set(p.x, p.y, p.z);
          const viewZ = tmpV2.copy(tmpV).applyMatrix4(cam.matrixWorldInverse).z;
          if (viewZ > -1) return null;
          tmpV.project(cam);
          return { x: ((tmpV.x + 1) / 2) * width, y: ((1 - tmpV.y) / 2) * height };
        };
        SC.REGION_ORDER.forEach((key) => {
          const cl = clusters[key];
          if (!cl) return;
          let spots = cl.parts.map(project).filter(Boolean);
          if (spots.length === 2 && Math.hypot(spots[0].x - spots[1].x, spots[0].y - spots[1].y) < 90) {
            spots = [{ x: (spots[0].x + spots[1].x) / 2, y: (spots[0].y + spots[1].y) / 2 }];
          }
          spots.forEach((p, i) => {
            const elKey = key + ':' + i;
            wanted.push({ id: elKey, key, x: p.x, y: p.y, w: SC.REGIONS[key].name.length * REGION_TITLE_CHAR_PX, h: 16, prefer: titleMove.get(elKey), n: cl.n });
          });
        });
      }
      wanted.sort((a, b) => b.n - a.n); // the biggest region chooses its place first
      const spots = MM.placeTitles(wanted, dots, obstacles, { x: 0, y: 0, w: width, h: height });
      const live = new Set();
      wanted.forEach((w) => {
        const at = spots.get(w.id);
        titleMove.set(w.id, at.move);
        let el = regionTitleEls.get(w.id);
        if (!el) {
          el = document.createElement('div');
          el.className = 'map-region-title';
          el.textContent = SC.REGIONS[w.key].name;
          labelLayer.appendChild(el);
          regionTitleEls.set(w.id, el);
        }
        el.style.color = GC.regionHex(w.key, theme);
        el.style.transform = 'translate(' + at.x.toFixed(1) + 'px,' + at.y.toFixed(1) + 'px) translate(-50%,-50%)';
        el.style.opacity = String(strength);
        el.dataset.region = w.key;
        el.dataset.cx = String(Math.round(w.x));
        el.dataset.cy = String(Math.round(w.y));
        live.add(w.id);
        rects.push({ x: at.x - w.w / 2, y: at.y - w.h / 2, w: w.w, h: w.h });
      });
      regionTitleEls.forEach((el, elKey) => {
        if (!live.has(elKey)) el.style.opacity = '0';
      });
      return rects;
    }

    function updateLabels(cam, dist, titleRects, proj) {
      if (!labelLayer || !hl) return;
      const cand = proj.cand;
      const dots = proj.dots;
      const prio = (c) => {
        const o = c.o;
        const id = o.node.id;
        if (id === hl.hoverId) return 1e9;
        if (id === hl.selectedId) return 1e9 - 1;
        if (hl.focusActive && hl.neighbourIds.has(id)) return 1e6 + o.node.degree;
        if (hl.neighbourIds.has(id)) return 1e5 + o.node.degree;
        return o.node.degree + (o.node.home ? 1000 : 0);
      };
      cand.sort((a, b) => prio(b) - prio(a));
      const list = cand.map((c) => {
        const text = labelText(c.o.node.title);
        c.text = text;
        return { id: c.id, x: c.x, y: c.y, r: c.r, w: measure(text) + 8, h: 18, forced: c.id === hl.hoverId || c.id === hl.selectedId };
      });
      const spots = MM.layoutLabels(list, dots, obstacles.concat(titleRects || []), { x: 0, y: 0, w: width, h: height }, { max: 80, gap: 6, pad: 2 });
      labelEls.forEach((el, id) => {
        if (!spots.has(id) && el.__shown) {
          el.style.opacity = '0';
          el.__shown = false;
        }
      });
      cand.forEach((c) => {
        const spot = spots.get(c.id);
        if (!spot) return;
        const id = c.id;
        let el = labelEls.get(id);
        if (!el) {
          el = document.createElement('div');
          el.className = 'map-label';
          labelLayer.appendChild(el);
          labelEls.set(id, el);
        }
        if (el.__text !== c.text) {
          el.textContent = c.text;
          el.__text = c.text;
        }
        const hot = id === hl.hoverId || id === hl.selectedId;
        if (el.__hot !== hot) {
          el.classList.toggle('is-hot', hot);
          el.__hot = hot;
        }
        const depthAlpha = Math.max(0.5, Math.min(1, 1 - (-c.viewZ - dist + 150) / 700));
        el.style.transform = 'translate(' + spot.x.toFixed(1) + 'px,' + spot.y.toFixed(1) + 'px)';
        el.style.opacity = String(hot ? 1 : depthAlpha);
        el.__shown = true;
      });
      // forget labels of notes that are gone
      if (labelEls.size > nodeObjs.size + 40) {
        labelEls.forEach((el, id) => {
          if (!nodeObjs.has(id)) {
            el.remove();
            labelEls.delete(id);
          }
        });
      }
    }

    /* ------------------------------------------------------------ per-frame hook */

    /**
     * Is this computer too slow for the glow? Frames drawn while the layout is still settling are NOT counted (nor the
     * first moments after): then the computer is busy placing the dots, which says little about its graphics, and a normal
     * computer must keep the glow. Once the dots are calm, if the frames average over 34 ms for 3 seconds, the glow goes off
     * for this visit. It is not saved as Leon's choice (map.js only changes its own flag), and he can turn it on again.
     */
    function frameTiming() {
      if (noAutoOff) return;
      const verdict = meter.tick(performance.now(), engineRunning);
      R.lastAvgFrameMs = meter.lastAverage;
      if (verdict === 'slow' && bloomOn) {
        // not inside the render call: the composer is walking its passes right now
        setTimeout(() => {
          glowOn = false;
          setBloom(false);
          events.glowOff();
          if (hl) applyHighlight();
        }, 0);
      }
    }

    /**
     * Keep every dot's solid core to at most MAX_DOT_PX (22) in radius on the screen (architecture v3, 3.1). This runs before each
     * frame is drawn, so it holds while the camera flies, while Leon zooms in, and in both themes. A dot is drawn at hover x f,
     * where f = mapmath.dotScale (1 when the dot is under the cap, smaller when the camera is close). The halo, the Home ring,
     * the selection ring and the click area all follow the dot's scale, so they shrink with it.
     * Dots that are not shown are not drawn, so they are left alone.
     */
    function applyDotCap(cam) {
      nodeObjs.forEach((o, id) => {
        if (hl && hl.hiddenIds.has(id)) return;
        tmpV2.copy(o.group.position).applyMatrix4(cam.matrixWorldInverse);
        o.depth = -tmpV2.z; // how far in front of the camera (kept for the selection ring)
        if (o.depth < 0.5) return; // behind the camera: not drawn
        const k = o.mult * MM.dotScale(o.node.r, o.depth, cam.fov, height, o.mult, MAX_DOT_PX); // drawn at hover x f
        if (Math.abs(o.group.scale.x - k) > 1e-4) {
          o.group.scale.setScalar(k);
          o.group.updateMatrixWorld(true); // the scene's matrices were refreshed a moment ago: do this dot again so THIS frame is right
        }
      });
    }

    const mA = new THREE.Vector3();
    const mB = new THREE.Vector3();
    const mRight = new THREE.Vector3();
    const mSize = new THREE.Vector2();
    let lastDots = null; // what measureDots found in the last frame that was drawn (test mode)

    /**
     * How big every shown dot is on the screen (for tests). Measured from the real camera and the real size of each dot: a point on
     * the edge of the core is projected through the camera's own matrix, so this does not trust the size limit's own formula.
     * maxDotRadiusPx = the biggest drawn core radius in CSS pixels (the 22 px limit); maxSpriteAcrossPx = the picture the dot is
     * drawn on (the core plus a clear edge) across; maxHaloAcrossPx = the soft glow around it across (dark theme).
     */
    function measureDots(cam) {
      const out = { count: 0, limit: MAX_DOT_PX, maxDotRadiusPx: 0, maxSpriteAcrossPx: 0, maxHaloAcrossPx: 0, maxId: null };
      if (!Graph) return out;
      Graph.renderer().getSize(mSize);
      mRight.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
      const px = (o, worldLength) => {
        // the length on the screen, in CSS pixels, of `worldLength` world units at the dot, across the view
        mA.copy(o.group.position);
        mB.copy(mA).addScaledVector(mRight, worldLength);
        mA.project(cam);
        mB.project(cam);
        return Math.hypot(((mB.x - mA.x) * mSize.x) / 2, ((mB.y - mA.y) * mSize.y) / 2);
      };
      nodeObjs.forEach((o, id) => {
        if (hl && hl.hiddenIds.has(id)) return;
        tmpV2.copy(o.group.position).applyMatrix4(cam.matrixWorldInverse);
        if (-tmpV2.z < 0.5) return; // behind the camera: not drawn
        const k = o.group.scale.x;
        const radius = px(o, o.node.r * k);
        out.count += 1;
        if (radius > out.maxDotRadiusPx) {
          out.maxDotRadiusPx = radius;
          out.maxId = id;
        }
        out.maxSpriteAcrossPx = Math.max(out.maxSpriteAcrossPx, px(o, o.core.scale.x * k));
        if (o.halo && o.halo.visible) out.maxHaloAcrossPx = Math.max(out.maxHaloAcrossPx, px(o, o.halo.scale.x * k));
      });
      return out;
    }

    function onFrame() {
      if (!Graph) return;
      frameTiming();
      const cam = Graph.camera();
      const ctl = Graph.controls();
      guardCloud(cam, ctl); // the camera is never inside the cloud of dots
      cam.updateMatrixWorld();
      applyDotCap(cam);
      if (noAutoOff) lastDots = measureDots(cam); // test mode only: what is about to be drawn, for ACB.debug.map().maxDotRadiusPx
      const dist = cam.position.distanceTo(ctl.target);
      if (fog) {
        fog.near = Math.max(1, dist - 150);
        fog.far = dist + 600;
      }
      // selection ring and a short pulse after a note opens
      const sel = hl && hl.selectedId ? nodeObjs.get(hl.selectedId) : null;
      if (sel && sel.depth >= 0.5 && !hl.hiddenIds.has(hl.selectedId)) {
        selRing.visible = true;
        selRing.position.copy(sel.group.position);
        // the ring sits about 3.5 px outside the dot as it is drawn now (the dot may have been shrunk to its biggest size)
        const worldPerPx = (2 * sel.depth * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, height);
        const base = ((sel.node.r * sel.group.scale.x + 3.5 * worldPerPx) * 2) / 0.84;
        selRing.scale.setScalar(base);
        const age = (performance.now() - selectionSince) / 1000;
        if (!reduced() && age < 5) {
          const k = (age % 1.6) / 1.6;
          pulseRing.visible = true;
          pulseRing.position.copy(sel.group.position);
          pulseRing.scale.setScalar(base * (1 + 0.9 * k));
          pulseRing.material.opacity = 0.5 * (1 - k);
          lastWake = performance.now();
        } else pulseRing.visible = false;
      } else {
        selRing.visible = false;
        pulseRing.visible = false;
      }
      const near = Math.max(0.3, Math.min(1, (dist - 140) / 380));
      if (Math.abs(near - glowNear) > 0.01) {
        glowNear = near;
        regionGlow.forEach((spr) => (spr.material.opacity = glowBase * glowNear));
      }
      if (!hl) return;
      const proj = projectNodes(cam);
      const titleRects = updateRegionTitles(cam, dist, proj.dots); // the region names first: node names keep clear of them
      updateLabels(cam, dist, titleRects, proj);
    }

    /* ------------------------------------------------------------ run / idle */

    function wake() {
      lastWake = performance.now();
      if (!Graph || hiddenByPage) return;
      if (paused) {
        paused = false;
        Graph.resumeAnimation();
      }
    }

    function idleCheck() {
      if (!Graph || paused || hiddenByPage) return;
      const ctl = Graph.controls();
      const busy = engineRunning || tween || ctl.autoRotate || performance.now() - lastWake < 2600;
      if (!busy) {
        paused = true;
        Graph.pauseAnimation();
      }
    }

    function setBloom(on) {
      if (!Graph) return;
      const composer = Graph.postProcessingComposer();
      if (on && !bloomOn) {
        if (!bloomPass) {
          bloomPass = new V.UnrealBloomPass(new THREE.Vector2(width, height), 0.28, 0.45, 0.5);
          outputPass = new V.OutputPass();
        }
        composer.addPass(bloomPass);
        composer.addPass(outputPass);
        bloomOn = true;
      } else if (!on && bloomOn) {
        composer.removePass(bloomPass);
        composer.removePass(outputPass);
        bloomOn = false;
      }
      wake();
    }

    function syncBloom() {
      setBloom(glowActive());
    }

    /* ------------------------------------------------------------ public API */

    R.mount = function (el, opts) {
      opts = opts || {};
      host = el;
      theme = opts.theme === 'light' ? 'light' : 'dark';
      glowOn = opts.glow !== false;
      labelMode = opts.labelMode || 'hubs';
      noAutoOff = !!opts.noAutoOff;
      events = Object.assign(events, opts.events || {});
      width = el.clientWidth || 800;
      height = el.clientHeight || 600;

      wrap = document.createElement('div');
      wrap.className = 'map3d';
      el.appendChild(wrap);
      labelLayer = document.createElement('div');
      labelLayer.className = 'map-labels';
      el.appendChild(labelLayer);

      buildAssets();
      Graph = V.ForceGraph3D({
        controlType: 'orbit',
        rendererConfig: { antialias: true, alpha: false, powerPreference: 'high-performance' },
      })(wrap)
        .width(width)
        .height(height)
        .showNavInfo(false)
        .backgroundColor(GC.BG[theme].flat)
        .nodeLabel(() => '')
        .linkLabel(() => '')
        .enableNodeDrag(false)
        .nodeThreeObject(makeNodeObject)
        .nodeThreeObjectExtend(false)
        .linkMaterial(linkMaterialFor)
        .linkPositionUpdate(onLinkPosition)
        .linkDirectionalParticles(0)
        .cooldownTicks(220)
        .warmupTicks(90)
        .d3AlphaDecay(0.03)
        .d3VelocityDecay(0.35)
        .onNodeClick((n) => n && events.click(n.id))
        .onNodeHover((n) => {
          libHover = n ? n.id : null;
          emitHover();
        })
        .onBackgroundClick(() => events.background())
        .onEngineTick(() => {
          engineRunning = true;
          lastWake = performance.now();
          if (++R._tick % 4 === 0) updateClusters(); // the names and glows follow the dots while the layout moves
        })
        .onEngineStop(() => {
          engineRunning = false;
          libNodes.forEach((n) => posCache.set(n.id, { x: n.x, y: n.y, z: n.z }));
          updateClusters();
          wake();
        });
      R._tick = 0;

      // forces: pull each dot toward its region, keep links loose across regions
      Graph.d3Force('center', null);
      const strengthOf = (n) => (n.kind === 'ghost' ? 0.03 : ANCHOR_PULL);
      Graph.d3Force('x', V.forceX((n) => n.ax * SPREAD).strength(strengthOf));
      Graph.d3Force('y', V.forceY((n) => n.ay * SPREAD).strength(strengthOf));
      Graph.d3Force('z', V.forceZ((n) => n.az * SPREAD).strength(strengthOf));
      Graph.d3Force('charge').strength(-45).distanceMax(140);
      Graph.d3Force('link')
        .distance(38)
        .strength((l) => (l.cross || l.kind === 'ghost' ? CROSS_LINK : 0.1));
      Graph.d3Force('collide', V.forceCollide((n) => n.r + 2).iterations(1));

      const cam = Graph.camera();
      cam.fov = 55;
      cam.near = 4;
      cam.far = 6000;
      cam.updateProjectionMatrix();
      cam.position.set(MM.START_DIRECTION.x * 520, MM.START_DIRECTION.y * 520, MM.START_DIRECTION.z * 520); // the start view
      const ctl = Graph.controls();
      ctl.target.set(0, 0, 0);
      ctl.enableDamping = true;
      ctl.dampingFactor = 0.09;
      ctl.rotateSpeed = 0.55;
      ctl.zoomSpeed = 0.8;
      ctl.panSpeed = 0.8;
      ctl.screenSpacePanning = true;
      ctl.minDistance = 120;
      ctl.maxDistance = 1200;
      ctl.autoRotate = !reduced();
      ctl.autoRotateSpeed = 0.382; // 0.04 radians a second
      ctl.addEventListener('start', () => {
        ctl.autoRotate = false;
        cancelTween();
        wake();
      });
      ctl.addEventListener('change', wake);
      ctl.update();

      const scene = Graph.scene();
      scene.background = makeBackground();
      fog = new THREE.Fog(new THREE.Color(GC.BG[theme].flat), 300, 1200);
      scene.fog = fog;
      selRing = new THREE.Sprite(M.selRing);
      selRing.renderOrder = 30;
      selRing.raycast = noopRaycast;
      selRing.visible = false;
      pulseRing = new THREE.Sprite(M.pulseRing);
      pulseRing.renderOrder = 29;
      pulseRing.raycast = noopRaycast;
      pulseRing.visible = false;
      scene.add(selRing, pulseRing);
      SC.REGION_ORDER.concat(['temporal:1']).forEach((glowKey) => {
        const spr = new THREE.Sprite(M.glow[glowRegion(glowKey)]);
        spr.renderOrder = 1;
        spr.raycast = noopRaycast;
        spr.scale.setScalar(80);
        spr.visible = false;
        scene.add(spr);
        regionGlow.set(glowKey, spr);
      });
      scene.onBeforeRender = onFrame;

      const canvas = Graph.renderer().domElement;
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        events.fatal('webglcontextlost'); // the words Leon sees are T.map.lost3d (views/map.js)
      });
      ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart'].forEach((t) => el.addEventListener(t, wake, { passive: true }));
      // the hover card follows the real pointer: it is on the map (not on a button, the legend or the side panel) and has
      // moved since the last camera flight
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
          if (!hoverArmed && !tween && (e.pointerType !== 'mouse' || e.movementX !== 0 || e.movementY !== 0)) hoverArmed = true;
          emitHover();
        },
        { passive: true }
      );
      idleTimer = setInterval(idleCheck, 500);
      syncBloom();
      const composer = Graph.postProcessingComposer();
      composer.renderTarget1.samples = 4;
      composer.renderTarget2.samples = 4;
      R.ready = true;
      wake();
    };

    /** Give the map new data. If only the text of notes changed, no layout work is done. */
    R.setData = function (g) {
      if (!Graph) return;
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
        wake();
        return;
      }
      libNodes.forEach((n) => {
        if (n.x != null) posCache.set(n.id, { x: n.x, y: n.y, z: n.z });
      });
      clearObjects();
      let missing = 0;
      libNodes = g.nodes.map((n) => {
        const o = Object.assign({}, n);
        const p = posCache.get(n.id);
        if (p) {
          o.x = p.x;
          o.y = p.y;
          o.z = p.z;
        } else {
          missing++;
          const rr = 18;
          o.x = n.ax * SPREAD + (Math.random() - 0.5) * rr;
          o.y = n.ay * SPREAD + (Math.random() - 0.5) * rr;
          o.z = n.az * SPREAD + (Math.random() - 0.5) * rr;
        }
        return o;
      });
      libLinks = g.links.map((l) => ({ source: l.source, target: l.target, kind: l.kind, cross: l.cross }));
      const fresh = missing > libNodes.length * 0.5;
      Graph.warmupTicks(fresh ? 90 : 0).cooldownTicks(fresh ? 220 : 140);
      Graph.graphData({ nodes: libNodes, links: libLinks });
      engineRunning = true;
      wake();
      // the library builds objects a moment later; apply the look once they exist
      setTimeout(() => {
        if (hl) applyHighlight();
        updateClusters();
      }, 60);
    };

    R.applyHighlight = function (nextHl) {
      const prevSel = hl ? hl.selectedId : null;
      hl = nextHl;
      if (hl.selectedId !== prevSel) selectionSince = performance.now();
      applyHighlight(); // (showing or hiding a region leaves the camera where it is; the cloud guard keeps it outside)
    };

    R.setLabels = function (mode) {
      labelMode = mode;
      wake();
    };

    R.setGlow = function (on) {
      glowOn = !!on;
      if (glowOn) meter.reset(); // turned on again: measure afresh
      syncBloom();
      if (hl) applyHighlight();
    };

    R.setTheme = function (t) {
      const next = t === 'light' ? 'light' : 'dark';
      if (next === theme && assetsTheme === next) return;
      theme = next;
      buildAssets();
      const scene = Graph.scene();
      scene.background = makeBackground();
      fog.color.set(GC.BG[theme].flat);
      Graph.backgroundColor(GC.BG[theme].flat);
      selRing.material = M.selRing;
      pulseRing.material = M.pulseRing;
      regionGlow.forEach((spr, glowKey) => (spr.material = M.glow[glowRegion(glowKey)]));
      nodeObjs.forEach((o) => {
        const n = o.node;
        if (o.halo) o.halo.scale.setScalar(haloScale(n.r));
        if (n.kind === 'ghost') o.core.material = M.ghost;
        else if (n.archived) o.core.material = M.archived[n.region];
        else o.core.material = M.core[n.region];
        if (o.ring) o.ring.material = M.homeRing;
      });
      libLinks.forEach((l) => {
        if (l.kind !== 'ghost') setLinkColors(l);
      });
      syncBloom();
      if (hl) applyHighlight();
      wake();
    };

    /**
     * Bring these notes (a Set of ids) into view (architecture v3, 3.2 rule 2). The camera looks at the middle of the cloud and
     * stands on the line from there through the notes, beyond them, 300 to 760 units from them (more only when needed to stay
     * outside the cloud): the brain turns so the notes face Leon, and the camera is never among the dots.
     * opts: { ms }.
     */
    R.frame = function (ids, opts) {
      if (!Graph) return;
      opts = opts || {};
      const b = boundsOf(ids);
      const c = currentCloud();
      if (!b || !c) return;
      const cam = Graph.camera();
      framedAt = b.center.clone();
      flyToPose(
        MM.cameraFor({ cloud: c, target: b.center, targetRadius: b.radius, fromCamera: cam.position, fovDeg: cam.fov, aspect: cam.aspect, whole: false }),
        opts.ms == null ? 800 : opts.ms
      );
    };

    /** Fly to a note. Give its neighbours too (ids) and they are brought into view with it. */
    R.flyTo = function (id, neighbours) {
      if (!Graph) return;
      const o = nodeObjs.get(id);
      if (!o || (hl && hl.hiddenIds.has(id))) return;
      R.frame(new Set([id].concat(Array.from(neighbours || []))), { ms: 900 });
    };

    /**
     * Fit the camera to these notes (a Set of ids), or to the whole brain when ids is null: from the start direction when
     * opts.resetAngle, else from the side it is on now (v3 3.2 rule 3).
     */
    R.fitTo = function (ids, opts) {
      if (!Graph) return;
      opts = opts || {};
      if (ids) {
        R.frame(ids, opts);
        return;
      }
      const c = currentCloud();
      if (!c) return;
      const cam = Graph.camera();
      framedAt = vec(c.center);
      const now = { x: cam.position.x - c.center.x, y: cam.position.y - c.center.y, z: cam.position.z - c.center.z };
      flyToPose(
        MM.cameraFor({ cloud: c, fovDeg: cam.fov, aspect: cam.aspect, whole: true, direction: opts.resetAngle ? null : now }),
        opts.ms == null ? 700 : opts.ms
      );
    };

    /** How far the camera is from what it looks at. */
    R.cameraDistance = function () {
      if (!Graph) return 0;
      return Graph.camera().position.distanceTo(Graph.controls().target);
    };

    /**
     * Where the camera is compared with the cloud of dots, worked out fresh from the dots as they are now (for tests):
     * cloudRadius, cameraClearance (= |camera - middle of the cloud| - cloud radius; the design keeps it at 60 or more),
     * cameraToFramed (the distance from the camera to the middle of the notes it was last sent to show). null with no dots.
     */
    R.cameraInfo = function () {
      if (!Graph) return null;
      const c = MM.cloudOf(visiblePoints(null));
      if (!c) return null;
      const p = Graph.camera().position;
      return {
        cloudRadius: c.radius,
        cameraClearance: MM.clearanceOf({ x: p.x, y: p.y, z: p.z }, c),
        cameraToFramed: framedAt ? p.distanceTo(framedAt) : 0,
        margin: CLOUD_MARGIN,
        center: c.center,
        position: { x: p.x, y: p.y, z: p.z },
      };
    };

    R.isFlying = () => !!tween;

    /** Where a dot is in the world (for tests). */
    R.worldPosOf = function (id) {
      const o = nodeObjs.get(id);
      if (!o) return null;
      return { x: o.group.position.x, y: o.group.position.y, z: o.group.position.z };
    };

    /**
     * How big the dots were drawn in the last frame (test mode: measured every frame), or right now when no frame has been
     * measured yet. See measureDots.
     */
    R.dotSizes = function () {
      if (lastDots) return lastDots;
      if (!Graph) return measureDots(null);
      const cam = Graph.camera();
      cam.updateMatrixWorld();
      return measureDots(cam);
    };

    /** Boxes on top of the map (legend, buttons), in map pixels: node names keep clear of them. */
    R.setObstacles = function (rects) {
      obstacles = (rects || []).map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
      wake();
    };

    /** Where each region's cluster is now, in the world and on screen (for the region names, and for tests). */
    R.regionClusters = function () {
      const out = [];
      if (!Graph) return out;
      const cam = Graph.camera();
      cam.updateMatrixWorld();
      SC.REGION_ORDER.forEach((key) => {
        const cl = clusters[key];
        if (!cl) return;
        cl.parts.forEach((p, i) => {
          tmpV.set(p.x, p.y, p.z).project(cam);
          out.push({ region: key, part: i, n: p.n, world: { x: p.x, y: p.y, z: p.z }, screen: { x: ((tmpV.x + 1) / 2) * width, y: ((1 - tmpV.y) / 2) * height } });
        });
      });
      return out;
    };

    R.pause = function () {
      hiddenByPage = true;
      if (Graph && !paused) {
        paused = true;
        Graph.pauseAnimation();
      }
    };
    R.resume = function () {
      hiddenByPage = false;
      paused = true; // force wake() to resume
      wake();
    };

    R.resize = function () {
      if (!Graph || !host) return;
      const w = host.clientWidth;
      const h = host.clientHeight;
      if (!w || !h) return;
      width = w;
      height = h;
      Graph.width(w).height(h);
      wake();
    };

    R.visibleNodeCount = function () {
      let n = 0;
      nodeObjs.forEach((o, id) => {
        if (o.group.visible && !(hl && hl.hiddenIds.has(id))) n++;
      });
      return n;
    };
    R.stats = function () {
      const info = Graph ? Graph.renderer().info : null;
      return {
        nodes: nodeObjs.size,
        links: libLinks.length,
        drawCalls: info ? info.render.calls : 0,
        bloom: bloomOn,
        paused,
        avgFrameMs: R.lastAvgFrameMs || 0,
        engineRunning,
      };
    };
    R.screenPosOf = function (id) {
      const o = nodeObjs.get(id);
      if (!o || !Graph) return null;
      const cam = Graph.camera();
      cam.updateMatrixWorld();
      tmpV.copy(o.group.position).project(cam);
      return { x: ((tmpV.x + 1) / 2) * width, y: ((1 - tmpV.y) / 2) * height };
    };
    R.destroy = function () {
      clearInterval(idleTimer);
      cancelTween();
      if (Graph) Graph._destructor();
      Graph = null;
    };

    return R;
  }

  ACB.graph3d = { create };
})(window);
