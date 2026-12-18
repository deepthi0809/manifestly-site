/* Vision-board images live in IndexedDB, which allows hundreds of MB, instead of localStorage,
   which allows about 5 MB shared with the whole journal. A journal entry keeps only a small
   `imageId`; the picture is stored once as a Blob. Loaded before app.js; app.js globals
   (state, save, render) are used at call time. Images never leave this device. */
const MediaStore = (() => {
  const DB_NAME = 'manifestly-media', STORE = 'images';
  const available = typeof indexedDB !== 'undefined';
  let opening = null;
  function open() {
    if (!available) return Promise.reject(new Error('This browser cannot store images offline.'));
    return opening || (opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { opening = null; reject(request.error); };
      request.onblocked = () => { opening = null; reject(new Error('Image storage is busy in another tab.')); };
    }));
  }
  async function run(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode), request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Image storage was interrupted.'));
    });
  }
  return {
    available,
    put: (id, blob) => run('readwrite', s => s.put(blob, id)),
    get: id => run('readonly', s => s.get(id)),
    delete: id => run('readwrite', s => s.delete(id)),
    keys: () => run('readonly', s => s.getAllKeys()),
    clear: () => run('readwrite', s => s.clear()),
  };
})();

const mediaUrls = new Map(); // imageId -> object URL shown in <img>

function newImageId() { return `img-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`; }
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('Could not read that image.')); r.readAsDataURL(blob); });
}
async function dataUrlToBlob(dataUrl) { return (await fetch(dataUrl)).blob(); }

// Compresses with app.js imageToData (max 1400 px JPEG), then stores the Blob. Returns { imageId } or { url } fallback.
async function storeVisionImage(file) {
  const dataUrl = await imageToData(file);
  if (!MediaStore.available) return { url: dataUrl };
  const id = newImageId();
  await MediaStore.put(id, await dataUrlToBlob(dataUrl));
  return { imageId: id };
}
async function deleteImageIfUnused(id) {
  if (!id || state.vision.some(v => v.imageId === id)) return;
  await MediaStore.delete(id).catch(() => {});
  const url = mediaUrls.get(id); if (url) { URL.revokeObjectURL(url); mediaUrls.delete(id); }
}
// Removes vision-board images only (keys start with "img-"); alarm music is kept.
async function clearAllImages() {
  for (const url of mediaUrls.values()) URL.revokeObjectURL(url);
  mediaUrls.clear();
  if (!MediaStore.available) return;
  try { for (const key of await MediaStore.keys()) if (String(key).startsWith('img-')) await MediaStore.delete(key); } catch { /* best effort */ }
}
// Removes everything this site keeps in IndexedDB: images and alarm music.
async function clearAllMedia() {
  for (const url of mediaUrls.values()) URL.revokeObjectURL(url);
  mediaUrls.clear();
  if (MediaStore.available) await MediaStore.clear().catch(() => {});
}

// Fills <img data-media-id> elements with object URLs. Runs whenever the page content changes.
async function hydrateMedia(root = document) {
  for (const img of root.querySelectorAll('img[data-media-id]:not([src])')) {
    const id = img.dataset.mediaId;
    let url = mediaUrls.get(id);
    if (!url) {
      const blob = await MediaStore.get(id).catch(() => null);
      if (!blob) { img.style.display = 'none'; continue; }
      url = mediaUrls.get(id) || URL.createObjectURL(blob);
      mediaUrls.set(id, url);
    }
    img.src = url;
  }
}
function visionImageTag(v) {
  return v.imageId
    ? `<img data-media-id="${esc(v.imageId)}" alt="${esc(v.caption)}" onerror="this.style.display='none'">`
    : `<img src="${esc(v.url)}" alt="${esc(v.caption)}" onerror="this.style.display='none'">`;
}

// One-time (and after imports): move inline data-URL images out of localStorage.
let migratingImages = false;
async function migrateInlineImages() {
  if (!MediaStore.available || migratingImages) return 0;
  migratingImages = true;
  let moved = 0;
  try {
    for (const item of state.vision) {
      if (typeof item.url !== 'string' || !item.url.startsWith('data:image/') || item.imageId) continue;
      const id = newImageId();
      await MediaStore.put(id, await dataUrlToBlob(item.url));
      item.imageId = id; item.url = '';
      moved++;
    }
    if (moved) { save(); render(); }
  } catch (error) {
    console.warn('Image migration paused; images remain in local storage:', error);
  } finally { migratingImages = false; }
  return moved;
}

// Exports embed images as data URLs so a backup file is complete and portable.
async function visionForExport() {
  return Promise.all(state.vision.map(async v => {
    if (!v.imageId) return v;
    const { imageId, ...rest } = v;
    const blob = await MediaStore.get(imageId).catch(() => null);
    return blob ? { ...rest, url: await blobToDataUrl(blob) } : rest;
  }));
}

// Asks the browser not to evict this site's data under storage pressure (granted automatically
// for installed apps and frequently used sites; never shows a prompt in Chrome).
async function requestPersistentStorage() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* best effort */ }
}

if (typeof MutationObserver !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const content = document.getElementById('content');
    if (content) new MutationObserver(() => { hydrateMedia(content); }).observe(content, { childList: true, subtree: true });
  });
}
