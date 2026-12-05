// Work planning engine: turns approved activities and meetings into a proposed
// schedule. Plans are proposals; nothing is committed until the user approves.

import { startOfDay, addDays, DAY, isoDate, fmtDate } from './dates.js';

const PRI = { High: 3, Medium: 2, Low: 1 };

export function score(a, now) {
  let s = (PRI[a.priority] || 1) * 10;
  if (a.due) {
    const days = (new Date(a.due) - now) / DAY;
    if (days < 0) s += 40; else if (days < 1) s += 30; else if (days < 3) s += 18; else if (days < 7) s += 8;
  }
  if (a.userPriority) s += a.userPriority * 5;
  return s;
}

function parseHM(s) { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); }

/** Free intervals (minutes since midnight) for a day, after removing meetings and lunch. */
function freeIntervals(day, settings, busy) {
  const ws = parseHM(settings.workStart || '08:00'); const we = parseHM(settings.workEnd || '17:00');
  let free = [[ws, we]];
  const blocks = [...busy];
  if (settings.lunchStart && settings.lunchMinutes) {
    const ls = parseHM(settings.lunchStart); blocks.push([ls, ls + Number(settings.lunchMinutes)]);
  }
  for (const [bs, be] of blocks) {
    const next = [];
    for (const [fs, fe] of free) {
      if (be <= fs || bs >= fe) { next.push([fs, fe]); continue; }
      if (bs > fs) next.push([fs, bs]);
      if (be < fe) next.push([be, fe]);
    }
    free = next;
  }
  return free.filter(([s, e]) => e - s >= 10);
}

/**
 * generatePlan({ activities, meetings, settings, from, days, now })
 * Returns { days: [{date, items:[{activityId,title,start,end,kind}]}], unscheduled: [{activityId,title,reason,suggestion}], conflicts: [] }
 */
export function generatePlan({ activities, meetings = [], settings = {}, from = new Date(), days = 1, now = new Date() }) {
  const workDays = settings.workDays || [1, 2, 3, 4, 5];
  const start = startOfDay(from);
  const open = activities.filter(a => a.status !== 'done' && a.status !== 'cancelled' && a.kind !== 'meeting');
  const doneIds = new Set(activities.filter(a => a.status === 'done').map(a => a.id));
  const remaining = new Map(open.map(a => [a.id, Math.max(10, Number(a.estimateMin) || 45) - (a.spentMin || 0)]));
  const order = [...open].sort((a, b) => score(b, now) - score(a, now) || (a.due ? new Date(a.due) : Infinity) - (b.due ? new Date(b.due) : Infinity));
  const plannedDays = [];
  const conflicts = [];
  const finishedAt = new Map();

  const allMeetings = [...meetings, ...activities.filter(a => a.kind === 'meeting' && a.status !== 'cancelled' && a.start)];
  // Detect overlapping meetings.
  const sortedM = allMeetings.map(m => ({ ...m, s: new Date(m.start), e: new Date(m.end || new Date(new Date(m.start).getTime() + (m.estimateMin || 60) * 60000)) })).sort((a, b) => a.s - b.s);
  for (let i = 1; i < sortedM.length; i++) {
    if (sortedM[i].s < sortedM[i - 1].e) conflicts.push({ type: 'meeting-overlap', message: `"${sortedM[i - 1].title}" overlaps with "${sortedM[i].title}" on ${fmtDate(sortedM[i].s, true)}.`, ids: [sortedM[i - 1].id, sortedM[i].id] });
  }

  for (let d = 0; d < days; d++) {
    const day = addDays(start, d);
    const items = [];
    if (day < startOfDay(now)) continue; // never plan into the past
    if (!workDays.includes(day.getDay())) { plannedDays.push({ date: isoDate(day), items, dayOff: true }); continue; }
    const busy = [];
    for (const m of sortedM) {
      if (startOfDay(m.s).getTime() !== day.getTime()) continue;
      const s = m.s.getHours() * 60 + m.s.getMinutes(); const e = s + Math.round((m.e - m.s) / 60000);
      busy.push([s, e]);
      items.push({ activityId: m.id, title: m.title, start: m.s.toISOString(), end: m.e.toISOString(), kind: 'meeting' });
    }
    let free = freeIntervals(day, settings, busy);
    if (startOfDay(now).getTime() === day.getTime()) {
      const nowMin = now.getHours() * 60 + now.getMinutes();
      free = free.map(([s, e]) => [Math.max(s, Math.ceil(nowMin / 15) * 15), e]).filter(([s, e]) => e - s >= 10);
    }
    for (const a of order) {
      let left = remaining.get(a.id);
      if (!left || left <= 0) continue;
      const deps = (a.dependsOn || []).filter(id => !doneIds.has(id));
      const depsReady = deps.every(id => finishedAt.has(id) && finishedAt.get(id) <= day.getTime() + DAY);
      if (!depsReady) continue;
      for (let i = 0; i < free.length && left > 0; i++) {
        const [fs, fe] = free[i];
        const chunk = Math.min(left, fe - fs, 120);
        if (chunk < Math.min(left, 25)) continue;
        const st = new Date(day.getTime() + fs * 60000); const en = new Date(day.getTime() + (fs + chunk) * 60000);
        items.push({ activityId: a.id, title: a.title, start: st.toISOString(), end: en.toISOString(), kind: 'work', priority: a.priority });
        free[i] = [fs + chunk + 5, fe];
        left -= chunk;
        if (left <= 0) finishedAt.set(a.id, en.getTime());
      }
      remaining.set(a.id, left);
    }
    items.sort((x, y) => new Date(x.start) - new Date(y.start));
    plannedDays.push({ date: isoDate(day), items });
  }

  const unscheduled = [];
  for (const a of order) {
    const left = remaining.get(a.id);
    const end = finishedAt.get(a.id);
    if (left > 0) {
      const blocked = (a.dependsOn || []).filter(id => !doneIds.has(id));
      unscheduled.push({ activityId: a.id, title: a.title, reason: blocked.length ? 'Waiting on another activity to finish first.' : `Not enough free time in this period (${left} min still needed).`, suggestion: suggestDate(a, plannedDays, settings) });
    }
    if (a.due && end && end > new Date(a.due).getTime()) {
      conflicts.push({ type: 'late', activityId: a.id, message: `"${a.title}" is planned to finish after its deadline (${fmtDate(a.due, true)}). Consider moving lower priority work or asking for more time.` });
    } else if (a.due && left > 0 && new Date(a.due) < addDays(start, days)) {
      conflicts.push({ type: 'unfit', activityId: a.id, message: `"${a.title}" does not fit before its deadline (${fmtDate(a.due, true)}).` });
    }
  }
  return { from: isoDate(start), days: plannedDays, unscheduled, conflicts, generatedAt: new Date().toISOString() };
}

function suggestDate(a, plannedDays, settings) {
  const workDays = settings.workDays || [1, 2, 3, 4, 5];
  const last = plannedDays.length ? new Date(plannedDays[plannedDays.length - 1].date) : new Date();
  let d = addDays(last, 1);
  while (!workDays.includes(d.getDay())) d = addDays(d, 1);
  return isoDate(d);
}
