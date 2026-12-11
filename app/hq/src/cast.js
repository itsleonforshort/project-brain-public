// The people: chibi figures with jointed arms and legs, dressed for their job.
import * as THREE from 'three';
import { mat, glow, box, rbox, cyl, sph, cap, tor, cone, plane, mesh, group, pickleU } from './util.js';
import { emblem, plaid } from './textures.js';

export const LOOKS = {
  boss: { skin: '#f1c27d', hair: '#9aa0a8', style: 'slick', shirt: '#26324d', pants: '#1f2840', shoes: '#121218', outfit: 'suit', accent: '#d97757' },
  king: { skin: '#e0ac7e', hair: '#ececf4', style: 'short', shirt: '#6b3fa0', pants: '#3a2a50', shoes: '#2a1a10', outfit: 'robe', head: ['crown', 'beard'] },
  orchestrator: { skin: '#c68642', hair: '#18181c', style: 'slick', shirt: '#1a1a22', pants: '#1a1a22', shoes: '#0e0e12', outfit: 'tux', accent: '#ff8c1a', head: ['headset'] },
  designer: { skin: '#f1c27d', hair: '#7c3aed', style: 'long', shirt: '#f2c94c', pants: '#2a9d8f', shoes: '#e85d75', outfit: 'splat', head: ['beret', 'earrings'] },
  integrator: { skin: '#8d5524', hair: '#2a1a0a', style: 'short', shirt: '#5b6472', pants: '#33415c', shoes: '#3a2a1a', outfit: 'hivis', head: ['hardhat'] },
  coder: { skin: '#ffdbac', hair: '#2b1d14', style: 'none', shirt: '#24242e', pants: '#16161c', shoes: '#e5e7eb', outfit: 'hoodie', head: ['hood', 'shades'] },
  tester: { skin: '#f1c27d', hair: '#c0392b', style: 'spiky', shirt: '#f4f6f8', pants: '#4a4e69', shoes: '#1a1a1a', outfit: 'labcoat', head: ['goggles'] },
  humanizer: { skin: '#e0ac69', hair: '#7b4b2a', style: 'bun', shirt: '#e9c46a', pants: '#5c4b3b', shoes: '#6b3a2a', outfit: 'cardigan', head: ['glasses'] },
  qa: { skin: '#a0663a', hair: '#2b1d14', style: 'short', shirt: '#c8a46a', pants: '#4a3a2a', shoes: '#2a1a10', outfit: 'trench', head: ['deerstalker'] },
  'graphics-designer': { skin: '#c68642', hair: '#efe0b8', style: 'short', shirt: '#111318', pants: '#111318', shoes: '#f4f4f8', outfit: 'turtleneck', accent: '#ff3cac', head: ['roundglasses', 'pencil'] },
  'video-editor': { skin: '#8d5524', hair: '#1f1a17', style: 'short', shirt: '#1f2937', pants: '#3b3f4a', shoes: '#f97316', outfit: 'filmtee', accent: '#22d3ee', head: ['cap', 'headphones'] },
};

export function makePerson(role) {
  const L = LOOKS[role];
  const root = new THREE.Group();
  const skin = mat(L.skin, { r: 0.55 }), shirt = mat(L.shirt, { r: 0.8 }), pants = mat(L.pants, { r: 0.85 });
  const shoes = mat(L.shoes, { r: 0.45 }), hair = mat(L.hair, { r: L.style === 'slick' ? 0.3 : 0.65 });
  const P = { role, root, arms: [], legs: [], props: {} };

  const hips = group(root, 0, 0.42, 0);
  P.hips = hips;
  rbox(hips, 0.36, 0.14, 0.24, 0.06, pants, 0, 0.02, 0);
  for (const s of [-1, 1]) {
    const hip = group(hips, 0.095 * s, 0, 0);
    cap(hip, 0.08, 0.1, pants, 0, -0.1, 0);
    const knee = group(hip, 0, -0.2, 0);
    cap(knee, 0.072, 0.08, pants, 0, -0.09, 0);
    rbox(knee, 0.13, 0.08, 0.22, 0.035, shoes, 0, -0.19, 0.04);
    P.legs.push({ hip, knee, s });
  }

  const spine = group(hips, 0, 0.07, 0);
  P.spine = spine;
  rbox(spine, 0.42, 0.4, 0.27, 0.09, shirt, 0, 0.2, 0);
  outfit(spine, L);

  const sleeve = L.outfit === 'hivis' ? mat('#5b6472') : shirt;
  for (const s of [-1, 1]) {
    const sh = group(spine, 0.25 * s, 0.34, 0);
    sph(sh, 0.078, sleeve, 0, 0, 0);
    cap(sh, 0.064, 0.09, sleeve, 0, -0.1, 0);
    const el = group(sh, 0, -0.19, 0);
    el.rotation.order = 'YXZ';
    cap(el, 0.058, 0.07, sleeve, 0, -0.08, 0);
    const hand = group(el, 0, -0.18, 0);
    sph(hand, 0.07, skin, 0, 0, 0);
    P.arms.push({ sh, el, hand, s });
  }

  const neck = group(spine, 0, 0.4, 0);
  cyl(neck, 0.08, 0.09, 0.08, skin, 0, 0.02, 0);
  const head = group(neck, 0, 0.04, 0);
  P.head = head;
  rbox(head, 0.54, 0.5, 0.48, 0.16, skin, 0, 0.25, 0);
  const eyeM = mat('#1a1420', { r: 0.25 });
  P.eyes = [-1, 1].map((s) => rbox(head, 0.07, 0.1, 0.04, 0.02, eyeM, 0.1 * s, 0.27, 0.232, { cast: false }));
  for (const s of [-1, 1]) sph(head, 0.016, mat('#ffffff'), 0.1 * s + 0.014, 0.295, 0.255, { cast: false }, 8, 6);
  P.mouth = rbox(head, 0.1, 0.025, 0.02, 0.01, mat('#7a3b2e'), 0, 0.14, 0.24, { cast: false });
  for (const s of [-1, 1]) cyl(head, 0.045, 0.045, 0.01, mat('#ff9a9a', { op: 0.5 }), 0.17 * s, 0.17, 0.235, { rx: Math.PI / 2, cast: false });
  hairStyle(head, L.style, hair);
  for (const h of L.head || []) headGear(head, h, L, hair);

  // props, shown only during some activities
  const hand = P.arms[1].hand, other = P.arms[0].hand;
  P.props.mug = group(hand, 0, -0.04, 0.06);
  cyl(P.props.mug, 0.05, 0.045, 0.11, mat('#f4f4f8'), 0, 0, 0);
  P.props.sandwich = group(hand, 0, -0.02, 0.07);
  rbox(P.props.sandwich, 0.14, 0.06, 0.1, 0.02, mat('#e0b46b'), 0, 0, 0);
  box(P.props.sandwich, 0.15, 0.015, 0.11, mat('#4ade80'), 0, 0, 0);
  P.props.phone = group(hand, 0, 0.02, 0.05);
  rbox(P.props.phone, 0.05, 0.13, 0.02, 0.008, mat('#111318', { r: 0.3 }), 0, 0, 0);
  P.props.paddle = group(hand, 0, -0.05, 0.03);
  rbox(P.props.paddle, 0.17, 0.2, 0.016, 0.06, mat(['#3b82f6', '#e5484d', '#22c55e', '#f59e0b'][role.length % 4], { r: 0.4 }), 0, -0.17, 0);
  rbox(P.props.paddle, 0.035, 0.11, 0.03, 0.012, mat('#1f2230'), 0, -0.03, 0);
  P.props.cup = group(hand, 0, -0.03, 0.05);
  cyl(P.props.cup, 0.04, 0.03, 0.09, mat('#e0f2fe', { op: 0.7 }), 0, 0, 0);
  P.props.marker = group(hand, 0, -0.04, 0.05);
  cyl(P.props.marker, 0.015, 0.015, 0.14, mat('#3b6fe0'), 0, 0, 0, { rx: Math.PI / 2 });
  P.props.controller = group(spine, 0, 0.12, 0.33);
  rbox(P.props.controller, 0.22, 0.05, 0.11, 0.025, mat('#1f2230'), 0, 0, 0);
  box(P.props.controller, 0.04, 0.01, 0.04, glow('#ef4444', 1.5), 0.06, 0.03, 0, { cast: false });
  P.props.book = group(spine, 0, 0.12, 0.34);
  box(P.props.book, 0.3, 0.02, 0.2, mat('#f4efe2'), 0, 0, 0, { rx: -0.6 });
  box(P.props.book, 0.32, 0.015, 0.21, mat('#b91c1c'), 0, -0.012, 0.004, { rx: -0.6 });
  P.props.magnifier = group(other, 0, -0.04, 0.05);
  tor(P.props.magnifier, 0.07, 0.014, mat('#c9a227', { m: 0.8, r: 0.3 }), 0, 0.08, 0.02);
  cyl(P.props.magnifier, 0.014, 0.014, 0.1, mat('#4a3122'), 0, 0, 0);
  for (const k in P.props) P.props[k].visible = false;

  root.traverse((o) => { if (o.isMesh) o.castShadow = o.castShadow !== false; });
  P.blinkAt = Math.random() * 4;
  return P;
}

function hairStyle(head, st, hm) {
  if (st === 'none') return;
  rbox(head, 0.58, 0.2, 0.52, 0.09, hm, 0, 0.45, -0.01);
  rbox(head, 0.58, 0.38, 0.14, 0.06, hm, 0, 0.32, -0.2);
  for (const s of [-1, 1]) rbox(head, 0.07, 0.24, 0.32, 0.03, hm, 0.275 * s, 0.37, -0.05);
  if (st !== 'slick') rbox(head, 0.46, 0.09, 0.08, 0.035, hm, 0.03, 0.43, 0.22, { rz: -0.08 });
  else rbox(head, 0.5, 0.07, 0.06, 0.03, hm, 0, 0.47, 0.21);
  if (st === 'long') {
    rbox(head, 0.6, 0.72, 0.14, 0.06, hm, 0, 0.1, -0.22);
    for (const s of [-1, 1]) rbox(head, 0.08, 0.6, 0.22, 0.04, hm, 0.29 * s, 0.14, 0.02);
  }
  if (st === 'bun') sph(head, 0.14, hm, 0, 0.6, -0.14);
  if (st === 'spiky')
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      cone(head, 0.08, 0.22, hm, Math.cos(a) * 0.17, 0.58, Math.sin(a) * 0.15, { rx: Math.sin(a) * 0.5, rz: -Math.cos(a) * 0.5 });
    }
}

function headGear(head, kind, L, hm) {
  const gold = mat('#e2b33c', { r: 0.25, m: 0.9 });
  switch (kind) {
    case 'crown': {
      const g = group(head, 0, 0.56, 0);
      mesh(g, new THREE.CylinderGeometry(0.2, 0.21, 0.13, 24, 1, true), mat('#e2b33c', { r: 0.25, m: 0.9, side: THREE.DoubleSide }), 0, 0, 0);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        cone(g, 0.04, 0.11, gold, Math.cos(a) * 0.2, 0.11, Math.sin(a) * 0.2);
        sph(g, 0.022, mat(i % 2 ? '#e0245e' : '#3b82f6', { e: i % 2 ? '#e0245e' : '#3b82f6', ei: 0.4 }), Math.cos(a + 0.5) * 0.205, 0, Math.sin(a + 0.5) * 0.205, { cast: false }, 8, 6);
      }
      break;
    }
    case 'beard':
      rbox(head, 0.46, 0.22, 0.12, 0.06, mat('#f2f2f6', { r: 0.9 }), 0, 0.06, 0.2);
      rbox(head, 0.24, 0.05, 0.05, 0.02, mat('#f2f2f6'), 0, 0.17, 0.255);
      break;
    case 'headset': {
      tor(head, 0.3, 0.025, mat('#2a2c34', { r: 0.4 }), 0, 0.28, 0, {}, Math.PI);
      for (const s of [-1, 1]) cyl(head, 0.085, 0.085, 0.06, mat('#2a2c34'), 0.3 * s, 0.27, 0, { rz: Math.PI / 2 });
      box(head, 0.02, 0.02, 0.26, mat('#2a2c34'), -0.27, 0.17, 0.13, { ry: 0.35 });
      sph(head, 0.035, mat(L.accent), -0.19, 0.15, 0.26);
      break;
    }
    case 'beret': {
      cyl(head, 0.27, 0.3, 0.09, mat('#e63946', { r: 0.9 }), 0.05, 0.53, -0.02, { rz: 0.22 });
      cyl(head, 0.02, 0.02, 0.05, mat('#e63946'), 0.07, 0.6, -0.02);
      break;
    }
    case 'earrings':
      for (const s of [-1, 1]) tor(head, 0.04, 0.008, gold, 0.28 * s, 0.1, 0.03, { ry: Math.PI / 2 });
      break;
    case 'hardhat': {
      mesh(head, new THREE.SphereGeometry(0.31, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat('#ffcc00', { r: 0.35 }), 0, 0.42, 0);
      cyl(head, 0.37, 0.37, 0.03, mat('#ffcc00', { r: 0.35 }), 0, 0.43, 0.03);
      box(head, 0.06, 0.05, 0.5, mat('#f0b400'), 0, 0.72, 0);
      break;
    }
    case 'hood': {
      const hm2 = mat(L.shirt, { r: 0.85 }), rim = mat('#1a1a21', { r: 0.9 });
      rbox(head, 0.64, 0.16, 0.54, 0.07, hm2, 0, 0.5, -0.02);
      rbox(head, 0.64, 0.54, 0.12, 0.05, hm2, 0, 0.26, -0.26);
      for (const s of [-1, 1]) rbox(head, 0.08, 0.5, 0.46, 0.03, hm2, 0.31 * s, 0.25, -0.03);
      rbox(head, 0.6, 0.06, 0.06, 0.02, rim, 0, 0.47, 0.22);
      for (const s of [-1, 1]) rbox(head, 0.06, 0.42, 0.06, 0.02, rim, 0.29 * s, 0.25, 0.21);
      break;
    }
    case 'shades': {
      rbox(head, 0.46, 0.11, 0.04, 0.02, mat('#0a0a0e', { r: 0.15, m: 0.5 }), 0, 0.28, 0.25);
      for (const s of [-1, 1]) box(head, 0.12, 0.014, 0.01, glow('#39ff14', 2.4), 0.1 * s, 0.31, 0.272, { cast: false });
      break;
    }
    case 'glasses': {
      const fm = mat('#3b2a1e', { r: 0.4 });
      for (const s of [-1, 1]) tor(head, 0.065, 0.012, fm, 0.1 * s, 0.27, 0.255);
      box(head, 0.07, 0.012, 0.012, fm, 0, 0.28, 0.258);
      break;
    }
    case 'goggles': {
      mesh(head, new THREE.CylinderGeometry(0.285, 0.285, 0.07, 24, 1, true), mat('#ff8a2a', { side: THREE.DoubleSide }), 0, 0.42, 0);
      for (const s of [-1, 1]) cyl(head, 0.08, 0.08, 0.06, mat('#5ce1e6', { r: 0.1, e: '#5ce1e6', ei: 0.3 }), 0.1 * s, 0.42, 0.26, { rx: Math.PI / 2 });
      break;
    }
    case 'deerstalker': {
      const pl = mat('#ffffff', { map: plaid('#8b6b3e', '#5a4328'), r: 0.9 });
      mesh(head, new THREE.SphereGeometry(0.31, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), pl, 0, 0.4, 0);
      for (const s of [-1, 1]) mesh(head, new THREE.CylinderGeometry(0.17, 0.17, 0.03, 16, 1, false, -Math.PI / 2, Math.PI), pl, 0, 0.42, 0.27 * s, { ry: s > 0 ? 0 : Math.PI, rx: 0.15 * s });
      sph(head, 0.03, mat('#5a4328'), 0, 0.71, 0);
      for (const s of [-1, 1]) rbox(head, 0.05, 0.12, 0.16, 0.02, pl, 0.24 * s, 0.6, 0, { rz: -0.5 * s });
      break;
    }
    case 'roundglasses': {
      // thick black round frames, the creative-director look
      const fm = mat('#0a0a0e', { r: 0.3 });
      for (const s of [-1, 1]) tor(head, 0.075, 0.016, fm, 0.1 * s, 0.27, 0.255);
      box(head, 0.06, 0.014, 0.014, fm, 0, 0.28, 0.258);
      for (const s of [-1, 1]) box(head, 0.014, 0.014, 0.2, fm, 0.19 * s, 0.28, 0.16);
      break;
    }
    case 'pencil':
      // a pencil tucked behind the right ear
      cyl(head, 0.012, 0.012, 0.26, mat('#f5b301'), 0.3, 0.3, 0.02, { rx: Math.PI / 2 });
      cone(head, 0.012, 0.03, mat('#e8c9a0'), 0.3, 0.3, 0.165, { rx: Math.PI / 2 });
      sph(head, 0.012, mat('#e85d75'), 0.3, 0.3, -0.11, {}, 8, 6);
      break;
    case 'cap': {
      // backwards baseball cap in the agent's colour, brim at the back
      const cm = mat(L.accent, { r: 0.7 });
      mesh(head, new THREE.SphereGeometry(0.3, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), cm, 0, 0.4, 0);
      cyl(head, 0.31, 0.31, 0.04, cm, 0, 0.41, 0);
      mesh(head, new THREE.CylinderGeometry(0.22, 0.22, 0.025, 16, 1, false, Math.PI / 2, Math.PI), cm, 0, 0.42, -0.2, { rx: -0.12 });
      sph(head, 0.03, mat('#111318'), 0, 0.71, 0, {}, 8, 6);
      break;
    }
    case 'headphones': {
      // big over-ear headphones, resting over the cap
      const hm2 = mat('#1f2937', { r: 0.4 });
      tor(head, 0.33, 0.028, hm2, 0, 0.3, 0, {}, Math.PI);
      for (const s of [-1, 1]) {
        cyl(head, 0.1, 0.1, 0.07, hm2, 0.31 * s, 0.26, 0, { rz: Math.PI / 2 });
        cyl(head, 0.07, 0.07, 0.01, glow(L.accent, 1.6), 0.35 * s, 0.26, 0, { rz: Math.PI / 2, cast: false });
      }
      break;
    }
  }
}

function outfit(spine, L) {
  const front = 0.137;
  switch (L.outfit) {
    case 'suit':
      rbox(spine, 0.14, 0.26, 0.02, 0.01, mat('#f4f4f8'), 0, 0.27, front);
      box(spine, 0.06, 0.24, 0.02, mat(L.accent), 0, 0.22, front + 0.012);
      for (const s of [-1, 1]) box(spine, 0.06, 0.24, 0.02, mat('#1c2640'), 0.1 * s, 0.27, front + 0.005, { rz: 0.3 * s });
      break;
    case 'tux':
      rbox(spine, 0.16, 0.32, 0.02, 0.01, mat('#f4f4f8'), 0, 0.23, front);
      for (const s of [-1, 1]) cone(spine, 0.04, 0.07, mat(L.accent), 0.035 * s, 0.37, front + 0.02, { rz: (Math.PI / 2) * s });
      sph(spine, 0.02, mat(L.accent), 0, 0.37, front + 0.02);
      for (const s of [-1, 1]) box(spine, 0.12, 0.22, 0.03, mat('#14141a'), 0.07 * s, -0.08, -0.12, { rz: 0.1 * s });
      break;
    case 'robe': {
      tor(spine, 0.2, 0.065, mat('#f4f4f8', { r: 1 }), 0, 0.38, 0, { rx: Math.PI / 2 });
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; sph(spine, 0.018, mat('#111'), Math.cos(a) * 0.2, 0.4, Math.sin(a) * 0.2 + 0.03, { cast: false }, 6, 4); }
      box(spine, 0.5, 0.6, 0.04, mat('#8e1b2b', { r: 0.9 }), 0, 0.08, -0.16);
      box(spine, 0.43, 0.05, 0.28, mat('#e2b33c', { m: 0.8, r: 0.3 }), 0, 0.06, 0);
      break;
    }
    case 'splat': {
      const cols = ['#ff5ce1', '#4cc9f0', '#3b82f6', '#22c55e', '#e63946'];
      const spots = [[-0.12, 0.3, 0.035], [0.1, 0.26, 0.03], [0.02, 0.14, 0.045], [-0.08, 0.08, 0.025], [0.13, 0.1, 0.03], [0.0, 0.33, 0.02]];
      spots.forEach(([x, y, rr], i) => {
        mesh(spine, new THREE.CircleGeometry(rr, 12), mat(cols[i % cols.length]), x, y, front + 0.002, { cast: false });
        mesh(spine, new THREE.CircleGeometry(rr * 0.8, 12), mat(cols[(i + 2) % cols.length]), -x, y - 0.03, -front - 0.002, { ry: Math.PI, cast: false });
      });
      break;
    }
    case 'hivis': {
      const lime = mat('#b8f400', { r: 0.6 }), refl = glow('#e5e7eb', 1.1);
      for (const s of [-1, 1]) {
        rbox(spine, 0.15, 0.38, 0.02, 0.01, lime, 0.11 * s, 0.2, front);
        for (const y of [0.13, 0.27]) box(spine, 0.15, 0.03, 0.01, refl, 0.11 * s, y, front + 0.012, { cast: false });
      }
      rbox(spine, 0.42, 0.38, 0.02, 0.01, lime, 0, 0.2, -front);
      for (const y of [0.13, 0.27]) box(spine, 0.42, 0.03, 0.01, refl, 0, y, -front - 0.012, { cast: false });
      tor(spine, 0.13, 0.025, mat('#f97316'), -0.18, 0.32, 0, { ry: Math.PI / 2, rx: 0.5 });
      break;
    }
    case 'hoodie': {
      rbox(spine, 0.28, 0.11, 0.02, 0.01, mat('#1b1b23'), 0, 0.08, front);
      for (const s of [-1, 1]) cyl(spine, 0.008, 0.008, 0.14, mat('#e5e7eb'), 0.05 * s, 0.3, front + 0.01);
      const em = new THREE.MeshBasicMaterial({ map: emblem('</>', '#39ff14'), transparent: true, toneMapped: false, color: new THREE.Color(1.6, 1.6, 1.6) });
      plane(spine, 0.16, 0.08, em, 0, 0.2, front + 0.004);
      break;
    }
    case 'labcoat': {
      const coat = mat('#f4f6f8', { r: 0.8 });
      box(spine, 0.44, 0.22, 0.29, coat, 0, -0.08, 0);
      for (const s of [-1, 1]) box(spine, 0.04, 0.36, 0.02, mat('#d7dde4'), 0.06 * s, 0.2, front + 0.004, { rz: 0.15 * s });
      box(spine, 0.08, 0.06, 0.01, mat('#e5e7eb'), 0.12, 0.25, front + 0.006);
      ['#3b82f6', '#e5484d'].forEach((c, i) => cyl(spine, 0.007, 0.007, 0.08, mat(c), 0.1 + i * 0.03, 0.29, front + 0.01));
      break;
    }
    case 'trench': {
      const coat = mat(L.shirt, { r: 0.85 });
      box(spine, 0.44, 0.24, 0.29, coat, 0, -0.09, 0);
      box(spine, 0.44, 0.05, 0.29, mat('#5a4328'), 0, 0.08, 0);
      box(spine, 0.06, 0.04, 0.01, mat('#c9a227', { m: 0.8 }), 0, 0.08, front + 0.01);
      rbox(spine, 0.38, 0.12, 0.08, 0.03, coat, 0, 0.42, -0.08, { rx: -0.3 });
      for (const s of [-1, 1]) for (const y of [0.18, 0.28]) sph(spine, 0.014, mat('#3a2a1a'), 0.08 * s, y, front + 0.008, { cast: false }, 6, 4);
      break;
    }
    case 'cardigan': {
      rbox(spine, 0.12, 0.38, 0.02, 0.01, mat('#f4f4f8'), 0, 0.2, front);
      for (const y of [0.1, 0.2, 0.3]) sph(spine, 0.012, mat('#7b4b2a'), 0.08, y, front + 0.008, { cast: false }, 6, 4);
      tor(spine, 0.17, 0.06, mat('#d62828', { r: 0.95 }), 0, 0.4, 0, { rx: Math.PI / 2 });
      rbox(spine, 0.09, 0.26, 0.04, 0.02, mat('#d62828', { r: 0.95 }), 0.08, 0.24, front + 0.03);
      break;
    }
    case 'turtleneck': {
      // black turtleneck with a high collar and a colour-swatch lanyard badge
      tor(spine, 0.11, 0.05, mat(L.shirt, { r: 0.9 }), 0, 0.41, 0, { rx: Math.PI / 2 });
      const lan = mat(L.accent, { r: 0.7 });
      for (const s of [-1, 1]) box(spine, 0.012, 0.22, 0.01, lan, 0.07 * s, 0.28, front + 0.006, { rz: 0.28 * s });
      rbox(spine, 0.1, 0.07, 0.01, 0.01, mat('#f4f4f8'), 0, 0.14, front + 0.008);
      ['#ff3cac', '#2b86c5', '#ffd447'].forEach((c, i) => box(spine, 0.025, 0.04, 0.004, mat(c), -0.03 + i * 0.03, 0.14, front + 0.014, { cast: false }));
      break;
    }
    case 'filmtee': {
      // dark tee with a glowing REC badge, rolled sleeves, a lanyard with a crew pass
      const em = new THREE.MeshBasicMaterial({ map: emblem('REC', '#ff3b3b'), transparent: true, toneMapped: false, color: new THREE.Color(1.5, 1.5, 1.5) });
      plane(spine, 0.16, 0.08, em, 0.02, 0.2, front + 0.004);
      sph(spine, 0.016, glow('#ff3b3b', 2.2), -0.085, 0.2, front + 0.006, { cast: false }, 8, 6);
      const lan = mat(L.accent, { r: 0.6 });
      for (const s of [-1, 1]) box(spine, 0.012, 0.2, 0.01, lan, 0.06 * s, 0.3, front + 0.006, { rz: 0.25 * s });
      rbox(spine, 0.08, 0.06, 0.01, 0.01, mat('#f4f4f8'), 0, 0.08, front + 0.008);
      box(spine, 0.06, 0.012, 0.004, mat(L.accent), 0, 0.095, front + 0.014, { cast: false });
      break;
    }
  }
}

// ---- Poses ----------------------------------------------------------------
const lerp = (a, b, k) => a + (b - a) * k;

function reset(P) {
  P.hips.position.set(0, 0.42, 0);
  P.hips.rotation.set(0, 0, 0);
  P.spine.rotation.set(0, 0, 0);
  P.spine.scale.set(1, 1, 1);
  P.head.rotation.set(0, 0, 0);
  for (const a of P.arms) { a.sh.rotation.set(0, 0, 0.07 * a.s); a.el.rotation.set(-0.12, 0, 0); }
  for (const l of P.legs) { l.hip.rotation.set(0, 0, 0); l.knee.rotation.set(0, 0, 0); }
  for (const k in P.props) P.props[k].visible = false;
}

function sit(P, h = 0.47, hip = -1.5, knee = 1.5) {
  P.hips.position.y = h;
  for (const l of P.legs) { l.hip.rotation.x = hip; l.knee.rotation.x = knee; }
}

const arm = (a, sx, sz, ex, ey = 0) => { a.sh.rotation.x = sx; a.sh.rotation.z = sz * a.s; a.el.rotation.x = ex; a.el.rotation.y = ey * a.s; };

// name: what they are doing. t: time. o: extra info (walk phase, etc.)
export function pose(P, name, t, o = {}) {
  reset(P);
  const ph = o.phase || 0;
  const breathe = 1 + Math.sin(t * 2 + ph) * 0.012;
  P.spine.scale.y = breathe;
  // blinking
  const blink = ((t + P.blinkAt) % 4.2) < 0.12;
  for (const e of P.eyes) e.scale.y = blink ? 0.15 : 1;
  P.mouth.scale.set(1, 1, 1);

  switch (name) {
    case 'walk': {
      const w = o.walk || 0;
      const sw = Math.sin(w);
      P.hips.position.y = 0.42 + Math.abs(Math.cos(w)) * 0.035;
      P.legs[0].hip.rotation.x = sw * 0.6;
      P.legs[1].hip.rotation.x = -sw * 0.6;
      P.legs[0].knee.rotation.x = Math.max(0, -sw) * 0.8 + 0.05;
      P.legs[1].knee.rotation.x = Math.max(0, sw) * 0.8 + 0.05;
      arm(P.arms[0], -sw * 0.5, 0.08, -0.35);
      arm(P.arms[1], sw * 0.5, 0.08, -0.35);
      P.spine.rotation.y = sw * 0.08;
      if (o.carry) P.props[o.carry].visible = true;
      break;
    }
    case 'type': {
      sit(P);
      P.spine.rotation.x = 0.1;
      P.head.rotation.x = 0.04 + Math.sin(t * 1.7 + ph) * 0.03;
      P.head.rotation.y = Math.sin(t * 0.4 + ph) * 0.1;
      for (const a of P.arms) {
        const k = Math.sin(t * 16 + (a.s > 0 ? 0 : Math.PI) + ph);
        arm(a, -0.62 + k * 0.05, -0.12, -0.78 + k * 0.16, -0.18);
      }
      // now and then reach for the mouse
      if ((t + ph) % 7 > 5.6) arm(P.arms[1], -0.7, 0.18, -0.6, 0.1);
      if (P.role === 'qa' && (t + ph) % 9 > 6.5) { P.props.magnifier.visible = true; arm(P.arms[0], -0.9, -0.05, -1.4, -0.3); P.head.rotation.x = 0.25; }
      break;
    }
    case 'wait': {
      sit(P);
      P.spine.rotation.x = -0.16;
      P.head.rotation.x = -0.12;
      P.head.rotation.y = Math.sin(t * 0.6 + ph) * 0.35;
      for (const a of P.arms) arm(a, -2.75, 0.55, -2.15);
      P.legs[0].knee.rotation.x = 1.5 + Math.max(0, Math.sin(t * 7 + ph)) * 0.25;
      break;
    }
    case 'cheer': {
      sit(P);
      for (const a of P.arms) arm(a, -2.9 + Math.sin(t * 12 + a.s) * 0.15, 0.35, -0.2);
      P.head.rotation.x = -0.2;
      P.mouth.scale.set(1.2, 3, 1);
      break;
    }
    case 'sitIdle': {
      sit(P);
      for (const a of P.arms) arm(a, -0.5, -0.05, -0.6);
      P.head.rotation.y = Math.sin(t * 0.5 + ph) * 0.3;
      break;
    }
    case 'stand':
      for (const a of P.arms) arm(a, 0.02, 0.08, -0.15);
      P.head.rotation.y = Math.sin(t * 0.5 + ph) * 0.25;
      break;
    case 'arcade': {
      for (const a of P.arms) arm(a, -1.15 + Math.sin(t * 22 + a.s * 2) * 0.06, -0.12, -0.35 + Math.sin(t * 19 + a.s) * 0.1);
      P.head.rotation.x = -0.12;
      P.hips.position.y = 0.42 + Math.abs(Math.sin(t * 5)) * 0.015;
      P.spine.rotation.z = Math.sin(t * 1.3 + ph) * 0.06;
      break;
    }
    case 'tinker': {
      for (const a of P.arms) arm(a, -0.95 + Math.sin(t * 3 + a.s) * 0.15, -0.1, -0.7 + Math.cos(t * 3.4 + a.s) * 0.2);
      P.spine.rotation.x = 0.2;
      P.head.rotation.x = 0.3;
      break;
    }
    case 'watch': {
      for (const a of P.arms) arm(a, 0.35, -0.12, -0.9, -0.6);
      P.head.rotation.y = Math.sin(t * 0.7 + ph) * 0.35;
      P.head.rotation.x = 0.05;
      P.spine.rotation.x = 0.06;
      break;
    }
    case 'sleep': {
      sit(P, 0.5);
      P.spine.rotation.x = -0.3;
      P.head.rotation.z = 0.45;
      P.head.rotation.x = 0.15;
      for (const e of P.eyes) e.scale.y = 0.12;
      for (const a of P.arms) arm(a, -0.45, -0.05, -0.65);
      P.spine.scale.y = 1 + Math.sin(t * 1.2) * 0.025;
      break;
    }
    case 'game': {
      sit(P, 0.5);
      P.spine.rotation.x = -0.05;
      P.spine.rotation.z = Math.sin(t * 0.9 + ph) * 0.1;
      P.head.rotation.x = 0.28;
      P.props.controller.visible = true;
      for (const a of P.arms) arm(a, -0.8, -0.32, -1.25 + Math.sin(t * 18 + a.s) * 0.06, -0.35);
      break;
    }
    case 'read': {
      sit(P, 0.3, -1.25, 0.9);
      P.spine.rotation.x = -0.22;
      P.head.rotation.x = 0.3;
      P.props.book.visible = true;
      for (const a of P.arms) arm(a, -0.85, -0.25, -1.15, -0.35);
      if ((t + ph) % 8 < 0.5) arm(P.arms[1], -1.1, 0.1, -1.0, -0.1);
      break;
    }
    case 'eat': {
      sit(P);
      const k = (t * 0.45 + ph) % 1;
      const up = k > 0.5 ? Math.sin((k - 0.5) * 2 * Math.PI) : 0;
      arm(P.arms[0], -0.7, -0.05, -0.5);
      arm(P.arms[1], lerp(-0.75, -1.55, up), lerp(-0.05, -0.32, up), lerp(-0.5, -2.1, up), -0.1 * up);
      P.props.sandwich.visible = true;
      P.mouth.scale.set(1, 1 + Math.abs(Math.sin(t * 9)) * 1.6 * (k < 0.5 ? 1 : 0.3), 1);
      P.head.rotation.x = 0.05 + (k < 0.5 ? Math.sin(t * 9) * 0.03 : 0);
      break;
    }
    case 'coffee': {
      const k = (t * 0.2 + ph) % 1;
      if (k < 0.45) {
        for (const a of P.arms) arm(a, -1.05 + Math.sin(t * 4 + a.s) * 0.1, -0.1, -0.45);
        P.head.rotation.x = 0.25;
      } else {
        P.props.mug.visible = true;
        const sip = Math.max(0, Math.sin((k - 0.45) * 12));
        arm(P.arms[1], lerp(-0.6, -1.4, sip), lerp(-0.1, -0.3, sip), lerp(-1.0, -2.0, sip), -0.1);
        arm(P.arms[0], 0.02, 0.08, -0.15);
        P.head.rotation.x = -0.1 * sip;
      }
      break;
    }
    case 'pickle':
    case 'practice': {
      // ready stance, step toward the ball, swing when it arrives
      const practice = name === 'practice';
      const u = practice ? (t * 1.05) % 1 : pickleU(t);
      const hitAt = practice ? 0 : o.side > 0 ? 0 : 0.5;
      const d = Math.min(Math.abs(u - hitAt), 1 - Math.abs(u - hitAt));
      const sw = Math.max(0, 1 - d / (practice ? 0.16 : 0.12));
      P.hips.position.y = 0.37;
      for (const l of P.legs) { l.hip.rotation.x = -0.4; l.knee.rotation.x = 0.65; }
      P.spine.rotation.x = 0.22;
      P.spine.rotation.y = -0.6 * sw;
      if (!practice) P.hips.position.x = Math.sin(t * 0.7) * 0.25 * (o.side > 0 ? -1 : 1);
      P.props.paddle.visible = true;
      arm(P.arms[1], -0.5 - sw * 1.1, 0.3 - sw * 0.45, -0.6 + sw * 0.45);
      arm(P.arms[0], -0.45, 0.4, -0.7);
      P.hips.position.y += Math.abs(Math.sin(t * 5 + ph)) * 0.025;
      P.head.rotation.x = -0.08;
      break;
    }
    case 'present': {
      // talking to the team, pointing at the board now and then
      const k = (t * 0.25 + ph) % 1;
      if (k < 0.45) {
        arm(P.arms[1], -1.6, 0.85, -0.1);
        P.head.rotation.y = 0.5;
      } else {
        for (const a of P.arms) arm(a, -0.7 + Math.sin(t * 3 + a.s) * 0.2, 0.25, -1.1 + Math.sin(t * 2.4 + a.s * 2) * 0.25, -0.3);
        P.head.rotation.y = Math.sin(t * 0.8) * 0.3;
      }
      P.mouth.scale.set(1, 1 + Math.abs(Math.sin(t * 8)) * 1.5, 1);
      break;
    }
    case 'listen': {
      const v = Math.round(ph * 7) % 3;
      if (v === 0) for (const a of P.arms) arm(a, 0.35, -0.12, -0.9, -0.6);
      else if (v === 1) for (const a of P.arms) arm(a, -0.55, -0.15, -1.75, -0.9);
      else { arm(P.arms[1], -1.2, -0.35, -2.2, -0.4); arm(P.arms[0], -0.45, -0.1, -1.3, -0.8); }
      P.head.rotation.x = 0.05 + Math.max(0, Math.sin(t * 1.6 + ph)) * 0.18;
      P.head.rotation.z = Math.sin(t * 0.4 + ph) * 0.06;
      break;
    }
    case 'intrigued': {
      // leaning in over the Coder's shoulder
      P.spine.rotation.x = 0.28;
      P.head.rotation.x = 0.18;
      P.head.rotation.z = Math.sin(t * 0.7 + ph) * 0.15;
      const v = (o.variant || 0) % 4;
      if (v === 0) { arm(P.arms[1], -1.25, -0.35, -2.3, -0.45); arm(P.arms[0], -0.6, -0.2, -1.4, -0.9); }
      else if (v === 1) { for (const a of P.arms) arm(a, -0.55, -0.15, -1.75, -0.9); P.head.rotation.x = 0.12 + Math.max(0, Math.sin(t * 2.2)) * 0.15; }
      else if (v === 2) { arm(P.arms[1], -1.35 + Math.sin(t * 2) * 0.08, -0.1, -0.15); arm(P.arms[0], 0.1, 0.25, -0.9); P.mouth.scale.set(1.3, 2.2, 1); }
      else { for (const a of P.arms) arm(a, 0.1, 0.35, -1.2, 0.6); }
      break;
    }
    case 'phone': {
      sit(P);
      P.props.phone.visible = true;
      arm(P.arms[1], -2.3, -0.42, -2.5, 0.2);
      arm(P.arms[0], -0.6 + Math.sin(t * 2 + ph) * 0.3, 0.1, -0.9 + Math.sin(t * 2.6) * 0.3);
      P.head.rotation.z = -0.15;
      P.head.rotation.y = Math.sin(t * 0.5) * 0.3;
      P.mouth.scale.set(1, 1 + Math.abs(Math.sin(t * 7)) * 1.4, 1);
      break;
    }
    case 'water': {
      const k = (t * 0.25 + ph) % 1;
      P.props.cup.visible = true;
      const sip = k > 0.6 ? Math.sin((k - 0.6) * Math.PI * 2.5) : 0;
      arm(P.arms[1], lerp(-0.55, -1.45, Math.max(0, sip)), -0.1, lerp(-1.0, -2.0, Math.max(0, sip)), -0.1);
      P.head.rotation.x = -0.1 * Math.max(0, sip);
      break;
    }
    case 'board': {
      P.props.marker.visible = true;
      arm(P.arms[1], -2.0 + Math.sin(t * 3) * 0.12, -0.1 + Math.cos(t * 3) * 0.12, -0.3);
      arm(P.arms[0], 0.05, 0.12, -0.3);
      P.head.rotation.x = -0.15;
      break;
    }
    case 'boardWait': {
      for (const a of P.arms) arm(a, -0.55, -0.15, -1.75, -0.9);
      P.head.rotation.y = Math.sin(t * 0.5) * 0.4;
      P.legs[0].knee.rotation.x = Math.max(0, Math.sin(t * 6)) * 0.1;
      break;
    }
    case 'visit': {
      for (const a of P.arms) arm(a, 0.35, -0.12, -0.9, -0.6);
      P.spine.rotation.x = 0.18;
      P.head.rotation.x = 0.25 + Math.max(0, Math.sin(t * 2.2)) * 0.12;
      break;
    }
  }
}
