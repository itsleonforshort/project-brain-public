// Small helpers for building the scene out of simple shapes.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export function mat(color, o = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: o.r ?? 0.72,
    metalness: o.m ?? 0,
    emissive: o.e ?? 0x000000,
    emissiveIntensity: o.ei ?? 1,
    transparent: o.op !== undefined,
    opacity: o.op ?? 1,
    map: o.map ?? null,
    side: o.side ?? THREE.FrontSide,
    depthWrite: o.op === undefined || o.op > 0.6,
  });
}

// Bright, unlit color that feeds the glow (bloom) pass.
export function glow(color, power = 1.6) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), toneMapped: false });
}

function add(parent, geo, material, x, y, z, o = {}) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  if (o.rx) m.rotation.x = o.rx;
  if (o.ry) m.rotation.y = o.ry;
  if (o.rz) m.rotation.z = o.rz;
  if (o.sx || o.sy || o.sz) m.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
  m.castShadow = o.cast !== false;
  m.receiveShadow = o.recv !== false;
  parent.add(m);
  return m;
}

export const box = (p, w, h, d, m, x, y, z, o) => add(p, new THREE.BoxGeometry(w, h, d), m, x, y, z, o);
export const rbox = (p, w, h, d, r, m, x, y, z, o) =>
  add(p, new RoundedBoxGeometry(w, h, d, 3, Math.max(0.001, Math.min(r, Math.min(w, h, d) / 2 - 0.001))), m, x, y, z, o);
export const cyl = (p, rt, rb, h, m, x, y, z, o, seg = 24) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y, z, o);
export const sph = (p, r, m, x, y, z, o, ws = 20, hs = 14) => add(p, new THREE.SphereGeometry(r, ws, hs), m, x, y, z, o);
export const cap = (p, r, len, m, x, y, z, o) => add(p, new THREE.CapsuleGeometry(r, len, 6, 12), m, x, y, z, o);
export const tor = (p, R, r, m, x, y, z, o, arc = Math.PI * 2) => add(p, new THREE.TorusGeometry(R, r, 10, 32, arc), m, x, y, z, o);
export const cone = (p, r, h, m, x, y, z, o) => add(p, new THREE.ConeGeometry(r, h, 16), m, x, y, z, o);
export const plane = (p, w, h, m, x, y, z, o = {}) => add(p, new THREE.PlaneGeometry(w, h), m, x, y, z, { cast: false, ...o });
export const mesh = (p, geo, m, x, y, z, o) => add(p, geo, m, x, y, z, o);

export function group(parent, x = 0, y = 0, z = 0, ry = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = ry;
  parent.add(g);
  return g;
}

export function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Pickleball rally timing shared by the ball and the players' swings.
export const pickleU = (t) => (t * 0.45) % 1;
