// What every agent is doing right now. The demo writes here today;
// the live Claude Code reader will write here in step 2.
(function () {
  'use strict';
  const AO = window.AO;
  const name = (r) => (AO.TEAM[r] ? AO.TEAM[r].name : r);

  AO.Store = {
    now: Date.now() / 1000, // seconds
    mode: 'demo',
    stats: null,
    recent: [],
    projects: {},
    jobs: {}, // role -> [job]
    events: [],

    reset() {
      this.projects = {};
      this.jobs = {};
      this.events = [];
      this.stats = null;
      this.recent = [];
    },
    // Replace everything with a snapshot from the live reader.
    applyLive(snap) {
      this.projects = Object.fromEntries(snap.projects.map((p) => [p.id, p]));
      this.jobs = snap.jobs;
      this.events = snap.events;
      this.stats = snap.stats;
      this.recent = snap.recent;
    },
    project(id, label, color) {
      this.projects[id] = { id, name: label, color };
    },
    find(role, project) {
      return (this.jobs[role] || []).find((j) => j.project === project && j.status !== 'done');
    },
    active(role) {
      return (this.jobs[role] || []).filter((j) => j.status !== 'done');
    },
    all(role) {
      return this.jobs[role] || [];
    },
    log(role, project, text) {
      this.events.unshift({ t: this.now, role, project, text });
      if (this.events.length > 80) this.events.length = 80;
    },
    remember(j, text) {
      j.history.unshift({ t: this.now, text });
      if (j.history.length > 10) j.history.length = 10;
    },

    start(role, project, task, step, by = role === 'boss' ? null : 'boss') {
      const list = (this.jobs[role] = this.jobs[role] || []);
      let j = this.find(role, project);
      if (!j) {
        j = { role, project, task, status: 'working', step: 'Starting', waitingFor: null,
              startedAt: this.now, stepAt: this.now, history: [], by };
        list.push(j);
      }
      j.task = task;
      this.log(role, project, 'Started: ' + task);
      if (step) this.step(role, project, step);
      return j;
    },
    startBy(by, role, project, task, step) {
      return this.start(role, project, task, step, by);
    },
    step(role, project, text) {
      const j = this.find(role, project);
      if (!j) return;
      Object.assign(j, { status: 'working', waitingFor: null, step: text, stepAt: this.now });
      this.remember(j, text);
      this.log(role, project, text);
    },
    wait(role, project, forWhat) {
      const j = this.find(role, project);
      if (!j) return;
      const text = 'Waiting for ' + name(forWhat);
      Object.assign(j, { status: 'waiting', waitingFor: forWhat, step: text, stepAt: this.now });
      this.remember(j, text);
      this.log(role, project, text);
    },
    finish(role, project, text) {
      const j = this.find(role, project);
      if (!j) return;
      Object.assign(j, { status: 'done', doneAt: this.now, step: text || 'Done', waitingFor: null });
      this.remember(j, j.step);
      this.log(role, project, 'Finished: ' + j.task);
    },
    // Finished jobs stay visible for a moment, then go.
    tick() {
      if (this.mode === 'live') return;
      for (const r in this.jobs) this.jobs[r] = this.jobs[r].filter((j) => j.status !== 'done' || this.now - j.doneAt < 2.5);
      for (const id in this.projects) {
        const used = Object.values(this.jobs).some((l) => l.some((j) => j.project === id));
        if (!used) delete this.projects[id];
      }
    },
  };
})();
