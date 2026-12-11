// Speech bubbles over the office and the side panel.
(function () {
  'use strict';
  const AO = window.AO;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  const nameOf = (r) => (AO.TEAM[r] ? AO.TEAM[r].name : r);
  const fmt = (sec) => {
    sec = Math.max(0, Math.floor(sec));
    const m = Math.floor(sec / 60), s = sec % 60;
    return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
  };
  const proj = (id) => AO.Store.projects[id] || { name: id, color: '#9ca3af' };
  const statusOf = (jobs) => (jobs.some((j) => j.status === 'working') ? 'working' : jobs.some((j) => j.status === 'waiting') ? 'waiting' : 'done');

  function stepText(j) {
    if (j.status === 'waiting') return `<span class="w">&#9203; Waiting for ${esc(nameOf(j.waitingFor))}</span>`;
    if (j.status === 'done') return `<span class="d">&#10003; ${esc(j.step)}</span>`;
    return esc(j.step);
  }

  function bubbleHtml(role) {
    const st = AO.Store, jobs = st.all(role), t = AO.TEAM[role];
    return jobs.map((j, i) => {
      const p = proj(j.project);
      const who = i === 0 ? `<i class="sq" style="background:${t.tag}"></i><b>${esc(t.name)}</b> · ` : '';
      return `<div class="b-job"><span class="chip" style="background:${p.color}"></span><div class="b-body">` +
        `<div class="b-task">${who}${esc(j.task)}</div><div class="b-step">${stepText(j)}<span class="b-time">${fmt(st.now - j.stepAt)}</span></div></div></div>`;
    }).join('');
  }

  const UI = {
    bubbles: {},
    selected: null,
    nextPanel: 0,
    onTop: false,

    init(view) {
      this.view = view;
      this.overlay = $('#overlay');
      $('#team').addEventListener('click', (e) => {
        const row = e.target.closest('[data-role]');
        if (row) this.select(row.dataset.role);
      });
      $('#office').addEventListener('click', (e) => {
        const r = e.target.getBoundingClientRect();
        const { w, h } = this.view.size();
        const role = AO.Scene.hit(e.clientX - r.left, e.clientY - r.top, this.view.camera(), w, h);
        if (role) this.select(role);
      });
      $('#detail').addEventListener('click', (e) => { if (e.target.closest('.close')) this.select(null); });
      document.querySelectorAll('#modeSwitch button').forEach((btn) => btn.addEventListener('click', async () => {
        const m = btn.dataset.mode;
        if (m === AO.Store.mode) return;
        await AO.setMode(m);
        this.renderPanel();
      }));
      const gear = $('#gear'), box = $('#settings');
      const showSettings = (open) => { box.hidden = !open; gear.classList.toggle('on', open); gear.setAttribute('aria-expanded', String(open)); };
      gear.addEventListener('click', (e) => { e.stopPropagation(); showSettings(box.hidden); });
      document.addEventListener('click', (e) => { if (!box.hidden && !box.contains(e.target) && e.target !== gear) showSettings(false); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') showSettings(false); });
      $('#pin').addEventListener('click', async () => {
        this.onTop = !this.onTop;
        if (window.officeAPI) this.onTop = await window.officeAPI.setOnTop(this.onTop);
        $('#pin').classList.toggle('on', this.onTop);
        $('#pin').textContent = this.onTop ? 'On top: ON' : 'On top: OFF';
      });
    },

    select(role) {
      this.selected = role;
      this.renderDetail();
    },

    update(v, force) {
      const st = AO.Store;
      const seen = new Set();
      for (const a of AO.Scene.actors) {
        const info = AO.Scene.anchor(a.role, v.camera, v.w, v.h);
        if (!info) continue;
        const hasJobs = st.all(a.role).length > 0;
        const asTag = info.tag || !hasJobs;
        seen.add(a.role);
        let b = this.bubbles[a.role];
        if (!b) {
          b = this.bubbles[a.role] = document.createElement('div');
          b.addEventListener('click', () => this.select(a.role));
          this.overlay.appendChild(b);
        }
        const html = asTag
          ? `<i class="sq" style="background:${AO.TEAM[a.role].tag}"></i>${esc(nameOf(a.role))}`
          : bubbleHtml(a.role);
        if (b._html !== html) { b.innerHTML = html; b._html = html; }
        b.title = asTag ? AO.Scene.activity(a.role) : '';
        const cls = asTag ? `tag${info.idle ? ' idle' : ''}` : `bubble ${info.place} ${statusOf(st.all(a.role))}${this.selected === a.role ? ' sel' : ''}`;
        if (b.className !== cls) b.className = cls;
        b.style.transform = '';
        b.style.left = Math.round(info.x) + 'px';
        b.style.top = Math.round(info.y) + 'px';
      }
      for (const r in this.bubbles) if (!seen.has(r)) { this.bubbles[r].remove(); delete this.bubbles[r]; }

      if (force || st.now >= this.nextPanel || st.now < this.nextPanel - 1) {
        this.nextPanel = st.now + 0.25;
        this.renderPanel();
        if (this.selected) this.renderDetail();
      }
    },

    renderPanel() {
      const st = AO.Store;
      const d = new Date();
      $('#clock').textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' +
        d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      document.querySelectorAll('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.mode));

      const ps = Object.values(st.projects);
      $('#projects').innerHTML = ps.length
        ? ps.map((p) => {
            const boss = st.all('boss').find((j) => j.project === p.id);
            return `<div class="proj"><i style="background:${p.color}"></i><div><b>${esc(p.name)}</b>${boss ? `<div class="sub">${esc(boss.task)}</div>` : ''}</div></div>`;
          }).join('')
        : `<div class="empty">${st.mode === 'live' ? 'No Claude chat is working right now.' : 'No one is working right now.'}</div>`;

      $('#team').innerHTML = AO.ORDER.map((r) => {
        const t = AO.TEAM[r], jobs = st.all(r);
        const s = jobs.length ? statusOf(jobs) : 'idle';
        const label = { working: 'Working', waiting: 'Waiting', done: 'Done', idle: 'On break' }[s];
        const lines = jobs.length
          ? jobs.map((j) => `<div class="ln"><span class="chip" style="background:${proj(j.project).color}"></span><span>${stepText(j)}</span></div>`).join('')
          : `<div class="ln dim"><span>${esc(AO.Scene.activity(r))}</span></div>`;
        return `<div class="row ${s}${this.selected === r ? ' sel' : ''}" data-role="${r}"><i class="av" style="background:${t.tag}"></i>` +
          `<div class="info"><div class="nm">${esc(t.name)} <span class="pill ${s}">${label}</span></div>${lines}</div></div>`;
      }).join('');

      $('#feed').innerHTML = st.events.slice(0, 40).map((e) =>
        `<div class="ev"><span class="chip" style="background:${proj(e.project).color}"></span><div><b>${esc(nameOf(e.role))}</b> ${esc(e.text)}</div><span class="ago">${fmt(st.now - e.t)}</span></div>`
      ).join('');
    },

    renderDetail() {
      const el = $('#detail');
      const r = this.selected;
      if (!r) { el.hidden = true; return; }
      const st = AO.Store, t = AO.TEAM[r], jobs = st.all(r);
      let h = `<div class="dh"><i class="av" style="background:${t.tag}"></i><div><b>${esc(t.name)}</b><div class="sub">${esc(t.blurb)}</div></div><button class="close" title="Close">&times;</button></div>`;
      if (!jobs.length) h += `<div class="empty">On a break: ${esc(AO.Scene.activity(r) || 'relaxing')}.</div>`;
      for (const j of jobs) {
        const p = proj(j.project);
        h += `<div class="dj"><div class="dp"><i style="background:${p.color}"></i>${esc(p.name)}</div><div class="dt">${esc(j.task)}</div>` +
          `<div class="sub">Started ${fmt(st.now - j.startedAt)} ago · now: ${stepText(j)}</div><ol>` +
          j.history.map((x) => `<li><span class="ago">${fmt(st.now - x.t)} ago</span> ${esc(x.text)}</li>`).join('') + '</ol></div>';
      }
      el.innerHTML = h;
      el.hidden = false;
    },
  };
  AO.UI = UI;
})();
