// Reports and exports (Excel via SpreadsheetML .xls, CSV, and printable HTML for PDF).

import { startOfDay, addDays, startOfWeek, fmtDate, isoDate } from './dates.js';
import { displayName } from './engine.js';

export const REPORT_TYPES = [
  { id: 'daily', label: 'Daily activity' },
  { id: 'weekly', label: 'Weekly work' },
  { id: 'monthly', label: 'Monthly performance' },
  { id: 'project', label: 'Project progress' },
  { id: 'outstanding', label: 'Outstanding tasks' },
  { id: 'followup', label: 'Email follow-up' },
  { id: 'compliance', label: 'Deadline compliance' },
];

const d = x => (x ? fmtDate(x, true) : '');
const open = a => a.status !== 'done' && a.status !== 'cancelled';

function range(type, now) {
  if (type === 'daily') { const s = startOfDay(now); return [s, addDays(s, 1)]; }
  if (type === 'weekly') { const s = startOfWeek(now); return [s, addDays(s, 7)]; }
  const s = new Date(now.getFullYear(), now.getMonth(), 1); return [s, new Date(now.getFullYear(), now.getMonth() + 1, 1)];
}

/** Returns { title, summary: [[label, value]], columns, rows } */
export function buildReport(type, state, now = new Date()) {
  const acts = state.activities;
  if (type === 'daily' || type === 'weekly' || type === 'monthly') {
    const [s, e] = range(type, now);
    const inRange = x => x && new Date(x) >= s && new Date(x) < e;
    const completed = acts.filter(a => a.status === 'done' && inRange(a.completedAt));
    const due = acts.filter(a => inRange(a.due));
    const created = acts.filter(a => inRange(a.createdAt));
    const overdue = acts.filter(a => open(a) && a.due && new Date(a.due) < now);
    const onTime = completed.filter(a => !a.due || new Date(a.completedAt) <= new Date(a.due)).length;
    const emails = state.emails.filter(x => inRange(x.date));
    const rows = [...new Map([...due, ...completed, ...created].map(a => [a.id, a])).values()]
      .map(a => [a.title, a.project || '', a.priority, a.status, d(a.due), d(a.completedAt)]);
    return {
      title: `${REPORT_TYPES.find(r => r.id === type).label} report: ${fmtDate(s)}${type !== 'daily' ? ` to ${fmtDate(addDays(e, -1))}` : ''}`,
      summary: [['Emails analysed', emails.length], ['Activities created', created.length], ['Activities completed', completed.length], ['Due in period', due.length], ['Completed on time', `${onTime} of ${completed.length}`], ['Overdue now', overdue.length], ['Completion rate', due.length ? `${Math.round(100 * due.filter(a => a.status === 'done').length / due.length)}%` : 'n/a']],
      columns: ['Activity', 'Project', 'Priority', 'Status', 'Due', 'Completed'], rows,
    };
  }
  if (type === 'project') {
    const rows = state.projects.map(p => {
      const pa = acts.filter(a => a.projectId === p.id);
      const done = pa.filter(a => a.status === 'done').length;
      const od = pa.filter(a => open(a) && a.due && new Date(a.due) < now).length;
      const next = pa.filter(a => open(a) && a.due).sort((a, b) => new Date(a.due) - new Date(b.due))[0];
      return [p.name + (p.archived ? ' (archived)' : ''), pa.length, done, pa.length ? `${Math.round(100 * done / pa.length)}%` : '0%', od, next ? `${next.title} (${fmtDate(next.due)})` : ''];
    });
    return { title: `Project progress report: ${fmtDate(now)}`, summary: [['Projects', state.projects.filter(p => !p.archived).length]], columns: ['Project', 'Activities', 'Done', 'Progress', 'Overdue', 'Next deadline'], rows };
  }
  if (type === 'outstanding') {
    const o = acts.filter(open).sort((a, b) => (a.due ? new Date(a.due) : Infinity) - (b.due ? new Date(b.due) : Infinity));
    return { title: `Outstanding tasks: ${fmtDate(now)}`, summary: [['Open', o.length], ['Overdue', o.filter(a => a.due && new Date(a.due) < now).length], ['No deadline', o.filter(a => !a.due).length]], columns: ['Activity', 'Project', 'Priority', 'Responsible', 'Due', 'Status'], rows: o.map(a => [a.title, a.project || '', a.priority, a.responsible || '', d(a.due), a.status]) };
  }
  if (type === 'followup') {
    const f = state.followups;
    const label = { reply: 'Reply needed', awaiting: 'Waiting for reply', approval: 'Approval pending' };
    return { title: `Email follow-up report: ${fmtDate(now)}`, summary: [['Open', f.filter(x => x.status === 'open').length], ['Resolved', f.filter(x => x.status === 'done').length], ['Overdue', f.filter(x => x.status === 'open' && new Date(x.dueAt) < now).length]], columns: ['Subject', 'Type', 'Person', 'Due', 'Status', 'Resolution'], rows: f.map(x => [x.subject, label[x.type] || x.type, displayName(x.counterpart), d(x.dueAt), x.status, x.resolution || '']) };
  }
  if (type === 'compliance') {
    const withDue = acts.filter(a => a.due && (a.status === 'done' || new Date(a.due) < now));
    const met = withDue.filter(a => a.status === 'done' && new Date(a.completedAt) <= new Date(a.due));
    return { title: `Deadline compliance report: ${fmtDate(now)}`, summary: [['Deadlines passed or completed', withDue.length], ['Met', met.length], ['Missed', withDue.length - met.length], ['Compliance', withDue.length ? `${Math.round(100 * met.length / withDue.length)}%` : 'n/a']], columns: ['Activity', 'Due', 'Completed', 'Result'], rows: withDue.map(a => [a.title, d(a.due), d(a.completedAt), met.includes(a) ? 'Met' : (a.status === 'done' ? 'Late' : 'Missed (still open)')]) };
  }
  throw new Error('Unknown report');
}

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function toCsv(r) {
  const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [r.title, '', ...r.summary.map(x => x.map(q).join(',')), '', r.columns.map(q).join(','), ...r.rows.map(x => x.map(q).join(','))].join('\r\n');
}

// Excel 2003 XML spreadsheet: opens directly in Excel, LibreOffice and Google Sheets.
export function toExcelXml(r) {
  const cell = (v, style) => `<Cell${style ? ` ss:StyleID="${style}"` : ''}><Data ss:Type="${typeof v === 'number' ? 'Number' : 'String'}">${esc(v)}</Data></Cell>`;
  const row = (cells, style) => `<Row>${cells.map(c => cell(c, style)).join('')}</Row>`;
  return `<?xml version="1.0"?>\n<?mso-application progid="Excel.Sheet"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n<Styles><Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#E8ECFB" ss:Pattern="Solid"/></Style><Style ss:ID="t"><Font ss:Bold="1" ss:Size="14"/></Style></Styles>\n<Worksheet ss:Name="Report"><Table>${row([r.title], 't')}<Row/>${r.summary.map(s => row(s)).join('')}<Row/>${row(r.columns, 'h')}${r.rows.map(x => row(x)).join('')}</Table></Worksheet>\n</Workbook>`;
}

export function toHtml(r) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>body{font:13px system-ui,sans-serif;margin:24px;color:#1b1f2a}h1{font-size:18px}table{border-collapse:collapse;width:100%;margin-top:12px}td,th{border:1px solid #d6d9e0;padding:6px 8px;text-align:left;vertical-align:top}th{background:#eef1fb}.s td{border:none;padding:2px 12px 2px 0}</style></head><body><h1>${esc(r.title)}</h1><table class="s">${r.summary.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`).join('')}</table><table><thead><tr>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.rows.map(x => `<tr>${x.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.columns.length}">No records</td></tr>`}</tbody></table><p style="color:#777;margin-top:16px">Generated by WorkFlow AI on ${esc(new Date().toLocaleString())}</p></body></html>`;
}

export function reportFileName(r, ext) { return `${r.title.replace(/[^\w]+/g, '-').replace(/-+$/, '').slice(0, 60)}-${isoDate(new Date())}.${ext}`; }
