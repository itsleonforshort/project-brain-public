'use strict';
// The addresses (architecture-v4, 3.3 and 3.5; unit test U4). Pure: no file, no network.
//
// Every section has its own web address on one port, so the browser keeps sections apart:
//   projectbrain.localhost   the Project Brain page (the fixed link): the bar and the frames
//   hq.localhost             the HQ (the office)
//   automations.localhost    the Automations side panel (phase 7), only while automations.json exists (design-automations-panel 6.4)
//   <id>.localhost           one brain, or a placeholder page for a section with no brain (or a broken one)
//   127.0.0.1                local programs only (the launcher's health and stop questions)
// Anything else is refused. Chrome and Edge send every *.localhost name to the PC itself.

const PAGE_NAME = 'projectbrain';
const HQ_NAME = 'hq';
const AUTOMATIONS_NAME = 'automations';
const BRAND = 'Project Brain';
const DEFAULT_PORT = 47800;

/**
 * Words that may never be a section id (they are addresses or folders of Project Brain itself). `automations` is the built-in
 * Automations row and its panel's address (phase 7: PRD criterion 93, design-automations-panel 3.2 and 6.4).
 */
const RESERVED_IDS = Object.freeze(['hq', 'projectbrain', 'shell', 'placeholder', 'app', 'www', 'api', 'control', 'k', 'localhost', 'test', 'automations']);

const hostOf = (name, port) => `${name}.localhost:${port}`;
const originOf = (name, port) => `http://${hostOf(name, port)}`;
const pageOrigin = (port) => originOf(PAGE_NAME, port);
/** The one fixed link Leon bookmarks. It holds no secret. */
const fixedLink = (port = DEFAULT_PORT) => `${pageOrigin(port)}/`;
const controlHost = (port) => `127.0.0.1:${port}`;

const wellFormed = (s) => String(s).toWellFormed();
const enc = (s) => encodeURIComponent(wellFormed(s));

/**
 * The table of addresses the helper answers. `sections` is the checked list from config.js:
 * [{ id, kind: 'brain' | 'placeholder', state }]. A brain that is not 'ok' is shown by the placeholder page instead. `automations` is
 * true only while automations.json exists (good or broken): only then is the Automations panel's address known (design 6.4).
 * Returns a Map from the exact Host header value to { kind, id }.
 */
function buildHostTable({ port, sections = [], automations = false }) {
  const table = new Map();
  table.set(hostOf(PAGE_NAME, port), { kind: 'page', id: PAGE_NAME });
  table.set(hostOf(HQ_NAME, port), { kind: 'hq', id: HQ_NAME });
  if (automations === true) table.set(hostOf(AUTOMATIONS_NAME, port), { kind: 'automations', id: AUTOMATIONS_NAME });
  for (const s of sections) {
    const kind = s.kind === 'brain' && s.state === 'ok' ? 'brain' : 'placeholder';
    table.set(hostOf(s.id, port), { kind, id: s.id });
  }
  table.set(controlHost(port), { kind: 'control', id: 'control' });
  return table;
}

/** Looks a Host header up. It must match exactly: lower case, with the port, no trailing dot. Returns null if unknown. */
function lookupHost(table, hostHeader) {
  if (typeof hostHeader !== 'string') return null;
  return table.get(hostHeader) || null;
}

/** The HQ's frame address. It carries the office's own start word mode=live (D23): the HQ starts in Live. */
function hqUrl({ port, frameKey }) {
  return `${originOf(HQ_NAME, port)}/k/${frameKey}/web.html?mode=live`;
}

/** The Automations panel's frame address: its page behind the frame key, with no words (the look reaches it by the page's notices). */
function automationsUrl({ port, frameKey }) {
  return `${originOf(AUTOMATIONS_NAME, port)}/k/${frameKey}/index.html`;
}

/** A placeholder's frame address (not built, or could not open). The page changes theme= to the look in use. */
function placeholderUrl({ port, frameKey, id, name, group, state }) {
  const words = [`state=${state === 'error' ? 'error' : 'notbuilt'}`, `name=${enc(String(name).slice(0, 60))}`];
  if (group) words.push(`group=${enc(String(group).slice(0, 20))}`);
  words.push('theme=dark');
  return `${originOf(id, port)}/k/${frameKey}/index.html?${words.join('&')}`;
}

/**
 * A brain's frame address (PRD criterion 31a). The file server ignores the words; Acme's framed mode reads them.
 *   http://acme.localhost:47800/k/<key>/Open%20Acme%20Brain.html?frame=1&brand=Project%20Brain&group=Clients
 *     &title=Acme%20Corp&theme=dark&shell=http%3A%2F%2Fprojectbrain.localhost%3A47800
 */
function brainUrl({ port, frameKey, id, name, group, page }) {
  const words = ['frame=1', `brand=${enc(BRAND)}`];
  if (group) words.push(`group=${enc(String(group).slice(0, 20))}`);
  words.push(`title=${enc(String(name).slice(0, 60))}`, 'theme=dark', `shell=${enc(pageOrigin(port))}`);
  return `${originOf(id, port)}/k/${frameKey}/${enc(page)}?${words.join('&')}`;
}

/**
 * The answer to /api/sections (architecture-v4, 3.5). HQ first. `config` is { configProblem, sections } from config.js.
 * Every `url` carries the frame key; the page adds the look (theme=) itself. `automations` is 'ok' or 'broken' while
 * automations.json exists, else null: then the built-in Automations row comes right after the HQ (design 6.4), with the state
 * 'ok', or 'error' for a broken file (its panel then says the list could not be read).
 */
function sectionsPayload({ config, port, frameKey, automations = null }) {
  const list = [{
    id: HQ_NAME, kind: 'hq', name: 'HQ', group: null, state: 'ok', origin: originOf(HQ_NAME, port), url: hqUrl({ port, frameKey }),
  }];
  if (automations === 'ok' || automations === 'broken') {
    list.push({
      id: AUTOMATIONS_NAME, kind: 'automations', name: 'Automations', group: null, state: automations === 'ok' ? 'ok' : 'error',
      origin: originOf(AUTOMATIONS_NAME, port), url: automationsUrl({ port, frameKey }),
    });
  }
  for (const s of config.sections) {
    const isBrain = s.kind === 'brain' && s.state === 'ok';
    const url = isBrain
      ? brainUrl({ port, frameKey, id: s.id, name: s.name, group: s.group, page: s.brain.page })
      : placeholderUrl({ port, frameKey, id: s.id, name: s.name, group: s.group, state: s.state === 'error' ? 'error' : 'notbuilt' });
    list.push({
      id: s.id, kind: isBrain ? 'brain' : 'placeholder', name: s.name, group: s.group || null, state: s.state,
      origin: originOf(s.id, port), url,
    });
  }
  return { version: 1, configProblem: config.configProblem || null, sections: list };
}

module.exports = {
  PAGE_NAME, HQ_NAME, AUTOMATIONS_NAME, BRAND, DEFAULT_PORT, RESERVED_IDS,
  hostOf, originOf, pageOrigin, fixedLink, controlHost, buildHostTable, lookupHost, hqUrl, automationsUrl, placeholderUrl, brainUrl, sectionsPayload,
};
