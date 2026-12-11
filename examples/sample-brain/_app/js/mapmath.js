/* Acme Brain - mapmath.js
 * The small calculations behind the map, with no drawing and no page in them, so they can be tested in Node:
 *   shortLabels      short, different names for the dots on the map (the full title stays in the hover card)
 *   layoutLabels     where each name goes so it never covers another dot, another name, or a button on top of the map
 *   regionClusters   where each region's cluster is right now (its centre), for the region names on the 3D map
 *   comfortDistance  how far the camera should be to show a note and its neighbours without giant dots
 *   dotScale         how much a dot is shrunk so its drawn core is never more than 22 pixels in radius, wherever the camera is
 *   cloudOf, cameraFor, keepOutside, orbitBetween
 *                    keep the camera out of the cloud of dots: the cloud, where the camera stands to show some notes, putting
 *                    it back outside, and a flight that goes around the cloud (architecture v3, 3.1 and 3.2)
 *   createFrameMeter the "is this computer too slow for the glow" check
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});

  /* ---------- short names for dots ---------- */

  const MAX_LABEL = 28;

  /** Cut at a word when that is close enough, and say so with "…". */
  function fitText(text, max) {
    if (text.length <= max) return text;
    const cut = text.lastIndexOf(' ', max - 1);
    const keep = cut >= Math.floor(max * 0.5) ? text.slice(0, cut) : text.slice(0, max - 1);
    return keep.replace(/[\s\-,;:.]+$/, '') + '…';
  }

  /** Keep the start and the end of a long title and drop the middle. */
  function middleText(text, max) {
    if (text.length <= max) return text;
    const room = max - 1;
    const head = Math.ceil(room * 0.45);
    const tail = room - head;
    let h = text.slice(0, head);
    let t = text.slice(text.length - tail);
    const hs = h.lastIndexOf(' ');
    if (hs >= head * 0.5) h = h.slice(0, hs);
    const ts = t.indexOf(' ');
    if (ts >= 0 && ts <= tail * 0.5) t = t.slice(ts + 1);
    return h.trimEnd() + '…' + t.trimStart();
  }

  /**
   * Short labels for a list of titles: Map(title -> label), each at most `max` characters.
   * A title that fits is left alone. A long title that starts with the same words as its neighbours in the list
   * ("Workflow - Sales Report Part 1 Main", "... Part 2 Approval") loses the shared start, so what is left is
   * the part that tells them apart. Anything still too long is cut at a word. If two different titles would still end up
   * with the same label, both are shortened in the middle instead, so the end of the title stays visible.
   */
  function shortLabels(titles, max) {
    max = max || MAX_LABEL;
    const uniq = Array.from(new Set(titles.map(String)));
    const words = new Map(uniq.map((t) => [t, t.split(' ')]));
    const lower = (t) => t.toLowerCase();
    const sorted = uniq.slice().sort((a, b) => (lower(a) < lower(b) ? -1 : lower(a) > lower(b) ? 1 : 0));
    const shared = (a, b) => {
      const x = words.get(a);
      const y = words.get(b);
      let i = 0;
      while (i < x.length && i < y.length && lower(x[i]) === lower(y[i])) i++;
      return i;
    };
    const skip = new Map(); // title -> how many leading words to drop
    let run = [];
    let runShared = Infinity;
    const endRun = () => {
      if (run.length > 1 && runShared >= 3) {
        const drop = runShared - 1; // keep the last shared word, for context
        run.forEach((t) => {
          if (words.get(t).slice(0, drop).join(' ').length >= 8) skip.set(t, drop);
        });
      }
      run = [];
      runShared = Infinity;
    };
    sorted.forEach((t) => {
      if (!run.length) {
        run = [t];
        return;
      }
      const s = shared(run[run.length - 1], t);
      if (s >= 3) {
        run.push(t);
        runShared = Math.min(runShared, s);
      } else {
        endRun();
        run = [t];
      }
    });
    endRun();

    const out = new Map();
    uniq.forEach((t) => {
      if (t.length <= max) {
        out.set(t, t);
        return;
      }
      const label = skip.has(t) ? '…' + words.get(t).slice(skip.get(t)).join(' ') : t;
      out.set(t, fitText(label, max));
    });
    // two different titles with the same label: show the start and the end of each instead
    const groups = new Map();
    out.forEach((label, t) => {
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(t);
    });
    groups.forEach((list) => {
      if (list.length > 1) list.forEach((t) => out.set(t, middleText(t, max)));
    });
    const again = new Map();
    out.forEach((label, t) => {
      if (!again.has(label)) again.set(label, []);
      again.get(label).push(t);
    });
    again.forEach((list) => {
      if (list.length > 1) list.forEach((t) => out.set(t, t)); // still the same: the whole title is the only fair label
    });
    return out;
  }

  /* ---------- where the names go ---------- */

  const hitRect = (a, b, pad) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
  function hitCircle(d, r, pad) {
    const nx = Math.max(r.x, Math.min(d.x, r.x + r.w));
    const ny = Math.max(r.y, Math.min(d.y, r.y + r.h));
    const rad = d.r + pad;
    return (nx - d.x) * (nx - d.x) + (ny - d.y) * (ny - d.y) < rad * rad;
  }

  /**
   * Place name labels. All numbers are in one unit (screen pixels, or map units: the maths does not mind).
   *   cands      best first: [{ id, x, y, r, w, h, forced }]   x, y = middle of the dot, r = its radius, w, h = the label's size
   *   dots       [{ id, x, y, r }]  every dot a label must not cover
   *   obstacles  [{ x, y, w, h }]   boxes a label must not cover (the legend, buttons ...)
   *   bounds     { x, y, w, h }     the label must stay inside this box
   * Tries right of the dot, left, above, below. A label that fits nowhere is left out, unless `forced` (the dot under
   * the pointer or the open note): that one is always shown, to the right.
   * Returns Map(id -> { x, y, w, h, side }).
   */
  function layoutLabels(cands, dots, obstacles, bounds, opts) {
    opts = opts || {};
    const gap = opts.gap == null ? 6 : opts.gap;
    const pad = opts.pad == null ? 2 : opts.pad;
    const limit = opts.max || 80;
    const cell = opts.cell || 64;
    const grid = new Map();
    const cellKey = (i, j) => i + ',' + j;
    dots.forEach((d) => {
      for (let i = Math.floor((d.x - d.r) / cell); i <= Math.floor((d.x + d.r) / cell); i++) {
        for (let j = Math.floor((d.y - d.r) / cell); j <= Math.floor((d.y + d.r) / cell); j++) {
          const k = cellKey(i, j);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(d);
        }
      }
    });
    const hitsDot = (rect, selfId) => {
      for (let i = Math.floor((rect.x - pad) / cell); i <= Math.floor((rect.x + rect.w + pad) / cell); i++) {
        for (let j = Math.floor((rect.y - pad) / cell); j <= Math.floor((rect.y + rect.h + pad) / cell); j++) {
          const list = grid.get(cellKey(i, j));
          if (!list) continue;
          for (let n = 0; n < list.length; n++) if (list[n].id !== selfId && hitCircle(list[n], rect, pad)) return true;
        }
      }
      return false;
    };
    const inside = (rect) => rect.x >= bounds.x && rect.y >= bounds.y && rect.x + rect.w <= bounds.x + bounds.w && rect.y + rect.h <= bounds.y + bounds.h;
    const placed = [];
    const out = new Map();
    for (let n = 0; n < cands.length && out.size < limit; n++) {
      const c = cands[n];
      const spots = [
        { side: 'right', x: c.x + c.r + gap, y: c.y - c.h / 2 },
        { side: 'left', x: c.x - c.r - gap - c.w, y: c.y - c.h / 2 },
        { side: 'above', x: c.x - c.w / 2, y: c.y - c.r - gap - c.h },
        { side: 'below', x: c.x - c.w / 2, y: c.y + c.r + gap },
      ];
      let pick = null;
      for (let s = 0; s < spots.length && !pick; s++) {
        const rect = { x: spots[s].x, y: spots[s].y, w: c.w, h: c.h, side: spots[s].side };
        if (!inside(rect)) continue;
        let clash = false;
        for (let k = 0; k < placed.length && !clash; k++) clash = hitRect(rect, placed[k], pad);
        for (let k = 0; k < obstacles.length && !clash; k++) clash = hitRect(rect, obstacles[k], 0);
        if (!clash && hitsDot(rect, c.id)) clash = true;
        if (!clash) pick = rect;
      }
      if (!pick && c.forced) pick = { x: spots[0].x, y: spots[0].y, w: c.w, h: c.h, side: 'right' };
      if (!pick) continue;
      placed.push(pick);
      out.set(c.id, pick);
    }
    return out;
  }

  /** Where a region name may sit, as small moves from the middle of its dots (best first). */
  const TITLE_MOVES = [[0, 0], [0, -16], [0, 16], [-28, 0], [28, 0], [0, -32], [0, 32], [-28, -16], [28, -16], [-28, 16], [28, 16], [0, -48], [0, 48]];

  /**
   * Place the region names. titles = [{ id, x, y, w, h, prefer }]: x, y = the middle of the region's dots, w, h = the size
   * of the name, prefer = the move it used last time (so a name does not jump about while the map turns).
   * A name stays within about 50 px of the middle of its dots. Of the places it may take, it picks the one that covers
   * the fewest dots and no other name or button; the middle wins when nothing is better.
   * Returns Map(id -> { x, y, move }) where x, y is the middle of the name.
   */
  function placeTitles(titles, dots, obstacles, bounds) {
    const placed = [];
    const out = new Map();
    titles.forEach((t) => {
      let best = null;
      TITLE_MOVES.forEach((mv, i) => {
        const rect = { x: t.x + mv[0] - t.w / 2, y: t.y + mv[1] - t.h / 2, w: t.w, h: t.h };
        let score = i * 0.5 - (t.prefer === i ? 2 : 0);
        for (let k = 0; k < dots.length; k++) if (hitCircle(dots[k], rect, 1)) score += 3;
        for (let k = 0; k < placed.length; k++) if (hitRect(rect, placed[k], 2)) score += 40;
        for (let k = 0; k < obstacles.length; k++) if (hitRect(rect, obstacles[k], 0)) score += 25;
        if (rect.x < bounds.x || rect.y < bounds.y || rect.x + rect.w > bounds.x + bounds.w || rect.y + rect.h > bounds.y + bounds.h) score += 20;
        if (!best || score < best.score) best = { score, rect, move: i };
      });
      placed.push(best.rect);
      out.set(t.id, { x: best.rect.x + best.rect.w / 2, y: best.rect.y + best.rect.h / 2, move: best.move });
    });
    return out;
  }

  /* ---------- where each region's cluster is ---------- */

  function centre(points) {
    const n = points.length || 1;
    let x = 0;
    let y = 0;
    let z = 0;
    points.forEach((p) => {
      x += p.x;
      y += p.y;
      z += p.z || 0;
    });
    x /= n;
    y /= n;
    z /= n;
    let sq = 0;
    points.forEach((p) => {
      sq += (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y) + ((p.z || 0) - z) * ((p.z || 0) - z);
    });
    return { x, y, z, n: points.length, rms: Math.sqrt(sq / n) };
  }

  /**
   * The middle of each region's dots, now. points = [{ region, x, y, z }].
   * Returns { [region]: { x, y, z, n, rms, parts: [{ x, y, z, n, rms }] } }.
   * Temporal notes sit in two lobes, left and right of the middle: when both sides have notes they are two parts, so a
   * name can sit on each lobe instead of in the empty space between them. A point may say which lobe it belongs to
   * (side: -1 or 1, from its intended place); without that, the side of the middle it sits on decides.
   */
  function regionClusters(points) {
    const by = {};
    points.forEach((p) => {
      (by[p.region] = by[p.region] || []).push(p);
    });
    const out = {};
    Object.keys(by).forEach((key) => {
      const pts = by[key];
      const all = centre(pts);
      let parts = [all];
      if (key === 'temporal') {
        const sideOf = (p) => (p.side != null ? p.side : p.x);
        const left = pts.filter((p) => sideOf(p) < 0);
        const right = pts.filter((p) => sideOf(p) >= 0);
        if (left.length >= 2 && right.length >= 2) parts = [centre(left), centre(right)];
      }
      out[key] = { x: all.x, y: all.y, z: all.z, n: all.n, rms: all.rms, parts };
    });
    return out;
  }

  /* ---------- the camera ---------- */

  /** How far the camera must be so a sphere of this radius fits in view. fov in degrees, aspect = width / height. */
  function fitDistance(radius, fovDeg, aspect, margin) {
    const vf = (fovDeg * Math.PI) / 180;
    const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
    const f = Math.min(vf, hf);
    return (radius / Math.tan(f / 2)) * (margin || 1);
  }

  /** The distance that frames a note and its neighbours: close enough to read, never so close the dots become giant. */
  function comfortDistance(radius, fovDeg, aspect, opts) {
    opts = opts || {};
    const d = fitDistance(radius, fovDeg, aspect, opts.margin || 1.3);
    return Math.max(opts.min || 300, Math.min(opts.max || 760, d));
  }

  /* ---------- how big a dot may look (architecture v3, 3.1) ---------- */

  /** No dot's solid core is ever drawn more than this many CSS pixels in RADIUS (44 across), in 3D and in 2D. */
  const MAX_DOT_PX = 22;

  /** Screen pixels for one world unit at this depth (the distance in front of the camera). */
  function pxPerUnit(depth, heightPx, fovDeg) {
    return heightPx / (2 * depth * Math.tan((fovDeg * Math.PI) / 360));
  }

  /**
   * The size factor f for one dot, so that its drawn core is never more than `capPx` in radius on the screen.
   *   rWorld  the dot's core radius in world units
   *   depth   how far in front of the camera it is (world units)
   *   hover   how much bigger it is drawn under the pointer (1.25), else 1
   * f = min(1, capPx / (radius in px x hover)). The dot is then drawn at hover x f, so its radius is min(radius x hover, capPx):
   * a dot already under the cap gets f = 1 (and 1.25 on hover); a dot that would be 44 px gets 0.5; a dot at the cap does not
   * grow on hover. Without this, a camera among the dots turns every dot into a giant ball.
   */
  function dotScale(rWorld, depth, fovDeg, heightPx, hover, capPx) {
    const h = hover || 1;
    const cap = capPx == null ? MAX_DOT_PX : capPx;
    const rPx = rWorld * pxPerUnit(depth, heightPx, fovDeg);
    if (!(rPx > 0)) return 1;
    return Math.min(1, cap / (rPx * h));
  }

  /* ---------- the camera never stands inside the cloud of dots (architecture v3, 3.2) ---------- */

  /** The camera stays at least this far outside the cloud (world units): the safe distance is the cloud's radius plus this. */
  const CLOUD_MARGIN = 60;

  /** The start view's direction (from the middle of the brain toward the camera): turned 25 degrees to the front, 12 degrees up. */
  const START_DIRECTION = (() => {
    const yaw = (25 * Math.PI) / 180;
    const pitch = (12 * Math.PI) / 180;
    return { x: Math.cos(pitch) * Math.cos(yaw), y: Math.sin(pitch), z: Math.cos(pitch) * Math.sin(yaw) };
  })();

  const v3 = {
    sub: (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }),
    add: (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }),
    mul: (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k }),
    dot: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
    len: (a) => Math.hypot(a.x, a.y, a.z),
    cross: (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }),
  };
  const clamp1 = (x) => Math.max(-1, Math.min(1, x));
  function unit(a, fallback) {
    const l = v3.len(a);
    return l > 1e-9 ? v3.mul(a, 1 / l) : fallback;
  }
  const UP = { x: 0, y: 1, z: 0 };

  /**
   * The cloud of dots: its middle C is the average place of the dots and its radius is the largest (distance from C + the dot's
   * radius). points = [{ x, y, z, r }]. Returns { center: { x, y, z }, radius, n }, or null when there are no dots.
   */
  function cloudOf(points) {
    if (!points || !points.length) return null;
    const n = points.length;
    let x = 0;
    let y = 0;
    let z = 0;
    points.forEach((p) => {
      x += p.x;
      y += p.y;
      z += p.z;
    });
    x /= n;
    y /= n;
    z /= n;
    let radius = 0;
    points.forEach((p) => {
      radius = Math.max(radius, Math.hypot(p.x - x, p.y - y, p.z - z) + (p.r || 0));
    });
    return { center: { x, y, z }, radius, n };
  }

  /** How far a camera place is outside the cloud (negative: inside it). */
  function clearanceOf(position, cloud) {
    return v3.len(v3.sub(position, cloud.center)) - cloud.radius;
  }

  /**
   * Put a camera place back outside the cloud. A place that is already at least `margin` outside is returned as it is; one that
   * is closer is moved straight away from the middle of the cloud to exactly cloud.radius + margin.
   */
  function keepOutside(position, cloud, margin) {
    const m = margin == null ? CLOUD_MARGIN : margin;
    if (!cloud) return position;
    const need = cloud.radius + m;
    const off = v3.sub(position, cloud.center);
    const d = v3.len(off);
    if (d >= need) return position;
    return v3.add(cloud.center, v3.mul(unit(off, START_DIRECTION), need));
  }

  /**
   * Where the camera goes to show some notes (or the whole brain). The camera always looks at the middle C of the cloud, and the
   * brain turns so the notes face the viewer: the camera stands on the line from C through the notes, beyond them.
   *   cloud         { center, radius }               target  the middle T of the notes to show    targetRadius  how far they spread
   *   fromCamera    where the camera is now (used for the direction when T is within 25 units of C)
   *   fovDeg, aspect  the camera's view                whole   true: the whole brain, from the start direction
   *   direction     (whole only) look from this direction instead of the start direction
   * Showing notes: want = comfortDistance (300 to 760); u = the direction from C to T (or, when T is within 25 units of C, the
   * direction from C to the camera now); the camera is at C + u x max(|T - C| + want, cloud radius + 60). So it is never
   * inside the cloud, and T is on the line between the camera and C, in the middle of the view.
   * Returns { position, lookAt, distanceToTarget }.
   */
  function cameraFor(o) {
    const cloud = o.cloud;
    const C = cloud.center;
    const margin = o.margin == null ? CLOUD_MARGIN : o.margin;
    const Rs = cloud.radius + margin;
    if (o.whole) {
      const dir = (o.direction && unit(o.direction, null)) || START_DIRECTION;
      const d = Math.max(Math.min(Math.max(520, fitDistance(cloud.radius, o.fovDeg, o.aspect, 1.15)), 1150), Rs);
      return { position: v3.add(C, v3.mul(dir, d)), lookAt: C, distanceToTarget: d };
    }
    const T = o.target;
    const w = v3.sub(T, C);
    const W = v3.len(w);
    const want = comfortDistance(o.targetRadius || 0, o.fovDeg, o.aspect);
    let u;
    if (W >= 25) u = v3.mul(w, 1 / W);
    else u = (o.fromCamera && unit(v3.sub(o.fromCamera, C), null)) || START_DIRECTION;
    const position = v3.add(C, v3.mul(u, Math.max(W + want, Rs)));
    return { position, lookAt: C, distanceToTarget: v3.len(v3.sub(position, T)) };
  }

  /** A direction `t` of the way (0 to 1) from the unit vector a to the unit vector b, along the shorter arc. */
  function slerp(a, b, t) {
    const omega = Math.acos(clamp1(v3.dot(a, b)));
    if (omega < 1e-6) return a;
    if (Math.PI - omega < 1e-6) {
      // exactly opposite: there is no shorter way, so turn around any axis at right angles to a
      const n = unit(v3.cross(a, UP), null) || { x: 1, y: 0, z: 0 };
      return v3.add(v3.mul(a, Math.cos(t * Math.PI)), v3.mul(n, Math.sin(t * Math.PI)));
    }
    const s = Math.sin(omega);
    return v3.add(v3.mul(a, Math.sin((1 - t) * omega) / s), v3.mul(b, Math.sin(t * omega) / s));
  }

  /**
   * A camera place on the way (t from 0 to 1) from place p0 to place p1, going AROUND the middle c of the cloud: the direction
   * from c turns smoothly (spherical interpolation) and the distance from c changes evenly. A flight to the far side of the brain
   * therefore circles the cloud instead of cutting through it: while both ends are outside, so is every place between. When the
   * two directions are more than 170 degrees apart the turn goes over the top (+Y), because "the shorter way" is then not one way.
   */
  function orbitBetween(p0, p1, c, t) {
    const a = v3.sub(p0, c);
    const b = v3.sub(p1, c);
    const ra = v3.len(a);
    const rb = v3.len(b);
    const r = ra + (rb - ra) * t;
    const da = unit(a, null);
    const db = unit(b, null);
    let dir;
    if (!da || !db) dir = da || db || START_DIRECTION;
    else if (Math.acos(clamp1(v3.dot(da, db))) > (170 * Math.PI) / 180) dir = t < 0.5 ? slerp(da, UP, t * 2) : slerp(UP, db, t * 2 - 1);
    else dir = slerp(da, db, t);
    return v3.add(c, v3.mul(dir, r));
  }

  /* ---------- the glow check ---------- */

  /**
   * Watches the time between drawn frames. tick(now, settling) is called once for every frame drawn.
   * After `windowMs` it looks at the average gap; when that is over `limitMs` it answers 'slow' (once per window).
   * A gap of `maxGapMs` or more is not counted: the map had stopped drawing for a while, it was not slow.
   * Frames drawn while the layout is still settling (`settling` true) are NOT counted, and neither are the first `settleMs`
   * after it stops: while the dots are being placed the computer is busy with the layout, so those frames say little about its
   * graphics, and a normal computer must keep the glow. The check starts when the layout is calm.
   */
  function createFrameMeter(opts) {
    opts = opts || {};
    const windowMs = opts.windowMs || 3000;
    const limitMs = opts.limitMs || 34;
    const maxGapMs = opts.maxGapMs || 1000;
    const settleMs = opts.settleMs == null ? 800 : opts.settleMs;
    let last = 0;
    let acc = 0;
    let count = 0;
    let since = 0;
    let quietUntil = 0;
    const clear = () => {
      last = 0;
      acc = 0;
      count = 0;
      since = 0;
    };
    const meter = {
      lastAverage: 0,
      tick(now, settling) {
        if (settling) {
          clear();
          quietUntil = now + settleMs;
          return null;
        }
        if (now < quietUntil) {
          clear();
          return null;
        }
        let verdict = null;
        if (last && now - last < maxGapMs) {
          if (!since) since = last;
          acc += now - last;
          count += 1;
          if (now - since >= windowMs) {
            meter.lastAverage = acc / count;
            if (meter.lastAverage > limitMs) verdict = 'slow';
            acc = 0;
            count = 0;
            since = now;
          }
        } else {
          acc = 0;
          count = 0;
          since = 0;
        }
        last = now;
        return verdict;
      },
      /** Start measuring afresh (the glow was turned on again). A quiet time after the layout settled is kept. */
      reset() {
        clear();
      },
    };
    return meter;
  }

  const api = {
    MAX_LABEL,
    MAX_DOT_PX,
    CLOUD_MARGIN,
    START_DIRECTION,
    shortLabels,
    fitText,
    middleText,
    layoutLabels,
    placeTitles,
    regionClusters,
    fitDistance,
    comfortDistance,
    pxPerUnit,
    dotScale,
    cloudOf,
    clearanceOf,
    keepOutside,
    cameraFor,
    orbitBetween,
    createFrameMeter,
  };
  ACB.mapmath = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
