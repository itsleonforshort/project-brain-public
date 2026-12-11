/* Acme Brain - views/health.js
 * The Health page: broken links, notes nobody links to, missing information, old notes, links to archived
 * notes, duplicate titles, and the SECRET SCAN (key-like text in a note). Every row opens its note.
 * From the build's freshness list (auto-update design.md 9, design-v1.1.md B4 and C2): "Facts that do not match" (red, right
 * after the secret check, counted) and "Maybe out of date" (grey, just before Old notes, a reminder that is never counted).
 * The page only shows notes: nothing here changes one. Claude fixes what is found. "Check again" loads the copy again.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const P = ACB.views.parts;
  const app = () => ACB.app;
  const store = () => ACB.store;

  const SHOW = 12;
  const REMINDERS = new Set(['behind', 'stale']); // checks that are only a calm reminder (maybe out of date, old notes), never a problem

  function render(container) {
    const expanded = new Set();
    const cleared = []; // titles of the checks that found nothing
    const holder = h('div', { class: 'page-inner' });
    container.append(h('div', { class: 'page page-health' }, holder));

    /** A card with a heading, a count, a help line and rows. `rows` is an array of elements. */
    function section(key, title, help, rows, tone) {
      const n = rows.length;
      if (!n) {
        cleared.push(title);
        return null;
      }
      const open = expanded.has(key);
      const shown = open ? rows : rows.slice(0, SHOW);
      const card = h(
        'section',
        { class: 'card health-card tone-' + (tone || 'warn'), id: 'health-' + key },
        h(
          'header',
          { class: 'health-head' },
          h('h2', { class: 'health-title' }, title),
          h('span', { class: 'health-count mono' }, String(n))
        ),
        h('p', { class: 'card-note' }, help)
      );
      card.append(h('div', { class: 'rows' }, shown));
      if (n > SHOW) {
        card.append(
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              onClick: () => {
                if (open) expanded.delete(key);
                else expanded.add(key);
                draw();
              },
            },
            open ? T.health.showLess : T.health.showAll(n)
          )
        );
      }
      return card;
    }

    const lineSub = (line, text) => T.health.lineText(line) + (text ? ' ' + text : '');

    function draw() {
      const hh = store().health();
      const A = app();
      const scroll = holder.parentElement ? holder.parentElement.scrollTop : 0;
      ui.clear(holder);
      cleared.length = 0;

      const secretRows = [];
      hh.secrets.forEach((s) => {
        s.hits.forEach((hit) => {
          secretRows.push(
            P.noteRow(s.note, {
              sub: T.health.secretLine(hit.kind, hit.line),
              meta: h('span', { class: 'secret-mask mono', title: T.health.maskTip }, hit.masked),
            })
          );
        });
      });

      // a broken link: the row opens the note that holds the link (no Create button: Claude writes the missing note)
      const brokenRows = hh.broken.map((b) => P.noteRow(b.note, { sub: lineSub(b.line, T.health.wantsNote(b.target)) }));
      const orphanRows = hh.orphans.map((n) => P.noteRow(n, { sub: n.description || T.health.noDescription, meta: P.typeChip(n.type) }));
      const noOutRows = hh.noOutgoing.map((n) => P.noteRow(n, { sub: n.description || T.health.noDescription, meta: P.typeChip(n.type) }));
      const missingRows = hh.missing.map((m) => P.noteRow(m.note, { sub: T.health.missingList(m.problems, m.wrong), meta: P.typeChip(m.note.type) }));
      const mismatchRows = hh.mismatch.map((n) => P.noteRow(n, { sub: T.health.mismatchText(n.title, n.fileName) }));
      // old notes are a calm reminder, not a problem: plain grey date, no amber
      const staleRows = hh.stale.map((s) => P.noteRow(s.note, { meta: h('span', { class: 'row-date mono' }, U.agoText(s.days)) }));
      const archivedRows = hh.toArchived.map((x) => P.noteRow(x.note, { sub: lineSub(x.line, T.health.linksArchived(x.target.title)) }));
      // a fact that does not match: the row opens the note and says which line holds which old id
      const factRows = hh.facts.map((f) => P.noteRow(f.note, { sub: T.health.factLine(f.line, f.value, f.now, f.fact) }));
      // maybe out of date (a calm reminder): a note behind its status file, a link to a replaced file, or a folder that needs a
      // row or a status file. A folder row opens the registry note (Project Folders); without that note it is plain text.
      const behindRows = hh.behind.map((b) => {
        if (b.kind === 'behind') return P.noteRow(b.note, { sub: T.health.behindLine(b.newest, b.updated) });
        if (b.kind === 'replacedLink') {
          return P.noteRow(b.note, { sub: T.health.replacedLine(b.old, b.by, b.part), meta: h('span', { class: 'row-date mono' }, T.health.lineText(b.line)) });
        }
        const text = b.kind === 'newFolder' ? T.health.newFolderLine(b.folder) : T.health.noStateLine(b.folder);
        return b.note ? P.noteRow(b.note, { sub: text }) : h('div', { class: 'row' }, h('span', { class: 'row-main' }, h('span', { class: 'row-sub' }, text)));
      });
      const dupRows = hh.duplicates.map((d) => {
        const notes = d.ids.map((id) => store().get(id)).filter(Boolean);
        return h(
          'div',
          { class: 'row-group' },
          h('p', { class: 'row-group-text' }, T.health.duplicateText(d.kind, d.text)),
          notes.map((n) => P.noteRow(n, { sub: n.path }))
        );
      });

      // problemCount leaves old notes and "Maybe out of date" out (store.js), so "All good" shows when the only things found are
      // reminders. Facts that do not match are counted.
      const total = hh.problemCount;
      const counters = [
        [T.health.cSecrets, hh.secrets.length, 'danger', 'secrets'],
        [T.health.cFacts, hh.facts.length, 'danger', 'facts'], // right after the secret check, red like it
        [T.health.cBroken, hh.broken.length, 'warn', 'broken'],
        [T.health.cOrphans, hh.orphans.length, 'warn', 'orphans'],
        [T.health.cMissing, hh.missing.length, 'warn', 'missing'],
        [T.health.cMismatch, hh.mismatch.length, 'warn', 'mismatch'],
        [T.health.cDuplicates, hh.duplicates.length, 'warn', 'duplicates'],
        [T.health.cBehind, hh.behind.length, 'calm', 'behind'], // a reminder: grey, just before Old notes, never amber
        [T.health.cStale, hh.stale.length, 'calm', 'stale'], // a reminder: grey, last, never amber
      ].map(([label, n, tone, key]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'counter ' + (n ? 'tone-' + tone : 'tone-ok') + (REMINDERS.has(key) ? ' is-reminder' : ''),
            onClick: () => {
              const target = holder.querySelector('#health-' + key);
              if (target) target.scrollIntoView({ block: 'start', behavior: ACB.graphCommon.reducedMotion() ? 'auto' : 'smooth' });
            },
          },
          h('span', { class: 'counter-n mono' }, String(n)),
          h('span', { class: 'counter-l' }, label)
        )
      );

      ui.append(holder, [
        h(
          'header',
          { class: 'page-head' },
          h('div', null, h('h1', { class: 'page-title' }, T.health.title), h('p', { class: 'page-sub' }, T.health.sub(store().active().length))),
          // "Check again" loads the copy of the notes again (and says what it found)
          h('div', { class: 'page-actions' }, h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => A.refreshCopy({ announce: true }) }, ACB.icons.icon('refresh', 14), T.health.recheck))
        ),
        total === 0
          ? h('div', { class: 'allgood' }, ACB.icons.icon('check', 28), h('div', null, h('p', { class: 'allgood-title' }, T.health.allGoodTitle), h('p', { class: 'allgood-text' }, T.health.allGoodText)))
          : null,
        h('div', { class: 'counter-row counter-row-wide' }, counters),
        section('secrets', T.health.secretsTitle, T.health.secretsHelp, secretRows, 'danger'),
        section('facts', T.health.factsTitle, T.health.factsHelp, factRows, 'danger'), // right after the secret check
        section('broken', T.health.brokenTitle, T.health.brokenHelp, brokenRows),
        section('orphans', T.health.orphansTitle, T.health.orphansHelp, orphanRows),
        section('missing', T.health.missingTitle, T.health.missingHelp, missingRows),
        section('mismatch', T.health.mismatchTitle, T.health.mismatchHelp, mismatchRows),
        section('duplicates', T.health.duplicatesTitle, T.health.duplicatesHelp, dupRows),
        section('noOut', T.health.noOutTitle, T.health.noOutHelp, noOutRows, 'info'),
        section('toArchived', T.health.toArchivedTitle, T.health.toArchivedHelp, archivedRows, 'info'),
        section('behind', T.health.behindTitle, T.health.behindHelp, behindRows, 'calm'), // a reminder, just before Old notes
        section('stale',T.health.staleTitle, T.health.staleHelp, staleRows, 'calm'), // last, and calm: a reminder, not a problem
        cleared.length
          ? h(
              'section',
              { class: 'card health-clear' },
              P.sectionLabel(T.health.clearTitle, cleared.length),
              h('div', { class: 'clear-list' }, cleared.map((t) => h('span', { class: 'clear-chip' }, ACB.icons.icon('check', 13), t)))
            )
          : null,
      ]);
      if (holder.parentElement) holder.parentElement.scrollTop = scroll;
    }

    draw();
    return { update: draw };
  }

  ACB.views.health = { render };
})(window);
