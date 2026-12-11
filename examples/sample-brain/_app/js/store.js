/* Acme Brain - store.js
 * The in-memory index of every note: titles, links, backlinks, ghost (missing) targets, tasks,
 * the "waiting for" board and the health checks. Pure: no DOM, no files.
 * The whole index is rebuilt from the note list on every change (about 300 notes: a few ms).
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const isNode = typeof require === 'function' && typeof module === 'object' && module.exports;
  const U = isNode ? require('./util.js') : ACB.util;
  const FM = isNode ? require('./frontmatter.js') : ACB.frontmatter;
  const P = isNode ? require('./parse.js') : ACB.parse;
  const SC = isNode ? require('./schema.js') : ACB.schema;
  const T = isNode ? require('./strings.js') : ACB.T;

  const STALE_DAYS = 30;
  const ARCHIVE_DIR = '_archived';
  /** The registry note of the project folders (auto-update design.md 4.1). A folder row on Health opens it. Matched by its
   *  path, the same as auto-update/lib.js REGISTRY_NOTE. */
  const REGISTRY_PATH = /^Sources\/Project Folders\.md$/;
  /** The status words a live note may have ("archived" is only ever set when Claude archives a note, and only in _archived/). */
  const STATUS_WORDS = SC.STATUSES.filter((s) => s !== 'archived');

  /* ---------- secret scan ---------- */

  /* Strict on purpose: a note that only NAMES a prefix ("keys start with sk-") must not trigger.
     The kind names are plain words from strings.js. */
  const SK_KIND = T.secretKinds.sk;
  const SECRET_PATTERNS = [
    { kind: T.secretKinds.jwt, re: /eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
    { kind: SK_KIND, re: /(^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g },
    { kind: T.secretKinds.supabase, re: /sb_secret_[A-Za-z0-9_-]{10,}/g },
    { kind: T.secretKinds.github, re: /gh[po]_[A-Za-z0-9]{20,}/g },
    { kind: T.secretKinds.bearer, re: /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g },
    { kind: T.secretKinds.aws, re: /AKIA[0-9A-Z]{16}/g },
  ];

  /** Hide all but the first 4 characters. The full text is never shown or logged. */
  function maskSecret(s) {
    return s.slice(0, 4) + '••••••••';
  }

  /** [{ kind, masked, line (1-based) }] for key-like text in `text`. */
  function scanSecrets(text) {
    const hits = [];
    if (!text) return hits;
    const starts = P.lineStartsOf(text);
    for (const { kind, re } of SECRET_PATTERNS) {
      const rx = new RegExp(re.source, 'g');
      let m;
      while ((m = rx.exec(text)) !== null) {
        let matched = m[0];
        let index = m.index;
        if (kind === SK_KIND && m[1]) {
          matched = matched.slice(m[1].length);
          index += m[1].length;
        }
        hits.push({ kind, masked: maskSecret(matched), line: P.lineOfOffset(starts, index) + 1 });
        if (m[0].length === 0) rx.lastIndex++;
      }
    }
    return hits;
  }

  /* ---------- building one note ---------- */

  const DATE_PREFIX = /^\d{4}-\d{2}-\d{2} /;

  function titleFor(fm, path) {
    const t = typeof fm.title === 'string' ? fm.title.trim() : '';
    if (t) return t;
    let name = U.stripMd(U.fileNameOf(path));
    if (path.startsWith(ARCHIVE_DIR + '/')) name = name.replace(DATE_PREFIX, '');
    return name;
  }

  function regionFor(fm, path) {
    if (typeof fm.region === 'string' && SC.isRegion(fm.region.trim().toLowerCase())) {
      return { region: fm.region.trim().toLowerCase(), guessed: false };
    }
    let r = null;
    if (path.startsWith(ARCHIVE_DIR + '/')) {
      const from = typeof fm.archived_from === 'string' ? fm.archived_from : '';
      r = from && from !== '(root)' ? SC.regionFromPath(from + '/x') : 'stem';
    } else {
      r = SC.regionFromPath(path);
    }
    return { region: r || 'stem', guessed: true };
  }

  /** Cache of the slow part (parsing), keyed by path and content fingerprint. */
  const parseCache = new Map();

  function parseBody(path, text) {
    const fp = U.fingerprint(text);
    const hit = parseCache.get(path);
    if (hit && hit.fp === fp) return hit.parsed;
    const fmInfo = FM.parse(text);
    const masked = P.maskCode(text);
    const parsed = {
      fmInfo,
      links: P.extractLinks(text, fmInfo.bodyStart, masked),
      tasks: P.extractTasks(text, fmInfo.bodyStart, masked),
      headings: P.extractHeadings(text, fmInfo.bodyStart, masked),
    };
    parseCache.set(path, { fp, parsed });
    return parsed;
  }

  /**
   * Build the note record from { path, content, lastModified, size }.
   * `content` is the file text; a leading byte-order mark is split off and remembered.
   */
  function makeNote(raw) {
    const path = raw.path;
    const split = U.stripBom(raw.content || '');
    const content = split.text;
    const eol = U.detectEol(content);
    const text = U.toLF(content);
    const parsed = parseBody(path, text);
    const fm = parsed.fmInfo.fm;
    const archived = path.startsWith(ARCHIVE_DIR + '/');
    const fileName = U.stripMd(U.fileNameOf(path));
    const reg = regionFor(fm, path);
    const type = typeof fm.type === 'string' && fm.type.trim() ? fm.type.trim().toLowerCase() : SC.typeFromPath(path);
    const tags = FM.asTags(fm.tags);
    const aliases = FM.asAliases(fm.aliases);
    const title = titleFor(fm, path);
    const updatedRaw = fm.updated == null ? '' : String(fm.updated).trim();
    // The date at the start of the value is the note's date (Old notes and the "updated" chip use it). Text after the date
    // ("2026-11-04 moved", "2026-11-04T10:00") keeps the date but is listed by Health as a problem. No real date at the start: none.
    const dateAtStart = (/^(\d{4}-\d{2}-\d{2})/.exec(updatedRaw) || [])[1] || '';
    const updated = U.isRealDate(dateAtStart) ? dateAtStart : '';
    const updatedExtra = !!updated && updatedRaw !== updated;
    const statusAsWritten = fm.status == null ? '' : typeof fm.status === 'string' ? fm.status.trim() : String(fm.status);
    const description = typeof fm.description === 'string' ? fm.description.trim() : '';
    const bodyStart = parsed.fmInfo.bodyStart;
    const note = {
      id: path,
      path,
      folder: U.dirOf(path),
      fileName,
      title,
      fm,
      hasFm: parsed.fmInfo.has,
      bodyStart,
      content,
      text,
      eol,
      bom: split.bom,
      lastModified: raw.lastModified || 0,
      size: raw.size == null ? content.length : raw.size,
      baseHash: U.fingerprint(content),
      archived,
      region: reg.region,
      regionGuessed: reg.guessed,
      type: type || '',
      typeGuessed: !(typeof fm.type === 'string' && fm.type.trim()),
      status: typeof fm.status === 'string' ? fm.status.trim().toLowerCase() : '',
      statusAsWritten, // the status exactly as written (spaces at the ends ignored): Health compares this, letter case counts
      tags,
      aliases,
      updated,
      updatedExtra,
      description,
      headings: parsed.headings,
      tasks: parsed.tasks,
      // copies, because resolving a link writes into it
      links: parsed.links.map((l) => Object.assign({ resolvedId: null, via: null }, l)),
      lower: (title + '\n' + description + '\n' + tags.join(' ') + '\n' + text.slice(bodyStart)).toLowerCase(),
    };
    return note;
  }

  /* ---------- the store ---------- */

  function createStore() {
    const S = {
      notes: new Map(), // id -> note
      titleIndex: new Map(), // normTitle -> id
      fileIndex: new Map(),
      aliasIndex: new Map(),
      backlinkMap: new Map(), // id -> [{ id, line }]
      ghosts: new Map(), // normTitle -> { key, title, fromIds:Set }
      degree: new Map(),
      duplicates: [],
      version: 0,
    };
    let healthMemo = null;
    let freshness = []; // what the build worked out for Health (brain-data.js `freshness`, checked by snapshot.readFreshness)

    function resolveTarget(target) {
      const key = U.normTitle(P.cleanTarget(target));
      if (!key) return null;
      if (S.titleIndex.has(key)) return { id: S.titleIndex.get(key), via: 'title' };
      if (S.fileIndex.has(key)) return { id: S.fileIndex.get(key), via: 'file' };
      if (S.aliasIndex.has(key)) return { id: S.aliasIndex.get(key), via: 'alias' };
      return null;
    }

    function rebuildIndexes() {
      S.titleIndex = new Map();
      S.fileIndex = new Map();
      S.aliasIndex = new Map();
      S.backlinkMap = new Map();
      S.ghosts = new Map();
      S.degree = new Map();
      S.duplicates = [];
      healthMemo = null;

      const all = Array.from(S.notes.values()).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      // Among live notes with the same title, the one whose file name IS its title owns the title. A note whose file name differs from
      // its title (for example a leftover copy) comes after it, so a link never opens it. Live notes come before archived ones.
      const nameIsTitle = (n) => (U.normTitle(n.fileName) === U.normTitle(n.title) ? 0 : 1);
      const active = all.filter((n) => !n.archived).sort((a, b) => nameIsTitle(a) - nameIsTitle(b)); // (the sort keeps the order by path inside each group)
      const archived = all.filter((n) => n.archived);

      const addAll = (list, isArchived) => {
        for (const n of list) {
          const t = U.normTitle(n.title);
          if (S.titleIndex.has(t)) {
            if (!isArchived) S.duplicates.push({ kind: 'title', text: n.title, ids: [S.titleIndex.get(t), n.id] });
          } else S.titleIndex.set(t, n.id);
          const f = U.normTitle(n.fileName);
          if (!S.fileIndex.has(f)) S.fileIndex.set(f, n.id);
        }
      };
      addAll(active, false);
      addAll(archived, true);
      for (const n of all) {
        for (const a of n.aliases) {
          const key = U.normTitle(a);
          if (!key || key === U.normTitle(n.title)) continue;
          if (S.titleIndex.has(key) || (S.aliasIndex.has(key) && S.aliasIndex.get(key) !== n.id)) {
            if (!n.archived) {
              S.duplicates.push({ kind: 'alias', text: a, ids: [S.titleIndex.get(key) || S.aliasIndex.get(key), n.id] });
            }
          } else S.aliasIndex.set(key, n.id);
        }
      }

      // resolve links, backlinks, ghosts
      const neighbours = new Map();
      const link = (a, b) => {
        if (!neighbours.has(a)) neighbours.set(a, new Set());
        neighbours.get(a).add(b);
      };
      for (const n of all) {
        for (const l of n.links) {
          const r = resolveTarget(l.target);
          if (r) {
            l.resolvedId = r.id;
            l.via = r.via;
            if (r.id !== n.id) {
              if (!S.backlinkMap.has(r.id)) S.backlinkMap.set(r.id, []);
              S.backlinkMap.get(r.id).push({ id: n.id, line: l.line });
              const target = S.notes.get(r.id);
              if (!n.archived && !target.archived) {
                link(n.id, r.id);
                link(r.id, n.id);
              } else if (n.archived || target.archived) {
                // archived notes keep their own link counts, but do not change the active notes' sizes
                link('~' + n.id, r.id);
                link('~' + r.id, n.id);
              }
            }
          } else {
            l.resolvedId = null;
            l.via = null;
            if (!n.archived) {
              const key = U.normTitle(P.cleanTarget(l.target));
              if (key) {
                let g = S.ghosts.get(key);
                if (!g) {
                  g = { key, title: P.cleanTarget(l.target), fromIds: new Set() };
                  S.ghosts.set(key, g);
                }
                g.fromIds.add(n.id);
              }
            }
          }
        }
      }
      for (const n of all) {
        if (n.archived) {
          const set = new Set();
          (neighbours.get('~' + n.id) || new Set()).forEach((x) => set.add(x));
          S.degree.set(n.id, set.size);
        } else {
          S.degree.set(n.id, (neighbours.get(n.id) || new Set()).size);
        }
      }
      S.version += 1;
    }

    /** Replace everything. `list` is [{ path, content, lastModified, size }]. */
    S.load = function (list) {
      S.notes = new Map();
      const seen = new Set();
      for (const raw of list) {
        if (!raw || typeof raw.path !== 'string') continue;
        seen.add(raw.path);
        try {
          S.notes.set(raw.path, makeNote(raw));
        } catch (e) {
          // a note that cannot be read must never stop the others
          S.notes.set(raw.path, makeNote({ path: raw.path, content: '', lastModified: raw.lastModified }));
        }
      }
      for (const k of Array.from(parseCache.keys())) if (!seen.has(k)) parseCache.delete(k);
      rebuildIndexes();
      return S;
    };

    /**
     * The freshness list of the copy (auto-update design.md section 9, design-v1.1.md B4 and C2), as snapshot.readData gives it:
     * items of the kinds behind, newFolder, noState, fact and replacedLink. Health works out its rows from it and the notes.
     * Anything that is not a list counts as an empty list.
     */
    S.setFreshness = function (list) {
      freshness = Array.isArray(list) ? list.filter((x) => x && typeof x === 'object' && typeof x.kind === 'string') : [];
      healthMemo = null;
      return S;
    };

    S.get = (id) => S.notes.get(id) || null;
    S.all = () => Array.from(S.notes.values());
    S.active = () => S.all().filter((n) => !n.archived);
    S.archivedList = () => S.all().filter((n) => n.archived); // every note in _archived/
    S.resolve = resolveTarget;
    S.noteByTitle = (title) => {
      const r = resolveTarget(title);
      return r ? S.notes.get(r.id) : null;
    };
    S.titleTaken = (title, exceptId) => {
      const k = U.normTitle(title);
      const id = S.titleIndex.get(k) || S.aliasIndex.get(k) || S.fileIndex.get(k);
      if (!id || id === exceptId) return null;
      const n = S.notes.get(id);
      return n && !n.archived ? n : null;
    };
    S.degreeOf = (id) => S.degree.get(id) || 0;

    /** Notes that link to `id`, one row per note: [{ note, lines: [line numbers] }], by title. */
    S.backlinksOf = function (id) {
      const byNote = new Map();
      for (const b of S.backlinkMap.get(id) || []) {
        const n = S.notes.get(b.id);
        if (!n) continue;
        let row = byNote.get(b.id);
        if (!row) {
          row = { note: n, lines: [] };
          byNote.set(b.id, row);
        }
        row.lines.push(b.line);
      }
      return Array.from(byNote.values()).sort((a, b) => a.note.title.localeCompare(b.note.title));
    };

    /** One row per unique link target: [{ target, note|null, count, via, line }]. */
    S.outgoingOf = function (id) {
      const n = S.notes.get(id);
      if (!n) return [];
      const rows = new Map();
      for (const l of n.links) {
        const key = l.resolvedId ? 'id:' + l.resolvedId : 'missing:' + U.normTitle(P.cleanTarget(l.target));
        let row = rows.get(key);
        if (!row) {
          row = { target: P.cleanTarget(l.target), note: l.resolvedId ? S.notes.get(l.resolvedId) : null, count: 0, via: l.via, line: l.line };
          rows.set(key, row);
        }
        row.count += 1;
      }
      return Array.from(rows.values()).filter((r) => !r.note || r.note.id !== id);
    };

    /** The words of the line a link sits on, as clean text ([[Dana]] becomes Dana, bold marks and table pipes gone). */
    S.lineText = function (id, line) {
      const n = S.notes.get(id);
      if (!n) return '';
      const t = n.text.split('\n')[line - 1] || '';
      return P.plainText(t).slice(0, 160);
    };

    S.regionCounts = function () {
      const out = {};
      SC.REGION_ORDER.forEach((k) => (out[k] = { count: 0, latest: '' }));
      for (const n of S.notes.values()) {
        if (n.archived) continue;
        const o = out[n.region] || out.stem;
        o.count += 1;
        if (n.updated > o.latest) o.latest = n.updated;
      }
      return out;
    };

    S.recent = function (limit) {
      return S.active()
        .slice()
        .sort((a, b) => (b.updated > a.updated ? 1 : b.updated < a.updated ? -1 : b.lastModified - a.lastModified) || a.title.localeCompare(b.title))
        .slice(0, limit || 10);
    };

    /**
     * Open "- [ ]" tasks grouped by project.
     * A task in a project note belongs to that project. Otherwise the first [[link]] in the task line
     * that points at a project. Otherwise the note it is written in.
     * Returns [{ note, open: [{ note, task }], done }] with projects first, sorted by title.
     */
    S.tasksBoard = function () {
      const groups = new Map();
      const grp = (note) => {
        if (!groups.has(note.id)) groups.set(note.id, { note, open: [], done: 0 });
        return groups.get(note.id);
      };
      for (const n of S.notes.values()) {
        if (n.archived) continue;
        for (const t of n.tasks) {
          let owner = n;
          if (n.type !== 'project') {
            for (const target of t.linkTargets) {
              const r = resolveTarget(target);
              const cand = r ? S.notes.get(r.id) : null;
              if (cand && cand.type === 'project' && !cand.archived) {
                owner = cand;
                break;
              }
            }
          }
          const g = grp(owner);
          if (t.done) g.done += 1;
          else g.open.push({ note: n, task: t });
        }
      }
      return Array.from(groups.values()).sort((a, b) => {
        const pa = a.note.type === 'project' ? 0 : 1;
        const pb = b.note.type === 'project' ? 0 : 1;
        return pa - pb || a.note.title.localeCompare(b.note.title);
      });
    };

    /* ----- health ----- */

    /**
     * The Health rows that come from the freshness list (auto-update design.md 9, design-v1.1.md A4, B4 and C2). Only live notes
     * count: an item whose note is gone or archived is left out.
     *  - h.behind, "Maybe out of date" (a calm reminder): first the notes whose own real `updated` date is earlier than `newest`
     *    (the newest Key facts Since date or Leon decision in their STATE.md), newest first. The page compares, so a note updated
     *    after the build drops off at once; an equal or later date, or no real date, is not behind. Then the links to a replaced
     *    file, then the folders that have no row in the registry note or no status file (these rows open the registry note).
     *    Rows: { kind: 'behind', note, newest, updated, source } | { kind: 'replacedLink', note, line, old, by, part } |
     *    { kind: 'newFolder' or 'noState', folder, note: the registry note, or null when it is not there }.
     *  - h.facts, "Facts that do not match" (a problem): { note, rule, line, value, now, fact, source }, by path and line.
     */
    function freshnessRows(h) {
      const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
      const live = (p) => {
        const n = typeof p === 'string' ? S.notes.get(p) : null;
        return n && !n.archived ? n : null;
      };
      let registry = null;
      for (const n of S.notes.values()) if (!n.archived && REGISTRY_PATH.test(n.path)) registry = n;
      const behind = [];
      const replaced = [];
      const folders = [];
      for (const f of freshness) {
        const n = live(f.note);
        if (f.kind === 'behind') {
          if (n && n.updated && typeof f.newest === 'string' && n.updated < f.newest) {
            behind.push({ kind: 'behind', note: n, newest: f.newest, updated: n.updated, source: f.source || '' });
          }
        } else if (f.kind === 'replacedLink') {
          if (n) replaced.push({ kind: 'replacedLink', note: n, line: f.line, old: f.old, by: f.by, part: f.part == null ? null : f.part });
        } else if (f.kind === 'newFolder' || f.kind === 'noState') {
          folders.push({ kind: f.kind, folder: f.folder, note: registry });
        } else if (f.kind === 'fact') {
          if (n) h.facts.push({ note: n, rule: f.rule, line: f.line, value: f.value, now: f.now || '', fact: f.fact || '', source: f.source || '' });
        }
      }
      behind.sort((a, b) => cmp(b.newest, a.newest) || cmp(a.note.path, b.note.path));
      replaced.sort((a, b) => cmp(a.note.path, b.note.path) || a.line - b.line);
      folders.sort((a, b) => cmp(a.kind, b.kind) || cmp(a.folder, b.folder));
      h.behind = behind.concat(replaced, folders);
      h.facts.sort((a, b) => cmp(a.note.path, b.note.path) || a.line - b.line);
    }

    S.health = function () {
      // the answer depends on the notes AND on today's date (how old a note is), so it is remembered per version and per day
      const today = U.todayLocal();
      if (healthMemo && healthMemo.version === S.version && healthMemo.day === today) return healthMemo;
      const active = S.active();
      const h = {
        version: S.version,
        day: today,
        broken: [],
        orphans: [],
        noOutgoing: [],
        missing: [],
        mismatch: [],
        stale: [],
        behind: [],
        facts: [],
        toArchived: [],
        duplicates: S.duplicates.slice(),
        secrets: [],
        archivedCount: 0,
      };
      for (const n of S.notes.values()) {
        const hits = scanSecrets(n.text);
        if (hits.length) h.secrets.push({ note: n, hits });
        if (n.archived) h.archivedCount += 1; // every note in _archived/ counts
      }
      for (const n of active) {
        for (const l of n.links) {
          if (!l.resolvedId) h.broken.push({ note: n, line: l.line, target: P.cleanTarget(l.target) });
          else {
            const t = S.notes.get(l.resolvedId);
            if (t && t.archived) h.toArchived.push({ note: n, line: l.line, target: t });
          }
        }
        const isHome = n.type === 'home' || n.path.toLowerCase() === 'home.md';
        if (!isHome && S.degreeOf(n.id) === 0 && !(S.backlinkMap.get(n.id) || []).length) h.orphans.push(n);
        if (!isHome && n.links.filter((l) => l.resolvedId !== n.id).length === 0) h.noOutgoing.push(n);
        const problems = []; // what is missing
        const wrong = []; // what is there but wrong: [{ kind: 'status', word } | { kind: 'date' }]
        if (!n.hasFm) problems.push('no frontmatter');
        else {
          if (!n.description) problems.push('description');
          if (typeof n.fm.region !== 'string' || !SC.isRegion(n.fm.region.trim().toLowerCase())) problems.push('region');
          if (typeof n.fm.type !== 'string' || !n.fm.type.trim()) problems.push('type');
          if (!n.updated) problems.push('updated'); // no real date: missing information, not an "old note"
          if (SC.pathNeedsStatus(n.path) && !n.status) problems.push('status'); // required in Projects, Decisions and Systems
          // the same rules as test T36 (architecture v3, 12.3): a status word that is not one of the six, in every folder ("archived"
          // is wrong outside _archived/), compared as written; and extra text after the date (the date itself still counts)
          if (n.statusAsWritten && STATUS_WORDS.indexOf(n.statusAsWritten) < 0) wrong.push({ kind: 'status', word: n.statusAsWritten });
          if (n.updatedExtra) wrong.push({ kind: 'date' });
        }
        if (problems.length || wrong.length) h.missing.push({ note: n, problems, wrong });
        if (n.title !== n.fileName) h.mismatch.push(n);
        const days = U.daysSince(n.updated);
        if (days != null && days > STALE_DAYS) h.stale.push({ note: n, days }); // 31 days is old, 30 is not; no date is "missing", not old
      }
      h.stale.sort((a, b) => b.days - a.days);
      freshnessRows(h);
      // The things that need action. Old notes (h.stale) and "Maybe out of date" (h.behind) are NOT in this count: Leon's
      // decision is that an old note is not a problem, only a calm reminder on the Health page. So the Health badge, the Home
      // card and "All good" ignore them. A fact that does not match (h.facts) is a problem and counts (design-v1.1 C2).
      // (Links to nothing and links to archived notes are information only, and were never counted either.)
      h.problemCount =
        h.broken.length + h.orphans.length + h.missing.length + h.secrets.length + h.mismatch.length + h.duplicates.length + h.facts.length;
      h.reminderCount = h.stale.length + h.behind.length;
      healthMemo = h;
      return h;
    };

    /** The notes as the copy file (brain-data.js) wants them. */
    S.snapshotRecords = function () {
      return S.all()
        .map((n) => ({ path: n.path, title: n.title, content: n.content, lastModified: n.lastModified }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    };

    return S;
  }

  const api = {
    createStore,
    makeNote,
    scanSecrets,
    maskSecret,
    SECRET_PATTERNS,
    titleFor,
    STALE_DAYS,
    ARCHIVE_DIR,
  };

  ACB.storeLib = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
