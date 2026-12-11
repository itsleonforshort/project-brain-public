// Live mode: reads Claude Code's own session logs on this computer (read-only) and works out
// who is doing what right now. Nothing is written, nothing is sent anywhere.
// Changed on purpose in 2.9, and only as DD94 says, with DD95's amendments (phase 5c): an agent's late .meta.json is asked for
// again for 30 s, with a last look on the scan that gives up (R1); a finished agent that starts again in the same file shows again
// (R2); and four counts go out with each snapshot as its reader field, a resume counted only while this reader runs.
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(os.homedir(), '.claude', 'projects');
const TEAM = new Set(['king', 'orchestrator', 'designer', 'integrator', 'coder', 'tester', 'humanizer', 'graphics-designer', 'video-editor', 'qa']);
const MAIN_ACTIVE_SEC = 300; // a chat mid-turn counts as active if written in the last 5 min
const SUB_STALE_SEC = 900; // an agent silent for 15 min is treated as finished
const DONE_SHOW_SEC = 4; // finished jobs stay visible briefly
const META_WAIT_SEC = 30; // a .meta.json that was not there is asked for again on every scan; the first scan 30 s or more after the agent was first seen is its last look (DD94, DD95)
const COLORS = ['#4cc9f0', '#80ed99', '#f72585', '#ffd166', '#b388ff', '#ff8c42', '#2ec4b6', '#ef476f'];

const base = (p) => (p ? String(p).split(/[\\/]/).filter(Boolean).pop() : '');
const short = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
const tsOf = (o) => (o.timestamp ? Date.parse(o.timestamp) / 1000 : null);

// A short, plain description of one tool call.
function describe(b) {
  const i = b.input || {};
  const n = b.name || '';
  switch (n) {
    case 'Read': return 'Reading ' + base(i.file_path);
    case 'Write': return 'Writing ' + base(i.file_path);
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return 'Editing ' + base(i.file_path || i.notebook_path);
    case 'Glob': return 'Looking for files: ' + short(i.pattern, 40);
    case 'Grep': return 'Searching for “' + short(i.pattern, 36) + '”';
    case 'Bash': case 'PowerShell': return short(i.description || i.command, 70);
    case 'WebSearch': return 'Web search: ' + short(i.query, 60);
    case 'WebFetch': try { return 'Reading ' + new URL(i.url).host; } catch { return 'Reading a web page'; }
    case 'Agent': case 'Task': return 'Briefing ' + (i.subagent_type || 'an agent') + ': ' + short(i.description, 50);
    case 'TodoWrite': return 'Updating the to-do list';
    case 'Skill': return 'Using skill: ' + short(i.skill, 40);
    case 'AskUserQuestion': return 'Asking Leon a question';
    case 'SubagentHandback': return 'Handing in the report';
    case 'ToolSearch': return 'Loading tools';
    case 'Artifact': return 'Publishing a page';
    case 'SendMessage': return 'Messaging another agent';
  }
  if (n.startsWith('mcp__')) {
    const parts = n.split('__');
    const server = parts[1].replace(/^claude_ai_/, '').replace(/[-_]?mcp$/i, '').replace(/[-_]/g, ' ');
    return short(server + ': ' + (parts[2] || '').replace(/^n8n_/, '').replace(/_/g, ' '), 70);
  }
  return n;
}

function isPrompt(o) {
  if (o.type !== 'user' || o.isMeta || o.isSidechain) return null;
  const c = o.message && o.message.content;
  let text = null;
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b.type === 'tool_result')) return null;
    const t = c.find((b) => b.type === 'text');
    text = t && t.text;
  }
  if (!text) return null;
  text = text.trim();
  if (!text || text.startsWith('<') || text.startsWith('[Request interrupted') || text.startsWith('Caveat:')) return null;
  return text;
}

// Reads a growing file line by line, picking up where it left off.
class Tail {
  constructor(file) { this.file = file; this.pos = 0; this.rest = ''; this.mtime = 0; }
  read(onLine) {
    let st;
    try { st = fs.statSync(this.file); } catch { return false; }
    this.mtime = st.mtimeMs / 1000;
    if (st.size < this.pos) return 'reset';
    if (st.size === this.pos) return false;
    const fd = fs.openSync(this.file, 'r');
    try {
      let pos = this.pos;
      const chunk = Buffer.alloc(1 << 20);
      while (pos < st.size) {
        const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, st.size - pos), pos);
        if (!n) break;
        pos += n;
        const text = this.rest + chunk.toString('utf8', 0, n);
        const lines = text.split('\n');
        this.rest = lines.pop();
        for (const l of lines) {
          if (!l) continue;
          let o;
          try { o = JSON.parse(l); } catch { continue; }
          onLine(o);
        }
      }
      this.pos = pos;
    } finally { fs.closeSync(fd); }
    return true;
  }
}

function newMain(id, file) {
  return { id, file, tail: new Tail(file), cwd: '', prompt: '', inTurn: false, pending: {}, step: '', stepAt: 0,
    history: [], lastTs: 0, turnStart: 0, subs: new Map(), prompts: [], toolTs: [] };
}
// An agent's .meta.json (DD94, R1). Claude Code writes it after the agent's transcript (30 to 65 ms after its first line), so a
// scan can find the transcript first. A missing file, an empty file and bad JSON all mean the same: not there yet (null).
function readMeta(file) {
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch { meta = null; }
  return meta && typeof meta === 'object' ? meta : null;
}
// The agent's type is known once its meta names it: a non-empty text agentType.
const typeKnown = (meta) => !!meta && typeof meta.agentType === 'string' && meta.agentType !== '';
// The four fields an agent takes from its meta: the same when it is first seen and when its meta comes late (DD94).
const metaFields = (meta) => ({ type: meta.agentType || 'agent', desc: meta.description || '', toolUseId: meta.toolUseId, depth: meta.spawnDepth || 1 });
// seenAt: the reader's own time when it first saw the agent; metaWait: its type is not known yet, so its meta is asked for again (DD94).
function newSub(file, meta, seenAt) {
  return { file, tail: new Tail(file), ...metaFields(meta || {}), startedAt: 0, step: 'Starting', stepAt: 0, history: [], pending: {}, done: false,
    doneAt: 0, ids: new Set(), lastTs: 0, toolTs: [], seenAt, metaWait: !typeKnown(meta) };
}

function feedMain(s, o, events) {
  if (o.cwd) s.cwd = o.cwd;
  const ts = tsOf(o);
  if (ts) s.lastTs = ts;
  if (o.type === 'last-prompt' && o.lastPrompt) s.prompt = o.lastPrompt;
  const p = isPrompt(o);
  if (p) { s.prompt = p; s.inTurn = true; s.turnStart = ts || s.turnStart; s.pending = {}; if (ts) s.prompts.push(ts); }
  const c = o.message && Array.isArray(o.message.content) ? o.message.content : null;
  if (o.type === 'assistant' && c) {
    for (const b of c) {
      if (b.type !== 'tool_use') continue;
      s.pending[b.id] = { name: b.name, input: b.input || {}, ts };
      if (ts) s.toolTs.push(ts);
      s.inTurn = true;
      s.step = describe(b);
      s.stepAt = ts || s.stepAt;
      s.history.unshift({ t: ts, text: s.step });
      s.history.length = Math.min(s.history.length, 10);
      events.push({ t: ts, role: 'boss', project: s.id, text: s.step });
    }
    if (o.message.stop_reason === 'end_turn' && !c.some((b) => b.type === 'tool_use')) { s.inTurn = false; s.pending = {}; }
  }
  if (o.type === 'user' && c) {
    for (const b of c) if (b.type === 'tool_result') delete s.pending[b.tool_use_id];
    if (c.some((b) => b.type === 'text' && String(b.text).startsWith('[Request interrupted'))) { s.inTurn = false; s.pending = {}; }
  }
}

// A finished agent that starts again (DD94, R2). Claude Code resumes an agent as a new run under the same id, written on in the
// same file: a message sent to it, a background job that wakes it, Leon typing into it, or /tasks. Only a line with a time later
// than the finish counts, and only one of two kinds: a new message to it ('resumedPrompt': a user line, not isMeta, whose content
// is a non-empty text or a list of one block or more with no tool result (an empty list is no message, DD95), and not an
// interruption) or new work ('resumedTool': a tool call other than
// the handback). Never: a tool result (the handback's own comes after it), text only (closing words), an isMeta line.
function resumeSignal(a, o, ts) {
  if (!a.done || !ts || ts <= a.doneAt || o.isMeta) return null;
  const c = o.message && o.message.content;
  const interrupted = (text) => String(text).trim().startsWith('[Request interrupted');
  if (o.type === 'user') {
    if (typeof c === 'string') return c.trim() && !interrupted(c) ? 'resumedPrompt' : null;
    if (Array.isArray(c) && c.length > 0 && !c.some((b) => b.type === 'tool_result' || (b.type === 'text' && interrupted(b.text)))) return 'resumedPrompt';
    return null;
  }
  if (o.type === 'assistant' && Array.isArray(c) && c.some((b) => b.type === 'tool_use' && b.name !== 'SubagentHandback')) return 'resumedTool';
  return null;
}

function feedSub(a, o, events, projectId, counts, madeAt) {
  const ts = tsOf(o);
  // first of all, before the return below for a line whose content is not a list (a plain-text message is a string; DD94, R2)
  const resumed = resumeSignal(a, o, ts);
  if (resumed) {
    a.done = false; a.doneAt = 0; // for every resume line, also one a new reader reads again after a restart: the agent shows
    if (resumed === 'resumedPrompt') { a.step = 'Starting'; a.stepAt = ts; } // a new message, and no step for it yet (DD95)
    if (ts > madeAt) counts[resumed]++; // counted only while this reader runs, never again on a re-read after a restart (DD95)
  }
  if (ts) { a.lastTs = ts; if (!a.startedAt) a.startedAt = ts; }
  const c = o.message && Array.isArray(o.message.content) ? o.message.content : null;
  if (!c) return;
  if (o.type === 'assistant') {
    for (const b of c) {
      if (b.type !== 'tool_use') continue;
      a.ids.add(b.id);
      a.pending[b.id] = { name: b.name, input: b.input || {} };
      if (ts) a.toolTs.push(ts);
      a.step = describe(b);
      a.stepAt = ts || a.stepAt;
      a.history.unshift({ t: ts, text: a.step });
      a.history.length = Math.min(a.history.length, 10);
      if (TEAM.has(a.type)) events.push({ t: ts, role: a.type, project: projectId, text: a.step });
      if (b.name === 'SubagentHandback') { a.done = true; a.doneAt = ts || a.doneAt; }
    }
    if (o.message.stop_reason === 'end_turn' && !c.some((b) => b.type === 'tool_use')) { a.done = true; a.doneAt = ts || a.doneAt; }
  } else if (o.type === 'user') {
    for (const b of c) if (b.type === 'tool_result') delete a.pending[b.tool_use_id];
    if (c.some((b) => b.type === 'text' && String(b.text).startsWith('[Request interrupted'))) { a.done = true; a.doneAt = ts || a.doneAt; }
  }
}

class LiveReader {
  constructor() {
    this.mains = new Map();
    this.events = [];
    // DD94: since this reader (its worker) started, how often an agent was named late (metaLate), was never named though it was
    // written to (metaNone), or started again after it finished, on a new message (resumedPrompt) or new work (resumedTool).
    // Each snapshot carries a copy as its reader field.
    this.counts = { metaLate: 0, metaNone: 0, resumedPrompt: 0, resumedTool: 0 };
    // DD95: when this reader was made. A resume line timed before it is not counted: a new reader reads the day from the first byte.
    this.madeAt = Date.now() / 1000;
  }

  // R1 (DD94): one more reading of the meta of an agent whose type is not known yet, made on a scan before its lines are read.
  // Once the meta names a type, the agent takes its four fields as a new agent does, and is counted as named late.
  metaAgain(a) {
    const meta = readMeta(a.file);
    if (!typeKnown(meta)) return;
    Object.assign(a, metaFields(meta));
    a.metaWait = false;
    this.counts.metaLate++;
  }

  // R1 (DD94): 30 s after the reader first saw it and still no type after that scan's last look (DD95), its meta is asked for no
  // more. It is counted only if its
  // transcript was written after it was first seen (a live agent the HQ could not name), never for an old transcript without a
  // meta found when the reader started.
  metaGiveUp(a) {
    a.metaWait = false;
    if (a.tail.mtime > a.seenAt) this.counts.metaNone++;
  }

  scan() {
    const now = Date.now() / 1000;
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const since = Math.min(midnight.getTime() / 1000, now - 6 * 3600);
    let dirs = [];
    try { dirs = fs.readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return; }
    const fresh = [];
    for (const d of dirs) {
      const dir = path.join(ROOT, d.name);
      let files = [];
      try { files = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
        const file = path.join(dir, f.name);
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        if (st.mtimeMs / 1000 < since) continue;
        const id = f.name.slice(0, -6);
        let s = this.mains.get(id);
        if (!s) { s = newMain(id, file); this.mains.set(id, s); }
        if (s.tail.read((o) => feedMain(s, o, fresh)) === 'reset') { this.mains.delete(id); continue; }
        // its agents
        const subDir = path.join(dir, id, 'subagents');
        let subs = [];
        // Agents started one by one sit straight in subagents/. Agents started by a background
        // workflow sit one level down, in subagents/workflows/<run id>/. Read both.
        try { subs = fs.readdirSync(subDir).filter((n) => n.endsWith('.jsonl')).map((n) => path.join(subDir, n)); } catch { subs = []; }
        const wfDir = path.join(subDir, 'workflows');
        let runs = [];
        try { runs = fs.readdirSync(wfDir, { withFileTypes: true }).filter((r) => r.isDirectory()); } catch { runs = []; }
        for (const r of runs) {
          const runDir = path.join(wfDir, r.name);
          let names = [];
          try { names = fs.readdirSync(runDir); } catch { continue; }
          for (const n of names) {
            if (!n.startsWith('agent-') || !n.endsWith('.jsonl')) continue;
            const sf = path.join(runDir, n);
            // skip old runs: only agents written to inside the scan window (or already being followed)
            if (!s.subs.has(sf)) { try { if (fs.statSync(sf).mtimeMs / 1000 < since) continue; } catch { continue; } }
            subs.push(sf);
          }
        }
        for (const sf of subs) {
          let a = s.subs.get(sf);
          if (!a) {
            a = newSub(sf, readMeta(sf), now);
            s.subs.set(sf, a);
          } else if (a.metaWait) this.metaAgain(a); // R1: its type is not known yet; on the scan that gives up, this is the last look (DD95)
          a.tail.read((o) => feedSub(a, o, fresh, id, this.counts, this.madeAt));
          if (a.metaWait && now - a.seenAt >= META_WAIT_SEC) this.metaGiveUp(a); // after the read, so the file's time is fresh
        }
      }
    }
    for (const e of fresh) if (e.t) this.events.push(e);
    this.events.sort((x, y) => y.t - x.t);
    this.events.length = Math.min(this.events.length, 120);
  }

  snapshot() {
    this.scan();
    const now = Date.now() / 1000;
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const today = midnight.getTime() / 1000;
    const projects = [], jobs = {}, recent = [];
    const stats = { requests: 0, agentRuns: 0, steps: 0, byAgent: {}, sessions: 0 };
    const push = (role, job) => (jobs[role] = jobs[role] || []).push(job);

    for (const s of this.mains.values()) {
      stats.requests += s.prompts.filter((t) => t >= today).length;
      stats.steps += s.toolTs.filter((t) => t >= today).length;
      if (s.lastTs >= today) stats.sessions++;
      const subs = [...s.subs.values()];
      for (const a of subs) {
        stats.steps += a.toolTs.filter((t) => t >= today).length;
        if (a.startedAt >= today) { stats.agentRuns++; if (TEAM.has(a.type)) stats.byAgent[a.type] = (stats.byAgent[a.type] || 0) + 1; }
        if (a.done && TEAM.has(a.type) && a.doneAt >= today) recent.push({ role: a.type, task: a.desc, at: a.doneAt, project: base(s.cwd) });
      }
      const stale = (a) => !a.done && now - a.tail.mtime > SUB_STALE_SEC;
      const live = subs.filter((a) => !a.done && !stale(a));
      const justDone = subs.filter((a) => (a.done && now - a.doneAt < DONE_SHOW_SEC));
      const mainActive = s.inTurn && now - s.tail.mtime < MAIN_ACTIVE_SEC;
      if (!mainActive && !live.length && !justDone.length) continue;

      const name = base(s.cwd) || 'Claude chat';
      projects.push({ id: s.id, name, color: COLORS[hash(s.id) % COLORS.length] });

      // Master Leon (the main chat)
      const pend = Object.values(s.pending);
      const pAgent = pend.find((p) => p.name === 'Agent' || p.name === 'Task');
      const pAsk = pend.find((p) => p.name === 'AskUserQuestion');
      let status = 'working', waitingFor = null, step = s.step || 'Thinking';
      if (pAsk) { status = 'waiting'; waitingFor = 'Leon'; }
      else if (pAgent) { status = 'waiting'; waitingFor = pAgent.input.subagent_type || 'an agent'; }
      else if (!mainActive) { status = 'waiting'; waitingFor = (live.find((a) => TEAM.has(a.type)) || live[0] || justDone[0] || {}).type || 'the agents'; }
      if (status === 'waiting') step = 'Waiting for ' + waitingFor;
      push('boss', { role: 'boss', project: s.id, task: short(s.prompt || 'Working on a request', 90), status, step, waitingFor,
        startedAt: s.turnStart || s.stepAt, stepAt: s.stepAt || now, history: s.history.slice(0, 10), by: null, id: s.id });

      // the team
      for (const a of live.concat(justDone)) {
        if (!TEAM.has(a.type)) continue;
        let by = 'boss';
        if (a.depth > 1) for (const p of subs) if (p !== a && p.ids.has(a.toolUseId) && TEAM.has(p.type)) by = p.type;
        const pa = Object.values(a.pending).find((p) => p.name === 'Agent' || p.name === 'Task');
        const job = { role: a.type, project: s.id, task: short(a.desc || 'Agent task', 80), status: 'working', step: a.step, waitingFor: null,
          startedAt: a.startedAt || now, stepAt: a.stepAt || a.startedAt || now, history: a.history.slice(0, 10), by, id: a.file };
        if (a.done) { job.status = 'done'; job.doneAt = a.doneAt; job.step = 'Done'; }
        else if (pa) { job.status = 'waiting'; job.waitingFor = pa.input.subagent_type || 'an agent'; job.step = 'Waiting for ' + job.waitingFor; }
        push(a.type, job);
      }
    }
    recent.sort((x, y) => y.at - x.at);
    const top = Object.entries(stats.byAgent).sort((x, y) => y[1] - x[1])[0];
    stats.top = top ? { role: top[0], runs: top[1] } : null;
    const ids = new Set(projects.map((p) => p.id));
    return {
      mode: 'live', now, projects, jobs, stats, recent: recent.slice(0, 6),
      events: this.events.filter((e) => ids.has(e.project) || now - e.t < 3600).slice(0, 60),
      reader: { ...this.counts }, // DD94: a copy of the reader's four counts
    };
  }
}

module.exports = { LiveReader };
