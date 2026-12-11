'use strict';
// "npm run helper:dev" (QA S2): a helper for hand checks on port 47899, with its log lines printed, on a SCRATCH home folder.
//
//   node tools/dev-helper.js                 On top is only recorded, never done (the same as --test)
//   node tools/dev-helper.js --real-on-top   On top really pins the window in front: only for the Tester's check P17, with a
//                                            scratch Chrome window in front, never with a window of Leon's in front
//
// Why a scratch home: the helper keeps its secret, its log, its status and its stop token in <home>\AppData\Local\ProjectBrain\.
// Started on Leon's real home, a dev helper overwrote the real stop token, so his "Stop Project Brain helper" got a 403 and the
// launcher gave up without a word. Here the helper's home is a new folder in the temporary folder, so none of that is touched. (The
// helper itself now refuses any flag on a home that is not a scratch folder; this tool is the way to start it with flags.)
// The Claude Code folder it reads is the scratch home's own, so the HQ shows no real work. It reads the project's sections.json,
// but only a scratch COPY of it in which every brain folder is taken out (phase 2): client data is personal data, and a dev helper that
// served the real Acme Brain would show real notes to the scratch browser (and to Claude's screenshots). Every section is then a
// placeholder. A hand check of a brain uses a made-up one.
// It never starts when something already answers on the port, and it stops the helper it started (by the helper's own Stop route)
// when it is asked to end.
//
// This is a tool for Claude. The helper and the pages never load it.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { makeScratch, removeScratch } = require('./scratch');
const { childEnv } = require('./child-env');

const ROOT = path.resolve(__dirname, '..');
const PORT = 47899;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Reads the command line. Returns { realOnTop } or { error }. */
function parseArgs(argv) {
  const o = { realOnTop: false };
  for (const a of argv) {
    if (a === '--real-on-top') o.realOnTop = true;
    else return { error: 'usage: node tools/dev-helper.js [--real-on-top]' };
  }
  return o;
}

/** The text of sections.json with every brain folder taken out: each section keeps its id, name and group and becomes a placeholder. */
function sectionsWithoutBrains(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { obj = null; }
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.sections)) return JSON.stringify({ version: 1, sections: [] }, null, 2);
  const sections = obj.sections.map((e) => (e && typeof e === 'object' && !Array.isArray(e) ? { ...e, brain: null } : e));
  return JSON.stringify({ ...obj, sections }, null, 2);
}

/** The flags the helper is started with: always on the test port with its log lines printed; --test unless On top is for real. */
function helperFlags({ realOnTop, sectionsFile }) {
  return ['--port', String(PORT), '--dev', ...(realOnTop ? [] : ['--test']), ...(sectionsFile ? ['--sections', sectionsFile] : [])];
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(1500, () => { socket.destroy(); resolve(false); });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

function stopRoute(home) {
  return new Promise((resolve) => {
    let token = '';
    try { token = fs.readFileSync(path.join(home, 'AppData', 'Local', 'ProjectBrain', 'run', 'control-token'), 'utf8').trim(); } catch { resolve(false); return; }
    const req = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/control/stop', headers: { host: `127.0.0.1:${PORT}`, 'x-control-token': token, 'content-length': '0' }, timeout: 3000 }, (res) => { res.resume(); res.on('end', () => resolve(true)); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end();
  });
}

async function main(argv) {
  const o = parseArgs(argv);
  if (o.error) { console.error(o.error); return 2; }
  if (await portInUse(PORT)) { console.error(`Something already answers on port ${PORT}. Stop it first (a dev helper is never started beside another one).`); return 1; }
  const scratch = makeScratch('dev-helper');
  const home = path.join(scratch, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'projects'), { recursive: true });
  // the project's list of sections, read only, with every brain folder taken out and written into the scratch folder
  const sectionsFile = path.join(scratch, 'sections.json');
  let realText = '';
  try { realText = fs.readFileSync(path.join(ROOT, 'sections.json'), 'utf8'); } catch { /* no list: no sections */ }
  fs.writeFileSync(sectionsFile, sectionsWithoutBrains(realText));
  const child = childProcess.spawn(process.execPath, [path.join(ROOT, 'helper', 'server.js'), ...helperFlags({ ...o, sectionsFile })], {
    env: childEnv(home), windowsHide: true, stdio: 'inherit', // a short list of environment words and the scratch home, never all of Leon's
  });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  console.log(`Dev helper: http://projectbrain.localhost:${PORT}/ (pid ${child.pid}). Its home is a scratch folder; nothing real is touched.${o.realOnTop ? ' On top is REAL.' : ' On top is only recorded.'}`);
  console.log(`Scratch home: ${home}`);
  console.log('Sections: the list in sections.json with every brain folder taken out, so no client note is served (use a made-up brain for a hand check).');
  let ending = false;
  const end = async () => {
    if (ending) return;
    ending = true;
    const stopped = await stopRoute(home);
    const code = await Promise.race([exited, sleep(stopped ? 5000 : 500).then(() => 'late')]);
    if (code === 'late') { try { child.kill(); } catch { /* gone */ } await Promise.race([exited, sleep(2000)]); }
  };
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { end(); });
  const code = await exited;
  for (let i = 0; i < 5; i++) { try { removeScratch(scratch); break; } catch { await sleep(300); } }
  return typeof code === 'number' ? code : 1;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => process.exit(code));

module.exports = { PORT, parseArgs, helperFlags, sectionsWithoutBrains };
