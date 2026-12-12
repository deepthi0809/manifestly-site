// Firebase Web SDK adapter for the static PWA. The Firebase web config is public client config.
import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, updateProfile } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, collection, getDocs, query, orderBy, limit, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js';

const firebaseConfig = {
  apiKey: 'AIzaSyB1fOaKBuMTXSsR1RrlZOkQ53mZm9YFzX8',
  authDomain: 'manifest-and-bloom.firebaseapp.com',
  projectId: 'manifest-and-bloom',
  storageBucket: 'manifest-and-bloom.firebasestorage.app',
  messagingSenderId: '857217757973',
  appId: '1:857217757973:web:17ade9bc68b1a2a613af1c',
  measurementId: 'G-CK5T3FNF3K',
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const store = getFirestore(app);
const functions = getFunctions(app);
const profileKey = 'manifestly-web-profile-v1';
const outboxKey = 'manifestly-web-cloud-outbox-v1';
const backupKinds = ['scripts', 'affirmations', 'gratitude', 'goals', 'vision'];
let currentUser = null;
let backupConsent = false;
let syncRunning = false;

function localProfile() {
  try {
    const profile = { preferredName: '', cloudBackup: false, pendingBackupConsent: false, mode: '', profileUid: null, ...JSON.parse(localStorage.getItem(profileKey) || '{}') };
    if (!profile.mode && profile.preferredName && !profile.profileUid && window.ManifestlyProfileName?.isValidPreferredName(profile.preferredName)) profile.mode = 'guest';
    return profile;
  } catch { return { preferredName: '', cloudBackup: false, pendingBackupConsent: false, mode: '', profileUid: null }; }
}
function storeProfile(value) { localStorage.setItem(profileKey, JSON.stringify({ ...localProfile(), ...value })); }
function getOutbox() { try { const data = JSON.parse(localStorage.getItem(outboxKey) || '[]'); return Array.isArray(data) ? data : []; } catch { return []; } }
function setOutbox(items) { localStorage.setItem(outboxKey, JSON.stringify(items)); }
function emitStatus(status, message = '') { window.dispatchEvent(new CustomEvent('manifestly-firebase-status', { detail: { status, message, user: currentUser ? { uid: currentUser.uid, displayName: currentUser.displayName, email: currentUser.email, photoURL: currentUser.photoURL } : null, profile: { ...localProfile(), cloudBackup: currentUser ? backupConsent : false } } })); }
function describeAuthError(error) {
  if (error?.code === 'auth/unauthorized-domain') {
    const hostname = location.hostname || 'this site';
    return `Google sign-in is blocked because "${hostname}" is not an authorized domain for the Manifest and Bloom Firebase project. In Firebase Console, open Authentication > Settings > Authorized domains and add this exact hostname, then reload the website.`;
  }
  if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') return 'Google sign-in was cancelled. You can try again whenever you are ready.';
  if (error?.code === 'auth/popup-blocked') return 'The browser blocked the Google sign-in window. Allow popups for this site and try again.';
  return error?.message || 'Google sign-in could not be completed. Please try again.';
}
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
async function digestId(kind, value) {
  const bytes = new TextEncoder().encode(stableJson(value));
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return `${kind}_${[...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return `${kind}_${hash.toString(16).padStart(8, '0')}_${bytes.length.toString(16)}`;
}
async function ensureProfile(user) {
  const ref = doc(store, 'users', user.uid);
  const profile = localProfile();
  let prior;
  try { prior = await getDoc(ref); }
  catch (error) {
    const localName = profile.profileUid === user.uid ? window.ManifestlyProfileName?.normalizePreferredName(profile.preferredName) : null;
    if (localName) { backupConsent = false; emitStatus('offline', 'Signed in offline. Your saved profile and local journal are available.'); return true; }
    throw error;
  }
  if (auth.currentUser?.uid !== user.uid) return false;
  if (prior.exists()) {
    const cloudName = window.ManifestlyProfileName?.normalizePreferredName(prior.data().displayName);
    if (!cloudName) {
      backupConsent = prior.data().cloudBackupEnabled === true;
      storeProfile({ mode: 'google', profileUid: user.uid, preferredName: '' });
      emitStatus('needs-name', 'Choose a preferred name using letters and spaces only.');
      return false;
    }
    if (user.displayName !== cloudName) await updateProfile(user, { displayName: cloudName });
    if (auth.currentUser?.uid !== user.uid) return false;
    backupConsent = prior.data().cloudBackupEnabled === true;
    storeProfile({ mode: 'google', profileUid: user.uid, preferredName: cloudName });
    emitStatus('ready', 'Google account connected. Your journal data remains local.');
    return true;
  }

  const googleName = window.ManifestlyProfileName?.normalizePreferredName(user.displayName);
  if (!googleName) {
    backupConsent = false;
    storeProfile({ mode: 'google', profileUid: user.uid, preferredName: '' });
    emitStatus('needs-name', 'Your Google display name needs editing before it can be used here. Choose a preferred name with letters and spaces only.');
    return false;
  }
  await updateProfile(user, { displayName: googleName });
  if (auth.currentUser?.uid !== user.uid) return false;
  await setDoc(ref, {
    displayName: googleName, googleName: String(user.displayName || '').slice(0, 120),
    photoURL: String(user.photoURL || '').slice(0, 2048), email: String(user.email || '').slice(0, 320),
    cloudBackupEnabled: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  backupConsent = false;
  storeProfile({ mode: 'google', profileUid: user.uid, preferredName: googleName });
  emitStatus('ready', 'Google account connected. Your journal data remains local.');
  return true;
}
async function sendGameRecord(record, garden = null) {
  if (!currentUser) return false;
  const expectedUid = currentUser.uid;
  await httpsCallable(functions, 'syncGameSession')({
    sessionId: String(record.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100),
    gameId: record.gameId, score: Math.max(0, Math.min(100000, Math.round(Number(record.score) || 0))),
    durationSeconds: Math.max(0, Math.min(86400, Math.round(Number(record.durationSeconds || record.details?.elapsedSeconds) || 0))),
    playedAt: String(record.playedAt || new Date().toISOString()).slice(0, 40),
  });
  if (garden?.gardenEntryId && garden.flowerId && garden.date) {
    await httpsCallable(functions, 'syncGardenFlower')({ gardenEntryId: String(garden.gardenEntryId), flowerId: garden.flowerId, date: garden.date });
  }
  if (auth.currentUser?.uid !== expectedUid) throw new Error('Account changed during sync; remaining progress was kept on this device.');
  return true;
}
async function sendGardenFlower(garden) {
  if (!currentUser) return false;
  const uid = currentUser.uid;
  await httpsCallable(functions, 'syncGardenFlower')({ gardenEntryId: String(garden.gardenEntryId), flowerId: garden.flowerId, date: garden.date });
  if (auth.currentUser?.uid !== uid) throw new Error('Account changed during sync; remaining progress was kept on this device.');
  return true;
}
async function flushOutbox() {
  if (!currentUser || syncRunning || !navigator.onLine) return;
  syncRunning = true;
  emitStatus('syncing', 'Syncing Bloom Play progress…');
  try {
    const userId = currentUser.uid;
    const remaining = [];
    for (const item of getOutbox()) {
      if (item.ownerUid !== userId) { remaining.push(item); continue; }
      try { if (item.kind === 'gardenFlower') await sendGardenFlower(item.garden); else await sendGameRecord(item.record, item.garden); }
      catch (error) {
        if (error?.code === 'functions/already-exists') { /* callable is idempotent; continue */ }
        else { item.attempts = (item.attempts || 0) + 1; item.lastError = String(error?.message || error).slice(0, 240); remaining.push(item); }
      }
    }
    setOutbox(remaining);
    if (auth.currentUser?.uid === userId) await refreshCloudGameProgress(userId);
    emitStatus(remaining.some(item => item.ownerUid === userId) ? 'offline' : 'ready', remaining.length ? `${remaining.length} item(s) queued for retry.` : 'Bloom Play is up to date.');
  } catch (error) { emitStatus('error', `Cloud sync paused: ${error.message || 'Check your connection and retry.'}`); }
  finally { syncRunning = false; }
}
async function refreshCloudGameProgress(uid) {
  if (auth.currentUser?.uid !== uid || !navigator.onLine) return;
  const userRef = collection(store, 'users', uid);
  const [points, flowers, sessions, achievements] = await Promise.all([
    getDoc(doc(userRef, 'bloomPoints', 'current')),
    getDocs(collection(userRef, 'flowerCollection')),
    getDocs(query(collection(userRef, 'gameSessions'), orderBy('receivedAt', 'desc'), limit(500))),
    getDocs(collection(userRef, 'achievements')),
  ]);
  const local = JSON.parse(localStorage.getItem('manifestly-bloom-play-v1') || '{}');
  const sessionRows = sessions.docs.map(s => ({ id: s.id, gameId: s.data().gameId, score: s.data().score, date: String(s.data().clientPlayedAt || '').slice(0, 10), playedAt: s.data().clientPlayedAt, completed: true, cloudSynced: true, pointsAwarded: s.data().pointsAwarded || 0 }));
  const byId = new Map([...(local.history || []).map(row => [row.id, row]), ...sessionRows.map(row => [row.id, row])]);
  const flowerIds = new Set([...(local.cloudFlowerIds || []), ...flowers.docs.map(item => item.id)]);
  const achievementIds = [...new Set([...(local.cloudAchievementIds || []), ...achievements.docs.map(item => item.id)])];
  local.cloudPoints = Number(points.data()?.total || 0);
  local.cloudFlowerIds = [...flowerIds];
  local.cloudAchievementIds = achievementIds;
  local.history = [...byId.values()].slice(0, 200);
  localStorage.setItem('manifestly-bloom-play-v1', JSON.stringify(local));
  window.dispatchEvent(new CustomEvent('manifestly-cloud-progress-updated'));
}
async function associateExistingProgress() {
  if (!currentUser) throw new Error('Sign in with Google first.');
  const data = JSON.parse(localStorage.getItem('manifestly-bloom-play-v1') || '{}');
  const uid = currentUser.uid;
  const records = (data.history || []).filter(item => item.completed && !item.cloudSynced && !String(item.gameId).startsWith('daily:'));
  const gardenRecords = (data.gardenEntries || []).filter(item => item.flowerId && item.id);
  if (!records.length && !gardenRecords.length) return 0;
  if (!confirm(`Associate ${records.length} game records and ${gardenRecords.length} flower unlocks with ${currentUser.email || 'this Google account'}? Local records will stay on this device.`)) return 0;
  const outbox = getOutbox();
  const queued = new Set(outbox.map(item => item.record?.id || item.garden?.gardenEntryId));
  for (const record of records) if (!queued.has(record.id)) outbox.push({ ownerUid: uid, record, attempts: 0 });
  for (const flower of gardenRecords) {
    const garden = { gardenEntryId: String(flower.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120), flowerId: flower.flowerId, date: flower.date };
    if (!queued.has(garden.gardenEntryId)) outbox.push({ ownerUid: uid, kind: 'gardenFlower', garden, attempts: 0 });
  }
  setOutbox(outbox);
  await flushOutbox();
  return records.length + gardenRecords.length;
}
async function backupLocalData(snapshot) {
  if (!currentUser) throw new Error('Sign in with Google before creating a cloud backup.');
  const profileRef = doc(store, 'users', currentUser.uid);
  const profile = await getDoc(profileRef);
  if (!profile.exists() || profile.data().cloudBackupEnabled !== true) throw new Error('Enable cloud backup consent first.');
  const rows = [];
  for (const kind of backupKinds) for (const item of snapshot[kind] || []) rows.push({ kind, data: item });
  for (const item of snapshot.boards || []) rows.push({ kind: 'boards', data: item });
  const noImageSnapshot = item => { const { url, ...safe } = item; return safe; };
  rows.push({ kind: 'preferences', data: { id: 'preferences', intention: String(snapshot.intention || ''), method: snapshot.method || {}, routines: snapshot.routines || {}, checks: snapshot.checks || {} } });
  let added = 0;
  for (const row of rows) {
    const data = noImageSnapshot(row.data);
    const id = await digestId(row.kind, data);
    const ref = doc(collection(store, 'users', currentUser.uid, 'privateBackup'), id);
    const created = await runTransaction(store, async transaction => {
      const prior = await transaction.get(ref);
      if (prior.exists()) {
        if (prior.data().kind !== row.kind || stableJson(prior.data().data) !== stableJson(data)) throw new Error('A cloud backup record differs from this local copy. No cloud record was overwritten.');
        return false;
      }
      transaction.set(ref, { kind: row.kind, data, updatedAt: serverTimestamp() });
      return true;
    });
    if (created) added++;
  }
  return added;
}
async function restoreLocalData() {
  if (!currentUser) throw new Error('Sign in with Google before restoring a cloud backup.');
  const snapshots = await getDocs(collection(store, 'users', currentUser.uid, 'privateBackup'));
  let added = 0, skipped = 0;
  let local = {};
  try { local = JSON.parse(localStorage.getItem('manifestly-v2') || '{}'); } catch { local = {}; }
  for (const snapshot of snapshots.docs) {
    const { kind, data } = snapshot.data();
    if (backupKinds.includes(kind)) {
      const rows = Array.isArray(local[kind]) ? local[kind] : (local[kind] = []);
      const sameId = data?.id ? rows.find(row => row.id === data.id) : null;
      if (sameId) { skipped++; continue; }
      if (rows.some(row => stableJson(row) === stableJson(data))) { skipped++; continue; }
      rows.push(data); added++;
    } else if (kind === 'boards') {
      local.boards = Array.isArray(local.boards) ? local.boards : [];
      if (local.boards.some(board => board.id === data?.id || stableJson(board) === stableJson(data))) skipped++;
      else { local.boards.push(data); added++; }
    } else if (kind === 'preferences') {
      local.routines = local.routines || {}; local.checks = local.checks || {};
      for (const [key, value] of Object.entries(data?.routines || {})) if (!(key in local.routines)) { local.routines[key] = value; added++; } else skipped++;
      for (const [key, value] of Object.entries(data?.checks || {})) if (!(key in local.checks)) { local.checks[key] = value; added++; } else skipped++;
      if (!local.intention && data?.intention) { local.intention = data.intention; added++; } else if (data?.intention) skipped++;
      const cloudMethod = data?.method || {};
      if (cloudMethod.text && !local.method?.text) { local.method = cloudMethod; added++; }
      else if (cloudMethod.text) skipped++;
    } else skipped++;
  }
  localStorage.setItem('manifestly-v2', JSON.stringify({
    scripts: [], affirmations: [], gratitude: [], goals: [], vision: [], boards: [], routines: {}, checks: {}, ...local,
  }));
  window.dispatchEvent(new CustomEvent('manifestly-local-data-restored'));
  return { added, skipped };
}
async function setBackupConsent(enabled) {
  if (!currentUser) {
    storeProfile({ pendingBackupConsent: Boolean(enabled) });
    emitStatus('guest', enabled
      ? 'Consent is saved on this device. Sign in with Google, then confirm consent for that account to enable backup.'
      : 'Backup consent was removed from this device.');
    return { pending: true };
  }
  const ref = doc(store, 'users', currentUser.uid);
  const prior = await getDoc(ref);
  if (!prior.exists()) await ensureProfile(currentUser);
  await setDoc(ref, { cloudBackupEnabled: Boolean(enabled), updatedAt: serverTimestamp() }, { merge: true });
  backupConsent = Boolean(enabled);
  storeProfile({ pendingBackupConsent: false });
  emitStatus('ready', enabled
    ? 'Cloud backup is enabled for this Google account. Nothing uploads until you start a backup.'
    : 'Cloud backup consent is off. Existing cloud backups are unchanged.');
  return { pending: false };
}
async function updatePreferredName(value) {
  const preferredName = window.ManifestlyProfileName?.normalizePreferredName(value);
  if (!preferredName) throw new Error(window.ManifestlyProfileName?.message || 'Please use letters and spaces only.');
  if (!currentUser) {
    storeProfile({ mode: 'guest', profileUid: null, preferredName });
    emitStatus('guest', 'Preferred name saved on this device.');
    return preferredName;
  }

  const user = currentUser;
  const ref = doc(store, 'users', user.uid);
  const prior = await getDoc(ref);
  const previousAuthName = user.displayName || '';
  await updateProfile(user, { displayName: preferredName });
  try {
    if (auth.currentUser?.uid !== user.uid) throw new Error('The signed-in account changed. The name was not saved.');
    if (prior.exists()) {
      await setDoc(ref, { displayName: preferredName, updatedAt: serverTimestamp() }, { merge: true });
      backupConsent = prior.data().cloudBackupEnabled === true;
    } else {
      await setDoc(ref, {
        displayName: preferredName, googleName: String(previousAuthName).slice(0, 120),
        photoURL: String(user.photoURL || '').slice(0, 2048), email: String(user.email || '').slice(0, 320),
        cloudBackupEnabled: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      backupConsent = false;
    }
  } catch (error) {
    await updateProfile(user, { displayName: previousAuthName }).catch(() => {});
    throw error;
  }
  storeProfile({ mode: 'google', profileUid: user.uid, preferredName });
  emitStatus('ready', 'Preferred name updated.');
  return preferredName;
}
async function signIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try { return (await signInWithPopup(auth, provider)).user; }
  catch (error) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(error?.code)) { await signInWithRedirect(auth, provider); return null; }
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error?.code)) return null;
    throw error;
  }
}
async function signOutUser() {
  await signOut(auth);
  backupConsent = false;
  storeProfile({ mode: 'signedOut', profileUid: null, cloudBackup: false });
  emitStatus('signedOut', 'Signed out. Your local journal and game progress remain on this device.');
}

window.ManifestlyFirebase = {
  ready: true,
  describeAuthError,
  normalizePreferredName: value => window.ManifestlyProfileName?.normalizePreferredName(value) || null,
  get user() { return currentUser; },
  get profile() { return localProfile(); },
  signIn, signOut: signOutUser,
  saveGuestName(name) {
    const preferredName = window.ManifestlyProfileName?.normalizePreferredName(name);
    if (!preferredName) throw new Error(window.ManifestlyProfileName?.message || 'Please use letters and spaces only.');
    if (currentUser) throw new Error('Sign out before switching this profile to guest mode.');
    storeProfile({ preferredName, mode: 'guest', profileUid: null, cloudBackup: false });
    emitStatus('guest', 'Guest profile saved on this device.');
  },
  updatePreferredName,
  setBackupConsent, backupLocalData, restoreLocalData, associateExistingProgress,
  retrySync: flushOutbox,
  queueGameRecord(record, garden = null) {
    if (!currentUser) return;
    const items = getOutbox();
    if (!items.some(item => item.ownerUid === currentUser.uid && item.record?.id === record.id)) items.push({ ownerUid: currentUser.uid, record, garden, attempts: 0 });
    setOutbox(items); flushOutbox();
  },
  onStatus(callback) { window.addEventListener('manifestly-firebase-status', event => callback(event.detail)); callback({ status: currentUser ? 'ready' : 'guest', user: currentUser, profile: localProfile() }); },
};

onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) { backupConsent = false; const profile = localProfile(); emitStatus(profile.mode === 'signedOut' ? 'signedOut' : 'guest', navigator.onLine ? 'Using this device as a guest.' : 'Offline guest mode. Your data stays on this device.'); return; }
  try {
    emitStatus(navigator.onLine ? 'loading' : 'offline', 'Signed in. Local data is unchanged.');
    if (navigator.onLine) { const profileReady = await ensureProfile(user); if (!profileReady) return; await flushOutbox(); }
    else if (!window.ManifestlyProfileName?.isValidPreferredName(localProfile().preferredName) || localProfile().profileUid !== user.uid) { storeProfile({ mode: 'google', profileUid: user.uid, preferredName: '' }); emitStatus('needs-name', 'Connect to the internet to finish setting your preferred name.'); return; }
    emitStatus(navigator.onLine ? 'ready' : 'offline', navigator.onLine ? 'Google account connected. Journal data remains local.' : 'Signed in offline; queued progress will retry when online.');
  } catch (error) { emitStatus(navigator.onLine ? 'error' : 'offline', describeAuthError(error)); }
});
getRedirectResult(auth).catch(error => emitStatus('error', describeAuthError(error)));
window.addEventListener('online', async () => {
  if (currentUser) {
    try { await ensureProfile(currentUser); await flushOutbox(); }
    catch (error) { emitStatus('error', error.message || 'Firebase will retry when available.'); }
  } else emitStatus('guest', 'Online guest mode. Your data stays on this device.');
});
window.addEventListener('offline', () => emitStatus('offline', 'Offline. Local data is safe; cloud changes will retry later.'));
