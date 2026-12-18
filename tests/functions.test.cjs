// Unit tests for functions/index.js using in-memory fakes of firebase-functions and firebase-admin.
// They exercise the real handler code (validation, transactions, caps, ownership, deletion order)
// without contacting Firebase. Run with: node --test "tests/**/*.test.cjs"
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const TS = { __serverTimestamp: true };

function createFakes() {
  const docs = new Map(); // path -> data
  const storageFiles = new Set();
  const authUsers = new Set();
  const calls = [];
  const ref = p => ({ path: p, collection: name => ({ doc: id => ref(`${p}/${name}/${id}`) }) });
  const snap = p => ({ exists: docs.has(p), data: () => docs.get(p) });
  const apply = (prior, data) => {
    const out = { ...(prior || {}) };
    for (const [k, v] of Object.entries(data)) out[k] = v && v.__increment !== undefined ? (Number(out[k]) || 0) + v.__increment : v;
    return out;
  };
  const store = {
    collection: name => ({ doc: id => ref(`${name}/${id}`) }),
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        get: async r => snap(r.path),
        create: (r, data) => writes.push(() => { if (docs.has(r.path)) throw new Error(`already exists: ${r.path}`); docs.set(r.path, apply(null, data)); }),
        set: (r, data, opts) => writes.push(() => docs.set(r.path, apply(opts?.merge ? docs.get(r.path) : null, data))),
      };
      const result = await fn(tx);
      for (const w of writes) w(); // commit only if the callback did not throw
      return result;
    },
    async recursiveDelete(r) { calls.push(`firestore:${r.path}`); for (const p of [...docs.keys()]) if (p === r.path || p.startsWith(`${r.path}/`)) docs.delete(p); },
  };
  const bucket = {
    exists: async () => [true],
    deleteFiles: async ({ prefix }) => { calls.push(`storage:${prefix}`); for (const f of [...storageFiles]) if (f.startsWith(prefix)) storageFiles.delete(f); },
  };
  const auth = {
    deleteUser: async uid => { calls.push(`auth:${uid}`); if (!authUsers.has(uid)) { const e = new Error('no user'); e.code = 'auth/user-not-found'; throw e; } authUsers.delete(uid); },
  };
  return { docs, storageFiles, authUsers, calls, store, bucket, auth };
}

function loadFunctions(fakes) {
  const modules = {
    'firebase-functions/v2/https': { onCall: (_opts, handler) => handler, HttpsError },
    'firebase-admin/app': { initializeApp: () => {} },
    'firebase-admin/firestore': { getFirestore: () => fakes.store, FieldValue: { serverTimestamp: () => TS, increment: n => ({ __increment: n }) } },
    'firebase-admin/auth': { getAuth: () => fakes.auth },
    'firebase-admin/storage': { getStorage: () => ({ bucket: () => fakes.bucket }) },
  };
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) { return modules[request] || originalLoad.call(this, request, ...rest); };
  const file = path.join(__dirname, '..', 'functions', 'index.js');
  delete require.cache[file];
  try { return require(file); } finally { Module._load = originalLoad; }
}

const now = () => Math.floor(Date.now() / 1000);
const asUser = (uid, data, authTime = now()) => ({ auth: { uid, token: { auth_time: authTime } }, data });
const session = (n, extra = {}) => ({ sessionId: `session-${String(n).padStart(4, '0')}`, gameId: 'thought-flip', score: 10, durationSeconds: 60, playedAt: '2026-12-17T10:00:00Z', ...extra });
const today = () => new Date().toISOString().slice(0, 10);

test('syncGameSession rejects unauthenticated and malformed calls', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  await assert.rejects(fns.syncGameSession({ data: session(1) }), e => e.code === 'unauthenticated');
  for (const bad of [{ sessionId: 'short' }, { gameId: 'made-up' }, { score: -1 }, { score: 1.5 }, { score: 100001 }, { durationSeconds: 90000 }, { playedAt: 'x'.repeat(41) }, { sessionId: '../../users/other' }]) {
    await assert.rejects(fns.syncGameSession(asUser('alice', session(1, bad))), e => e.code === 'invalid-argument', JSON.stringify(bad));
  }
  assert.equal(fakes.docs.size, 0, 'nothing written for rejected calls');
});

test('syncGameSession awards points once per session and caps at exactly 100 per day', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  assert.deepEqual(await fns.syncGameSession(asUser('alice', session(1))), { duplicate: false, pointsAwarded: 5 });
  assert.deepEqual(await fns.syncGameSession(asUser('alice', session(1))), { duplicate: true, pointsAwarded: 0 });
  for (let i = 2; i <= 25; i++) await fns.syncGameSession(asUser('alice', session(i)));
  assert.equal(fakes.docs.get('users/alice/bloomPoints/current').total, 100);
  assert.equal(fakes.docs.get(`users/alice/gameProgress/${today()}`).earned, 100);
  assert.equal(fakes.docs.get(`users/alice/gameProgress/${today()}`).sessions, 25);
  assert.ok(fakes.docs.has('users/alice/achievements/bloom-points-100'));
  assert.ok(fakes.docs.has('users/alice/flowerCollection/cherry-blossom'));
});

test('syncGameSession keeps the ceiling exact from an odd stored counter', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  fakes.docs.set(`users/alice/gameProgress/${today()}`, { earned: 98, sessions: 3 });
  assert.equal((await fns.syncGameSession(asUser('alice', session(1)))).pointsAwarded, 2);
  assert.equal((await fns.syncGameSession(asUser('alice', session(2)))).pointsAwarded, 0);
});

test('syncGameSession stops writing after the daily session limit', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  fakes.docs.set(`users/alice/gameProgress/${today()}`, { earned: 100, sessions: 200 });
  await assert.rejects(fns.syncGameSession(asUser('alice', session(1))), e => e.code === 'resource-exhausted');
  assert.ok(!fakes.docs.has('users/alice/gameSessions/session-0001'), 'transaction did not commit');
});

test('progress is written only under the caller\'s own uid', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  await fns.syncGameSession(asUser('alice', { ...session(1), uid: 'bob' }));
  await fns.syncGardenFlower(asUser('alice', { gardenEntryId: 'garden-12345', flowerId: 'rose', date: '2026-12-17', uid: 'bob' }));
  assert.ok([...fakes.docs.keys()].every(p => p.startsWith('users/alice/')));
  await assert.rejects(fns.syncGardenFlower(asUser('alice', { gardenEntryId: 'garden-12345', flowerId: 'weed', date: '2026-12-17' })), e => e.code === 'invalid-argument');
  assert.deepEqual(await fns.syncGardenFlower(asUser('alice', { gardenEntryId: 'garden-12345', flowerId: 'rose', date: '2026-12-17' })), { duplicate: true });
});

test('deleteMyAccount requires a recent sign-in and changes nothing otherwise', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  fakes.docs.set('users/alice', { uid: 'alice' }); fakes.authUsers.add('alice');
  await assert.rejects(fns.deleteMyAccount({ data: {} }), e => e.code === 'unauthenticated');
  await assert.rejects(fns.deleteMyAccount(asUser('alice', {}, now() - 301)), e => e.code === 'failed-precondition');
  await assert.rejects(fns.deleteMyAccount(asUser('alice', {}, now() + 3600)), e => e.code === 'failed-precondition');
  await assert.rejects(fns.deleteMyAccount({ auth: { uid: 'alice', token: {} }, data: {} }), e => e.code === 'failed-precondition');
  assert.ok(fakes.docs.has('users/alice') && fakes.authUsers.has('alice'));
  assert.deepEqual(fakes.calls, []);
});

test('deleteMyAccount removes only the caller\'s storage, Firestore tree and Auth user, and is retry-safe', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  for (const p of ['users/alice', 'users/alice/privateBackup/x', 'users/alice/gameSessions/y', 'users/alice2/keep', 'users/bob', 'users/bob/privateBackup/z']) fakes.docs.set(p, { p });
  for (const f of ['users/alice/a.jpg', 'users/alice2/b.jpg', 'users/bob/c.jpg']) fakes.storageFiles.add(f);
  fakes.authUsers.add('alice'); fakes.authUsers.add('bob');
  assert.deepEqual(await fns.deleteMyAccount(asUser('alice', { uid: 'bob' })), { deleted: true });
  assert.deepEqual(fakes.calls, ['storage:users/alice/', 'firestore:users/alice', 'auth:alice'], 'storage, then Firestore, then Auth');
  assert.deepEqual([...fakes.docs.keys()].sort(), ['users/alice2/keep', 'users/bob', 'users/bob/privateBackup/z']);
  assert.deepEqual([...fakes.storageFiles].sort(), ['users/alice2/b.jpg', 'users/bob/c.jpg']);
  assert.deepEqual([...fakes.authUsers], ['bob']);
  assert.deepEqual(await fns.deleteMyAccount(asUser('alice', {})), { deleted: true }, 'a retry after Auth deletion still succeeds');
});

test('deleteMyAccount reports failure and keeps Auth when cloud data cannot be removed', async () => {
  const fakes = createFakes(); const fns = loadFunctions(fakes);
  fakes.authUsers.add('alice');
  fakes.store.recursiveDelete = async () => { throw Object.assign(new Error('boom'), { code: 'unavailable' }); };
  const original = console.error; console.error = () => {};
  try { await assert.rejects(fns.deleteMyAccount(asUser('alice', {})), e => e.code === 'internal'); } finally { console.error = original; }
  assert.ok(fakes.authUsers.has('alice'), 'Auth account kept so the user can retry');
});
