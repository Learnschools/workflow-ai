// Reminder computation. Delivery is done by the platform layer (Android
// AlarmManager when installed, browser notifications on the web).

import { startOfDay, fmtDate } from './dates.js';

export const OFFSETS = [
  { key: '1w', label: '1 week before', min: 7 * 1440 },
  { key: '3d', label: '3 days before', min: 3 * 1440 },
  { key: '1d', label: '1 day before', min: 1440 },
  { key: '1h', label: '1 hour before', min: 60 },
  { key: '15m', label: '15 minutes before', min: 15 },
];

function hm(s) { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + (m || 0); }

/** Moves a time out of quiet hours to the end of the quiet period. */
export function applyQuietHours(date, settings) {
  if (!settings?.quietEnabled) return date;
  const qs = hm(settings.quietStart || '21:00'); const qe = hm(settings.quietEnd || '07:00');
  const d = new Date(date); const m = d.getHours() * 60 + d.getMinutes();
  const inQuiet = qs < qe ? (m >= qs && m < qe) : (m >= qs || m < qe);
  if (!inQuiet) return d;
  const out = startOfDay(d);
  if (qs > qe && m >= qs) out.setDate(out.getDate() + 1);
  out.setHours(Math.floor(qe / 60), qe % 60, 0, 0);
  return out;
}

// Stable 31-bit integer id for the native alarm system.
export function numericId(str) {
  let h = 0; for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
  return Math.abs(h) % 2147483000;
}

/** All reminders that should currently be scheduled. */
export function computeReminders(state, now = new Date()) {
  const s = state.settings || {};
  const out = [];
  const add = (key, at, title, body, ref) => {
    let when = applyQuietHours(at, s);
    if (when <= now) return;
    out.push({ key, id: numericId(key), at: when.getTime(), title, body, ref });
  };
  for (const a of state.activities || []) {
    if (a.status === 'done' || a.status === 'cancelled') continue;
    const target = a.kind === 'meeting' ? a.start : a.due;
    if (target) {
      const t = new Date(target);
      const offsets = a.reminders && a.reminders.length ? a.reminders : (a.kind === 'meeting' ? (s.meetingReminders || ['1h', '15m']) : (s.defaultReminders || ['1d', '1h']));
      for (const k of offsets) {
        const min = typeof k === 'number' ? k : (OFFSETS.find(o => o.key === k)?.min);
        if (!min) continue;
        const label = typeof k === 'number' ? `${k} min` : OFFSETS.find(o => o.key === k).label.replace(' before', '');
        add(`act:${a.id}:${k}`, new Date(t.getTime() - min * 60000), a.kind === 'meeting' ? `Meeting in ${label}` : `Due in ${label}`, `${a.title} (${fmtDate(t, true)})`, { type: 'activity', id: a.id });
      }
      // Overdue nudge: next morning after the deadline passes, repeating daily while open.
      if (a.kind !== 'meeting' && s.overdueReminders !== false) {
        const next = new Date(Math.max(t.getTime(), now.getTime()));
        next.setDate(next.getDate() + (next.getHours() >= 8 ? 1 : 0)); next.setHours(8, 0, 0, 0);
        if (t < next) add(`overdue:${a.id}:${next.toISOString().slice(0, 10)}`, next, 'Overdue', a.title, { type: 'activity', id: a.id });
      }
    }
    if (a.followUp && a.status !== 'done') add(`fu-act:${a.id}`, new Date(a.followUp), 'Follow up', a.title, { type: 'activity', id: a.id });
    if (a.recurrence && a.recurrence !== 'none' && a.due) { /* next instance is created on completion */ }
  }
  for (const f of state.followups || []) {
    if (f.status !== 'open' || !f.dueAt) continue;
    const label = f.type === 'awaiting' ? 'No reply yet' : f.type === 'approval' ? 'Approval pending' : 'Reply needed';
    add(`fu:${f.id}`, new Date(f.dueAt), label, f.subject || '(no subject)', { type: 'followup', id: f.id });
  }
  if (s.briefingEnabled !== false) {
    const t = new Date(now); const [h, m] = (s.briefingTime || '07:30').split(':').map(Number);
    t.setHours(h, m || 0, 0, 0); if (t <= now) t.setDate(t.getDate() + 1);
    const wd = s.workDays || [1, 2, 3, 4, 5];
    while (!wd.includes(t.getDay())) t.setDate(t.getDate() + 1);
    out.push({ key: `brief:${t.toISOString().slice(0, 10)}`, id: numericId(`brief:${t.toISOString().slice(0, 10)}`), at: t.getTime(), title: 'Your morning briefing is ready', body: 'Open WorkFlow AI to see what needs attention today.', ref: { type: 'briefing' } });
  }
  out.sort((x, y) => x.at - y.at);
  return out.slice(0, 400);
}
