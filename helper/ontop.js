'use strict';
// On top (architecture-v4, 10.3; PRD criterion 83). A web page cannot keep a window above others, so the HQ's button asks the
// helper, and the helper asks the launcher: `ProjectBrain.exe --on-top on` (or `off`). The launcher takes the window in front
// (the one Leon has just clicked in) and, if its title starts with "Project Brain - ", sets it above other windows or back.
//
// In a normal browser this keeps the whole browser window on top, with its other tabs.
// The launcher is started with an argument list, never a command string. If the launcher is missing, or it finds no Project
// Brain window in front, the answer is { on: false, reason: 'no-window' } and the HQ's button stays OFF.
// With --test (tests only) nothing is done: the request is written to a scratch record instead.
const childProcess = require('node:child_process');
const fs = require('node:fs');

const TIMEOUT_MS = 4000;

/** Makes the On top function. `writeRecord(record)` is used only in test mode. */
function createOnTop({ launcherPath, testMode = false, writeRecord, log, spawn = childProcess.spawn, exists = fs.existsSync }) {
  function setOnTop(on) {
    const want = on === true;
    if (testMode) {
      try { if (writeRecord) writeRecord({ on: want, at: new Date().toISOString() }); } catch { /* the record is only for tests */ }
      return Promise.resolve({ on: want });
    }
    if (!exists(launcherPath)) {
      log.write('warn', 'on-top-failed', { reason: 'no-launcher' });
      return Promise.resolve({ on: false, reason: 'no-window' });
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (result, why) => {
        if (done) return;
        done = true;
        if (!result.on && want) log.write('warn', 'on-top-failed', { reason: why });
        resolve(result);
      };
      let child;
      try {
        child = spawn(launcherPath, ['--on-top', want ? 'on' : 'off'], { windowsHide: true, stdio: 'ignore' });
      } catch {
        finish({ on: false, reason: 'no-window' }, 'spawn');
        return;
      }
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ on: false, reason: 'no-window' }, 'timeout'); }, TIMEOUT_MS);
      child.on('error', () => { clearTimeout(timer); finish({ on: false, reason: 'no-window' }, 'spawn'); });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) finish({ on: want }, 'ok');
        else finish({ on: false, reason: 'no-window' }, 'no-window');
      });
    });
  }
  return { setOnTop };
}

module.exports = { TIMEOUT_MS, createOnTop };
