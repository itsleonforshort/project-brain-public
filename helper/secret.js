'use strict';
// The install secret, the pass and the frame key (architecture-v4, 3.4 step 4 and 3.10; unit test U23).
//
// The install secret is 32 random bytes, made once on the very first start and kept in
//   <home>\AppData\Local\ProjectBrain\install-secret
// It never leaves that file: not in the repo, the log, a link or an answer. The helper never overwrites it. Only
// tools/new-secret.js (Claude, with the helper stopped, rarely) replaces it. Both passes come from it, so they stay the same
// at every start and an open tab and a bookmark keep working after a restart.
//
//   pass      = HMAC-SHA256(secret, "pass"),   base64url   (travels only as the cookie)
//   frame key = HMAC-SHA256(secret, "frames"), base64url   (43 characters, in the frame addresses)
//
// This module is one of the three that may write files (U6). It only writes install-secret, and only if it is missing.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SECRET_BYTES = 32;

/** The helper's own folder. It comes from the home folder, so tests that give the helper a scratch home stay inside it. */
function dataDirFor(home = os.homedir()) {
  return path.join(home, 'AppData', 'Local', 'ProjectBrain');
}

class SecretError extends Error {
  constructor(message) { super(message); this.name = 'SecretError'; }
}

/**
 * Reads the install secret, or makes it if the file is not there. Returns { secret, made }.
 * A file that exists but is not 32 bytes is an error: the helper never replaces it.
 */
function loadOrCreateSecret(dataDir) {
  const file = path.join(dataDir, 'install-secret');
  if (fs.existsSync(file)) {
    const bytes = fs.readFileSync(file);
    if (bytes.length !== SECRET_BYTES) throw new SecretError('install-secret is not 32 bytes');
    return { secret: bytes, made: false };
  }
  fs.mkdirSync(dataDir, { recursive: true });
  const bytes = crypto.randomBytes(SECRET_BYTES);
  try {
    // 'wx' means: make the file only if it does not exist. If another copy made it a moment ago, read that one.
    fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
    return { secret: bytes, made: true };
  } catch (err) {
    if (err && err.code === 'EEXIST') return loadOrCreateSecret(dataDir);
    throw err;
  }
}

/** HMAC-SHA256 of a label, base64url (no padding): 43 characters. */
function derive(secret, label) {
  return crypto.createHmac('sha256', secret).update(label).digest('base64url');
}

/** The two passes made from the install secret. */
function makeSecrets(secret) {
  return Object.freeze({ pass: derive(secret, 'pass'), frameKey: derive(secret, 'frames') });
}

/** Compares two strings in constant time. Strings of different length are never equal (lengths are public: 43). */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  if (x.length !== y.length) return false;
  return crypto.timingSafeEqual(x, y);
}

module.exports = { SECRET_BYTES, SecretError, dataDirFor, loadOrCreateSecret, derive, makeSecrets, safeEqual };
