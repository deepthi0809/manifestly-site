// Tests the Cloudflare Worker push server against a real SQLite database (node:sqlite stands in
// for Cloudflare D1) with outgoing pushes captured by a fake fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const schema = fs.readFileSync(path.join(__dirname, '..', 'push-server', 'schema.sql'), 'utf8');
const ORIGIN = 'https://deepthi0809.github.io';
const fcm = n => `https://fcm.googleapis.com/fcm/send/device-${n}`;

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
  });
  return {
    raw: db,
    prepare: sql => statement(sql),
    batch: async statements => { db.exec('BEGIN'); try { for (const s of statements) await s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}
async function setup() {
  const worker = await import('../push-server/worker.js');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const env = { DB: fakeD1(), ALLOWED_ORIGINS: `${ORIGIN},http://localhost:4173`, VAPID_SUBJECT: 'https://example.test/', VAPID_PRIVATE_JWK: JSON.stringify({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }) };
  return { worker, env, publicKey: pair.publicKey };
}
const post = (body, origin = ORIGIN) => new Request('https://push.example/schedule', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
function capturePushes(status = 201) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response('', { status: typeof status === 'function' ? status(String(url)) : status }); };
  return { calls, restore: () => { globalThis.fetch = original; } };
}
// 11:11 in Kolkata (UTC+5:30) is 05:41 UTC.
const at = (h, m) => new Date(Date.UTC(2026, 11, 18, h, m));

test('stores a schedule only from the app and only for real push services', async () => {
  const { worker, env } = await setup();
  const ok = await worker.handleRequest(post({ endpoint: fcm(1), tz: 'Asia/Kolkata', times: ['11:11', '21:30', '11:11'] }), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.deepEqual(env.DB.raw.prepare('SELECT time FROM reminder_times ORDER BY time').all().map(r => r.time), ['11:11', '21:30']);
  assert.equal((await worker.handleRequest(post({ endpoint: fcm(2), tz: 'Asia/Kolkata', times: ['09:00'] }, 'https://evil.example'), env)).status, 403);
  for (const bad of [
    { endpoint: 'https://evil.example/push', tz: 'Asia/Kolkata', times: ['09:00'] },
    { endpoint: 'http://fcm.googleapis.com/fcm/send/x', tz: 'Asia/Kolkata', times: ['09:00'] },
    { endpoint: fcm(3), tz: 'Mars/Olympus', times: ['09:00'] },
    { endpoint: fcm(3), tz: 'Asia/Kolkata', times: ['25:00'] },
    { endpoint: fcm(3), tz: 'Asia/Kolkata', times: Array.from({ length: 21 }, (_, i) => `10:${String(i).padStart(2, '0')}`) },
    'not json',
  ]) assert.equal((await worker.handleRequest(post(bad), env)).status, 400, JSON.stringify(bad));
  const preflight = await worker.handleRequest(new Request('https://push.example/schedule', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), env);
  assert.equal(preflight.status, 204);
});

test('updating replaces the times; an empty list removes the device', async () => {
  const { worker, env } = await setup();
  await worker.handleRequest(post({ endpoint: fcm(1), tz: 'Asia/Kolkata', times: ['11:11', '15:33'] }), env);
  await worker.handleRequest(post({ endpoint: fcm(1), tz: 'Europe/London', times: ['08:00'] }), env);
  assert.deepEqual(env.DB.raw.prepare('SELECT tz, time FROM reminder_times').all().map(r => ({ ...r })), [{ tz: 'Europe/London', time: '08:00' }]);
  await worker.handleRequest(post({ endpoint: fcm(1), tz: 'Europe/London', times: [] }), env);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM subscriptions').get().n, 0);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM reminder_times').get().n, 0);
});

test('local time is worked out per time zone', async () => {
  const { worker } = await setup();
  assert.equal(worker.localTime(at(5, 41), 'Asia/Kolkata'), '11:11');
  assert.equal(worker.localTime(at(11, 11), 'Europe/London'), '11:11');
  assert.equal(worker.localTime(at(0, 0), 'America/New_York'), '19:00');
  assert.equal(worker.localTime(at(0, 5), 'UTC'), '00:05');
});

test('each minute, only devices whose local reminder time it is get a signed push', async () => {
  const { worker, env, publicKey } = await setup();
  await worker.handleRequest(post({ endpoint: fcm(1), tz: 'Asia/Kolkata', times: ['11:11'] }), env);
  await worker.handleRequest(post({ endpoint: fcm(2), tz: 'Europe/London', times: ['11:11'] }), env);
  await worker.handleRequest(post({ endpoint: fcm(3), tz: 'Asia/Kolkata', times: ['15:33'] }), env);
  const pushes = capturePushes();
  try {
    const summary = await worker.runMinute(at(5, 41), env);
    assert.deepEqual(summary, { due: 1, sent: 1, gone: 0, failed: 0 });
    assert.equal(pushes.calls.length, 1);
    const { url, init } = pushes.calls[0];
    assert.equal(url, fcm(1));
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.TTL, '600');
    assert.equal(init.headers.Urgency, 'high');
    assert.equal(init.body, '');
    // The VAPID token must verify with the public key and name the push service as audience.
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(init.headers.Authorization);
    assert.ok(match, init.headers.Authorization);
    const [, head, claims, sig, k] = match;
    assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { typ: 'JWT', alg: 'ES256' });
    const payload = JSON.parse(Buffer.from(claims, 'base64url'));
    assert.equal(payload.aud, 'https://fcm.googleapis.com');
    assert.equal(payload.sub, 'https://example.test/');
    assert.ok(payload.exp > Date.now() / 1000 && payload.exp <= Date.now() / 1000 + 24 * 3600);
    const raw = Buffer.from(await crypto.subtle.exportKey('raw', publicKey));
    assert.equal(k, raw.toString('base64url'));
    const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, Buffer.from(sig, 'base64url'), new TextEncoder().encode(`${head}.${claims}`));
    assert.ok(valid, 'VAPID signature verifies');
  } finally { pushes.restore(); }
  const london = capturePushes();
  try { await worker.runMinute(at(11, 11), env); assert.deepEqual(london.calls.map(c => c.url), [fcm(2)]); } finally { london.restore(); }
  const nobody = capturePushes();
  try { assert.equal((await worker.runMinute(at(5, 42), env)).due, 0); assert.equal(nobody.calls.length, 0); } finally { nobody.restore(); }
});

test('a device with several reminders at the same minute gets one push', async () => {
  const { worker, env } = await setup();
  // Both 11:11 entries collapse, and 2 personal reminders at the same time make one push.
  await worker.handleRequest(post({ endpoint: fcm(1), tz: 'UTC', times: ['11:11', '11:11'] }), env);
  const pushes = capturePushes();
  try { await worker.runMinute(at(11, 11), env); assert.equal(pushes.calls.length, 1); } finally { pushes.restore(); }
});

test('uninstalled devices (404/410) are removed; other failures are counted', async () => {
  const { worker, env } = await setup();
  await worker.handleRequest(post({ endpoint: fcm(1), tz: 'UTC', times: ['09:00'] }), env);
  await worker.handleRequest(post({ endpoint: fcm(2), tz: 'UTC', times: ['09:00'] }), env);
  const pushes = capturePushes(url => (url === fcm(1) ? 410 : 500));
  try { assert.deepEqual(await worker.runMinute(at(9, 0), env), { due: 2, sent: 0, gone: 1, failed: 1 }); } finally { pushes.restore(); }
  assert.deepEqual(env.DB.raw.prepare('SELECT endpoint, failures FROM subscriptions').all().map(r => ({ ...r })), [{ endpoint: fcm(2), failures: 1 }]);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM reminder_times WHERE endpoint = ?').get(fcm(1)).n, 0);
});

test('more than 40 devices in one minute are split across extra invocations', async () => {
  const { worker, env } = await setup();
  for (let i = 0; i < 95; i++) await worker.handleRequest(post({ endpoint: fcm(i), tz: 'UTC', times: ['11:11'] }), env);
  const batches = [];
  env.SELF = { fetch: async (url, init) => { batches.push(JSON.parse(init.body).endpoints.length); return worker.handleRequest(new Request(url, init), env); } };
  const pushes = capturePushes();
  try {
    const summary = await worker.runMinute(at(11, 11), env);
    assert.deepEqual(summary, { due: 95, sent: 95, gone: 0, failed: 0 });
    assert.deepEqual(batches, [40, 15]);
    assert.equal(new Set(pushes.calls.map(c => c.url)).size, 95);
  } finally { pushes.restore(); }
  const forged = await worker.handleRequest(new Request('https://push.example/fanout', { method: 'POST', headers: { 'X-Fanout-Key': 'guess' }, body: JSON.stringify({ endpoints: [fcm(1)] }) }), env);
  assert.equal(forged.status, 403);
});

test('devices not seen for 60 days are cleaned up at 03:00 UTC', async () => {
  const { worker, env } = await setup();
  await worker.saveSchedule(env.DB, { endpoint: fcm(1), tz: 'UTC', times: ['09:00'] }, at(3, 0).getTime() - 61 * 86400000);
  await worker.saveSchedule(env.DB, { endpoint: fcm(2), tz: 'UTC', times: ['09:00'] }, at(3, 0).getTime() - 86400000);
  const pushes = capturePushes();
  try { await worker.runMinute(at(3, 0), env); } finally { pushes.restore(); }
  assert.deepEqual(env.DB.raw.prepare('SELECT endpoint FROM subscriptions').all().map(r => r.endpoint), [fcm(2)]);
  assert.deepEqual(env.DB.raw.prepare('SELECT endpoint FROM reminder_times').all().map(r => r.endpoint), [fcm(2)]);
});
