// Who goes where: desks when there is work, briefings at the whiteboard, crowding round the
// Coder, pickleball, and other breaks. Walking avoids furniture and other people.
import * as THREE from 'three';
import { makePerson, pose } from './cast.js';
import { SEATS, COURT } from './layout.js';
import { rng } from './util.js';
import { zzz } from './textures.js';
import { findPath, blockersFrom, isFree, tableBlocked } from './nav.js';

const AO = window.AO;
const S = () => AO.Store;
const TEAM = Object.keys(SEATS);
const rand = rng(1234);
const faceTo = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);

// ---- Spots -------------------------------------------------------------------
const seatSpot = {};
for (const role in SEATS) {
  const s = SEATS[role];
  const enter = s.side === 'L' ? [[-2.0, s.z]] : s.side === 'R' ? [[2.0, s.z]] : s.side === 'top' ? [[-0.9, -5.7], [-0.9, -4.9]] : [[0.85, 4.9]];
  seatSpot[role] = { id: 'seat-' + role, pos: [s.x, s.z], enter, face: s.face };
}
const visitSpot = {};
for (const role in SEATS) {
  const s = SEATS[role];
  if (s.side === 'L') visitSpot[role] = { pos: [-2.05, s.z + 0.6], enter: [], face: faceTo(-2.05, s.z + 0.6, -0.4, s.z) };
  else if (s.side === 'R') visitSpot[role] = { pos: [2.05, s.z + 0.6], enter: [], face: faceTo(2.05, s.z + 0.6, 0.4, s.z) };
  else if (s.side === 'top') visitSpot[role] = { pos: [1.05, -5.65], enter: [], face: faceTo(1.05, -5.65, 0, -4.05) };
  else visitSpot[role] = { pos: [1.1, 5.65], enter: [], face: faceTo(1.1, 5.65, 0, 3.75) };
}
const BOARD = { id: 'board', pos: [2.75, -7.4], enter: [], face: Math.PI };
const PRESENT = { boss: { pos: [2.7, -7.3], enter: [], face: faceTo(2.7, -7.3, 4.6, -5.8) }, orchestrator: { pos: [6.55, -7.3], enter: [], face: faceTo(6.55, -7.3, 4.4, -5.8) } };
const AUDIENCE = [[3.9, -6.45], [4.75, -6.55], [5.6, -6.5], [3.5, -5.7], [4.35, -5.75], [6.4, -6.2], [3.2, -6.4]]
  .map(([x, z]) => ({ pos: [x, z], enter: [], face: faceTo(x, z, 4.4, -8.4) }));
// standing spots behind the Coder's chair (Right 1, z = -2.85)
const SPECTATE = [[1.95, -3.6], [2.4, -2.85], [1.95, -2.1], [2.9, -3.5]].map(([x, z]) => ({ pos: [x, z], enter: [], face: faceTo(x, z, 0.45, -2.85) }));

const PICK_L = { id: 'pickL', label: 'Playing pickleball', pos: [COURT.x0 + 0.5, COURT.z], enter: [], face: Math.PI / 2, act: 'pickle', pick: true };
const PICK_R = { id: 'pickR', label: 'Playing pickleball', pos: [COURT.x1 - 0.5, COURT.z], enter: [], face: -Math.PI / 2, act: 'pickle', pick: true };
const FUN = [
  PICK_L, PICK_R,
  { id: 'bench', label: 'Tinkering with the 3D printer', pos: [-8.4, -5.6], enter: [], face: Math.PI, act: 'tinker' },
  { id: 'fish', label: 'Watching the fish', pos: [-9.7, -0.95], enter: [], face: Math.PI, act: 'watch' },
  { id: 'arcade', label: 'Playing arcade', pos: [-7.2, -1.45], enter: [], face: Math.PI, act: 'arcade' },
  { id: 'sofa1', label: 'Napping on the sofa', pos: [-9.15, 1.65], enter: [[-9.15, 2.62]], face: 0, act: 'sleep' },
  { id: 'sofa2', label: 'Gaming on the sofa', pos: [-7.65, 1.65], enter: [[-7.65, 2.62]], face: 0, act: 'game' },
  { id: 'bean', label: 'Reading on the bean bag', pos: [-4.7, 4.4], enter: [[-4.7, 5.4]], face: 0.4, act: 'read' },
  { id: 'eat1', label: 'Eating lunch', pos: [7.2, -5.6], enter: [[7.2, -6.35]], face: 0, act: 'eat', plate: 0 },
  { id: 'eat2', label: 'Having a snack', pos: [8.4, -5.6], enter: [[8.4, -6.35]], face: 0, act: 'eat', plate: 1 },
  { id: 'coffee', label: 'Making coffee', pos: [5.0, -5.45], enter: [], face: 0, act: 'coffee' },
  { id: 'booth', label: 'On a call in the booth', pos: [10.75, -0.6], enter: [[9.55, -0.6]], face: -Math.PI / 2, act: 'phone' },
  { id: 'water', label: 'Getting water', pos: [10.6, -3.3], enter: [], face: Math.PI / 2, act: 'water' },
  { id: 'window', label: 'Looking out the window', pos: [-5.0, -7.7], enter: [], face: Math.PI, act: 'watch' },
  { id: 'tv', label: 'Watching the dashboard', pos: [7.8, -7.2], enter: [], face: Math.PI, act: 'watch' },
];

// ---- Actors -------------------------------------------------------------------
class Actor {
  constructor(role, scene, i) {
    this.role = role;
    this.P = makePerson(role);
    scene.add(this.P.root);
    Object.assign(this, { phase: i * 1.37, state: 'fun', spot: null, at: null, path: [], walk: 0, doneT: 0, dwell: 0, idleT: 0,
      visit: 0, until: 0, face: 0, then: null, stuck: 0, vx: 0, vz: 0, mode: null, slot: 0 });
  }
  get pos() { return this.P.root.position; }
  get walking() { return this.path.length > 0; }
  place(spot) {
    this.pos.set(spot.pos[0], 0, spot.pos[1]);
    this.face = spot.face;
    this.P.root.rotation.y = spot.face;
    this.at = spot;
  }
}

// Every place someone stands must be reachable on the walking map.
export function checkSpots() {
  const bad = [];
  const all = [BOARD, ...Object.values(PRESENT), ...AUDIENCE, ...SPECTATE, ...FUN, ...Object.values(visitSpot), ...Object.values(seatSpot)];
  for (const s of all) {
    const p = s.enter.length ? s.enter[0] : s.pos;
    if (!isFree(p[0], p[1])) bad.push((s.id || 'spot') + ' ' + p.join(','));
  }
  return bad;
}

export function createCast(scene) {
  const actors = AO.ORDER.map((r, i) => new Actor(r, scene, i));
  const byRole = Object.fromEntries(actors.map((a) => [a.role, a]));
  const now = () => S().now;
  const working = (r) => S().active(r).some((j) => j.status === 'working');
  const hasWork = (r) => S().active(r).length > 0;

  // ---- walking ----
  function go(a, spot, then, state = 'walk') {
    // only step back out through a spot's entrance if we are really standing in that spot
    const atSpot = a.at && !a.walking && Math.hypot(a.pos.x - a.at.pos[0], a.pos.z - a.at.pos[1]) < 0.15;
    const leave = atSpot && a.at.enter ? a.at.enter.slice().reverse() : [];
    const from = leave.length ? leave[leave.length - 1] : [a.pos.x, a.pos.z];
    const to = spot.enter.length ? spot.enter[0] : spot.pos;
    const still = actors.filter((o) => o !== a && !o.walking).map((o) => [o.pos.x, o.pos.z]);
    const mid = findPath(from[0], from[1], to[0], to[1], blockersFrom(still, [from, to]));
    a.path = [
      ...leave.map((p) => ({ x: p[0], z: p[1], free: true })),
      ...mid.map((p) => ({ x: p[0], z: p[1], free: false })),
      ...spot.enter.slice(1).map((p) => ({ x: p[0], z: p[1], free: true })),
      { x: spot.pos[0], z: spot.pos[1], free: spot.enter.length > 0 },
    ];
    a.target = spot;
    a.at = spot;
    a.then = then;
    a.state = state;
    a.stuck = 0;
  }

  function step(a, dt) {
    if (!a.path.length) return;
    const speed = 1.7;
    let p = a.path[0];
    let dx = p.x - a.pos.x, dz = p.z - a.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.08) {
      a.path.shift();
      if (!a.path.length) { a.face = a.at.face; const f = a.then; a.then = null; a.vx = a.vz = 0; if (f) f(); return; }
      p = a.path[0];
      dx = p.x - a.pos.x; dz = p.z - a.pos.z; d = Math.hypot(dx, dz);
    }
    // look ahead: if someone standing still is on the next stretch, plan around them now
    if (!p.free && (a.lookT = (a.lookT || 0) - dt) <= 0) {
      a.lookT = 0.4;
      const end = a.path[a.path.length - 1];
      const inWay = actors.some((o) => {
        if (o === a || o.walking || Math.hypot(o.pos.x - end.x, o.pos.z - end.z) < 0.5) return false;
        const t = Math.max(0, Math.min(1, ((o.pos.x - a.pos.x) * dx + (o.pos.z - a.pos.z) * dz) / (d * d)));
        return Math.hypot(a.pos.x + dx * t - o.pos.x, a.pos.z + dz * t - o.pos.z) < 0.5;
      });
      if (inWay) a.stuck = 99;
    }
    const ux = dx / d, uz = dz / d;
    let vx = ux * speed, vz = uz * speed;
    if (!p.free) {
      // keep a polite distance from other people, pass on the right
      let px = 0, pz = 0, slow = 1;
      for (const o of actors) {
        if (o === a) continue;
        const ox = a.pos.x - o.pos.x, oz = a.pos.z - o.pos.z, od = Math.hypot(ox, oz);
        if (od > 0.95 || od < 1e-4) continue;
        const w = (0.95 - od) / 0.95;
        px += (ox / od) * w * (o.walking ? 1.1 : 1.8);
        pz += (oz / od) * w * (o.walking ? 1.1 : 1.8);
        const ahead = -(ox * ux + oz * uz);
        if (ahead > 0 && ahead < 0.7 && Math.abs(-ox * uz + oz * ux) < 0.42) {
          px += uz * 0.9 * w;
          pz += -ux * 0.9 * w;
          if (!o.walking || o.vx * ux + o.vz * uz < 0.2) slow = Math.min(slow, 0.45);
        }
      }
      vx = (ux + px) * speed * slow;
      vz = (uz + pz) * speed * slow;
      const m = Math.hypot(vx, vz);
      if (m > speed) { vx *= speed / m; vz *= speed / m; }
    }
    let nx = a.pos.x + vx * dt, nz = a.pos.z + vz * dt;
    // free = stepping into a chair or sofa; still never through the table.
    // If we are already inside a padded zone (just left a chair), let us walk out.
    const escaping = !isFree(a.pos.x, a.pos.z);
    const okAt = (x, z) => !tableBlocked(x, z) && (p.free || escaping || isFree(x, z));
    if (!okAt(nx, nz)) {
      if (okAt(nx, a.pos.z)) nz = a.pos.z;
      else if (okAt(a.pos.x, nz)) nx = a.pos.x;
      else { nx = a.pos.x; nz = a.pos.z; }
    }
    const moved = Math.hypot(nx - a.pos.x, nz - a.pos.z);
    a.pos.x = nx;
    a.pos.z = nz;
    a.vx = vx;
    a.vz = vz;
    if (moved > 0.002) a.face = Math.atan2(vx, vz);
    a.walk += moved * 4.2;
    // stuck? find a new way around whoever is in the way
    if (moved < speed * dt * 0.25) a.stuck += dt; else a.stuck = Math.max(0, a.stuck - dt);
    const goal = a.path[a.path.length - 1];
    if (a.stuck > 2.5 && a.stuck < 50 && Math.hypot(goal.x - a.pos.x, goal.z - a.pos.z) < 0.6) {
      // blocked right next to the spot: just settle into it
      a.pos.x = goal.x;
      a.pos.z = goal.z;
      a.path = [];
      a.stuck = 0;
      a.face = a.at.face;
      const f = a.then;
      a.then = null;
      if (f) f();
      return;
    }
    if (a.stuck > 1.2 && !p.free && a.target) {
      a.stuck = 0;
      const target = a.target, then = a.then, state = a.state;
      const rest = a.path.filter((q) => q.free);
      const firstFree = rest.length ? rest[0] : goal;
      const others = actors.filter((o) => o !== a).map((o) => [o.pos.x, o.pos.z]);
      const mid = findPath(a.pos.x, a.pos.z, firstFree.x, firstFree.z, blockersFrom(others, [[a.pos.x, a.pos.z], [firstFree.x, firstFree.z]]));
      a.path = [...mid.map((q) => ({ x: q[0], z: q[1], free: false })), ...rest];
      if (!a.path.length || a.path[a.path.length - 1] !== goal) a.path.push(goal);
      a.target = target; a.then = then; a.state = state;
    }
  }

  // ---- breaks ----
  function release(a) { if (a.spot) { a.spot.who = null; a.spot = null; } }
  const idle = (a) => a.state === 'fun' && !a.walking && !a.mode;
  function chooseFun(a, avoidPick) {
    const free = FUN.filter((f) => !f.who && f !== a.spot);
    const pickFree = free.filter((f) => f.pick);
    if (!avoidPick && pickFree.length) {
      const other = pickFree.length === 1 ? null : pickFree.sort((p, q) => Math.hypot(p.pos[0] - a.pos.x, p.pos[1] - a.pos.z) - Math.hypot(q.pos[0] - a.pos.x, q.pos[1] - a.pos.z))[0];
      return other || pickFree[0];
    }
    const rest = free.filter((f) => !f.pick);
    return rest.length ? rest[Math.floor(rand() * rest.length)] : null;
  }
  function toFun(a, avoidPick = false) {
    const f = chooseFun(a, avoidPick);
    release(a);
    a.mode = null;
    if (!f) { a.state = 'fun'; a.until = now() + 5; return; }
    f.who = a.role;
    a.spot = f;
    const demo = S().mode === 'demo';
    go(a, f, () => { a.state = 'fun'; a.until = now() + (f.pick ? (demo ? 30 : 45) + rand() * 25 : (demo ? 12 : 20) + rand() * (demo ? 10 : 20)); });
  }

  // everyone starts somewhere fun; pickleball first
  for (const a of actors) {
    const f = chooseFun(a, false);
    f.who = a.role;
    a.spot = f;
    a.place(f);
    a.until = now() + 8 + rand() * 25;
  }

  // keep two people on the pickleball court whenever possible
  let pickCheck = 0;
  function pickleball() {
    if (now() < pickCheck) return;
    pickCheck = now() + 1.5;
    const players = [PICK_L, PICK_R].filter((s) => s.who);
    if (players.length === 2) return;
    // a lone player practises against the wall, so use the court end next to it
    if (players.length === 1 && PICK_L.who && !PICK_R.who) {
      const a = byRole[PICK_L.who];
      if (idle(a) && !actors.some((o) => o !== a && idle(o) && o.spot && !o.spot.pick && !hasWork(o.role))) {
        release(a);
        PICK_R.who = a.role;
        a.spot = PICK_R;
        go(a, PICK_R, () => { a.state = 'fun'; a.until = now() + 45; });
        return;
      }
    }
    const empty = [PICK_L, PICK_R].filter((s) => !s.who);
    const candidates = actors.filter((a) => idle(a) && a.spot && !a.spot.pick && !hasWork(a.role));
    for (const s of empty) {
      if (!candidates.length) break;
      candidates.sort((p, q) => Math.hypot(p.pos.x - s.pos[0], p.pos.z - s.pos[1]) - Math.hypot(q.pos.x - s.pos[0], q.pos.z - s.pos[1]));
      const a = candidates.shift();
      release(a);
      s.who = a.role;
      a.spot = s;
      go(a, s, () => { a.state = 'fun'; a.until = now() + 45 + rand() * 30; });
    }
  }

  // ---- crowding round the Coder ----
  const crowd = { on: false, members: [], until: 0, next: 0 };
  function coderCrowd() {
    const coder = byRole.coder;
    const coding = coder.state === 'seated' && working('coder');
    if (crowd.on) {
      if (!coding || now() > crowd.until) {
        for (const a of crowd.members) if (a.mode === 'crowd') { a.mode = null; toFun(a, false); }
        crowd.on = false;
        crowd.members = [];
        crowd.next = now() + 18 + rand() * 12;
      }
      return;
    }
    if (!coding || now() < crowd.next) return;
    crowd.next = now() + 5;
    if (rand() > (S().mode === 'demo' ? 0.85 : 0.6)) return;
    const ok = (a) => a.role !== 'coder' && a.state === 'fun' && !a.mode && !hasWork(a.role);
    let free = actors.filter((a) => ok(a) && !(a.spot && a.spot.pick));
    // not enough people on a break? pull the pickleball players over too
    if (free.length < 3) free = free.concat(actors.filter((a) => ok(a) && a.spot && a.spot.pick));
    if (free.length < 3) return;
    free.sort((p, q) => Math.hypot(p.pos.x - 2, p.pos.z + 2.85) - Math.hypot(q.pos.x - 2, q.pos.z + 2.85));
    const n = Math.min(free.length, 3 + (free.length > 4 && rand() < 0.4 ? 1 : 0));
    crowd.members = free.slice(0, n);
    crowd.members.forEach((a, i) => {
      release(a);
      a.mode = 'crowd';
      a.slot = i;
      go(a, SPECTATE[i], () => { a.state = 'crowd'; });
    });
    crowd.on = true;
    crowd.until = now() + 15 + rand() * 10;
  }

  // ---- briefings at the whiteboard ----
  const seen = new Set();
  let pending = [];
  let meeting = null;
  function briefings() {
    for (const r of TEAM) {
      for (const j of S().all(r)) {
        const key = r + '|' + j.project + '|' + Math.round(j.startedAt);
        if (seen.has(key)) continue;
        seen.add(key);
        if (j.by && j.status !== 'done' && now() - j.startedAt < 20) pending.push({ role: r, by: j.by, at: now() });
      }
    }
    pending = pending.filter((p) => now() - p.at < 20 && hasWork(p.role));
    if (!meeting && pending.length) {
      const by = pending[0].by;
      const group = pending.filter((p) => p.by === by && !(meeting && meeting.who.includes(p.role)));
      pending = pending.filter((p) => !group.includes(p));
      const briefer = byRole[by] || byRole.boss;
      meeting = { briefer, who: [...new Set(group.map((p) => p.role))].filter((r) => r !== briefer.role), phase: 'gather', t0: now(), t1: 0 };
      if (!meeting.who.length) { meeting = null; return; }
      const pres = PRESENT[briefer.role] || PRESENT.boss;
      // A late arrival after the briefing ended, or after a reset, changes nothing (DD93).
      release(briefer);
      briefer.mode = 'brief';
      go(briefer, pres, () => { if (briefer.mode === 'brief') briefer.state = 'present'; });
      meeting.who.forEach((r, i) => {
        const a = byRole[r];
        if (a.mode === 'crowd') crowd.members = crowd.members.filter((m) => m !== a);
        release(a);
        a.mode = 'brief';
        go(a, AUDIENCE[i % AUDIENCE.length], () => { if (a.mode === 'brief') a.state = 'listen'; });
      });
    }
    if (!meeting) return;
    const people = [meeting.briefer, ...meeting.who.map((r) => byRole[r])];
    if (meeting.phase === 'gather') {
      const ready = people.every((a) => !a.walking);
      if (ready || now() - meeting.t0 > 14) { meeting.phase = 'talk'; meeting.t1 = now(); }
    } else if (now() - meeting.t1 > (S().mode === 'demo' ? 4.5 : 6)) {
      // The briefing is over: anyone still walking to it stops here (DD93).
      for (const a of people) { a.mode = null; a.state = 'fun'; a.until = 0; a.spot = null; a.path = []; a.then = null; }
      meeting.briefer.state = meeting.briefer.role === 'boss' ? 'afterBrief' : 'fun';
      meeting = null;
    }
  }

  // ---- per-role behaviour ----
  function updateAgent(a, dt) {
    if (a.mode === 'brief') return;
    if (a.walking) return;
    const want = hasWork(a.role);
    if (a.mode === 'crowd' && want) { a.mode = null; crowd.members = crowd.members.filter((m) => m !== a); }
    if (a.mode === 'crowd') return;
    if (a.state === 'fun' || a.state === 'crowd') {
      if (want) { release(a); go(a, seatSpot[a.role], () => { a.state = 'seated'; a.doneT = 0; }); }
      else if (!a.spot || now() > a.until) {
        if (a.spot && a.spot.pick) {
          // only leave the court if someone else can take over
          const sub = actors.some((o) => o !== a && idle(o) && o.spot && !o.spot.pick && !hasWork(o.role));
          if (sub) toFun(a, true); else a.until = now() + 20;
        } else toFun(a, false);
      }
    } else if (a.state === 'seated') {
      if (want) a.doneT = 0;
      else if ((a.doneT += dt) > 2.2) toFun(a);
    }
  }

  function updateBoss(b, dt) {
    if (b.mode === 'brief') return;
    if (b.walking) return;
    const jobs = S().active('boss');
    const want = jobs.length > 0;
    if (b.state === 'fun' || b.state === 'afterBrief') {
      if (want) { release(b); go(b, BOARD, () => { b.state = 'board'; b.dwell = 0; }); }
      else if (b.state === 'afterBrief' || !b.spot || now() > b.until) toFun(b, false);
      return;
    }
    b.dwell += dt;
    if (!want) {
      if ((b.idleT += dt) > 1.5) { b.idleT = 0; toFun(b); }
      return;
    }
    b.idleT = 0;
    if (b.state === 'board') {
      const projects = new Set(jobs.map((j) => j.project));
      const targets = TEAM.filter((r) => byRole[r].state === 'seated' && !(r === 'coder' && crowd.on) && S().active(r).some((j) => projects.has(j.project) && j.status === 'working'));
      if (jobs.every((j) => j.status === 'waiting') && b.dwell > 5 && targets.length) {
        go(b, visitSpot[targets[b.visit++ % targets.length]], () => { b.state = 'visit'; b.dwell = 0; });
      }
    } else if (b.state === 'visit' && b.dwell > 4) {
      go(b, BOARD, () => { b.state = 'board'; b.dwell = 0; });
    }
  }

  // ---- pose choice ----
  function pickleState() {
    const on = (s) => s.who && byRole[s.who].state === 'fun' && !byRole[s.who].walking && byRole[s.who].spot === s;
    const l = on(PICK_L), r = on(PICK_R);
    return l && r ? 'match' : l || r ? 'practice' : null;
  }
  function poseFor(a, ps) {
    if (a.walking) return ['walk', { walk: a.walk }];
    if (a.state === 'present') return ['present', {}];
    if (a.state === 'listen') return ['listen', {}];
    if (a.state === 'crowd') return ['intrigued', { variant: a.slot }];
    if (a.role === 'boss' && (a.state === 'board' || a.state === 'visit')) {
      if (a.state === 'visit') return ['visit', {}];
      return [S().active('boss').some((j) => j.status === 'working') ? 'board' : 'boardWait', {}];
    }
    if (a.state === 'seated') {
      if (working(a.role)) return ['type', {}];
      if (hasWork(a.role)) return ['wait', {}];
      return [S().all(a.role).length ? 'cheer' : 'sitIdle', {}];
    }
    if (a.state === 'fun' && a.spot) {
      if (a.spot.pick) return [ps === 'match' ? 'pickle' : 'practice', { side: a.spot === PICK_L ? 1 : -1 }];
      return [a.spot.act, {}];
    }
    return ['stand', {}];
  }

  // floating Z's for nappers
  const zTex = zzz();
  const zs = Array.from({ length: 3 }, () => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, depthWrite: false }));
    sp.scale.setScalar(0.25);
    sp.visible = false;
    scene.add(sp);
    return sp;
  });

  const Scene = {
    actors,
    byRole,
    debug() {
      const c = byRole.coder;
      const free = actors.filter((a) => a.role !== 'coder' && a.state === 'fun' && !a.mode && !hasWork(a.role) && !(a.spot && a.spot.pick));
      return { coder: c.state, walking: c.walking, working: working('coder'), free: free.length, next: Math.round(crowd.next - now()), on: crowd.on, states: actors.map((a) => a.role.slice(0, 3) + ':' + a.state + (a.mode ? '/' + a.mode : '')).join(' ') };
    },
    reset() {
      meeting = null;
      pending = [];
      seen.clear();
      crowd.on = false;
      crowd.members = [];
      for (const a of actors) {
        a.mode = null;
        if (a.state !== 'fun') { a.state = 'fun'; a.until = 0; }
      }
    },
    update(dt) {
      briefings();
      coderCrowd();
      pickleball();
      for (const a of actors) {
        if (a.walking) step(a, dt);
        (a.role === 'boss' ? updateBoss : updateAgent)(a, dt);
        if (a.role === 'boss' && a.state === 'board' && !a.walking) a.face = S().active('boss').some((j) => j.status === 'working') ? Math.PI : 0;
        if (!a.walking && a.spot && a.spot.pick && a.state === 'fun') a.face = pickleState() === 'practice' ? Math.PI / 2 : a.spot.face;
        let d = a.face - a.P.root.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        a.P.root.rotation.y += d * Math.min(1, dt * 10);
      }
    },
    animate(t) {
      const ps = pickleState();
      let z = 0;
      for (const a of actors) {
        const [name, o] = poseFor(a, ps);
        pose(a.P, name, t, { ...o, phase: a.phase });
        if (name === 'sleep' && z < 3) {
          for (let i = 0; i < 3 && z < 3; i++, z++) {
            const sp = zs[z], k = (t * 0.4 + i / 3) % 1;
            sp.visible = true;
            sp.position.set(a.pos.x + 0.25 + k * 0.3, 1.45 + k * 0.7, a.pos.z + 0.1);
            sp.material.opacity = 1 - k;
            sp.scale.setScalar(0.15 + k * 0.2);
          }
        }
      }
      for (; z < 3; z++) zs[z].visible = false;
    },
    roomInfo() {
      const at = (id) => { const f = FUN.find((x) => x.id === id); return f.who && byRole[f.who].state === 'fun' && !byRole[f.who].walking; };
      const ps = pickleState();
      return { pickle: ps, eat: [at('eat1'), at('eat2')] };
    },
    activity(role) {
      const a = byRole[role];
      if (a.mode === 'brief' || a.state === 'listen') return 'In a briefing at the whiteboard';
      if (a.state === 'present') return 'Briefing the team';
      if (a.mode === 'crowd' || a.state === 'crowd') return 'Watching the Coder work';
      if (a.walking) return a.spot ? 'Walking to: ' + a.spot.label.toLowerCase() : 'Walking';
      if (a.state === 'fun' && a.spot) return a.spot.pick && pickleState() === 'practice' ? 'Pickleball wall practice' : a.spot.label;
      if (a.role === 'boss' && a.state === 'visit') return 'Checking on the team';
      return '';
    },
    screenMode(role) {
      const a = byRole[role];
      if (!a || a.state !== 'seated') return 'off';
      return working(role) ? 'work' : hasWork(role) ? 'wait' : 'off';
    },
    anchor(role, camera, w, h) {
      const a = byRole[role];
      const v = new THREE.Vector3();
      a.P.head.getWorldPosition(v);
      v.y += 0.72;
      v.project(camera);
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h;
      let place = 'above', tag = true;
      if (a.state === 'seated' && !a.walking) {
        tag = false;
        const side = SEATS[role].side;
        place = side === 'L' ? 'aboveL' : side === 'R' ? 'aboveR' : side === 'bot' ? 'right' : 'above';
      } else if (role === 'boss' && (a.state === 'board' || a.state === 'present') && !a.walking) { tag = false; place = 'below'; }
      else if (role === 'boss' && a.state === 'visit') return null;
      if (place === 'below') {
        const f = a.pos.clone();
        f.project(camera);
        return { x: ((f.x + 1) / 2) * w, y: ((1 - f.y) / 2) * h + 6, place, tag, idle: false };
      }
      return { x, y, place, tag, idle: a.state === 'fun' || a.state === 'crowd' };
    },
    hit(px, py, camera, w, h) {
      let best = null, bestD = 40;
      const v = new THREE.Vector3();
      for (const a of actors) {
        a.P.spine.getWorldPosition(v);
        v.y += 0.3;
        v.project(camera);
        const d = Math.hypot(((v.x + 1) / 2) * w - px, ((1 - v.y) / 2) * h - py);
        if (d < bestD) { bestD = d; best = a.role; }
      }
      return best;
    },
  };
  return Scene;
}
