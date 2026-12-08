import * as SQLite from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';

let database;
const TYPES = ['scripts','affirmations','gratitude','goals','vision'];
const today = () => {const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
export async function db(){
  if(!database){
    database=await SQLite.openDatabaseAsync('manifestly.db');
    await database.execAsync(`PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entries(type TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,date TEXT NOT NULL,search_text TEXT NOT NULL DEFAULT '',PRIMARY KEY(type,id));
      CREATE INDEX IF NOT EXISTS entries_date_idx ON entries(type,date);
      CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS methods(date TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS routine_checks(date TEXT NOT NULL,task_key TEXT NOT NULL,checked INTEGER NOT NULL,PRIMARY KEY(date,task_key));
      CREATE TABLE IF NOT EXISTS affirmation_checks(text TEXT PRIMARY KEY,date TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS import_log(fingerprint TEXT PRIMARY KEY,imported_at TEXT NOT NULL,summary TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS music_state(kind TEXT NOT NULL,track_id TEXT NOT NULL,used_at TEXT NOT NULL,PRIMARY KEY(kind,track_id));
      INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES(1,CURRENT_TIMESTAMP);`);
    const migration=await database.getFirstAsync('SELECT version FROM schema_migrations WHERE version=2');
    if(!migration)await database.withExclusiveTransactionAsync(async tx=>{
      await tx.execAsync(`CREATE TABLE IF NOT EXISTS moods(id TEXT PRIMARY KEY,date TEXT NOT NULL,mood TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS moods_date_idx ON moods(date);
        CREATE TABLE IF NOT EXISTS journey_sessions(id TEXT PRIMARY KEY,date TEXT NOT NULL,duration INTEGER NOT NULL,current_stage INTEGER NOT NULL DEFAULT 0,answers TEXT NOT NULL,completed_stages TEXT NOT NULL,skipped_stages TEXT NOT NULL,status TEXT NOT NULL,started_at TEXT NOT NULL,updated_at TEXT NOT NULL,completed_at TEXT);
        CREATE INDEX IF NOT EXISTS journey_date_idx ON journey_sessions(date,updated_at);
        CREATE TABLE IF NOT EXISTS goal_plans(goal_id TEXT PRIMARY KEY,plan TEXT NOT NULL,updated_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS routine_preferences(id INTEGER PRIMARY KEY CHECK(id=1),paused INTEGER NOT NULL DEFAULT 0,duration INTEGER NOT NULL DEFAULT 5,updated_at TEXT NOT NULL);`);
      await tx.runAsync('INSERT OR IGNORE INTO routine_preferences(id,paused,duration,updated_at) VALUES(1,0,5,CURRENT_TIMESTAMP)');
      await tx.runAsync('INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES(2,CURRENT_TIMESTAMP)');
    });
    const gamesMigration=await database.getFirstAsync('SELECT version FROM schema_migrations WHERE version=3');
    if(!gamesMigration)await database.withExclusiveTransactionAsync(async tx=>{
      await tx.execAsync(`CREATE TABLE IF NOT EXISTS bloom_game_history(id TEXT PRIMARY KEY,game_id TEXT NOT NULL,played_at TEXT NOT NULL,completed INTEGER NOT NULL,score INTEGER NOT NULL DEFAULT 0,duration_seconds INTEGER NOT NULL DEFAULT 0,details TEXT NOT NULL DEFAULT '{}');
        CREATE INDEX IF NOT EXISTS bloom_game_history_game_idx ON bloom_game_history(game_id,played_at);
        CREATE TABLE IF NOT EXISTS bloom_play_state(id INTEGER PRIMARY KEY CHECK(id=1),points INTEGER NOT NULL DEFAULT 0,preferences TEXT NOT NULL DEFAULT '{}');
        CREATE TABLE IF NOT EXISTS bloom_flowers(flower_id TEXT PRIMARY KEY,unlocked_at TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'game');
        CREATE TABLE IF NOT EXISTS bloom_garden_entries(id TEXT PRIMARY KEY,date TEXT NOT NULL,prompt TEXT NOT NULL,entry TEXT NOT NULL,flower_id TEXT NOT NULL,created_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS bloom_garden_date_idx ON bloom_garden_entries(date DESC);`);
      await tx.runAsync('INSERT OR IGNORE INTO bloom_play_state(id,points,preferences) VALUES(1,0,?)',JSON.stringify({memoryDifficulty:'easy',focusDuration:60}));
      await tx.runAsync('INSERT OR IGNORE INTO bloom_flowers(flower_id,unlocked_at,source) VALUES(?,?,?)','rose',new Date().toISOString(),'welcome');
      await tx.runAsync('INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES(3,CURRENT_TIMESTAMP)');
    });
    const accountMigration=await database.getFirstAsync('SELECT version FROM schema_migrations WHERE version=4');
    if(!accountMigration)await database.withExclusiveTransactionAsync(async tx=>{
      await tx.execAsync(`ALTER TABLE bloom_game_history ADD COLUMN owner_uid TEXT; CREATE TABLE IF NOT EXISTS sync_outbox(id TEXT PRIMARY KEY,kind TEXT NOT NULL,payload TEXT NOT NULL,created_at TEXT NOT NULL,owner_uid TEXT,attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT); CREATE INDEX IF NOT EXISTS sync_outbox_created_idx ON sync_outbox(owner_uid,created_at);`);
      await tx.runAsync('INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES(4,CURRENT_TIMESTAMP)');
    });
  }
  return database;
}
async function upsertEntry(type,item){
  const d=await db();
  const previous=type==='vision'&&item.id?await d.getFirstAsync('SELECT data FROM entries WHERE type=? AND id=?','vision',String(item.id)):null;
  const oldImage=previous?JSON.parse(previous.data).url:'';
  const data={...item,id:String(item.id||`${Date.now()}-${Math.random().toString(36).slice(2,8)}`),date:item.date||today()};
  if(type==='vision'&&data.url?.startsWith('data:')) data.url=await saveDataImage(data.url,data.id);
  else if(type==='vision'&&(data.url?.startsWith('file:')||data.url?.startsWith('http'))) data.url=await keepImage(data.url,data.id);
  const json=JSON.stringify(data),search=[data.title,data.text,data.caption,data.category,data.description].filter(Boolean).join(' ').toLowerCase();
  await d.runAsync('INSERT INTO entries(type,id,data,date,search_text) VALUES(?,?,?,?,?) ON CONFLICT(type,id) DO UPDATE SET data=excluded.data,date=excluded.date,search_text=excluded.search_text',[type,data.id,json,data.date,search]);
  if(type==='goals')await d.runAsync('INSERT OR IGNORE INTO goal_plans(goal_id,plan,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)',data.id,JSON.stringify({dreamStatement:data.title||'',why:'',currentSituation:'',resources:'',milestones:[],monthlyObjective:'',weeklyAction:'',dailyAction:'',reflection:''}));
  if(type==='vision'&&oldImage&&oldImage!==data.url&&oldImage.startsWith(`${FileSystem.documentDirectory}vision/`))await FileSystem.deleteAsync(oldImage,{idempotent:true}).catch(()=>{});
  return data;
}
async function saveDataImage(uri,id){
  const match=uri.match(/^data:([^;,]+)?;base64,(.+)$/); if(!match)return uri;
  const dir=`${FileSystem.documentDirectory}vision/`; await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
  const type=match[1]||'image/jpeg',ext=type.split('/')[1]?.replace('jpeg','jpg')||'jpg';
  const path=`${dir}${safe(id)}.${ext}`;
  await FileSystem.writeAsStringAsync(path,match[2],{encoding:FileSystem.EncodingType.Base64}); return path;
}
async function keepImage(uri,id){
  const dir=`${FileSystem.documentDirectory}vision/`; await FileSystem.makeDirectoryAsync(dir,{intermediates:true});
  const ext=uri.split('?')[0].split('.').pop()||'jpg',path=`${dir}${safe(id)}.${ext}`;
  try{if(uri.startsWith('http'))await FileSystem.downloadAsync(uri,path);else await FileSystem.copyAsync({from:uri,to:path});return path}catch{return uri}
}
const safe=x=>String(x).replace(/[^a-zA-Z0-9_-]/g,'_');
export async function saveItem(type,item){if(!TYPES.includes(type))throw Error('Unknown entry type');return upsertEntry(type,item)}
export async function deleteItem(type,id){const d=await db();if(type==='vision'){const row=await d.getFirstAsync('SELECT data FROM entries WHERE type=? AND id=?',type,String(id));const uri=row?JSON.parse(row.data).url:'';if(uri?.startsWith(`${FileSystem.documentDirectory}vision/`))await FileSystem.deleteAsync(uri,{idempotent:true}).catch(()=>{})}await d.runAsync('DELETE FROM entries WHERE type=? AND id=?',type,String(id));if(type==='goals')await d.runAsync('DELETE FROM goal_plans WHERE goal_id=?',String(id))}
export async function getEntries(type){const d=await db();const rows=await d.getAllAsync('SELECT data FROM entries WHERE type=? ORDER BY date DESC',type);return rows.map(r=>JSON.parse(r.data))}
export async function getSnapshot(){
  const d=await db(),state={scripts:[],affirmations:[],gratitude:[],goals:[],vision:[],boards:[{id:'main',title:'My Dream Life',statement:'I am creating a life that feels like me.'}],routines:{},checks:{},method:{date:today(),text:'',morning:[],afternoon:[],night:[]},intention:'',moodCheckins:[],bloomJourney:[],goalPlans:{},routinePreferences:{paused:false,duration:5},bloomPlay:{points:0,preferences:{},history:[],flowers:[],gardenEntries:[]}};
  for(const t of TYPES)state[t]=await getEntries(t);
  const settings=await d.getAllAsync("SELECT key,value FROM app_settings WHERE key NOT IN ('localProfile','lastSuccessfulSync')");for(const x of settings){try{state[x.key]=JSON.parse(x.value)}catch{state[x.key]=x.value}}
  const routines=await d.getAllAsync('SELECT date,task_key,checked FROM routine_checks');for(const r of routines)state.routines[`${r.date}${r.task_key}`]=!!r.checked;
  const checks=await d.getAllAsync('SELECT text,date FROM affirmation_checks');for(const c of checks)state.checks[c.text]=c.date;
  const m=await d.getFirstAsync('SELECT data FROM methods WHERE date=?',today());if(m)state.method=JSON.parse(m.data);
  state.moodCheckins=(await d.getAllAsync('SELECT id,date,mood,note,created_at AS createdAt FROM moods ORDER BY date DESC,created_at DESC')).map(x=>x);
  state.bloomJourney=(await d.getAllAsync('SELECT id,date,duration,current_stage AS currentStage,answers,completed_stages AS completedStages,skipped_stages AS skippedStages,status,started_at AS startedAt,updated_at AS updatedAt,completed_at AS completedAt FROM journey_sessions ORDER BY updated_at DESC')).map(x=>({...x,answers:JSON.parse(x.answers),completedStages:JSON.parse(x.completedStages),skippedStages:JSON.parse(x.skippedStages)}));
  for(const p of await d.getAllAsync('SELECT goal_id,plan FROM goal_plans'))state.goalPlans[p.goal_id]=JSON.parse(p.plan);
  for(const goal of state.goals)if(goal.id&&!state.goalPlans[goal.id])state.goalPlans[goal.id]=await getGoalPlan(goal.id,goal.title||'');
  const preferences=await d.getFirstAsync('SELECT paused,duration FROM routine_preferences WHERE id=1');if(preferences)state.routinePreferences={paused:!!preferences.paused,duration:preferences.duration};
  state.bloomPlay=await getBloomPlayState();
  return state;
}
export async function saveSetting(key,value){const d=await db();await d.runAsync('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',[key,JSON.stringify(value)])}
export async function saveMethod(date,data){const d=await db();await d.runAsync('INSERT INTO methods(date,data) VALUES(?,?) ON CONFLICT(date) DO UPDATE SET data=excluded.data',[date,JSON.stringify(data)])}
export async function saveRoutine(date,key,checked){const d=await db();await d.runAsync('INSERT INTO routine_checks(date,task_key,checked) VALUES(?,?,?) ON CONFLICT(date,task_key) DO UPDATE SET checked=excluded.checked',[date,key,checked?1:0])}
export async function saveAffirmationCheck(text,date){const d=await db();if(date)await d.runAsync('INSERT INTO affirmation_checks(text,date) VALUES(?,?) ON CONFLICT(text) DO UPDATE SET date=excluded.date',[text,date]);else await d.runAsync('DELETE FROM affirmation_checks WHERE text=?',text)}
export async function saveMoodCheckin({id,date,mood,note=''}){const d=await db();const recordId=id||`${date}-${Date.now()}`;await d.runAsync('INSERT INTO moods(id,date,mood,note,created_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET mood=excluded.mood,note=excluded.note',[recordId,date,mood,note]);return recordId}
export async function saveBloomSession(session){const d=await db();const now=new Date().toISOString(),id=session.id||`${session.date}-${Date.now()}`;await d.runAsync(`INSERT INTO journey_sessions(id,date,duration,current_stage,answers,completed_stages,skipped_stages,status,started_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET duration=excluded.duration,current_stage=excluded.current_stage,answers=excluded.answers,completed_stages=excluded.completed_stages,skipped_stages=excluded.skipped_stages,status=excluded.status,updated_at=excluded.updated_at,completed_at=excluded.completed_at`,[id,session.date,session.duration,session.currentStage,JSON.stringify(session.answers||{}),JSON.stringify(session.completedStages||[]),JSON.stringify(session.skippedStages||[]),session.status||'in_progress',session.startedAt||now,now,session.completedAt||null]);return id}
export async function getBloomSession(date){const d=await db(),r=await d.getFirstAsync('SELECT * FROM journey_sessions WHERE date=? ORDER BY updated_at DESC LIMIT 1',date);return r?{...r,currentStage:r.current_stage,answers:JSON.parse(r.answers),completedStages:JSON.parse(r.completed_stages),skippedStages:JSON.parse(r.skipped_stages),startedAt:r.started_at,updatedAt:r.updated_at,completedAt:r.completed_at}:null}
export async function saveGoalPlan(goalId,plan){const d=await db();await d.runAsync('INSERT INTO goal_plans(goal_id,plan,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(goal_id) DO UPDATE SET plan=excluded.plan,updated_at=CURRENT_TIMESTAMP',[String(goalId),JSON.stringify(plan)]);return plan}
export async function getGoalPlan(goalId,title=''){const d=await db(),fallback={dreamStatement:title,why:'',currentSituation:'',resources:'',milestones:[],monthlyObjective:'',weeklyAction:'',dailyAction:'',reflection:''};await d.runAsync('INSERT OR IGNORE INTO goal_plans(goal_id,plan,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)',String(goalId),JSON.stringify(fallback));const row=await d.getFirstAsync('SELECT plan FROM goal_plans WHERE goal_id=?',String(goalId));return row?JSON.parse(row.plan):fallback}
export async function saveRoutinePreferences(preferences){const d=await db();await d.runAsync('INSERT INTO routine_preferences(id,paused,duration,updated_at) VALUES(1,?,?,CURRENT_TIMESTAMP) ON CONFLICT(id) DO UPDATE SET paused=excluded.paused,duration=excluded.duration,updated_at=CURRENT_TIMESTAMP',[preferences.paused?1:0,preferences.duration||5])}
const FLOWERS=[{id:'rose',name:'Rose',emoji:'🌹',points:0},{id:'daisy',name:'Daisy',emoji:'🌼',points:10},{id:'tulip',name:'Tulip',emoji:'🌷',points:25},{id:'sunflower',name:'Sunflower',emoji:'🌻',points:45},{id:'lotus',name:'Lotus',emoji:'🪷',points:70},{id:'cherry-blossom',name:'Cherry blossom',emoji:'🌸',points:100}];
const PLAY_CHALLENGES=['thought-flip','find-your-bloom','gratitude-garden','would-you-rather','focus-sprint','affirmation-scramble','dream-match','calm-corner'];
function localDate(date=new Date()){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`}
export function getDailyBloomChallenge(date=localDate()){const index=Math.floor(new Date(`${date}T12:00:00`).getTime()/86400000)%PLAY_CHALLENGES.length;return {date,gameId:PLAY_CHALLENGES[((index%PLAY_CHALLENGES.length)+PLAY_CHALLENGES.length)%PLAY_CHALLENGES.length]}}
export async function getBloomPlayState(){const d=await db(),state=await d.getFirstAsync('SELECT points,preferences FROM bloom_play_state WHERE id=1'),history=await d.getAllAsync('SELECT id,game_id AS gameId,played_at AS playedAt,completed,score,duration_seconds AS durationSeconds,details FROM bloom_game_history ORDER BY played_at DESC LIMIT 60'),highScores=await d.getAllAsync("SELECT game_id AS gameId,MAX(score) AS score FROM bloom_game_history WHERE completed=1 AND game_id NOT LIKE 'daily:%' GROUP BY game_id"),flowers=await d.getAllAsync('SELECT flower_id AS flowerId,unlocked_at AS unlockedAt,source FROM bloom_flowers ORDER BY unlocked_at'),gardenEntries=await d.getAllAsync('SELECT id,date,prompt,entry,flower_id AS flowerId,created_at AS createdAt FROM bloom_garden_entries ORDER BY created_at DESC');const challenge=getDailyBloomChallenge();return {points:state?.points||0,preferences:state?JSON.parse(state.preferences):{memoryDifficulty:'easy',focusDuration:60},history:history.map(x=>({...x,completed:!!x.completed,details:JSON.parse(x.details)})),highScores:Object.fromEntries(highScores.map(x=>[x.gameId,x.score])),flowers:flowers.map(x=>({...FLOWERS.find(f=>f.id===x.flowerId),...x})),gardenEntries,dailyChallenge:{...challenge,completed:!!(await d.getFirstAsync('SELECT id FROM bloom_game_history WHERE game_id=? AND completed=1',[`daily:${challenge.gameId}:${challenge.date}`]))},flowerCatalog:FLOWERS}}
async function unlockFlowers(d,points,source='game'){for(const f of FLOWERS)if(points>=f.points)await d.runAsync('INSERT OR IGNORE INTO bloom_flowers(flower_id,unlocked_at,source) VALUES(?,?,?)',f.id,new Date().toISOString(),source)}
export async function completeBloomGame({gameId,score=0,durationSeconds=0,details={},isDaily=false}){const d=await db(),now=new Date().toISOString(),key=`${now}-${Math.random().toString(36).slice(2,8)}`;let reward=5,dailyReward=0;const profile=await d.getFirstAsync("SELECT value FROM app_settings WHERE key='localProfile'");let ownerUid=null;try{const parsed=JSON.parse(profile?.value||'{}');if(parsed.mode==='google')ownerUid=parsed.authUid||null}catch{}await d.withTransactionAsync(async()=>{const row=await d.getFirstAsync('SELECT points FROM bloom_play_state WHERE id=1');let points=row?.points||0;if(isDaily){const challenge=getDailyBloomChallenge(),marker=`daily:${gameId}:${challenge.date}`;if(challenge.gameId===gameId&&!await d.getFirstAsync('SELECT id FROM bloom_game_history WHERE game_id=? AND completed=1',[marker])){dailyReward=10;reward+=dailyReward}await d.runAsync('INSERT OR IGNORE INTO bloom_game_history(id,game_id,played_at,completed,score,duration_seconds,details) VALUES(?,?,?,?,?,?,?)',[`${key}-daily`,marker,now,1,score,durationSeconds,JSON.stringify({challengeDate:challenge.date})])}points+=reward;await d.runAsync('UPDATE bloom_play_state SET points=? WHERE id=1',points);await d.runAsync('INSERT INTO bloom_game_history(id,game_id,played_at,completed,score,duration_seconds,details,owner_uid) VALUES(?,?,?,?,?,?,?,?)',[key,gameId,now,1,score,durationSeconds,JSON.stringify(details),ownerUid]);await d.runAsync('INSERT OR IGNORE INTO sync_outbox(id,kind,payload,created_at,owner_uid) VALUES(?,?,?,?,?)',[key,'gameSession',JSON.stringify({sessionId:key,gameId:String(gameId).slice(0,50),score:Math.max(0,Math.min(100000,Number(score)||0)),durationSeconds:Math.max(0,Math.min(86400,Number(durationSeconds)||0)),playedAt:now}),now,ownerUid]);await unlockFlowers(d,points)});return {id:key,reward,dailyReward,points:(await d.getFirstAsync('SELECT points FROM bloom_play_state WHERE id=1')).points,details}}
export async function saveBloomGameProgress({gameId,score=0,durationSeconds=0,details={}}){const d=await db(),now=new Date().toISOString();await d.runAsync('INSERT INTO bloom_game_history(id,game_id,played_at,completed,score,duration_seconds,details) VALUES(?,?,?,?,?,?,?)',[`${now}-${Math.random().toString(36).slice(2,8)}`,gameId,now,0,score,durationSeconds,JSON.stringify(details)])}
export async function saveBloomGardenEntry({prompt,entry,flowerId='daisy'}){const d=await db(),date=localDate(),id=`garden-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,now=new Date().toISOString();const profile=await d.getFirstAsync("SELECT value FROM app_settings WHERE key='localProfile'");let ownerUid=null;try{const parsed=JSON.parse(profile?.value||'{}');if(parsed.mode==='google')ownerUid=parsed.authUid||null}catch{}await d.withTransactionAsync(async()=>{await d.runAsync('INSERT INTO bloom_garden_entries(id,date,prompt,entry,flower_id,created_at) VALUES(?,?,?,?,?,?)',[id,date,prompt,entry,flowerId,now]);await d.runAsync('INSERT OR IGNORE INTO bloom_flowers(flower_id,unlocked_at,source) VALUES(?,?,?)',flowerId,now,'gratitude-garden');await d.runAsync('INSERT OR IGNORE INTO sync_outbox(id,kind,payload,created_at,owner_uid) VALUES(?,?,?,?,?)',[`gardenSync_${id}`,'gardenFlower',JSON.stringify({gardenEntryId:id,flowerId,date}),now,ownerUid])});return id}
export async function saveBloomPlayPreferences(patch){const d=await db(),row=await d.getFirstAsync('SELECT preferences FROM bloom_play_state WHERE id=1'),preferences={...(row?JSON.parse(row.preferences):{}),...patch};await d.runAsync('UPDATE bloom_play_state SET preferences=? WHERE id=1',JSON.stringify(preferences));return preferences}
export async function mergeCloudGameProgress({uid,points=0,flowers=[],sessions=[],gardenCount=0}){const d=await db();await d.withTransactionAsync(async()=>{await d.runAsync('UPDATE bloom_play_state SET points=MAX(points,?) WHERE id=1',Math.max(0,Number(points)||0));await d.runAsync("INSERT INTO app_settings(key,value) VALUES('cloudGardenFlowerCount',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",JSON.stringify(Math.max(0,Number(gardenCount)||0)));for(const flower of flowers)if(flower?.flowerId)await d.runAsync('INSERT OR IGNORE INTO bloom_flowers(flower_id,unlocked_at,source) VALUES(?,?,?)',[flower.flowerId,flower.unlockedAt||new Date().toISOString(),'cloud']);for(const item of sessions){if(!item?.id||!item.gameId)continue;const id=`cloud_${String(item.id).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,100)}`,playedAt=item.playedAt||new Date().toISOString();await d.runAsync('INSERT OR IGNORE INTO bloom_game_history(id,game_id,played_at,completed,score,duration_seconds,details,owner_uid) VALUES(?,?,?,?,?,?,?,?)',[id,item.gameId,playedAt,1,Math.max(0,Number(item.score)||0),Math.max(0,Number(item.durationSeconds)||0),JSON.stringify({syncedFromCloud:true,pointsAwarded:item.pointsAwarded||0}),uid])}})}
export async function getRoutineConsistency(){const d=await db(),date=today(),now=new Date(),weekStart=new Date(now);weekStart.setDate(now.getDate()-((now.getDay()+6)%7));const format=x=>`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`,week=format(weekStart),month=date.slice(0,8)+'01';const w=await d.getFirstAsync('SELECT COUNT(DISTINCT date) AS days FROM routine_checks WHERE checked=1 AND date>=? AND date<=?',[week,date]);const m=await d.getFirstAsync('SELECT COUNT(DISTINCT date) AS days FROM routine_checks WHERE checked=1 AND date>=? AND date<=?',[month,date]);const last=await d.getFirstAsync('SELECT MAX(date) AS date FROM routine_checks WHERE checked=1');return {weekDays:w?.days||0,monthDays:m?.days||0,weekStart:week,monthStart:month,lastPracticeDate:last?.date||null}}
function stable(value){if(Array.isArray(value))return `[${value.map(stable).join(',')}]`;if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;return JSON.stringify(value)}
export async function importSnapshot(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('The selected file is not a journal backup.');
  if(!TYPES.some(k=>Array.isArray(raw[k])))throw Error('This backup has no supported journal collections.');
  for(const k of TYPES)if(raw[k]!==undefined&&!Array.isArray(raw[k]))throw Error(`The ${k} section must be a list.`);
  const fingerprint=await digest(stable(raw)),d=await db();
  if(await d.getFirstAsync('SELECT fingerprint FROM import_log WHERE fingerprint=?',fingerprint))return {duplicate:true,added:0,skipped:countEntries(raw)};
  const summary={added:0,skipped:0};
  await d.withTransactionAsync(async()=>{
    for(const type of TYPES){for(const source of raw[type]||[]){
      if(!source||typeof source!=='object'||Array.isArray(source)){summary.skipped++;continue}
      let item={...source,id:String(source.id??`${type}-${source.date||'undated'}-${summary.added}`),date:String(source.date||today())};
      if(type==='vision'&&item.url?.startsWith('data:'))item.url=await saveDataImage(item.url,item.id);
      let existing=await d.getFirstAsync('SELECT data FROM entries WHERE type=? AND id=?',type,item.id);
      if(existing){if(stable(JSON.parse(existing.data))===stable(item)){summary.skipped++;continue}item.id=`${item.id}-import-${fingerprint.slice(0,8)}`;existing=await d.getFirstAsync('SELECT data FROM entries WHERE type=? AND id=?',type,item.id);if(existing){summary.skipped++;continue}}
      const json=JSON.stringify(item),search=[item.title,item.text,item.caption,item.category,item.description].filter(Boolean).join(' ').toLowerCase();
      await d.runAsync('INSERT INTO entries(type,id,data,date,search_text) VALUES(?,?,?,?,?)',type,item.id,item.date,json,search);summary.added++;
      if(type==='goals')await d.runAsync('INSERT OR IGNORE INTO goal_plans(goal_id,plan,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)',item.id,JSON.stringify(raw.goalPlans?.[item.id]||{dreamStatement:item.title||'',why:'',currentSituation:'',resources:'',milestones:[],monthlyObjective:'',weeklyAction:'',dailyAction:'',reflection:''}));
    }}
    if(Array.isArray(raw.boards))await d.runAsync('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING','boards',JSON.stringify(raw.boards));
    for(const key of ['intention'])if(typeof raw[key]==='string')await d.runAsync('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING',key,JSON.stringify(raw[key]));
    if(raw.method&&typeof raw.method==='object'&&raw.method.date)await d.runAsync('INSERT OR IGNORE INTO methods(date,data) VALUES(?,?)',raw.method.date,JSON.stringify(raw.method));
    if(Array.isArray(raw.methodHistory))for(const method of raw.methodHistory)if(method?.date)await d.runAsync('INSERT OR IGNORE INTO methods(date,data) VALUES(?,?)',method.date,JSON.stringify(method));
    if(raw.routines&&typeof raw.routines==='object')for(const [combined,value] of Object.entries(raw.routines)){const date=combined.slice(0,10),key=combined.slice(10);if(/^\d{4}-\d{2}-\d{2}$/.test(date))await d.runAsync('INSERT OR IGNORE INTO routine_checks(date,task_key,checked) VALUES(?,?,?)',[date,key,value?1:0])}
    if(raw.checks&&typeof raw.checks==='object')for(const [text,date] of Object.entries(raw.checks))if(typeof date==='string'&&date)await d.runAsync('INSERT OR IGNORE INTO affirmation_checks(text,date) VALUES(?,?)',[text,date]);
    if(raw.routinePreferences&&typeof raw.routinePreferences==='object')await d.runAsync('INSERT OR IGNORE INTO routine_preferences(id,paused,duration,updated_at) VALUES(1,?,?,CURRENT_TIMESTAMP)',raw.routinePreferences.paused?1:0,raw.routinePreferences.duration||5);
    if(raw.goalPlans&&typeof raw.goalPlans==='object')for(const [goalId,plan] of Object.entries(raw.goalPlans))await d.runAsync('INSERT OR IGNORE INTO goal_plans(goal_id,plan,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)',goalId,JSON.stringify(plan));
    if(Array.isArray(raw.moodCheckins))for(const mood of raw.moodCheckins)if(mood?.id&&mood.date&&mood.mood)await d.runAsync('INSERT OR IGNORE INTO moods(id,date,mood,note,created_at) VALUES(?,?,?,?,?)',mood.id,mood.date,mood.mood,mood.note||'',mood.createdAt||new Date().toISOString());
    if(Array.isArray(raw.bloomJourney))for(const journey of raw.bloomJourney)if(journey?.id&&journey.date)await d.runAsync('INSERT OR IGNORE INTO journey_sessions(id,date,duration,current_stage,answers,completed_stages,skipped_stages,status,started_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[journey.id,journey.date,journey.duration||5,journey.currentStage||0,JSON.stringify(journey.answers||{}),JSON.stringify(journey.completedStages||[]),JSON.stringify(journey.skippedStages||[]),journey.status||'in_progress',journey.startedAt||new Date().toISOString(),journey.updatedAt||new Date().toISOString(),journey.completedAt||null]);
    if(raw.bloomPlay?.preferences)await d.runAsync('UPDATE bloom_play_state SET preferences=? WHERE id=1',JSON.stringify(raw.bloomPlay.preferences));
    if(raw.bloomPlay&&Number.isFinite(raw.bloomPlay.points))await d.runAsync('UPDATE bloom_play_state SET points=MAX(points,?) WHERE id=1',Math.max(0,raw.bloomPlay.points));
    if(Array.isArray(raw.bloomPlay?.flowers))for(const flower of raw.bloomPlay.flowers)if(flower?.flowerId)await d.runAsync('INSERT OR IGNORE INTO bloom_flowers(flower_id,unlocked_at,source) VALUES(?,?,?)',[flower.flowerId,flower.unlockedAt||new Date().toISOString(),flower.source||'import']);
    if(Array.isArray(raw.bloomPlay?.gardenEntries))for(const entry of raw.bloomPlay.gardenEntries)if(entry?.id&&entry.date&&entry.prompt&&entry.entry&&entry.flowerId)await d.runAsync('INSERT OR IGNORE INTO bloom_garden_entries(id,date,prompt,entry,flower_id,created_at) VALUES(?,?,?,?,?,?)',[entry.id,entry.date,entry.prompt,entry.entry,entry.flowerId,entry.createdAt||new Date().toISOString()]);
    if(Array.isArray(raw.bloomPlay?.history))for(const game of raw.bloomPlay.history)if(game?.id&&game.gameId&&game.playedAt)await d.runAsync('INSERT OR IGNORE INTO bloom_game_history(id,game_id,played_at,completed,score,duration_seconds,details) VALUES(?,?,?,?,?,?,?)',[game.id,game.gameId,game.playedAt,game.completed?1:0,game.score||0,game.durationSeconds||0,JSON.stringify(game.details||{})]);
    await d.runAsync('INSERT INTO import_log(fingerprint,imported_at,summary) VALUES(?,CURRENT_TIMESTAMP,?)',[fingerprint,JSON.stringify(summary)]);
  });return {...summary,duplicate:false};
}
function countEntries(raw){return TYPES.reduce((n,k)=>n+(Array.isArray(raw[k])?raw[k].length:0),0)}
async function digest(text){return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,text)}
export async function getMethodHistory(){const d=await db(),rows=await d.getAllAsync('SELECT data FROM methods ORDER BY date DESC');return rows.map(x=>JSON.parse(x.data))}
export async function exportSnapshot(){
  const d=await db(),state=await getSnapshot(),methods=await d.getAllAsync('SELECT data FROM methods ORDER BY date');
  const vision=await Promise.all(state.vision.map(async item=>{const path=item.url||'';if(!path.startsWith(`${FileSystem.documentDirectory}vision/`))return item;try{const extension=path.split('.').pop().toLowerCase(),mime=extension==='png'?'image/png':extension==='webp'?'image/webp':'image/jpeg',base64=await FileSystem.readAsStringAsync(path,{encoding:FileSystem.EncodingType.Base64});return {...item,url:`data:${mime};base64,${base64}`}}catch{return item}}));
  return {...state,vision,methodHistory:methods.map(x=>JSON.parse(x.data)),exportedAt:new Date().toISOString(),format:'manifestly-journal-v3'};
}
export async function clearDatabase(){const d=await db();await d.withTransactionAsync(async()=>{for(const table of ['entries','app_settings','methods','routine_checks','affirmation_checks','import_log','music_state','moods','journey_sessions','goal_plans','bloom_game_history','bloom_flowers','bloom_garden_entries','sync_outbox'])await d.runAsync(`DELETE FROM ${table}`);await d.runAsync('UPDATE routine_preferences SET paused=0,duration=5,updated_at=CURRENT_TIMESTAMP WHERE id=1');await d.runAsync('UPDATE bloom_play_state SET points=0,preferences=? WHERE id=1',JSON.stringify({memoryDifficulty:'easy',focusDuration:60}))});await FileSystem.deleteAsync(`${FileSystem.documentDirectory}vision/`,{idempotent:true})}
export async function getMusicState(){const d=await db(),favorites=await d.getAllAsync("SELECT track_id FROM music_state WHERE kind='favorite'"),recent=await d.getAllAsync("SELECT track_id FROM music_state WHERE kind='recent' ORDER BY used_at DESC LIMIT 30");return {favorites:favorites.map(x=>x.track_id),recent:recent.map(x=>x.track_id)}}
export async function toggleFavorite(id){const d=await db(),row=await d.getFirstAsync("SELECT track_id FROM music_state WHERE kind='favorite' AND track_id=?",id);if(row)await d.runAsync("DELETE FROM music_state WHERE kind='favorite' AND track_id=?",id);else await d.runAsync("INSERT OR IGNORE INTO music_state(kind,track_id,used_at) VALUES('favorite',?,CURRENT_TIMESTAMP)",id)}
export async function recordMusicOpen(id){const d=await db();await d.runAsync("INSERT INTO music_state(kind,track_id,used_at) VALUES('recent',?,CURRENT_TIMESTAMP) ON CONFLICT(kind,track_id) DO UPDATE SET used_at=CURRENT_TIMESTAMP",id)}
