// Date helpers shared by the engine, planner and UI. Pure functions, no DOM.

export const DAY = 86400000;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WD_SHORT = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON_SHORT = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

export function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
export function endOfDay(d) { const x = new Date(d); x.setHours(23, 59, 0, 0); return x; }
export function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
export function sameDay(a, b) { return startOfDay(a).getTime() === startOfDay(b).getTime(); }
export function isoDate(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
export function startOfWeek(d) { const x = startOfDay(d); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); } // Monday
export function addWorkingDays(d, n, workDays = [1, 2, 3, 4, 5]) {
  let x = new Date(d); let left = n;
  while (left > 0) { x = addDays(x, 1); if (workDays.includes(x.getDay())) left--; }
  return x;
}

function monthIndex(word) {
  if (!word) return -1;
  const w = word.toLowerCase().replace('.', '');
  const full = MONTHS.indexOf(w);
  if (full >= 0) return full;
  return MON_SHORT[w] ?? -1;
}
function weekdayIndex(word) {
  const w = word.toLowerCase();
  const full = WEEKDAYS.indexOf(w);
  if (full >= 0) return full;
  return WD_SHORT[w] ?? -1;
}

// Parses a time phrase like "10am", "2:30 pm", "14:00", "noon". Returns [h, m] or null.
export function parseTime(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  if (/\bnoon\b|\bmidday\b/.test(t)) return [12, 0];
  if (/\b(eod|cob|close of business|end of (the )?day)\b/.test(t)) return [17, 0];
  let m = t.match(/\b(\d{1,2})(?::|\.)(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?/);
  if (m) {
    let h = +m[1]; const min = +m[2];
    if (m[3] && m[3].startsWith('p') && h < 12) h += 12;
    if (m[3] && m[3].startsWith('a') && h === 12) h = 0;
    if (h < 24 && min < 60) return [h, min];
  }
  m = t.match(/\b(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)/);
  if (m) {
    let h = +m[1];
    if (m[2].startsWith('p') && h < 12) h += 12;
    if (m[2].startsWith('a') && h === 12) h = 0;
    if (h < 24) return [h, 0];
  }
  return null;
}

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, fourteen: 14, a: 1, an: 1 };

/**
 * Finds explicit or relative dates in text, relative to `ref` (the email's date).
 * Never invents a date: only phrases that actually name a day are returned.
 * Returns [{date: Date, text, hasTime, ambiguous, kind}] in order of appearance.
 */
export function findDates(text, ref = new Date(), opts = {}) {
  const dateFormat = opts.dateFormat || 'DMY';
  const out = [];
  if (!text) return out;
  const base = startOfDay(ref);
  const push = (date, match, index, extra = {}) => {
    if (!date || isNaN(date)) return;
    // Look for a time right after (or right before) the date phrase.
    const tail = text.slice(index + match.length, index + match.length + 25);
    const head = text.slice(Math.max(0, index - 14), index);
    const tm = parseTime(tail.match(/^[\s,]*(at|by|before|@)?\s*[\d:.apm\s]{1,10}|^[\s,]*(eod|cob|noon)/i)?.[0] || '')
      || parseTime(head.match(/(\d{1,2}(:\d{2})?\s*(am|pm)|noon|eod|cob)\s*(on|,)?\s*$/i)?.[0] || '');
    const d = new Date(date);
    if (tm) d.setHours(tm[0], tm[1], 0, 0); else d.setHours(17, 0, 0, 0);
    out.push({ date: d, text: match.trim(), index, hasTime: !!tm, ambiguous: false, ...extra });
  };
  let m;
  const lower = text;

  // ISO 2026-12-15
  const iso = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g;
  while ((m = iso.exec(lower))) push(new Date(+m[1], +m[2] - 1, +m[3]), m[0], m.index, { kind: 'explicit' });

  // 15/12/2026, 15.12.26, 12/15
  const num = /\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?\b/g;
  while ((m = num.exec(lower))) {
    if (/\d[\/.]\d+[\/.]?\d*\s*(%|kg|km|m\b)/i.test(m[0])) continue;
    if (!m[3] && /:\s*$/.test(lower.slice(Math.max(0, m.index - 1), m.index))) continue;
    let a = +m[1], b = +m[2];
    let y = m[3] ? +m[3] : base.getFullYear();
    if (y < 100) y += 2000;
    let day, mon;
    if (dateFormat === 'MDY') { mon = a; day = b; } else { day = a; mon = b; }
    if (mon > 12 && day <= 12) { [day, mon] = [mon, day]; }
    if (mon < 1 || mon > 12 || day < 1 || day > 31) continue;
    if (!m[3] && m[0].includes('.')) continue; // "1.5" is a number, not a date
    let d = new Date(y, mon - 1, day);
    if (!m[3] && d < addDays(base, -7)) d = new Date(y + 1, mon - 1, day);
    push(d, m[0], m.index, { kind: 'explicit', ambiguous: a <= 12 && b <= 12 && a !== b });
  }

  // 15 December (2026), 15th Dec, December 15(th) (2026)
  const dm = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:,?\s+(20\d{2}))?\b/gi;
  while ((m = dm.exec(lower))) {
    const y = m[3] ? +m[3] : base.getFullYear();
    let d = new Date(y, monthIndex(m[2]), +m[1]);
    if (!m[3] && d < addDays(base, -30)) d = new Date(y + 1, monthIndex(m[2]), +m[1]);
    push(d, m[0], m.index, { kind: 'explicit' });
  }
  const md = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/gi;
  while ((m = md.exec(lower))) {
    if (out.some(o => Math.abs(o.index - m.index) < 4)) continue;
    const y = m[3] ? +m[3] : base.getFullYear();
    let d = new Date(y, monthIndex(m[1]), +m[2]);
    if (!m[3] && d < addDays(base, -30)) d = new Date(y + 1, monthIndex(m[1]), +m[2]);
    push(d, m[0], m.index, { kind: 'explicit' });
  }

  // today / tonight / tomorrow / day after tomorrow
  const rel = /\b(today|tonight|this (?:morning|afternoon|evening)|tomorrow|day after tomorrow)\b/gi;
  while ((m = rel.exec(lower))) {
    const w = m[1].toLowerCase();
    const off = w.startsWith('day after') ? 2 : w === 'tomorrow' ? 1 : 0;
    push(addDays(base, off), m[0], m.index, { kind: 'relative' });
  }

  // (by|on|this|next|before) Friday
  const wd = /\b(?:(next|this|coming|by|on|before|until|till)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thur?s?|fri|sat|sun)\b(?!\s*\d{1,2}\s*(?:st|nd|rd|th)?\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/gi;
  while ((m = wd.exec(lower))) {
    // Skip short forms without a qualifier, they are too noisy ("sat on the committee").
    if (!m[1] && m[2].length < 5) continue;
    if (out.some(o => o.index <= m.index && m.index < o.index + o.text.length + 3)) continue;
    const target = weekdayIndex(m[2]);
    if (target < 0) continue;
    let diff = (target - base.getDay() + 7) % 7;
    const q = (m[1] || '').toLowerCase();
    if (diff === 0 && q !== 'this') diff = 7;
    if (q === 'next' && diff < 7 && (base.getDay() === 0 || target > base.getDay())) diff += 7;
    push(addDays(base, diff), m[0], m.index, { kind: 'relative' });
  }

  // end of (the) week / month, EOW, EOM
  const eo = /\b(end of (?:the |this )?week|eow|end of (?:the |this )?month|eom|close of business|cob|eod|end of (?:the )?day)\b/gi;
  while ((m = eo.exec(lower))) {
    if (out.some(o => Math.abs(o.index - m.index) < 25 && o.hasTime)) continue;
    const w = m[1].toLowerCase();
    let d;
    if (/week|eow/.test(w)) d = addDays(base, (5 - base.getDay() + 7) % 7);
    else if (/month|eom/.test(w)) d = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    else {
      if (out.some(o => Math.abs(o.index - m.index) < 30)) continue; // "Friday COB" already handled
      d = base;
    }
    push(d, m[0], m.index, { kind: 'relative' });
  }

  // within 3 days / in two weeks
  const within = /\b(?:within|in)\s+(\d+|one|two|three|four|five|six|seven|ten|fourteen|a|an)\s+(working |business )?(day|week)s?\b/gi;
  while ((m = within.exec(lower))) {
    const n = /\d/.test(m[1]) ? +m[1] : NUM_WORDS[m[1].toLowerCase()];
    const working = !!m[2];
    const d = m[3].toLowerCase() === 'week' ? addDays(base, 7 * n) : (working ? addWorkingDays(base, n) : addDays(base, n));
    push(d, m[0], m.index, { kind: 'relative' });
  }

  out.sort((a, b) => a.index - b.index);
  return out;
}

export function fmtDate(d, withTime = false) {
  if (!d) return '';
  const x = new Date(d);
  const s = x.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return withTime ? `${s}, ${fmtTime(x)}` : s;
}
export function fmtTime(d) {
  return new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
export function relDay(d, now = new Date()) {
  const diff = Math.round((startOfDay(d) - startOfDay(now)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff < 0) return `${-diff} days ago`;
  if (diff < 7) return `In ${diff} days`;
  return fmtDate(d);
}
