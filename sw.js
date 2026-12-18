importScripts('./lib/reminderCore.js');
const CACHE='manifestly-static-v14';
const ASSETS=['./','./index.html','./style.css','./bloom-play.js','./app.js','./firebase-boot.js','./firebase-web.js','./lib/profileName.js','./lib/bloomInsights.js','./growth.js','./reminders.js','./lib/reminderCore.js','./push-config.js','./media-store.js','./manifest.json','./icons/icon-192.png','./icons/icon-512.png','./icons/icon-maskable-512.png','./privacy.html','./delete-account.html','./legal.css'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('manifestly-static-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
// Network-first for every same-origin GET so deployed updates (HTML, CSS, JS) reach returning
// visitors immediately; the cache is only an offline fallback.
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET'||new URL(event.request.url).origin!==location.origin)return;
 event.respondWith(fetch(event.request).then(response=>{
  if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy))}
  return response;
 }).catch(()=>caches.match(event.request).then(cached=>cached||(event.request.mode==='navigate'?caches.match('./index.html'):Response.error()))));
});

// Tapping a reminder notification focuses the app (or opens it) on the matching page.
self.addEventListener('notificationclick',event=>{event.notification.close();const target=String(event.notification.data?.page||'home').replace(/[^a-z0-9-]/gi,'');event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{const client=list.find(c=>c.url.startsWith(self.registration.scope));if(client){client.postMessage({type:'open-page',page:target});return client.focus()}return self.clients.openWindow(new URL('./#'+target,self.registration.scope).href)}))});

// ---------- Reminders when the app is closed ----------
// The push server sends an empty push at each reminder time. The message is built here from the
// settings the app saved in IndexedDB, so names and texts never leave the device.
function reminderDb(mode,action){return new Promise((resolve,reject)=>{const request=indexedDB.open('manifestly-media');request.onupgradeneeded=()=>request.transaction.abort();request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains('images')){db.close();reject(new Error('no reminder settings'));return}const tx=db.transaction('images',mode),result=action(tx.objectStore('images'));tx.oncomplete=()=>{db.close();resolve(result&&result.result)};tx.onerror=tx.onabort=()=>{db.close();reject(tx.error)}}})}
async function showDueReminders(){
 const now=new Date();
 const config=await reminderDb('readonly',s=>s.get('reminder-config')).catch(()=>null);
 const shown=await reminderDb('readonly',s=>s.get('reminder-shown')).catch(()=>null)||{};
 const due=config?ReminderCore.dueReminders(config,now,shown,{before:3,after:1}):[];
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 // App on screen: let the page show it (with alarm music if chosen).
 if(windows.some(c=>c.visibilityState==='visible')){windows.forEach(c=>c.postMessage({type:'reminder-push'}));return}
 if(!due.length){
  // Chrome requires a visible notification for every push; this covers a schedule changed moments ago.
  const date=ReminderCore.localDateKey(now);
  if(Object.keys(shown).some(k=>k.endsWith('@'+date)&&Date.now()-(shown.__last||0)<5*60*1000))return;
  return self.registration.showNotification('Manifest & Bloom',{body:'A gentle moment for yourself ✨',icon:'icons/icon-192.png',badge:'icons/icon-192.png',tag:'gentle',data:{page:'home'}});
 }
 for(const item of due)shown[item.key]=true;
 const pruned=ReminderCore.pruneFired(shown,now);pruned.__last=Date.now();
 await reminderDb('readwrite',s=>s.put(pruned,'reminder-shown')).catch(()=>{});
 await Promise.all(due.map(item=>self.registration.showNotification(item.title,{body:item.body,icon:'icons/icon-192.png',badge:'icons/icon-192.png',tag:item.key,renotify:true,requireInteraction:true,vibrate:[200,100,200],data:{page:item.page}})));
}
self.addEventListener('push',event=>event.waitUntil(showDueReminders()));
