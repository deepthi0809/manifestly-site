/* Manifest & Bloom reminder push server: a Cloudflare Worker on the free plan.
   For each device it stores only an anonymous push address (the browser's push endpoint), the
   time zone and the reminder times, such as 09:00 and 11:11. No names, messages or journal data.
   Every minute it sends an empty, VAPID-signed Web Push to each device whose reminder time it
   is; the app's service worker then builds the message from settings kept on the phone.
   Bindings: DB (D1). Secret: VAPID_PRIVATE_JWK. Vars: ALLOWED_ORIGINS, VAPID_SUBJECT.
   Optional service binding SELF (this worker) for sending more than BATCH pushes a minute. */

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];
const MAX_TIMES = 20;
const BATCH = 40;              // pushes per invocation (the free plan allows 50 outgoing requests)
const STALE_MS = 60 * 86400000; // devices that have not opened the app for 60 days are removed
const MAX_FAILURES = 30;

export default {
  fetch: (request, env) => handleRequest(request, env),
  scheduled: (event, env, ctx) => ctx.waitUntil(runMinute(new Date(event.scheduledTime), env)),
};

/* ---------- HTTP API ---------- */
export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean).includes(origin);
  const cors = allowed ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : { Vary: 'Origin' };
  if (request.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });
  if (url.pathname === '/' && request.method === 'GET') return new Response('Manifest & Bloom reminders are running.', { headers: cors });
  if (url.pathname === '/schedule' && request.method === 'POST') {
    if (!allowed) return json({ error: 'origin not allowed' }, 403, cors);
    let body;
    try { const text = await request.text(); if (text.length > 4096) throw new Error('too large'); body = JSON.parse(text); } catch { return json({ error: 'invalid request' }, 400, cors); }
    const schedule = validateSchedule(body);
    if (schedule.error) return json({ error: schedule.error }, 400, cors);
    await saveSchedule(env.DB, schedule, Date.now());
    return json({ ok: true, times: schedule.times.length }, 200, cors);
  }
  if (url.pathname === '/fanout' && request.method === 'POST') {
    if (request.headers.get('X-Fanout-Key') !== await fanoutKey(env)) return json({ error: 'forbidden' }, 403);
    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.endpoints) || body.endpoints.length > BATCH) return json({ error: 'invalid batch' }, 400);
    return json(await sendBatch(body.endpoints.filter(isPushEndpoint), env));
  }
  return json({ error: 'not found' }, 404, cors);
}
function json(data, status = 200, headers = {}) { return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } }); }

export function isPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 800) return false;
  try { const u = new URL(value); return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some(re => re.test(u.hostname)); } catch { return false; }
}
export function validTimeZone(tz) {
  if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
export function validateSchedule(body) {
  if (!body || typeof body !== 'object') return { error: 'invalid request' };
  if (!isPushEndpoint(body.endpoint)) return { error: 'invalid push endpoint' };
  if (!validTimeZone(body.tz)) return { error: 'invalid time zone' };
  if (!Array.isArray(body.times) || body.times.length > MAX_TIMES) return { error: 'invalid times' };
  if (!body.times.every(t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return { error: 'invalid times' };
  return { endpoint: body.endpoint, tz: body.tz, times: [...new Set(body.times)] };
}
export async function saveSchedule(db, { endpoint, tz, times }, now) {
  const statements = [db.prepare('DELETE FROM reminder_times WHERE endpoint = ?').bind(endpoint)];
  if (!times.length) statements.push(db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(endpoint));
  else {
    statements.push(db.prepare('INSERT INTO subscriptions (endpoint, tz, updated_at, failures) VALUES (?, ?, ?, 0) ON CONFLICT(endpoint) DO UPDATE SET tz = excluded.tz, updated_at = excluded.updated_at, failures = 0').bind(endpoint, tz, now));
    for (const time of times) statements.push(db.prepare('INSERT INTO reminder_times (endpoint, tz, time) VALUES (?, ?, ?)').bind(endpoint, tz, time));
  }
  await db.batch(statements);
}

/* ---------- Every minute ---------- */
export function localTime(date, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
    const get = type => parts.find(p => p.type === type)?.value;
    return `${get('hour')}:${get('minute')}`;
  } catch { return null; }
}
export async function dueEndpoints(db, now) {
  const { results: zones } = await db.prepare('SELECT DISTINCT tz FROM reminder_times').all();
  const pairs = zones.map(z => [z.tz, localTime(now, z.tz)]).filter(p => p[1]);
  const endpoints = new Set();
  for (let i = 0; i < pairs.length; i += 45) { // D1 allows 100 bound parameters per query
    const chunk = pairs.slice(i, i + 45);
    const sql = `SELECT DISTINCT endpoint FROM reminder_times WHERE ${chunk.map(() => '(tz = ? AND time = ?)').join(' OR ')}`;
    const { results } = await db.prepare(sql).bind(...chunk.flat()).all();
    for (const row of results) endpoints.add(row.endpoint);
  }
  return [...endpoints];
}
export async function runMinute(now, env) {
  const endpoints = await dueEndpoints(env.DB, now);
  const summary = { due: endpoints.length, sent: 0, gone: 0, failed: 0 };
  const add = r => { summary.sent += r.sent; summary.gone += r.gone; summary.failed += r.failed; };
  add(await sendBatch(endpoints.slice(0, BATCH), env));
  const rest = endpoints.slice(BATCH);
  if (rest.length) {
    if (env.SELF) {
      const key = await fanoutKey(env);
      const batches = [];
      for (let i = 0; i < rest.length; i += BATCH) batches.push(rest.slice(i, i + BATCH));
      const results = await Promise.all(batches.map(batch => env.SELF.fetch('https://self/fanout', { method: 'POST', headers: { 'X-Fanout-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoints: batch }) }).then(r => r.json()).catch(() => ({ sent: 0, gone: 0, failed: batch.length }))));
      results.forEach(add);
    } else {
      console.warn(`${rest.length} reminders skipped this minute: add the SELF service binding (see README) to send more than ${BATCH} at once.`);
      summary.failed += rest.length;
    }
  }
  if (now.getUTCHours() === 3 && now.getUTCMinutes() === 0) await removeStale(env.DB, now.getTime());
  return summary;
}
export async function removeStale(db, now) {
  const cutoff = now - STALE_MS;
  await db.batch([
    db.prepare('DELETE FROM reminder_times WHERE endpoint IN (SELECT endpoint FROM subscriptions WHERE updated_at < ? OR failures >= ?)').bind(cutoff, MAX_FAILURES),
    db.prepare('DELETE FROM subscriptions WHERE updated_at < ? OR failures >= ?').bind(cutoff, MAX_FAILURES),
  ]);
}

/* ---------- Web Push (RFC 8030) with VAPID (RFC 8292), no payload ---------- */
export async function sendBatch(endpoints, env) {
  const result = { sent: 0, gone: 0, failed: 0 };
  if (!endpoints.length) return result;
  const tokens = new Map(), gone = [], failed = [];
  await Promise.all(endpoints.map(async endpoint => {
    try {
      const audience = new URL(endpoint).origin;
      if (!tokens.has(audience)) tokens.set(audience, vapidAuthorization(audience, env));
      const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: await tokens.get(audience), TTL: '600', Urgency: 'high' }, body: '' });
      if (response.status === 404 || response.status === 410) { gone.push(endpoint); result.gone++; }
      else if (response.ok) result.sent++;
      else { failed.push(endpoint); result.failed++; console.warn('Push rejected', response.status, audience); }
    } catch (error) { failed.push(endpoint); result.failed++; console.warn('Push failed', String(error?.message || error)); }
  }));
  const statements = [];
  for (const endpoint of gone) statements.push(env.DB.prepare('DELETE FROM reminder_times WHERE endpoint = ?').bind(endpoint), env.DB.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(endpoint));
  for (const endpoint of failed) statements.push(env.DB.prepare('UPDATE subscriptions SET failures = failures + 1 WHERE endpoint = ?').bind(endpoint));
  if (statements.length) await env.DB.batch(statements);
  return result;
}
const b64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')), c => c.charCodeAt(0));
let keyCache = null;
async function vapidKeys(env) {
  if (keyCache?.source === env.VAPID_PRIVATE_JWK) return keyCache;
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const publicKey = b64url(new Uint8Array([4, ...fromB64url(jwk.x), ...fromB64url(jwk.y)]));
  keyCache = { source: env.VAPID_PRIVATE_JWK, key, publicKey };
  return keyCache;
}
export async function vapidAuthorization(audience, env) {
  const { key, publicKey } = await vapidKeys(env);
  const encode = obj => b64url(new TextEncoder().encode(JSON.stringify(obj)));
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'https://deepthi0809.github.io/manifestly-site/' })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned));
  return `vapid t=${unsigned}.${b64url(signature)}, k=${publicKey}`;
}
async function fanoutKey(env) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`fanout:${env.VAPID_PRIVATE_JWK}`));
  return b64url(digest);
}
