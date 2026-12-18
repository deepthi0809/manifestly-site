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
  await b.open(); await b.eval('localStorage.clear()'); await b.open();
  check('fresh visit shows welcome', await b.eval(`page==='welcome'`));
  await b.eval(`document.querySelector('#welcomeName').value='Ana María';continueAsGuest()`); await b.sleep(400);
  check('guest reaches home', await b.eval(`page==='home'`));
  check('shared insights module loaded', await b.eval(`Array.isArray(window.BloomInsights?.MOODS)`));

  // Gentle reminder: fires once when no practice yet today and time has passed.
  await b.eval(`setPage('settings')`); await b.sleep(300);
  check('reminder card on settings', await b.eval(`Boolean(document.querySelector('#reminderEnabled'))`));
  await b.eval(`document.querySelector('#reminderTime').value='00:00';document.querySelector('#reminderEnabled').checked=true;void saveReminder()`); await b.sleep(800);
  check('reminder preference saved', await b.eval(`state.reminder.enabled===true&&state.reminder.time==='00:00'`));
  await b.eval(`setPage('home')`); await b.eval('checkGentleReminder()');
  check('reminder shown when nothing done today', await b.eval(`document.querySelector('#toast').textContent.includes('A moment for yourself')&&state.reminder.lastShown===today()`));
  await b.eval(`document.querySelector('#toast').textContent='';checkGentleReminder()`);
  check('reminder not repeated the same day', await b.eval(`document.querySelector('#toast').textContent===''`));
  const ics = await b.eval(`new Promise(r=>{const o=URL.createObjectURL;URL.createObjectURL=blob=>{blob.text().then(r);URL.createObjectURL=o;return o(blob)};downloadReminderCalendar()})`);
  check('calendar reminder is a valid daily iCalendar event', /BEGIN:VCALENDAR/.test(ics) && /RRULE:FREQ=DAILY/.test(ics) && /DTSTART:\d{8}T000000/.test(ics) && ics.includes('\r\n'));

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
  const idbCount = `MediaStore.keys().then(k=>k.length)`;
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
    for (const p of ['home', 'mood', 'insights', 'settings']) {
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
