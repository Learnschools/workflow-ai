// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyseEmail, buildProposals, fingerprint, mergeLlm } from '../web/js/engine.js';
import { findDates } from '../web/js/dates.js';
import { Store, memoryPersist } from '../web/js/store.js';
import { generatePlan } from '../web/js/planner.js';
import { computeReminders, applyQuietHours } from '../web/js/reminders.js';
import { answer } from '../web/js/assistant.js';
import { buildReport, toCsv, toExcelXml } from '../web/js/reports.js';
import { sampleEmails, sampleReply } from '../web/js/samples.js';

// Fixed reference time: Wednesday 2 Dec 2026, 09:00 local.
const NOW = new Date(2026, 11, 2, 9, 0);
const ME = 'me@example.org';
const ctx = { userEmails: [ME], userName: 'Sam Moyo', projects: [{ id: 'p1', name: 'Riverside Clinic', keywords: ['riverside'] }] };
const mail = (o) => ({ from: 'Boss <boss@example.org>', to: [ME], date: NOW.toISOString(), subject: 'Test', body: '', ...o });

async function demoStore() {
  const s = new Store(memoryPersist());
  s.state.user = { name: 'Sam Moyo', emails: [ME], onboarded: true };
  s.saveProject({ name: 'Riverside Clinic', keywords: ['riverside'] });
  await s.ingest(sampleEmails(NOW, ME), { now: NOW });
  return s;
}

test('date parsing: explicit, relative and none', () => {
  const d1 = findDates('Please send it by Friday 3pm', NOW)[0];
  assert.equal(d1.date.getDate(), 4); assert.equal(d1.date.getHours(), 15);
  assert.equal(findDates('due 15 December 2026', NOW)[0].date.getMonth(), 11);
  assert.equal(findDates('due on 2026-12-20', NOW)[0].date.getDate(), 20);
  assert.equal(findDates('submit tomorrow', NOW)[0].date.getDate(), 3);
  assert.equal(findDates('finish within 3 days', NOW)[0].date.getDate(), 5);
  assert.ok(findDates('05/12/2026', NOW)[0].ambiguous, 'dd/mm vs mm/dd must be flagged');
  assert.equal(findDates('Please review the attached file.', NOW).length, 0);
});

test('actionable instruction becomes a proposal with the real deadline', () => {
  const e = mail({ subject: 'Report', body: 'Hi Sam,\nPlease prepare the monthly report and send it to me by Friday 3pm.\nThanks' });
  const a = analyseEmail(e, { ...ctx, now: NOW });
  assert.equal(a.actionRequired, true);
  assert.equal(a.category, 'Action required');
  assert.equal(new Date(a.deadline.iso).getDate(), 4);
  const p = buildProposals({ ...e, id: 'x' }, a, { now: NOW });
  assert.equal(p.length, 1);
  assert.match(p[0].title, /^Prepare the monthly report/);
  assert.equal(p[0].responsible, 'Me');
});

test('missing deadline is never invented and is flagged', () => {
  const e = mail({ body: 'Can you please update the risk register?' });
  const a = analyseEmail(e, { ...ctx, now: NOW });
  const [p] = buildProposals({ ...e, id: 'x' }, a, { now: NOW });
  assert.equal(p.due, null);
  assert.ok(p.review.some(r => /No deadline/.test(r)));
});

test('information-only and automated emails create no proposals', () => {
  const a = analyseEmail(mail({ from: 'IT <no-reply@it.example.org>', body: 'FYI: the server will be down on Saturday. No action is required.' }), { ...ctx, now: NOW });
  assert.equal(a.actionRequired, false);
  assert.equal(a.category, 'Information only');
  assert.equal(buildProposals({ id: 'x' }, a).length, 0);
});

test('request assigned to someone else is not my action', () => {
  const a = analyseEmail(mail({ to: ['lorato@example.org'], cc: [ME], body: 'Lorato, please compile the tender scores by tomorrow.' }), { ...ctx, now: NOW });
  assert.equal(a.actionRequired, false);
});

test('meeting invitation is detected with its time', () => {
  const a = analyseEmail(mail({ subject: 'Steering committee', body: 'You are invited to the steering committee meeting on 10 December at 10:00 in Boardroom 2.' }), { ...ctx, now: NOW });
  assert.equal(a.category, 'Meeting or appointment');
  const m = new Date(a.meeting.start); assert.equal(m.getDate(), 10); assert.equal(m.getHours(), 10);
});

test('known project is matched', () => {
  const a = analyseEmail(mail({ body: 'Please send the Riverside Clinic budget by Friday.' }), { ...ctx, now: NOW });
  assert.equal(a.project.name, 'Riverside Clinic'); assert.equal(a.project.known, true);
});

test('prompt injection in an email has no effect', async () => {
  const s = await demoStore();
  const e = s.state.emails.find(x => x.providerId === 'd12');
  assert.ok(e, 'injection email was ingested as data');
  assert.equal(s.state.activities.length, 0, 'nothing is approved or completed automatically');
  assert.ok(s.state.proposals.every(p => p.status === 'pending'));
});

test('LLM output cannot add a deadline that is not in the email', () => {
  const e = mail({ body: 'Please review the policy.' });
  const rules = analyseEmail(e, { ...ctx, now: NOW });
  const merged = mergeLlm(rules, { actionRequired: true, category: 'Action required', actions: [{ title: 'Review the policy', responsible: null, deadline: '2026-12-09T17:00:00Z' }] }, e);
  assert.equal(merged.myActions[0].deadline, null);
  assert.ok(merged.review.some(r => /not in the email/.test(r)));
});

test('duplicate emails are skipped', async () => {
  const s = new Store(memoryPersist());
  const list = sampleEmails(NOW, ME);
  const r1 = await s.ingest(list, { now: NOW });
  assert.equal(r1.duplicates, 1, 'the re-delivered copy is detected by fingerprint');
  const r2 = await s.ingest(list, { now: NOW });
  assert.equal(r2.added, 0);
  assert.equal(fingerprint(list[0]), fingerprint({ ...list[0] }));
});

test('approve, edit-and-approve and reject are recorded in the audit log', async () => {
  const s = await demoStore();
  const [p1, p2, p3] = s.state.proposals.filter(p => p.status === 'pending');
  const a1 = s.approveProposal(p1.id);
  const a2 = s.approveProposal(p2.id, { title: 'Changed title', priority: 'High' });
  s.rejectProposal(p3.id, 'Not mine');
  assert.equal(s.state.activities.length, 2);
  assert.equal(a2.title, 'Changed title');
  assert.ok(s.state.proposals.find(p => p.id === p2.id).edits.title);
  const actions = s.state.audit.map(x => x.action);
  for (const k of ['proposal.approved', 'proposal.edited_approved', 'proposal.rejected']) assert.ok(actions.includes(k), k);
  assert.throws(() => s.approveProposal(p1.id), /not pending/);
  assert.ok(a1.id);
});

test('follow-up opens for my request and closes when the reply arrives', async () => {
  const s = await demoStore();
  const f = s.state.followups.find(x => x.type === 'awaiting');
  assert.ok(f, 'waiting-for-response follow-up created');
  await s.ingest([sampleReply(NOW)], { now: NOW });
  assert.equal(s.state.followups.find(x => x.id === f.id).status, 'done');
});

test('planner respects working hours, meetings and reports deadline conflicts', () => {
  const acts = [
    { id: 'a', title: 'Big report', status: 'todo', priority: 'High', estimateMin: 600, due: new Date(2026, 11, 2, 17).toISOString() },
    { id: 'b', title: 'Small task', status: 'todo', priority: 'Low', estimateMin: 30 },
    { id: 'm', title: 'Meeting', kind: 'meeting', status: 'todo', start: new Date(2026, 11, 2, 10).toISOString(), estimateMin: 60 },
  ];
  const plan = generatePlan({ activities: acts, settings: { workStart: '08:00', workEnd: '17:00', lunchStart: '13:00', lunchMinutes: 60, workDays: [1, 2, 3, 4, 5] }, from: NOW, days: 1, now: NOW });
  const items = plan.days[0].items;
  for (const it of items) {
    const s = new Date(it.start), e = new Date(it.end);
    assert.ok(s.getHours() >= 9 && e.getHours() * 60 + e.getMinutes() <= 17 * 60, 'inside working hours and not in the past');
    if (it.kind === 'work') assert.ok(!(s < new Date(2026, 11, 2, 11) && e > new Date(2026, 11, 2, 10)), 'no overlap with the meeting');
  }
  assert.ok(plan.conflicts.some(c => c.activityId === 'a'), 'oversized task flagged against its deadline');
  assert.ok(plan.unscheduled.some(u => u.activityId === 'a'));
});

test('reminders: offsets, quiet hours and completed tasks', () => {
  const state = { settings: { defaultReminders: ['1d', '1h'], quietEnabled: true, quietStart: '21:00', quietEnd: '07:00', briefingEnabled: false }, activities: [
    { id: 'x', title: 'Submit', status: 'todo', due: new Date(2026, 11, 4, 15).toISOString() },
    { id: 'y', title: 'Done one', status: 'done', due: new Date(2026, 11, 4, 15).toISOString() },
  ], followups: [] };
  const r = computeReminders(state, NOW);
  assert.ok(r.some(x => x.key === 'act:x:1d' && new Date(x.at).getDate() === 3 && new Date(x.at).getHours() === 15));
  assert.ok(r.some(x => x.key === 'act:x:1h'));
  assert.ok(!r.some(x => x.key.includes(':y:')), 'no reminders for completed tasks');
  assert.equal(applyQuietHours(new Date(2026, 11, 2, 23, 0), state.settings).getHours(), 7);
});

test('assistant answers only from records', async () => {
  const s = await demoStore();
  const empty = answer('Which activities are overdue?', s.state, NOW);
  assert.equal(empty.items.length, 0);
  s.approveProposal(s.state.proposals.find(p => p.due).id);
  const dl = answer('What deadlines do I have this week?', s.state, NOW);
  assert.ok(dl.items.every(i => s.state.activities.some(a => a.id === i.id)));
  assert.equal(answer('What am I waiting for?', s.state, NOW).items.length, 1);
});

test('reports export to CSV and Excel', async () => {
  const s = await demoStore();
  for (const p of s.state.proposals.slice(0, 3)) s.approveProposal(p.id);
  for (const t of ['daily', 'weekly', 'monthly', 'project', 'outstanding', 'followup', 'compliance']) {
    const r = buildReport(t, s.state, NOW);
    assert.ok(r.title && r.columns.length);
    assert.ok(toCsv(r).includes(r.columns[0]));
    assert.ok(toExcelXml(r).startsWith('<?xml'));
  }
});

test('data persists through save and load', async () => {
  const persist = memoryPersist();
  const s = new Store(persist);
  s.addActivity({ title: 'Persist me', due: NOW.toISOString() });
  await s.flush();
  const s2 = new Store(persist); await s2.load();
  assert.equal(s2.state.activities[0].title, 'Persist me');
});
