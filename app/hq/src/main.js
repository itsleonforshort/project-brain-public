// Starts the 3D office: renderer, camera, glow pass and the main loop.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildWorld } from './world.js';
import { createCast, checkSpots } from './actors.js';
import { staticBlocked, tableBlocked } from './nav.js';

const AO = window.AO;
const params = new URLSearchParams(location.search);
const snapshot = params.get('snapshot') === '1';
const forcedHour = params.get('hour');

const stage = document.getElementById('stage');
const canvas = document.getElementById('office');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: snapshot });
renderer.setPixelRatio(Math.min((window.devicePixelRatio || 1) * 1.25, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d0f1a');
const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 120);
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, {
  enableDamping: true, dampingFactor: 0.08, minDistance: 4, maxDistance: 34,
  maxPolarAngle: 1.2, minPolarAngle: 0.35, minAzimuthAngle: -0.9, maxAzimuthAngle: 0.9,
  screenSpacePanning: true, zoomSpeed: 0.9,
});
const HOME = { pos: new THREE.Vector3(0, 19.5, 16.8), target: new THREE.Vector3(0, 0, -1.6) };

const world = buildWorld(scene);
const cast = createCast(scene);
const badSpots = checkSpots();
if (badSpots.length) console.warn('Unreachable spots: ' + badSpots.join(' | '));
AO.Scene = cast;

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 8, type: THREE.HalfFloatType }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.45, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());

let W = 1, H = 1;
function resize() {
  const r = stage.getBoundingClientRect();
  W = Math.max(1, r.width);
  H = Math.max(1, r.height);
  renderer.setSize(W, H, false);
  composer.setSize(W, H);
  camera.aspect = W / H;
  // keep the whole room in view whatever the window shape
  const k = Math.max(1, 1.62 / camera.aspect);
  const cam = params.get('cam');
  if (cam) {
    const [x, y, z, tx, ty, tz] = cam.split(',').map(Number);
    camera.position.set(x, y, z);
    controls.target.set(tx, ty, tz);
  } else if (!resize.done) {
    camera.position.copy(HOME.pos).sub(HOME.target).multiplyScalar(k).add(HOME.target);
    controls.target.copy(HOME.target);
  }
  resize.done = true;
  controls.update();
  camera.updateProjectionMatrix();
}

function skyInfo() {
  const d = new Date();
  const h = forcedHour !== null ? parseFloat(forcedHour) : d.getHours() + d.getMinutes() / 60;
  if (h >= 7 && h < 17) return { sky: 'day', night: 0 };
  if (h >= 17 && h < 19) return { sky: 'dusk', night: 0.55 };
  if (h >= 5 && h < 7) return { sky: 'dawn', night: 0.55 };
  return { sky: 'night', night: 1 };
}

function boardData() {
  const st = AO.Store;
  const rows = st.all('boss').map((j) => {
    const p = st.projects[j.project] || { name: j.project, color: '#9ca3af' };
    const team = AO.ORDER.filter((r) => r !== 'boss' && st.active(r).some((x) => x.project === j.project)).map((r) => AO.TEAM[r].name);
    return { project: p.name, color: p.color, task: j.task, team: team.join(', ') };
  });
  let stats = null, recent = [];
  if (st.mode === 'live') {
    if (st.stats) stats = { ...st.stats, top: st.stats.top ? { name: AO.TEAM[st.stats.top.role].name, runs: st.stats.top.runs } : null };
    recent = (st.recent || []).map((r) => ({ who: AO.TEAM[r.role] ? AO.TEAM[r.role].name : r.role, task: r.task }));
  } else {
    recent = st.events.filter((e) => e.text.startsWith('Finished: ') && e.role !== 'boss').slice(0, 6)
      .map((e) => ({ who: AO.TEAM[e.role].name, task: e.text.slice(10) }));
  }
  return { mode: st.mode, rows, stats, recent };
}

// Switch between the pretend run and Claude Code's real activity.
AO.setMode = async (mode) => {
  const st = AO.Store;
  st.mode = mode;
  st.reset();
  AO.Demo.t = 0;
  AO.Demo.i = 0;
  cast.reset();
  if (window.officeAPI) await window.officeAPI.setMode(mode);
};
if (window.officeAPI) window.officeAPI.onLive((snap) => { if (AO.Store.mode === 'live') AO.Store.applyLive(snap); });
if (params.get('mode') === 'live') AO.setMode('live');

function logic(dt) {
  if (AO.Store.mode === 'live') AO.Store.now = snapshot ? AO.Store.now + dt : Date.now() / 1000;
  else {
    AO.Store.now += dt;
    AO.Demo.update(dt, AO.Store);
  }
  AO.Store.tick();
  cast.update(dt);
}

function draw(force) {
  const t = AO.Store.now;
  const sky = skyInfo();
  cast.animate(t);
  const screens = {};
  for (const r of AO.ORDER) screens[r] = cast.screenMode(r);
  world.update(t, { ...sky, ...cast.roomInfo(), board: boardData(), screens, busy: AO.ORDER.some((r) => AO.Store.active(r).length) });
  bloom.strength = 0.45;
  controls.update();
  composer.render();
  AO.UI.update({ camera, w: W, h: H }, force);
}

// Fast-forward and count collisions (used by the automatic check).
window.__debugCollide = (secs) => {
  let table = 0, people = 0, furniture = 0, frames = 0, crowd = 0, meet = 0, pickle = 0, practice = 0, leo = 0, multi = 0, maxWork = 0, maxListen = 0, seatedWork = 0;
  const worst = [];
  for (let i = 0; i < secs / 0.05; i++) {
    logic(0.05);
    frames++;
    const A = cast.actors;
    for (let a = 0; a < A.length; a++) {
      const p = A[a];
      if (tableBlocked(p.pos.x, p.pos.z) || (p.pos.x * p.pos.x < 0.95 * 0.95 && Math.abs(p.pos.z) < 4.05)) { table++; if (worst.length < 8) worst.push(['TABLE', p.role, p.state, p.pos.x.toFixed(2), p.pos.z.toFixed(2)]); }
      if (p.walking && !p.path[0].free && staticBlocked(p.pos.x, p.pos.z, 0.12)) { furniture++; if (worst.length < 8) worst.push(['furn', p.role, p.pos.x.toFixed(2), p.pos.z.toFixed(2)]); }
      for (let b = a + 1; b < A.length; b++) {
        const q = A[b];
        if (!p.walking && !q.walking) continue;
        if ((p.walking && p.path[0].free) || (q.walking && q.path[0].free)) continue;
        if (Math.hypot(p.pos.x - q.pos.x, p.pos.z - q.pos.z) < 0.34) { people++; if (worst.length < 8) worst.push(['ppl', p.role, q.role, p.pos.x.toFixed(2), p.pos.z.toFixed(2)]); }
      }
    }
    if (A.some((p) => p.state === 'crowd')) crowd++;
    if (A.some((p) => p.state === 'listen')) meet++;
    if (cast.roomInfo().pickle === 'match') pickle++;
    if (cast.roomInfo().pickle === 'practice') practice++;
    const st = AO.Store;
    if (AO.ORDER.some((r) => st.active(r).some((j) => j.waitingFor === 'Leon'))) leo++;
    if (AO.ORDER.some((r) => r !== 'boss' && st.active(r).length > 1)) multi++;
    const w = A.filter((p) => p.state === 'seated' && st.active(p.role).some((j) => j.status === 'working')).length;
    maxWork = Math.max(maxWork, w);
    if (w >= 4) seatedWork++;
    maxListen = Math.max(maxListen, A.filter((p) => p.state === 'listen').length);
  }
  console.log(JSON.stringify({ frames, table, people, furniture, crowdFrames: crowd, meetingFrames: meet, pickleMatchFrames: pickle, practiceFrames: practice, waitingForLeoFrames: leo, twoProjectFrames: multi, maxWorkingAtDesks: maxWork, framesWith4PlusWorking: seatedWork, biggestBriefing: maxListen, worst }));
  draw(true);
};

window.__debugSeek = (t) => {
  for (let i = 0; i < t / 0.05; i++) logic(0.05);
  draw(true);
};

window.addEventListener('resize', resize);
// double-click: back to the full view
canvas.addEventListener('dblclick', () => {
  const k = Math.max(1, 1.62 / camera.aspect);
  camera.position.copy(HOME.pos).sub(HOME.target).multiplyScalar(k).add(HOME.target);
  controls.target.copy(HOME.target);
});
resize();
AO.UI.init({ camera: () => camera, size: () => ({ w: W, h: H }) });

if (!snapshot) {
  let last = performance.now();
  const frame = (now) => {
    logic(Math.min(0.1, (now - last) / 1000));
    last = now;
    draw(false);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
