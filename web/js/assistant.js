// Personal assistant: answers questions only from the user's own records.
// Each answer lists the records it used, so nothing is made up.

import { startOfDay, addDays, startOfWeek, fmtDate, relDay, DAY } from './dates.js';
import { generatePlan, score } from './planner.js';
import { displayName } from './engine.js';

const open = a => a.status !== 'done' && a.status !== 'cancelled';

export function briefing(state, now = new Date()) {
  const today = startOfDay(now); const tomorrow = addDays(today, 1); const weekEnd = addDays(today, 7);
  const acts = state.activities.filter(open);
  const overdue = acts.filter(a => a.kind !== 'meeting' && a.due && new Date(a.due) < now);
  const dueToday = acts.filter(a => a.due && new Date(a.due) >= now && new Date(a.due) < tomorrow);
  const meetingsToday = acts.filter(a => a.kind === 'meeting' && a.start && new Date(a.start) >= today && new Date(a.start) < tomorrow);
  const soon = acts.filter(a => a.due && new Date(a.due) >= tomorrow && new Date(a.due) < weekEnd);
  const pending = state.proposals.filter(p => p.status === 'pending');
  const follow = state.followups.filter(f => f.status === 'open');
  const top = [...acts].filter(a => a.kind !== 'meeting').sort((a, b) => score(b, now) - score(a, now)).slice(0, 5);
  return { overdue, dueToday, meetingsToday, soon, pending, follow, top };
}

export function briefingText(state, now = new Date()) {
  const b = briefing(state, now);
  const lines = [];
  const name = state.user.name ? `, ${state.user.name.split(' ')[0]}` : '';
  const h = now.getHours();
  lines.push(`${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}${name}.`);
  if (!b.overdue.length && !b.dueToday.length && !b.meetingsToday.length && !b.pending.length && !b.follow.length && !b.top.length) {
    lines.push('Nothing needs your attention right now.');
    return lines.join(' ');
  }
  const parts = [];
  if (b.meetingsToday.length) parts.push(`${b.meetingsToday.length} meeting${b.meetingsToday.length > 1 ? 's' : ''} today`);
  if (b.dueToday.length) parts.push(`${b.dueToday.length} due today`);
  if (b.overdue.length) parts.push(`${b.overdue.length} overdue`);
  if (b.soon.length) parts.push(`${b.soon.length} due this week`);
  if (parts.length) lines.push(`You have ${parts.join(', ')}.`);
  if (b.pending.length) lines.push(`${b.pending.length} AI proposal${b.pending.length > 1 ? 's' : ''} waiting for approval.`);
  if (b.follow.length) lines.push(`${b.follow.length} follow-up${b.follow.length > 1 ? 's' : ''} open.`);
  if (b.top.length) lines.push(`Suggested order: ${b.top.slice(0, 3).map((a, i) => `${i + 1}. ${a.title}`).join('; ')}.`);
  return lines.join(' ');
}

function list(items, fmt) { return items.map(fmt); }
const actLine = a => `${a.title}${a.due ? ` (due ${relDay(a.due)}${a.project ? `, ${a.project}` : ''})` : a.project ? ` (${a.project})` : ''}`;

const INTENTS = [
  { id: 'today', re: /\b(work on|do|focus).*(today|now)|what.*today|today'?s (plan|tasks|work)\b/i },
  { id: 'emails', re: /\b(emails?|inbox|mail).*(attention|action|need|important)|which emails\b/i },
  { id: 'deadlines', re: /\bdeadlines?\b|\bdue (this|next) week\b|what.*due\b/i },
  { id: 'overdue', re: /\boverdue|late|behind|missed\b/i },
  { id: 'waiting', re: /\bwaiting (for|on)|awaiting|no reply\b/i },
  { id: 'projects', re: /\bprojects?\b/i },
  { id: 'accomplished', re: /\baccomplish|achieved|completed|done this week|finished\b/i },
  { id: 'tomorrow', re: /\btomorrow\b/i },
  { id: 'followup', re: /\bfollow[- ]?up|chase\b/i },
  { id: 'outstanding', re: /\boutstanding|assignments|open tasks|pending tasks|all tasks\b/i },
  { id: 'meetings', re: /\bmeetings?|appointments?|calendar\b/i },
  { id: 'approvals', re: /\bapprov|proposals?\b/i },
  { id: 'briefing', re: /\bbrief(ing)?|summary|summari[sz]e|overview\b/i },
];

/** Returns { text, items: [{type,id,label}], intent } using only stored records. */
export function answer(question, state, now = new Date()) {
  const q = String(question || '').trim();
  const intent = (INTENTS.find(i => i.re.test(q)) || { id: 'unknown' }).id;
  const acts = state.activities.filter(open);
  const items = [];
  const ref = (type, id, label) => items.push({ type, id, label });
  let text;
  const weekStart = startOfWeek(now); const weekEnd = addDays(weekStart, 7);
  switch (intent) {
    case 'today': {
      const plan = generatePlan({ activities: state.activities, settings: state.settings, from: now, days: 1, now });
      const work = plan.days[0]?.items || [];
      if (!work.length) { text = acts.length ? 'Your working hours today are already full or over. Here is what is most urgent:' : 'You have no open activities. Nothing is scheduled for today.'; [...acts].sort((a, b) => score(b, now) - score(a, now)).slice(0, 5).forEach(a => ref('activity', a.id, actLine(a))); }
      else { text = 'Here is a suggested order for today, based on deadlines, priority and your free time:'; work.forEach(it => ref(it.kind === 'meeting' ? 'activity' : 'activity', it.activityId, `${new Date(it.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ${it.title}${it.kind === 'meeting' ? ' (meeting)' : ''}`)); }
      if (plan.conflicts.length) text += ` Note: ${plan.conflicts[0].message}`;
      break;
    }
    case 'tomorrow': {
      const plan = generatePlan({ activities: state.activities, settings: state.settings, from: addDays(startOfDay(now), 1), days: 1, now });
      const work = plan.days[0]?.items || [];
      text = work.length ? 'Draft plan for tomorrow. Open the Plan tab to review and approve it:' : (plan.days[0]?.dayOff ? 'Tomorrow is not a working day in your settings.' : 'Nothing to schedule for tomorrow.');
      work.forEach(it => ref('activity', it.activityId, `${new Date(it.start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ${it.title}`));
      break;
    }
    case 'emails': {
      const need = state.emails.filter(e => e.analysis?.actionRequired || e.analysis?.responseRequired).slice(0, 10);
      text = need.length ? `${need.length} recent email${need.length > 1 ? 's' : ''} need action or a reply:` : 'No analysed emails currently need action.';
      need.forEach(e => ref('email', e.id, `${e.subject || '(no subject)'} from ${displayName(e.from)}`));
      break;
    }
    case 'deadlines': {
      const d = acts.filter(a => a.due && new Date(a.due) >= startOfDay(now) && new Date(a.due) < weekEnd).sort((a, b) => new Date(a.due) - new Date(b.due));
      text = d.length ? `You have ${d.length} deadline${d.length > 1 ? 's' : ''} this week:` : 'No deadlines this week in your approved activities.';
      d.forEach(a => ref('activity', a.id, `${fmtDate(a.due, true)}: ${a.title}`));
      break;
    }
    case 'overdue': {
      const d = acts.filter(a => a.kind !== 'meeting' && a.due && new Date(a.due) < now).sort((a, b) => new Date(a.due) - new Date(b.due));
      text = d.length ? `${d.length} activit${d.length > 1 ? 'ies are' : 'y is'} overdue:` : 'Nothing is overdue.';
      d.forEach(a => ref('activity', a.id, `${a.title} (was due ${relDay(a.due, now).toLowerCase()})`));
      break;
    }
    case 'waiting': {
      const f = state.followups.filter(x => x.status === 'open' && x.type === 'awaiting');
      text = f.length ? `You are waiting for ${f.length} repl${f.length > 1 ? 'ies' : 'y'}:` : 'You are not waiting on anyone right now.';
      f.forEach(x => ref('followup', x.id, `${x.subject} (${displayName(x.counterpart)}, since ${fmtDate(x.createdAt)})`));
      break;
    }
    case 'followup': {
      const f = state.followups.filter(x => x.status === 'open').sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
      text = f.length ? `${f.length} open follow-up${f.length > 1 ? 's' : ''}, most urgent first:` : 'No follow-ups are open.';
      f.forEach(x => ref('followup', x.id, `${x.type === 'awaiting' ? 'Chase' : x.type === 'approval' ? 'Approve' : 'Reply to'}: ${x.subject} (${relDay(x.dueAt, now)})`));
      break;
    }
    case 'projects': {
      const rows = state.projects.filter(p => !p.archived).map(p => {
        const pa = state.activities.filter(a => a.projectId === p.id);
        const od = pa.filter(a => open(a) && a.due && new Date(a.due) < now).length;
        const done = pa.filter(a => a.status === 'done').length;
        return { p, od, open: pa.filter(open).length, done };
      }).sort((a, b) => b.od - a.od || b.open - a.open);
      text = rows.length ? 'Projects, most in need of attention first:' : 'You have no projects yet.';
      rows.forEach(r => ref('project', r.p.id, `${r.p.name}: ${r.open} open, ${r.od} overdue, ${r.done} done`));
      break;
    }
    case 'accomplished': {
      const d = state.activities.filter(a => a.status === 'done' && a.completedAt && new Date(a.completedAt) >= weekStart);
      text = d.length ? `You completed ${d.length} activit${d.length > 1 ? 'ies' : 'y'} this week:` : 'No activities have been marked done this week yet.';
      d.forEach(a => ref('activity', a.id, a.title));
      break;
    }
    case 'outstanding': {
      const d = [...acts].sort((a, b) => score(b, now) - score(a, now));
      text = d.length ? `${d.length} outstanding activit${d.length > 1 ? 'ies' : 'y'}:` : 'No outstanding activities.';
      d.slice(0, 25).forEach(a => ref('activity', a.id, actLine(a)));
      break;
    }
    case 'meetings': {
      const d = acts.filter(a => a.kind === 'meeting' && a.start && new Date(a.start) >= startOfDay(now)).sort((a, b) => new Date(a.start) - new Date(b.start));
      text = d.length ? 'Upcoming meetings:' : 'No upcoming meetings in your approved activities.';
      d.slice(0, 15).forEach(a => ref('activity', a.id, `${fmtDate(a.start, true)}: ${a.title}`));
      break;
    }
    case 'approvals': {
      const d = state.proposals.filter(p => p.status === 'pending');
      text = d.length ? `${d.length} proposal${d.length > 1 ? 's' : ''} waiting for your approval:` : 'No proposals are waiting.';
      d.forEach(p => ref('proposal', p.id, p.title));
      break;
    }
    case 'briefing': text = briefingText(state, now); break;
    default:
      text = 'I can answer questions about your own tasks, emails, deadlines, follow-ups and projects. Try: "What should I work on today?", "What deadlines do I have this week?", "What am I waiting for?" or "Prepare tomorrow\'s plan".';
  }
  return { text, items, intent };
}

export const SUGGESTIONS = ['What should I work on today?', 'Which emails need attention?', 'What deadlines do I have this week?', 'Which activities are overdue?', 'What am I waiting for?', 'Which projects need attention?', 'What did I accomplish this week?', "Prepare tomorrow's plan", 'What should I follow up on?', 'Show outstanding assignments'];

export { DAY };
