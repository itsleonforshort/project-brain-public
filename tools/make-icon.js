'use strict';
// Makes the Hub icon files from Leon's two chosen drawings (architecture-v4, 9.1 and 9.2; integrator-v2 changes 6 and 7).
// Free and offline: it draws with the installed Chrome (headless, a scratch profile) through playwright-core. Nothing is uploaded,
// no online converter, no paid tool, no Electron.
//
//   node tools/make-icon.js [--bmp]
//
// Each frame is drawn on a canvas of exactly its size from the right drawing: the small one below 48 px, the big one from 48 px.
// Each PNG is checked (signature, size, 8 bits, colour type 6, a see-through corner). Then it packs project-brain.ico itself (an
// .ico is a small header, one 16-byte entry per frame, then the pictures), writes the 512 and 1024 pictures, the tab icon
// app/shell/icons/favicon.ico (16, 32 and 48), and puts every SHA-256 in assets/icon/README.md.
// --bmp stores the frames below 256 px as 32-bit BMP pictures instead of PNG (the switch for the case Windows needs it, probe P15).
// This is a tool for Claude. The helper and the pages never load it.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ICON_DIR = path.join(ROOT, 'assets', 'icon');
const DESIGN_DIR = path.join(ROOT, 'docs', 'design', 'icon-hub');
const FAVICON = path.join(ROOT, 'app', 'shell', 'icons', 'favicon.ico');

/** The ten frames of project-brain.ico, and the three of the tab icon. */
const ICON_SIZES = Object.freeze([16, 20, 24, 32, 40, 48, 64, 96, 128, 256]);
const FAVICON_SIZES = Object.freeze([16, 32, 48]);
const BIG_PICTURES = Object.freeze([512, 1024]);
const SMALL_BELOW = 48;

/** Which drawing a size is made from: the small one below 48 px, the big one from 48 px (thin lines vanish when tiny). */
function drawingFor(size) {
  return size < SMALL_BELOW ? 'small' : 'big';
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Checks one PNG: the signature, the size, 8 bits a channel, colour type 6 (RGBA). Returns a list of problems (empty is good). */
function checkPng(buf, size) {
  const bad = [];
  if (buf.length < 33 || buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') { bad.push('not a PNG'); return bad; }
  if (buf.subarray(12, 16).toString('latin1') !== 'IHDR') bad.push('no header');
  if (buf.readUInt32BE(16) !== size || buf.readUInt32BE(20) !== size) bad.push(`not ${size} by ${size}`);
  if (buf[24] !== 8) bad.push('not 8 bits a channel');
  if (buf[25] !== 6) bad.push('not colour type 6 (RGBA)');
  return bad;
}

/**
 * Packs frames into an .ico. `frames` is [{ size, data }] where data is the picture's bytes (a PNG, or a BMP picture without a
 * file header). Order is kept. A size of 256 is stored as 0, as the format says.
 */
function packIco(frames) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(frames.length, 4);
  const entries = Buffer.alloc(16 * frames.length);
  let offset = 6 + entries.length;
  frames.forEach((f, i) => {
    const at = i * 16;
    entries[at] = f.size >= 256 ? 0 : f.size;
    entries[at + 1] = f.size >= 256 ? 0 : f.size;
    entries[at + 2] = 0; // no palette
    entries[at + 3] = 0;
    entries.writeUInt16LE(1, at + 4); // planes
    entries.writeUInt16LE(32, at + 6); // bits a pixel
    entries.writeUInt32LE(f.data.length, at + 8);
    entries.writeUInt32LE(offset, at + 12);
    offset += f.data.length;
  });
  return Buffer.concat([head, entries, ...frames.map((f) => f.data)]);
}

/** Reads an .ico back: [{ size, bytes, isPng }] (used by the unit tests and the checks below). */
function parseIco(buf) {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('not an .ico');
  const count = buf.readUInt16LE(4);
  const out = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    const size = buf[at] || 256;
    const len = buf.readUInt32LE(at + 8);
    const off = buf.readUInt32LE(at + 12);
    const bytes = buf.subarray(off, off + len);
    out.push({ size, height: buf[at + 1] || 256, bytes, isPng: bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', planes: buf.readUInt16LE(at + 4), bits: buf.readUInt16LE(at + 6) });
  }
  return out;
}

/** A 32-bit BMP picture for an .ico (the DIB part only: a header with a doubled height, the pixels bottom up, an empty mask). */
function bmpFrame(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // the picture and its mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4; // bottom up
      pixels[to] = rgba[from + 2]; // blue
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

// ---- running it ----
const read = (p) => fs.readFileSync(p);

/** The two drawings in assets/icon must still equal Leon's chosen drawings. Returns { big, small } as text. */
function loadDrawings() {
  const pairs = [['project-brain.svg', 'hub-big.svg'], ['project-brain-small.svg', 'hub-small.svg']];
  for (const [copy, original] of pairs) {
    if (sha256(read(path.join(ICON_DIR, copy))) !== sha256(read(path.join(DESIGN_DIR, original)))) {
      throw new Error(`assets/icon/${copy} no longer equals docs/design/icon-hub/${original}. Nothing was made.`);
    }
  }
  return { big: read(path.join(ICON_DIR, 'project-brain.svg')).toString('utf8'), small: read(path.join(ICON_DIR, 'project-brain-small.svg')).toString('utf8') };
}

/** Draws every wanted size in a scratch browser. Returns { <size>: { png: Buffer, cornerAlpha } } for each size asked. */
async function draw(drawings, sizes) {
  const { chromium } = require('playwright-core');
  // Playwright makes its own scratch profile in the temporary folder for this browser (no profile folder is named here).
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    const profile = await (async () => { const p = await browser.newPage(); await p.goto('chrome://version'); const t = await p.locator('#profile_path').textContent(); await p.close(); return t; })();
    if (!String(profile).toLowerCase().startsWith(require('node:os').tmpdir().toLowerCase())) throw new Error('SAFETY STOP: the browser is not on a scratch profile');
    const out = {};
    for (const size of sizes) {
      const svg = drawingFor(size) === 'small' ? drawings.small : drawings.big;
      const r = await page.evaluate(async ([svgText, px]) => {
        const img = new Image();
        img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgText)));
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = px;
        canvas.height = px;
        const g = canvas.getContext('2d', { willReadFrequently: true });
        g.clearRect(0, 0, px, px);
        g.drawImage(img, 0, 0, px, px);
        const dataUrl = canvas.toDataURL('image/png');
        // the PNG file must decode with a see-through corner (read the pixel from the picture itself)
        const back = new Image();
        back.src = dataUrl;
        await back.decode();
        const c2 = document.createElement('canvas');
        c2.width = px; c2.height = px;
        const g2 = c2.getContext('2d', { willReadFrequently: true });
        g2.drawImage(back, 0, 0);
        const corner = g2.getImageData(0, 0, 1, 1).data[3];
        const cornerEnd = g2.getImageData(px - 1, px - 1, 1, 1).data[3];
        return { png: dataUrl.split(',')[1], corner, cornerEnd };
      }, [svg, size]);
      const png = Buffer.from(r.png, 'base64');
      const problems = checkPng(png, size);
      if (r.corner !== 0 || r.cornerEnd !== 0) problems.push('the corner is not see-through');
      if (problems.length) throw new Error(`frame ${size}: ${problems.join(', ')}`);
      out[size] = { png, cornerAlpha: r.corner };
    }
    return out;
  } finally {
    await browser.close();
  }
}

/** The pixels of a PNG as RGBA, for the BMP switch (decoded in the browser, which is the one thing that always reads PNG). */
async function pngToRgba(pngs) {
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.goto('about:blank');
    const out = {};
    for (const [size, png] of Object.entries(pngs)) {
      const b64 = await page.evaluate(async ([data, px]) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = px; c.height = px;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const raw = g.getImageData(0, 0, px, px).data;
        let s = '';
        for (let i = 0; i < raw.length; i += 8192) s += String.fromCharCode.apply(null, raw.subarray(i, i + 8192));
        return btoa(s);
      }, [png.toString('base64'), Number(size)]);
      out[size] = Buffer.from(b64, 'base64');
    }
    return out;
  } finally {
    await browser.close();
  }
}

const rows = (list) => list.map(([name, from, sizes, file]) => `| ${name} | ${from} | ${sizes} | ${sha256(read(file))} |`).join('\n');

function readmeText({ bmp }) {
  const frame = (s) => [`frames/project-brain-${s}.png`, drawingFor(s) === 'small' ? 'small drawing' : 'big drawing', `${s} px`, path.join(ICON_DIR, 'frames', `project-brain-${s}.png`)];
  return `# Project Brain icon: Hub

Leon chose Concept 1, "Hub", on 6 November 2026. Brief: docs/app-icon-brief.md (Graphics Designer).
The icon keeps its own dark tile; it does not follow the app's dark or light look.

| File | Made from | Sizes | SHA-256 |
|---|---|---|---|
${rows([
    ['project-brain.svg', 'copy of docs/design/icon-hub/hub-big.svg', '48 px and up', path.join(ICON_DIR, 'project-brain.svg')],
    ['project-brain-small.svg', 'copy of docs/design/icon-hub/hub-small.svg', 'below 48 px', path.join(ICON_DIR, 'project-brain-small.svg')],
    ...ICON_SIZES.map(frame),
    ['project-brain.ico', bmp ? 'the ten frames (PNG at 256, BMP below)' : 'the ten frames, each stored as PNG', '16 to 256', path.join(ICON_DIR, 'project-brain.ico')],
    ['project-brain-512.png', 'big drawing', '512', path.join(ICON_DIR, 'project-brain-512.png')],
    ['project-brain-1024.png', 'big drawing', '1024', path.join(ICON_DIR, 'project-brain-1024.png')],
    ['app/shell/icons/favicon.ico', 'the tab icon: small drawing at 16 and 32, big drawing at 48', '16, 32, 48', FAVICON],
  ])}

Made with: tools/make-icon.js, with the installed Chrome (headless, a scratch profile) through playwright-core. Free, offline,
nothing uploaded. Command: node tools/make-icon.js (or: npm run icon). Drawing: below 48 px the small drawing, from 48 px the big one.
The tab icon app/shell/icons/favicon.ico is made by the same run and is the Hub too.
If you see an old picture on the desktop later, it is Windows' icon cache, not these files.
`;
}

async function main(argv) {
  const bmp = argv.includes('--bmp');
  const drawings = loadDrawings();
  const sizes = [...new Set([...ICON_SIZES, ...FAVICON_SIZES, ...BIG_PICTURES])];
  const frames = await draw(drawings, sizes);
  fs.mkdirSync(path.join(ICON_DIR, 'frames'), { recursive: true });
  for (const s of ICON_SIZES) fs.writeFileSync(path.join(ICON_DIR, 'frames', `project-brain-${s}.png`), frames[s].png);
  for (const s of BIG_PICTURES) fs.writeFileSync(path.join(ICON_DIR, `project-brain-${s}.png`), frames[s].png);

  let rgba = null;
  if (bmp) rgba = await pngToRgba(Object.fromEntries(ICON_SIZES.filter((s) => s < 256).map((s) => [s, frames[s].png])));
  const icoFrame = (s) => ({ size: s, data: bmp && s < 256 ? bmpFrame(rgba[s], s) : frames[s].png });
  fs.writeFileSync(path.join(ICON_DIR, 'project-brain.ico'), packIco(ICON_SIZES.map(icoFrame)));
  fs.mkdirSync(path.dirname(FAVICON), { recursive: true });
  fs.writeFileSync(FAVICON, packIco(FAVICON_SIZES.map((s) => ({ size: s, data: frames[s].png }))));

  // read both .ico files back and check them
  for (const [file, want] of [[path.join(ICON_DIR, 'project-brain.ico'), ICON_SIZES], [FAVICON, FAVICON_SIZES]]) {
    const back = parseIco(read(file));
    if (back.map((f) => f.size).join() !== want.join()) throw new Error(`${path.basename(file)} does not hold the sizes ${want.join(', ')}`);
  }
  fs.writeFileSync(path.join(ICON_DIR, 'README.md'), readmeText({ bmp }));
  console.log(`Made ${ICON_SIZES.length} frames, project-brain.ico, the 512 and 1024 pictures and the tab icon. README.md updated.`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1); });
}

module.exports = { ICON_SIZES, FAVICON_SIZES, BIG_PICTURES, SMALL_BELOW, drawingFor, checkPng, packIco, parseIco, bmpFrame, sha256 };
