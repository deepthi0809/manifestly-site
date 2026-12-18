const CACHE='manifestly-static-v13';
const ASSETS=['./','./index.html','./style.css','./bloom-play.js','./app.js','./firebase-boot.js','./firebase-web.js','./lib/profileName.js','./lib/bloomInsights.js','./growth.js','./reminders.js','./media-store.js','./manifest.json','./icons/icon-192.png','./icons/icon-512.png','./icons/icon-maskable-512.png','./privacy.html','./delete-account.html','./legal.css'];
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
