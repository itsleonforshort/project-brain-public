// Textures painted in code (no image files needed).
import * as THREE from 'three';
import { rng } from './util.js';

export function canvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}
export function tex(cv, o = {}) {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (o.repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(o.repeat[0], o.repeat[1]);
  }
  return t;
}

export function woodFloor() {
  const cv = canvas(1024, 1024), c = cv.getContext('2d'), r = rng(3);
  const tones = ['#a77a52', '#b08159', '#9c7049', '#b68a60', '#a3764e', '#ab7d55'];
  const ph = 64;
  for (let y = 0; y < 1024; y += ph) {
    let x = -Math.floor(r() * 300);
    while (x < 1024) {
      const len = 260 + Math.floor(r() * 320);
      c.fillStyle = tones[Math.floor(r() * tones.length)];
      c.fillRect(x, y, len, ph);
      for (let i = 0; i < 9; i++) {
        c.strokeStyle = `rgba(60,35,15,${0.05 + r() * 0.08})`;
        c.lineWidth = 1 + r() * 2;
        c.beginPath();
        const gy = y + 4 + r() * (ph - 8);
        c.moveTo(x, gy);
        c.bezierCurveTo(x + len * 0.3, gy + (r() - 0.5) * 8, x + len * 0.6, gy + (r() - 0.5) * 8, x + len, gy + (r() - 0.5) * 6);
        c.stroke();
      }
      if (r() < 0.25) {
        c.fillStyle = 'rgba(70,40,20,0.25)';
        c.beginPath();
        c.ellipse(x + r() * len, y + ph / 2, 10, 5, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = 'rgba(40,22,10,0.55)';
      c.fillRect(x + len - 2, y, 2, ph);
      x += len;
    }
    c.fillStyle = 'rgba(40,22,10,0.6)';
    c.fillRect(0, y + ph - 2, 1024, 2);
    c.fillStyle = 'rgba(255,240,220,0.08)';
    c.fillRect(0, y, 1024, 2);
  }
  return tex(cv, { repeat: [3, 2] });
}

export function bricks() {
  const cv = canvas(1024, 512), c = cv.getContext('2d'), r = rng(11);
  c.fillStyle = '#5a463d';
  c.fillRect(0, 0, 1024, 512);
  const cols = ['#8a4a36', '#7a3f2f', '#94533c', '#6e3829', '#8f5240', '#80452f'];
  const bh = 42, bw = 120;
  for (let row = 0, y = 0; y < 512; y += bh + 6, row++)
    for (let x = row % 2 ? -bw / 2 : 0; x < 1024; x += bw + 6) {
      const col = cols[Math.floor(r() * cols.length)];
      c.fillStyle = col;
      c.fillRect(x, y, bw, bh);
      c.fillStyle = 'rgba(255,255,255,0.07)';
      c.fillRect(x, y, bw, 4);
      c.fillStyle = 'rgba(0,0,0,0.12)';
      c.fillRect(x, y + bh - 5, bw, 5);
      for (let i = 0; i < 14; i++) {
        c.fillStyle = `rgba(0,0,0,${r() * 0.12})`;
        c.fillRect(x + r() * bw, y + r() * bh, 3 + r() * 8, 2 + r() * 4);
      }
    }
  return tex(cv, { repeat: [4, 1.3] });
}

export function acoustic() {
  const cv = canvas(512, 512), c = cv.getContext('2d'), r = rng(21);
  c.fillStyle = '#2b3046';
  c.fillRect(0, 0, 512, 512);
  const cols = ['#24414a', '#2a6b6e', '#d9a441', '#334061', '#24414a', '#3a4462'];
  const R = 40, h = Math.sqrt(3) * R;
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 8; col++) {
      const cx = col * R * 1.5 + 30, cy = row * h + (col % 2 ? h / 2 : 0) + 20;
      c.fillStyle = cols[Math.floor(r() * cols.length)];
      c.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k;
        c.lineTo(cx + Math.cos(a) * (R - 4), cy + Math.sin(a) * (R - 4));
      }
      c.closePath();
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.05)';
      c.fill();
    }
  return tex(cv, { repeat: [3, 1.2] });
}

export function rugMain() {
  // modern black rug: deep charcoal, a soft woven texture and one thin inset line
  const cv = canvas(512, 1024), c = cv.getContext('2d'), r = rng(17);
  c.fillStyle = '#121317';
  c.fillRect(0, 0, 512, 1024);
  for (let i = 0; i < 9000; i++) {
    c.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.25)';
    c.fillRect(r() * 512, r() * 1024, 2, 1 + r() * 2);
  }
  c.fillStyle = '#1a1c21';
  c.fillRect(0, 0, 512, 18);
  c.fillRect(0, 1006, 512, 18);
  c.fillRect(0, 0, 18, 1024);
  c.fillRect(494, 0, 18, 1024);
  c.strokeStyle = '#9a7b4f';
  c.lineWidth = 3;
  c.strokeRect(46, 46, 420, 932);
  c.strokeStyle = 'rgba(154,123,79,0.35)';
  c.lineWidth = 1;
  c.strokeRect(56, 56, 400, 912);
  return tex(cv);
}

export function rugRound() {
  const cv = canvas(512, 512), c = cv.getContext('2d');
  const ring = (r, col) => { c.fillStyle = col; c.beginPath(); c.arc(256, 256, r, 0, Math.PI * 2); c.fill(); };
  ring(256, '#3f2742');
  ring(244, '#5b3a5e');
  ring(200, '#d9a441');
  ring(194, '#6a4670');
  ring(130, '#5b3a5e');
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    c.fillStyle = '#e8c97a';
    c.beginPath();
    c.arc(256 + Math.cos(a) * 222, 256 + Math.sin(a) * 222, 6, 0, Math.PI * 2);
    c.fill();
  }
  return tex(cv);
}

export function oak() {
  const cv = canvas(512, 512), c = cv.getContext('2d'), r = rng(5);
  c.fillStyle = '#c69c6d';
  c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 90; i++) {
    c.strokeStyle = r() < 0.5 ? `rgba(120,80,45,${0.1 + r() * 0.15})` : `rgba(235,200,150,${0.1 + r() * 0.12})`;
    c.lineWidth = 1 + r() * 3;
    const x = r() * 512;
    c.beginPath();
    c.moveTo(x, 0);
    c.bezierCurveTo(x + (r() - 0.5) * 30, 170, x + (r() - 0.5) * 30, 340, x + (r() - 0.5) * 20, 512);
    c.stroke();
  }
  return tex(cv, { repeat: [0.5, 0.25] });
}

export function marble() {
  const cv = canvas(512, 256), c = cv.getContext('2d'), r = rng(8);
  c.fillStyle = '#ecebe6';
  c.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 14; i++) {
    c.strokeStyle = `rgba(150,145,140,${0.15 + r() * 0.25})`;
    c.lineWidth = 1 + r() * 2;
    c.beginPath();
    let x = r() * 512, y = r() * 256;
    c.moveTo(x, y);
    for (let k = 0; k < 6; k++) { x += (r() - 0.3) * 90; y += (r() - 0.5) * 60; c.lineTo(x, y); }
    c.stroke();
  }
  return tex(cv);
}

export function plaid(a, b) {
  const cv = canvas(64, 64), c = cv.getContext('2d');
  c.fillStyle = a;
  c.fillRect(0, 0, 64, 64);
  c.fillStyle = b;
  for (let i = 0; i < 64; i += 16) { c.globalAlpha = 0.5; c.fillRect(i, 0, 6, 64); c.fillRect(0, i, 64, 6); }
  c.globalAlpha = 1;
  return tex(cv, { repeat: [2, 2] });
}

export function pingTop() {
  const cv = canvas(512, 288), c = cv.getContext('2d');
  c.fillStyle = '#1f6b46';
  c.fillRect(0, 0, 512, 288);
  c.strokeStyle = '#f2fbf6';
  c.lineWidth = 8;
  c.strokeRect(4, 4, 504, 280);
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(0, 144);
  c.lineTo(512, 144);
  c.stroke();
  return tex(cv);
}

export function neonSign() {
  const cv = canvas(1200, 256), c = cv.getContext('2d');
  c.font = '900 140px "Segoe UI", Arial, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.shadowColor = '#3b82f6';
  c.shadowBlur = 30;
  c.strokeStyle = '#2f80ff';
  c.lineWidth = 14;
  c.strokeText('AI AGENT HQ', 600, 128);
  c.shadowBlur = 0;
  c.strokeStyle = '#dbeafe';
  c.lineWidth = 5;
  c.strokeText('AI AGENT HQ', 600, 128);
  return tex(cv);
}

export function emblem(text, color) {
  const cv = canvas(128, 64), c = cv.getContext('2d');
  c.font = 'bold 44px Consolas, monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = color;
  c.shadowColor = color;
  c.shadowBlur = 8;
  c.fillText(text, 64, 34);
  return tex(cv);
}

export function zzz() {
  const cv = canvas(64, 64), c = cv.getContext('2d');
  c.font = 'bold 52px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#ffffff';
  c.strokeStyle = '#3b4a8a';
  c.lineWidth = 6;
  c.strokeText('Z', 32, 34);
  c.fillText('Z', 32, 34);
  return tex(cv);
}

// ---- Sky seen through the window -------------------------------------------
export function skyPainter() {
  const cv = canvas(640, 448), c = cv.getContext('2d'), t0 = tex(cv);
  const r = rng(7);
  const far = [], near = [];
  for (let x = -20; x < 660; ) { const w = 30 + r() * 50; far.push({ x, w, h: 120 + r() * 130, lit: r() }); x += w + 2; }
  for (let x = -20; x < 660; ) { const w = 36 + r() * 60; near.push({ x, w, h: 70 + r() * 120, lit: r(), sign: r() < 0.3 ? (r() < 0.5 ? '#ff5ce1' : '#5ce1e6') : null }); x += w + 4; }
  const stars = Array.from({ length: 70 }, () => [r() * 640, r() * 200, r() * 6]);

  function draw(kind, t) {
    const night = kind === 'night', dusk = kind === 'dusk' || kind === 'dawn';
    const g = c.createLinearGradient(0, 0, 0, 448);
    if (night) { g.addColorStop(0, '#050920'); g.addColorStop(1, '#1d2552'); }
    else if (dusk) { g.addColorStop(0, '#2e2f68'); g.addColorStop(0.6, '#c06a7a'); g.addColorStop(1, '#f6a96a'); }
    else { g.addColorStop(0, '#3f9be6'); g.addColorStop(1, '#cdeeff'); }
    c.fillStyle = g;
    c.fillRect(0, 0, 640, 448);
    if (night) {
      for (const [x, y, p] of stars) { c.fillStyle = `rgba(255,255,255,${0.5 + 0.5 * Math.sin(t * 1.3 + p)})`; c.fillRect(x, y, 2, 2); }
      c.fillStyle = '#f4f1d6';
      c.beginPath(); c.arc(520, 70, 26, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#0a0f2c';
      c.beginPath(); c.arc(532, 62, 22, 0, Math.PI * 2); c.fill();
    } else if (!dusk) {
      c.fillStyle = 'rgba(255,248,200,0.95)';
      c.beginPath(); c.arc(510, 80, 30, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.92)';
      for (let i = 0; i < 4; i++) {
        const cx = ((i * 190 + t * 6) % 820) - 90, cy = 50 + i * 32;
        c.beginPath();
        c.ellipse(cx, cy, 60, 16, 0, 0, Math.PI * 2);
        c.ellipse(cx + 30, cy - 10, 36, 16, 0, 0, Math.PI * 2);
        c.fill();
      }
    } else {
      c.fillStyle = '#ffd08a';
      c.beginPath(); c.arc(470, 330, 46, 0, Math.PI * 2); c.fill();
    }
    const pt = (t % 45) / 45;
    if (pt < 0.4) {
      const px = -20 + pt * 2.5 * 680;
      c.fillStyle = night ? (Math.floor(t * 2) % 2 ? '#ff5050' : '#ffffff') : '#e5e7eb';
      c.fillRect(px, 120, night ? 4 : 18, night ? 4 : 4);
    }
    const layer = (list, col, side, lit, litCol) => {
      for (const b of list) {
        const y = 448 - b.h;
        c.fillStyle = col;
        c.fillRect(b.x, y, b.w, b.h);
        c.fillStyle = side;
        c.fillRect(b.x, y, 4, b.h);
        for (let yy = y + 10; yy < 440; yy += 14)
          for (let xx = b.x + 8; xx < b.x + b.w - 6; xx += 11) {
            const on = Math.sin(xx * 12.9898 + yy * 78.233 + b.lit * 10) > 0.25;
            if (night) { if (on) { c.fillStyle = litCol; c.fillRect(xx, yy, 5, 7); } }
            else if (lit) { c.fillStyle = on ? 'rgba(220,235,255,0.6)' : 'rgba(40,60,90,0.5)'; c.fillRect(xx, yy, 5, 7); }
          }
        if (b.sign && night) { c.fillStyle = b.sign; c.shadowColor = b.sign; c.shadowBlur = 10; c.fillRect(b.x + 8, y + 8, Math.min(40, b.w - 16), 8); c.shadowBlur = 0; }
      }
    };
    layer(far, night ? '#151c42' : dusk ? '#5b4a7a' : '#8fb4d9', night ? '#1c2452' : dusk ? '#6a5788' : '#a3c3e3', false, '#b89a52');
    layer(near, night ? '#0b1030' : dusk ? '#3a2f55' : '#5878a6', night ? '#111842' : dusk ? '#453866' : '#6a8bb8', true, '#ffd56b');
    t0.needsUpdate = true;
  }
  return { tex: t0, draw };
}

// ---- Glass whiteboard (Master Leon writes here) -----------------------------
// data: { mode: 'demo'|'live', rows: [{project,color,task,team}], stats, recent: [{who,task}] }
export function boardPainter() {
  const cv = canvas(1024, 600), c = cv.getContext('2d'), t0 = tex(cv);
  let last = null;
  const hand = (size, weight = 600) => `${weight} ${size}px "Segoe Print", "Comic Sans MS", cursive`;
  const fit = (text, max) => {
    const full = String(text);
    let s = full;
    while (s.length > 3 && c.measureText(s + '…').width > max) s = s.slice(0, -1);
    return s === full ? s : s + '…';
  };
  function draw(data) {
    const key = JSON.stringify(data);
    if (key === last) return;
    last = key;
    c.fillStyle = '#eef3f6';
    c.fillRect(0, 0, 1024, 600);
    c.font = hand(52, 700);
    c.fillStyle = '#c0262d';
    c.fillText('Today', 36, 70);
    c.fillRect(36, 84, 160, 5);
    const live = data.mode === 'live';
    c.save();
    c.translate(250, 56);
    c.rotate(-0.08);
    c.strokeStyle = live ? '#15803d' : '#b45309';
    c.lineWidth = 4;
    c.strokeRect(-6, -30, live ? 118 : 104, 42);
    c.font = '800 28px "Segoe UI", sans-serif';
    c.fillStyle = c.strokeStyle;
    c.fillText(live ? '● LIVE' : 'DEMO', 4, 0);
    c.restore();

    let y = 150;
    if (!data.rows.length) {
      c.font = hand(36);
      c.fillStyle = '#475569';
      c.fillText('No one is working right now.', 40, y);
    }
    for (const row of data.rows.slice(0, 3)) {
      c.fillStyle = row.color;
      c.beginPath(); c.arc(50, y - 12, 13, 0, Math.PI * 2); c.fill();
      c.font = hand(36);
      c.fillStyle = '#1e3a8a';
      c.fillText(fit(row.project + ':', 720), 76, y);
      c.font = hand(30, 500);
      c.fillStyle = '#334155';
      c.fillText(fit(row.task, 720), 76, y + 40);
      if (row.team) { c.fillStyle = '#166534'; c.font = hand(28); c.fillText(fit('→ ' + row.team, 700), 96, y + 78); }
      y += row.team ? 122 : 92;
    }

    const st = data.stats;
    c.strokeStyle = '#94a3b8';
    c.lineWidth = 3;
    c.beginPath(); c.moveTo(36, 506); c.lineTo(800, 506); c.stroke();
    c.font = hand(30);
    c.fillStyle = '#1e3a8a';
    const line = st
      ? `${st.requests} requests · ${st.agentRuns} agent runs · ${st.steps} steps` + (st.top ? ` · busiest: ${st.top.name} ×${st.top.runs}` : '')
      : 'Demo run · switch to LIVE to see your real day';
    c.fillText(fit(line, 770), 40, 556);

    const notes = ['#fde68a', '#f9a8d4', '#86efac', '#93c5fd', '#fdba74', '#c4b5fd'];
    c.font = '700 22px "Segoe UI", sans-serif';
    c.fillStyle = '#334155';
    c.fillText('Just done', 838, 40);
    data.recent.slice(0, 6).forEach((r, i) => {
      const x = 832 + (i % 2) * 92, yy = 58 + Math.floor(i / 2) * 104;
      c.save();
      c.translate(x + 42, yy + 42);
      c.rotate(((i % 3) - 1) * 0.05);
      c.fillStyle = 'rgba(0,0,0,0.12)';
      c.fillRect(-40, -38, 86, 86);
      c.fillStyle = notes[i % notes.length];
      c.fillRect(-42, -42, 84, 84);
      c.fillStyle = '#1f2937';
      c.font = '700 15px "Segoe UI", sans-serif';
      c.fillText(fit(r.who, 76), -36, -20);
      c.font = '500 13px "Segoe UI", sans-serif';
      let ln = '', ly = -2;
      for (const w of String(r.task).split(' ')) {
        if (ln && c.measureText(ln + w).width > 74) { c.fillText(ln, -36, ly); ln = ''; ly += 15; if (ly > 34) break; }
        ln += w + ' ';
      }
      if (ly <= 34 && ln) c.fillText(ln, -36, ly);
      c.restore();
    });
    t0.needsUpdate = true;
  }
  return { tex: t0, draw };
}
