/* Acme Brain - views/home.js
 * The Home dashboard: how many notes sit in each region, what changed lately, everything that is still
 * waiting (grouped by project), the projects with their status, a short health check, and the front page note.
 * Under the title: one line that says the page only shows notes, and the date of the notes it shows. No New note button.
 */
(function (root) {
  'use strict';
  const ACB = (root.ACB = root.ACB || {});
  const U = ACB.util;
  const SC = ACB.schema;
  const ui = ACB.ui;
  const h = ui.h;
  const T = ACB.T;
  const P = ACB.views.parts;
  const app = () => ACB.app;
  const store = () => ACB.store;

  const STATUS_ORDER = ['active', 'waiting', 'planned', 'built', 'on-hold', 'done', ''];

  function render(container) {
    const board = ACB.views.board({ limit: 5 });
    const holders = {};

    function regionCards() {
      const counts = store().regionCounts();
      const total = Object.keys(counts).reduce((n, k) => n + counts[k].count, 0) || 1;
      return SC.REGION_ORDER.map((key) => {
        const r = SC.REGIONS[key];
        const c = counts[key];
        return h(
          'button',
          { type: 'button', class: 'region-card reg-' + key, title: T.home.regionTip(r.label), onClick: () => app().showRegionOnMap(key) },
          h('span', { class: 'rc-top' }, h('span', { class: 'rc-count mono' }, String(c.count))),
          h('span', { class: 'rc-name' }, r.label),
          h('span', { class: 'rc-holds' }, r.holds),
          h('span', { class: 'rc-bar', 'aria-hidden': 'true' }, h('i', { style: { width: Math.max(2, Math.round((c.count / total) * 100)) + '%' } })),
          h('span', { class: 'rc-latest mono' }, c.latest ? T.home.lastChange(U.agoText(U.daysSince(c.latest))) : T.home.noDate)
        );
      });
    }

    function recentCard() {
      const rows = store()
        .recent(10)
        .map((n) => P.noteRow(n, { meta: h('span', { class: 'row-date mono' }, n.updated ? U.agoText(U.daysSince(n.updated)) : T.home.noDate) }));
      return h('section', { class: 'card' }, P.sectionLabel(T.home.recent), h('div', { class: 'rows' }, rows));
    }

    function projectsCard() {
      const projects = store()
        .active()
        .filter((n) => n.type === 'project')
        .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.title.localeCompare(b.title));
      const list = h('div', { class: 'project-list' });
      projects.forEach((n) => {
        list.append(
          h(
            'a',
            { class: 'project-item', href: app().hrefFor(n) },
            h('span', { class: 'project-top' }, P.dot(n.region), h('span', { class: 'row-title' }, n.title), P.statusChip(n.status || T.home.noStatus)),
            n.description ? h('span', { class: 'project-desc' }, n.description) : null
          )
        );
      });
      if (!projects.length) list.append(h('p', { class: 'panel-empty' }, T.home.noProjects));
      return h('section', { class: 'card' }, P.sectionLabel(T.home.projects, projects.length), list);
    }

    function healthCard() {
      const hh = store().health();
      const A = app();
      const counter = (label, n, tone) =>
        h(
          'button',
          { type: 'button', class: 'counter' + (n ? ' tone-' + tone : ' tone-ok'), onClick: () => A.go({ page: 'health' }), title: T.home.healthTip },
          h('span', { class: 'counter-n mono' }, String(n)),
          h('span', { class: 'counter-l' }, label)
        );
      const secret = hh.secrets.length
        ? h('span', { class: 'secret-chip is-bad', role: 'alert' }, ACB.icons.icon('shield', 14), T.home.secretsFound(hh.secrets.length))
        : h('span', { class: 'secret-chip is-ok' }, ACB.icons.icon('check', 14), T.home.noSecrets);
      return h(
        'section',
        { class: 'card card-health' },
        P.sectionLabel(T.home.health),
        h(
          'div',
          { class: 'counter-row' },
          counter(T.home.brokenLinks, hh.broken.length, 'warn'),
          counter(T.home.orphans, hh.orphans.length, 'warn'),
          counter(T.home.missingInfo, hh.missing.length, 'warn'),
          // (old notes are not shown here: they are only a calm reminder on the Health page, not a problem)
          secret
        )
      );
    }

    function frontCard() {
      const home = store().all().find((n) => !n.archived && (n.type === 'home' || n.path.toLowerCase() === 'home.md'));
      if (!home) return null;
      const md = h('div', { class: 'md' });
      md.innerHTML = ACB.markdown.render(ACB.markdown.stripLeadingTitle(home.text.slice(home.bodyStart), home.title)).html; // sanitised in markdown.js
      // task boxes only show done or not done (as in the reader): the tip says whom to ask
      md.querySelectorAll('.task-box').forEach((b) => {
        b.title = T.reader.taskTip;
      });
      return h(
        'section',
        { class: 'card card-front' },
        h(
          'div',
          { class: 'card-head' },
          P.sectionLabel(T.home.front),
          h('span', { class: 'spacer' }),
          h('a', { class: 'btn btn-secondary btn-sm', href: app().hrefFor(home) }, T.home.openFront)
        ),
        h('p', { class: 'card-note' }, T.home.frontNote),
        md
      );
    }

    function draw() {
      const notes = store().active();
      const links = (() => {
        let n = 0;
        notes.forEach((x) => (n += store().degreeOf(x.id)));
        return Math.round(n / 2);
      })();
      const latest = notes.reduce((m, n) => (n.updated > m ? n.updated : m), '');
      const when = app().copyWhen(); // when the copy of the notes was made ('' when it is not known)
      ui.clear(holders.inner);
      ui.append(holders.inner, [
        h(
          'header',
          { class: 'page-head' },
          h(
            'div',
            null,
            h('h1', { class: 'page-title' }, T.home.title),
            h('p', { class: 'page-sub' }, T.home.summary(notes.length, links, latest ? U.agoText(U.daysSince(latest)) : T.home.noDate)),
            h('p', { class: 'page-note' }, T.home.howTo),
            when ? h('p', { class: 'page-note' }, T.home.asOf(when)) : null
          )
        ),
        h('div', { class: 'region-cards' }, regionCards()),
        h(
          'div',
          { class: 'home-grid' },
          h('div', { class: 'home-main' }, h('section', { class: 'card' }, P.sectionLabel(T.home.waiting), h('p', { class: 'card-note' }, T.home.waitingNote), board.el)),
          h('div', { class: 'home-side' }, recentCard(), projectsCard())
        ),
        healthCard(),
        frontCard(),
      ]);
      board.update();
    }

    holders.inner = h('div', { class: 'page-inner' });
    container.append(h('div', { class: 'page page-home' }, holders.inner));
    draw();
    return {
      update() {
        const sc = holders.inner.parentElement.scrollTop;
        draw();
        holders.inner.parentElement.scrollTop = sc;
      },
    };
  }

  ACB.views.home = { render };
})(window);
