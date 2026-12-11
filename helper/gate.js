'use strict';
// The request gate (architecture-v4, 3.4, with integrator-v3 change 1 and the Phase 1 probes in docs/tester-probes-v2.md;
// unit test U5). Pure: no file, no network, no clock. Every request passes these steps in order; the first "no" ends it.
//
//   1. Method        GET and HEAD. POST only for On top and the control Stop. OPTIONS (a CORS preflight) and CONNECT are refused.
//   2. Request form  the request line must hold a path ("/..."); a full address (a proxy-style request) is refused.
//   3. Host          exactly one of the helper's own addresses (lower case, with the port). Defeats DNS rebinding.
//   4. Passes        the page's API needs the pass cookie; a section's address needs the frame key in its path.
//   5. Fetch Metadata  the browser's own Sec-Fetch-* headers, which a page cannot change.
//   6. Control       only on 127.0.0.1, and never when the request came from a web page.
//   7. Route by host the API only on the page's address; the live news and On top only on the HQ's address; the Automations panel's
//                    status stream only on its own address (GET, Site same-origin, Dest empty), which has no POST and no API (design 6.4).
//   8. Path rules    (paths.js, done by the server for file routes).
//
// The gate decides; it never touches a file. The log gets only the kind of address and a reason code (never the address).
const { lookupHost, pageOrigin, hostOf, HQ_NAME } = require('./hosts');
const { safeEqual } = require('./secret');
const { COOKIE_NAME } = require('./headers');

const KEY_PATH_RE = /^\/k\/([A-Za-z0-9_-]{43})(\/.*)?$/;
const API_ROUTES = Object.freeze({ '/api/session': 'api-session', '/api/sections': 'api-sections', '/api/events': 'api-events' });
const MAX_POST_BYTES = 4096;

/** Splits the raw request target into a path (still percent-encoded) and a query. Returns null for anything but "/...". */
function parseTarget(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl[0] !== '/' || rawUrl.startsWith('//')) return null;
  if (/[\u0000-\u001f\u007f\\#]/.test(rawUrl)) return null;
  const q = rawUrl.indexOf('?');
  return { pathname: q === -1 ? rawUrl : rawUrl.slice(0, q), search: q === -1 ? '' : rawUrl.slice(q) };
}

/** The pass cookie's value from a Cookie header, or null. */
function cookieValue(cookieHeader, name) {
  if (typeof cookieHeader !== 'string') return null;
  for (const piece of cookieHeader.split(';')) {
    const eq = piece.indexOf('=');
    if (eq === -1) continue;
    if (piece.slice(0, eq).trim() === name) return piece.slice(eq + 1).trim();
  }
  return null;
}

/** The three Fetch Metadata values (null when the browser sent none). */
function fetchMeta(h) {
  return { site: h['sec-fetch-site'] || null, mode: h['sec-fetch-mode'] || null, dest: h['sec-fetch-dest'] || null };
}

/**
 * Is this a load of the Project Brain page "/" that may be answered? (Probe P2.)
 *  A. a navigation (Mode navigate, Dest document or empty) from ANY site: a bookmark, a pinned tab, the desktop icon, a typed
 *     address, F5, a restored tab, or a link elsewhere. Dest empty is what the page keeper's pass-through sends. Only a
 *     worker at this address can make a request with Mode navigate and Dest empty, and a page's Request cannot be given
 *     Mode navigate.
 *  B. a same-origin request (only code at this address can send one) with Dest document or empty and Mode navigate,
 *     same-origin or cors: the page keeper refreshing its copy.
 */
function pageEntryAllowed({ site, mode, dest }) {
  const destOk = dest === 'document' || dest === 'empty';
  if (mode === 'navigate' && destOk) return true;
  if (site === 'same-origin' && destOk && (mode === 'navigate' || mode === 'same-origin' || mode === 'cors')) return true;
  return false;
}

/**
 * Decides one request. `req` is { method, url, headers } (header names lower case). `ctx` is
 * { port, hostTable, secrets: { pass, frameKey }, controlToken }.
 *
 * Returns { allow: false, status, reason, hostKind, plain, close? }, or
 *         { allow: true, hostKind, id, route, rel?, setPass? }
 * `plain` means: show the plain "opens only inside Project Brain" page (a refused page load); otherwise the answer is empty.
 * `rel` is the path after the frame key (or the page's own path) for the path rules.
 */
function decide(req, ctx) {
  const h = req.headers || {};
  const method = req.method;
  const host = lookupHost(ctx.hostTable, h.host);
  const hostKind = host ? host.kind : 'other';
  const meta = fetchMeta(h);
  const isNav = meta.dest === 'document' || meta.dest === 'iframe';
  const refuse = (status, reason, extra = {}) => {
    const { noPlain, ...rest } = extra;
    return { allow: false, status, reason, hostKind, plain: host !== null && isNav && !noPlain, ...rest };
  };

  // 1. method
  if (method === 'CONNECT') return refuse(403, 'method', { close: true, noPlain: true });
  if (method === 'OPTIONS') return refuse(403, 'preflight', { noPlain: true });
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return refuse(405, 'method', { noPlain: true });
  // 2. request form
  const target = parseTarget(req.url);
  if (!target) return refuse(403, 'form', { noPlain: true });
  // 3. host
  if (!host) return refuse(403, 'host', { noPlain: true });

  const isPost = method === 'POST';

  // ----- control routes (127.0.0.1) -----
  if (host.kind === 'control') {
    if (h.origin !== undefined || (meta.site !== null && meta.site !== 'none')) return refuse(403, 'control-web', { noPlain: true });
    if (target.pathname === '/control/health' && !isPost) return { allow: true, hostKind, id: host.id, route: 'control-health' };
    if (target.pathname === '/control/stop' && isPost) {
      if (typeof ctx.controlToken !== 'string' || !safeEqual(String(h['x-control-token'] || ''), ctx.controlToken)) return refuse(403, 'control-token', { noPlain: true });
      return { allow: true, hostKind, id: host.id, route: 'control-stop' };
    }
    return refuse(404, 'route', { noPlain: true });
  }

  // ----- the Project Brain page (the fixed link) -----
  if (host.kind === 'page') {
    if (isPost) return refuse(405, 'method', { noPlain: true });
    const p = target.pathname;
    if (p === '/' || p === '/index.html') {
      if (!pageEntryAllowed(meta)) return refuse(403, meta.site ? 'page-entry' : 'no-metadata');
      return { allow: true, hostKind, id: host.id, route: 'page-root', rel: '/index.html', setPass: true };
    }
    if (meta.site === null) return refuse(403, 'no-metadata');
    if (meta.site !== 'same-origin') return refuse(403, 'site');
    if (API_ROUTES[p]) {
      // the session and the sections need the header; the event stream cannot send one (EventSource has no way to), so it needs the cookie and Site same-origin only
      if (p !== '/api/events' && h['x-project-brain'] !== '1') return refuse(403, 'api-header', { noPlain: true });
      const pass = cookieValue(h.cookie, COOKIE_NAME);
      if (pass === null || !safeEqual(pass, ctx.secrets.pass)) return refuse(401, 'pass-missing', { noPlain: true });
      return { allow: true, hostKind, id: host.id, route: API_ROUTES[p] };
    }
    if (p.startsWith('/api/')) return refuse(404, 'route', { noPlain: true });
    return { allow: true, hostKind, id: host.id, route: 'page-file', rel: p === '/favicon.ico' ? '/icons/favicon.ico' : p };
  }

  // ----- the HQ, a brain or a placeholder: the frame key in the path, then Fetch Metadata -----
  const m = KEY_PATH_RE.exec(target.pathname);
  // no key, or a wrong one (a typed address, a stale link): a page load gets the plain "opens only inside Project Brain" page, not a
  // blank one (QA M5); anything else (a script, a picture, a fetch) gets an empty answer, as every refusal does
  if (!m || !safeEqual(m[1], ctx.secrets.frameKey)) return refuse(404, 'key');
  const rest = m[2] || '/';
  if (meta.site === null) return refuse(403, 'no-metadata');

  if (isPost) {
    // On top, from the HQ only (the Automations panel's address has no POST at all)
    if (host.kind !== 'hq' || rest !== '/on-top') return refuse(405, 'method', { noPlain: true });
    if (meta.site !== 'same-origin') return refuse(403, 'site', { noPlain: true });
    if (h.origin !== `http://${hostOf(HQ_NAME, ctx.port)}`) return refuse(403, 'origin', { noPlain: true });
    if (h['x-project-brain'] !== '1') return refuse(403, 'api-header', { noPlain: true });
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(String(h['content-type'] || ''))) return refuse(415, 'ctype', { noPlain: true });
    const len = Number(h['content-length']);
    if (!Number.isInteger(len) || len < 0 || len > MAX_POST_BYTES) return refuse(413, 'body-size', { noPlain: true });
    return { allow: true, hostKind, id: host.id, route: 'hq-ontop' };
  }

  if (meta.dest === 'iframe' || meta.dest === 'frame') {
    // a page of a section loading in its frame: the Project Brain page put it there (its Referer), or it is reloading itself
    const fromPage = h.referer === `${pageOrigin(ctx.port)}/`;
    if (!fromPage && meta.site !== 'same-origin') return refuse(403, 'referer');
  } else if (meta.dest === 'document') {
    return refuse(403, 'top-level'); // a section opens only inside the Project Brain page
  } else if (meta.site !== 'same-origin') {
    return refuse(403, 'site', { noPlain: true });
  }

  if (host.kind === 'hq' && rest === '/live') {
    if (meta.dest !== 'empty') return refuse(403, 'route-dest', { noPlain: true });
    return { allow: true, hostKind, id: host.id, route: 'hq-live' };
  }
  if (host.kind === 'automations' && rest === '/status') {
    // the panel's own EventSource: GET only (a HEAD opens no stream), from its own address, never a page load or a frame
    if (method !== 'GET') return refuse(405, 'method', { noPlain: true });
    if (meta.dest !== 'empty' || meta.site !== 'same-origin') return refuse(403, 'route-dest', { noPlain: true });
    return { allow: true, hostKind, id: host.id, route: 'automations-status' };
  }
  return { allow: true, hostKind, id: host.id, route: 'section-file', rel: rest };
}

module.exports = { MAX_POST_BYTES, KEY_PATH_RE, parseTarget, cookieValue, fetchMeta, pageEntryAllowed, decide };
