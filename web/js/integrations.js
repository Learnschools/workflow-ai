// Gmail (Google OAuth 2.0 + Gmail API) and Outlook (Microsoft Entra + Graph)
// integrations, read-only. Plus the optional OpenAI analysis pass.
// Nothing here can send, forward, delete or modify email: only read scopes are requested.

import { http, httpJson, secure, openExternal, isNative, onDeepLink, imapFetch } from './platform.js';
import { llmPrompt, mergeLlm } from './engine.js';
import { uid } from './store.js';

export const APP_SCHEME = 'com.workflowai.app';
export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'openid', 'email'];
export const MS_SCOPES = ['offline_access', 'User.Read', 'Mail.Read'];

// ---------- PKCE helpers ----------
function b64url(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function randomString(n = 48) { return b64url(crypto.getRandomValues(new Uint8Array(n))); }
async function challenge(verifier) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)); return b64url(new Uint8Array(d)); }
const form = o => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

function redirectUri(provider) {
  if (isNative) return provider === 'google' ? `${APP_SCHEME}:/oauth2redirect` : `${APP_SCHEME}://auth`;
  return `${location.origin}${location.pathname}`;
}

// Pending OAuth requests are stored (not in memory) so a page reload on the web does not lose them.
function savePending(p) { sessionStorage.setItem('wf.oauth', JSON.stringify(p)); localStorage.setItem('wf.oauth', JSON.stringify(p)); }
function takePending(state) {
  const raw = sessionStorage.getItem('wf.oauth') || localStorage.getItem('wf.oauth');
  sessionStorage.removeItem('wf.oauth'); localStorage.removeItem('wf.oauth');
  const p = raw ? JSON.parse(raw) : null;
  if (!p || p.state !== state) throw new Error('Sign-in response did not match the request (state check failed). Please try again.');
  if (Date.now() - p.at > 10 * 60e3) throw new Error('Sign-in took too long. Please try again.');
  return p;
}

// ---------- Start sign-in ----------
export async function startGoogle(settings) {
  if (!isNative) return startGoogleWeb(settings);
  if (!settings.googleClientId) throw new Error('Add your Google OAuth client ID in Settings first (see the setup guide).');
  const verifier = randomString(); const state = randomString(16);
  savePending({ provider: 'google', verifier, state, at: Date.now(), clientId: settings.googleClientId });
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + form({
    client_id: settings.googleClientId, redirect_uri: redirectUri('google'), response_type: 'code', scope: GOOGLE_SCOPES.join(' '),
    code_challenge: await challenge(verifier), code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent',
  });
  openExternal(url);
}

// Web: Google Identity Services token client (no client secret in the browser).
async function startGoogleWeb(settings) {
  const clientId = settings.googleWebClientId || settings.googleClientId;
  if (!clientId) throw new Error('Add your Google web client ID in Settings first.');
  await new Promise((res, rej) => {
    if (globalThis.google?.accounts?.oauth2) return res();
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = res; s.onerror = () => rej(new Error('Could not load Google sign-in.')); document.head.appendChild(s);
  });
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: GOOGLE_SCOPES.join(' '),
      callback: async (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        try { resolve(await finishAccount('gmail', { access_token: resp.access_token, expires_in: resp.expires_in, web: true, clientId })); } catch (e) { reject(e); }
      },
    });
    client.requestAccessToken();
  });
}

export async function startMicrosoft(settings) {
  if (!settings.microsoftClientId) throw new Error('Add your Microsoft application (client) ID in Settings first (see the setup guide).');
  const verifier = randomString(); const state = randomString(16);
  const tenant = settings.microsoftTenant || 'common';
  savePending({ provider: 'microsoft', verifier, state, at: Date.now(), clientId: settings.microsoftClientId, tenant });
  const url = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?` + form({
    client_id: settings.microsoftClientId, redirect_uri: redirectUri('microsoft'), response_type: 'code', response_mode: 'query',
    scope: MS_SCOPES.join(' '), code_challenge: await challenge(verifier), code_challenge_method: 'S256', state, prompt: 'select_account',
  });
  if (isNative) openExternal(url); else location.assign(url);
}

/** Handles the OAuth redirect (deep link on Android, or ?code= on the web). Returns the new account. */
export async function completeOAuth(url) {
  const u = new URL(url.replace(/^com\.workflowai\.app:\/\/?/, 'https://redirect.local/'));
  const q = u.searchParams;
  if (q.get('error')) throw new Error(q.get('error_description') || q.get('error'));
  const code = q.get('code'); const state = q.get('state');
  if (!code || !state) return null;
  const p = takePending(state);
  if (p.provider === 'google') {
    const tok = await httpJson({ url: 'https://oauth2.googleapis.com/token', method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_id: p.clientId, code, code_verifier: p.verifier, redirect_uri: redirectUri('google'), grant_type: 'authorization_code' }) });
    return finishAccount('gmail', { ...tok, clientId: p.clientId });
  }
  const tok = await httpJson({ url: `https://login.microsoftonline.com/${encodeURIComponent(p.tenant)}/oauth2/v2.0/token`, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_id: p.clientId, code, code_verifier: p.verifier, redirect_uri: redirectUri('microsoft'), grant_type: 'authorization_code', scope: MS_SCOPES.join(' ') }) });
  return finishAccount('outlook', { ...tok, clientId: p.clientId, tenant: p.tenant });
}

async function finishAccount(provider, tok) {
  const t = { access_token: tok.access_token, refresh_token: tok.refresh_token || null, expires_at: Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60000, clientId: tok.clientId, tenant: tok.tenant, web: !!tok.web };
  let address;
  if (provider === 'gmail') address = (await httpJson({ url: 'https://gmail.googleapis.com/gmail/v1/users/me/profile', headers: { Authorization: `Bearer ${t.access_token}` } })).emailAddress;
  else { const me = await httpJson({ url: 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName', headers: { Authorization: `Bearer ${t.access_token}` } }); address = me.mail || me.userPrincipalName; }
  const account = { id: uid('acct'), provider, address: String(address || '').toLowerCase(), status: 'connected', connectedAt: new Date().toISOString(), lastSync: null, cursor: null };
  await secure.set(`tok:${account.id}`, JSON.stringify(t));
  return account;
}

export async function disconnect(account) { await secure.remove(`tok:${account.id}`); await secure.remove(`imap:${account.id}`); }

async function accessToken(account) {
  const raw = await secure.get(`tok:${account.id}`);
  if (!raw) throw Object.assign(new Error('Not signed in. Reconnect this account.'), { reauth: true });
  const t = JSON.parse(raw);
  if (Date.now() < t.expires_at) return t.access_token;
  if (!t.refresh_token) throw Object.assign(new Error('Sign-in expired. Reconnect this account.'), { reauth: true });
  let tok;
  try {
    if (account.provider === 'gmail') tok = await httpJson({ url: 'https://oauth2.googleapis.com/token', method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: t.clientId, refresh_token: t.refresh_token, grant_type: 'refresh_token' }) });
    else tok = await httpJson({ url: `https://login.microsoftonline.com/${encodeURIComponent(t.tenant || 'common')}/oauth2/v2.0/token`, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ client_id: t.clientId, refresh_token: t.refresh_token, grant_type: 'refresh_token', scope: MS_SCOPES.join(' ') }) });
  } catch (e) { if (e.status === 400 || e.status === 401) e.reauth = true; throw e; }
  t.access_token = tok.access_token; t.expires_at = Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60000;
  if (tok.refresh_token) t.refresh_token = tok.refresh_token;
  await secure.set(`tok:${account.id}`, JSON.stringify(t));
  return t.access_token;
}

// Retries on rate limits / server errors with backoff.
async function api(account, url, attempt = 0) {
  const token = await accessToken(account);
  try { return await httpJson({ url, headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } }); }
  catch (e) {
    if ((e.status === 429 || e.status >= 500) && attempt < 3) { await new Promise(r => setTimeout(r, 1000 * 2 ** attempt)); return api(account, url, attempt + 1); }
    throw e;
  }
}

// ---------- Gmail sync ----------
function b64decode(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}
function gmailBody(payload) {
  let text = null, html = null; const attachments = [];
  const walk = p => {
    if (!p) return;
    if (p.filename) attachments.push({ name: p.filename, size: p.body?.size || 0, mime: p.mimeType });
    else if (p.mimeType === 'text/plain' && p.body?.data && text == null) text = b64decode(p.body.data);
    else if (p.mimeType === 'text/html' && p.body?.data && html == null) html = b64decode(p.body.data);
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  return { body: text ?? html ?? '', attachments };
}
function gmailToEmail(m, account) {
  const h = Object.fromEntries((m.payload?.headers || []).map(x => [x.name.toLowerCase(), x.value]));
  const { body, attachments } = gmailBody(m.payload);
  const split = s => (s ? s.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(x => x.trim()).filter(Boolean) : []);
  return { provider: 'gmail', accountId: account.id, providerId: m.id, threadId: `g:${m.threadId}`, from: h.from || '', to: split(h.to), cc: split(h.cc), date: new Date(Number(m.internalDate) || h.date || Date.now()).toISOString(), subject: h.subject || '', body, snippet: m.snippet, attachments, labels: m.labelIds || [] };
}

export async function syncGmail(account, settings, onProgress) {
  const base = 'https://gmail.googleapis.com/gmail/v1/users/me';
  let ids = []; let historyId = account.cursor;
  if (historyId) {
    try {
      let page = null;
      do {
        const r = await api(account, `${base}/history?startHistoryId=${historyId}&historyTypes=messageAdded&maxResults=200${page ? `&pageToken=${page}` : ''}`);
        for (const h of r.history || []) for (const x of h.messagesAdded || []) ids.push(x.message.id);
        page = r.nextPageToken; if (r.historyId) historyId = r.historyId;
      } while (page && ids.length < 500);
    } catch (e) { if (e.status === 404) historyId = null; else throw e; } // history expired: fall back to full list
  }
  if (!historyId) {
    let page = null;
    do {
      const r = await api(account, `${base}/messages?maxResults=100&q=${encodeURIComponent(`newer_than:${settings.syncDays || 14}d -in:spam -in:trash -category:promotions -category:social`)}${page ? `&pageToken=${page}` : ''}`);
      ids.push(...(r.messages || []).map(m => m.id)); page = r.nextPageToken;
    } while (page && ids.length < 300);
    const prof = await api(account, `${base}/profile`); historyId = prof.historyId;
  }
  ids = [...new Set(ids)];
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    onProgress?.(`Reading Gmail ${i + 1} of ${ids.length}`);
    try { out.push(gmailToEmail(await api(account, `${base}/messages/${ids[i]}?format=full`), account)); } catch (e) { if (e.status !== 404) throw e; }
  }
  return { emails: out, cursor: historyId };
}

// ---------- Outlook sync (Graph delta queries for Inbox and Sent Items) ----------
function graphToEmail(m, account) {
  const addr = r => r?.emailAddress ? `${r.emailAddress.name || ''} <${r.emailAddress.address}>`.trim() : '';
  return { provider: 'outlook', accountId: account.id, providerId: m.id, threadId: m.conversationId ? `o:${m.conversationId}` : null, from: addr(m.from), to: (m.toRecipients || []).map(addr), cc: (m.ccRecipients || []).map(addr), date: m.receivedDateTime || m.sentDateTime, subject: m.subject || '', body: m.body?.content || m.bodyPreview || '', snippet: m.bodyPreview, attachments: m.hasAttachments ? [{ name: '(attachments)', size: 0, mime: '' }] : [], labels: [m.parentFolderId ? 'folder' : ''] };
}
export async function syncOutlook(account, settings, onProgress) {
  const cursor = account.cursor ? JSON.parse(account.cursor) : {};
  const since = new Date(Date.now() - (settings.syncDays || 14) * 86400000).toISOString();
  const select = '$select=id,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,body,bodyPreview,hasAttachments,parentFolderId';
  const out = [];
  for (const folder of ['inbox', 'sentitems']) {
    let url = cursor[folder] || `https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages/delta?${select}&$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}`;
    let guard = 0;
    while (url && guard++ < 30) {
      onProgress?.(`Reading Outlook ${folder === 'inbox' ? 'Inbox' : 'Sent'} (${out.length})`);
      let r;
      try { r = await api(account, url); } catch (e) { if (e.status === 410 && cursor[folder]) { delete cursor[folder]; url = null; break; } throw e; }
      for (const m of r.value || []) if (!m['@removed']) out.push(graphToEmail(m, account));
      if (r['@odata.deltaLink']) { cursor[folder] = r['@odata.deltaLink']; url = null; } else url = r['@odata.nextLink'];
    }
  }
  return { emails: out, cursor: JSON.stringify(cursor) };
}

export async function syncAccount(account, settings, onProgress) {
  if (account.provider === 'gmail') return syncGmail(account, settings, onProgress);
  if (account.provider === 'outlook') return syncOutlook(account, settings, onProgress);
  if (account.provider === 'imap') return syncImap(account, settings, onProgress);
  return { emails: [], cursor: account.cursor };
}

// ---------- Optional OpenAI analysis ----------
export function makeAiAnalyser(settings) {
  if (settings.aiProvider !== 'openai' || !settings.openaiKey) return null;
  return async (email, rules, ctx) => {
    const { system, user } = llmPrompt(email, ctx);
    const r = await httpJson({
      url: `${(settings.openaiBase || 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`, method: 'POST', timeoutMs: 45000,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.openaiKey}` },
      body: JSON.stringify({ model: settings.openaiModel || 'gpt-4o-mini', temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    const content = r?.choices?.[0]?.message?.content;
    return mergeLlm(rules, JSON.parse(content), email);
  };
}

export async function testOpenAi(settings) {
  const r = await httpJson({ url: `${(settings.openaiBase || 'https://api.openai.com/v1').replace(/\/$/, '')}/models`, headers: { Authorization: `Bearer ${settings.openaiKey}` } });
  return (r.data || []).length;
}

export { onDeepLink, http };

// ---------- Simple sign-in: email address + password over IMAP (read-only) ----------
const IMAP_PRESETS = [
  { re: /^(gmail|googlemail)\.com$/, host: 'imap.gmail.com', name: 'Gmail', appPassword: 'https://myaccount.google.com/apppasswords', note: 'Gmail needs an app password (turn on 2-Step Verification first), not your normal password.' },
  { re: /^(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com)$/, host: 'imap.mail.yahoo.com', name: 'Yahoo Mail', appPassword: 'https://login.yahoo.com/myaccount/security/app-password', note: 'Yahoo needs an app password from Account security, not your normal password.' },
  { re: /^(icloud|me|mac)\.com$/, host: 'imap.mail.me.com', name: 'iCloud Mail', appPassword: 'https://account.apple.com', note: 'iCloud needs an app-specific password.' },
  { re: /^aol\.com$/, host: 'imap.aol.com', name: 'AOL Mail', appPassword: 'https://login.aol.com/account/security', note: 'AOL needs an app password.' },
  { re: /^(outlook|hotmail|live|msn)\.[a-z.]+$/, host: null, name: 'Outlook.com', note: 'Microsoft no longer allows password sign-in for Outlook.com. Use Connect Outlook instead.' },
  { re: /^zoho\.[a-z.]+$/, host: 'imap.zoho.com', name: 'Zoho Mail' },
  { re: /^gmx\.[a-z.]+$/, host: 'imap.gmx.com', name: 'GMX' },
];
export function imapPreset(address) {
  const domain = String(address || '').split('@')[1]?.toLowerCase() || '';
  const p = IMAP_PRESETS.find(x => x.re.test(domain));
  return p ? { ...p, port: 993 } : { host: domain ? `imap.${domain}` : '', port: 993, name: domain || 'Email', note: 'Your work email may use a different server. Ask IT for the IMAP server name if sign-in fails.' };
}

/**
 * Finds the IMAP server for any address, including company domains:
 * 1. known providers, 2. Thunderbird's public autoconfig database,
 * 3. the domain's MX records (Google Workspace, Microsoft 365, Zoho...),
 * 4. common names (imap.domain, mail.domain, domain).
 */
export async function discoverImap(address) {
  const domain = String(address).split('@')[1]?.toLowerCase() || '';
  const preset = imapPreset(address);
  if (preset.re) return { candidates: preset.host ? [preset.host] : [], preset };
  const cands = [];
  let hint = null;
  try {
    const r = await http({ url: `https://autoconfig.thunderbird.net/v1.1/${encodeURIComponent(domain)}`, timeoutMs: 8000 });
    if (r.status === 200) for (const m of r.body.matchAll(/<incomingServer type="imap">[\s\S]*?<hostname>([^<]+)<\/hostname>/g)) cands.push(m[1].replace('%EMAILDOMAIN%', domain));
  } catch (_) { /* offline or blocked: continue */ }
  try {
    const r = await http({ url: `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, timeoutMs: 8000 });
    const mx = (JSON.parse(r.body).Answer || []).map(a => String(a.data).split(' ').pop().replace(/\.$/, '').toLowerCase());
    if (mx.some(h => /google(mail)?\.com$/.test(h))) { cands.unshift('imap.gmail.com'); hint = 'Your company email is run by Google Workspace. Use an app password (Google Account > Security > App passwords). If your company has turned that off, ask IT to allow IMAP.'; }
    else if (mx.some(h => /outlook\.com$|office365|protection\.outlook/.test(h))) { cands.unshift('outlook.office365.com'); hint = 'Your company email is run by Microsoft 365. Most companies have turned off password sign-in for it. If sign-in fails, use "Connect Outlook" in Settings or share emails into the app instead.'; }
    else if (mx.some(h => /zoho/.test(h))) cands.unshift('imap.zoho.com');
    else for (const h of mx.slice(0, 2)) cands.push(h);
  } catch (_) { /* continue */ }
  cands.push(`imap.${domain}`, `mail.${domain}`, domain);
  return { candidates: [...new Set(cands)].slice(0, 6), preset: { ...preset, note: hint || preset.note } };
}

/** Signs in once to test the details, then stores the password encrypted on the device. */
export async function connectImap({ address, password, host, port, user }, onProgress) {
  address = String(address || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Error('Enter a valid email address.');
  if (!password) throw new Error('Enter your password.');
  const preset = imapPreset(address);
  // App passwords (Gmail, Yahoo, iCloud, AOL) never contain spaces, but are often shown in groups.
  if (preset.appPassword) password = String(password).replace(/\s+/g, '');
  else password = String(password).trim();
  let hosts; let note = preset.note;
  if (host && host.trim()) hosts = [host.trim()];
  else { onProgress?.('Finding your mail server…'); const d = await discoverImap(address); hosts = d.candidates; note = d.preset.note; }
  if (!hosts.length) throw new Error(note || 'Enter the IMAP server under Server settings.');
  const users = user && user.trim() ? [user.trim()] : [address, address.split('@')[0]];
  let lastErr = null; let authErr = null;
  for (const h of hosts) {
    for (const u of users) {
      onProgress?.(`Trying ${h}…`);
      const req = { host: h, port: Number(port) || 993, user: u, password, sinceDays: 1, max: 1 };
      try {
        await imapFetch(req);
        const id = uid('acct');
        await secure.set(`imap:${id}`, password);
        return { id, provider: 'imap', address, host: h, port: req.port, user: u, label: preset.re ? preset.name : address.split('@')[1], status: 'connected', connectedAt: new Date().toISOString(), lastSync: null, cursor: null };
      } catch (e) {
        if (/AUTH:/.test(e.message)) { authErr = e; continue; } // server found, wrong user/password
        lastErr = e; break; // server not reachable: next host
      }
    }
    if (authErr) break;
  }
  if (authErr) throw new Error(`${String(authErr.message).replace(/^AUTH: /, '')} ${note || ''}`.trim());
  throw new Error(`Could not reach your mail server (tried ${hosts.join(', ')}). Ask IT for the IMAP server name and enter it under Server settings. ${lastErr ? `(${lastErr.message})` : ''}`);
}

export async function syncImap(account, settings, onProgress) {
  onProgress?.(`Reading ${account.address}…`);
  let r;
  try {
    r = await imapFetch({ host: account.host, port: account.port || 993, user: account.user || account.address, passwordKey: `imap:${account.id}`, sinceDays: settings.syncDays || 14, max: 150, cursor: account.cursor ? JSON.parse(account.cursor) : {} });
  } catch (e) { if (/AUTH:|Password not found/.test(e.message)) e.reauth = true; e.message = String(e.message).replace(/^AUTH: /, ''); throw e; }
  const emails = r.messages.map(m => ({ provider: 'imap', accountId: account.id, providerId: m.providerId, threadId: m.threadKey ? `i:${m.threadKey}` : null, from: m.from, to: m.to, cc: m.cc, date: new Date(m.date).toISOString(), subject: m.subject, body: m.body, attachments: m.attachments, labels: [m.folder] }));
  return { emails, cursor: JSON.stringify(r.cursor) };
}
