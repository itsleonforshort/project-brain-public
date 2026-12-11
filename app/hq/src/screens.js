// Live pictures for every screen in the room.
import { canvas, tex } from './textures.js';

const H = (n) => (Math.imul(n | 0, 2654435761) >>> 0) % 1000;

export function screen(w, h, painter) {
  const cv = canvas(w, h), c = cv.getContext('2d'), t = tex(cv);
  let next = 0;
  return {
    tex: t,
    draw(time, arg, fps = 8) {
      if (time < next && time > next - 1) return;
      next = time + 1 / fps;
      painter(c, w, h, time, arg);
      t.needsUpdate = true;
    },
  };
}

function off(c, w, h) {
  c.fillStyle = '#07080d';
  c.fillRect(0, 0, w, h);
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, 'rgba(255,255,255,0.06)');
  g.addColorStop(0.5, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

function waiting(c, w, h, t) {
  c.fillStyle = '#121833';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#fbbf24';
  c.font = 'bold 18px "Segoe UI", sans-serif';
  c.textAlign = 'center';
  c.fillText('waiting…', w / 2, h / 2 + 30);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + t * 4;
    c.globalAlpha = 0.25 + (i / 8) * 0.75;
    c.beginPath();
    c.arc(w / 2 + Math.cos(a) * 18, h / 2 - 8 + Math.sin(a) * 18, 4, 0, Math.PI * 2);
    c.fill();
  }
  c.globalAlpha = 1;
  c.textAlign = 'left';
}

function code(c, w, h, t, bg, cols) {
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  const f = Math.floor(t * 4);
  for (let r = 0; r < 12; r++) {
    const id = r + f, ind = (H(id) % 4) * 10;
    c.fillStyle = cols[H(id * 3) % cols.length];
    c.fillRect(8 + ind, 6 + r * 9, 12 + (H(id * 7) % (w - 40 - ind)), 4);
    if (H(id * 5) % 3 === 0) { c.fillStyle = cols[(H(id) + 1) % cols.length]; c.fillRect(30 + ind + (H(id * 7) % 60), 6 + r * 9, 18, 4); }
  }
  if (Math.floor(t * 2) % 2) { c.fillStyle = '#ffffff'; c.fillRect(8, 6 + 11 * 9, 6, 6); }
}

export const PAINT = {
  coder(c, w, h, t) {
    code(c, w, h, t, '#06110a', ['#39ff14', '#1fd16a', '#7ee787', '#b6ffb0']);
    c.fillStyle = 'rgba(57,255,20,0.08)';
    for (let y = 0; y < h; y += 3) c.fillRect(0, y, w, 1);
  },
  designer(c, w, h, t) {
    c.fillStyle = '#fbf7ff';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#ece4fb';
    c.fillRect(0, 0, 22, h);
    ['#ff6fae', '#4cc9f0', '#f2c94c', '#7c3aed'].forEach((col, i) => { c.fillStyle = col; c.fillRect(5, 8 + i * 22, 12, 12); });
    c.fillStyle = '#ff6fae';
    c.beginPath(); c.arc(70 + Math.sin(t) * 10, 50, 22, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#4cc9f0';
    c.fillRect(110, 24 + Math.cos(t * 0.8) * 6, 50, 40);
    c.fillStyle = '#f2c94c';
    c.beginPath(); c.moveTo(60, 110); c.lineTo(100, 70); c.lineTo(140, 110); c.fill();
    c.strokeStyle = '#7c3aed';
    c.lineWidth = 2;
    c.setLineDash([4, 3]);
    c.strokeRect(106, 20 + Math.cos(t * 0.8) * 6, 58, 48);
    c.setLineDash([]);
  },
  integrator(c, w, h, t) {
    c.fillStyle = '#0b1220';
    c.fillRect(0, 0, w, h);
    const nodes = [[30, 30], [30, 90], [100, 60], [165, 30], [165, 90]];
    c.strokeStyle = '#334155';
    c.lineWidth = 2;
    for (const [a, b] of [[0, 2], [1, 2], [2, 3], [2, 4]]) { c.beginPath(); c.moveTo(...nodes[a]); c.lineTo(...nodes[b]); c.stroke(); }
    const p = (t * 0.8) % 1;
    for (const [a, b] of [[0, 2], [2, 3], [1, 2], [2, 4]]) {
      c.fillStyle = '#a3e635';
      c.beginPath();
      c.arc(nodes[a][0] + (nodes[b][0] - nodes[a][0]) * p, nodes[a][1] + (nodes[b][1] - nodes[a][1]) * p, 4, 0, Math.PI * 2);
      c.fill();
    }
    nodes.forEach(([x, y], i) => { c.fillStyle = i === 2 ? '#a3e635' : '#38bdf8'; c.beginPath(); c.arc(x, y, 9, 0, Math.PI * 2); c.fill(); });
    c.fillStyle = '#a3e635';
    c.font = 'bold 12px Consolas, monospace';
    c.fillText('200 OK', 120, 115);
  },
  tester(c, w, h, t) {
    c.fillStyle = '#0f172a';
    c.fillRect(0, 0, w, h);
    const p = (t * 0.2) % 1;
    for (let r = 0; r < 6; r++) {
      const fill = Math.min(1, Math.max(0, p * 7 - r));
      c.fillStyle = '#1e293b';
      c.fillRect(10, 10 + r * 17, w - 20, 10);
      c.fillStyle = H(r + Math.floor(t / 5)) % 5 ? '#4ade80' : '#f87171';
      c.fillRect(10, 10 + r * 17, (w - 20) * fill, 10);
    }
  },
  humanizer(c, w, h, t) {
    c.fillStyle = '#fbfaf6';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#111827';
    c.fillRect(14, 10, 90, 7);
    const n = Math.floor(t * 18) % 300;
    for (let r = 0; r < 9; r++) {
      const len = Math.min(w - 30, Math.max(0, n - r * 34) * 5);
      c.fillStyle = '#6b7280';
      if (len > 0) c.fillRect(14, 26 + r * 10, len, 4);
    }
    if (Math.floor(t * 2) % 2) { const r = Math.min(8, Math.floor(n / 34)); c.fillStyle = '#d62828'; c.fillRect(14 + Math.min(w - 30, Math.max(0, n - r * 34) * 5), 24 + r * 10, 2, 8); }
  },
  orchestrator(c, w, h, t) {
    c.fillStyle = '#111827';
    c.fillRect(0, 0, w, h);
    const cw = (w - 16) / 3;
    ['#fb923c', '#60a5fa', '#4ade80'].forEach((col, k) => {
      c.fillStyle = '#1f2937';
      c.fillRect(6 + k * (cw + 2), 6, cw, h - 12);
      for (let n = 0; n < 1 + (H(k + Math.floor(t / 2)) % 4); n++) { c.fillStyle = col; c.fillRect(10 + k * (cw + 2), 12 + n * 24, cw - 8, 18); }
    });
  },
  qa(c, w, h, t) {
    c.fillStyle = '#0f172a';
    c.fillRect(0, 0, w, h);
    const done = Math.floor(t * 1.2) % 10;
    for (let r = 0; r < 9; r++) {
      c.fillStyle = r < done ? '#4ade80' : '#334155';
      c.fillRect(10, 8 + r * 12, 8, 8);
      c.fillStyle = '#94a3b8';
      c.fillRect(24, 10 + r * 12, 40 + (H(r) % 100), 4);
    }
    c.strokeStyle = '#fbbf24';
    c.lineWidth = 3;
    const y = 12 + (done % 9) * 12;
    c.beginPath(); c.arc(w - 40, y, 12, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(w - 31, y + 9); c.lineTo(w - 22, y + 18); c.stroke();
  },
  king(c, w, h) {
    c.fillStyle = '#fdf6e3';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#a8a29e';
    for (let r = 0; r < 7; r++) c.fillRect(14, 12 + r * 12, w - 28 - (r % 3) * 20, 4);
    c.fillStyle = '#b91c1c';
    c.beginPath(); c.arc(w - 30, h - 24, 14, 0, Math.PI * 2); c.fill();
  },
  'video-editor'(c, w, h, t) {
    // an editing timeline: preview on top, clip tracks below, a moving playhead
    c.fillStyle = '#0f1117';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#1c2230';
    c.fillRect(56, 6, 80, 44);
    c.fillStyle = '#22d3ee';
    c.beginPath(); c.moveTo(90, 18); c.lineTo(106, 28); c.lineTo(90, 38); c.fill();
    const cols = [['#22d3ee', '#0e7490'], ['#a3e635', '#3f6212'], ['#f472b6', '#9d174d']];
    for (let r = 0; r < 3; r++) {
      c.fillStyle = '#161a24';
      c.fillRect(6, 58 + r * 20, w - 12, 16);
      let x = 8;
      for (let k = 0; k < 6 && x < w - 14; k++) {
        const len = 14 + (H(r * 11 + k) % 34);
        c.fillStyle = cols[r][(H(r + k * 5) % 3) ? 0 : 1];
        c.fillRect(x, 60 + r * 20, Math.min(len, w - 14 - x), 12);
        x += len + 3;
      }
    }
    const px = 8 + ((t * 22) % (w - 16));
    c.fillStyle = '#ff3b3b';
    c.fillRect(px, 54, 2, h - 58);
    c.beginPath(); c.moveTo(px - 5, 54); c.lineTo(px + 7, 54); c.lineTo(px + 1, 62); c.fill();
    c.fillStyle = '#94a3b8';
    c.font = 'bold 10px Consolas, monospace';
    c.fillText('00:' + String(Math.floor(t) % 60).padStart(2, '0') + ':' + String(Math.floor(t * 24) % 24).padStart(2, '0'), 8, 46);
  },
  'graphics-designer'(c, w, h, t) {
    // a brand board: logo mark, type lines and a row of colour swatches
    c.fillStyle = '#f7f3ee';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffffff';
    c.fillRect(8, 8, w - 16, h - 16);
    const pulse = 1 + Math.sin(t * 2) * 0.06;
    c.fillStyle = '#ff3cac';
    c.beginPath(); c.arc(40, 40, 20 * pulse, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#111827';
    c.beginPath(); c.arc(52, 40, 12 * pulse, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#111827';
    c.fillRect(80, 24, 70, 9);
    c.fillStyle = '#6b7280';
    c.fillRect(80, 40, 50 + (H(Math.floor(t)) % 30), 4);
    c.fillRect(80, 50, 40 + (H(Math.floor(t) + 3) % 40), 4);
    ['#ff3cac', '#784ba0', '#2b86c5', '#ffd447', '#111827', '#f7f3ee'].forEach((col, i) => {
      c.fillStyle = col;
      c.fillRect(16 + i * 28, 76, 24, 24);
      c.strokeStyle = '#d1d5db';
      c.strokeRect(16 + i * 28, 76, 24, 24);
    });
    const sel = Math.floor(t * 0.7) % 6;
    c.strokeStyle = '#111827';
    c.lineWidth = 2;
    c.strokeRect(14 + sel * 28, 74, 28, 28);
    c.lineWidth = 1;
  },
};

export function monitor(role) {
  return screen(192, 120, (c, w, h, t, mode) => {
    if (mode === 'off') off(c, w, h);
    else if (mode === 'wait') waiting(c, w, h, t);
    else (PAINT[role] || off)(c, w, h, t);
  });
}

export const tvScreen = () => screen(320, 180, (c, w, h, t) => {
  c.fillStyle = '#0b1730';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#13254a';
  c.fillRect(0, 0, w, 26);
  c.fillStyle = '#5ce1e6';
  c.font = 'bold 16px "Segoe UI", sans-serif';
  c.fillText('AI AGENT HQ', 12, 19);
  c.fillStyle = '#4ade80';
  c.fillText('● ALL SYSTEMS OK', 180, 19);
  c.strokeStyle = '#5ce1e6';
  c.lineWidth = 3;
  c.beginPath();
  for (let i = 0; i <= 40; i++) {
    const v = Math.sin((i + t * 3) * 0.35) * 18 + Math.sin((i + t) * 1.1) * 8;
    c.lineTo(12 + i * 4.5, 100 + v);
  }
  c.stroke();
  for (let i = 0; i < 7; i++) {
    const hh = 20 + (H(i + Math.floor(t / 2)) % 90);
    c.fillStyle = i % 2 ? '#ff5ce1' : '#a78bfa';
    c.fillRect(215 + i * 14, 165 - hh, 10, hh);
  }
}, 6);

export const arcadeScreen = () => screen(160, 140, (c, w, h, t) => {
  c.fillStyle = '#050814';
  c.fillRect(0, 0, w, h);
  for (let r = 0; r < 3; r++)
    for (let k = 0; k < 6; k++) {
      c.fillStyle = ['#ff5ce1', '#5ce1e6', '#ffd447'][r];
      c.fillRect(14 + k * 22 + (Math.floor(t * 2) % 2) * 6, 14 + r * 18, 14, 9);
    }
  c.fillStyle = '#4ade80';
  c.fillRect(20 + ((t * 40) % 110), 118, 22, 8);
  c.fillStyle = '#ffffff';
  c.fillRect(30 + ((t * 40) % 110), 80 - ((t * 90) % 60), 3, 8);
}, 12);

export const scopeScreen = () => screen(96, 64, (c, w, h, t) => {
  c.fillStyle = '#04140a';
  c.fillRect(0, 0, w, h);
  c.strokeStyle = 'rgba(74,222,128,0.2)';
  for (let x = 0; x < w; x += 12) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); }
  c.strokeStyle = '#4ade80';
  c.lineWidth = 2;
  c.beginPath();
  for (let x = 0; x < w; x++) c.lineTo(x, h / 2 + Math.sin(x * 0.2 + t * 8) * 16);
  c.stroke();
}, 12);

export const laptopScreen = () => screen(128, 80, (c, w, h, t) => code(c, w, h, t, '#0d1726', ['#7ee787', '#79c0ff', '#ffa657', '#d2a8ff']), 6);
