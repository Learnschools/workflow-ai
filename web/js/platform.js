// Platform layer: the same web code runs inside the Android app (with the
// native bridge `WorkFlowNative`) and in a normal browser.

const N = globalThis.WorkFlowNative || null;
export const isNative = !!N;
export const platformName = isNative ? 'android' : 'web';

let seq = 0;
const pending = new Map();
// Called by the Android side when an async native call completes.
globalThis.__wfNativeResult = (id, ok, payload) => {
  const p = pending.get(id); if (!p) return;
  pending.delete(id);
  ok ? p.resolve(payload) : p.reject(new Error(payload || 'Native call failed'));
};
function nativeAsync(method, ...args) {
  return new Promise((resolve, reject) => {
    const id = `c${++seq}`;
    pending.set(id, { resolve, reject });
    try { N[method](id, ...args); } catch (e) { pending.delete(id); reject(e); }
  });
}

/** HTTP request. On Android it goes through native code (no CORS limits). */
export async function http({ url, method = 'GET', headers = {}, body = null, timeoutMs = 30000 }) {
  if (isNative) {
    const raw = await nativeAsync('http', JSON.stringify({ url, method, headers, body, timeoutMs }));
    const r = JSON.parse(raw);
    return { status: r.status, body: r.body, headers: r.headers || {} };
  }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers, body, signal: ctl.signal });
    return { status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers.entries()) };
  } finally { clearTimeout(t); }
}
export async function httpJson(opts) {
  const r = await http(opts);
  let data = null; try { data = r.body ? JSON.parse(r.body) : null; } catch (_) { /* not json */ }
  if (r.status < 200 || r.status >= 300) {
    const msg = data?.error?.message || data?.error_description || data?.error || `HTTP ${r.status}`;
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)); err.status = r.status; err.data = data; throw err;
  }
  return data;
}

/** Secure storage: Android Keystore (AES-GCM) on device; browser storage on web. */
export const secure = {
  async get(key) { if (isNative) return N.secureGet(key) || null; return localStorage.getItem(`wf.secure.${key}`); },
  async set(key, value) { if (isNative) return N.secureSet(key, value ?? ''); localStorage.setItem(`wf.secure.${key}`, value ?? ''); },
  async remove(key) { if (isNative) return N.secureSet(key, ''); localStorage.removeItem(`wf.secure.${key}`); },
};

export function openExternal(url) { if (isNative) N.openUrl(url); else window.open(url, '_blank', 'noopener'); }

export async function saveFile(name, mime, content) {
  if (isNative) return nativeAsync('saveFile', name, mime, content);
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return `Downloaded ${name}`;
}

export function printHtml(title, html) {
  if (isNative) { N.printHtml(title, html); return; }
  const w = window.open('', '_blank');
  if (!w) throw new Error('Pop-up blocked. Allow pop-ups to print or save as PDF.');
  w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}

// ---- Notifications & reminders ----
const webTimers = new Map();
export async function requestNotificationPermission() {
  if (isNative) return N.requestNotificationPermission();
  if (!('Notification' in globalThis)) return 'unsupported';
  if (Notification.permission === 'default') return Notification.requestPermission();
  return Notification.permission;
}
export function notificationStatus() {
  if (isNative) { try { return JSON.parse(N.notificationStatus()); } catch (_) { return {}; } }
  return { notifications: ('Notification' in globalThis) ? Notification.permission : 'unsupported', exactAlarms: 'n/a' };
}
export function openExactAlarmSettings() { if (isNative) N.openExactAlarmSettings(); }

/** Replaces all scheduled reminders. On Android they survive app close and reboot. */
export function scheduleReminders(list) {
  if (isNative) { N.setReminders(JSON.stringify(list.map(r => ({ id: r.id, at: r.at, title: r.title, body: r.body })))); return; }
  for (const t of webTimers.values()) clearTimeout(t);
  webTimers.clear();
  const horizon = Date.now() + 24 * 3600e3; // browsers only keep timers while the tab is open
  for (const r of list) {
    if (r.at > horizon) continue;
    webTimers.set(r.id, setTimeout(() => {
      if ('Notification' in globalThis && Notification.permission === 'granted') new Notification(r.title, { body: r.body, tag: String(r.id) });
      globalThis.dispatchEvent(new CustomEvent('wf-reminder', { detail: r }));
    }, Math.max(0, r.at - Date.now())));
  }
}
export function testNotification() {
  if (isNative) { N.testNotification(); return; }
  if ('Notification' in globalThis && Notification.permission === 'granted') new Notification('WorkFlow AI', { body: 'Notifications are working.' });
  else throw new Error('Notifications are not allowed in this browser.');
}

// ---- Deep links (OAuth redirects) ----
const linkHandlers = new Set();
globalThis.__wfDeepLink = (url) => { for (const h of linkHandlers) { try { h(url); } catch (e) { console.error(e); } } };
export function onDeepLink(fn) { linkHandlers.add(fn); if (isNative) { const p = N.takePendingLink(); if (p) setTimeout(() => fn(p), 0); } return () => linkHandlers.delete(fn); }

export function appInfo() { if (isNative) { try { return JSON.parse(N.appInfo()); } catch (_) { /* ignore */ } } return { platform: 'web', version: 'web' }; }

// ---- Reading notifications from email / chat apps (Android) ----
function nativeInfo() { try { return JSON.parse(N.appInfo()); } catch (_) { return {}; } }
// The Lite Android edition has no notification reader (so it installs where Play Protect blocks it).
export const notifReadingSupported = isNative && typeof N.notifAccessEnabled === 'function' && nativeInfo().notifReading !== false;
export function notifAccess() { return notifReadingSupported ? !!N.notifAccessEnabled() : false; }
export function openNotifAccess() { if (notifReadingSupported) N.openNotifAccessSettings(); }
export function openAppInfo() { if (notifReadingSupported) N.openAppInfo(); }
export function takeCaptured() { if (!notifReadingSupported) return []; try { return JSON.parse(N.takeCapturedNotifications() || '[]'); } catch (_) { return []; } }
export function configureNotifReading(email, chat, alerts) { if (notifReadingSupported) N.configureNotifReading(!!email, !!chat, !!alerts); }

/** Background new-mail checks (Android): the list of password-sign-in accounts to watch. */
export function setMailAccounts(list) { if (isNative && typeof N.setMailAccounts === 'function') N.setMailAccounts(JSON.stringify(list)); }

/** Read-only IMAP (Android only). */
export const imapSupported = isNative && typeof N.imapFetch === 'function';
export async function imapFetch(req) {
  if (!imapSupported) throw new Error('Email and password sign-in works in the Android app. In a browser, use Connect Gmail or Connect Outlook.');
  return JSON.parse(await nativeAsync('imapFetch', JSON.stringify(req)));
}

// ---- Shared text (Android "Share" from another app) ----
const shareHandlers = new Set();
globalThis.__wfShare = (json) => { let d; try { d = JSON.parse(json); } catch (_) { return; } for (const h of shareHandlers) { try { h(d); } catch (e) { console.error(e); } } };
export function onShare(fn) { shareHandlers.add(fn); if (isNative && typeof N.takePendingShare === 'function') { const p = N.takePendingShare(); if (p) setTimeout(() => globalThis.__wfShare(p), 300); } return () => shareHandlers.delete(fn); }
