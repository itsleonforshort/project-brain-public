// Walking without going through things: a floor grid with furniture marked as blocked,
// A* path finding, and straightened paths.
import { TABLE, SEATS, COURT } from './layout.js';

const CELL = 0.2;
const X0 = -12, X1 = 12, Z0 = -8.5, Z1 = 7.5;
const NX = Math.round((X1 - X0) / CELL), NZ = Math.round((Z1 - Z0) / CELL);
const PAD = 0.26; // body radius

const blocked = new Uint8Array(NX * NZ);
const idx = (i, j) => j * NX + i;
const toI = (x) => Math.floor((x - X0) / CELL), toJ = (z) => Math.floor((z - Z0) / CELL);
const cx = (i) => X0 + (i + 0.5) * CELL, cz = (j) => Z0 + (j + 0.5) * CELL;

// Furniture footprints (x0, z0, x1, z1) and circles (x, z, r).
const RECTS = [
  [-12, -8.5, 12, -8.15], [-12, -8.5, -11.75, 7.5], [11.75, -8.5, 12, 7.5],
  [-11.5, -8.5, -8.5, -7.75],   // bookshelf
  [-10.3, -7.2, -6.5, -6.2],    // maker bench
  [-10.75, -2.21, -8.65, -1.59], // aquarium
  [-7.63, -2.85, -6.77, -1.9],  // arcade
  [-10.1, 1.1, -6.7, 2.1],      // sofa
  [-0.45, -5.35, 0.45, -4.5],   // throne
  [4.45, -4.9, 8.95, -3.9],     // kitchen island
  [9.85, -8.4, 11.2, -7.3],     // fridge
  [10.85, -5.98, 11.95, -4.82], // server rack
  [10.0, -1.42, 11.6, 0.25],    // phone booth
  [COURT.net - 0.04, COURT.z0 - 0.15, COURT.net + 0.04, COURT.z1 + 0.15], // net
];
const CIRCLES = [
  [-8.4, 3.4, 0.78],   // coffee table
  [-11.2, 0.9, 0.32],  // floor lamp base
  [-4.7, 4.4, 0.58],   // bean bag
  [7.2, -5.6, 0.26], [8.4, -5.6, 0.26], // stools
  [11.45, -3.3, 0.3],  // water cooler
  [10.9, 6.6, 0.68], [-11.0, 6.4, 0.6], [1.95, -7.85, 0.42], [-3.5, -7.9, 0.3], // plants
];
for (const r in SEATS) if (r !== 'king') CIRCLES.push([SEATS[r].x, SEATS[r].z, 0.33]);

function inTable(x, z, pad) {
  const hw = TABLE.halfW + pad, straight = TABLE.halfL - TABLE.halfW;
  if (Math.abs(z) <= straight) return Math.abs(x) <= hw;
  const dz = Math.abs(z) - straight;
  return x * x + dz * dz <= hw * hw;
}

// Nobody may ever stand inside the table, whatever else is going on.
export const tableBlocked = (x, z) => inTable(x, z, 0.18);

export function staticBlocked(x, z, pad = PAD) {
  if (x < X0 || x > X1 || z < Z0 || z > Z1) return true;
  if (inTable(x, z, pad)) return true;
  for (const [a, b, c, d] of RECTS) if (x > a - pad && x < c + pad && z > b - pad && z < d + pad) return true;
  for (const [px, pz, r] of CIRCLES) if ((x - px) ** 2 + (z - pz) ** 2 < (r + pad) ** 2) return true;
  return false;
}

for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) blocked[idx(i, j)] = staticBlocked(cx(i), cz(j)) ? 1 : 0;

export const isFree = (x, z) => {
  const i = toI(x), j = toJ(z);
  return i >= 0 && j >= 0 && i < NX && j < NZ && !blocked[idx(i, j)];
};

function nearestFree(i, j, extra) {
  const ok = (a, b) => a >= 0 && b >= 0 && a < NX && b < NZ && !blocked[idx(a, b)] && !(extra && extra.has(idx(a, b)));
  if (ok(i, j)) return [i, j];
  for (let r = 1; r < 12; r++)
    for (let a = -r; a <= r; a++)
      for (const [di, dj] of [[a, -r], [a, r], [-r, a], [r, a]]) if (ok(i + di, j + dj)) return [i + di, j + dj];
  return [i, j];
}

function lineFree(x0, z0, x1, z1, extra) {
  const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(d / 0.08);
  for (let k = 1; k < n; k++) {
    const x = x0 + ((x1 - x0) * k) / n, z = z0 + ((z1 - z0) * k) / n;
    const i = toI(x), j = toJ(z);
    if (i < 0 || j < 0 || i >= NX || j >= NZ || blocked[idx(i, j)] || (extra && extra.has(idx(i, j)))) return false;
  }
  return true;
}

// Cells around people who are standing still, so paths go around them.
export function blockersFrom(points, keepNear) {
  const set = new Set();
  for (const [x, z] of points) {
    for (let dj = -3; dj <= 3; dj++)
      for (let di = -3; di <= 3; di++) {
        const px = x + di * CELL, pz = z + dj * CELL;
        if ((px - x) ** 2 + (pz - z) ** 2 > 0.5 * 0.5) continue;
        if (keepNear && keepNear.some(([kx, kz]) => (px - kx) ** 2 + (pz - kz) ** 2 < 0.45 * 0.45)) continue;
        const i = toI(px), j = toJ(pz);
        if (i >= 0 && j >= 0 && i < NX && j < NZ) set.add(idx(i, j));
      }
  }
  return set;
}

// A* from (x0,z0) to (x1,z1). Returns a list of [x,z] points (straightened).
export function findPath(x0, z0, x1, z1, extra) {
  const [si, sj] = nearestFree(toI(x0), toJ(z0), null);
  const [gi, gj] = nearestFree(toI(x1), toJ(z1), null);
  const start = idx(si, sj), goal = idx(gi, gj);
  const g = new Float32Array(NX * NZ).fill(Infinity);
  const came = new Int32Array(NX * NZ).fill(-1);
  const closed = new Uint8Array(NX * NZ);
  // binary heap of cells ordered by f
  const heap = [];
  const push = (k) => { heap.push(k); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (f[heap[p]] <= f[heap[i]]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l; if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  const f = new Float32Array(NX * NZ);
  const h = (k) => { const di = Math.abs((k % NX) - gi), dj = Math.abs(((k / NX) | 0) - gj); return Math.max(di, dj) + 0.414 * Math.min(di, dj); };
  g[start] = 0;
  f[start] = h(start);
  push(start);
  let found = false, guard = 0;
  while (heap.length && guard++ < 40000) {
    const cur = pop();
    if (cur === goal) { found = true; break; }
    if (closed[cur]) continue;
    closed[cur] = 1;
    const ci = cur % NX, cj = (cur / NX) | 0;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ) continue;
        const nk = idx(ni, nj);
        if (blocked[nk] || closed[nk]) continue;
        if (extra && extra.has(nk) && nk !== goal) continue;
        if (di && dj && (blocked[idx(ci + di, cj)] || blocked[idx(ci, cj + dj)])) continue;
        const ng = g[cur] + (di && dj ? 1.414 : 1);
        if (ng < g[nk]) { g[nk] = ng; came[nk] = cur; f[nk] = ng + h(nk); push(nk); }
      }
  }
  if (!found) return extra ? findPath(x0, z0, x1, z1, null) : [[x1, z1]];
  const cells = [];
  for (let k = goal; k !== -1; k = came[k]) cells.unshift(k);
  const pts = cells.map((k) => [cx(k % NX), cz((k / NX) | 0)]);
  pts[0] = [x0, z0];
  pts[pts.length - 1] = [cx(gi), cz(gj)];
  // straighten: keep a point only when the straight line to the next one is blocked
  const out = [pts[0]];
  let a = 0;
  while (a < pts.length - 1) {
    let b = pts.length - 1;
    while (b > a + 1 && !lineFree(pts[a][0], pts[a][1], pts[b][0], pts[b][1], extra)) b--;
    out.push(pts[b]);
    a = b;
  }
  return out.slice(1);
}
