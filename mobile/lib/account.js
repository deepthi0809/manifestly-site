import { db } from './db';

const DEFAULT_PROFILE = { mode: 'guest', preferredName: '', avatarUri: null, personalisation: {}, cloudBackup: false };

export async function getLocalProfile() {
  const database = await db();
  const row = await database.getFirstAsync("SELECT value FROM app_settings WHERE key='localProfile'");
  if (row) {
    try { return { ...DEFAULT_PROFILE, ...JSON.parse(row.value) }; } catch { /* recover below */ }
  }
  return null;
}

export async function saveLocalProfile(profile) {
  const value = { ...DEFAULT_PROFILE, ...(await getLocalProfile()), ...profile };
  const database = await db();
  await database.runAsync("INSERT INTO app_settings(key,value) VALUES('localProfile',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(value));
  return value;
}

export async function prepareFirstLaunch() {
  const existing = await getLocalProfile();
  if (existing) return existing;
  const database = await db();
  const row = await database.getFirstAsync('SELECT (SELECT COUNT(*) FROM entries)+(SELECT COUNT(*) FROM moods)+(SELECT COUNT(*) FROM journey_sessions)+(SELECT COUNT(*) FROM bloom_game_history)+(SELECT COUNT(*) FROM bloom_garden_entries)+(SELECT COUNT(*) FROM goal_plans)+(SELECT COUNT(*) FROM methods)+(SELECT COUNT(*) FROM routine_checks)+(SELECT COUNT(*) FROM affirmation_checks)+(SELECT COUNT(*) FROM music_state)+(SELECT COUNT(*) FROM app_settings) AS n');
  // Existing installs should keep opening the app and keep all prior records.
  if ((row?.n || 0) > 0) return saveLocalProfile({ ...DEFAULT_PROFILE, preferredName: 'Bloom', mode: 'guest' });
  return null;
}

export async function getPendingSync(uid) {
  const database = await db();
  return database.getAllAsync('SELECT id,kind,payload,attempts FROM sync_outbox WHERE owner_uid=? ORDER BY created_at LIMIT 100', uid);
}

export async function claimGuestGameProgress(uid) {
  const database = await db();
  const supported = new Set(['find-your-bloom','thought-flip','gratitude-garden','focus-sprint','affirmation-scramble','dream-match','would-you-rather','calm-corner']);
  const history = await database.getAllAsync("SELECT id,game_id AS gameId,score,duration_seconds AS durationSeconds,played_at AS playedAt FROM bloom_game_history WHERE completed=1 AND owner_uid IS NULL AND game_id NOT LIKE 'daily:%' AND id NOT GLOB 'cloud_*'");
  for (const item of history) {
    if (!supported.has(item.gameId)) continue;
    const sanitizedId = String(item.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const sessionId = sanitizedId.length >= 8 ? sanitizedId : `legacy-${sanitizedId}`;
    const payload = JSON.stringify({ sessionId, gameId: item.gameId, score: Math.max(0, Math.min(100000, Number(item.score) || 0)), durationSeconds: Math.max(0, Math.min(86400, Number(item.durationSeconds) || 0)), playedAt: item.playedAt });
    await database.runAsync('INSERT OR IGNORE INTO sync_outbox(id,kind,payload,created_at,owner_uid) VALUES(?,?,?,?,NULL)', item.id, 'gameSession', payload, item.playedAt);
    await database.runAsync('UPDATE bloom_game_history SET owner_uid=? WHERE id=? AND owner_uid IS NULL', uid, item.id);
  }
  const gardenEntries = await database.getAllAsync('SELECT id,flower_id AS flowerId,date FROM bloom_garden_entries');
  for (const item of gardenEntries) {
    const payload = JSON.stringify({ gardenEntryId: item.id, flowerId: item.flowerId, date: item.date });
    await database.runAsync('INSERT OR IGNORE INTO sync_outbox(id,kind,payload,created_at,owner_uid) VALUES(?,?,?,?,NULL)', `gardenSync_${item.id}`, 'gardenFlower', payload, `${item.date}T12:00:00.000Z`);
  }
  await database.runAsync('UPDATE sync_outbox SET owner_uid=? WHERE owner_uid IS NULL AND kind IN (?,?)', uid, 'gameSession', 'gardenFlower');
}

export async function getLocalMigrationSummary() {
  const database = await db();
  const row = await database.getFirstAsync(`SELECT (SELECT COUNT(*) FROM entries WHERE type='scripts') AS journals,(SELECT COUNT(*) FROM entries WHERE type='gratitude') AS gratitude,(SELECT COUNT(*) FROM entries WHERE type='goals') AS goals,(SELECT COUNT(*) FROM bloom_game_history WHERE completed=1) AS games,(SELECT COUNT(*) FROM bloom_flowers) AS flowers,(SELECT COUNT(*) FROM bloom_garden_entries) AS gardenFlowers`);
  return row || { journals: 0, gratitude: 0, goals: 0, games: 0, flowers: 0, gardenFlowers: 0 };
}

export async function markSyncResult(id, error = null) {
  const database = await db();
  if (!error) return database.runAsync('DELETE FROM sync_outbox WHERE id=?', id);
  return database.runAsync('UPDATE sync_outbox SET attempts=attempts+1,last_error=? WHERE id=?', String(error).slice(0, 300), id);
}

export async function getSyncQueueCount(uid = null) {
  const database = await db();
  const row = uid ? await database.getFirstAsync('SELECT COUNT(*) AS n FROM sync_outbox WHERE owner_uid=?', uid) : await database.getFirstAsync('SELECT COUNT(*) AS n FROM sync_outbox');
  return row?.n || 0;
}

export async function getLastSuccessfulSync() {
  const database = await db();
  const row = await database.getFirstAsync("SELECT value FROM app_settings WHERE key='lastSuccessfulSync'");
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}
