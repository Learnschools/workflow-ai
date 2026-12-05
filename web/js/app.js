// WorkFlow AI user interface. Plain ES modules, no framework, no build step.
import { Store, indexedDbPersist, uid } from './store.js';
import { CATEGORIES, displayName, emailAddress, normaliseText } from './engine.js';
import { fmtDate, fmtTime, relDay, startOfDay, addDays, isoDate, startOfWeek } from './dates.js';
import { generatePlan } from './planner.js';
import { computeReminders, OFFSETS } from './reminders.js';
import { briefing, briefingText, answer, SUGGESTIONS } from './assistant.js';
import { REPORT_TYPES, buildReport, toCsv, toExcelXml, toHtml, reportFileName } from './reports.js';
import * as P from './platform.js';
import * as I from './integrations.js';
import { sampleEmails, sampleReply } from './samples.js';

const store = new Store(indexedDbPersist());
const ui = { view: 'today', inboxFilter: 'all', taskFilter: 'open', approvalTab: 'pending', planRange: 'day', planFrom: isoDate(new Date()), reportType: 'weekly', syncing: false, syncMsg: '', sheet: null };
const $app = () => document.getElementById('app');

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const S = () => store.state;
const ICON = {
  today: '<path d="M4 5h16v15H4zM4 9h16M9 3v4M15 3v4" />',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5" />',
  approve: '<path d="M9 12l2 2 4-4M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" />',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />',
  plan: '<path d="M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />',
  followups: '<path d="M4 4h16v12H7l-3 3zM8 9h8M8 12h5" />',
  projects: '<path d="M3 7h7l2 2h9v10H3z" />',
  assistant: '<path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z" />',
  reports: '<path d="M5 20V10M12 20V4M19 20v-7" />',
  settings: '<path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />',
  audit: '<path d="M12 8v4l3 3M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3" />',
  sync: '<path d="M20 11a8 8 0 0 0-14.9-3M4 5v3h3M4 13a8 8 0 0 0 14.9 3M20 19v-3h-3" />',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" />',
  plus: '<path d="M12 5v14M5 12h14" />',
  check: '<path d="M5 12l5 5 9-10" />',
};
const icon = (n, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${ICON[n] || ''}</svg>`;
const VIEWS = [
  ['today', 'Today'], ['inbox', 'Inbox'], ['approve', 'Approve'], ['tasks', 'Tasks'], ['plan', 'Plan'],
  ['followups', 'Follow-ups'], ['projects', 'Projects'], ['assistant', 'Assistant'], ['reports', 'Reports'], ['settings', 'Settings'], ['audit', 'Activity log'],
];
const openActs = () => S().activities.filter(a => a.status !== 'done' && a.status !== 'cancelled');
const pendingCount = () => S().proposals.filter(p => p.status === 'pending').length;
const followCount = () => S().followups.filter(f => f.status === 'open').length;

function toast(msg, ms = 2600) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), ms);
}
function fail(e) { console.error(e); toast(e?.message || String(e), 4500); }
function toLocalInput(iso) { if (!iso) return ''; const d = new Date(iso); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
function fromLocalInput(v) { return v ? new Date(v).toISOString() : null; }
const priPill = p => `<span class="pill ${esc(p)}">${esc(p)}</span>`;
function dueLabel(a, now = new Date()) {
  const t = a.kind === 'meeting' ? a.start : a.due;
  if (!t) return '<span class="muted">No deadline</span>';
  const d = new Date(t);
  const late = a.kind !== 'meeting' && d < now && a.status !== 'done';
  return `<span class="${late ? 'pill bad' : ''}">${late ? 'Overdue · ' : ''}${esc(relDay(d, now))}, ${esc(fmtTime(d))}</span>`;
}

// ---------- rendering ----------
function render() {
  const s = S();
  if (!s.user.onboarded) { $app().innerHTML = viewOnboarding(); return; }
  document.documentElement.dataset.theme = s.settings.theme === 'auto' ? '' : s.settings.theme;
  const title = (VIEWS.find(v => v[0] === ui.view) || [, 'WorkFlow AI'])[1];
  const navBtn = ([id, label], side) => {
    const n = id === 'approve' ? pendingCount() : id === 'followups' ? followCount() : 0;
    return `<button data-nav="${id}" class="${ui.view === id ? 'on' : ''}">${icon(id === 'approve' ? 'approve' : id)}<span>${label}</span>${n ? `<span class="badge">${n}</span>` : ''}</button>`;
  };
  const unread = s.notifications.filter(n => !n.read).length;
  const body = ({ today: viewToday, inbox: viewInbox, approve: viewApprove, tasks: viewTasks, plan: viewPlan, followups: viewFollowups, projects: viewProjects, assistant: viewAssistant, reports: viewReports, settings: viewSettings, audit: viewAudit }[ui.view] || viewToday)();
  const scrollY = window.scrollY;
  $app().innerHTML = `
  <div class="app">
    <aside class="side"><div class="logo">WorkFlow AI</div>${VIEWS.map(v => navBtn(v, true)).join('')}</aside>
    <div class="main">
      <header class="top">
        <h1>${esc(title)}</h1>
        <button class="iconbtn" data-action="sync" title="Sync email">${ui.syncing ? '<span class="spin"></span>' : icon('sync')}</button>
        <button class="iconbtn" data-action="notifications" title="Notifications">${icon('bell')}${unread ? `<span class="badge">${unread}</span>` : ''}</button>
        <button class="iconbtn" data-nav="assistant" title="Assistant">${icon('assistant')}</button>
      </header>
      ${ui.syncMsg ? `<div class="content" style="padding-bottom:0"><div class="banner">${ui.syncing ? '<span class="spin"></span>' : ''}<span>${esc(ui.syncMsg)}</span></div></div>` : ''}
      <main class="content">${body}</main>
    </div>
    <nav class="bottom">${VIEWS.slice(0, 4).map(v => navBtn(v)).join('')}<button data-action="more" class="${VIEWS.slice(4).some(v => v[0] === ui.view) ? 'on' : ''}">${icon('more')}<span>More</span>${followCount() ? '<span class="badge">' + followCount() + '</span>' : ''}</button></nav>
  </div>
  ${ui.sheet ? `<div class="sheet-wrap" data-action="close-sheet-bg"><div class="sheet" role="dialog">${ui.sheet()}</div></div>` : ''}`;
  window.scrollTo(0, scrollY);
}

function pasteSheet(pre) {
  return () => `<h3>Add an email</h3><p class="small muted" style="margin-top:0">Paste an email (or any message with instructions). WorkFlow AI will find the tasks and deadlines for you to approve. Tip: in Yahoo Mail, open an email, tap ⋯ then Share, and choose WorkFlow AI.</p>
  <form data-form="paste"><label class="f">Email text<textarea name="body" required style="min-height:180px">${esc(pre.body || '')}</textarea></label>
  <label class="f">Subject (optional)<input name="subject" value="${esc(pre.subject || '')}"></label>
  <div class="f2"><label class="f">From (optional)<input name="from" value="${esc(pre.from || '')}" placeholder="Name or email"></label><label class="f">Received<input type="datetime-local" name="date" value="${esc(toLocalInput(new Date().toISOString()))}"></label></div>
  <div class="row end"><button type="button" class="btn small" data-action="close-sheet">Cancel</button><button class="btn small primary">Find tasks</button></div></form>`;
}

function imapFields(a) {
  const preset = I.imapPreset(a.address || '');
  return `<label class="f">Email address<input name="address" type="email" autocomplete="email" inputmode="email" value="${esc(a.address || '')}" placeholder="you@company.com" data-imap-email></label>
    ${P.imapSupported ? `<label class="f">Password<input name="password" type="password" autocomplete="current-password" placeholder="Email password or app password"></label>
    <div class="small muted" data-imap-hint style="margin:-4px 0 10px">${esc(a.address ? (preset.note || '') : 'Gmail and Yahoo need an app password. Your password is stored encrypted on this phone only.')}</div>
    <details class="small"><summary class="muted">Server settings (optional)</summary>
      <div class="f2" style="margin-top:8px"><label class="f">IMAP server<input name="host" value="${esc(a.host || '')}" placeholder="${esc(preset.host || 'imap.company.com')}"></label><label class="f">Port<input name="port" type="number" value="${esc(a.port || 993)}"></label></div>
      <label class="f">Username (if different from email)<input name="user" value="${esc(a.user && a.user !== a.address ? a.user : '')}"></label>
    </details>` : ''}`;
}

function imapSheet(existing) {
  return () => `<h3>${existing ? 'Sign in again' : 'Sign in with email and password'}</h3>
    <p class="small muted" style="margin-top:0">Read-only. WorkFlow AI never sends, deletes or marks your email as read.</p>
    <form data-form="imap" data-id="${esc(existing?.id || '')}">${imapFields(existing || {})}
    <div class="row end"><button type="button" class="btn small" data-action="close-sheet">Cancel</button><button class="btn small primary">Sign in</button></div></form>`;
}

function viewOnboarding() {
  return `<div class="content"><div class="onboard card">
    <div class="logo-big">W</div>
    <h2 style="font-size:22px;text-transform:none;letter-spacing:0;color:var(--text)">Welcome to WorkFlow AI</h2>
    <p class="muted">WorkFlow AI reads your work email (read-only), finds instructions and deadlines, and proposes activities for you to approve. Nothing is added to your plan, and no email is ever sent, without your approval.</p>
    <form data-form="onboard">
      <label class="f">Your name<input name="name" required autocomplete="name" placeholder="e.g. Sam Moyo"></label>
      <label class="toggle"><span>Also load sample emails to explore</span><input type="checkbox" name="demo"></label>
      ${P.notifReadingSupported ? `<div class="row" style="margin-top:12px"><button class="btn primary" type="button" data-action="start-notif" style="flex:1">Start: read my email notifications</button></div>
      <p class="small muted">No login. WorkFlow AI reads the notifications from Yahoo Mail, Gmail, Outlook or your work email app and finds the tasks in them.</p>
      <details class="small" style="margin-top:6px"><summary class="muted">Other ways to start (optional)</summary><div style="margin-top:10px">${imapFields({})}
      <div class="row" style="margin-top:8px"><button class="btn" type="submit" style="flex:1">Sign in to an email account</button><button class="btn" type="button" data-action="start-local" style="flex:1">Start with nothing connected</button></div></div></details>`
      : P.isNative ? `<div class="row" style="margin-top:12px"><button class="btn primary" type="button" data-action="start-local" style="flex:1">Start</button></div>
      <p class="small muted">No login. In Yahoo Mail, Gmail or your work email app, open an email, tap Share and pick WorkFlow AI. It finds the tasks and deadlines in it. You can also paste an email's text in the Inbox.</p>
      <details class="small" style="margin-top:6px"><summary class="muted">Sign in to an email account instead (optional)</summary><div style="margin-top:10px">${imapFields({})}
      <div class="row" style="margin-top:8px"><button class="btn" type="submit" style="flex:1">Sign in to my email</button></div></div></details>`
      : `${imapFields({})}<div class="row end" style="margin-top:12px"><button class="btn primary" type="submit" style="flex:1">${P.imapSupported ? 'Sign in to my email' : 'Get started'}</button></div>
      <div class="row" style="margin-top:10px"><button class="btn" type="button" data-action="start-local" style="flex:1">Start without email sign-in</button></div>`}
    </form>
  </div></div>`;
}

function viewToday() {
  const s = S(); const now = new Date(); const b = briefing(s, now);
  const tomorrow = addDays(startOfDay(now), 1);
  const todayActs = openActs().filter(a => { const t = a.kind === 'meeting' ? a.start : (a.scheduledStart || a.due); return t && new Date(t) < tomorrow; }).sort((x, y) => new Date(x.kind === 'meeting' ? x.start : x.due || x.scheduledStart) - new Date(y.kind === 'meeting' ? y.start : y.due || y.scheduledStart));
  const high = openActs().filter(a => a.priority === 'High');
  const emailsToday = s.emails.filter(e => new Date(e.date) >= startOfDay(now));
  const needAction = s.emails.filter(e => e.analysis?.actionRequired);
  const unanswered = s.followups.filter(f => f.status === 'open' && f.type === 'reply');
  const weekStart = startOfWeek(now);
  const doneWeek = s.activities.filter(a => a.status === 'done' && a.completedAt && new Date(a.completedAt) >= weekStart).length;
  const total = s.activities.filter(a => a.status !== 'cancelled').length;
  const done = s.activities.filter(a => a.status === 'done').length;
  const trend = [...Array(7)].map((_, i) => { const d = addDays(weekStart, i - 0); return { label: d.toLocaleDateString(undefined, { weekday: 'narrow' }), n: s.activities.filter(a => a.completedAt && startOfDay(a.completedAt).getTime() === d.getTime()).length }; });
  const max = Math.max(1, ...trend.map(t => t.n));
  const banner = P.notifReadingSupported && !P.notifAccess() ? `<div class="card"><b>Turn on notification reading</b><p class="small muted" style="margin:4px 0 10px">WorkFlow AI finds tasks in the notifications from your email apps. No login needed.</p><button class="btn primary small" data-action="notif-guide">Turn on</button></div>`
    : P.notifReadingSupported && !s.emails.some(e => e.provider === 'notification') ? `<div class="banner"><span>✅ Reading your email notifications. New emails will appear here as they arrive.</span></div>`
    : !s.accounts.some(a => a.provider !== 'demo') ? `<div class="card"><b>Add work from an email</b><p class="small muted" style="margin:4px 0 10px">Share an email from Yahoo Mail (⋯ › Share › WorkFlow AI), or paste it here. You can also sign in to your email in Settings.</p><div class="row"><button class="btn primary small" data-action="paste-email">Paste an email</button><button class="btn small" data-action="new-activity">Add a task</button></div></div>` : '';
  return `${banner}
  <div class="card brief"><h2>AI briefing · ${esc(fmtDate(now))}</h2><p>${esc(briefingText(s, now))}</p></div>
  <div class="stats">
    <button class="stat" data-nav="tasks" data-filter="today"><b>${todayActs.length}</b><span>Today</span></button>
    <button class="stat warn" data-nav="tasks" data-filter="high"><b>${high.length}</b><span>High priority</span></button>
    <button class="stat bad" data-nav="tasks" data-filter="overdue"><b>${b.overdue.length}</b><span>Overdue</span></button>
    <button class="stat" data-nav="approve"><b>${b.pending.length}</b><span>To approve</span></button>
  </div>
  <div class="section-title">Today's activities <button class="btn small ghost" data-action="new-activity">${icon('plus', 'width=16 height=16')} Add</button></div>
  <div class="card">${todayActs.length ? `<div class="list">${todayActs.map(actItem).join('')}</div>` : '<div class="empty"><b>Nothing scheduled for today</b>Approved activities due today and meetings show here.</div>'}</div>
  ${b.top.length ? `<div class="section-title">Recommended work order</div><div class="card"><div class="list">${b.top.map((a, i) => `<div class="item" data-open-activity="${a.id}"><b class="muted">${i + 1}</b><div class="body"><div class="title">${esc(a.title)}</div><div class="meta">${priPill(a.priority)} ${dueLabel(a)}</div></div></div>`).join('')}</div></div>` : ''}
  <div class="grid two">
    <div><div class="section-title">Upcoming deadlines</div><div class="card">${b.soon.length ? `<div class="list">${b.soon.slice(0, 6).map(actItem).join('')}</div>` : '<div class="empty">No deadlines in the next 7 days.</div>'}</div></div>
    <div><div class="section-title">Follow-ups</div><div class="card">${b.follow.length ? `<div class="list">${b.follow.slice(0, 5).map(fuItem).join('')}</div>` : '<div class="empty">No open follow-ups.</div>'}</div></div>
  </div>
  <div class="grid two">
    <div class="card"><h2>Email overview</h2><dl class="kv"><dt>Analysed today</dt><dd><b>${emailsToday.length}</b> (${s.emails.length} total)</dd><dt>Need action</dt><dd><b>${needAction.length}</b></dd><dt>Unanswered</dt><dd><b>${unanswered.length}</b></dd><dt>New instructions</dt><dd><b>${b.pending.length}</b> waiting for approval</dd></dl></div>
    <div class="card"><h2>Work performance</h2><dl class="kv"><dt>Completed</dt><dd><b>${done}</b> · this week ${doneWeek}</dd><dt>Pending</dt><dd><b>${openActs().length}</b></dd><dt>Overdue</dt><dd><b>${b.overdue.length}</b></dd><dt>Completion rate</dt><dd><b>${total ? Math.round(100 * done / total) : 0}%</b></dd></dl>
      <div class="bars" style="margin-top:12px">${trend.map(t => `<div><i style="height:${Math.round(70 * t.n / max)}%"></i>${esc(t.label)}</div>`).join('')}</div></div>
  </div>`;
}

function actItem(a) {
  const done = a.status === 'done';
  return `<div class="item ${done ? 'done' : ''}" data-open-activity="${a.id}">
    <button class="check ${done ? 'on' : ''}" data-toggle-done="${a.id}" aria-label="Mark done">${done ? icon('check', 'width=14 height=14') : ''}</button>
    <div class="body"><div class="title">${a.kind === 'meeting' ? '📅 ' : ''}${esc(a.title)}</div>
    <div class="meta">${priPill(a.priority)} ${dueLabel(a)} ${a.project ? `<span>${esc(a.project)}</span>` : ''} ${a.status === 'in_progress' ? '<span class="pill">In progress</span>' : ''}</div></div></div>`;
}
function fuItem(f) {
  const label = { reply: 'Reply needed', awaiting: 'Waiting for reply', approval: 'Approval pending' }[f.type] || f.type;
  const late = new Date(f.dueAt) < new Date();
  return `<div class="item" data-open-followup="${f.id}"><div class="body"><div class="title">${esc(f.subject || '(no subject)')}</div>
    <div class="meta"><span class="pill ${f.type === 'awaiting' ? 'grey' : 'warn'}">${label}</span><span>${esc(displayName(f.counterpart))}</span><span class="${late ? 'pill bad' : ''}">${late ? 'Overdue · ' : ''}${esc(relDay(f.dueAt))}</span></div></div></div>`;
}

function viewInbox() {
  const s = S();
  const filters = [['all', 'All'], ['action', 'Needs action'], ['reply', 'Needs reply'], ['review', 'Check AI'], ...CATEGORIES.map(c => [c, c])];
  let list = s.emails;
  const mailAccts = s.accounts.filter(a => s.emails.some(e => e.accountId === a.id));
  if (ui.inboxAccount && ui.inboxAccount !== 'all') list = list.filter(e => e.accountId === ui.inboxAccount);
  if (ui.inboxFilter === 'action') list = list.filter(e => e.analysis?.actionRequired);
  else if (ui.inboxFilter === 'reply') list = list.filter(e => e.analysis?.responseRequired);
  else if (ui.inboxFilter === 'review') list = list.filter(e => e.analysis?.needsReview);
  else if (ui.inboxFilter !== 'all') list = list.filter(e => e.analysis?.category === ui.inboxFilter);
  const accts = s.accounts;
  return `<div class="card"><div class="row"><div class="body" style="flex:1">${accts.length ? accts.map(a => `<div class="small"><b>${esc(a.provider === 'demo' ? 'Sample inbox' : a.provider === 'gmail' ? 'Gmail' : a.provider === 'imap' ? (a.label || 'Email') : a.provider === 'notification' ? `${a.label} (notifications)` : 'Outlook')}</b> ${esc(a.address || '')} · ${a.status === 'connected' ? `last sync ${a.lastSync ? esc(relDay(a.lastSync)) + ' ' + esc(fmtTime(a.lastSync)) : 'never'}` : `<span class="pill bad">${esc(a.status === 'reauth' ? 'Sign in again' : 'Sync error')}</span>`}</div>`).join('') : '<span class="muted small">No email accounts connected.</span>'}</div>
    <button class="btn small" data-action="paste-email">Paste email</button><button class="btn small primary" data-action="sync">${icon('sync', 'width=16 height=16')} Sync</button></div></div>
  ${mailAccts.length > 1 ? `<div class="tabs">${[['all', 'All accounts'], ...mailAccts.map(a => [a.id, a.provider === 'demo' ? 'Sample inbox' : a.provider === 'notification' && a.address !== a.label ? `${a.label} · ${a.address}` : a.address])].map(([k, l]) => `<button data-inbox-account="${esc(k)}" class="${(ui.inboxAccount || 'all') === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>` : ''}
  <div class="tabs">${filters.map(([k, l]) => `<button data-inbox-filter="${esc(k)}" class="${ui.inboxFilter === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
  <div class="card">${list.length ? `<div class="list">${list.slice(0, 300).map(emailItem).join('')}</div>` : `<div class="empty"><b>No emails here</b>${s.accounts.length ? 'Pull to sync or change the filter.' : 'Connect an account in Settings, or load sample emails.'}</div>`}</div>`;
}
function emailItem(e) {
  const a = e.analysis || {};
  return `<div class="item" data-open-email="${e.id}"><div class="body">
    <div class="row" style="gap:6px"><span class="title" style="flex:1">${esc(e.subject || '(no subject)')}</span><span class="small muted">${esc(relDay(e.date))}</span></div>
    <div class="meta"><span>${esc(displayName(e.from))}</span>${S().accounts.length > 1 ? `<span class="pill grey">${esc((S().accounts.find(a => a.id === e.accountId) || {}).address || e.provider)}</span>` : ''}<span class="pill ${a.actionRequired ? 'warn' : 'grey'}">${esc(a.category || 'Not analysed')}</span>${a.deadline ? `<span>Due ${esc(fmtDate(a.deadline.iso))}</span>` : ''}${a.needsReview ? '<span class="pill warn">Check</span>' : ''}${e.attachments?.length ? '<span>📎</span>' : ''}</div>
    <div class="small muted" style="margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.snippet || '')}</div></div></div>`;
}

function viewApprove() {
  const s = S();
  const tabs = [['pending', `Pending (${pendingCount()})`], ['approved', 'Approved'], ['rejected', 'Rejected']];
  const list = s.proposals.filter(p => p.status === ui.approvalTab);
  return `<div class="tabs">${tabs.map(([k, l]) => `<button data-approval-tab="${k}" class="${ui.approvalTab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${ui.approvalTab === 'pending' && list.length > 1 ? `<div class="row end" style="margin-bottom:8px"><button class="btn small" data-action="approve-all-clear">Approve all without warnings</button></div>` : ''}
  ${list.length ? list.map(proposalCard).join('') : `<div class="card empty"><b>${ui.approvalTab === 'pending' ? 'All caught up' : 'Nothing here yet'}</b>${ui.approvalTab === 'pending' ? 'New proposals appear here when emails with instructions arrive.' : ''}</div>`}`;
}
function proposalCard(p) {
  const email = S().emails.find(e => e.id === p.sourceEmailId);
  return `<div class="card">
    <div class="row" style="align-items:flex-start"><div style="flex:1"><div class="title" style="font-weight:700;font-size:16px">${esc(p.title)}</div>
    <div class="meta small muted" style="margin-top:4px;display:flex;gap:8px;flex-wrap:wrap">${priPill(p.priority)}<span>${p.kind === 'meeting' ? 'Meeting' : 'Task'}</span>${p.due ? `<span>${p.kind === 'meeting' ? 'Starts' : 'Due'} ${esc(fmtDate(p.due, true))}</span>` : '<span>No deadline</span>'}${p.project ? `<span>📁 ${esc(p.project)}</span>` : ''}<span>👤 ${esc(p.responsible || 'Unknown')}</span></div></div></div>
    ${p.description ? `<div class="quote">${esc(p.description)}</div>` : ''}
    <dl class="kv">${p.deliverable ? `<dt>Deliverable</dt><dd>${esc(p.deliverable)}</dd>` : ''}${p.estimateMin ? `<dt>Estimate</dt><dd>${esc(p.estimateMin)} min</dd>` : ''}${p.followUp ? `<dt>Follow up</dt><dd>${esc(fmtDate(p.followUp))} (suggested)</dd>` : ''}${p.dependencies?.length ? `<dt>Depends on</dt><dd>${esc(p.dependencies.join('; '))}</dd>` : ''}${email ? `<dt>Source</dt><dd><a href="#" data-open-email="${email.id}">${esc(email.subject)}</a> · ${esc(displayName(email.from))}</dd>` : ''}</dl>
    ${p.review?.length ? `<div class="review"><b>Please check</b><ul>${p.review.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
    ${p.status === 'pending' ? `<div class="row end" style="margin-top:10px"><button class="btn bad small" data-reject="${p.id}">Reject</button><button class="btn small" data-edit-proposal="${p.id}">Edit</button><button class="btn ok small" data-approve="${p.id}">${icon('check', 'width=16 height=16')} Approve</button></div>`
      : `<div class="small muted" style="margin-top:8px">${p.status === 'approved' ? 'Approved' : 'Rejected'} ${esc(fmtDate(p.decidedAt, true))}${p.edits ? ` · edited: ${esc(Object.keys(p.edits).join(', '))}` : ''}${p.rejectReason ? ` · ${esc(p.rejectReason)}` : ''}</div>`}
  </div>`;
}

function viewTasks() {
  const now = new Date(); const tomorrow = addDays(startOfDay(now), 1);
  const filters = [['open', 'Open'], ['today', 'Today'], ['overdue', 'Overdue'], ['upcoming', 'Upcoming'], ['high', 'High priority'], ['nodate', 'No deadline'], ['meetings', 'Meetings'], ['done', 'Done']];
  let list = S().activities;
  const f = ui.taskFilter;
  const t = a => new Date(a.kind === 'meeting' ? a.start : a.due);
  if (f === 'done') list = list.filter(a => a.status === 'done');
  else {
    list = list.filter(a => a.status !== 'done' && a.status !== 'cancelled');
    if (f === 'today') list = list.filter(a => (a.due || a.start) && t(a) < tomorrow);
    if (f === 'overdue') list = list.filter(a => a.kind !== 'meeting' && a.due && t(a) < now);
    if (f === 'upcoming') list = list.filter(a => (a.due || a.start) && t(a) >= tomorrow);
    if (f === 'high') list = list.filter(a => a.priority === 'High');
    if (f === 'nodate') list = list.filter(a => !a.due && a.kind !== 'meeting');
    if (f === 'meetings') list = list.filter(a => a.kind === 'meeting');
  }
  list = [...list].sort((a, b) => f === 'done' ? new Date(b.completedAt) - new Date(a.completedAt) : ((a.due || a.start) ? t(a) : Infinity) - ((b.due || b.start) ? t(b) : Infinity));
  return `<div class="row" style="margin-bottom:8px"><div class="tabs" style="flex:1;padding-bottom:0">${filters.map(([k, l]) => `<button data-task-filter="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
  <div class="row end" style="margin-bottom:8px"><button class="btn small primary" data-action="new-activity">${icon('plus', 'width=16 height=16')} New activity</button></div>
  <div class="card">${list.length ? `<div class="list">${list.map(actItem).join('')}</div>` : '<div class="empty"><b>No activities</b>Approve proposals or add an activity.</div>'}</div>`;
}

function viewPlan() {
  const s = S();
  const ranges = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
  const proposed = s.plans.find(p => p.status === 'proposed' && p.range === ui.planRange);
  const approved = s.plans.find(p => p.status === 'approved' && p.range === ui.planRange && p.from === startDateFor(ui.planRange, ui.planFrom));
  const plan = proposed || approved;
  return `<div class="tabs">${ranges.map(([k, l]) => `<button data-plan-range="${k}" class="${ui.planRange === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  <div class="card"><div class="row"><label class="f" style="margin:0;flex:1">Starting<input type="date" class="input" data-plan-from value="${esc(ui.planFrom)}"></label>
  <button class="btn primary" data-action="generate-plan" style="align-self:flex-end">Generate plan</button></div>
  <p class="small muted" style="margin:8px 0 0">Plans use your approved activities, deadlines, priorities, meetings and working hours (${esc(s.settings.workStart)} to ${esc(s.settings.workEnd)}). A plan is only a proposal until you approve it.</p></div>
  ${plan ? planView(plan) : '<div class="card empty"><b>No plan yet</b>Tap Generate plan to get a realistic schedule.</div>'}`;
}
function startDateFor(range, from) {
  // Plans never start in the past.
  const d = new Date(Math.max(new Date(from + 'T00:00').getTime(), startOfDay(new Date()).getTime()));
  return isoDate(d);
}
function planView(plan) {
  const days = plan.days.filter(d => d.items.length || plan.range === 'day');
  return `<div class="card"><div class="row"><div style="flex:1"><b>${plan.status === 'approved' ? '✅ Approved plan' : 'Proposed plan'}</b><div class="small muted">${esc(plan.range)} from ${esc(fmtDate(plan.from + 'T00:00'))} · generated ${esc(fmtTime(plan.generatedAt))}</div></div>
  ${plan.status === 'proposed' ? `<button class="btn small bad" data-action="discard-plan" data-id="${plan.id}">Discard</button><button class="btn small ok" data-action="approve-plan" data-id="${plan.id}">Approve plan</button>` : ''}</div></div>
  ${plan.conflicts.length ? `<div class="card"><h2>Conflicts</h2>${plan.conflicts.map(c => `<div class="conflict">${esc(c.message)}</div>`).join('')}</div>` : ''}
  ${days.map(d => `<div class="section-title">${esc(fmtDate(d.date + 'T00:00'))}${d.dayOff ? ' · day off' : ''}</div><div class="card timeline">${d.items.length ? d.items.map(it => `<div class="slot ${it.kind}" data-open-activity="${it.activityId}"><div class="time">${esc(fmtTime(it.start))} – ${esc(fmtTime(it.end))}</div><div class="body"><div class="title">${esc(it.title)}</div>${it.priority ? `<div class="meta">${priPill(it.priority)}</div>` : ''}</div></div>`).join('') : '<div class="empty">Nothing planned.</div>'}</div>`).join('')}
  ${plan.unscheduled.length ? `<div class="section-title">Could not fit</div><div class="card"><div class="list">${plan.unscheduled.map(u => `<div class="item" data-open-activity="${u.activityId}"><div class="body"><div class="title">${esc(u.title)}</div><div class="meta"><span>${esc(u.reason)}</span><span>Suggested: ${esc(fmtDate(u.suggestion + 'T00:00'))}</span></div></div></div>`).join('')}</div></div>` : ''}`;
}

function viewFollowups() {
  const s = S();
  const open = s.followups.filter(f => f.status === 'open').sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  const closed = s.followups.filter(f => f.status !== 'open').slice(0, 30);
  const group = (type, title, hint) => { const l = open.filter(f => f.type === type); return `<div class="section-title">${title} (${l.length})</div><div class="card">${l.length ? `<div class="list">${l.map(fuItem).join('')}</div>` : `<div class="empty small">${hint}</div>`}</div>`; };
  return `<p class="small muted">Follow-ups are detected from your email threads and close automatically when a reply arrives in the same thread. WorkFlow AI never sends follow-up emails for you.</p>
  ${group('reply', 'Emails needing your reply', 'No emails waiting on your reply.')}
  ${group('awaiting', 'Waiting for others', 'You are not waiting on anyone.')}
  ${group('approval', 'Pending approvals', 'No approvals requested from you.')}
  ${closed.length ? `<div class="section-title">Recently resolved</div><div class="card"><div class="list">${closed.map(f => `<div class="item" data-open-followup="${f.id}"><div class="body"><div class="title">${esc(f.subject)}</div><div class="meta"><span>${esc(f.resolution || f.status)}</span><span>${esc(fmtDate(f.resolvedAt))}</span></div></div></div>`).join('')}</div></div>` : ''}`;
}

function viewProjects() {
  const s = S(); const now = new Date();
  const show = s.projects.filter(p => ui.showArchived || !p.archived);
  return `<div class="row end" style="margin-bottom:10px"><label class="small muted row" style="gap:6px"><input type="checkbox" data-action="toggle-archived" ${ui.showArchived ? 'checked' : ''}> Show archived</label><span class="spacer"></span><button class="btn small primary" data-action="new-project">${icon('plus', 'width=16 height=16')} New project</button></div>
  ${show.length ? `<div class="grid two">${show.map(p => {
    const pa = s.activities.filter(a => a.projectId === p.id);
    const done = pa.filter(a => a.status === 'done').length; const od = pa.filter(a => a.status !== 'done' && a.due && new Date(a.due) < now).length;
    const pct = pa.length ? Math.round(100 * done / pa.length) : 0;
    return `<div class="card" data-open-project="${p.id}" style="cursor:pointer"><div class="row"><span class="dot" style="background:${esc(p.color)}"></span><b style="flex:1">${esc(p.name)}</b>${p.archived ? '<span class="pill grey">Archived</span>' : ''}${od ? `<span class="pill bad">${od} overdue</span>` : ''}</div>
    <div class="small muted" style="margin:6px 0">${pa.length - done} open · ${done} done</div><div class="progress"><i style="width:${pct}%"></i></div></div>`;
  }).join('')}</div>` : '<div class="card empty"><b>No projects yet</b>Projects are suggested from emails, or create one here.</div>'}`;
}

function viewAssistant() {
  const chat = S().chat;
  return `<div class="chat">${chat.length ? '' : `<div class="msg ai">Hi${S().user.name ? ' ' + esc(S().user.name.split(' ')[0]) : ''}. I answer from your own tasks, emails and follow-ups only. Ask me anything below.</div>`}
  ${chat.slice(-40).map(m => m.role === 'user' ? `<div class="msg me">${esc(m.text)}</div>` : `<div class="msg ai">${esc(m.text)}${m.items?.length ? `<ul>${m.items.map(i => `<li data-open-ref="${esc(i.type)}:${esc(i.id)}">${esc(i.label)}</li>`).join('')}</ul>` : ''}</div>`).join('')}</div>
  <div class="chips" style="margin:14px 0">${SUGGESTIONS.map(q => `<button class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join('')}</div>
  <form class="composer" data-form="ask"><input class="input" name="q" placeholder="Ask about your work…" autocomplete="off" style="margin:0"><button class="btn primary" type="submit">Ask</button></form>`;
}

function viewReports() {
  let r; try { r = buildReport(ui.reportType, S()); } catch (e) { r = null; }
  return `<div class="tabs">${REPORT_TYPES.map(t => `<button data-report="${t.id}" class="${ui.reportType === t.id ? 'on' : ''}">${t.label}</button>`).join('')}</div>
  ${r ? `<div class="card"><div class="row"><b style="flex:1">${esc(r.title)}</b></div>
  <dl class="kv" style="margin:10px 0">${r.summary.map(([k, v]) => `<dt>${esc(k)}</dt><dd><b>${esc(v)}</b></dd>`).join('')}</dl>
  <div class="row" style="margin-bottom:10px"><button class="btn small" data-export="xls">Export Excel</button><button class="btn small" data-export="csv">Export CSV</button><button class="btn small" data-export="pdf">Print / save PDF</button></div>
  <div class="scroll-x"><table class="t"><thead><tr>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.rows.length ? r.rows.slice(0, 200).map(x => `<tr>${x.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${r.columns.length}" class="muted">No records in this period.</td></tr>`}</tbody></table></div></div>` : ''}`;
}

function viewSettings() {
  const s = S(); const st = s.settings;
  const ns = P.notificationStatus();
  const chip = (field, key, label, list) => `<button type="button" class="chip ${list.includes(key) ? 'on' : ''}" data-chip="${field}" data-key="${key}">${label}</button>`;
  return `
  <div class="section-title">Email accounts</div>
  <div class="card">
    ${s.accounts.length ? `<div class="list">${s.accounts.map(a => `<div class="item"><div class="body"><div class="title">${esc(a.provider === 'demo' ? 'Sample inbox (simulated)' : a.provider === 'gmail' ? 'Gmail' : a.provider === 'imap' ? (a.label || 'Email') + ' (password sign-in)' : a.provider === 'notification' ? `${a.label} (from notifications)` : 'Outlook')} ${a.address ? '· ' + esc(a.address) : ''}</div><div class="meta"><span class="pill ${a.status === 'connected' ? 'ok' : 'bad'}">${esc(a.status)}</span>${a.lastSync ? `<span>Synced ${esc(fmtDate(a.lastSync, true))}</span>` : ''}${a.error ? `<span>${esc(a.error)}</span>` : ''}</div></div>${a.provider === 'imap' ? `<label class="small row" style="gap:4px"><input type="checkbox" data-notify-acct="${a.id}" ${a.notify !== false ? 'checked' : ''}> New-mail alerts</label>` : ''}${a.status === 'reauth' ? `<button class="btn small" data-reconnect="${a.id}">Sign in</button>` : ''}<button class="btn small bad" data-disconnect="${a.id}">Remove</button></div>`).join('')}</div>` : '<p class="muted small">No accounts yet.</p>'}
    <div class="row" style="margin-top:10px">${P.imapSupported ? '<button class="btn primary" data-action="connect-imap">Add an email account</button>' : ''}<button class="btn" data-action="connect-gmail">Connect Gmail</button><button class="btn" data-action="connect-outlook">Connect Outlook</button>${s.accounts.some(a => a.provider === 'demo') ? '<button class="btn" data-action="simulate-reply">Simulate a reply</button>' : '<button class="btn" data-action="load-demo">Load sample emails</button>'}</div>
    <p class="small muted">Add as many accounts as you like; each keeps its own inbox (filter in Inbox). For password sign-in accounts, the phone checks for new mail about every 15 minutes, even when the app is closed, and notifies you. Read-only: WorkFlow AI never sends, forwards, deletes or changes email.</p>
  </div>
  ${P.notifReadingSupported ? `<div class="section-title">Notification reading (no login)</div>
  <div class="card"><div class="row"><span style="flex:1">Status: <b>${P.notifAccess() ? 'On' : 'Off'}</b></span><button class="btn small" data-action="notif-guide">${P.notifAccess() ? 'Help' : 'Turn on'}</button></div>
    <label class="toggle"><span>Read email apps (Yahoo Mail, Gmail, Outlook, Samsung Email, work mail apps)</span><input type="checkbox" data-notif-opt="notifEmail" ${st.notifEmail !== false ? 'checked' : ''}></label>
    <label class="toggle"><span>Also read WhatsApp, Teams, Slack, Telegram and SMS</span><input type="checkbox" data-notif-opt="notifChat" ${st.notifChat ? 'checked' : ''}></label>
    <label class="toggle"><span>Alert me when a message looks like a task</span><input type="checkbox" data-notif-opt="notifAlerts" ${st.notifAlerts !== false ? 'checked' : ''}></label>
    <p class="small muted" style="margin-bottom:0">Notifications only show the start of long emails. For the full text, open the email and Share it to WorkFlow AI.</p></div>` : ''}
  <form data-form="settings">
  <div class="section-title">Profile</div>
  <div class="card"><label class="f">Name<input name="user.name" value="${esc(s.user.name)}"></label><label class="f">My email addresses (comma separated)<input name="user.emails" value="${esc(s.user.emails.join(', '))}"></label><label class="f">VIP senders (always important)<input name="vipSenders" value="${esc((st.vipSenders || []).join(', '))}" placeholder="boss@company.com"></label></div>
  <div class="section-title">Developer keys for email sign-in</div>
  <div class="card"><p class="small muted" style="margin-top:0">Gmail and Outlook need free app registrations that you own. The setup guide explains each step.</p>
    <label class="f">Google OAuth client ID (Android type)<input name="googleClientId" value="${esc(st.googleClientId)}" placeholder="xxxx.apps.googleusercontent.com"></label>
    <label class="f">Google web client ID (web version only)<input name="googleWebClientId" value="${esc(st.googleWebClientId)}"></label>
    <div class="f2"><label class="f">Microsoft application (client) ID<input name="microsoftClientId" value="${esc(st.microsoftClientId)}"></label><label class="f">Microsoft tenant<input name="microsoftTenant" value="${esc(st.microsoftTenant)}" placeholder="common"></label></div>
    <label class="f">Look back when first syncing (days)<input type="number" min="1" max="90" name="syncDays" value="${esc(st.syncDays)}"></label>
    <label class="f">Auto-sync while open (minutes, 0 = off)<input type="number" min="0" max="240" name="autoSyncMinutes" value="${esc(st.autoSyncMinutes)}"></label></div>
  <div class="section-title">AI analysis</div>
  <div class="card"><label class="f">Engine<select name="aiProvider"><option value="rules" ${st.aiProvider === 'rules' ? 'selected' : ''}>Built-in rules (offline, private)</option><option value="openai" ${st.aiProvider === 'openai' ? 'selected' : ''}>OpenAI (more accurate, sends email text to OpenAI)</option></select></label>
    <label class="f">OpenAI API key<input type="password" name="openaiKey" value="${esc(st.openaiKey)}" autocomplete="off" placeholder="sk-…"></label>
    <div class="f2"><label class="f">Model<input name="openaiModel" value="${esc(st.openaiModel)}"></label><label class="f">API base URL<input name="openaiBase" value="${esc(st.openaiBase)}"></label></div>
    <button type="button" class="btn small" data-action="test-openai">Test OpenAI key</button>
    <label class="f" style="margin-top:10px">Date format in emails<select name="dateFormat"><option value="DMY" ${st.dateFormat === 'DMY' ? 'selected' : ''}>Day/Month/Year (15/12/2026)</option><option value="MDY" ${st.dateFormat === 'MDY' ? 'selected' : ''}>Month/Day/Year (12/15/2026)</option></select></label></div>
  <div class="section-title">Working hours</div>
  <div class="card"><div class="f2"><label class="f">Start<input type="time" name="workStart" value="${esc(st.workStart)}"></label><label class="f">End<input type="time" name="workEnd" value="${esc(st.workEnd)}"></label><label class="f">Lunch at<input type="time" name="lunchStart" value="${esc(st.lunchStart)}"></label><label class="f">Lunch minutes<input type="number" min="0" max="180" name="lunchMinutes" value="${esc(st.lunchMinutes)}"></label></div>
    <div class="chips">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => chip('workDays', i, d, st.workDays)).join('')}</div></div>
  <div class="section-title">Reminders & notifications</div>
  <div class="card">
    <div class="small muted">Default task reminders</div><div class="chips" style="margin:6px 0 12px">${OFFSETS.map(o => chip('defaultReminders', o.key, o.label, st.defaultReminders)).join('')}</div>
    <div class="small muted">Meeting reminders</div><div class="chips" style="margin:6px 0 12px">${OFFSETS.map(o => chip('meetingReminders', o.key, o.label, st.meetingReminders)).join('')}</div>
    <label class="toggle"><span>Daily overdue reminders</span><input type="checkbox" name="overdueReminders" ${st.overdueReminders ? 'checked' : ''}></label>
    <label class="toggle"><span>Morning briefing notification</span><input type="checkbox" name="briefingEnabled" ${st.briefingEnabled ? 'checked' : ''}></label>
    <label class="f">Briefing time<input type="time" name="briefingTime" value="${esc(st.briefingTime)}"></label>
    <label class="toggle"><span>Quiet hours</span><input type="checkbox" name="quietEnabled" ${st.quietEnabled ? 'checked' : ''}></label>
    <div class="f2"><label class="f">From<input type="time" name="quietStart" value="${esc(st.quietStart)}"></label><label class="f">Until<input type="time" name="quietEnd" value="${esc(st.quietEnd)}"></label></div>
    <div class="small muted">Notifications: <b>${esc(ns.notifications || 'unknown')}</b>${P.isNative ? ` · exact alarms: <b>${esc(ns.exactAlarms)}</b> · scheduled: <b>${esc(ns.scheduled ?? 0)}</b>` : ' · in the browser, reminders only fire while this tab is open'}</div>
    <div class="row" style="margin-top:8px"><button type="button" class="btn small" data-action="notif-permission">Allow notifications</button>${P.isNative ? '<button type="button" class="btn small" data-action="exact-alarms">Allow exact alarms</button>' : ''}<button type="button" class="btn small" data-action="test-notification">Send test notification</button></div>
  </div>
  <div class="section-title">Appearance</div>
  <div class="card"><label class="f">Theme<select name="theme"><option value="auto" ${st.theme === 'auto' ? 'selected' : ''}>Match device</option><option value="light" ${st.theme === 'light' ? 'selected' : ''}>Light</option><option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>Dark</option></select></label></div>
  <div class="row end" style="margin:12px 0"><button class="btn primary" type="submit">Save settings</button></div>
  </form>
  <div class="section-title">Data</div>
  <div class="card"><p class="small muted" style="margin-top:0">Your data is stored on this device. Back it up regularly.</p><div class="row"><button class="btn small" data-action="export-backup">Export backup</button><label class="btn small">Import backup<input type="file" accept=".json,application/json" data-action="import-backup" hidden></label><button class="btn small bad" data-action="reset">Erase all data</button></div></div>
  <p class="small muted" style="text-align:center">WorkFlow AI ${esc(P.appInfo().version || '')} · ${esc(P.platformName)}</p>`;
}

function viewAudit() {
  const a = S().audit.slice(0, 300);
  return `<p class="small muted">Every approval, edit, rejection and change is recorded here.</p><div class="card">${a.length ? `<div class="list">${a.map(x => `<div class="item"><div class="body"><div class="title" style="font-weight:500">${esc(x.action.replace(/[._]/g, ' '))}</div><div class="meta"><span>${esc(fmtDate(x.at, true))}</span><span>${esc(x.detail || '')}</span></div></div></div>`).join('')}</div>` : '<div class="empty">No activity yet.</div>'}</div>`;
}

// ---------- sheets ----------
function openSheet(fn) { ui.sheet = fn; render(); }
function closeSheet() { ui.sheet = null; render(); }

function emailSheet(id) {
  const e = S().emails.find(x => x.id === id); if (!e) return () => '<p>Email not found.</p>';
  return () => {
    const a = e.analysis || {};
    const props = S().proposals.filter(p => p.sourceEmailId === e.id);
    return `<h3>${esc(e.subject || '(no subject)')}</h3>
    <dl class="kv"><dt>From</dt><dd>${esc(e.from)}</dd><dt>To</dt><dd>${esc((e.to || []).join(', '))}</dd>${e.cc?.length ? `<dt>Cc</dt><dd>${esc(e.cc.join(', '))}</dd>` : ''}<dt>Date</dt><dd>${esc(fmtDate(e.date, true))}</dd>${e.attachments?.length ? `<dt>Attachments</dt><dd>${esc(e.attachments.map(x => x.name).join(', '))}</dd>` : ''}</dl>
    <div class="card" style="background:var(--bg);box-shadow:none;margin-top:12px"><h2>AI analysis (${esc(a.analysedBy === 'ai' ? 'OpenAI' : 'built-in rules')})</h2>
      <dl class="kv"><dt>Category</dt><dd>${esc(a.category)}</dd><dt>Work related</dt><dd>${a.workRelated ? 'Yes' : 'No'}</dd><dt>Action for you</dt><dd>${a.actionRequired ? 'Yes' : 'No'}</dd><dt>Reply needed</dt><dd>${a.responseRequired ? 'Yes' : 'No'}</dd><dt>Priority</dt><dd>${esc(a.priority)} (urgency ${esc(a.urgency)}/3, importance ${esc(a.importance)}/3)</dd>${a.deadline ? `<dt>Deadline</dt><dd>${esc(fmtDate(a.deadline.iso, true))} ("${esc(a.deadline.text)}")</dd>` : ''}${a.meeting ? `<dt>Meeting</dt><dd>${esc(fmtDate(a.meeting.start, true))}</dd>` : ''}${a.project ? `<dt>Project</dt><dd>${esc(a.project.name)}${a.project.known ? '' : ' (new)'}</dd>` : ''}${a.dependencies?.length ? `<dt>Dependencies</dt><dd>${esc(a.dependencies.join('; '))}</dd>` : ''}${a.actions?.length ? `<dt>Requests</dt><dd>${a.actions.map(x => `• ${esc(x.title)}${x.responsible && x.responsible !== 'Me' ? ` (${esc(x.responsible)})` : ''}`).join('<br>')}</dd>` : ''}</dl>
      ${a.reasons?.length ? `<p class="small muted">${esc(a.reasons.join(' '))}</p>` : ''}
      ${a.review?.length ? `<div class="review"><b>Please check</b><ul>${a.review.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}</div>
    ${props.length ? `<div class="small muted">Proposals from this email: ${props.map(p => `${esc(p.title)} (${esc(p.status)})`).join('; ')}</div>` : ''}
    <div class="quote">${esc(normaliseText(e.body).slice(0, 8000))}</div>
    <div class="row end"><button class="btn small" data-action="reanalyse" data-id="${e.id}">Re-analyse</button><button class="btn small" data-action="task-from-email" data-id="${e.id}">Create activity</button><button class="btn small primary" data-action="close-sheet">Close</button></div>`;
  };
}

function activityForm(a, { proposal = false } = {}) {
  const projects = S().projects.filter(p => !p.archived).map(p => p.name);
  const remKeys = a.reminders || (a.kind === 'meeting' ? S().settings.meetingReminders : S().settings.defaultReminders);
  const others = S().activities.filter(x => x.id !== a.id && x.status !== 'done' && x.kind !== 'meeting');
  return `<form data-form="${proposal ? 'proposal' : 'activity'}" data-id="${esc(a.id || '')}">
    <label class="f">Title<input name="title" required value="${esc(a.title || '')}"></label>
    <label class="f">Description<textarea name="description">${esc(a.description || '')}</textarea></label>
    <div class="f2">
      <label class="f">Type<select name="kind"><option value="task" ${a.kind !== 'meeting' ? 'selected' : ''}>Task</option><option value="meeting" ${a.kind === 'meeting' ? 'selected' : ''}>Meeting</option></select></label>
      <label class="f">Priority<select name="priority">${['High', 'Medium', 'Low'].map(p => `<option ${a.priority === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label class="f">${a.kind === 'meeting' ? 'Starts' : 'Deadline'}<input type="datetime-local" name="due" value="${esc(toLocalInput(a.kind === 'meeting' ? (a.start || a.due) : a.due))}"></label>
      <label class="f">Estimate (min)<input type="number" min="5" step="5" name="estimateMin" value="${esc(a.estimateMin || 45)}"></label>
      <label class="f">Project<input name="project" list="projlist" value="${esc(a.project || '')}"></label>
      <label class="f">Responsible<input name="responsible" value="${esc(a.responsible || 'Me')}"></label>
      ${proposal ? '' : `<label class="f">Status<select name="status">${[['todo', 'To do'], ['in_progress', 'In progress'], ['done', 'Done'], ['cancelled', 'Cancelled']].map(([k, l]) => `<option value="${k}" ${a.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Repeat<select name="recurrence">${[['none', 'Does not repeat'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([k, l]) => `<option value="${k}" ${(a.recurrence || 'none') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`}
      <label class="f">Deliverable<input name="deliverable" value="${esc(a.deliverable || '')}"></label>
      <label class="f">Follow-up date<input type="date" name="followUp" value="${esc(a.followUp ? isoDate(a.followUp) : '')}"></label>
    </div>
    <datalist id="projlist">${projects.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
    ${!proposal && others.length ? `<label class="f">Must happen after<select name="dependsOn"><option value="">Nothing</option>${others.map(o => `<option value="${o.id}" ${(a.dependsOn || [])[0] === o.id ? 'selected' : ''}>${esc(o.title.slice(0, 60))}</option>`).join('')}</select></label>` : ''}
    <div class="small muted">Reminders</div>
    <div class="chips" style="margin:6px 0 12px">${OFFSETS.map(o => `<label class="chip ${remKeys.includes(o.key) ? 'on' : ''}"><input type="checkbox" name="rem" value="${o.key}" ${remKeys.includes(o.key) ? 'checked' : ''} hidden>${o.label}</label>`).join('')}</div>
    <div class="row end">${!proposal && a.id ? `<button type="button" class="btn small bad" data-action="delete-activity" data-id="${a.id}">Delete</button><span class="spacer"></span>` : ''}<button type="button" class="btn small" data-action="close-sheet">Cancel</button><button class="btn small primary" type="submit">${proposal ? 'Approve with changes' : 'Save'}</button></div>
  </form>`;
}
function readActivityForm(form) {
  const f = new FormData(form);
  const kind = f.get('kind');
  const due = fromLocalInput(f.get('due'));
  const out = {
    title: String(f.get('title')).trim(), description: String(f.get('description') || ''), kind, priority: f.get('priority'),
    due, start: kind === 'meeting' ? due : null, estimateMin: Number(f.get('estimateMin')) || 45,
    project: String(f.get('project') || '').trim() || null, responsible: String(f.get('responsible') || 'Me'),
    deliverable: String(f.get('deliverable') || '') || null, followUp: f.get('followUp') ? new Date(f.get('followUp') + 'T09:00').toISOString() : null,
    reminders: f.getAll('rem'),
  };
  if (f.has('status')) out.status = f.get('status');
  if (f.has('recurrence')) out.recurrence = f.get('recurrence');
  if (f.has('dependsOn')) out.dependsOn = f.get('dependsOn') ? [f.get('dependsOn')] : [];
  if (!out.title) throw new Error('Title is required');
  return out;
}

function activitySheet(id) {
  return () => {
    const a = S().activities.find(x => x.id === id);
    if (!a) return '<p>Not found.</p>';
    const email = a.sourceEmailId && S().emails.find(e => e.id === a.sourceEmailId);
    return `<h3>${a.kind === 'meeting' ? 'Meeting' : 'Activity'}</h3>${email ? `<p class="small muted">From email: <a href="#" data-open-email="${email.id}">${esc(email.subject)}</a></p>` : ''}${activityForm(a)}
    ${a.history?.length ? `<details class="small muted"><summary>History (${a.history.length})</summary>${a.history.slice(-10).reverse().map(h => `<div>${esc(fmtDate(h.at, true))}: ${esc(Object.keys(h.changes).join(', '))}</div>`).join('')}</details>` : ''}`;
  };
}

function followupSheet(id) {
  return () => {
    const f = S().followups.find(x => x.id === id); if (!f) return '<p>Not found.</p>';
    const email = S().emails.find(e => e.id === f.emailId);
    return `<h3>${esc(f.subject || '(no subject)')}</h3><dl class="kv"><dt>Type</dt><dd>${esc({ reply: 'You need to reply', awaiting: 'Waiting for their reply', approval: 'Approval requested from you' }[f.type])}</dd><dt>Person</dt><dd>${esc(f.counterpart)}</dd><dt>Follow up by</dt><dd>${esc(fmtDate(f.dueAt, true))}</dd><dt>Status</dt><dd>${esc(f.status)}${f.resolution ? ` · ${esc(f.resolution)}` : ''}</dd></dl>
    <p class="small muted">${esc(f.note || '')}</p>${email ? `<p><a href="#" data-open-email="${email.id}">Open the email</a></p>` : ''}
    ${f.status === 'open' ? `<div class="row end"><button class="btn small" data-fu="dismiss" data-id="${f.id}">Dismiss</button><button class="btn small" data-fu="snooze" data-id="${f.id}">Snooze 2 days</button><button class="btn small" data-fu="task" data-id="${f.id}">Make activity</button><button class="btn small ok" data-fu="done" data-id="${f.id}">Mark done</button></div>` : `<div class="row end"><button class="btn small" data-fu="reopen" data-id="${f.id}">Reopen</button></div>`}`;
  };
}

function projectSheet(id) {
  return () => {
    const p = id ? S().projects.find(x => x.id === id) : { name: '', keywords: [], description: '' };
    const acts = id ? S().activities.filter(a => a.projectId === id) : [];
    return `<h3>${id ? esc(p.name) : 'New project'}</h3><form data-form="project" data-id="${esc(id || '')}">
      <label class="f">Name<input name="name" required value="${esc(p.name)}"></label>
      <label class="f">Keywords that identify it in emails (comma separated)<input name="keywords" value="${esc((p.keywords || []).join(', '))}"></label>
      <label class="f">Description<textarea name="description">${esc(p.description || '')}</textarea></label>
      <div class="row end">${id ? `<button type="button" class="btn small" data-action="archive-project" data-id="${id}">${p.archived ? 'Unarchive' : 'Archive'}</button><button type="button" class="btn small" data-action="project-report" data-id="${id}">Export report</button><span class="spacer"></span>` : ''}<button type="button" class="btn small" data-action="close-sheet">Cancel</button><button class="btn small primary">Save</button></div></form>
      ${acts.length ? `<div class="section-title">Activities</div><div class="list">${acts.map(actItem).join('')}</div>` : ''}`;
  };
}

// ---------- actions ----------
async function connectProvider(provider) {
  try {
    if (provider === 'gmail') { const acct = await I.startGoogle(S().settings); if (acct) await addAccount(acct); }
    else await I.startMicrosoft(S().settings);
    if (P.isNative) toast('Finish signing in in your browser. You will come back here automatically.');
  } catch (e) { fail(e); }
}
async function addAccount(acct) {
  const s = S();
  const existing = s.accounts.find(a => a.provider === acct.provider && a.address === acct.address);
  if (existing) { await I.disconnect(existing); Object.assign(existing, { ...acct, id: existing.id }); await P.secure.set(`tok:${existing.id}`, await P.secure.get(`tok:${acct.id}`)); await P.secure.remove(`tok:${acct.id}`); existing.status = 'connected'; existing.error = null; }
  else s.accounts.push(acct);
  if (acct.address && !s.user.emails.includes(acct.address)) s.user.emails.push(acct.address);
  store.log('account.connected', 'account', acct.id, `${acct.provider} ${acct.address}`);
  store.changed();
  toast(`Connected ${acct.address}`);
  syncAll();
}
async function handleOAuthUrl(url) {
  try { const acct = await I.completeOAuth(url); if (acct) await addAccount(acct); }
  catch (e) { fail(e); }
}

let syncLock = false;
async function syncAll({ quiet = false } = {}) {
  if (syncLock) return;
  const s = S();
  const got = await drainCaptured({ show: !quiet });
  const real = s.accounts.filter(a => a.provider === 'gmail' || a.provider === 'outlook' || a.provider === 'imap');
  if (!real.length && P.notifReadingSupported && P.notifAccess()) { if (!quiet && !got) toast('No new notifications yet. New emails appear here as they arrive.'); return; }
  if (!real.length) { if (!quiet) toast(s.accounts.length ? 'Sample inbox is up to date. Sign in with your email in Settings.' : 'No email accounts connected yet.'); return; }
  syncLock = true; ui.syncing = true; ui.syncMsg = 'Syncing email…'; render();
  const analyse = I.makeAiAnalyser(s.settings);
  let added = 0, props = 0; const errors = [];
  for (const acct of real) {
    try {
      const r = await I.syncAccount(acct, s.settings, msg => { ui.syncMsg = msg; render(); });
      ui.syncMsg = `Analysing ${r.emails.length} message${r.emails.length === 1 ? '' : 's'}…`; render();
      const res = await store.ingest(r.emails, { analyse });
      acct.cursor = r.cursor; acct.lastSync = new Date().toISOString(); acct.status = 'connected'; acct.error = null;
      added += res.added; props += res.proposals;
      if (res.added && acct.lastSyncCount !== undefined) store.notify(`New email · ${acct.address}`, `${res.added} new message${res.added > 1 ? 's' : ''}`);
      acct.lastSyncCount = res.added;
    } catch (e) {
      console.error(e);
      acct.status = e.reauth ? 'reauth' : 'error'; acct.error = e.message; errors.push(`${acct.address}: ${e.message}`);
      store.log('sync.failed', 'account', acct.id, e.message);
    }
  }
  syncLock = false; ui.syncing = false; ui.syncMsg = ''; store.changed();
  if (errors.length) toast(`Sync problem. ${errors[0]}`, 5000);
  else if (!quiet || added) toast(added ? `${added} new email${added > 1 ? 's' : ''}, ${props} new proposal${props === 1 ? '' : 's'}` : 'Email is up to date');
}

async function loadDemo() {
  const s = S();
  if (!s.accounts.some(a => a.provider === 'demo')) s.accounts.push({ id: 'demo', provider: 'demo', address: s.user.emails[0] || 'me@example.org', status: 'connected', lastSync: new Date().toISOString() });
  if (!s.projects.some(p => p.name === 'Riverside Clinic')) store.saveProject({ name: 'Riverside Clinic', keywords: ['riverside'] });
  const me = s.user.emails[0] || 'me@example.org';
  if (!s.user.emails.length) s.user.emails.push(me);
  const r = await store.ingest(sampleEmails(new Date(), me));
  toast(`Loaded ${r.added} sample emails (${r.duplicates} duplicate skipped). ${r.proposals} proposals to review.`, 4000);
}

function ask(q) {
  if (!q.trim()) return;
  const s = S();
  s.chat.push({ role: 'user', text: q, at: new Date().toISOString() });
  const r = answer(q, s);
  s.chat.push({ role: 'ai', text: r.text, items: r.items, at: new Date().toISOString() });
  if (s.chat.length > 200) s.chat.splice(0, s.chat.length - 200);
  store.changed();
  setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 30);
}

async function exportReport(kind, type = ui.reportType) {
  const r = buildReport(type, S());
  try {
    if (kind === 'xls') toast(await P.saveFile(reportFileName(r, 'xls'), 'application/vnd.ms-excel', toExcelXml(r)) || 'Saved');
    else if (kind === 'csv') toast(await P.saveFile(reportFileName(r, 'csv'), 'text/csv', toCsv(r)) || 'Saved');
    else P.printHtml(r.title, toHtml(r));
    store.log('report.exported', 'report', type, kind);
  } catch (e) { fail(e); }
}

const APP_NAMES = { 'com.yahoo.mobile.client.android.mail': 'Yahoo Mail', 'com.google.android.gm': 'Gmail', 'com.microsoft.office.outlook': 'Outlook', 'com.microsoft.office.outlook.lite': 'Outlook Lite', 'com.samsung.android.email.provider': 'Samsung Email', 'com.whatsapp': 'WhatsApp', 'com.whatsapp.w4b': 'WhatsApp Business', 'com.microsoft.teams': 'Teams', 'com.Slack': 'Slack', 'org.telegram.messenger': 'Telegram', 'com.google.android.apps.messaging': 'Messages', 'com.samsung.android.messaging': 'Messages' };
let draining = false;
async function drainCaptured({ show = false } = {}) {
  if (!P.notifReadingSupported || draining) return 0;
  const items = P.takeCaptured();
  if (!items.length) return 0;
  draining = true;
  try {
    const s = S(); const emails = [];
    for (const it of items) {
      const app = APP_NAMES[it.pkg] || it.app || it.pkg;
      const acctKey = `notif:${it.pkg}:${(it.kind === 'email' ? it.account : '') || ''}`;
      if (!s.accounts.some(a => a.id === acctKey)) s.accounts.push({ id: acctKey, provider: 'notification', address: it.kind === 'email' && it.account ? it.account : app, label: app, status: 'connected', connectedAt: new Date().toISOString(), lastSync: null });
      const acct = s.accounts.find(a => a.id === acctKey); acct.lastSync = new Date().toISOString();
      const body = String(it.body || it.text || '');
      const subject = it.kind === 'email' ? String(it.text || '').split('\n')[0] : (it.conversation || `${app} message`);
      emails.push({ provider: 'notification', accountId: acctKey, providerId: it.id, threadId: it.kind === 'chat' ? `n:${it.pkg}:${it.conversation || it.title}` : null, from: it.title || app, to: s.user.emails.slice(0, 1), date: new Date(Number(it.time) || Date.now()).toISOString(), subject, body: body.startsWith(subject) || it.kind === 'chat' ? body : `${subject}\n${body}`, labels: [app] });
    }
    const r = await store.ingest(emails, { analyse: I.makeAiAnalyser(s.settings) });
    if (show && r.added) toast(r.proposals ? `${r.added} new message${r.added > 1 ? 's' : ''}, ${r.proposals} possible task${r.proposals > 1 ? 's' : ''} to approve` : `${r.added} new message${r.added > 1 ? 's' : ''} read`);
    return r.added;
  } finally { draining = false; }
}

function notifGuideSheet() {
  return () => {
    const on = P.notifAccess();
    return `<h3>${on ? '✅ Notification reading is on' : 'Allow notification reading'}</h3>
    ${on ? '<p>WorkFlow AI now reads new notifications from your email apps and turns instructions into tasks for you to approve. Make sure notifications are switched on in Yahoo Mail, Gmail, Outlook or your work email app.</p>' : `
    <p class="muted" style="margin-top:0">No login needed. WorkFlow AI reads the notifications your email apps show and finds tasks and deadlines. It never replies, dismisses or sends anything, and everything stays on this phone.</p>
    <ol style="padding-left:20px;line-height:1.6"><li>Tap <b>Open settings</b>, find <b>WorkFlow AI</b> and switch it on.</li>
    <li>If Android says <b>"Restricted setting"</b> (common for apps installed from a file): tap <b>Open app info</b>, tap <b>⋮</b> at the top right, choose <b>Allow restricted settings</b>, then repeat step 1.</li>
    <li>Come back here.</li></ol>
    <div class="row"><button class="btn primary" data-action="open-notif-access" style="flex:1">Open settings</button><button class="btn" data-action="open-app-info">Open app info</button></div>`}
    <div class="row end" style="margin-top:12px"><button class="btn small" data-action="close-sheet">${on ? 'Done' : 'Later'}</button></div>`;
  };
}

let lastMailCfg = '';
function syncMailWatch() {
  const list = S().accounts.filter(a => a.provider === 'imap').map(a => ({ id: a.id, address: a.address, label: a.label || a.address, host: a.host, port: a.port || 993, user: a.user || a.address, passwordKey: `imap:${a.id}`, notify: a.notify !== false }));
  const cfg = JSON.stringify(list);
  if (cfg !== lastMailCfg) { lastMailCfg = cfg; try { P.setMailAccounts(list); } catch (e) { console.error(e); } }
}

let remTimer = null;
function rescheduleReminders() {
  clearTimeout(remTimer);
  remTimer = setTimeout(() => { try { P.scheduleReminders(computeReminders(S())); } catch (e) { console.error(e); } }, 400);
}

function openRef(ref) {
  const [type, id] = ref.split(':');
  if (type === 'activity') openSheet(activitySheet(id));
  else if (type === 'email') openSheet(emailSheet(id));
  else if (type === 'followup') openSheet(followupSheet(id));
  else if (type === 'project') openSheet(projectSheet(id));
  else if (type === 'proposal') { ui.view = 'approve'; ui.approvalTab = 'pending'; render(); }
}

document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-inbox-account],[data-nav],[data-action],[data-open-activity],[data-open-email],[data-open-followup],[data-open-project],[data-open-ref],[data-toggle-done],[data-approve],[data-reject],[data-edit-proposal],[data-inbox-filter],[data-task-filter],[data-approval-tab],[data-plan-range],[data-report],[data-export],[data-ask],[data-chip],[data-fu],[data-disconnect],[data-reconnect]');
  if (!t) return;
  const d = t.dataset;
  if (d.action === 'close-sheet-bg') { if (ev.target === t) closeSheet(); return; }
  if (t.tagName === 'A' || d.openEmail) ev.preventDefault();
  try {
    if (d.toggleDone) { ev.stopPropagation(); const a = S().activities.find(x => x.id === d.toggleDone); store.updateActivity(a.id, { status: a.status === 'done' ? 'todo' : 'done' }); if (a.status === 'done') toast('Done. Nice work.'); return; }
    if (d.nav) { ui.view = d.nav; if (d.filter) ui.taskFilter = d.filter; ui.sheet = null; render(); window.scrollTo(0, 0); return; }
    if (d.openActivity) return openSheet(activitySheet(d.openActivity));
    if (d.openEmail) return openSheet(emailSheet(d.openEmail));
    if (d.openFollowup) return openSheet(followupSheet(d.openFollowup));
    if (d.openProject) return openSheet(projectSheet(d.openProject));
    if (d.openRef) return openRef(d.openRef);
    if (d.approve) { const act = store.approveProposal(d.approve); toast(`Added "${act.title.slice(0, 40)}" to your activities`); return; }
    if (d.reject) { openSheet(() => `<h3>Reject proposal</h3><form data-form="reject" data-id="${esc(d.reject)}"><label class="f">Reason (optional)<input name="reason" placeholder="e.g. Not my responsibility"></label><div class="row end"><button type="button" class="btn small" data-action="close-sheet">Cancel</button><button class="btn small bad">Reject</button></div></form>`); return; }
    if (d.editProposal) { const p = S().proposals.find(x => x.id === d.editProposal); openSheet(() => `<h3>Edit before approval</h3>${activityForm(p, { proposal: true })}`); return; }
    if (d.inboxFilter) { ui.inboxFilter = d.inboxFilter; render(); return; }
    if (d.inboxAccount) { ui.inboxAccount = d.inboxAccount; render(); return; }
    if (d.taskFilter) { ui.taskFilter = d.taskFilter; render(); return; }
    if (d.approvalTab) { ui.approvalTab = d.approvalTab; render(); return; }
    if (d.planRange) { ui.planRange = d.planRange; render(); return; }
    if (d.report) { ui.reportType = d.report; render(); return; }
    if (d.export) return exportReport(d.export);
    if (d.ask) return ask(d.ask);
    if (d.chip) {
      const st = S().settings; const key = d.chip === 'workDays' ? Number(d.key) : d.key;
      const list = new Set(st[d.chip] || []); list.has(key) ? list.delete(key) : list.add(key);
      store.updateSettings({ [d.chip]: [...list].sort() }); return;
    }
    if (d.fu) {
      const f = S().followups.find(x => x.id === d.id);
      if (d.fu === 'done') store.updateFollowup(f.id, { status: 'done', resolution: 'Marked done' });
      if (d.fu === 'dismiss') store.updateFollowup(f.id, { status: 'dismissed', resolution: 'Dismissed' });
      if (d.fu === 'reopen') store.updateFollowup(f.id, { status: 'open', resolution: null });
      if (d.fu === 'snooze') store.updateFollowup(f.id, { dueAt: addDays(new Date(), 2).toISOString() });
      if (d.fu === 'task') { const a = store.addActivity({ title: `${f.type === 'awaiting' ? 'Chase' : f.type === 'approval' ? 'Approve' : 'Reply to'}: ${f.subject}`, due: f.dueAt, threadId: f.threadId, sourceEmailId: f.emailId, estimateMin: 15 }); closeSheet(); openSheet(activitySheet(a.id)); return; }
      closeSheet(); return;
    }
    if (d.disconnect) {
      const a = S().accounts.find(x => x.id === d.disconnect);
      openSheet(() => `<h3>Remove account?</h3><p>${esc(a.address || a.provider)} will be disconnected and its sign-in deleted from this device. Emails and activities already imported stay.</p><div class="row end"><button class="btn small" data-action="close-sheet">Cancel</button><button class="btn small bad" data-action="confirm-disconnect" data-id="${esc(a.id)}">Remove</button></div>`); return;
    }
    if (d.reconnect) { const a = S().accounts.find(x => x.id === d.reconnect); if (a.provider === 'imap') return openSheet(imapSheet(a)); return connectProvider(a.provider === 'gmail' ? 'gmail' : 'outlook'); }
    switch (d.action) {
      case 'sync': return syncAll();
      case 'more': return openSheet(() => `<h3>More</h3><div class="list">${VIEWS.slice(4).map(([id, l]) => `<div class="item" data-nav="${id}"><span style="width:22px">${icon(id)}</span><div class="body"><div class="title">${l}</div></div>${id === 'followups' && followCount() ? `<span class="pill warn">${followCount()}</span>` : ''}</div>`).join('')}</div>`);
      case 'close-sheet': return closeSheet();
      case 'notifications': {
        const n = S().notifications; n.forEach(x => { x.read = true; }); store.changed();
        return openSheet(() => `<h3>Notifications</h3>${n.length ? `<div class="list">${n.slice(0, 50).map(x => `<div class="item"><div class="body"><div class="title">${esc(x.title)}</div><div class="meta"><span>${esc(x.body)}</span><span>${esc(fmtDate(x.at, true))}</span></div></div></div>`).join('')}</div>` : '<div class="empty">No notifications.</div>'}<div class="row end"><button class="btn small" data-action="close-sheet">Close</button></div>`);
      }
      case 'new-activity': return openSheet(() => `<h3>New activity</h3>${activityForm({ priority: 'Medium', kind: 'task', estimateMin: 45, responsible: 'Me' })}`);
      case 'delete-activity': store.deleteActivity(d.id); return closeSheet();
      case 'paste-email': return openSheet(pasteSheet({}));
      case 'reanalyse': {
        const e = S().emails.find(x => x.id === d.id);
        const { analyseEmail } = await import('./engine.js');
        let a = analyseEmail(e, store.ctx());
        const ai = I.makeAiAnalyser(S().settings);
        if (ai) { try { a = await ai(e, a, store.ctx()); } catch (err) { a.review.push(`AI failed: ${err.message}`); } }
        e.analysis = a; store.log('email.reanalysed', 'email', e.id, a.category); store.changed(); openSheet(emailSheet(e.id)); return;
      }
      case 'task-from-email': {
        const e = S().emails.find(x => x.id === d.id); const a = e.analysis || {};
        const act = store.addActivity({ title: (a.myActions?.[0]?.title || e.subject || 'Follow up email').slice(0, 90), description: `From ${displayName(e.from)}: ${e.subject}`, due: a.deadline?.iso || null, sourceEmailId: e.id, threadId: e.threadId, priority: a.priority || 'Medium', project: a.project?.name || null });
        return openSheet(activitySheet(act.id));
      }
      case 'approve-all-clear': {
        const ps = S().proposals.filter(p => p.status === 'pending' && !p.needsReview && !(p.review || []).length);
        ps.forEach(p => store.approveProposal(p.id));
        return toast(ps.length ? `Approved ${ps.length} proposal${ps.length > 1 ? 's' : ''} without warnings` : 'Every pending proposal has a warning. Review them one by one.');
      }
      case 'generate-plan': {
        const from = startDateFor(ui.planRange, ui.planFrom);
        const start = new Date(from + 'T00:00');
        const days = ui.planRange === 'day' ? 1 : ui.planRange === 'week' ? 7 : 30;
        const plan = generatePlan({ activities: S().activities, settings: S().settings, from: start, days });
        store.savePlan({ ...plan, range: ui.planRange });
        return toast(plan.conflicts.length ? `Plan ready with ${plan.conflicts.length} conflict${plan.conflicts.length > 1 ? 's' : ''} to review` : 'Plan ready for review');
      }
      case 'approve-plan': store.approvePlan(d.id); return toast('Plan approved');
      case 'discard-plan': S().plans = S().plans.filter(p => p.id !== d.id); store.log('plan.discarded', 'plan', d.id); store.changed(); return;
      case 'new-project': return openSheet(projectSheet(null));
      case 'archive-project': { const p = S().projects.find(x => x.id === d.id); store.saveProject({ id: p.id, archived: !p.archived }); return closeSheet(); }
      case 'project-report': return exportReport('pdf', 'project');
      case 'connect-gmail': return connectProvider('gmail');
      case 'connect-imap': return openSheet(imapSheet(null));
      case 'connect-outlook': return connectProvider('outlook');
      case 'confirm-disconnect': {
        const a = S().accounts.find(x => x.id === d.id);
        if (a.provider !== 'demo') await I.disconnect(a);
        S().accounts = S().accounts.filter(x => x.id !== a.id); store.log('account.removed', 'account', a.id, a.address); store.changed(); return closeSheet();
      }
      case 'load-demo': return loadDemo();
      case 'open-notif-access': return P.openNotifAccess();
      case 'open-app-info': return P.openAppInfo();
      case 'notif-guide': return openSheet(notifGuideSheet());
      case 'start-notif': {
        const form = document.querySelector('form[data-form="onboard"]'); const f = new FormData(form);
        const name = String(f.get('name') || '').trim();
        if (!name) { form.querySelector('input[name=name]').focus(); return toast('Enter your name first'); }
        const s = S(); s.user.name = name; s.user.onboarded = true;
        store.log('user.onboarded', 'user', null, `${name} (notification reading)`); store.changed();
        if (f.get('demo')) await loadDemo();
        P.requestNotificationPermission().catch(() => {});
        if (!P.notifAccess()) { openSheet(notifGuideSheet()); P.openNotifAccess(); }
        return;
      }
      case 'start-local': {
        const form = document.querySelector('form[data-form="onboard"]'); const f = new FormData(form);
        const name = String(f.get('name') || '').trim();
        if (!name) { form.querySelector('input[name=name]').focus(); return toast('Enter your name first'); }
        const s = S(); s.user.name = name;
        const address = String(f.get('address') || '').trim().toLowerCase(); s.user.emails = address ? [address] : [];
        s.user.onboarded = true; store.log('user.onboarded', 'user', null, `${name} (no email sign-in)`); store.changed();
        if (f.get('demo')) await loadDemo();
        P.requestNotificationPermission().catch(() => {});
        return render();
      }
      case 'simulate-reply': { const r = await store.ingest([{ ...sampleReply(new Date()), providerId: `reply-${Date.now()}`, to: [S().user.emails[0] || 'me@example.org'] }]); return toast(r.added ? 'Simulated a reply from Lorato. The matching follow-up was closed.' : 'Reply already received'); }
      case 'test-openai': { const n = await I.testOpenAi(readSettingsForm()); return toast(`OpenAI key works (${n} models available)`); }
      case 'notif-permission': { const r = await P.requestNotificationPermission(); toast(`Notifications: ${r || 'requested'}`); return render(); }
      case 'exact-alarms': return P.openExactAlarmSettings();
      case 'test-notification': return P.testNotification();
      case 'export-backup': return toast(await P.saveFile(`workflow-ai-backup-${isoDate(new Date())}.json`, 'application/json', store.exportBackup()) || 'Backup saved');
      case 'reset': return openSheet(() => `<h3>Erase all data?</h3><p>This deletes every email, activity, project and setting stored on this device. Export a backup first if you might need it.</p><div class="row end"><button class="btn small" data-action="close-sheet">Cancel</button><button class="btn small bad" data-action="confirm-reset">Erase everything</button></div>`);
      case 'confirm-reset': { for (const a of S().accounts) if (a.provider !== 'demo') await I.disconnect(a); const { defaultState } = await import('./store.js'); store.state = defaultState(); store.changed(); ui.sheet = null; ui.view = 'today'; return render(); }
    }
  } catch (e) { fail(e); }
});

document.addEventListener('change', async (ev) => {
  const t = ev.target;
  if (t.matches('[data-plan-from]')) { ui.planFrom = t.value || isoDate(new Date()); return; }
  if (t.matches('[data-notif-opt]')) { store.updateSettings({ [t.dataset.notifOpt]: t.checked }); const st = S().settings; P.configureNotifReading(st.notifEmail !== false, !!st.notifChat, st.notifAlerts !== false); return; }
  if (t.matches('[data-notify-acct]')) { const a = S().accounts.find(x => x.id === t.dataset.notifyAcct); if (a) { a.notify = t.checked; store.log('account.alerts', 'account', a.id, t.checked ? 'on' : 'off'); store.changed(); } return; }
  if (t.matches('[data-action="toggle-archived"]')) { ui.showArchived = t.checked; render(); return; }
  if (t.matches('[data-action="import-backup"]') && t.files[0]) {
    try { store.importBackup(await t.files[0].text()); toast('Backup restored'); } catch (e) { fail(e); }
    return;
  }
  if (t.name === 'rem') t.closest('label').classList.toggle('on', t.checked);
  if (t.matches('[data-imap-email]')) { const h = t.form.querySelector('[data-imap-hint]'); const p = I.imapPreset(t.value); if (h) h.textContent = p.note || 'Your password is stored encrypted on this phone only.'; const hostIn = t.form.querySelector('input[name=host]'); if (hostIn) hostIn.placeholder = p.host || 'imap.company.com'; }
  if (t.name === 'kind' && t.form) { /* label switches on next render; keep value */ }
});

function readSettingsForm() {
  const form = document.querySelector('form[data-form="settings"]');
  if (!form) return S().settings;
  const f = new FormData(form); const st = { ...S().settings };
  for (const [k, v] of f.entries()) if (!k.startsWith('user.')) st[k] = v;
  return st;
}

document.addEventListener('submit', async (ev) => {
  const form = ev.target; const kind = form.dataset.form; if (!kind) return;
  ev.preventDefault();
  const f = new FormData(form);
  try {
    if (kind === 'onboard') {
      const s = S();
      const address = String(f.get('address') || '').trim().toLowerCase();
      let acct = null;
      if (f.get('password')) {
        const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Signing in…';
        try { acct = await I.connectImap({ address, password: f.get('password'), host: f.get('host'), port: f.get('port'), user: f.get('user') }, m => { btn.innerHTML = `<span class="spin"></span> ${esc(m)}`; }); }
        catch (e) { btn.disabled = false; btn.textContent = 'Sign in'; throw e; }
      }
      s.user.name = String(f.get('name')).trim();
      s.user.emails = address ? [address] : [];
      s.user.onboarded = true;
      store.log('user.onboarded', 'user', null, s.user.name);
      store.changed();
      if (f.get('demo') || !acct) await loadDemo();
      if (acct) await addAccount(acct);
      P.requestNotificationPermission().catch(() => {});
      return render();
    }
    if (kind === 'ask') { const q = String(f.get('q') || ''); form.reset(); return ask(q); }
    if (kind === 'imap') {
      const btn = form.querySelector('button:not([type=button])'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Signing in…';
      try {
        const acct = await I.connectImap({ address: f.get('address'), password: f.get('password'), host: f.get('host'), port: f.get('port'), user: f.get('user') }, m => { btn.innerHTML = `<span class="spin"></span> ${esc(m)}`; });
        if (form.dataset.id) { const old = S().accounts.find(a => a.id === form.dataset.id); if (old) { await I.disconnect(old); S().accounts = S().accounts.filter(a => a.id !== old.id); acct.cursor = old.cursor; } }
        closeSheet(); await addAccount(acct);
      } catch (e) { btn.disabled = false; btn.textContent = 'Sign in'; throw e; }
      return;
    }
    if (kind === 'reject') { store.rejectProposal(form.dataset.id, String(f.get('reason') || '')); closeSheet(); return toast('Proposal rejected'); }
    if (kind === 'proposal') { const data = readActivityForm(form); const act = store.approveProposal(form.dataset.id, data); closeSheet(); return toast(`Approved "${act.title.slice(0, 40)}"`); }
    if (kind === 'activity') {
      const data = readActivityForm(form);
      if (form.dataset.id) store.updateActivity(form.dataset.id, data); else store.addActivity(data);
      closeSheet(); return toast('Saved');
    }
    if (kind === 'project') {
      const name = String(f.get('name')).trim(); if (!name) throw new Error('Name is required');
      store.saveProject({ ...(form.dataset.id ? { id: form.dataset.id } : {}), name, keywords: String(f.get('keywords') || '').split(',').map(x => x.trim()).filter(Boolean), description: String(f.get('description') || '') });
      closeSheet(); return toast('Project saved');
    }
    if (kind === 'paste') {
      const r = await store.ingest([{ provider: 'manual', providerId: uid('paste'), from: String(f.get('from') || '').trim() || 'Unknown sender <unknown@unknown>', to: S().user.emails.slice(0, 1), subject: f.get('subject'), body: f.get('body'), date: fromLocalInput(f.get('date')) || new Date().toISOString(), threadId: null }], { analyse: I.makeAiAnalyser(S().settings) });
      closeSheet();
      if (r.added && r.proposals) { ui.view = 'approve'; ui.approvalTab = 'pending'; render(); }
      return toast(r.added ? (r.proposals ? `Found ${r.proposals} task${r.proposals === 1 ? '' : 's'} to approve.` : 'Saved. No clear task was found; you can create one from the email in the Inbox.') : 'This email was already added');
    }
    if (kind === 'settings') {
      const s = S(); const st = {};
      const bools = ['overdueReminders', 'briefingEnabled', 'quietEnabled'];
      for (const [k, v] of f.entries()) {
        if (k === 'user.name') s.user.name = String(v).trim();
        else if (k === 'user.emails') s.user.emails = String(v).split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
        else if (k === 'vipSenders') st.vipSenders = String(v).split(',').map(x => emailAddress(x.trim())).filter(Boolean);
        else if (['syncDays', 'autoSyncMinutes', 'lunchMinutes'].includes(k)) st[k] = Number(v) || 0;
        else st[k] = String(v).trim();
      }
      for (const b of bools) st[b] = f.has(b);
      store.updateSettings(st);
      setupAutoSync();
      return toast('Settings saved');
    }
  } catch (e) { fail(e); }
});

// ---------- startup ----------
let autoTimer = null;
function setupAutoSync() {
  clearInterval(autoTimer);
  const m = Number(S().settings.autoSyncMinutes) || 0;
  if (m > 0) autoTimer = setInterval(() => syncAll({ quiet: true }), m * 60000);
}

async function main() {
  try { await store.load(); } catch (e) { console.error('Could not load saved data', e); }
  store.subscribe(() => { render(); rescheduleReminders(); syncMailWatch(); });
  { const st = S().settings; P.configureNotifReading(st.notifEmail !== false, !!st.notifChat, st.notifAlerts !== false); }
  drainCaptured();
  setInterval(() => { if (document.visibilityState === 'visible') { drainCaptured({ show: true }); if (ui.sheet && document.querySelector('.sheet h3')?.textContent.includes('notification reading')) render(); } }, 8000);
  syncMailWatch();
  render(); rescheduleReminders(); setupAutoSync();
  P.onShare(d => {
    const text = String(d.text || '');
    const from = (text.match(/^\s*From:\s*(.+)$/mi) || [])[1] || '';
    const subject = d.subject || (text.match(/^\s*Subject:\s*(.+)$/mi) || [])[1] || '';
    if (!S().user.onboarded) { S().user.onboarded = true; store.changed(); }
    ui.view = 'today'; openSheet(pasteSheet({ body: text, subject, from }));
  });
  P.onDeepLink(url => { if (/[?&](code|error)=/.test(url)) handleOAuthUrl(url); else if (/captured/.test(url)) { drainCaptured().then(() => { ui.view = 'approve'; ui.approvalTab = 'pending'; render(); }); } else if (/newmail/.test(url)) { ui.view = 'inbox'; render(); syncAll({ quiet: true }); } else if (/briefing/.test(url)) { ui.view = 'today'; render(); } });
  // Web OAuth redirect (Microsoft) lands back on this page with ?code=
  if (!P.isNative && /[?&](code|error)=/.test(location.search)) { const url = location.href; history.replaceState(null, '', location.pathname); handleOAuthUrl(url); }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { drainCaptured({ show: true }); render(); const last = Math.max(0, ...S().accounts.map(a => a.lastSync ? new Date(a.lastSync).getTime() : 0)); if (Date.now() - last > 5 * 60000) syncAll({ quiet: true }); } });
  globalThis.addEventListener('wf-reminder', e => { store.notify(e.detail.title, e.detail.body); store.changed(); });
  globalThis.__wfBack = () => { if (ui.sheet) { closeSheet(); return true; } if (ui.view !== 'today') { ui.view = 'today'; render(); return true; } return false; };
  setTimeout(() => syncAll({ quiet: true }), 1500);
}
main();
