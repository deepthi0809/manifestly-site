const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getStorage } = require('firebase-admin/storage');

initializeApp();
const store = getFirestore();
const GAME_IDS = new Set(['find-your-bloom','thought-flip','gratitude-garden','focus-sprint','affirmation-scramble','dream-match','would-you-rather','calm-corner']);
const GARDEN_FLOWERS = new Set(['daisy','rose','tulip','sunflower','lotus','cherry-blossom']);
// Bounds Firestore writes per account per day; points are already capped at 100/day.
const MAX_SESSIONS_PER_DAY = 200;

exports.syncGameSession = onCall({ enforceAppCheck: false }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to sync game progress.');
  const { sessionId, gameId, score, durationSeconds, playedAt } = request.data || {};
  if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(sessionId) || !GAME_IDS.has(gameId)
    || !Number.isInteger(score) || score < 0 || score > 100000
    || !Number.isInteger(durationSeconds) || durationSeconds < 0 || durationSeconds > 86400
    || typeof playedAt !== 'string' || playedAt.length > 40) {
    throw new HttpsError('invalid-argument', 'The game session is not valid.');
  }
  const uid = request.auth.uid;
  const date = new Date().toISOString().slice(0, 10);
  const user = store.collection('users').doc(uid);
  const session = user.collection('gameSessions').doc(sessionId);
  const day = user.collection('gameProgress').doc(date);
  const summary = user.collection('gameProgress').doc('summary');
  const points = user.collection('bloomPoints').doc('current');
  return store.runTransaction(async tx => {
    const prior = await tx.get(session);
    if (prior.exists) return { duplicate: true, pointsAwarded: 0 };
    const [dayState, totalState, summaryState] = await Promise.all([tx.get(day), tx.get(points), tx.get(summary)]);
    if (Number(dayState.data()?.sessions || 0) >= MAX_SESSIONS_PER_DAY) throw new HttpsError('resource-exhausted', 'Daily game sync limit reached. Your progress is safe on this device and will sync tomorrow.');
    const earnedToday = Math.max(0, Number(dayState.data()?.earned || 0));
    // Keep the daily ceiling exact even if a previously stored counter is not
    // a multiple of five (for example, after a manual repair or migration).
    const pointsAwarded = Math.max(0, Math.min(5, 100 - earnedToday));
    const totalSessions = Math.max(0, Number(summaryState.data()?.totalSessions || 0)) + 1;
    const newTotal = Math.max(0, Number(totalState.data()?.total || 0)) + pointsAwarded;
    const achievementCandidates = [
      { id: 'first-bloom', title: 'First Bloom', unlocked: totalSessions >= 1 },
      { id: 'playful-ten', title: 'A Little Play Goes a Long Way', unlocked: totalSessions >= 10 },
      { id: 'bloom-points-100', title: '100 Bloom Points', unlocked: newTotal >= 100 },
    ];
    const achievementRefs = achievementCandidates.map(item => user.collection('achievements').doc(item.id));
    const achievementStates = await Promise.all(achievementRefs.map(ref => tx.get(ref)));
    tx.create(session, { gameId, score, durationSeconds, clientPlayedAt: playedAt, receivedAt: FieldValue.serverTimestamp(), pointsAwarded });
    tx.set(day, { earned: earnedToday + pointsAwarded, sessions: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(summary, { totalSessions, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(points, { total: newTotal, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    const flowerThresholds = [{ id: 'rose', points: 0 }, { id: 'daisy', points: 10 }, { id: 'tulip', points: 25 }, { id: 'sunflower', points: 45 }, { id: 'lotus', points: 70 }, { id: 'cherry-blossom', points: 100 }];
    for (const flower of flowerThresholds) if (newTotal >= flower.points) {
      const ref = user.collection('flowerCollection').doc(flower.id);
      tx.set(ref, { flowerId: flower.id, unlockedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    achievementCandidates.forEach((item, index) => {
      if (item.unlocked && !achievementStates[index].exists) tx.create(achievementRefs[index], { achievementId: item.id, title: item.title, unlockedAt: FieldValue.serverTimestamp() });
    });
    return { duplicate: false, pointsAwarded };
  });
});

exports.syncGardenFlower = onCall({ enforceAppCheck: false }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to sync garden progress.');
  const { gardenEntryId, flowerId, date } = request.data || {};
  if (typeof gardenEntryId !== 'string' || !/^[a-zA-Z0-9_-]{8,120}$/.test(gardenEntryId)
    || !GARDEN_FLOWERS.has(flowerId) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new HttpsError('invalid-argument', 'The garden bloom is not valid.');
  }
  const user = store.collection('users').doc(request.auth.uid);
  const entry = user.collection('gardenProgress').doc(gardenEntryId);
  return store.runTransaction(async tx => {
    const prior = await tx.get(entry);
    if (prior.exists) return { duplicate: true };
    tx.create(entry, { flowerId, date, createdAt: FieldValue.serverTimestamp() });
    return { duplicate: false };
  });
});

exports.deleteMyAccount = onCall({ enforceAppCheck: false, timeoutSeconds: 540 }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in before deleting your account.');
  const authTime = Number(request.auth.token?.auth_time);
  if (!Number.isFinite(authTime) || Date.now() / 1000 - authTime > 300 || authTime > Date.now() / 1000 + 30) {
    throw new HttpsError('failed-precondition', 'Reauthenticate within the last five minutes before deleting your account.');
  }
  const uid = request.auth.uid;
  try {
    const bucket = getStorage().bucket();
    const [bucketExists] = await bucket.exists();
    if (bucketExists) await bucket.deleteFiles({ prefix: `users/${uid}/` });
    await store.recursiveDelete(store.collection('users').doc(uid));
    try {
      await getAuth().deleteUser(uid);
    } catch (error) {
      // A retry after a partially completed deletion is safe when the Auth
      // record was already removed by the first attempt.
      if (error.code !== 'auth/user-not-found') throw error;
    }
    return { deleted: true };
  } catch (error) {
    console.error('Account deletion failed', { code: error.code || 'unknown' });
    throw new HttpsError('internal', 'Cloud data could not be fully removed. Keep the app open and try again.');
  }
});
