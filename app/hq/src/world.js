// The office itself: room, furniture, lights and everything that moves on its own.
import * as THREE from 'three';
import { mat, glow, box, rbox, cyl, sph, cap, tor, cone, plane, mesh, group, rng, pickleU } from './util.js';
import * as T from './textures.js';
import * as S from './screens.js';
import { SEATS, TABLE, COURT } from './layout.js';

export function buildWorld(scene) {
  const W = { tick: [], screens: {}, keyboards: {} };
  const root = group(scene);
  const r = rng(42);

  // ---- materials used in many places ----
  const M = {
    dark: mat('#1b1d26', { r: 0.6 }),
    steel: mat('#9aa3b2', { r: 0.35, m: 0.7 }),
    black: mat('#121318', { r: 0.4, m: 0.3 }),
    walnut: mat('#6b4a33', { r: 0.6 }),
    walnutDark: mat('#4a3122', { r: 0.6 }),
    brass: mat('#c9a227', { r: 0.3, m: 0.85 }),
    gold: mat('#e2b33c', { r: 0.25, m: 0.9 }),
    white: mat('#f1f2f4', { r: 0.5 }),
    leaf: mat('#2f8f5a', { r: 0.7 }),
    leaf2: mat('#3fae6c', { r: 0.7 }),
    pot: mat('#e8e2d6', { r: 0.6 }),
    terracotta: mat('#c26a3d', { r: 0.8 }),
    glass: mat('#cfe9f5', { r: 0.05, m: 0.1, op: 0.18 }),
  };

  // ---- floor, base slab, walls ----
  plane(root, 24, 16, mat('#ffffff', { map: T.woodFloor(), r: 0.55 }), 0, 0, -0.5, { rx: -Math.PI / 2, recv: true });
  box(root, 24.9, 0.9, 16.9, mat('#1b1e2a', { r: 0.9 }), 0, -0.451, -0.5);

  box(root, 24.6, 5, 0.3, mat('#2b3046', { r: 0.95 }), 0, 2.5, -8.65);
  box(root, 0.3, 5, 16.3, mat('#ffffff', { map: T.bricks(), r: 0.95 }), -12.15, 2.5, -0.35);
  box(root, 0.3, 5, 16.3, mat('#ffffff', { map: T.acoustic(), r: 0.95 }), 12.15, 2.5, -0.35);
  const capM = mat('#454b63', { r: 0.8 });
  box(root, 24.9, 0.1, 0.36, capM, 0, 5.05, -8.65);
  box(root, 0.36, 0.1, 16.3, capM, -12.15, 5.05, -0.35);
  box(root, 0.36, 0.1, 16.3, capM, 12.15, 5.05, -0.35);
  const base = mat('#1a1d29', { r: 0.6 });
  box(root, 24, 0.16, 0.06, base, 0, 0.08, -8.48);
  box(root, 0.06, 0.16, 16, base, -11.98, 0.08, -0.5);
  box(root, 0.06, 0.16, 16, base, 11.98, 0.08, -0.5);

  // ---- rugs ----
  plane(root, 4.6, 11.4, mat('#ffffff', { map: T.rugMain(), r: 0.95 }), 0, 0.012, 0, { rx: -Math.PI / 2, recv: true });
  mesh(root, new THREE.CircleGeometry(2.7, 48), mat('#ffffff', { map: T.rugRound(), r: 0.95 }), -8.2, 0.012, 3.4, { rx: -Math.PI / 2, cast: false });

  // ---- back wall: window ----
  const sky = T.skyPainter();
  W.sky = sky;
  plane(root, 4.8, 3.4, new THREE.MeshBasicMaterial({ map: sky.tex, toneMapped: false }), -5, 2.6, -8.49);
  const frame = M.black;
  box(root, 5.0, 0.12, 0.14, frame, -5, 4.33, -8.44);
  box(root, 5.0, 0.12, 0.14, frame, -5, 0.87, -8.44);
  for (const x of [-7.45, -6.2, -5, -3.8, -2.55]) box(root, 0.08, 3.5, 0.12, frame, x, 2.6, -8.44);
  box(root, 4.9, 0.07, 0.12, frame, -5, 3.3, -8.44);
  box(root, 5.4, 0.08, 0.36, mat('#d6d9df', { r: 0.4 }), -5, 0.8, -8.32);
  // roller blind on the first pane
  box(root, 1.18, 1.1, 0.03, mat('#ddd5c6', { r: 0.95 }), -6.83, 3.72, -8.42);
  box(root, 1.2, 0.05, 0.05, mat('#8f8574'), -6.83, 3.15, -8.4);
  // sill plants and a tiny robot
  for (const x of [-3.2, -2.85]) {
    cyl(root, 0.09, 0.07, 0.14, M.terracotta, x, 0.91, -8.3);
    sph(root, 0.09, M.leaf2, x, 1.03, -8.3, {}, 10, 8);
  }
  rbox(root, 0.14, 0.14, 0.12, 0.03, mat('#cbd5e1', { m: 0.4, r: 0.3 }), -4.2, 0.92, -8.3);
  box(root, 0.08, 0.02, 0.01, glow('#22d3ee', 2), -4.2, 0.94, -8.235);
  // hanging pothos
  for (const [x, len] of [[-2.9, 1.3], [-3.15, 1.7], [-3.4, 1.0], [-7.2, 0.9]]) {
    cyl(root, 0.006, 0.006, len, mat('#2d6a3e'), x, 5 - len / 2, -8.3, { cast: false });
    for (let y = 0.1; y < len; y += 0.16) sph(root, 0.05, (y * 10) % 2 > 1 ? M.leaf : M.leaf2, x + (Math.sin(y * 20) * 0.04), 5 - y, -8.28, { cast: false }, 8, 6);
  }
  cyl(root, 0.2, 0.15, 0.18, M.terracotta, -3.15, 4.85, -8.3);

  // ---- back wall: walnut slats + neon sign behind the King ----
  box(root, 4.5, 4.9, 0.06, mat('#1d130c'), 0, 2.45, -8.47);
  const slatM = [mat('#7a5236', { r: 0.6 }), mat('#6e4a31', { r: 0.6 }), mat('#835a3c', { r: 0.6 })];
  for (let i = 0; i < 22; i++) box(root, 0.13, 4.8, 0.1, slatM[i % 3], -2.1 + i * 0.2, 2.45, -8.4);
  box(root, 4.5, 0.05, 0.08, glow('#ffcf8a', 2.4), 0, 4.88, -8.32);
  const neonTex = T.neonSign();
  const neonM = new THREE.MeshBasicMaterial({ map: neonTex, transparent: true, toneMapped: false, color: new THREE.Color(2.2, 2.2, 2.2), depthWrite: false });
  plane(root, 4.2, 0.9, neonM, 0, 4.0, -8.3);
  const underline = box(root, 2.6, 0.035, 0.03, glow('#93c5fd', 2.4), 0, 3.48, -8.31, { cast: false });
  W.neon = { neonM, underline };
  for (const [x, kind] of [[-1.55, 0], [1.55, 1]]) {
    box(root, 0.8, 1.0, 0.05, M.black, x, 2.5, -8.32);
    plane(root, 0.68, 0.88, mat(kind ? '#efe9dd' : '#efe9dd'), x, 2.5, -8.29);
    if (kind) { cone(root, 0.22, 0.4, mat('#2a3a5c'), x - 0.08, 2.4, -8.28, { sz: 0.05 }); cone(root, 0.15, 0.28, mat('#475a85'), x + 0.14, 2.34, -8.27, { sz: 0.05 }); }
    else { cyl(root, 0.16, 0.16, 0.02, mat('#e8743b'), x, 2.62, -8.28, { rx: Math.PI / 2 }); box(root, 0.5, 0.08, 0.02, mat('#2a6b6e'), x, 2.28, -8.28); }
  }

  // ---- back wall: glass board, TV, clock, fridge ----
  box(root, 3.75, 2.25, 0.05, M.steel, 4.4, 2.35, -8.48);
  const board = T.boardPainter();
  W.board = board;
  plane(root, 3.62, 2.12, new THREE.MeshStandardMaterial({ map: board.tex, roughness: 0.9, metalness: 0 }), 4.4, 2.35, -8.445);
  box(root, 3.4, 0.05, 0.12, M.steel, 4.4, 1.25, -8.4);
  ['#e5484d', '#3b6fe0', '#2f9e62', '#111'].forEach((col, i) => cyl(root, 0.018, 0.018, 0.16, mat(col), 3.0 + i * 0.22, 1.3, -8.38, { rz: Math.PI / 2 }));
  cyl(root, 0.08, 0.1, 0.12, M.black, 4.4, 4.93, -7.6);
  const spot = new THREE.SpotLight('#fff3dc', 9, 9, 0.62, 0.7, 1.4);
  spot.position.set(4.4, 4.85, -7.4);
  spot.target.position.set(4.4, 2.2, -8.4);
  root.add(spot, spot.target);
  W.boardSpot = spot;

  box(root, 2.3, 1.34, 0.08, M.black, 7.8, 3.15, -8.46);
  const tv = S.tvScreen();
  plane(root, 2.16, 1.2, new THREE.MeshBasicMaterial({ map: tv.tex, toneMapped: false }), 7.8, 3.15, -8.41);
  W.tv = tv;

  cyl(root, 0.36, 0.36, 0.05, M.white, 7.8, 1.75, -8.47, { rx: Math.PI / 2 });
  tor(root, 0.36, 0.025, M.black, 7.8, 1.75, -8.45);
  const hands = [group(root, 7.8, 1.75, -8.42), group(root, 7.8, 1.75, -8.415)];
  box(hands[0], 0.025, 0.2, 0.01, M.black, 0, 0.1, 0);
  box(hands[1], 0.018, 0.29, 0.01, mat('#3b4157'), 0, 0.145, 0);
  W.clock = hands;

  const fridge = group(root, 10.5, 0, -7.85);
  rbox(fridge, 1.3, 2.7, 1.0, 0.06, mat('#c8cdd5', { r: 0.3, m: 0.6 }), 0, 1.35, 0);
  box(fridge, 1.26, 0.02, 0.02, mat('#8a919c'), 0, 1.75, 0.5);
  box(fridge, 0.04, 0.6, 0.06, M.steel, -0.48, 2.15, 0.53);
  box(fridge, 0.04, 0.8, 0.06, M.steel, -0.48, 1.15, 0.53);
  [['#fde68a', 0.1, 2.2], ['#f9a8d4', 0.32, 2.0], ['#86efac', 0.2, 1.3], ['#ffffff', 0.05, 1.05]].forEach(([c, x, y]) => box(fridge, 0.16, 0.16, 0.01, mat(c), x, y, 0.505, { cast: false }));

  // ---- right wall: server rack, water cooler, phone booth, poster ----
  const rack = group(root, 11.4, 0, -5.4, -Math.PI / 2);
  box(rack, 1.15, 3.3, 1.1, mat('#0d0f16', { r: 0.4, m: 0.4 }), 0, 1.65, 0);
  const leds = [];
  const ledCols = ['#4ade80', '#38bdf8', '#fbbf24'];
  for (let i = 0; i < 12; i++) {
    const y = 0.35 + i * 0.24;
    box(rack, 0.98, 0.18, 0.02, mat('#1d2130', { r: 0.5, m: 0.3 }), 0, y, 0.55);
    for (let k = 0; k < 4; k++) box(rack, 0.1, 0.1, 0.01, mat('#11141d'), -0.38 + k * 0.13, y, 0.565, { cast: false });
    for (let k = 0; k < 3; k++) {
      const m = glow(ledCols[(i + k) % 3], 2.2);
      leds.push({ m, base: m.color.clone(), seed: i * 7 + k });
      box(rack, 0.03, 0.03, 0.01, m, 0.28 + k * 0.07, y, 0.566, { cast: false });
    }
  }
  box(rack, 1.15, 3.3, 0.02, M.glass, 0, 1.65, 0.59, { cast: false });
  W.rackLeds = leds;

  const cooler = group(root, 11.45, 0, -3.3, -Math.PI / 2);
  rbox(cooler, 0.5, 1.0, 0.5, 0.05, M.white, 0, 0.5, 0);
  cyl(cooler, 0.2, 0.2, 0.5, mat('#7cc4e4', { r: 0.1, op: 0.55 }), 0, 1.25, 0);
  box(cooler, 0.06, 0.06, 0.05, mat('#3b82f6'), -0.1, 0.75, 0.26);
  box(cooler, 0.06, 0.06, 0.05, mat('#ef4444'), 0.1, 0.75, 0.26);

  const booth = group(root, 10.75, 0, -0.6);
  const felt = mat('#2f6b5a', { r: 1 });
  box(booth, 1.5, 2.6, 0.08, felt, 0, 1.3, -0.8);
  box(booth, 0.08, 2.6, 1.6, felt, 0.75, 1.3, 0);
  box(booth, 1.6, 0.1, 1.7, M.dark, 0, 2.62, 0);
  box(booth, 1.6, 0.06, 1.7, M.dark, 0, 0.03, 0);
  for (const [x, z] of [[-0.75, -0.8], [-0.75, 0.82], [0.75, 0.82]]) box(booth, 0.06, 2.6, 0.06, M.dark, x, 1.3, z);
  box(booth, 0.02, 2.5, 1.6, M.glass, -0.76, 1.3, 0, { cast: false });
  box(booth, 1.5, 2.5, 0.02, M.glass, 0, 1.3, 0.82, { cast: false });
  box(booth, 0.6, 0.04, 0.4, M.walnut, 0.3, 1.0, -0.5);
  cyl(booth, 0.2, 0.2, 0.05, mat('#d9a441'), 0, 0.45, 0);
  cyl(booth, 0.03, 0.03, 0.42, M.dark, 0, 0.22, 0);
  box(booth, 0.3, 0.06, 0.05, glow('#4ade80', 2), 0, 2.45, 0.84, { cast: false });
  const boothLight = new THREE.PointLight('#ffd9a0', 0, 3, 1.5);
  boothLight.position.set(0.2, 2.2, -0.2);
  booth.add(boothLight);
  W.boothLight = boothLight;

  box(root, 0.05, 1.3, 1.0, M.black, 11.97, 3.3, 1.2);
  plane(root, 0.9, 1.2, mat('#ffffff', { map: T.tex(posterCanvas()) }), 11.93, 3.3, 1.2, { ry: -Math.PI / 2 });

  // ---- left wall: door, coats, skateboard, framed art, bookshelf ----
  const door = group(root, -11.95, 0, -6.2, Math.PI / 2);
  box(door, 1.5, 2.8, 0.1, mat('#0c0e14'), 0, 1.4, 0);
  box(door, 1.3, 2.65, 0.08, mat('#272b3a', { r: 0.5 }), 0, 1.33, 0.04);
  box(door, 0.28, 2.1, 0.02, mat('#a9bfd2', { r: 0.2, op: 0.85 }), 0.35, 1.45, 0.09);
  box(door, 0.04, 0.6, 0.06, M.brass, -0.4, 1.2, 0.12);
  box(door, 0.12, 0.2, 0.04, M.black, 0.95, 1.3, 0.02);
  box(door, 0.04, 0.04, 0.02, glow('#4ade80', 2), 0.95, 1.35, 0.05);

  const coats = group(root, -11.95, 0, -4.2, Math.PI / 2);
  box(coats, 1.1, 0.06, 0.06, M.walnut, 0, 2.1, 0.05);
  rbox(coats, 0.38, 0.75, 0.16, 0.06, mat('#2f6fde'), -0.32, 1.65, 0.12);
  rbox(coats, 0.38, 0.85, 0.16, 0.05, mat('#b4532a'), 0.1, 1.6, 0.12);
  rbox(coats, 0.26, 0.32, 0.08, 0.03, mat('#e6dcc8'), 0.42, 1.75, 0.1);
  const skate = group(root, -11.8, 0, -3.2);
  rbox(skate, 0.06, 1.0, 0.26, 0.05, mat('#e85d75'), 0, 0.52, 0, { rz: 0.18 });
  for (const y of [0.22, 0.82]) for (const z of [-0.09, 0.09]) cyl(skate, 0.035, 0.035, 0.04, mat('#ffd447'), 0.07 + (y - 0.5) * 0.18, y, z, { rz: Math.PI / 2 });

  box(root, 0.05, 1.6, 2.2, M.black, -11.97, 2.7, 1.2);
  plane(root, 2.05, 1.45, mat('#ffffff', { map: T.tex(artCanvas()) }), -11.93, 2.7, 1.2, { ry: Math.PI / 2 });

  const shelf = group(root, -10.0, 0, -8.15);
  const sw = mat('#3b2a1e', { r: 0.6 });
  box(shelf, 3.0, 3.4, 0.08, sw, 0, 1.7, -0.25);
  for (const x of [-1.46, 1.46]) box(shelf, 0.08, 3.4, 0.55, sw, x, 1.7, 0);
  const bookCols = ['#e5484d', '#3b6fe0', '#2f9e62', '#d9a441', '#7c3aed', '#f97316', '#0ea5e9', '#f4f4f8', '#1f2937'];
  for (let s = 0; s < 5; s++) {
    const y = 0.1 + s * 0.78;
    box(shelf, 2.9, 0.05, 0.55, sw, 0, y, 0);
    let x = -1.35;
    while (x < 1.3) {
      if (r() < 0.12) { cyl(shelf, 0.1, 0.12, 0.22, M.terracotta, x + 0.12, y + 0.14, 0); sph(shelf, 0.13, M.leaf2, x + 0.12, y + 0.32, 0, {}, 10, 8); x += 0.3; continue; }
      if (r() < 0.06) { rbox(shelf, 0.16, 0.2, 0.14, 0.03, mat('#cbd5e1', { m: 0.4 }), x + 0.1, y + 0.13, 0); x += 0.24; continue; }
      const w = 0.05 + r() * 0.06, h = 0.42 + r() * 0.24;
      box(shelf, w, h, 0.36, mat(bookCols[Math.floor(r() * bookCols.length)], { r: 0.8 }), x + w / 2, y + 0.025 + h / 2, 0, { rz: r() < 0.08 ? 0.2 : 0 });
      x += w + 0.01;
    }
  }
  sph(shelf, 0.16, mat('#3b82f6', { r: 0.4 }), 0.9, 3.55, 0);
  cyl(shelf, 0.04, 0.12, 0.12, M.brass, 0.9, 3.36, 0);

  // ---- maker bench with a working 3D printer ----
  const bench = group(root, -8.4, 0, -6.7);
  box(bench, 3.8, 0.08, 1.0, mat('#b48a5e', { r: 0.6 }), 0, 0.66, 0);
  for (const x of [-1.8, 1.8]) for (const z of [-0.42, 0.42]) box(bench, 0.06, 0.62, 0.06, M.dark, x, 0.31, z);
  box(bench, 3.6, 0.04, 0.9, M.dark, 0, 0.2, 0);
  rbox(bench, 0.5, 0.26, 0.4, 0.03, mat('#e5484d'), -1.2, 0.35, 0);
  rbox(bench, 0.5, 0.26, 0.4, 0.03, mat('#3b6fe0'), 0.6, 0.35, 0);
  const pr = group(bench, -1.3, 0.7, -0.05);
  for (const [x, z] of [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]]) box(pr, 0.04, 0.75, 0.04, M.black, x, 0.37, z);
  box(pr, 0.64, 0.04, 0.64, M.black, 0, 0.76, 0);
  box(pr, 0.56, 0.03, 0.56, mat('#3a3f4d'), 0, 0.05, 0);
  cyl(pr, 0.14, 0.14, 0.08, mat('#ff8c1a'), 0, 0.84, 0, { rx: Math.PI / 2 });
  const gantry = group(pr, 0, 0.3, 0);
  box(gantry, 0.6, 0.03, 0.04, M.steel, 0, 0, 0);
  const head = rbox(gantry, 0.08, 0.1, 0.1, 0.02, mat('#e5e7eb'), 0, -0.02, 0);
  const printed = cyl(pr, 0.08, 0.1, 1, mat('#ff8c1a', { r: 0.4 }), 0, 0.07, 0);
  W.printer = { gantry, head, printed };
  const scope = S.scopeScreen();
  const sc = group(bench, -0.3, 0.7, -0.1);
  rbox(sc, 0.55, 0.36, 0.32, 0.03, mat('#c8ccd4', { r: 0.5 }), 0, 0.18, 0);
  plane(sc, 0.36, 0.24, new THREE.MeshBasicMaterial({ map: scope.tex, toneMapped: false }), -0.06, 0.19, 0.162);
  W.scope = scope;
  const lap = S.laptopScreen();
  const lp = group(bench, 0.55, 0.7, 0.05);
  box(lp, 0.5, 0.02, 0.34, mat('#a2a8b3', { m: 0.6, r: 0.3 }), 0, 0, 0);
  const lid = group(lp, 0, 0, -0.17);
  lid.rotation.x = -0.25;
  box(lid, 0.5, 0.32, 0.015, mat('#a2a8b3', { m: 0.6, r: 0.3 }), 0, 0.16, 0);
  plane(lid, 0.46, 0.28, new THREE.MeshBasicMaterial({ map: lap.tex, toneMapped: false }), 0, 0.16, 0.009);
  W.benchLaptop = lap;
  const lamp = group(bench, 1.45, 0.7, -0.2);
  cyl(lamp, 0.12, 0.14, 0.04, mat('#e5484d'), 0, 0.02, 0);
  cyl(lamp, 0.015, 0.015, 0.5, M.steel, 0.05, 0.27, 0, { rz: -0.2 });
  cyl(lamp, 0.015, 0.015, 0.4, M.steel, -0.05, 0.6, 0.1, { rx: 0.9 });
  cone(lamp, 0.11, 0.16, mat('#e5484d'), -0.05, 0.62, 0.3, { rx: 2.3 });
  const benchLight = new THREE.PointLight('#ffd7a0', 0.6, 3, 1.5);
  benchLight.position.set(-0.05, 0.55, 0.38);
  lamp.add(benchLight);
  W.benchLight = benchLight;

  // ---- aquarium ----
  const aq = group(root, -9.7, 0, -1.9);
  box(aq, 2.1, 0.75, 0.62, mat('#262a36', { r: 0.5 }), 0, 0.375, 0);
  box(aq, 2.1, 0.04, 0.62, M.black, 0, 1.86, 0);
  box(aq, 2.0, 0.92, 0.54, mat('#2a8fb8', { r: 0.1, op: 0.45, e: '#0b4b66', ei: 0.6 }), 0, 1.31, 0, { cast: false });
  box(aq, 2.0, 0.12, 0.54, mat('#d8c08c'), 0, 0.81, 0);
  box(aq, 2.1, 0.96, 0.62, M.glass, 0, 1.31, 0, { cast: false });
  const plantsAq = [];
  for (const [x, h] of [[-0.8, 0.5], [-0.6, 0.35], [0.55, 0.55], [0.75, 0.4], [0.1, 0.3]]) {
    const p = group(aq, x, 0.87, -0.1 + r() * 0.2);
    cone(p, 0.05, h, M.leaf2, 0, h / 2, 0);
    plantsAq.push(p);
  }
  sph(aq, 0.14, mat('#8b8f99'), -0.2, 0.9, 0.05, {}, 10, 8);
  const fish = [];
  for (const [col, sp, ph, y] of [['#ff8c1a', 0.6, 0, 1.3], ['#3a86ff', 0.45, 2, 1.12], ['#ffd447', 0.8, 4, 1.45], ['#ff5ce1', 0.5, 1, 1.0]]) {
    const f = group(aq, 0, y, 0);
    sph(f, 0.06, mat(col, { r: 0.4 }), 0, 0, 0, { sx: 1.6, sz: 0.6, cast: false }, 10, 8);
    cone(f, 0.05, 0.08, mat(col), -0.12, 0, 0, { rz: Math.PI / 2, cast: false });
    fish.push({ f, sp, ph, y });
  }
  const bubbles = Array.from({ length: 6 }, (_, i) => ({ m: sph(aq, 0.02, mat('#ffffff', { op: 0.6 }), 0.7, 0.9, 0.05, { cast: false }, 8, 6), o: i / 6 }));
  const aqLight = new THREE.PointLight('#5fc8ff', 0, 4, 1.5);
  aqLight.position.set(0, 1.6, 0.6);
  aq.add(aqLight);
  W.aquarium = { fish, bubbles, plantsAq, aqLight };

  // ---- arcade cabinet ----
  const ar = group(root, -7.2, 0, -2.45);
  const purple = mat('#3a1d5c', { r: 0.5 });
  box(ar, 0.85, 1.9, 0.75, purple, 0, 0.95, 0);
  for (const x of [-0.44, 0.44]) { box(ar, 0.03, 1.9, 0.78, mat('#2a1445'), x, 0.95, 0); box(ar, 0.035, 1.4, 0.04, glow('#ff5ce1', 2), x, 0.95, 0.3, { cast: false }); }
  box(ar, 0.8, 0.28, 0.06, glow('#ff5ce1', 1.8), 0, 1.82, 0.36);
  const arcScreen = S.arcadeScreen();
  plane(ar, 0.62, 0.52, new THREE.MeshBasicMaterial({ map: arcScreen.tex, toneMapped: false }), 0, 1.36, 0.39, { rx: -0.12 });
  box(ar, 0.82, 0.08, 0.36, mat('#2a1445'), 0, 0.98, 0.52, { rx: 0.25 });
  cyl(ar, 0.015, 0.015, 0.1, M.black, -0.2, 1.06, 0.55);
  sph(ar, 0.035, mat('#e5484d'), -0.2, 1.12, 0.55);
  ['#ff3b3b', '#ffd447', '#4ade80'].forEach((c, i) => cyl(ar, 0.03, 0.03, 0.02, glow(c, 1.5), 0.05 + i * 0.1, 1.04, 0.56, { rx: 0.25 }));
  W.arcade = arcScreen;
  const arcLight = new THREE.PointLight('#ff6be6', 0, 3, 1.6);
  arcLight.position.set(0, 1.4, 0.8);
  ar.add(arcLight);
  W.arcLight = arcLight;

  // ---- lounge: sofa, coffee table, arc lamp, bean bag, cat ----
  const sofa = group(root, -8.4, 0, 1.6);
  const velvet = mat('#b5532c', { r: 0.9 }), velvet2 = mat('#9c4523', { r: 0.9 });
  rbox(sofa, 3.2, 0.3, 0.95, 0.08, velvet2, 0, 0.2, 0);
  for (const x of [-0.75, 0.75]) rbox(sofa, 1.45, 0.16, 0.85, 0.07, velvet, x, 0.42, 0.05);
  rbox(sofa, 3.2, 0.7, 0.28, 0.1, velvet2, 0, 0.62, -0.36);
  for (const x of [-0.75, 0.75]) rbox(sofa, 1.42, 0.5, 0.18, 0.08, velvet, x, 0.7, -0.2);
  for (const x of [-1.62, 1.62]) rbox(sofa, 0.24, 0.62, 0.95, 0.08, velvet2, x, 0.36, 0);
  rbox(sofa, 0.36, 0.34, 0.12, 0.08, mat('#d9a441'), -1.3, 0.66, -0.1, { rz: 0.2 });
  rbox(sofa, 0.36, 0.34, 0.12, 0.08, mat('#2a6b6e'), 1.3, 0.66, -0.1, { rz: -0.2 });
  for (const x of [-1.5, 1.5]) for (const z of [-0.35, 0.35]) cyl(sofa, 0.03, 0.03, 0.08, M.walnutDark, x, 0.04, z);

  const ct = group(root, -8.4, 0, 3.4);
  cyl(ct, 0.75, 0.75, 0.06, M.walnut, 0, 0.42, 0, {}, 40);
  cyl(ct, 0.05, 0.08, 0.4, M.walnutDark, 0, 0.2, 0);
  cyl(ct, 0.35, 0.35, 0.03, M.walnutDark, 0, 0.015, 0);
  const lap2 = S.laptopScreen();
  const l2 = group(ct, -0.25, 0.455, 0.05);
  box(l2, 0.42, 0.015, 0.3, mat('#2a2d36', { m: 0.4 }), 0, 0, 0);
  const lid2 = group(l2, 0, 0, -0.15);
  lid2.rotation.x = -0.3;
  box(lid2, 0.42, 0.28, 0.012, mat('#2a2d36', { m: 0.4 }), 0, 0.14, 0);
  plane(lid2, 0.38, 0.24, new THREE.MeshBasicMaterial({ map: lap2.tex, toneMapped: false }), 0, 0.14, 0.008);
  W.loungeLaptop = lap2;
  cyl(ct, 0.06, 0.05, 0.11, M.white, 0.3, 0.51, 0.15);
  box(ct, 0.3, 0.012, 0.22, mat('#3b6fe0'), 0.25, 0.46, -0.3, { ry: 0.3 });
  rbox(ct, 0.18, 0.05, 0.1, 0.02, mat('#1f2230'), 0.05, 0.47, 0.35);
  W.mugSteam = steamPuffs(ct, 0.3, 0.6, 0.15);

  const lampBase = group(root, -11.2, 0, 0.9);
  cyl(lampBase, 0.28, 0.3, 0.05, M.dark, 0, 0.025, 0);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(0.3, 2.4, 0.2),
    new THREE.Vector3(1.4, 2.7, 1.0), new THREE.Vector3(2.4, 2.35, 2.0),
  ]);
  mesh(lampBase, new THREE.TubeGeometry(curve, 40, 0.025, 8, false), M.brass, 0, 0, 0);
  const shade = sph(lampBase, 0.3, M.brass, 2.45, 2.3, 2.05, { cast: false }, 20, 10);
  shade.geometry = new THREE.SphereGeometry(0.3, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  sph(lampBase, 0.09, glow('#ffe2b0', 2.5), 2.45, 2.25, 2.05, { cast: false });
  const floorLamp = new THREE.PointLight('#ffcf94', 0, 7, 1.4);
  floorLamp.position.set(2.45, 2.1, 2.05);
  lampBase.add(floorLamp);
  W.floorLamp = floorLamp;

  const bean = group(root, -4.7, 0, 4.4);
  sph(bean, 0.55, mat('#d9a441', { r: 0.95 }), 0, 0.25, 0, { sy: 0.55 });
  sph(bean, 0.4, mat('#e3b358', { r: 0.95 }), 0, 0.35, -0.2, { sy: 0.6 });

  const cat = group(root, -6.85, 0.69, 1.6);
  sph(cat, 0.2, mat('#7a7f8c', { r: 0.9 }), 0, 0.08, 0, { sx: 1.3, sy: 0.7 });
  const catHead = group(cat, 0.22, 0.14, 0.05);
  sph(catHead, 0.12, mat('#7a7f8c', { r: 0.9 }), 0, 0, 0);
  for (const z of [-0.06, 0.06]) cone(catHead, 0.045, 0.09, mat('#6b7080'), 0.02, 0.12, z);
  const tail = group(cat, -0.25, 0.05, 0);
  cap(tail, 0.035, 0.28, mat('#6b7080', { r: 0.9 }), 0, 0, 0.12, { rx: Math.PI / 2 });
  W.cat = { tail, catHead };

  // ---- kitchen island, espresso, stools ----
  const isl = group(root, 6.7, 0, -4.4);
  box(isl, 4.4, 0.6, 0.95, mat('#5c3d28', { r: 0.6 }), 0, 0.3, 0);
  for (let i = 0; i < 21; i++) box(isl, 0.12, 0.56, 0.02, i % 2 ? mat('#6e4a31') : mat('#684630'), -2.1 + i * 0.21, 0.3, 0.48, { cast: false });
  box(isl, 4.55, 0.06, 1.05, mat('#ffffff', { map: T.marble(), r: 0.25 }), 0, 0.63, 0);
  const esp = group(isl, -1.6, 0.66, 0.05);
  rbox(esp, 0.5, 0.46, 0.38, 0.04, mat('#c7ccd6', { m: 0.8, r: 0.25 }), 0, 0.23, 0);
  box(esp, 0.4, 0.12, 0.02, M.black, 0, 0.32, 0.19);
  box(esp, 0.05, 0.05, 0.02, glow('#ff3b3b', 2), 0.14, 0.32, 0.205, { cast: false });
  cyl(esp, 0.05, 0.05, 0.05, M.black, 0, 0.14, 0.2);
  cyl(esp, 0.05, 0.045, 0.08, M.white, 0, 0.04, 0.1);
  W.espSteam = steamPuffs(esp, 0, 0.12, 0.12);
  rbox(isl, 0.16, 0.36, 0.16, 0.03, M.black, -1.15, 0.84, 0);
  sph(isl, 0.24, mat('#2a6b6e'), -0.1, 0.7, 0, { sy: 0.35 });
  sph(isl, 0.08, mat('#f59e0b'), -0.18, 0.78, 0.02);
  sph(isl, 0.08, mat('#ef4444'), 0.0, 0.79, -0.05);
  cap(isl, 0.04, 0.16, mat('#fde047'), -0.05, 0.8, 0.08, { rz: 1.3 });
  cyl(isl, 0.06, 0.05, 0.12, mat('#3a86ff'), 0.7, 0.72, 0.15);
  cyl(isl, 0.06, 0.05, 0.12, mat('#e85d75'), 0.9, 0.72, 0.1);
  cyl(isl, 0.14, 0.14, 0.3, mat('#cfe9f2', { op: 0.5, r: 0.1 }), 1.6, 0.81, 0);
  cyl(isl, 0.15, 0.15, 0.04, M.walnut, 1.6, 0.98, 0);
  for (const x of [0.5, 1.7]) {
    const st = group(root, 6.7 + x, 0, -5.6);
    cyl(st, 0.24, 0.22, 0.07, mat('#2f3442', { r: 0.5 }), 0, 0.44, 0);
    cyl(st, 0.03, 0.03, 0.42, M.steel, 0, 0.21, 0);
    cyl(st, 0.2, 0.22, 0.02, M.steel, 0, 0.01, 0);
  }
  // plates show up when someone eats
  W.plates = [0.5, 1.7].map((x) => {
    const g = group(root, 6.7 + x, 0.67, -4.75);
    cyl(g, 0.16, 0.13, 0.02, M.white, 0, 0, 0);
    rbox(g, 0.16, 0.05, 0.1, 0.02, mat('#e0b46b'), 0, 0.035, 0);
    g.visible = false;
    return g;
  });

  // ---- pickleball court, net, practice wall ----
  const cw = COURT.x1 - COURT.x0, cd = COURT.z1 - COURT.z0;
  plane(root, cw + 0.8, cd + 0.8, mat('#ffffff', { map: T.tex(courtCanvas()), r: 0.6 }), (COURT.x0 + COURT.x1) / 2, 0.014, COURT.z, { rx: -Math.PI / 2, recv: true });
  for (const z of [COURT.z0 - 0.15, COURT.z1 + 0.15]) cyl(root, 0.03, 0.035, 0.52, M.dark, COURT.net, 0.26, z);
  const netTex = T.tex(netCanvas());
  plane(root, cd + 0.3, 0.36, new THREE.MeshStandardMaterial({ map: netTex, transparent: true, side: THREE.DoubleSide, roughness: 0.9, depthWrite: false }), COURT.net, 0.3, COURT.z, { ry: Math.PI / 2 });
  box(root, 0.025, 0.035, cd + 0.3, M.white, COURT.net, 0.49, COURT.z, { cast: false });
  const wallBoard = group(root, 11.94, 0, COURT.z, -Math.PI / 2);
  box(wallBoard, 2.6, 1.5, 0.04, mat('#c8a273', { r: 0.8 }), 0, 0.75, 0);
  box(wallBoard, 2.5, 0.04, 0.01, M.white, 0, 0.48, 0.025, { cast: false });
  box(wallBoard, 0.6, 0.6, 0.01, mat('#e5484d', { op: 0.35 }), 0, 0.95, 0.026, { cast: false });
  const ball = sph(root, 0.045, mat('#f4e04d', { r: 0.6, e: '#f4e04d', ei: 0.15 }), 0, 0.05, 0, {}, 12, 10);
  const restPaddles = [
    rbox(root, 0.17, 0.016, 0.2, 0.06, mat('#3b82f6'), COURT.net - 0.4, 0.02, COURT.z1 + 0.35, { ry: 0.4 }),
    rbox(root, 0.17, 0.016, 0.2, 0.06, mat('#e5484d'), COURT.net + 0.4, 0.02, COURT.z1 + 0.4, { ry: -0.3 }),
  ];
  W.pickle = { ball, restPaddles };

  // ---- plants ----
  monstera(root, 10.9, 6.6, 1.3);
  monstera(root, -11.0, 6.4, 1.1);
  monstera(root, 1.95, -7.85, 0.75);
  fiddle(root, -3.5, -7.9);

  // ---- robot vacuum ----
  const vac = group(root, 0, 0, 6.6);
  cyl(vac, 0.22, 0.22, 0.08, mat('#1f2230', { r: 0.4 }), 0, 0.05, 0, {}, 28);
  cyl(vac, 0.16, 0.16, 0.02, mat('#2f3442', { r: 0.3 }), 0, 0.1, 0);
  const vacLed = box(vac, 0.04, 0.02, 0.04, glow('#22d3ee', 2.5), 0.1, 0.11, 0, { cast: false });
  W.vacuum = { vac, vacLed };

  // ---- the meeting table ----
  buildTable(root, W, M);

  // ---- lights ----
  const hemi = new THREE.HemisphereLight('#cfe3ff', '#6b5a4a', 1.2);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1dc', 2.4);
  sun.position.set(-9, 16, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.radius = 3;
  Object.assign(sun.shadow.camera, { left: -15, right: 15, top: 13, bottom: -13, near: 1, far: 45 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  const fill = new THREE.AmbientLight('#ffffff', 0.25);
  scene.add(fill);
  W.lights = { hemi, sun, fill };

  // ---- per-frame updates ----
  let skyKind = null, skyNext = 0;
  W.update = function (t, info) {
    const night = info.night;
    if (info.sky !== skyKind || t > skyNext || t < skyNext - 2) {
      skyKind = info.sky;
      skyNext = t + 1;
      sky.draw(info.sky, t);
    }
    // light mood: the office lights stay on after dark; only the sky outside changes
    hemi.intensity = 1.25;
    hemi.color.set('#cfe3ff');
    sun.intensity = 2.5;
    sun.color.set(night > 0 ? '#fff0d8' : '#fff1dc');
    fill.intensity = 0.28;
    for (const p of W.pendants) p.intensity = 0.5;
    floorLamp.intensity = night * 7;
    aqLight.intensity = 0.3 + night * 2.5;
    arcLight.intensity = 0.3 + night * 2;
    boothLight.intensity = 0.3 + night * 3;
    benchLight.intensity = 0.8 + night * 3;
    spot.intensity = 3;


    // clock
    const d = new Date();
    hands[0].rotation.z = -(((d.getHours() % 12) + d.getMinutes() / 60) / 12) * Math.PI * 2;
    hands[1].rotation.z = -(d.getMinutes() / 60) * Math.PI * 2;

    // screens
    tv.draw(t);
    arcScreen.draw(t);
    scope.draw(t);
    lap.draw(t);
    lap2.draw(t);
    board.draw(info.board);
    for (const role in W.screens) W.screens[role].draw(t, info.screens[role] || 'off');
    for (const role in W.keyboards) {
      const k = W.keyboards[role];
      if (info.screens[role] === 'work') k.color.setHSL((t * 0.3 + k.off) % 1, 0.9, 0.55).multiplyScalar(2);
      else k.color.setRGB(0.05, 0.05, 0.07);
    }

    // rack LEDs
    for (const L of leds) {
      const on = (Math.imul(L.seed + Math.floor(t * (info.busy ? 7 : 1.5) + L.seed * 0.3), 2654435761) >>> 0) % 3 !== 0;
      L.m.color.copy(L.base).multiplyScalar(on ? 1 : 0.08);
    }

    // 3D printer
    const cyc = (t % 40) / 40;
    const hgt = Math.max(0.001, cyc * 0.3);
    W.printer.printed.scale.y = hgt;
    W.printer.printed.position.y = 0.07 + hgt / 2;
    W.printer.gantry.position.y = 0.1 + hgt + 0.06;
    W.printer.head.position.x = Math.sin(t * 3) * 0.2;

    // fish + bubbles + plants
    for (const f of fish) {
      const s = Math.sin(t * f.sp + f.ph);
      f.f.position.x = s * 0.8;
      f.f.position.y = f.y + Math.sin(t * 1.3 + f.ph) * 0.05;
      f.f.rotation.y = Math.cos(t * f.sp + f.ph) > 0 ? 0 : Math.PI;
    }
    for (const b of bubbles) { const p = (t * 0.35 + b.o) % 1; b.m.position.set(0.7 + Math.sin(p * 9) * 0.03, 0.9 + p * 0.8, 0.05); }
    plantsAq.forEach((p, i) => (p.rotation.z = Math.sin(t * 1.4 + i) * 0.12));

    // cat
    W.cat.tail.rotation.y = Math.sin(t * 1.6) * 0.6;
    W.cat.catHead.rotation.z = Math.sin(t * 0.3) * 0.08;

    // steam
    W.espSteam(t);
    W.mugSteam(t);

    // vacuum loop along the front of the room
    const path = [[-3.5, 6.6], [3.5, 6.6], [3.5, 5.9], [-3.5, 5.9]];
    const seg = [7, 0.7, 7, 0.7], total = 15.4;
    let dd = (t * 0.35) % total, i = 0;
    while (dd > seg[i]) { dd -= seg[i]; i++; }
    const [ax, az] = path[i], [bx, bz] = path[(i + 1) % 4];
    const k = dd / seg[i];
    W.vacuum.vac.position.set(ax + (bx - ax) * k, 0, az + (bz - az) * k);
    W.vacuum.vac.rotation.y = Math.atan2(bx - ax, bz - az);
    W.vacuum.vacLed.material.color.setRGB(0.1, Math.floor(t * 2) % 2 ? 2 : 0.6, 2.2);

    // pickleball: a rally between two players, or one player hitting against the wall
    const PB = W.pickle;
    PB.restPaddles.forEach((p) => (p.visible = !info.pickle));
    if (info.pickle === 'match') {
      const u = pickleU(t);
      const out = u < 0.5;
      const f = out ? u * 2 : (u - 0.5) * 2;
      const lx = COURT.x0 + 0.95, rx = COURT.x1 - 0.95;
      const sway = Math.sin(t * 0.7) * 0.25;
      const lz = COURT.z + sway - 0.3, rz = COURT.z + sway + 0.3;
      const x = out ? lx + (rx - lx) * f : rx + (lx - rx) * f;
      const z = out ? lz + (rz - lz) * f : rz + (lz - rz) * f;
      PB.ball.position.set(x, 0.72 + Math.sin(f * Math.PI) * 0.75, z);
    } else if (info.pickle === 'practice') {
      const u = (t * 1.05) % 1;
      const f = u < 0.5 ? u * 2 : 2 - u * 2;
      PB.ball.position.set(COURT.x1 - 0.1 + f * 1.75, 0.7 + Math.sin(f * Math.PI) * 0.25, COURT.z - 0.3);
    } else PB.ball.position.set(COURT.net + 0.6, 0.045, COURT.z1 + 0.2);

    // plates
    W.plates[0].visible = !!info.eat?.[0];
    W.plates[1].visible = !!info.eat?.[1];
  };
  return W;

  // ---- helpers that need closure access ----
  function steamPuffs(parent, x, y, z) {
    const puffs = Array.from({ length: 4 }, (_, i) => ({ m: sph(parent, 0.03, mat('#ffffff', { op: 0.35 }), x, y, z, { cast: false }, 8, 6), o: i / 4 }));
    return (t) => {
      for (const p of puffs) {
        const k = (t * 0.6 + p.o) % 1;
        p.m.position.set(x + Math.sin(k * 6 + p.o * 9) * 0.03, y + k * 0.35, z);
        p.m.scale.setScalar(0.6 + k * 1.6);
        p.m.material.opacity = 0.35 * (1 - k);
      }
    };
  }

  function monstera(parent, x, z, s) {
    const g = group(parent, x, 0, z);
    g.scale.setScalar(s);
    rbox(g, 0.5, 0.45, 0.5, 0.08, M.pot, 0, 0.225, 0);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.3;
      const h = 0.7 + (i % 3) * 0.25;
      const stem = group(g, 0, 0.4, 0, a);
      cyl(stem, 0.012, 0.015, h, mat('#2d6a3e'), 0, h / 2, 0.1, { rx: 0.35 });
      const leaf = sph(stem, 0.26, i % 2 ? M.leaf : M.leaf2, 0, h + 0.02, 0.35, { sy: 0.18, sx: 0.85 }, 14, 8);
      leaf.rotation.x = 0.5;
    }
  }

  function fiddle(parent, x, z) {
    const g = group(parent, x, 0, z);
    cyl(g, 0.22, 0.17, 0.4, M.terracotta, 0, 0.2, 0);
    cyl(g, 0.03, 0.04, 1.4, mat('#5a3d27'), 0, 1.0, 0);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      const y = 1.0 + i * 0.13;
      sph(g, 0.17, i % 2 ? M.leaf : M.leaf2, Math.cos(a) * 0.2, y, Math.sin(a) * 0.2, { sy: 0.5, sz: 0.25 }, 10, 6).rotation.y = -a;
    }
  }
}

// ---- table, chairs, throne, monitors, desk props ----------------------------
function buildTable(root, W, M) {
  const hw = TABLE.halfW, hl = TABLE.halfL, rr = hw;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hl + rr);
  shape.lineTo(-hw, hl - rr);
  shape.absarc(0, hl - rr, rr, Math.PI, 0, true);
  shape.lineTo(hw, -hl + rr);
  shape.absarc(0, -hl + rr, rr, 0, Math.PI, true);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.03, bevelSegments: 3, curveSegments: 40 });
  geo.rotateX(-Math.PI / 2);
  mesh(root, geo, mat('#ffffff', { map: T.oak(), r: 0.45 }), 0, TABLE.top - 0.08, 0);
  for (const z of [-2.8, 0, 2.8]) {
    box(root, 0.24, TABLE.top - 0.08, 0.5, M.dark, 0, (TABLE.top - 0.08) / 2, z);
    box(root, 1.0, 0.04, 0.6, M.dark, 0, 0.02, z);
  }
  box(root, 0.22, 0.02, 6.2, mat('#2a1d13'), 0, TABLE.top + 0.002, 0, { cast: false });
  for (let z = -2.8; z <= 2.8; z += 0.8) box(root, 0.08, 0.02, 0.08, M.brass, 0, TABLE.top + 0.01, z, { cast: false });
  // bonsai in the middle, between the two middle pairs of seats
  const bon = group(root, 0, TABLE.top, 0);
  rbox(bon, 0.3, 0.08, 0.2, 0.02, mat('#2b2f3a'), 0, 0.04, 0);
  cyl(bon, 0.02, 0.03, 0.18, mat('#5a3d27'), 0, 0.16, 0, { rz: 0.3 });
  sph(bon, 0.12, M.leaf, -0.05, 0.27, 0, { sy: 0.6 });
  sph(bon, 0.09, M.leaf2, 0.08, 0.24, 0.03, { sy: 0.6 });

  // pendant lights over the table
  W.pendants = [];
  for (const z of [-2.85, -0.95, 0.95, 2.85]) {
    const light = new THREE.PointLight('#ffd49a', 2, 4.5, 1.6);
    light.position.set(0, 2.3, z);
    root.add(light);
    W.pendants.push(light);
  }

  // chairs, monitors and keyboards
  const team = window.AO.TEAM;
  for (const role in SEATS) {
    const s = SEATS[role];
    const tag = team[role].tag;
    if (role === 'king') throne(root, s, M);
    else chair(root, s, tag, M);
    if (s.side === 'L' || s.side === 'R') {
      const sgn = s.side === 'L' ? -1 : 1;
      const mon = group(root, 0.42 * sgn, TABLE.top, s.z, sgn < 0 ? -Math.PI / 2 + 0.55 : Math.PI / 2 - 0.55);
      monitor(mon, role, W, M);
      const kb = group(root, 0.83 * sgn, TABLE.top + 0.012, s.z, Math.PI / 2);
      keyboard(kb, role, W);
      rbox(root, 0.07, 0.03, 0.11, 0.015, mat('#2a2c36'), 0.83 * sgn, TABLE.top + 0.015, s.z + 0.34 * -sgn);
      deskProp(root, role, 0.62 * sgn, s.z + 0.55, M);
    }
  }
  // King's laptop (we see the lid back with a glowing crown)
  const kl = group(root, 0, TABLE.top + 0.01, -3.65, Math.PI);
  box(kl, 0.56, 0.02, 0.38, mat('#c7ccd6', { m: 0.7, r: 0.3 }), 0, 0, 0);
  const klid = group(kl, 0, 0, -0.19);
  klid.rotation.x = -0.3;
  box(klid, 0.56, 0.36, 0.015, mat('#c7ccd6', { m: 0.7, r: 0.3 }), 0, 0.18, 0);
  const ks = S.monitor('king');
  plane(klid, 0.5, 0.31, new THREE.MeshBasicMaterial({ map: ks.tex, toneMapped: false }), 0, 0.18, 0.009);
  box(klid, 0.1, 0.06, 0.01, glow('#ffd447', 2.2), 0, 0.2, -0.01, { cast: false });
  W.screens.king = ks;
  deskProp(root, 'king', 0.5, -3.6, M);
  // QA's monitor at the near end, facing QA and us
  const qm = group(root, 0, TABLE.top, 3.7, Math.PI);
  monitor(qm, 'qa', W, M, 1.05);
  const qk = group(root, 0, TABLE.top + 0.012, 4.1);
  keyboard(qk, 'qa', W);
  deskProp(root, 'qa', -0.5, 3.75, M);
}

function chair(root, s, tag, M) {
  // light grey seat with a chrome frame, so it stands out on the black rug;
  // the agent's own color runs down the front and back of the backrest
  const g = group(root, s.x, 0, s.z, s.face);
  const seatM = mat('#d5d8de', { r: 0.55 });
  const edgeM = mat('#aeb3bc', { r: 0.5 });
  const accent = mat(tag, { r: 0.45 });
  rbox(g, 0.5, 0.08, 0.48, 0.04, seatM, 0, 0.4, -0.04);
  rbox(g, 0.52, 0.03, 0.5, 0.012, edgeM, 0, 0.355, -0.04);
  rbox(g, 0.48, 0.66, 0.08, 0.04, seatM, 0, 0.8, -0.3, { rx: -0.08 });
  rbox(g, 0.16, 0.6, 0.02, 0.01, accent, 0, 0.8, -0.255, { rx: -0.08 });
  rbox(g, 0.16, 0.6, 0.02, 0.01, accent, 0, 0.81, -0.345, { rx: -0.08 });
  for (const x of [-0.27, 0.27]) { box(g, 0.035, 0.2, 0.035, M.steel, x, 0.52, -0.05); rbox(g, 0.06, 0.03, 0.26, 0.01, edgeM, x, 0.62, -0.02); }
  cyl(g, 0.03, 0.03, 0.34, M.steel, 0, 0.2, -0.04);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    box(g, 0.04, 0.03, 0.28, M.steel, Math.sin(a) * 0.13, 0.05, -0.04 + Math.cos(a) * 0.13, { ry: a });
    sph(g, 0.03, M.black, Math.sin(a) * 0.26, 0.03, -0.04 + Math.cos(a) * 0.26, {}, 8, 6);
  }
}

function throne(root, s, M) {
  const g = group(root, s.x, 0, s.z, s.face);
  const velvet = mat('#8e1b2b', { r: 0.9 });
  rbox(g, 0.86, 1.7, 0.16, 0.05, M.gold, 0, 1.15, -0.34);
  rbox(g, 0.7, 1.5, 0.06, 0.04, velvet, 0, 1.13, -0.25);
  for (let y = 0.6; y < 1.8; y += 0.3) for (const x of [-0.18, 0.18]) sph(g, 0.025, mat('#6d1421'), x, y, -0.21, { cast: false }, 8, 6);
  cone(g, 0.12, 0.22, M.gold, 0, 2.1, -0.34);
  for (const x of [-0.3, 0.3]) sph(g, 0.06, M.gold, x, 2.02, -0.34);
  sph(g, 0.05, mat('#e0245e', { e: '#e0245e', ei: 0.5 }), 0, 1.85, -0.25);
  rbox(g, 0.8, 0.14, 0.6, 0.05, velvet, 0, 0.44, -0.02);
  rbox(g, 0.84, 0.1, 0.64, 0.03, M.gold, 0, 0.35, -0.02);
  for (const x of [-0.42, 0.42]) { rbox(g, 0.1, 0.36, 0.58, 0.04, M.gold, x, 0.6, -0.02); }
  for (const x of [-0.36, 0.36]) for (const z of [-0.28, 0.24]) box(g, 0.07, 0.3, 0.07, M.gold, x, 0.15, z);
}

function monitor(g, role, W, M, size = 0.78) {
  const w = 0.66 * size, h = 0.42 * size, lift = 0.16;
  const backM = mat('#3a3f4d', { r: 0.4, m: 0.5 });
  cyl(g, 0.025, 0.025, lift, backM, 0, lift / 2, -0.02);
  rbox(g, 0.22, 0.02, 0.14, 0.01, backM, 0, 0.01, -0.02);
  rbox(g, w + 0.035, h + 0.035, 0.035, 0.012, M.black, 0, lift + h / 2, 0);
  rbox(g, w * 0.6, h * 0.6, 0.04, 0.015, backM, 0, lift + h / 2, -0.03);
  const sc = S.monitor(role);
  plane(g, w, h, new THREE.MeshBasicMaterial({ map: sc.tex, toneMapped: false, color: new THREE.Color(1.15, 1.15, 1.15) }), 0, lift + h / 2, 0.019);
  W.screens[role] = sc;
}

function keyboard(g, role, W) {
  rbox(g, 0.42, 0.025, 0.14, 0.01, mat('#2a2c36', { r: 0.5 }), 0, 0, 0);
  const m = glow('#ff00ff', 1);
  box(g, 0.4, 0.008, 0.02, m, 0, 0.014, 0.06, { cast: false });
  for (let i = 0; i < 4; i++) box(g, 0.38, 0.006, 0.018, mat('#3a3d48'), 0, 0.016, -0.045 + i * 0.024, { cast: false });
  W.keyboards[role] = { color: m.color, off: Math.random() };
}

function deskProp(root, role, x, z, M) {
  const g = group(root, x, TABLE.top, z);
  switch (role) {
    case 'coder': // energy can + rubber duck
      cyl(g, 0.04, 0.04, 0.14, mat('#22c55e', { m: 0.6, r: 0.3 }), 0, 0.07, 0);
      cyl(g, 0.041, 0.041, 0.02, M.steel, 0, 0.13, 0);
      sph(g, 0.07, mat('#facc15'), 0.12, 0.06, -0.08, { sy: 0.8 });
      sph(g, 0.045, mat('#facc15'), 0.15, 0.13, -0.08);
      cone(g, 0.02, 0.05, mat('#f97316'), 0.2, 0.13, -0.08, { rz: -Math.PI / 2 });
      break;
    case 'designer': // tablet + stylus + swatches
      rbox(g, 0.3, 0.015, 0.22, 0.01, M.black, 0, 0.01, 0);
      box(g, 0.26, 0.002, 0.18, glow('#ff6fae', 1.1), 0, 0.019, 0, { cast: false });
      cyl(g, 0.008, 0.008, 0.18, M.white, 0.18, 0.02, 0, { rx: Math.PI / 2 });
      ['#ff6fae', '#4cc9f0', '#f2c94c'].forEach((c, i) => box(g, 0.06, 0.004, 0.09, mat(c), -0.05 + i * 0.07, 0.003, 0.18, { ry: 0.2 }));
      break;
    case 'integrator': // router + cable coil
      rbox(g, 0.24, 0.05, 0.16, 0.015, mat('#374151'), 0, 0.025, 0);
      for (const dx of [-0.08, 0.08]) cyl(g, 0.008, 0.008, 0.18, M.dark, dx, 0.13, -0.06);
      box(g, 0.03, 0.01, 0.01, glow('#a3e635', 2.5), 0.06, 0.04, 0.08, { cast: false });
      tor(g, 0.07, 0.015, mat('#f97316'), -0.05, 0.015, 0.18, { rx: Math.PI / 2 });
      break;
    case 'tester': // flask with bubbling liquid
      sph(g, 0.08, mat('#e0f2fe', { op: 0.4, r: 0.05 }), 0, 0.08, 0);
      sph(g, 0.065, glow('#4ade80', 1.2), 0, 0.065, 0, { sy: 0.7 });
      cyl(g, 0.025, 0.025, 0.12, mat('#e0f2fe', { op: 0.4, r: 0.05 }), 0, 0.19, 0);
      cyl(g, 0.03, 0.03, 0.03, mat('#9ca3af'), 0.15, 0.015, -0.05);
      break;
    case 'humanizer': // mug + books
      cyl(g, 0.06, 0.055, 0.12, mat('#d62828'), 0, 0.06, 0);
      tor(g, 0.035, 0.012, mat('#d62828'), 0.065, 0.06, 0, { ry: Math.PI / 2 });
      box(g, 0.24, 0.05, 0.17, mat('#2a6b6e'), 0.05, 0.025, 0.2);
      box(g, 0.22, 0.04, 0.16, mat('#d9a441'), 0.05, 0.07, 0.2, { ry: 0.15 });
      break;
    case 'orchestrator': // clipboard + baton
      box(g, 0.2, 0.01, 0.28, mat('#8b5a2b'), 0, 0.005, 0);
      box(g, 0.17, 0.004, 0.22, M.white, 0, 0.012, 0.01);
      cyl(g, 0.006, 0.006, 0.3, M.white, 0.14, 0.01, 0.0, { rx: Math.PI / 2, rz: 0.3 });
      break;
    case 'qa': // magnifying glass + checklist
      tor(g, 0.06, 0.012, M.brass, 0, 0.012, 0, { rx: Math.PI / 2 });
      cyl(g, 0.012, 0.012, 0.14, M.walnutDark, 0.1, 0.012, 0.08, { rx: Math.PI / 2, rz: 0.8 });
      box(g, 0.18, 0.004, 0.24, M.white, -0.18, 0.003, 0.0);
      break;
    case 'king': // goblet + scroll
      cyl(g, 0.05, 0.02, 0.08, M.gold, 0, 0.12, 0);
      cyl(g, 0.01, 0.01, 0.08, M.gold, 0, 0.05, 0);
      cyl(g, 0.04, 0.04, 0.01, M.gold, 0, 0.005, 0);
      cyl(g, 0.03, 0.03, 0.22, mat('#efe2c0'), -1.0, 0.03, 0.0, { rz: Math.PI / 2 });
      break;
    case 'video-editor': { // clapperboard + headphones on a stand
      const clap = group(g, 0, 0, 0, 0.35);
      box(clap, 0.26, 0.2, 0.02, M.black, 0, 0.1, 0);
      box(clap, 0.26, 0.05, 0.022, M.black, 0, 0.24, 0, { rz: 0.18 });
      for (let i = 0; i < 4; i++) box(clap, 0.05, 0.05, 0.004, i % 2 ? M.white : M.black, -0.095 + i * 0.065, 0.24, 0.012, { rz: 0.18 });
      box(clap, 0.2, 0.006, 0.004, M.white, 0, 0.14, 0.012);
      box(clap, 0.2, 0.006, 0.004, M.white, 0, 0.09, 0.012);
      box(clap, 0.03, 0.02, 0.004, glow('#ff3b3b', 2), 0.09, 0.04, 0.012, { cast: false });
      cyl(g, 0.06, 0.06, 0.01, M.steel, -0.22, 0.005, 0.1);
      cyl(g, 0.008, 0.008, 0.22, M.steel, -0.22, 0.11, 0.1);
      tor(g, 0.07, 0.016, mat('#22d3ee', { r: 0.4 }), -0.22, 0.2, 0.1, { ry: Math.PI / 2 }, Math.PI);
      for (const s of [-1, 1]) cyl(g, 0.035, 0.035, 0.03, mat('#1f2937', { r: 0.5 }), -0.22, 0.2, 0.1 + 0.07 * s, { rx: Math.PI / 2 });
      break;
    }
    case 'graphics-designer': { // colour swatch fan + pen cup
      ['#ff3cac', '#784ba0', '#2b86c5', '#ffd447', '#22c55e'].forEach((c, i) => rbox(g, 0.05, 0.004, 0.2, 0.005, mat(c, { r: 0.7 }), 0.02 + i * 0.012, 0.003 + i * 0.004, 0.02, { ry: -0.35 + i * 0.22 }));
      cyl(g, 0.045, 0.04, 0.1, mat('#1f2230', { r: 0.5 }), -0.2, 0.05, 0.08);
      ['#ff3cac', '#22d3ee', '#f4f4f8'].forEach((c, i) => cyl(g, 0.006, 0.006, 0.16, mat(c), -0.2 + (i - 1) * 0.02, 0.13, 0.08 + (i % 2) * 0.015, { rz: (i - 1) * 0.12 }));
      break;
    }
  }
}

function courtCanvas() {
  const cv = T.canvas(1040, 640), c = cv.getContext('2d');
  c.fillStyle = '#2f6b4f';
  c.fillRect(0, 0, 1040, 640);
  const kx = 1040 / (COURT.x1 - COURT.x0 + 0.8), kz = 640 / (COURT.z1 - COURT.z0 + 0.8);
  const ox = 0.4 * kx, oz = 0.4 * kz, w = (COURT.x1 - COURT.x0) * kx, h = (COURT.z1 - COURT.z0) * kz;
  c.fillStyle = '#2b5c9e';
  c.fillRect(ox, oz, w, h);
  const kit = 0.7 * kx, mid = ox + w / 2;
  c.fillStyle = '#3a6fb3';
  c.fillRect(mid - kit, oz, kit * 2, h);
  c.strokeStyle = '#cfd8e3';
  c.lineWidth = 8;
  c.strokeRect(ox, oz, w, h);
  c.beginPath();
  c.moveTo(mid - kit, oz); c.lineTo(mid - kit, oz + h);
  c.moveTo(mid + kit, oz); c.lineTo(mid + kit, oz + h);
  c.moveTo(ox, oz + h / 2); c.lineTo(mid - kit, oz + h / 2);
  c.moveTo(mid + kit, oz + h / 2); c.lineTo(ox + w, oz + h / 2);
  c.stroke();
  return cv;
}

function netCanvas() {
  const cv = T.canvas(512, 64), c = cv.getContext('2d');
  c.strokeStyle = 'rgba(20,20,26,0.85)';
  c.lineWidth = 2;
  for (let x = 0; x <= 512; x += 10) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 64); c.stroke(); }
  for (let y = 0; y <= 64; y += 10) { c.beginPath(); c.moveTo(0, y); c.lineTo(512, y); c.stroke(); }
  return cv;
}

function posterCanvas() {
  const cv = T.canvas(256, 340), c = cv.getContext('2d');
  c.fillStyle = '#111827';
  c.fillRect(0, 0, 256, 340);
  c.fillStyle = '#ff5ce1';
  c.font = '900 64px "Segoe UI", sans-serif';
  c.fillText('SHIP', 30, 110);
  c.fillStyle = '#5ce1e6';
  c.fillText('IT.', 30, 180);
  c.fillStyle = '#d9a441';
  c.fillRect(30, 220, 190, 8);
  c.fillStyle = '#9ca3af';
  c.font = '600 22px "Segoe UI", sans-serif';
  c.fillText('then fix it fast', 30, 270);
  return cv;
}

function artCanvas() {
  const cv = T.canvas(400, 280), c = cv.getContext('2d');
  c.fillStyle = '#f3ede2';
  c.fillRect(0, 0, 400, 280);
  const cols = ['#e8743b', '#2a6b6e', '#d9a441', '#3b4a8a', '#e85d75'];
  for (let i = 0; i < 9; i++) {
    c.fillStyle = cols[i % cols.length];
    c.beginPath();
    c.arc(60 + (i % 3) * 140, 60 + Math.floor(i / 3) * 80, 26 + (i % 2) * 12, 0, Math.PI * 2);
    c.fill();
  }
  return cv;
}
