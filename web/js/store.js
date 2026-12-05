// Application state, persistence and the core workflow:
// email -> analysis -> proposal -> approval -> activity -> reminders -> completion.

import { analyseEmail, buildProposals, detectFollowUps, fingerprint, emailAddress, displayName } from './engine.js';
import { addDays, isoDate } from './dates.js';

export const SCHEMA_VERSION = 1;

export function uid(prefix = 'id') {
  const r = (globalThis.crypto && crypto.getRandomValues) ? Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('') : Math.random().toString(16).slice(2) + Date.now().toString(16);
  return `${prefix}_${r}`;
}

export function defaultState() {
  return {
    version: SCHEMA_VERSION,
    user: { name: '', emails: [] },
    accounts: [], // {id, provider:'gmail'|'outlook'|'demo', address, status, lastSync, cursor}
    emails: [],   // {id, accountId, provider, providerId, threadId, from, to, cc, date, subject, body, snippet, attachments, fingerprint, analysis, processedAt, labels}
    proposals: [], // {id, status:'pending'|'approved'|'rejected', ...fields, createdAt, decidedAt}
    activities: [], // {id, title, description, kind, status:'todo'|'in_progress'|'done'|'cancelled', priority, due, start, project, projectId, responsible, estimateMin, sourceEmailId, proposalId, reminders, dependsOn, completedAt, history}
    projects: [], // {id, name, keywords, color, archived, createdAt, description}
    followups: [], // {id, type:'reply'|'awaiting'|'approval', status:'open'|'done'|'dismissed', threadId, emailId, subject, counterpart, dueAt, note, resolvedAt, resolution}
    plans: [], // {id, range, from, days, status:'proposed'|'approved', createdAt, approvedAt}
    audit: [], // {at, action, entity, entityId, detail}
    notifications: [], // in-app feed {id, at, title, body, read}
    chat: [],
    settings: {
      workStart: '08:00', workEnd: '17:00', lunchStart: '13:00', lunchMinutes: 60, workDays: [1, 2, 3, 4, 5],
      defaultReminders: ['1d', '1h'], meetingReminders: ['1h', '15m'], overdueReminders: true,
      quietEnabled: true, quietStart: '21:00', quietEnd: '07:00',
      briefingEnabled: true, briefingTime: '07:30', dateFormat: 'DMY',
      aiProvider: 'rules', openaiKey: '', openaiModel: 'gpt-4o-mini', openaiBase: 'https://api.openai.com/v1',
      googleClientId: '', googleWebClientId: '', microsoftClientId: '', microsoftTenant: 'common',
      syncDays: 14, autoSyncMinutes: 15, notifEmail: true, notifChat: false, notifAlerts: true, vipSenders: [], theme: 'auto',
    },
  };
}

export class Store {
  constructor(persist) {
    this.state = defaultState();
    this.persist = persist || null;
    this.listeners = new Set();
    this.saveTimer = null;
  }
  async load() {
    if (!this.persist) return;
    const data = await this.persist.load();
    if (data && typeof data === 'object') this.state = migrate(data);
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() {
    for (const fn of this.listeners) { try { fn(this.state); } catch (e) { console.error(e); } }
    if (this.persist) { clearTimeout(this.saveTimer); this.saveTimer = setTimeout(() => this.flush(), 150); }
  }
  async flush() { if (this.persist) await this.persist.save(this.state); }

  log(action, entity, entityId, detail = '') {
    this.state.audit.unshift({ at: new Date().toISOString(), action, entity, entityId, detail });
    if (this.state.audit.length > 3000) this.state.audit.length = 3000;
  }
  notify(title, body) {
    this.state.notifications.unshift({ id: uid('n'), at: new Date().toISOString(), title, body, read: false });
    if (this.state.notifications.length > 200) this.state.notifications.length = 200;
  }
  ctx() {
    const s = this.state;
    return { userEmails: [...s.user.emails, ...s.accounts.filter(a => a.provider !== 'notification').map(a => a.address)].filter(Boolean).map(x => x.toLowerCase()), userName: s.user.name, projects: s.projects, dateFormat: s.settings.dateFormat, vipSenders: s.settings.vipSenders };
  }

  /**
   * Ingest raw emails from any provider. Duplicates (same provider id, or same
   * fingerprint) are skipped. Optional `analyse` hook lets the AI layer enrich analysis.
   * Returns { added, duplicates, proposals, followups }.
   */
  async ingest(rawEmails, { analyse, now = new Date() } = {}) {
    const s = this.state;
    const byPid = new Set(s.emails.map(e => `${e.provider}:${e.providerId}`));
    const byFp = new Set(s.emails.map(e => e.fingerprint));
    const result = { added: 0, duplicates: 0, proposals: 0, followups: 0, errors: [] };
    const sorted = [...rawEmails].sort((a, b) => new Date(a.date) - new Date(b.date));
    for (const raw of sorted) {
      try {
        const email = sanitiseEmail(raw);
        const pid = `${email.provider}:${email.providerId}`;
        if (byPid.has(pid) || byFp.has(email.fingerprint)) { result.duplicates++; continue; }
        byPid.add(pid); byFp.add(email.fingerprint);
        let analysis = analyseEmail(email, { ...this.ctx(), now });
        if (analyse) {
          try { analysis = await analyse(email, analysis, this.ctx()); } catch (e) { analysis.review = [...analysis.review, `AI analysis failed, rules were used instead (${e.message || e}).`]; analysis.needsReview = true; }
        }
        // Map project names to known projects.
        if (analysis.project && !analysis.project.id) {
          const p = s.projects.find(p => !p.archived && p.name.toLowerCase() === analysis.project.name.toLowerCase());
          if (p) analysis.project = { id: p.id, name: p.name, known: true };
        }
        email.analysis = analysis; email.processedAt = new Date().toISOString();
        s.emails.unshift(email);
        result.added++;
        for (const p of buildProposals(email, analysis, { now })) {
          const prop = { id: uid('prop'), status: 'pending', createdAt: new Date().toISOString(), ...p };
          s.proposals.unshift(prop); result.proposals++;
          this.log('proposal.created', 'proposal', prop.id, prop.title);
        }
        const fu = detectFollowUps(email, analysis, s.followups, { now: new Date(email.date) });
        for (const r of fu.resolved) {
          const f = s.followups.find(x => x.id === r.id);
          if (f) { f.status = 'done'; f.resolvedAt = new Date().toISOString(); f.resolution = r.reason; this.log('followup.resolved', 'followup', f.id, r.reason); }
        }
        for (const c of fu.created) {
          if (s.followups.some(f => f.status === 'open' && f.threadId && f.threadId === c.threadId && f.type === c.type)) continue;
          const f = { id: uid('fu'), status: 'open', createdAt: new Date().toISOString(), ...c };
          s.followups.unshift(f); result.followups++;
          this.log('followup.created', 'followup', f.id, f.subject);
        }
      } catch (e) {
        result.errors.push(String(e.message || e));
      }
    }
    if (s.emails.length > 3000) s.emails.length = 3000;
    if (result.proposals) this.notify('New activity proposals', `${result.proposals} new proposal${result.proposals > 1 ? 's' : ''} need your approval.`);
    this.log('sync.ingested', 'email', null, `${result.added} new, ${result.duplicates} duplicates`);
    this.changed();
    return result;
  }

  ensureProject(name) {
    if (!name) return null;
    let p = this.state.projects.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (!p) {
      p = { id: uid('proj'), name, keywords: [], color: pickColor(this.state.projects.length), archived: false, createdAt: new Date().toISOString(), description: '' };
      this.state.projects.push(p);
      this.log('project.created', 'project', p.id, name);
    }
    return p;
  }

  approveProposal(id, edits = {}) {
    const s = this.state;
    const prop = s.proposals.find(p => p.id === id);
    if (!prop || prop.status !== 'pending') throw new Error('Proposal is not pending');
    const changed = Object.keys(edits).filter(k => JSON.stringify(edits[k]) !== JSON.stringify(prop[k]));
    const final = { ...prop, ...edits };
    const project = final.project ? this.ensureProject(final.project) : null;
    const act = {
      id: uid('act'), title: final.title, description: final.description || '', kind: final.kind || 'task',
      status: 'todo', priority: final.priority || 'Medium', due: final.due || null, start: final.start || null,
      project: project?.name || null, projectId: project?.id || null, responsible: final.responsible || 'Me',
      estimateMin: Number(final.estimateMin) || 45, deliverable: final.deliverable || null, followUp: final.followUp || null,
      dependencies: final.dependencies || [], dependsOn: [], sourceEmailId: final.sourceEmailId || null, threadId: final.threadId || null,
      proposalId: prop.id, reminders: final.reminders || null, createdAt: new Date().toISOString(), history: [],
    };
    s.activities.unshift(act);
    prop.status = 'approved'; prop.decidedAt = new Date().toISOString(); prop.activityId = act.id;
    if (changed.length) prop.edits = Object.fromEntries(changed.map(k => [k, { from: prop[k], to: edits[k] }]));
    this.log(changed.length ? 'proposal.edited_approved' : 'proposal.approved', 'proposal', prop.id, changed.length ? `Changed: ${changed.join(', ')}` : act.title);
    this.changed();
    return act;
  }
  rejectProposal(id, reason = '') {
    const prop = this.state.proposals.find(p => p.id === id);
    if (!prop || prop.status !== 'pending') throw new Error('Proposal is not pending');
    prop.status = 'rejected'; prop.decidedAt = new Date().toISOString(); prop.rejectReason = reason;
    this.log('proposal.rejected', 'proposal', id, reason || prop.title);
    this.changed();
  }

  addActivity(input) {
    const fields = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    const project = fields.project ? this.ensureProject(fields.project) : null;
    const act = { id: uid('act'), kind: 'task', status: 'todo', priority: 'Medium', estimateMin: 45, responsible: 'Me', dependsOn: [], history: [], createdAt: new Date().toISOString(), ...fields, project: project?.name || null, projectId: project?.id || null };
    this.state.activities.unshift(act);
    this.log('activity.created', 'activity', act.id, act.title);
    this.changed();
    return act;
  }
  updateActivity(id, patch) {
    const a = this.state.activities.find(x => x.id === id);
    if (!a) throw new Error('Activity not found');
    if (patch.project !== undefined) { const p = patch.project ? this.ensureProject(patch.project) : null; patch.project = p?.name || null; patch.projectId = p?.id || null; }
    const changes = Object.keys(patch).filter(k => JSON.stringify(a[k]) !== JSON.stringify(patch[k]));
    if (!changes.length) return a;
    a.history = a.history || [];
    a.history.push({ at: new Date().toISOString(), changes: Object.fromEntries(changes.map(k => [k, { from: a[k], to: patch[k] }])) });
    Object.assign(a, patch);
    if (patch.status === 'done') {
      a.completedAt = new Date().toISOString();
      if (a.recurrence && a.recurrence !== 'none' && a.due) this.addActivity({ ...a, id: undefined, status: 'todo', completedAt: null, history: [], due: nextRecurrence(a.due, a.recurrence), createdAt: undefined });
    }
    if (patch.status && patch.status !== 'done') a.completedAt = null;
    this.log(patch.status === 'done' ? 'activity.completed' : 'activity.updated', 'activity', id, changes.join(', '));
    this.changed();
    return a;
  }
  deleteActivity(id) {
    const i = this.state.activities.findIndex(x => x.id === id);
    if (i < 0) return;
    const [a] = this.state.activities.splice(i, 1);
    this.log('activity.deleted', 'activity', id, a.title);
    this.changed();
  }
  updateFollowup(id, patch) {
    const f = this.state.followups.find(x => x.id === id);
    if (!f) return;
    Object.assign(f, patch);
    if (patch.status && patch.status !== 'open') f.resolvedAt = new Date().toISOString();
    this.log(`followup.${patch.status || 'updated'}`, 'followup', id, f.subject);
    this.changed();
  }
  savePlan(plan, status = 'proposed') {
    const p = { id: uid('plan'), status, createdAt: new Date().toISOString(), ...plan };
    this.state.plans = [p, ...this.state.plans.filter(x => x.status === 'approved')].slice(0, 30);
    this.log('plan.proposed', 'plan', p.id, `${plan.range} plan from ${plan.from}`);
    this.changed();
    return p;
  }
  approvePlan(id) {
    const p = this.state.plans.find(x => x.id === id);
    if (!p) return;
    // An approved plan replaces any earlier approved plan that starts on the same day.
    this.state.plans = this.state.plans.filter(x => x.id === id || !(x.status === 'approved' && x.from === p.from && x.range === p.range));
    p.status = 'approved'; p.approvedAt = new Date().toISOString();
    for (const day of p.days) for (const it of day.items) {
      if (it.kind !== 'work') continue;
      const a = this.state.activities.find(x => x.id === it.activityId);
      if (a && (!a.scheduledStart || new Date(it.start) < new Date(a.scheduledStart))) a.scheduledStart = it.start;
    }
    this.log('plan.approved', 'plan', id, `${p.range} plan from ${p.from}`);
    this.changed();
  }
  saveProject(fields) {
    let p = fields.id ? this.state.projects.find(x => x.id === fields.id) : null;
    if (p) {
      const oldName = p.name; Object.assign(p, fields);
      if (oldName !== p.name) for (const a of this.state.activities) if (a.projectId === p.id) a.project = p.name;
      this.log('project.updated', 'project', p.id, p.name);
    } else {
      p = { id: uid('proj'), keywords: [], color: pickColor(this.state.projects.length), archived: false, createdAt: new Date().toISOString(), description: '', ...fields };
      this.state.projects.push(p);
      this.log('project.created', 'project', p.id, p.name);
    }
    this.changed();
    return p;
  }
  updateSettings(patch) {
    Object.assign(this.state.settings, patch);
    this.log('settings.updated', 'settings', null, Object.keys(patch).filter(k => !/key|secret/i.test(k)).join(', ') || 'credentials');
    this.changed();
  }
  exportBackup() {
    const copy = JSON.parse(JSON.stringify(this.state));
    copy.settings.openaiKey = ''; // never export secrets
    return JSON.stringify({ app: 'WorkFlow AI', exportedAt: new Date().toISOString(), state: copy }, null, 1);
  }
  importBackup(json) {
    const obj = JSON.parse(json);
    if (!obj || obj.app !== 'WorkFlow AI' || !obj.state) throw new Error('This is not a WorkFlow AI backup file');
    const key = this.state.settings.openaiKey;
    this.state = migrate(obj.state);
    this.state.settings.openaiKey = key;
    this.log('backup.imported', 'state', null, obj.exportedAt);
    this.changed();
  }
}

function nextRecurrence(due, rec) {
  const d = new Date(due);
  if (rec === 'daily') return addDays(d, 1).toISOString();
  if (rec === 'weekly') return addDays(d, 7).toISOString();
  if (rec === 'monthly') { d.setMonth(d.getMonth() + 1); return d.toISOString(); }
  return null;
}

const COLORS = ['#4f6bed', '#0f9d76', '#d9822b', '#c2185b', '#7b5cd6', '#00838f', '#8d6e63', '#5c6bc0'];
function pickColor(i) { return COLORS[i % COLORS.length]; }

export function sanitiseEmail(raw) {
  const clip = (s, n) => String(s ?? '').slice(0, n);
  const email = {
    id: raw.id || uid('em'), accountId: raw.accountId || null, provider: raw.provider || 'manual',
    providerId: String(raw.providerId || raw.id || uid('pid')), threadId: raw.threadId || null,
    from: clip(raw.from, 300), to: (raw.to || []).slice(0, 50).map(x => clip(x, 300)), cc: (raw.cc || []).slice(0, 50).map(x => clip(x, 300)),
    date: new Date(raw.date || Date.now()).toISOString(), subject: clip(raw.subject, 500),
    body: clip(raw.body, 20000), snippet: clip(raw.snippet || String(raw.body || '').replace(/<[^>]+>/g, ' ').slice(0, 200), 300),
    attachments: (raw.attachments || []).slice(0, 30).map(a => ({ name: clip(a.name, 200), size: Number(a.size) || 0, mime: clip(a.mime, 100) })),
    labels: (raw.labels || []).slice(0, 20),
  };
  email.fingerprint = fingerprint(email);
  return email;
}

function migrate(data) {
  const base = defaultState();
  const out = { ...base, ...data, settings: { ...base.settings, ...(data.settings || {}) }, user: { ...base.user, ...(data.user || {}) } };
  for (const k of ['accounts', 'emails', 'proposals', 'activities', 'projects', 'followups', 'plans', 'audit', 'notifications', 'chat']) if (!Array.isArray(out[k])) out[k] = [];
  out.version = SCHEMA_VERSION;
  return out;
}

// ---- Persistence backends ----
export function memoryPersist() { let v = null; return { load: async () => v && JSON.parse(v), save: async s => { v = JSON.stringify(s); } }; }

export function indexedDbPersist(name = 'workflow-ai') {
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return {
    async load() {
      try {
        const db = await open();
        return await new Promise((res, rej) => { const t = db.transaction('kv').objectStore('kv').get('state'); t.onsuccess = () => res(t.result || null); t.onerror = () => rej(t.error); });
      } catch (e) { const v = localStorage.getItem(name); return v ? JSON.parse(v) : null; }
    },
    async save(state) {
      const plain = JSON.parse(JSON.stringify(state));
      try {
        const db = await open();
        await new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(plain, 'state'); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      } catch (e) { try { localStorage.setItem(name, JSON.stringify(plain)); } catch (_) { /* storage full */ } }
    },
  };
}

export { emailAddress, displayName, isoDate };
