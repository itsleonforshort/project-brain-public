'use strict';
// The HQ look check (architecture-v4, 10.4; PRD criteria 13 and 19; test E25): a picture of the office, made without a window.
//
//   node tools/hq-snapshot.js <out.png> <seconds> [--hour h] [--cam x,y,z,tx,ty,tz] [--check]
//
// It starts a private helper on port 47898 with scratch data, opens the Project Brain page in headless Chrome with a temporary
// scratch profile at 1600 x 948 (900 plus the bar's 48 px, so the HQ frame is 1600 x 900, like the old window), asks the
// office to run <seconds> of its pretend run (Demo, so the pictures match the old app's --snapshot), saves the HQ frame as a
// PNG, and stops its helper.
// It uses its own port and profile, so it works while Project Brain is open. It never touches Leon's browser.
//
// Not built: --mode live. The old tool could read the real Claude Code folder. The new helper finds that folder and its own data
// folder from the same home path, so showing Live here would mean pointing the helper's own files at the real folder (and
// overwriting the running helper's stop token). That needs a flag the design does not have, so it is refused plainly.
// With --check it calls the office's collision counter instead (the old --check): the counts go to the screen.
// This is a tool for Claude. The helper and the pages never load it.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { makeScratch, removeScratch } = require('./scratch');
const { childEnv } = require('./child-env');

const ROOT = path.resolve(__dirname, '..');
const PORT = 47898;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Reads the command line. Returns { out, seconds, hour, cam, check } or throws a plain Error. */
function parseArgs(argv) {
  const o = { out: null, seconds: null, hour: null, cam: null, check: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') o.check = true;
    else if (a === '--hour') o.hour = argv[++i];
    else if (a === '--cam') o.cam = argv[++i];
    else if (a === '--mode') throw new Error('--mode live is not built: the helper cannot read the real Claude Code folder without touching its own files (see the top of tools/hq-snapshot.js).');
    else if (a.startsWith('--')) throw new Error('unknown flag ' + a);
    else rest.push(a);
  }
  if (rest.length !== 2) throw new Error('usage: node tools/hq-snapshot.js <out.png> <seconds> [--hour h] [--cam x,y,z,tx,ty,tz] [--check]');
  o.out = path.resolve(rest[0]);
  if (!/\.png$/i.test(o.out)) throw new Error('the picture file must end in .png');
  o.seconds = Number(rest[1]);
  if (!isFinite(o.seconds) || o.seconds < 0 || o.seconds > 3600) throw new Error('seconds must be a number from 0 to 3600');
  if (o.hour !== null && !/^(?:[0-9]|1[0-9]|2[0-3])(?:\.[0-9]{1,3})?$/.test(o.hour)) throw new Error('--hour must be a number from 0 to 23');
  if (o.cam !== null && !/^-?[0-9]{1,5}(?:\.[0-9]{1,4})?(?:,-?[0-9]{1,5}(?:\.[0-9]{1,4})?){5}$/.test(o.cam)) throw new Error('--cam needs six numbers: x,y,z,tx,ty,tz');
  return o;
}

/** The page address, with the office's own words (checked above), asking for Demo and the single-picture mode. */
function pageUrl(o) {
  const words = ['hq.mode=demo', 'hq.snapshot=1'];
  if (o.hour !== null) words.push('hq.hour=' + o.hour);
  if (o.cam !== null) words.push('hq.cam=' + o.cam);
  if (o.check) words.push('hq.check=1');
  return `http://projectbrain.localhost:${PORT}/?${words.join('&')}`;
}

function request(method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: urlPath, headers: { host: `127.0.0.1:${PORT}`, ...headers }, timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end();
  });
}

/** True if something already accepts connections on 127.0.0.1:<port>. */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1500, () => { socket.destroy(); resolve(false); });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function startHelper(scratch) {
  // The picture must come from the helper this tool starts, never from one that was already there (QA S1).
  if (await portInUse(PORT)) throw new Error(`something already answers on port ${PORT}; this tool never uses a helper it did not start`);
  const home = path.join(scratch, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  const sections = path.join(scratch, 'sections.json');
  fs.writeFileSync(sections, JSON.stringify({ version: 1, sections: [{ id: 'placeholder-one', name: 'Made up', group: 'Clients', brain: null }] }));
  const child = childProcess.spawn(process.execPath, [path.join(ROOT, 'helper', 'server.js'), '--port', String(PORT), '--sections', sections, '--test'], {
    env: childEnv(home), windowsHide: true, stdio: 'ignore', // a short list of environment words and the scratch home, never all of Leon's
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('the private helper stopped by itself (exit code ' + child.exitCode + ')');
    try {
      const r = await request('GET', '/control/health');
      const body = r.status === 200 ? JSON.parse(r.body) : null;
      if (body && body.app === 'project-brain') {
        if (body.pid !== child.pid) { child.kill(); throw new Error(`a helper this tool did not start answers on port ${PORT} (pid ${body.pid}, the tool's own is ${child.pid})`); }
        return { child, exited, home };
      }
    } catch (err) { if (/did not start answers/.test(err.message)) throw err; /* not yet */ }
    await sleep(100);
  }
  child.kill();
  throw new Error('the private helper did not start (is port ' + PORT + ' free?)');
}

async function stopHelper(h) {
  try {
    const token = fs.readFileSync(path.join(h.home, 'AppData', 'Local', 'ProjectBrain', 'run', 'control-token'), 'utf8');
    await request('POST', '/control/stop', { 'x-control-token': token, 'content-length': '0' });
  } catch { /* it may close the connection as it stops */ }
  const done = await Promise.race([h.exited.then(() => true), sleep(4000).then(() => false)]);
  if (!done) { try { h.child.kill(); } catch { /* gone */ } await Promise.race([h.exited, sleep(2000)]); }
}

async function snapshot(o) {
  const { chromium } = require('playwright-core');
  const scratch = makeScratch('snapshot');
  let helper = null;
  let browser = null;
  try {
    helper = await startHelper(scratch);
    // Playwright gives this browser its own temporary profile; read it back and stop if it is not a scratch folder
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 948 }, deviceScaleFactor: 1 }); // 900 + the bar's 48 px (--bar-h)
    const probe = await ctx.newPage();
    await probe.goto('chrome://version');
    const profile = await probe.locator('#profile_path').textContent();
    await probe.close();
    if (!profile || !profile.toLowerCase().startsWith(os.tmpdir().toLowerCase())) throw new Error('SAFETY STOP: the browser is not on a scratch profile');

    const page = await ctx.newPage();
    page.on('console', (m) => { if (o.check && /frames/.test(m.text())) console.log(m.text()); });
    await page.goto(pageUrl(o));
    await page.waitForSelector('iframe.frame[data-id="hq"]', { timeout: 15000 });
    let frame = null;
    for (let i = 0; i < 150 && !frame; i++) {
      frame = page.frames().find((f) => f.url().startsWith(`http://hq.localhost:${PORT}/`));
      if (!frame) await sleep(100);
    }
    if (!frame) throw new Error('the HQ frame did not load');
    await frame.waitForFunction(() => typeof window.__debugSeek === 'function', null, { timeout: 20000 });
    await frame.evaluate(([secs, check]) => (check ? window.__debugCollide(secs) : window.__debugSeek(secs)), [o.seconds, o.check]);
    await sleep(400);
    const el = await page.$('iframe.frame[data-id="hq"]');
    fs.mkdirSync(path.dirname(o.out), { recursive: true });
    await el.screenshot({ path: o.out });
    const png = fs.readFileSync(o.out);
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (helper) await stopHelper(helper);
    for (let i = 0; i < 5; i++) { try { removeScratch(scratch); break; } catch { await sleep(300); } }
  }
}

async function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (err) { console.error(err.message); return 2; }
  try {
    const r = await snapshot(o);
    console.log(`Saved ${o.out} (${r.width} x ${r.height}).`);
    return 0;
  } catch (err) {
    console.error('The picture was not made: ' + err.message);
    return 1;
  }
}

if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code));

module.exports = { PORT, parseArgs, pageUrl };
