// Real-browser test of the website in guest mode. Run: node tests/e2e/web-features.e2e.mjs [screenshotDir]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withBrowser, reporter } from './web-harness.mjs';

const shots = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'mb-shots-'));
fs.mkdirSync(shots, { recursive: true });
const { check, done } = reporter();

const failed = await withBrowser(async b => {
  await b.viewport(1366, 900);
  const permissionSet = await b.send('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'prompt', origin: b.base.replace(/\/$/, '') });
  await b.open(); await b.eval('localStorage.clear()'); await b.open();
  check('fresh visit shows welcome', await b.eval(`page==='welcome'`));

  // First launch: invitation to allow notifications
  check('browser has not been asked about notifications yet', !permissionSet.error && await b.eval(`notificationPermission()`) === 'default', permissionSet.error?.message);
  check('first launch invites the user to allow notifications', await b.eval(`document.querySelector('dialog.notify-dialog')?.open===true&&document.querySelector('#notifyTitle').textContent==='Allow notifications to get reminders from the universe'`));
  await b.eval(`document.querySelector('.notify-dialog [data-later]').click()`); await b.sleep(200);
  check('Not now closes it and is remembered', await b.eval(`!document.querySelector('dialog.notify-dialog')&&readNotifyInvite().count===1`));
  await b.open();
  check('it is not shown again on the next launch', await b.eval(`!document.querySelector('dialog.notify-dialog')`));
  check('it asks again only after 7 days, at most 3 times', await b.eval(`!shouldInviteNotifications()&&shouldInviteNotifications(Date.now()+7*864e5+1000)&&(localStorage.setItem(NOTIFY_INVITE_KEY,JSON.stringify({askedAt:'2020-01-01T00:00:00Z',count:3})),!shouldInviteNotifications())`));
  await b.eval(`localStorage.removeItem(NOTIFY_INVITE_KEY);window.__asked=0;Notification.requestPermission=async()=>{__asked++;return 'default'};maybeInviteNotifications()`); await b.sleep(100);
  await b.eval(`document.querySelector('.notify-dialog [data-allow]').click()`); await b.sleep(300);
  check('Allow opens the real permission prompt', await b.eval(`__asked===1&&!document.querySelector('dialog.notify-dialog')`));
  await b.eval(`document.querySelector('#welcomeName').value='Ana María';continueAsGuest()`); await b.sleep(400);
  check('guest reaches home', await b.eval(`page==='home'`));
  check('shared insights module loaded', await b.eval(`Array.isArray(window.BloomInsights?.MOODS)`));

  // Reminders & alarms
  await b.eval(`setPage('settings')`); await b.sleep(300);
  check('settings links to reminders', await b.eval(`[...document.querySelectorAll('#content button')].some(x=>x.textContent==='Open reminders')`));
  await b.eval(`state.reminder={enabled:true,time:'07:30',lastShown:''};state.reminders=null;remindersState()`);
  check('earlier single reminder is carried over', await b.eval(`state.reminder===undefined&&state.reminders.personal.length===1&&state.reminders.personal[0].time==='07:30'&&state.reminders.personal[0].kind==='journaling'`));
  await b.eval(`state.reminders=null;save();setPage('reminders')`); await b.sleep(300);
  check('angel-number times are on by default', await b.eval(`document.querySelectorAll('.angel-tile').length===3&&Object.values(remindersState().angel).every(Boolean)`));
  await b.eval(`document.querySelector('.page-title').parentElement.querySelector('button.primary').click()`); await b.sleep(200);
  check('adding a reminder greets the user by name', await b.eval(`document.querySelector('.reminder-preview').textContent.includes("Hi Ana María, it's your manifestation time")`), await b.eval(`document.querySelector('.reminder-preview')?.textContent`));
  await b.eval(`(()=>{const s=document.querySelector('.reminder-kind');s.value='journaling';s.dispatchEvent(new Event('change'))})()`); await b.sleep(150);
  await b.eval(`(()=>{const t=document.querySelector('.reminder-time');t.value='21:30';t.dispatchEvent(new Event('change'))})()`); await b.sleep(150);
  check('reminder type and time can be changed', await b.eval(`state.reminders.personal[0].kind==='journaling'&&state.reminders.personal[0].time==='21:30'&&document.querySelector('.reminder-preview').textContent.includes("it's your journaling time")`));
  await b.eval(`(()=>{const s=document.querySelector('.reminder-kind');s.value='custom';s.dispatchEvent(new Event('change'))})()`); await b.sleep(150);
  await b.eval(`(()=>{const t=document.querySelector('.reminder-row input[type=text]');t.value='  time to <b>shine</b>  ';t.dispatchEvent(new Event('change'))})()`); await b.sleep(150);
  check('own words are shown as text, not HTML', await b.eval(`!document.querySelector('.reminder-preview b')&&document.querySelector('.reminder-preview').textContent.includes('Hi Ana María, time to <b>shine</b>')`));
  check('reminders are saved on the device', await b.eval(`JSON.parse(localStorage.getItem('manifestly-v2')).reminders.personal[0].time==='21:30'`));
  const angelDue = await b.eval(`dueReminders(new Date(2026,11,18,11,12)).map(x=>x.key+'|'+x.body)`);
  check('11:11 AM affirmation is due at 11:11', angelDue.length === 1 && angelDue[0].startsWith('angel-11:11@2026-12-18|') && await b.eval(`GOOD_VIBES.includes(${JSON.stringify(angelDue[0].split('|')[1])})`), angelDue.join());
  check('3:33 PM and 11:11 PM affirmations are due at their times', await b.eval(`dueReminders(new Date(2026,11,18,15,33)).some(x=>x.key.startsWith('angel-15:33'))&&dueReminders(new Date(2026,11,18,23,11)).some(x=>x.key.startsWith('angel-23:11'))`));
  check('nothing is due a few minutes later', await b.eval(`dueReminders(new Date(2026,11,18,11,15)).length===0`));
  check('the three daily affirmations are different', await b.eval(`new Set([0,1,2].map(i=>affirmationFor('2026-12-18',i))).size===3&&affirmationFor('2026-12-18',0)!==affirmationFor('2026-12-19',0)`));
  await b.eval(`document.querySelector('#toast').textContent='';checkReminders(new Date(2026,11,18,11,11))`); await b.sleep(200);
  check('an affirmation appears at 11:11', await b.eval(`GOOD_VIBES.includes(document.querySelector('#toast').textContent)&&state.reminders.fired['angel-11:11@2026-12-18']===true`));
  check('it is not repeated the same day', await b.eval(`checkReminders(new Date(2026,11,18,11,12)).length===0`));
  await b.eval(`toggleAngelTime('15:33',false)`); await b.sleep(150);
  check('an angel time can be switched off', await b.eval(`state.reminders.angel['15:33']===false&&dueReminders(new Date(2026,11,18,15,33)).length===0&&document.querySelectorAll('.angel-tile.off').length===1`));
  await b.eval(`(()=>{const s=document.querySelector('.reminder-kind');s.value='manifestation';s.dispatchEvent(new Event('change'))})()`); await b.sleep(150);
  check('personal reminder is due at its time', await b.eval(`dueReminders(new Date(2026,11,18,21,31)).some(x=>x.body==="Hi Ana María, it's your manifestation time ✨"&&x.page==='369')`));

  // Alarm with the user's own music
  const wav = path.join(os.tmpdir(), `mb-alarm-${Date.now()}.wav`);
  { const rate = 8000, n = rate / 2, buf = Buffer.alloc(44 + n); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate, 28); buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34); buf.write('data', 36); buf.writeUInt32LE(n, 40); for (let i = 0; i < n; i++) buf[44 + i] = 128 + Math.round(60 * Math.sin(i / 4)); fs.writeFileSync(wav, buf); }
  await b.setFile('input[type=file][onchange^="chooseAlarmSound"]', wav); await b.sleep(800);
  check('alarm music is saved on the device', await b.eval(`(async()=>state.reminders.sound?.name.startsWith('mb-alarm-')&&!!(await MediaStore.get('sound-alarm'))&&document.querySelector('.sound-name').textContent.includes('mb-alarm-'))()`));
  await b.eval(`MediaStore.put('img-test-1',new Blob(['x'],{type:'image/png'}))`);
  await b.eval(`clearAllImages()`);
  check('clearing images keeps the alarm music', await b.eval(`(async()=>!!(await MediaStore.get('sound-alarm'))&&!(await MediaStore.get('img-test-1')))()`));
  await b.eval(`updateReminder(state.reminders.personal[0].id,'alarm',true)`); await b.sleep(150);
  await b.eval(`checkReminders(new Date(2026,11,18,21,30))`); await b.sleep(800);
  check('alarm reminder opens the alarm with the message', await b.eval(`document.querySelector('dialog.alarm-dialog')?.open===true&&document.querySelector('.alarm-dialog h3').textContent.includes('Hi Ana María')&&document.querySelector('.alarm-time').textContent==='9:30 PM'`));
  check('alarm uses the chosen music', await b.eval(`!!alarmAudio&&alarmAudio.src.startsWith('blob:')&&alarmAudio.loop===true`));
  await b.eval(`document.querySelector('.alarm-dialog [data-stop]').click()`); await b.sleep(200);
  check('Stop silences and closes the alarm', await b.eval(`!document.querySelector('dialog.alarm-dialog')&&alarmAudio===null`));
  await b.eval(`removeAlarmSound()`); await b.sleep(300);
  check('alarm music can be removed', await b.eval(`(async()=>state.reminders.sound===null&&!(await MediaStore.get('sound-alarm')))()`));
  fs.rmSync(wav, { force: true });

  // Phone calendar file
  const cal = await b.eval(`buildReminderCalendar(new Date(2026,11,18,9,0))`);
  const unfolded = cal.replace(/\r\n /g, '');
  check('calendar file has the personal reminder daily at its time', /BEGIN:VCALENDAR/.test(cal) && /DTSTART:20261218T213000\r\nDURATION:PT5M\r\nRRULE:FREQ=DAILY\r\nSUMMARY:Hi Ana María\\, it's your manifestation time ✨/.test(unfolded));
  check('calendar has 7 weekday affirmations for each switched-on time', (unfolded.match(/RRULE:FREQ=WEEKLY;BYDAY=/g) || []).length === 14 && (unfolded.match(/T111100/g) || []).length === 7 && (unfolded.match(/T231100/g) || []).length === 7 && !/T153300/.test(unfolded));
  const summaries = [...unfolded.matchAll(/SUMMARY:11:11 ✦ ([^\r]*)/g)].map(m => m[1]);
  check('weekday affirmations are all different', summaries.length === 14 && new Set(summaries).size === 14);
  check('every event alerts at its exact time', (unfolded.match(/TRIGGER:PT0S/g) || []).length === 15);
  check('calendar lines are folded to the iCalendar limit', cal.split('\r\n').every(l => Buffer.byteLength(l) <= 75) && cal.endsWith('\r\n'));
  await b.eval(`toggleAngelTime('15:33',true);state.reminders=null;save();render()`);

  // Notifications when the app is closed (push)
  await b.send('Browser.setPermission', { permission: { name: 'notifications' }, setting: 'granted', origin: b.base.replace(/\/$/, '') });
  await b.eval(`setPage('reminders')`); await b.sleep(300);
  check('without a server, the page points to the phone calendar for closed-app reminders', await b.eval(`pushStatus.state==='unconfigured'||(syncReminderSchedule().then(()=>pushStatus.state==='unconfigured'))`) && await b.eval(`(render(),document.querySelector('.reminder-status .tiny').textContent.includes('add them to your phone calendar')&&[...document.querySelectorAll('.card h3')].some(h=>h.textContent==='Get reminders when the app is closed'))`));
  await b.send('ServiceWorker.enable'); await b.sleep(800);
  const registrationId = b.events.filter(e => e.method === 'ServiceWorker.workerRegistrationUpdated').flatMap(e => e.params.registrations).find(r => r.scopeURL === b.base && !r.isDeleted)?.registrationId;
  check('service worker is registered for push', Boolean(registrationId));
  await b.eval(`(async()=>{const d=new Date(),t=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');const r=remindersState();r.personal=[{id:'rem-push',kind:'gratitude',label:'',time:t,enabled:true,alarm:false}];r.fired={};save();await MediaStore.delete('reminder-shown');await writeReminderMirror()})()`);
  check('reminder settings are saved where the service worker can read them', await b.eval(`MediaStore.get('reminder-config').then(c=>c.name==='Ana María'&&c.personal[0].id==='rem-push'&&c.angel['11:11']===true)`));
  const deliverPush = () => b.send('ServiceWorker.deliverPushMessage', { origin: b.base.replace(/\/$/, ''), registrationId, data: '' });
  await b.eval(`document.querySelector('#toast').textContent=''`);
  await deliverPush(); await b.sleep(1200);
  check('a push while the app is open shows the reminder in the app', await b.eval(`document.querySelector('#toast').textContent.includes("Hi Ana María, it's your gratitude time")&&state.reminders.fired['rem-push@'+today()]===true`), await b.eval(`document.querySelector('#toast').textContent`));
  check('the service worker is told it was shown', await b.eval(`MediaStore.get('reminder-shown').then(s=>s['rem-push@'+today()]===true)`));
  // Close the app, then push: the service worker itself must handle it.
  await b.eval(`(async()=>{state.reminders.fired={};save();await MediaStore.delete('reminder-shown')})()`);
  await b.send('Page.navigate', { url: 'about:blank' }); await b.sleep(1500);
  const sentAt = Date.now();
  await deliverPush(); await b.sleep(2000);
  await b.open('privacy.html'); // same site, without the app, so nothing else marks reminders as shown
  const shownByWorker = await b.eval(`new Promise(res=>{const q=indexedDB.open('manifestly-media');q.onsuccess=()=>{const g=q.result.transaction('images').objectStore('images').get('reminder-shown');g.onsuccess=()=>res(g.result||{})}})`);
  const todayKey = await b.eval(`(()=>{const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})()`);
  check('with the app closed, the service worker shows the due reminder', shownByWorker[`rem-push@${todayKey}`] === true && shownByWorker.__last >= sentAt, JSON.stringify(shownByWorker));
  await b.open(); await b.sleep(500);
  await b.eval(`(async()=>{state.reminders=null;save();await MediaStore.delete('reminder-shown');await writeReminderMirror();render()})()`);

  // Mood & reflection
  await b.eval(`setPage('mood')`); await b.sleep(300);
  check('mood page renders all mood options', await b.eval(`document.querySelectorAll('.mood-chip').length===BloomInsights.MOODS.length`));
  await b.eval('saveMoodCheckin()');
  check('saving without a mood is rejected', await b.eval(`/Choose/.test(document.querySelector('#moodError').textContent)&&state.moodCheckins.length===0`));
  await b.eval(`document.querySelector('#moodNote').value='Draft kept';pickMood('Hopeful')`);
  check('choosing a mood keeps the typed note', await b.eval(`document.querySelector('#moodNote').value==='Draft kept'&&document.querySelector('.mood-chip.active').textContent==='Hopeful'`));
  await b.eval(`document.querySelector('#moodNote').value='<img src=x onerror=alert(1)>';saveMoodCheckin()`); await b.sleep(200);
  check('check-in saved to local storage', await b.eval(`JSON.parse(localStorage.getItem('manifestly-v2')).moodCheckins.length===1`));
  check('note is shown as text, not HTML', await b.eval(`!document.querySelector('#content img[src="x"]')&&document.querySelector('#content').textContent.includes('<img src=x')`));
  await b.screenshot(path.join(shots, 'desktop-mood.png'));

  // Insights & monthly report
  await b.eval(`state.scripts.push({title:'Old',text:'x',date:'2026-01-10'});state.goals.push({title:'Run',date:today(),status:'Not Started',progress:0});save();setPage('insights')`); await b.sleep(300);
  check('insights show a 1-day current streak', await b.eval(`document.querySelector('#content').textContent.includes('1 day')`));
  check('report defaults to the current month', await b.eval(`document.querySelector('#reportMonth').value===today().slice(0,7)`));
  check('older active month is selectable', await b.eval(`[...document.querySelectorAll('#reportMonth option')].some(o=>o.value==='2026-01')`));
  await b.eval(`reportMonth='2026-01';render()`);
  check('switching month updates the report', await b.eval(`document.querySelector('#monthlyReport h3').textContent==='January 2026'`));
  await b.eval(`reportMonth=today().slice(0,7);render()`);
  await b.screenshot(path.join(shots, 'desktop-insights.png'));

  // Export, then import an Android-style export (with de-duplication)
  const exported = JSON.parse(await b.eval(`new Promise(r=>{const o=URL.createObjectURL;URL.createObjectURL=blob=>{blob.text().then(r);URL.createObjectURL=o;return o(blob)};downloadJournal()})`));
  check('export contains mood check-ins and journal', exported.moodCheckins?.length === 1 && exported.scripts?.length === 1);
  const importFile = path.join(os.tmpdir(), `mb-import-${Date.now()}.json`);
  fs.writeFileSync(importFile, JSON.stringify({
    scripts: [{ id: 's-phone-1', title: 'From phone', text: 'hello', date: '2026-12-01' }],
    gratitude: [{ id: 'g1', title: 'Tea', text: 'warm tea', date: '2026-12-02' }],
    vision: [{ id: 'v1', caption: 'Beach', url: 'file:///data/user/0/x.jpg', date: '2026-12-02' }],
    moodCheckins: [{ id: 'm-phone', date: '2026-12-02', mood: 'Calm', note: 'phone note' }, { id: 'bad', mood: 'Calm' }],
  }));
  await b.eval(`setPage('settings')`); await b.sleep(300);
  await b.setFile('input[type=file][onchange^="importJournalFile"]', importFile); await b.sleep(800);
  check('import adds new records and skips phone-only image paths', await b.eval(`state.scripts.length===2&&state.gratitude.length===1&&state.vision.length===0&&state.moodCheckins.length===2`), await b.eval(`document.querySelector('#toast').textContent`));
  await b.setFile('input[type=file][onchange^="importJournalFile"]', importFile); await b.sleep(800);
  check('importing the same file again adds nothing', await b.eval(`state.scripts.length===2&&state.moodCheckins.length===2&&/Nothing new/.test(document.querySelector('#toast').textContent)`));
  fs.writeFileSync(importFile, '{not json');
  await b.setFile('input[type=file][onchange^="importJournalFile"]', importFile); await b.sleep(800);
  check('invalid file is rejected without changes', await b.eval(`state.scripts.length===2&&/could not be read/.test(document.querySelector('#toast').textContent)`));
  fs.rmSync(importFile, { force: true });

  // Selective clearing
  check('mood group listed in storage controls', await b.eval(`document.querySelector('#content').textContent.includes('Mood check-ins')`));
  await b.eval(`clearLocalGroup('moods')`); await b.sleep(200);
  check('clearing moods keeps journal entries', await b.eval(`state.moodCheckins.length===0&&state.scripts.length===2`));

  // Vision images live in IndexedDB, not localStorage
  const idbCount = `MediaStore.keys().then(k=>k.filter(x=>String(x).startsWith('img-')).length)`;
  await b.eval(`window.confirm=()=>true;setPage('vision');openForm('vision')`); await b.sleep(300);
  await b.setFile('#entryForm input[name=file]', path.resolve('icons/icon-192.png'));
  await b.eval(`document.querySelector('#entryForm [name=caption]').value='Sunrise';document.querySelector('#entryForm').requestSubmit()`); await b.sleep(1500);
  check('uploaded vision image is stored in IndexedDB', await b.eval(`(async()=>{const v=state.vision.at(-1);return v?.caption==='Sunrise'&&!!v.imageId&&!v.url&&!localStorage.getItem('manifestly-v2').includes('data:image')&&(await ${idbCount})===1})()`));
  await b.eval(`for(const u of mediaUrls.values())URL.revokeObjectURL(u);mediaUrls.clear();setPage('vision')`); await b.sleep(600);
  check('stored image is shown again from IndexedDB', await b.eval(`document.querySelector('#content img[data-media-id]')?.src.startsWith('blob:')`));
  await b.eval(`(()=>{const c=document.createElement('canvas');c.width=c.height=8;c.getContext('2d').fillRect(0,0,8,8);state.vision.push({id:'old-inline',caption:'Old inline',url:c.toDataURL('image/png'),date:today()});save()})()`);
  const moved = await b.eval(`migrateInlineImages()`);
  check('older inline images move to IndexedDB', moved === 1 && await b.eval(`(async()=>{const v=state.vision.find(x=>x.id==='old-inline');return !!v.imageId&&v.url===''&&(await ${idbCount})===2})()`));
  const exportedImages = JSON.parse(await b.eval(`new Promise(r=>{const o=URL.createObjectURL;URL.createObjectURL=blob=>{blob.text().then(r);URL.createObjectURL=o;return o(blob)};downloadJournal()})`));
  check('export embeds images so the backup is complete', exportedImages.vision?.length === 2 && exportedImages.vision.every(v => v.url?.startsWith('data:image/') && !v.imageId));
  const imageFile = path.join(os.tmpdir(), `mb-images-${Date.now()}.json`);
  fs.writeFileSync(imageFile, JSON.stringify(exportedImages));
  await b.eval(`setPage('settings')`); await b.sleep(300);
  await b.setFile('input[type=file][onchange^="importJournalFile"]', imageFile); await b.sleep(1200);
  check('re-importing a backup with images adds no duplicates', await b.eval(`(async()=>state.vision.length===2&&(await ${idbCount})===2)()`));
  await b.eval(`state.vision=state.vision.filter(v=>v.id!=='old-inline');save()`);
  await b.setFile('input[type=file][onchange^="importJournalFile"]', imageFile); await b.sleep(1500);
  check('importing a missing image restores it into IndexedDB', await b.eval(`(async()=>{const v=state.vision.find(x=>x.caption==='Old inline');return !!v?.imageId&&!v.url&&(await ${idbCount})===3})()`));
  fs.rmSync(imageFile, { force: true });
  await b.eval(`setPage('vision');removeItem('vision',state.vision.findIndex(v=>v.caption==='Sunrise'))`); await b.sleep(400);
  check('deleting a vision entry deletes its image', await b.eval(`(async()=>state.vision.length===1&&(await ${idbCount})===2)()`));
  await b.eval(`clearLocalGroup('vision')`); await b.sleep(400);
  check('clearing the vision board removes all images', await b.eval(`(async()=>state.vision.length===0&&(await ${idbCount})===0)()`));

  // Deep links (used by the app shortcuts in the manifest)
  await b.eval(`location.hash='#mood'`); await b.sleep(300);
  check('#mood link opens the mood page', await b.eval(`page==='mood'`));
  await b.eval(`location.hash='#not-a-page'`); await b.sleep(300);
  check('unknown link keeps the current page', await b.eval(`page==='mood'`));
  await b.eval(`history.replaceState(null,'',location.pathname)`);
  const manifest = await b.eval(`fetch('manifest.json').then(r=>r.json())`);
  check('manifest has PWABuilder store fields', manifest.id && manifest.scope && manifest.start_url && manifest.display === 'standalone'
    && manifest.icons.some(i => /maskable/.test(i.purpose || ''))
    && manifest.screenshots?.some(s => s.form_factor === 'wide') && manifest.screenshots?.some(s => s.form_factor !== 'wide')
    && manifest.shortcuts?.length >= 3, JSON.stringify(Object.keys(manifest)));
  const assetsOk = await b.eval(`fetch('manifest.json').then(r=>r.json()).then(m=>Promise.all([...m.icons,...m.screenshots,...m.shortcuts.flatMap(s=>s.icons||[])].map(i=>fetch(new URL(i.src,location.href)).then(r=>r.ok)))).then(a=>a.every(Boolean))`);
  check('every icon and screenshot in the manifest is served', assetsOk);

  // Every page in the navigation renders content without throwing
  await b.eval(`state.moodCheckins.push({id:'cal-1',date:today(),mood:'Calm',note:'',createdAt:new Date().toISOString()});save()`);
  const pages = await b.eval(`[...document.querySelectorAll('#nav [data-page]')].map(x=>x.dataset.page)`);
  const broken = [];
  for (const p of pages) {
    const ok = await b.eval(`(()=>{try{setPage('${p}');return document.querySelector('#content').textContent.trim().length>40}catch(e){return 'threw: '+e.message}})()`);
    if (ok !== true) broken.push(`${p}: ${ok}`);
  }
  check(`all ${pages.length} navigation pages render`, pages.length >= 15 && broken.length === 0, broken.join('; ') || pages.join(','));
  await b.eval(`setPage('calendar')`);
  check('calendar lists mood check-ins', await b.eval(`document.querySelector('#content').textContent.includes('Mood check-in: Calm')`));
  for (const file of ['privacy.html', 'delete-account.html', 'icons/icon-192.png', 'icons/icon-512.png', 'legal.css']) {
    check(`${file} is served`, await b.eval(`fetch('${file}').then(r=>r.ok)`));
  }
  check('web manifest declares installable icons', await b.eval(`fetch('manifest.json').then(r=>r.json()).then(m=>m.icons.some(i=>i.sizes==='512x512')&&m.icons.some(i=>i.sizes==='192x192'))`));
  check('footer links to privacy and deletion pages', await b.eval(`!!document.querySelector('footer a[href="privacy.html"]')&&!!document.querySelector('footer a[href="delete-account.html"]')`));
  await b.eval(`state.moodCheckins=state.moodCheckins.filter(m=>m.id!=='cal-1');save()`);

  // Layouts: no horizontal overflow on phone, tablet, laptop, desktop
  for (const [name, w, h, mobile] of [['phone', 390, 844, true], ['tablet', 820, 1180, true], ['laptop', 1280, 800, false], ['desktop', 1920, 1080, false]]) {
    await b.viewport(w, h, mobile);
    for (const p of ['home', 'mood', 'insights', 'reminders', 'settings']) {
      await b.eval(`setPage('${p}')`); await b.sleep(250);
      const overflow = await b.eval(`document.documentElement.scrollWidth-window.innerWidth`);
      check(`${name} ${w}px ${p}: no horizontal overflow`, overflow <= 1, `overflow ${overflow}px`);
      if (name === 'phone' && p !== 'settings') await b.screenshot(path.join(shots, `phone-${p}.png`));
    }
  }
  await b.viewport(1366, 900);

  // Logout regression: exit guest keeps data and clears the name
  await b.eval(`setPage('profile')`); await b.eval(`window.confirm=()=>true;exitGuestSessionWeb()`); await b.sleep(800);
  check('exit guest returns to welcome', await b.eval(`page==='welcome'`));
  await b.open();
  check('name not shown after reload', await b.eval(`page==='welcome'&&!document.body.innerText.includes('Ana María')`));
  check('journal kept after exit', await b.eval(`JSON.parse(localStorage.getItem('manifestly-v2')).scripts.length===2`));
  // Account deletion dialog (UI only: the final Firebase call is stubbed and its arguments recorded).
  await b.eval(`window.__del=[];window.ManifestlyFirebase.deleteAccount=async(pw,opts)=>{__del.push({pw,opts});return true};firebaseUiState={...firebaseUiState,user:{uid:'u1',email:'test@example.com',accountType:'email'},status:'ready'};setPage('settings')`);
  await b.eval(`void deleteCurrentAccount()`); await b.sleep(300);
  check('deletion dialog uses a masked password field', await b.eval(`document.querySelector('dialog.confirm-dialog #deletePassword')?.type==='password'`));
  await b.eval(`document.querySelector('dialog.confirm-dialog [data-cancel]').click()`); await b.sleep(200);
  check('cancel deletes nothing', await b.eval(`__del.length===0&&!document.querySelector('dialog.confirm-dialog')`));
  await b.eval(`void deleteCurrentAccount()`); await b.sleep(300);
  await b.eval(`document.querySelector('dialog.confirm-dialog button[type=submit]').click()`); await b.sleep(200);
  check('empty password is refused', await b.eval(`__del.length===0&&/password/.test(document.querySelector('dialog.confirm-dialog .form-error').textContent)`));
  await b.eval(`document.querySelector('#deletePassword').value='Secret123';document.querySelector('input[name=localData][value=keep]').checked=true;document.querySelector('dialog.confirm-dialog button[type=submit]').click()`); await b.sleep(500);
  check('keep-local choice passes retainLocalData and keeps the journal', await b.eval(`__del.length===1&&__del[0].pw==='Secret123'&&__del[0].opts.retainLocalData===true&&JSON.parse(localStorage.getItem('manifestly-v2')).scripts.length===2&&page==='welcome'`));
  await b.eval(`firebaseUiState={...firebaseUiState,user:{uid:'u1',email:'test@example.com',accountType:'google'},status:'ready'};setPage('settings');void deleteCurrentAccount()`); await b.sleep(300);
  check('Google accounts are not asked for a password', await b.eval(`!document.querySelector('#deletePassword')&&/Google will ask/.test(document.querySelector('dialog.confirm-dialog').textContent)`));
  await b.eval(`document.querySelector('input[name=localData][value=clear]').checked=true;document.querySelector('dialog.confirm-dialog button[type=submit]').click()`); await b.sleep(500);
  check('clear-local choice clears browser data after deletion', await b.eval(`__del.length===2&&__del[1].pw===null&&__del[1].opts.retainLocalData===false&&!localStorage.getItem('manifestly-v2')`));
  check('no page errors', b.errors.length === 0, b.errors.join(' | ').slice(0, 300));
  console.log(`Screenshots: ${shots}`);
  return done();
});
process.exit(failed ? 1 : 0);
