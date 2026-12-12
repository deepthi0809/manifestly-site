import { getAuth, GoogleAuthProvider, signInWithCredential, signOut, onAuthStateChanged, updateProfile } from '@react-native-firebase/auth';
import { getFirestore, doc, getDoc, setDoc, collection, writeBatch, serverTimestamp, getDocs, runTransaction, query, orderBy, limit } from '@react-native-firebase/firestore';
import { getFunctions, httpsCallable } from '@react-native-firebase/functions';
import { GoogleOneTapSignIn, isNoSavedCredentialFoundResponse, isSuccessResponse } from 'react-native-nitro-google-signin';
import Constants from 'expo-constants';
import ProfileName from './profileName';

const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const configured = Boolean(Constants.expoConfig?.extra?.firebaseAndroidConfigured);
let googleReady = false;

export function isFirebaseConfigured() { return configured; }
export function getCurrentUser() { return configured ? getAuth().currentUser : null; }
export function subscribeAuth(callback) { return configured ? onAuthStateChanged(getAuth(), callback) : () => {}; }

export async function connectGoogleAccount() {
  if (!configured) throw new Error('Google sign-in needs Firebase Android configuration and EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID. See mobile/AUTH_SETUP.md.');
  if (!googleReady) { GoogleOneTapSignIn.configure({ webClientId: WEB_CLIENT_ID || 'autoDetect' }); googleReady = true; }
  await GoogleOneTapSignIn.checkPlayServices();
  let response = await GoogleOneTapSignIn.signIn();
  if (isNoSavedCredentialFoundResponse(response)) response = await GoogleOneTapSignIn.createAccount();
  if (!isSuccessResponse(response) && response?.type !== 'cancelled') response = await GoogleOneTapSignIn.presentExplicitSignIn();
  if (!isSuccessResponse(response)) return null;
  const idToken = response.data?.idToken;
  if (!idToken) throw new Error('Google did not return an ID token. Check the Android package name and OAuth SHA-1 configuration.');
  const credential = GoogleAuthProvider.credential(idToken);
  const result = await signInWithCredential(getAuth(), credential);
  return result.user;
}

export async function saveCloudProfile(user, localProfile) {
  const preferredName = ProfileName.normalizePreferredName(localProfile?.preferredName);
  if (!preferredName) throw new Error(ProfileName.message);
  const ref = doc(getFirestore(), 'users', user.uid);
  const prior = await getDoc(ref);
  const data = {
    displayName: preferredName,
    googleName: String(user.displayName || '').slice(0, 120),
    photoURL: String(user.photoURL || '').slice(0, 2048),
    email: String(user.email || '').slice(0, 320),
    cloudBackupEnabled: Boolean(localProfile?.cloudBackup),
    updatedAt: serverTimestamp(),
  };
  if (!prior.exists) await setDoc(ref, { ...data, createdAt: serverTimestamp() });
  else await setDoc(ref, { updatedAt: serverTimestamp() }, { merge: true });
  return { existed: prior.exists };
}

export async function getCloudAccountProfile(uid) {
  const snapshot = await getDoc(doc(getFirestore(), 'users', uid));
  return snapshot.exists ? snapshot.data() : null;
}

export async function updateCloudPreferredName(user, preferredName) {
  const normalized = ProfileName.normalizePreferredName(preferredName);
  if (!normalized) throw new Error(ProfileName.message);
  const current = getAuth().currentUser;
  if (!current || current.uid !== user.uid) throw new Error('The signed-in account changed. The name was not saved.');
  const previous = current.displayName || '';
  const ref = doc(getFirestore(), 'users', user.uid);
  const prior = await getDoc(ref);
  await updateProfile(current, { displayName: normalized });
  try {
    if (getAuth().currentUser?.uid !== user.uid) throw new Error('The signed-in account changed. The name was not saved.');
    const timestamp = serverTimestamp();
    if (prior.exists) await setDoc(ref, { displayName: normalized, updatedAt: timestamp }, { merge: true });
    else await setDoc(ref, { displayName: normalized, googleName: String(previous).slice(0, 120), photoURL: String(current.photoURL || '').slice(0, 2048), email: String(current.email || '').slice(0, 320), cloudBackupEnabled: false, createdAt: timestamp, updatedAt: timestamp });
  } catch (error) {
    await updateProfile(current, { displayName: previous }).catch(() => {});
    throw error;
  }
  return normalized;
}

export async function setCloudBackupConsent(user, enabled) {
  await setDoc(doc(getFirestore(), 'users', user.uid), { cloudBackupEnabled: Boolean(enabled), updatedAt: serverTimestamp() }, { merge: true });
}

export async function syncGameOutbox(rows, expectedUid) {
  const user = getAuth().currentUser;
  if (!user || !rows.length) return 0;
  if (expectedUid && user.uid !== expectedUid) throw new Error('The signed-in account changed. This account’s queued progress was not sent.');
  const submit = httpsCallable(getFunctions(), 'syncGameSession');
  let count = 0;
  for (const row of rows) {
    const payload = JSON.parse(row.payload);
    if (row.kind === 'gameSession') await submit(payload);
    else if (row.kind === 'gardenFlower') await httpsCallable(getFunctions(), 'syncGardenFlower')(payload);
    else continue;
    count++;
  }
  return count;
}

export async function getCloudGameProgress(uid) {
  if (getAuth().currentUser?.uid !== uid) throw new Error('The signed-in account changed. Cloud progress was not read.');
  const db = getFirestore();
  const [pointsDoc, flowerDocs, sessionDocs, gardenDocs] = await Promise.all([
    getDoc(doc(db, 'users', uid, 'bloomPoints', 'current')),
    getDocs(collection(db, 'users', uid, 'flowerCollection')),
    getDocs(query(collection(db, 'users', uid, 'gameSessions'), orderBy('receivedAt', 'desc'), limit(500))),
    getDocs(query(collection(db, 'users', uid, 'gardenProgress'), limit(500))),
  ]);
  const iso = stamp => stamp?.toDate ? stamp.toDate().toISOString() : null;
  return {
    points: Number(pointsDoc.data()?.total || 0),
    flowers: flowerDocs.docs.map(item => ({ flowerId: item.id, unlockedAt: iso(item.data().unlockedAt) })),
    sessions: sessionDocs.docs.map(item => { const value = item.data(); return { id: item.id, gameId: value.gameId, score: value.score, durationSeconds: value.durationSeconds, playedAt: iso(value.receivedAt) || value.clientPlayedAt, pointsAwarded: value.pointsAwarded || 0 }; }),
    gardenCount: gardenDocs.size,
  };
}

export async function uploadJournalBackup(snapshot) {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Sign in before enabling cloud backup.');
  const db = getFirestore();
  const pending = [];
  const collections = ['scripts','affirmations','gratitude','goals','vision'];
  const records = collections.flatMap(kind => (snapshot[kind] || []).map(item => ({ kind, item })));
  for (const [id, plan] of Object.entries(snapshot.goalPlans || {})) records.push({ kind: 'goalPlans', item: { id, ...plan } });
  for (const [index, { kind, item }] of records.entries()) {
    const id = `${kind}_${String(item.id || `record-${index}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)}`;
    const { url, ...safeItem } = item; // device file paths and image URIs stay local
    const ref = doc(collection(db, 'users', user.uid, 'privateBackup'), id);
    const existing = await getDoc(ref);
    if (existing.exists) {
      const prior = existing.data();
      if (prior.kind !== kind || stableJson(prior.data) !== stableJson(safeItem)) throw new Error('A backed-up record differs from the copy on this device. No existing cloud record was overwritten. Earlier new records may already have uploaded.');
      continue;
    }
    pending.push({ ref, kind, safeItem });
  }
  let count = 0;
  for (const item of pending) {
    const created = await runTransaction(db, async transaction => {
      const existing = await transaction.get(item.ref);
      if (existing.exists) {
        const prior = existing.data();
        if (prior.kind !== item.kind || stableJson(prior.data) !== stableJson(item.safeItem)) throw new Error('A backed-up record differs from the copy on this device. No existing cloud record was overwritten.');
        return false;
      }
      transaction.set(item.ref, { kind: item.kind, data: item.safeItem, updatedAt: serverTimestamp() });
      return true;
    });
    if (created) count++;
  }
  return count;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export async function deleteCloudBackup() {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Sign in to manage this cloud backup.');
  const ref = collection(getFirestore(), 'users', user.uid, 'privateBackup');
  const snapshot = await getDocs(ref);
  for (let i = 0; i < snapshot.docs.length; i += 400) {
    const batch = writeBatch(getFirestore());
    snapshot.docs.slice(i, i + 400).forEach(item => batch.delete(item.ref));
    await batch.commit();
  }
}

export async function downloadJournalBackup() {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Sign in to restore this backup.');
  const docs = await getDocs(collection(getFirestore(), 'users', user.uid, 'privateBackup'));
  const backup = { scripts: [], affirmations: [], gratitude: [], goals: [], vision: [], goalPlans: {}, format: 'manifestly-private-cloud-backup-v1' };
  for (const snapshot of docs.docs) {
    const { kind, data } = snapshot.data();
    if (kind === 'goalPlans' && data?.id) { const { id, ...plan } = data; backup.goalPlans[id] = plan; }
    else if (Array.isArray(backup[kind])) backup[kind].push(data);
  }
  return backup;
}

export async function deleteCloudAccount() {
  const user = getAuth().currentUser;
  if (!user) return;
  await httpsCallable(getFunctions(), 'deleteMyAccount')({});
  await signOut(getAuth());
  await GoogleOneTapSignIn.signOut().catch(() => {});
}

export async function signOutGoogle() {
  await signOut(getAuth());
  await GoogleOneTapSignIn.signOut().catch(() => {});
}
