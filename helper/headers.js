'use strict';
// The headers on every answer (architecture-v4, 3.9 and Appendix D; unit test U3). Pure: it builds header values only.
//
// Every answer carries nosniff, no-store, Cross-Origin-Resource-Policy same-origin, Origin-Agent-Cluster, a
// Permissions-Policy that switches every powerful feature off, and its own address's policy. No answer ever carries an
// Access-Control-* header: the helper never sends a CORS header (a test reads the source and another reads the answers).
const { pageOrigin } = require('./hosts');

const COOKIE_NAME = '__Host-pb-pass';
const COOKIE_MAX_AGE = 34560000; // 400 days: the most the browsers keep. Each visit refreshes it.

/** The powerful features switched off on every address. (Probes P1 to P6 showed Chrome and Edge 156 know all of them.) */
const FEATURES_OFF = Object.freeze([
  'accelerometer', 'autoplay', 'bluetooth', 'camera', 'clipboard-read', 'display-capture', 'encrypted-media', 'fullscreen',
  'gamepad', 'geolocation', 'gyroscope', 'hid', 'idle-detection', 'local-fonts', 'magnetometer', 'microphone', 'midi', 'payment',
  'picture-in-picture', 'publickey-credentials-get', 'screen-wake-lock', 'serial', 'usb', 'web-share', 'xr-spatial-tracking',
  'window-management',
]);

/**
 * The Permissions-Policy value (Integrator blocker 2). A frame gets a feature only if the parent's header allows it AND the
 * frame element's allow attribute grants it, so the page's header must name each brain's address for clipboard-write.
 * The HQ, placeholders, the Automations panel and every other answer get no clipboard at all. A brain's own address keeps clipboard-write=(self).
 */
function permissionsPolicy(kind, brainOrigins = []) {
  const parts = FEATURES_OFF.map((f) => `${f}=()`);
  if (kind === 'page') {
    const list = ['self', ...brainOrigins.map((o) => `"${o}"`)];
    parts.push(`clipboard-write=(${list.join(' ')})`);
  } else if (kind === 'brain') {
    parts.push('clipboard-write=(self)');
  } else {
    parts.push('clipboard-write=()');
  }
  return parts.join(', ');
}

/**
 * Acme Brain's own policy, character for character from Open Acme Brain.html (unit test U3 compares them while that file
 * exists). frame-ancestors is added by the helper and by nobody else.
 */
const BRAIN_POLICY_BASE = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";

/** The Content-Security-Policy of each kind of address (Appendix D.1). `sectionOrigins` are the frame addresses. */
function contentSecurityPolicy(kind, { port, sectionOrigins = [] }) {
  const page = pageOrigin(port);
  switch (kind) {
    case 'page':
      return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src ${sectionOrigins.join(' ')}; worker-src 'self'; manifest-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
    case 'hq':
      return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${page}`;
    case 'brain':
      return `${BRAIN_POLICY_BASE}; frame-ancestors ${page}`;
    case 'placeholder':
      return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${page}`;
    case 'automations': // the Automations panel (design-automations-panel 6.4): connect-src 'self' for its status stream only
      return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors ${page}`;
    default: // control routes and refusals: the plain page can show inside a frame
      return `default-src 'none'; frame-ancestors ${page}`;
  }
}

/** The pass cookie (Appendix D.3, form A, which probe P26 showed works in Chrome 156 and Edge 156). No Domain. */
function passCookie(pass) {
  return `${COOKIE_NAME}=${pass}; Max-Age=${COOKIE_MAX_AGE}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

const TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
});

/** The headers every answer carries, by address kind. `ctx` is { port, sectionOrigins, brainOrigins }. */
function commonHeaders(kind, ctx) {
  const h = {
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-origin',
    'origin-agent-cluster': '?1',
    'permissions-policy': permissionsPolicy(kind, ctx.brainOrigins || []),
    'content-security-policy': contentSecurityPolicy(kind, ctx),
    'referrer-policy': kind === 'page' ? 'origin' : 'no-referrer',
  };
  if (kind === 'page') h['cross-origin-opener-policy'] = 'same-origin';
  return h;
}

/** Headers for a file answer. `setPass` is true only for a page load of "/" (never for an API, file or section answer). */
function fileHeaders(kind, ext, ctx, { setPass = false, pass = '' } = {}) {
  const h = { ...commonHeaders(kind, ctx), 'content-type': TYPES[ext] || 'application/octet-stream' };
  if (setPass && kind === 'page') h['set-cookie'] = passCookie(pass);
  return h;
}

/** Headers for a JSON answer from the page's address. */
function jsonHeaders(kind, ctx) {
  return { ...commonHeaders(kind, ctx), 'content-type': 'application/json; charset=utf-8' };
}

/** Headers for an event stream (Integrator change 4): this exact type, no-store, headers sent at once. */
function streamHeaders(kind, ctx) {
  return { ...commonHeaders(kind, ctx), 'content-type': 'text/event-stream', connection: 'keep-alive' };
}

/** Headers for the plain page shown for a refused page load, and for control answers. */
function plainHeaders(ctx) {
  return { ...commonHeaders('control', ctx), 'content-type': 'text/html; charset=utf-8' };
}

/** Headers for an empty refusal. */
function emptyHeaders(ctx) {
  return { ...commonHeaders('control', ctx) };
}

module.exports = {
  COOKIE_NAME, COOKIE_MAX_AGE, FEATURES_OFF, BRAIN_POLICY_BASE, TYPES,
  permissionsPolicy, contentSecurityPolicy, passCookie, commonHeaders, fileHeaders, jsonHeaders, streamHeaders, plainHeaders, emptyHeaders,
};
