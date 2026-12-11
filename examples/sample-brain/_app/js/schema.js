/* Acme Brain - schema.js
 * The one place that knows the six regions, the note types and the folders.
 * Region colours (dark and light) and anchors live here and nowhere else. The WORDS (region names and hints, note
 * kind names) live in strings.js; they are read from there so there is one list of words.
 * Pure data and small functions. Works in the browser and in Node.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const isNode = typeof require === 'function' && typeof module === 'object' && module.exports;
  const T = isNode ? require('./strings.js') : ACB.T;

  const REGION_ORDER = ['frontal', 'parietal', 'temporal', 'occipital', 'cerebellum', 'stem'];

  /* Anchors: front of the brain is +Z, up is +Y (visual direction, section 4). */
  const REGIONS = {
    frontal: {
      key: 'frontal',
      label: T.regions.frontal.label,
      name: T.regions.frontal.name,
      holds: T.regions.frontal.holds,
      folders: ['Projects', 'Decisions'],
      dark: '#F5B861',
      light: '#B9741A',
      anchor: { x: 0, y: 30, z: 150 },
      radii: { x: 90, y: 70, z: 70 },
    },
    parietal: {
      key: 'parietal',
      label: T.regions.parietal.label,
      name: T.regions.parietal.name,
      holds: T.regions.parietal.holds,
      folders: ['Systems'],
      dark: '#4CC9E0',
      light: '#0E7C93',
      anchor: { x: 0, y: 85, z: -20 },
      radii: { x: 100, y: 55, z: 80 },
    },
    temporal: {
      key: 'temporal',
      label: T.regions.temporal.label,
      name: T.regions.temporal.name,
      holds: T.regions.temporal.holds,
      folders: ['People'],
      dark: '#FF7A9C',
      light: '#C23A63',
      anchor: { x: 130, y: -20, z: 30 }, // mirrored to -130 for half of the notes
      radii: { x: 60, y: 50, z: 80 },
    },
    occipital: {
      key: 'occipital',
      label: T.regions.occipital.label,
      name: T.regions.occipital.name,
      holds: T.regions.occipital.holds,
      folders: ['Sources'],
      dark: '#7BD88F',
      light: '#2F8F4A',
      anchor: { x: 0, y: 40, z: -150 },
      radii: { x: 80, y: 60, z: 55 },
    },
    cerebellum: {
      key: 'cerebellum',
      label: T.regions.cerebellum.label,
      name: T.regions.cerebellum.name,
      holds: T.regions.cerebellum.holds,
      folders: ['Log'],
      dark: '#C08CF0',
      light: '#7A47C2',
      anchor: { x: 0, y: -75, z: -130 },
      radii: { x: 70, y: 35, z: 50 },
    },
    stem: {
      key: 'stem',
      label: T.regions.stem.label,
      name: T.regions.stem.name,
      holds: T.regions.stem.holds,
      folders: ['Rules'],
      dark: '#C9D3E6',
      light: '#55627D',
      anchor: { x: 0, y: -110, z: -30 },
      radii: { x: 35, y: 70, z: 35 },
    },
  };

  /** Home sits at the top of the brain stem (visual direction, section 4). */
  const HOME_ANCHOR = { x: 0, y: -50, z: -30 };

  const FOLDER_REGION = {
    Rules: 'stem',
    Projects: 'frontal',
    Decisions: 'frontal',
    Systems: 'parietal',
    People: 'temporal',
    Sources: 'occipital',
    Log: 'cerebellum',
  };

  const STATUSES = ['active', 'built', 'waiting', 'planned', 'on-hold', 'done', 'archived'];

  /**
   * The folders for notes that have a lifecycle: a note in one of them must have a `status:` (the Orchestrator's decision D4,
   * 2026-11-04). In Rules, People, Sources, Log and at the top (Home) the status is optional.
   */
  const LIFECYCLE_FOLDERS = ['Projects', 'Decisions', 'Systems'];

  /** The status a new note of this kind starts with. A kind that is not in the list has none. */
  const DEFAULT_STATUS = { project: 'planned', decision: 'done', workflow: 'planned', credential: 'active', datatable: 'active', tool: 'active' };

  /* Note types: folder, region and whether the title starts with a date. The plain names (label, short) come from strings.js. */
  const TYPE_FACTS = {
    home: { folder: '', region: 'stem', datePrefix: false },
    rule: { folder: 'Rules', region: 'stem', datePrefix: false },
    project: { folder: 'Projects', region: 'frontal', datePrefix: false },
    decision: { folder: 'Decisions', region: 'frontal', datePrefix: true },
    workflow: { folder: 'Systems', region: 'parietal', datePrefix: false },
    credential: { folder: 'Systems', region: 'parietal', datePrefix: false },
    datatable: { folder: 'Systems', region: 'parietal', datePrefix: false },
    tool: { folder: 'Systems', region: 'parietal', datePrefix: false },
    person: { folder: 'People', region: 'temporal', datePrefix: false },
    team: { folder: 'People', region: 'temporal', datePrefix: false },
    org: { folder: 'People', region: 'temporal', datePrefix: false },
    source: { folder: 'Sources', region: 'occipital', datePrefix: false },
    incident: { folder: 'Log', region: 'cerebellum', datePrefix: true },
    daily: { folder: 'Log', region: 'cerebellum', datePrefix: true },
  };
  const TYPES = {};
  Object.keys(TYPE_FACTS).forEach((key) => {
    TYPES[key] = Object.assign({ key, label: T.types[key].label, short: T.types[key].short, defaultStatus: DEFAULT_STATUS[key] || '' }, TYPE_FACTS[key]);
  });

  /** Must a note of this kind have a status? True when the kind lives in a lifecycle folder. */
  function needsStatus(type) {
    return !!TYPES[type] && LIFECYCLE_FOLDERS.indexOf(TYPES[type].folder) >= 0;
  }

  /** Must a note at this path have a status? True when its top folder is a lifecycle folder. */
  function pathNeedsStatus(path) {
    const i = String(path).indexOf('/');
    return i > 0 && LIFECYCLE_FOLDERS.indexOf(String(path).slice(0, i)) >= 0;
  }

  /** The short plain name of a note kind for a chip ("Day log"). Unknown kinds are shown as they are written in the note. */
  function typeName(type) {
    const k = String(type || '');
    return TYPES[k] ? TYPES[k].short : k;
  }
  const TYPE_ORDER = [
    'project',
    'decision',
    'rule',
    'workflow',
    'credential',
    'datatable',
    'tool',
    'person',
    'team',
    'org',
    'source',
    'incident',
    'daily',
  ];

  function isRegion(k) {
    return Object.prototype.hasOwnProperty.call(REGIONS, k);
  }

  /** Region for a note path, from its top folder. Null if the folder says nothing. */
  function regionFromPath(path) {
    const i = path.indexOf('/');
    if (i < 0) return 'stem'; // a file in the root, such as Home.md
    return FOLDER_REGION[path.slice(0, i)] || null;
  }

  /** A guess at the type from the folder (used only when the note has no type). */
  function typeFromPath(path) {
    const i = path.indexOf('/');
    if (i < 0) return /^home\.md$/i.test(path) ? 'home' : null;
    switch (path.slice(0, i)) {
      case 'Rules':
        return 'rule';
      case 'Projects':
        return 'project';
      case 'Decisions':
        return 'decision';
      case 'Systems':
        return 'tool';
      case 'People':
        return 'person';
      case 'Sources':
        return 'source';
      case 'Log':
        return 'daily';
      default:
        return null;
    }
  }

  /** World position a note is pulled toward. Temporal notes split left and right by their id. */
  function anchorFor(regionKey, id, isHome, hashFn) {
    if (isHome) return HOME_ANCHOR;
    const r = REGIONS[regionKey] || REGIONS.stem;
    if (regionKey === 'temporal' && hashFn) {
      const left = parseInt(hashFn(id).slice(-1), 16) % 2 === 0;
      return { x: left ? -r.anchor.x : r.anchor.x, y: r.anchor.y, z: r.anchor.z };
    }
    return r.anchor;
  }

  /** The folder a note of this kind lives in, from its type. */
  function folderForType(type) {
    return TYPES[type] ? TYPES[type].folder : 'Systems';
  }
  function regionForType(type) {
    return TYPES[type] ? TYPES[type].region : 'stem';
  }

  const api = {
    REGION_ORDER,
    REGIONS,
    HOME_ANCHOR,
    FOLDER_REGION,
    STATUSES,
    LIFECYCLE_FOLDERS,
    DEFAULT_STATUS,
    needsStatus,
    pathNeedsStatus,
    TYPES,
    TYPE_ORDER,
    typeName,
    isRegion,
    regionFromPath,
    typeFromPath,
    anchorFor,
    folderForType,
    regionForType,
  };

  ACB.schema = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
