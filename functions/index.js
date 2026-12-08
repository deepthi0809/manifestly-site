const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

initializeApp();
const store = getFirestore();
const GAME_IDS = new Set(['find-your-bloom','thought-flip','gratitude-garden','focus-sprint','affirmation-scramble','dream-match','would-you-rather','calm-corner']);
const GARDEN_FLOWERS = new Set(['daisy','rose','tulip','sunflower','lotus','cherry-blossom']);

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
  const points = user.collection('bloomPoints').doc('current');
  return store.runTransaction(async tx => {
    const prior = await tx.get(session);
    if (prior.exists) return { duplicate: true, pointsAwarded: 0 };
    const [dayState, totalState] = await Promise.all([tx.get(day), tx.get(points)]);
    const earnedToday = Math.max(0, Number(dayState.data()?.earned || 0));
    const pointsAwarded = earnedToday < 100 ? 5 : 0;
    tx.create(session, { gameId, score, durationSeconds, clientPlayedAt: playedAt, receivedAt: FieldValue.serverTimestamp(), pointsAwarded });
    tx.set(day, { earned: earnedToday + pointsAwarded, sessions: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(points, { total: Math.max(0, Number(totalState.data()?.total || 0)) + pointsAwarded, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    const flowerThresholds = [{ id: 'rose', points: 0 }, { id: 'daisy', points: 10 }, { id: 'tulip', points: 25 }, { id: 'sunflower', points: 45 }, { id: 'lotus', points: 70 }, { id: 'cherry-blossom', points: 100 }];
    const total = Math.max(0, Number(totalState.data()?.total || 0)) + pointsAwarded;
    for (const flower of flowerThresholds) if (total >= flower.points) {
      const ref = user.collection('flowerCollection').doc(flower.id);
      tx.set(ref, { flowerId: flower.id, unlockedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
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
  const uid = request.auth.uid;
  try {
    await store.recursiveDelete(store.collection('users').doc(uid));
    await getAuth().deleteUser(uid);
    return { deleted: true };
  } catch (error) {
    console.error('Account deletion failed', { code: error.code || 'unknown' });
    throw new HttpsError('internal', 'Cloud data could not be fully removed. Keep the app open and try again.');
  }
});
