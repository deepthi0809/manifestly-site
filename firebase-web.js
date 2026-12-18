// Firebase Web SDK adapter for the static PWA. The Firebase web config is public client config.
import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, EmailAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, updateProfile, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, updatePassword, reauthenticateWithCredential, reauthenticateWithPopup, reload, deleteUser } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, collection, getDocs, query, orderBy, limit, runTransaction, serverTimestamp, writeBatch } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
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
// Cloud Functions need the paid Blaze plan. While this is false the app runs on the free Spark
// plan: Bloom Play progress stays on the device, and account deletion runs in the browser
// (see deleteAccountInBrowser). After upgrading and running `firebase deploy --only functions`,
// set this to true to turn on Bloom Play cloud sync and server-side deletion.
const CLOUD_FUNCTIONS_ENABLED = false;
// Every subcollection under users/{uid}; firestore.rules lets the owner delete these.
const userSubcollections = ['privateBackup', 'gameSessions', 'gardenProgress', 'gameProgress', 'bloomPoints', 'flowerCollection', 'dailyChallenges', 'achievements', 'syncMetadata'];
const profileKey = 'manifestly-web-profile-v1';
const outboxKey = 'manifestly-web-cloud-outbox-v1';
const accountMetaKey = 'manifestly-web-account-meta-v1';
const backupKinds = ['scripts', 'affirmations', 'gratitude', 'goals', 'vision'];
let currentUser = null;
let backupConsent = false;
let syncRunning = false;
let authSetupInProgress = false;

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
function readAccountMeta() { try { const value = JSON.parse(localStorage.getItem(accountMetaKey) || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; } }
function writeAccountMeta(uid, patch) { const all = readAccountMeta(); all[uid] = { ...(all[uid] || {}), ...patch }; localStorage.setItem(accountMetaKey, JSON.stringify(all)); }
function emitStatus(status, message = '') { window.dispatchEvent(new CustomEvent('manifestly-firebase-status', { detail: { status, message, user: currentUser ? { uid: currentUser.uid, displayName: currentUser.displayName, email: currentUser.email, emailVerified: currentUser.emailVerified, accountType: accountTypeFor(currentUser), createdAt: currentUser.metadata?.creationTime || null, photoURL: currentUser.photoURL } : null, profile: { ...localProfile(), cloudBackup: currentUser ? backupConsent : false } } })); }
function describeAuthError(error) {
  if (error?.code === 'auth/unauthorized-domain') {
    const hostname = location.hostname || 'this site';
    return `Google sign-in is blocked because "${hostname}" is not an authorized domain for the Manifest and Bloom Firebase project. In Firebase Console, open Authentication > Settings > Authorized domains and add this exact hostname, then reload the website.`;
  }
  if (error?.code === 'auth/popup-closed-by-user' || error?.code === 'auth/cancelled-popup-request') return 'Google sign-in was cancelled. You can try again whenever you are ready.';
  if (error?.code === 'auth/popup-blocked') return 'The browser blocked the Google sign-in window. Allow popups for this site and try again.';
  if (error?.code === 'auth/email-already-in-use') return 'An account already uses this email. Log in or reset its password.';
  if (error?.code === 'auth/invalid-credential' || error?.code === 'auth/wrong-password' || error?.code === 'auth/user-not-found') return 'The email or password was not recognized.';
  if (error?.code === 'auth/weak-password') return 'Choose a stronger password with at least 8 characters, including a letter and a number.';
  if (error?.code === 'auth/invalid-email') return 'Enter a valid email address.';
  if (error?.code === 'auth/operation-not-allowed') return 'This sign-in method is not enabled for the Firebase project. Enable it in Firebase Console under Authentication > Sign-in method.';
  if (error?.code === 'auth/too-many-requests') return 'Too many attempts. Wait a little while, then try again.';
  if (error?.code === 'auth/network-request-failed') return 'The network request failed. Check your connection and try again.';
  if (error?.code === 'auth/requires-recent-login' || error?.code === 'functions/failed-precondition') return 'For your security, sign in again and retry this sensitive account change.';
  return error?.message || 'Authentication could not be completed. Please try again.';
}
function accountTypeFor(user) { return user.providerData?.some(provider => provider.providerId === 'password') ? 'email' : 'google'; }
function authProviderFor(user) { return accountTypeFor(user) === 'email' ? 'password' : 'google.com'; }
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
    if (auth.currentUser?.uid !== user.uid) return false;
    const localName = profile.profileUid === user.uid ? window.ManifestlyProfileName?.normalizePreferredName(profile.preferredName) : null;
    if (localName) { backupConsent = false; emitStatus('offline', 'Signed in offline. Your saved profile and local journal are available.'); return true; }
    throw error;
  }
  if (auth.currentUser?.uid !== user.uid) return false;
  if (prior.exists()) {
    const cloudData = prior.data();
    const cloudName = window.ManifestlyProfileName?.normalizePreferredName(cloudData.preferredName || cloudData.displayName);
    if (!cloudName) {
      backupConsent = prior.data().cloudBackupEnabled === true;
      storeProfile({ mode: accountTypeFor(user), profileUid: user.uid, preferredName: '' });
      emitStatus('needs-name', 'Choose a preferred name using letters and spaces only.');
      return false;
    }
    if (user.displayName !== cloudName) await updateProfile(user, { displayName: cloudName });
    if (auth.currentUser?.uid !== user.uid) return false;
    backupConsent = cloudData.cloudBackupEnabled === true;
    const profilePatch = { uid: user.uid, preferredName: cloudName, displayName: cloudName, accountType: accountTypeFor(user), authProvider: authProviderFor(user), updatedAt: serverTimestamp() };
    if (cloudData.uid !== user.uid || cloudData.preferredName !== cloudName || cloudData.displayName !== cloudName || !cloudData.accountType || cloudData.authProvider !== authProviderFor(user)) {
      await setDoc(ref, profilePatch, { merge: true });
      if (auth.currentUser?.uid !== user.uid) return false;
    }
    storeProfile({ mode: accountTypeFor(user), profileUid: user.uid, preferredName: cloudName, accountType: accountTypeFor(user) });
    emitStatus('ready', user.emailVerified ? 'Account connected. Your journal data remains local.' : `Account connected. Verify ${user.email || 'your email'} to complete email setup. Your journal remains local.`);
    return true;
  }

  const googleName = window.ManifestlyProfileName?.normalizePreferredName(user.displayName);
  if (!googleName) {
    backupConsent = false;
    storeProfile({ mode: accountTypeFor(user), profileUid: user.uid, preferredName: '' });
      emitStatus('needs-name', 'Choose a preferred name using letters and spaces only.');
    return false;
  }
  await updateProfile(user, { displayName: googleName });
  if (auth.currentUser?.uid !== user.uid) return false;
  await setDoc(ref, {
    uid: user.uid, preferredName: googleName, displayName: googleName, accountType: accountTypeFor(user), authProvider: authProviderFor(user), googleName: accountTypeFor(user) === 'google' ? String(user.displayName || '').slice(0, 120) : '',
    photoURL: String(user.photoURL || '').slice(0, 2048), email: String(user.email || '').slice(0, 320),
    cloudBackupEnabled: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  if (auth.currentUser?.uid !== user.uid) return false;
  backupConsent = false;
  storeProfile({ mode: accountTypeFor(user), profileUid: user.uid, preferredName: googleName, accountType: accountTypeFor(user) });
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
  if (!CLOUD_FUNCTIONS_ENABLED || !currentUser || syncRunning || !navigator.onLine) return;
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
    if (auth.currentUser?.uid === userId) { await refreshCloudGameProgress(userId); if (!remaining.some(item => item.ownerUid === userId)) writeAccountMeta(userId, { lastGameSyncAt: new Date().toISOString() }); }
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
  const sessionRows = sessions.docs.map(s => ({ id: s.id, gameId: s.data().gameId, score: s.data().score, date: String(s.data().clientPlayedAt || '').slice(0, 10), playedAt: s.data().clientPlayedAt, completed: true, cloudSynced: true, cloudOwnerUid: uid, pointsAwarded: s.data().pointsAwarded || 0 }));
  const localHistory = (local.history || []).filter(row => !row.cloudSynced || row.cloudOwnerUid === uid);
  const byId = new Map([...localHistory.map(row => [row.id, row]), ...sessionRows.map(row => [row.id, row])]);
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
  if (!currentUser) throw new Error('Sign in to your account first.');
  if (!CLOUD_FUNCTIONS_ENABLED) throw new Error('Bloom Play cloud sync is not switched on yet. Your progress is saved on this device.');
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
  if (!currentUser) throw new Error('Sign in to your account before creating a cloud backup.');
  const profileRef = doc(store, 'users', currentUser.uid);
  const profile = await getDoc(profileRef);
  if (!profile.exists() || profile.data().cloudBackupEnabled !== true) throw new Error('Enable cloud backup consent first.');
  const rows = [];
  for (const kind of backupKinds) for (const item of snapshot[kind] || []) rows.push({ kind, data: item });
  for (const item of snapshot.boards || []) rows.push({ kind: 'boards', data: item });
  const noImageSnapshot = item => { const { url, imageId, ...safe } = item; return safe; }; // images never leave the device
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
  writeAccountMeta(currentUser.uid, { lastBackupAt: new Date().toISOString() });
  return added;
}
async function getCloudStorageSummary() {
  if (!currentUser) throw new Error('Sign in to view account storage details.');
  const uid = currentUser.uid;
  const [profile, records, latestGame] = await Promise.all([
    getDoc(doc(store, 'users', uid)),
    getDocs(collection(store, 'users', uid, 'privateBackup')),
    getDocs(query(collection(store, 'users', uid, 'gameSessions'), orderBy('receivedAt', 'desc'), limit(1))),
  ]);
  if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed. Storage details were not shown.');
  const estimatedBackupBytes = records.docs.reduce((sum, item) => sum + new TextEncoder().encode(stableJson(item.data())).length, 0);
  const pendingGameSync = getOutbox().filter(item => item.ownerUid === uid).length;
  const meta = readAccountMeta()[uid] || {};
  const backupDates = records.docs.map(item => item.data().updatedAt?.toDate?.()).filter(date => date instanceof Date && !Number.isNaN(date.getTime()));
  const latestBackup = backupDates.sort((left, right) => right - left)[0];
  const latestGameDate = latestGame.docs[0]?.data()?.receivedAt?.toDate?.();
  return { cloudBackupEnabled: profile.exists() && profile.data().cloudBackupEnabled === true, backupRecordCount: records.size, estimatedBackupBytes, pendingGameSync, lastBackupAt: latestBackup?.toISOString() || meta.lastBackupAt || null, lastGameSyncAt: latestGameDate?.toISOString?.() || meta.lastGameSyncAt || null };
}
async function restoreLocalData() {
  if (!currentUser) throw new Error('Sign in to your account before restoring a cloud backup.');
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
      ? 'Consent is saved on this device. Sign in to your account, then confirm consent for that account to enable backup.'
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
      await setDoc(ref, { uid: user.uid, preferredName, displayName: preferredName, accountType: accountTypeFor(user), authProvider: authProviderFor(user), updatedAt: serverTimestamp() }, { merge: true });
      if (auth.currentUser?.uid !== user.uid) throw new Error('The signed-in account changed. The name was not saved.');
      backupConsent = prior.data().cloudBackupEnabled === true;
    } else {
      await setDoc(ref, {
        uid: user.uid, preferredName, displayName: preferredName, accountType: accountTypeFor(user), authProvider: authProviderFor(user), googleName: accountTypeFor(user) === 'google' ? String(previousAuthName).slice(0, 120) : '',
        photoURL: String(user.photoURL || '').slice(0, 2048), email: String(user.email || '').slice(0, 320),
        cloudBackupEnabled: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      if (auth.currentUser?.uid !== user.uid) throw new Error('The signed-in account changed. The name was not saved.');
      backupConsent = false;
    }
  } catch (error) {
    await updateProfile(user, { displayName: previousAuthName }).catch(() => {});
    throw error;
  }
  storeProfile({ mode: accountTypeFor(user), profileUid: user.uid, preferredName, accountType: accountTypeFor(user) });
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
function passwordIsAcceptable(password) { return typeof password === 'string' && password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password); }
async function registerWithEmail({ preferredName, email, password }) {
  const name = window.ManifestlyProfileName?.normalizePreferredName(preferredName);
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!name) throw new Error(window.ManifestlyProfileName?.message || 'Please use letters and spaces only.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Enter a valid email address.');
  if (!passwordIsAcceptable(password)) throw new Error('Choose a stronger password with at least 8 characters, including a letter and a number.');
  authSetupInProgress = true;
  let user;
  try {
    const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
    user = credential.user;
    await updateProfile(user, { displayName: name });
    if (!await ensureProfile(user)) throw new Error('Choose a valid preferred name to finish setting up your account.');
    await sendEmailVerification(user);
  } finally { authSetupInProgress = false; }
  storeProfile({ mode: 'email', profileUid: user.uid, preferredName: name, accountType: 'email' });
  emitStatus('ready', `Account created. Verify ${normalizedEmail} from the link we sent. Your private journal remains on this device.`);
  return user;
}
async function loginWithEmail({ email, password }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Enter a valid email address.');
  const credential = await signInWithEmailAndPassword(auth, normalizedEmail, String(password || ''));
  if (!await ensureProfile(credential.user)) throw new Error('Choose a valid preferred name to finish setting up your account.');
  return credential.user;
}
async function resetEmailPassword(email) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('Enter a valid email address.');
  await sendPasswordResetEmail(auth, normalizedEmail);
}
async function resendVerification() {
  if (!currentUser || !currentUser.email) throw new Error('Sign in with your email account first.');
  if (currentUser.emailVerified) return false;
  await sendEmailVerification(currentUser);
  return true;
}
async function changePassword({ currentPassword, newPassword }) {
  const user = auth.currentUser;
  if (!user || accountTypeFor(user) !== 'email') throw new Error('Password changes are available for email accounts.');
  if (!passwordIsAcceptable(newPassword)) throw new Error('Choose a stronger password with at least 8 characters, including a letter and a number.');
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email || '', String(currentPassword || '')));
  await updatePassword(user, newPassword);
}
async function refreshEmailVerification() {
  if (!currentUser) throw new Error('Sign in to check your email verification.');
  await reload(currentUser);
  currentUser = auth.currentUser;
  emitStatus('ready', currentUser.emailVerified ? 'Email verified.' : 'Your email is not verified yet. Open the verification link, then check again.');
  return currentUser.emailVerified;
}
async function deleteAccount(password, { retainLocalData = true } = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in before deleting your account.');
  const uid = user.uid;
  if (accountTypeFor(user) === 'email') {
    if (!password) throw new Error('Enter your current password to confirm account deletion.');
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email || '', password));
  } else {
    await reauthenticateWithPopup(user, new GoogleAuthProvider());
  }
  if (CLOUD_FUNCTIONS_ENABLED) {
    const deletion = await httpsCallable(functions, 'deleteMyAccount')({});
    if (deletion?.data?.deleted !== true) throw new Error('The server did not confirm account deletion. Your local data was not changed.');
  } else {
    await deleteAccountInBrowser(user);
  }
  // Detach pending local game operations from a deleted account so they cannot
  // be silently submitted under that identity if someone signs in again.
  if (retainLocalData) setOutbox(getOutbox().map(item => item.ownerUid === uid ? { ...item, ownerUid: null } : item));
  const metadata = readAccountMeta();
  delete metadata[uid];
  localStorage.setItem(accountMetaKey, JSON.stringify(metadata));
  clearLocalIdentity();
  await signOut(auth).catch(() => {});
  emitStatus('signedOut', 'Account and associated cloud records were deleted. Device-local data is unchanged.');
  return true;
}
// Free-plan deletion: removes every document under users/{uid}, then the sign-in account itself.
// Must run within a few minutes of reauthentication (deleteAccount does that first). Any failure
// throws before the account is removed, so a retry is always possible.
async function deleteAccountInBrowser(user) {
  const uid = user.uid;
  const userDoc = doc(store, 'users', uid);
  for (const name of userSubcollections) {
    const snapshot = await getDocs(collection(userDoc, name));
    for (let i = 0; i < snapshot.docs.length; i += 400) {
      const batch = writeBatch(store);
      snapshot.docs.slice(i, i + 400).forEach(item => batch.delete(item.ref));
      await batch.commit();
    }
  }
  const finalBatch = writeBatch(store);
  finalBatch.delete(userDoc);
  await finalBatch.commit();
  if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed during deletion. Sign in again and retry.');
  await deleteUser(user);
}
// Removes the account (or guest) identity from this browser. Journal data, Bloom Play
// progress and uid-scoped outbox items are untouched.
function clearLocalIdentity() {
  currentUser = null;
  backupConsent = false;
  storeProfile({ mode: 'signedOut', profileUid: null, preferredName: '', accountType: null, cloudBackup: false, pendingBackupConsent: false });
}
async function signOutUser() {
  const hadUser = Boolean(auth.currentUser || currentUser);
  // Clear the identity first: Firebase fires onAuthStateChanged(null) while signOut() is
  // still pending, and that listener must not see the previous account's name.
  clearLocalIdentity();
  let failure = null;
  if (auth.currentUser) { try { await signOut(auth); } catch (error) { failure = error; } }
  emitStatus('signedOut', hadUser ? 'Signed out. Your local journal and game progress remain on this device.' : 'Guest session ended. Your local journal and game progress remain on this device.');
  if (failure) throw new Error(`Your name was removed from this device, but Firebase could not end the session (${describeAuthError(failure)}). Reload the page and log out again.`);
}

window.ManifestlyFirebase = {
  ready: true,
  describeAuthError,
  normalizePreferredName: value => window.ManifestlyProfileName?.normalizePreferredName(value) || null,
  get user() { return currentUser; },
  get profile() { return localProfile(); },
  signIn, signOut: signOutUser, registerWithEmail, loginWithEmail, resetEmailPassword, resendVerification, refreshEmailVerification, changePassword, deleteAccount,
  saveGuestName(name) {
    const preferredName = window.ManifestlyProfileName?.normalizePreferredName(name);
    if (!preferredName) throw new Error(window.ManifestlyProfileName?.message || 'Please use letters and spaces only.');
    if (currentUser) throw new Error('Sign out before switching this profile to guest mode.');
    storeProfile({ preferredName, mode: 'guest', profileUid: null, cloudBackup: false });
    emitStatus('guest', 'Guest profile saved on this device.');
  },
  updatePreferredName,
  setBackupConsent, backupLocalData, restoreLocalData, associateExistingProgress,
  retrySync: flushOutbox, getCloudStorageSummary,
  cloudGameSyncEnabled: CLOUD_FUNCTIONS_ENABLED,
  queueGameRecord(record, garden = null) {
    if (!CLOUD_FUNCTIONS_ENABLED || !currentUser) return;
    const items = getOutbox();
    if (!items.some(item => item.ownerUid === currentUser.uid && item.record?.id === record.id)) items.push({ ownerUid: currentUser.uid, record, garden, attempts: 0 });
    setOutbox(items); flushOutbox();
  },
  onStatus(callback) { window.addEventListener('manifestly-firebase-status', event => callback(event.detail)); callback({ status: currentUser ? 'ready' : 'guest', user: currentUser, profile: localProfile() }); },
};

onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) {
    // A stored account identity with no Firebase session (expired, revoked, signed out in
    // another tab) must not be presented as a guest using that account's name.
    if (localProfile().profileUid) clearLocalIdentity();
    backupConsent = false; const profile = localProfile(); emitStatus(profile.mode === 'signedOut' ? 'signedOut' : 'guest', navigator.onLine ? 'Using this device as a guest.' : 'Offline guest mode. Your data stays on this device.'); return; }
  if (authSetupInProgress) { emitStatus('loading', 'Finishing account setup. Your local content is unchanged.'); return; }
  try {
    emitStatus(navigator.onLine ? 'loading' : 'offline', 'Signed in. Local data is unchanged.');
    if (navigator.onLine) { const profileReady = await ensureProfile(user); if (!profileReady) return; await flushOutbox(); }
    else if (!window.ManifestlyProfileName?.isValidPreferredName(localProfile().preferredName) || localProfile().profileUid !== user.uid) { storeProfile({ mode: accountTypeFor(user), profileUid: user.uid, preferredName: '' }); emitStatus('needs-name', 'Connect to the internet to finish setting your preferred name.'); return; }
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
