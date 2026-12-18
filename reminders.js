/* Manifest & Bloom: Reminders & alarms.
   - Personal reminders ("Hi Seetha, it's your journaling time ✨") at times the user chooses.
   - Angel-number affirmations at 11:11 AM, 3:33 PM and 11:11 PM, each optional.
   - An alarm that plays the user's own music from their device (while the app is open).
   - Push notifications when the app is closed: the small push server (push-server/) only knows an
     anonymous push address, the time zone and the reminder times. At each time it sends an empty
     push; the service worker builds the message from the settings saved on this device.
   - A calendar file as a backup option.
   Loaded before app.js and uses its globals at call time. Shared logic is in lib/reminderCore.js. */

const { REMINDER_KINDS, ANGEL_TIMES, GOOD_VIBES, validTime, cleanLabel, localDateKey, affirmationFor } = window.ReminderCore;
const ALARM_SOUND_KEY = 'sound-alarm';
const REMINDER_CONFIG_KEY = 'reminder-config';   // IndexedDB copy read by the service worker
const REMINDER_SHOWN_KEY = 'reminder-shown';     // IndexedDB: reminders already shown (page and worker)
const PUSH_SYNC_KEY = 'manifestly-push-sync-v1'; // localStorage: last schedule sent to the push server
const MAX_SOUND_BYTES = 25 * 1024 * 1024;
const MAX_REMINDERS = 12;
const ALARM_MAX_MS = 2 * 60 * 1000;
let alarmAudio = null, alarmAudioUrl = '', alarmChimeTimer = null, alarmStopTimer = null, previewAudio = null;
let pushStatus = { state: 'checking', message: '' }, pushSyncTimer = null, lastMirroredName = null;

/* ---------- State ---------- */
function newReminderId() { return `rem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`; }
function remindersState() {
  let r = state.reminders;
  if (!r || typeof r !== 'object' || Array.isArray(r)) {
    r = { personal: [], angel: {}, sound: null, fired: {} };
    // Carry over the single reminder from earlier versions of the app.
    const old = state.reminder;
    if (old && old.enabled && validTime(old.time)) r.personal.push({ id: newReminderId(), kind: 'journaling', label: '', time: old.time, enabled: true, alarm: false });
    state.reminders = r;
  }
  delete state.reminder;
  r.personal = (Array.isArray(r.personal) ? r.personal : [])
    .filter(x => x && typeof x === 'object' && typeof x.id === 'string' && validTime(x.time))
    .map(x => ({ id: x.id.slice(0, 40), kind: REMINDER_KINDS[x.kind] ? x.kind : 'custom', label: cleanLabel(x.label), time: x.time, enabled: x.enabled !== false, alarm: x.alarm === true }))
    .slice(0, MAX_REMINDERS);
  if (!r.angel || typeof r.angel !== 'object') r.angel = {};
  for (const a of ANGEL_TIMES) if (typeof r.angel[a.time] !== 'boolean') r.angel[a.time] = true;
  if (!r.fired || typeof r.fired !== 'object') r.fired = {};
  if (r.sound && (typeof r.sound !== 'object' || typeof r.sound.name !== 'string')) r.sound = null;
  return r;
}
function reminderConfig() { const r = remindersState(); return { personal: r.personal, angel: r.angel, name: reminderName() }; }
// Call after every change to reminders: saves, refreshes the page and updates push notifications.
function remindersChanged() { save(); render(); scheduleReminderSync(); }

/* ---------- Messages ---------- */
function reminderName() { return String(firebaseUiState?.profile?.preferredName || '').trim(); }
function reminderGreeting() { return window.ReminderCore.greeting(reminderName()); }
function reminderMessage(rem) { return window.ReminderCore.messageFor(rem, reminderName()); }
function formatTime12(t) { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }

/* ---------- While the app is open ---------- */
// Reminders whose time was within the last 2 minutes and that have not fired yet today.
function dueReminders(now = new Date()) { return window.ReminderCore.dueReminders(reminderConfig(), now, remindersState().fired, { before: 2, after: 0 }); }
async function markShownForWorker(keys, now) {
  if (!MediaStore.available || !keys.length) return;
  try {
    const shown = (await MediaStore.get(REMINDER_SHOWN_KEY)) || {};
    for (const key of keys) shown[key] = true;
    await MediaStore.put(REMINDER_SHOWN_KEY, { ...window.ReminderCore.pruneFired(shown, now), __last: Date.now() });
  } catch { /* the worker may show it once more; notifications share a tag, so it replaces */ }
}
function checkReminders(now = new Date()) {
  try {
    if (page === 'welcome') return [];
    const due = dueReminders(now);
    if (!due.length) return [];
    const r = remindersState();
    for (const item of due) r.fired[item.key] = true;
    r.fired = window.ReminderCore.pruneFired(r.fired, now); save();
    markShownForWorker(due.map(item => item.key), now);
    for (const item of due) deliverReminder(item);
    return due;
  } catch (error) { console.warn('Reminder check skipped:', error); return []; }
}
async function deliverReminder(item) {
  toast(item.body);
  await showSystemNotification(item.title, item.body, item.page, item.key);
  if (item.alarm) await startAlarm(item);
}
function notificationPermission() { return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission; }
async function showSystemNotification(title, body, target, tag = 'manifest-bloom') {
  if (notificationPermission() !== 'granted') return false;
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    const options = { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag, renotify: true, vibrate: [200, 100, 200], data: { page: target || 'home' } };
    if (reg?.showNotification) await reg.showNotification(title, options);
    else new Notification(title, options);
    return true;
  } catch (error) { console.warn('Notification not shown:', error); return false; }
}

/* ---------- Notifications when the app is closed (push) ---------- */
function pushSettings() { return window.MANIFESTLY_PUSH || {}; }
function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined'; }
function pushConfigured() { return Boolean(pushSettings().serverUrl && pushSettings().vapidPublicKey); }
function base64UrlToBytes(text) { const b = atob(String(text).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')); return Uint8Array.from(b, c => c.charCodeAt(0)); }
function sameKey(buffer, bytes) { if (!buffer) return false; const a = new Uint8Array(buffer); return a.length === bytes.length && a.every((v, i) => v === bytes[i]); }
// Saves the reminder settings where the service worker can read them (it cannot read localStorage).
async function writeReminderMirror() {
  if (!MediaStore.available) return;
  const config = reminderConfig();
  lastMirroredName = config.name;
  try { await MediaStore.put(REMINDER_CONFIG_KEY, { ...config, savedAt: Date.now() }); } catch { /* best effort */ }
}
function scheduleReminderSync() { clearTimeout(pushSyncTimer); pushSyncTimer = setTimeout(() => syncReminderSchedule().catch(() => {}), 600); }
async function pushSubscription(create) {
  const reg = await navigator.serviceWorker.ready;
  const key = base64UrlToBytes(pushSettings().vapidPublicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return sub;
}
// Sends this device's reminder times to the push server. Repeats once a day so the server keeps it.
async function syncReminderSchedule({ force = false } = {}) {
  await writeReminderMirror();
  const setStatus = (state, message = '') => { const changed = pushStatus.state !== state || pushStatus.message !== message; pushStatus = { state, message }; if (changed && page === 'reminders') render(); };
  if (!pushSupported()) return setStatus('unsupported');
  if (!pushConfigured()) return setStatus('unconfigured');
  if (notificationPermission() !== 'granted') return setStatus('needs-permission');
  try {
    const times = window.ReminderCore.scheduleTimes(reminderConfig());
    const sub = await pushSubscription(times.length > 0);
    if (!sub) { localStorage.removeItem(PUSH_SYNC_KEY); return setStatus('on'); }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const body = JSON.stringify({ endpoint: sub.endpoint, tz, times });
    const marker = `${body}|${today()}`;
    if (!force && localStorage.getItem(PUSH_SYNC_KEY) === marker) return setStatus('on');
    const response = await fetch(`${pushSettings().serverUrl.replace(/\/$/, '')}/schedule`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!response.ok) throw new Error(`the reminder server answered ${response.status}`);
    localStorage.setItem(PUSH_SYNC_KEY, marker);
    if (!times.length) { await sub.unsubscribe().catch(() => {}); localStorage.removeItem(PUSH_SYNC_KEY); }
    return setStatus('on');
  } catch (error) {
    console.warn('Push reminders not updated:', error);
    return setStatus('error', String(error?.message || error).slice(0, 160));
  }
}
// Stops notifications for this device (used when all local data is cleared).
async function stopPushReminders() {
  localStorage.removeItem(PUSH_SYNC_KEY);
  if (!pushSupported() || !pushConfigured()) return;
  try {
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (!sub) return;
    await fetch(`${pushSettings().serverUrl.replace(/\/$/, '')}/schedule`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint, tz: 'UTC', times: [] }) }).catch(() => {});
    await sub.unsubscribe();
  } catch { /* best effort */ }
}

/* ---------- First-launch invitation to allow notifications ---------- */
// Browsers only show their permission prompt after a tap, so the app first shows its own invitation.
// "Not now" asks again after 7 days, at most 3 times; once the browser has an answer it never asks.
const NOTIFY_INVITE_KEY = 'manifestly-notify-invite-v1';
const NOTIFY_INVITE_GAP_MS = 7 * 24 * 60 * 60 * 1000;
function readNotifyInvite() { try { const v = JSON.parse(localStorage.getItem(NOTIFY_INVITE_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } }
function shouldInviteNotifications(now = Date.now()) {
  if (notificationPermission() !== 'default') return false;
  const info = readNotifyInvite();
  if ((info.count || 0) >= 3) return false;
  return !info.askedAt || now - Date.parse(info.askedAt) >= NOTIFY_INVITE_GAP_MS;
}
function maybeInviteNotifications() {
  if (!shouldInviteNotifications() || document.querySelector('dialog[open]')) return false;
  const info = readNotifyInvite();
  localStorage.setItem(NOTIFY_INVITE_KEY, JSON.stringify({ askedAt: new Date().toISOString(), count: (info.count || 0) + 1 }));
  const d = document.createElement('dialog');
  d.className = 'confirm-dialog notify-dialog';
  d.setAttribute('aria-labelledby', 'notifyTitle');
  d.innerHTML = `<div class="notify-glow" aria-hidden="true">✦</div><h3 id="notifyTitle">Allow notifications to get reminders from the universe</h3>
    <p>Gentle nudges for your manifestation and journaling time, and a good-vibes affirmation at 11:11&nbsp;AM, 3:33&nbsp;PM and 11:11&nbsp;PM. You can change this any time in Reminders &amp; alarms.</p>
    <div class="dialog-actions"><button type="button" class="btn ghost" data-later>Not now</button><button type="button" class="btn primary" data-allow>Allow notifications</button></div>`;
  const finish = () => { if (d.open) d.close(); d.remove(); if (page === 'reminders') render(); };
  d.querySelector('[data-later]').onclick = () => { finish(); toast('No problem. Turn notifications on any time in Reminders & alarms.'); };
  d.querySelector('[data-allow]').onclick = async () => {
    finish();
    try { await Notification.requestPermission(); } catch { /* answered below */ }
    if (page === 'reminders') render();
    if (notificationPermission() === 'granted') {
      toast('The universe is listening ✨ Reminders are on.');
      syncReminderSchedule({ force: true });
      await showSystemNotification('Manifest & Bloom', 'The universe is listening ✨ Your reminders are on.', 'reminders', 'welcome');
    } else toast('Notifications are off. You can allow them later in your phone settings.');
  };
  d.addEventListener('cancel', finish);
  document.body.appendChild(d);
  d.showModal();
  return true;
}

function startReminderClock() {
  setTimeout(maybeInviteNotifications, 1200);
  checkReminders();
  syncReminderSchedule().catch(() => {});
  setInterval(() => {
    checkReminders();
    if (reminderName() !== lastMirroredName) writeReminderMirror(); // the greeting uses the latest name
  }, 20000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkReminders(); syncReminderSchedule().catch(() => {}); } });
  navigator.serviceWorker?.addEventListener?.('message', event => {
    // A push arrived while the app is on screen: show the reminder here (with music if chosen).
    if (event.data?.type === 'reminder-push') { checkReminders(); return; }
    // Tapping a notification opens the matching page.
    const target = event.data?.type === 'open-page' ? String(event.data.page || '') : '';
    if (target && page !== 'welcome' && document.querySelector(`#nav [data-page="${CSS.escape(target)}"]`)) setPage(target);
  });
}

/* ---------- Alarm with the user's own music ---------- */
async function alarmSoundUrl() {
  if (!remindersState().sound || !MediaStore.available) return '';
  const blob = await MediaStore.get(ALARM_SOUND_KEY).catch(() => null);
  return blob ? URL.createObjectURL(blob) : '';
}
function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
    const ctx = playChime.ctx || (playChime.ctx = new Ctx());
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    [659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain(), t = ctx.currentTime + i * 0.28;
      osc.type = 'sine'; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(0.25, t + 0.03); gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      osc.connect(gain).connect(ctx.destination); osc.start(t); osc.stop(t + 1.2);
    });
  } catch { /* sound is optional */ }
}
async function startAlarm(item) {
  stopAlarm();
  const url = await alarmSoundUrl();
  const dialog = showAlarmDialog(item);
  let playing = false;
  if (url) {
    alarmAudioUrl = url; alarmAudio = new Audio(url); alarmAudio.loop = true;
    try { await alarmAudio.play(); playing = true; } catch { /* the browser blocked autoplay; the dialog offers a Play button */ }
  } else { playChime(); alarmChimeTimer = setInterval(playChime, 3000); playing = true; }
  dialog.querySelector('[data-play]').hidden = playing;
  alarmStopTimer = setTimeout(stopAlarm, ALARM_MAX_MS);
}
function stopAlarm() {
  clearTimeout(alarmStopTimer); clearInterval(alarmChimeTimer); alarmStopTimer = alarmChimeTimer = null;
  if (alarmAudio) { alarmAudio.pause(); alarmAudio = null; }
  if (alarmAudioUrl) { URL.revokeObjectURL(alarmAudioUrl); alarmAudioUrl = ''; }
  const dialog = document.querySelector('dialog.alarm-dialog');
  if (dialog) { if (dialog.open) dialog.close(); dialog.remove(); }
}
function showAlarmDialog(item) {
  const d = document.createElement('dialog');
  d.className = 'confirm-dialog alarm-dialog';
  d.setAttribute('aria-labelledby', 'alarmTitle');
  d.innerHTML = `<p class="alarm-time">${esc(formatTime12(item.time))}</p><h3 id="alarmTitle">${esc(item.body)}</h3>
    <div class="dialog-actions"><button type="button" class="btn ghost" data-play hidden>▶ Play music</button><button type="button" class="btn ghost" data-open>Open now</button><button type="button" class="btn primary" data-stop>Stop</button></div>`;
  d.querySelector('[data-stop]').onclick = stopAlarm;
  d.querySelector('[data-open]').onclick = () => { stopAlarm(); setPage(item.page || 'home'); };
  d.querySelector('[data-play]').onclick = async e => { try { await alarmAudio?.play(); e.currentTarget.hidden = true; } catch { toast('Tap again to play the music.'); } };
  d.addEventListener('cancel', stopAlarm);
  document.body.appendChild(d);
  d.showModal();
  return d;
}
async function chooseAlarmSound(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i.test(file.name)) { toast('Choose a music or audio file.'); return; }
  if (file.size > MAX_SOUND_BYTES) { toast('That file is larger than 25 MB. Choose a shorter song or ringtone.'); return; }
  if (!MediaStore.available) { toast('This browser cannot keep a music file. Reminders will use the gentle chime.'); return; }
  try {
    await MediaStore.put(ALARM_SOUND_KEY, file);
    remindersState().sound = { name: cleanLabel(file.name) || 'My music', size: file.size };
    save(); render(); toast('Alarm music saved on this device ✦');
  } catch (error) { console.warn(error); toast('That music could not be saved. Try a smaller file.'); }
}
async function previewAlarmSound() {
  if (previewAudio) { previewAudio.pause(); URL.revokeObjectURL(previewAudio.src); previewAudio = null; render(); return; }
  const url = await alarmSoundUrl();
  if (!url) { playChime(); return; }
  previewAudio = new Audio(url);
  previewAudio.onended = () => { URL.revokeObjectURL(url); previewAudio = null; render(); };
  setTimeout(() => { if (previewAudio?.src === url) { previewAudio.pause(); URL.revokeObjectURL(url); previewAudio = null; render(); } }, 15000);
  try { await previewAudio.play(); render(); } catch { previewAudio = null; URL.revokeObjectURL(url); toast('The music could not be played.'); }
}
async function removeAlarmSound() {
  if (previewAudio) { previewAudio.pause(); previewAudio = null; }
  await MediaStore.delete(ALARM_SOUND_KEY).catch(() => {});
  remindersState().sound = null; save(); render(); toast('Alarm music removed. The gentle chime will be used.');
}

/* ---------- Editing ---------- */
function addReminder() {
  const r = remindersState();
  if (r.personal.length >= MAX_REMINDERS) { toast(`You can have up to ${MAX_REMINDERS} reminders.`); return; }
  const used = new Set(r.personal.map(x => x.kind));
  const kind = ['manifestation', 'journaling', 'gratitude', 'affirmation'].find(k => !used.has(k)) || 'custom';
  r.personal.push({ id: newReminderId(), kind, label: '', time: kind === 'journaling' ? '21:00' : '08:00', enabled: true, alarm: false });
  remindersChanged();
}
function updateReminder(id, field, value) {
  const rem = remindersState().personal.find(x => x.id === id);
  if (!rem) return;
  if (field === 'time' && validTime(value)) rem.time = value;
  if (field === 'kind' && REMINDER_KINDS[value]) rem.kind = value;
  if (field === 'label') rem.label = cleanLabel(value);
  if (field === 'enabled' || field === 'alarm') rem[field] = value === true;
  for (const key of Object.keys(remindersState().fired)) if (key.startsWith(`${id}@`)) delete remindersState().fired[key];
  remindersChanged();
}
function deleteReminder(id) {
  const r = remindersState();
  r.personal = r.personal.filter(x => x.id !== id);
  remindersChanged(); toast('Reminder removed');
}
function toggleAngelTime(time, on) {
  const r = remindersState();
  if (!ANGEL_TIMES.some(a => a.time === time)) return;
  r.angel[time] = on === true;
  remindersChanged(); toast(on ? `${formatTime12(time)} affirmation on ✦` : `${formatTime12(time)} affirmation off`);
}
async function enableNotifications() {
  if (notificationPermission() === 'unsupported') { toast('This browser cannot show notifications.'); return; }
  try { await Notification.requestPermission(); } catch { /* handled below */ }
  render();
  if (notificationPermission() === 'granted') { syncReminderSchedule({ force: true }); await showSystemNotification('Manifest & Bloom', `${reminderGreeting()}, notifications are on ✨`, 'reminders', 'test'); }
  else toast('Notifications are blocked. You can allow them in your phone or browser settings.');
}
async function testReminder() {
  const r = remindersState();
  const rem = r.personal.find(x => x.enabled) || { kind: 'manifestation', label: '', time: '08:00', alarm: true };
  const now = new Date();
  await deliverReminder({ key: 'test', title: 'Manifest & Bloom', body: reminderMessage(rem), page: REMINDER_KINDS[rem.kind]?.page || 'home', alarm: true, time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` });
}

/* ---------- Phone calendar (works when the app is closed) ---------- */
function icsText(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsFold(line) {
  const encoder = new TextEncoder(), parts = [];
  let current = '', bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 74) { parts.push(current); current = ' ' + ch; bytes = 1 + size; } else { current += ch; bytes += size; }
  }
  parts.push(current);
  return parts.join('\r\n');
}
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
function buildReminderCalendar(now = new Date()) {
  const r = remindersState();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ymd = d => localDateKey(d).replace(/-/g, '');
  const appUrl = 'https://deepthi0809.github.io/manifestly-site/';
  const events = [];
  // Floating local times (no time zone), so the phone always uses its own time zone.
  const event = ({ uid, date, time, rule, summary, description }) => ['BEGIN:VEVENT', `UID:${uid}@manifest-and-bloom`, `DTSTAMP:${stamp}`,
    `DTSTART:${ymd(date)}T${time.replace(':', '')}00`, 'DURATION:PT5M', `RRULE:${rule}`, `SUMMARY:${icsText(summary)}`, `DESCRIPTION:${icsText(description)}`,
    'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(summary)}`, 'TRIGGER:PT0S', 'END:VALARM', 'END:VEVENT'];
  for (const rem of r.personal.filter(x => x.enabled)) {
    events.push(...event({ uid: rem.id, date: now, time: rem.time, rule: 'FREQ=DAILY', summary: reminderMessage(rem), description: `Open Manifest & Bloom: ${appUrl}#${REMINDER_KINDS[rem.kind].page}` }));
  }
  ANGEL_TIMES.forEach((a, slot) => {
    if (!r.angel[a.time]) return;
    for (let offset = 0; offset < 7; offset++) {
      const day = new Date(now); day.setDate(day.getDate() + offset);
      events.push(...event({ uid: `angel-${a.time.replace(':', '')}-${BYDAY[day.getDay()]}`, date: day, time: a.time, rule: `FREQ=WEEKLY;BYDAY=${BYDAY[day.getDay()]}`,
        summary: `${a.number} ✦ ${GOOD_VIBES[(day.getDay() * ANGEL_TIMES.length + slot) % GOOD_VIBES.length]}`, description: `${a.label} good vibes from Manifest & Bloom: ${appUrl}#affirm` }));
    }
  });
  if (!events.length) return '';
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Manifest and Bloom//Reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Manifest & Bloom', ...events, 'END:VCALENDAR'].map(icsFold).join('\r\n') + '\r\n';
}
async function downloadReminderCalendar() {
  const ics = buildReminderCalendar();
  if (!ics) { toast('Turn on at least one reminder first.'); return; }
  const file = new File([ics], 'manifest-and-bloom-reminders.ics', { type: 'text/calendar' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Manifest & Bloom reminders' }); return; }
  } catch (error) { if (error?.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Calendar file downloaded. Open it to add your reminders ✦');
}

/* ---------- Page ---------- */
function renderReminderRow(rem) {
  const id = esc(rem.id);
  const kinds = Object.entries(REMINDER_KINDS).map(([k, v]) => `<option value="${k}" ${k === rem.kind ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  return `<div class="reminder-row${rem.enabled ? '' : ' off'}">
    <div class="reminder-main">
      <label class="switch" title="On or off"><input type="checkbox" ${rem.enabled ? 'checked' : ''} onchange="updateReminder('${id}','enabled',this.checked)" aria-label="Reminder on"><span></span></label>
      <input class="reminder-time" type="time" value="${esc(rem.time)}" onchange="updateReminder('${id}','time',this.value)" aria-label="Reminder time">
      <select class="reminder-kind" onchange="updateReminder('${id}','kind',this.value)" aria-label="Reminder type">${kinds}</select>
      <button class="icon-btn" onclick="deleteReminder('${id}')" aria-label="Delete reminder" title="Delete">×</button>
    </div>
    ${rem.kind === 'custom' ? `<label class="field-label">Your words<input type="text" maxlength="60" value="${esc(rem.label)}" placeholder="it's your me time" onchange="updateReminder('${id}','label',this.value)"></label>` : ''}
    <p class="reminder-preview">“${esc(reminderMessage(rem))}”</p>
    <label class="checkline"><input type="checkbox" ${rem.alarm ? 'checked' : ''} onchange="updateReminder('${id}','alarm',this.checked)"> Ring like an alarm with my music</label>
  </div>`;
}
function renderRemindersPage(root) {
  const r = remindersState(), permission = notificationPermission(), date = today();
  const closedAppText = () => permission !== 'granted' ? 'Once notifications are allowed, reminders pop up even when the app is closed.' : ({
    on: 'Reminders pop up on your screen at their time, even when the app is closed ✓. Alarm music plays when the app is open; otherwise your phone’s notification sound is used.',
    checking: 'Setting up notifications for when the app is closed…',
    unconfigured: 'Reminders pop up while the app is open. To be reminded when it is closed, add them to your phone calendar below: your calendar app notifies you at the exact time.',
    unsupported: 'This browser cannot receive notifications when the app is closed. Use the phone calendar below.',
    'needs-permission': 'Allow notifications to get reminders when the app is closed.',
    error: `Could not reach the reminder server (${pushStatus.message}). Reminders still appear while the app is open; it will retry automatically.`,
  })[pushStatus.state] || '';
  const permissionText = { granted: 'Notifications are on ✓', denied: 'Notifications are blocked. Allow them in your phone settings (Apps → Bloom → Notifications) or the browser’s site settings.', default: 'Allow notifications so reminders can pop up.', unsupported: 'This browser cannot show notifications; reminders will appear inside the app.' }[permission];
  root.innerHTML = header('GENTLE NUDGES, GOOD VIBES', 'Reminders & alarms', `Choose when you would like a loving nudge. ${reminderName() ? `Every reminder greets you by name, ${esc(reminderName())}.` : 'Add your name in Profile and every reminder greets you by it.'}`, '<button class="btn primary" onclick="addReminder()">+ Add reminder</button>') + `
  <div class="card reminder-status"><div><strong>${esc(permissionText)}</strong><p class="tiny">${esc(closedAppText())}</p></div>
    <div class="account-actions">${permission === 'default' ? '<button class="btn primary" onclick="enableNotifications()">Allow notifications</button>' : ''}<button class="btn ghost" onclick="testReminder()">Try a reminder now</button></div></div>
  <div class="grid stack-gap">
    <div class="card span-7"><div class="card-top"><h3>Your reminders</h3><span class="soft-icon">⏰</span></div>
      ${r.personal.length ? r.personal.map(renderReminderRow).join('') : '<div class="empty"><strong>No personal reminders yet</strong>Add one for your manifestation, journaling or gratitude time.</div>'}
      ${r.personal.length < MAX_REMINDERS ? `<button class="btn ghost stack-gap" onclick="addReminder()">+ ${r.personal.length ? 'Add another reminder' : 'Add a reminder'}</button>` : ''}
    </div>
    <div class="card span-5"><div class="card-top"><h3>Alarm music</h3><span class="soft-icon">♫</span></div>
      <p>Pick any song or ringtone from your device. It plays for reminders marked “Ring like an alarm” while the app is open; it never leaves your device.</p>
      <p class="sound-name">${r.sound ? `♫ ${esc(r.sound.name)}` : 'Using the gentle chime'}</p>
      <div class="account-actions"><label class="btn ghost file-btn">Choose music<input type="file" accept="audio/*" class="sr-only" onchange="chooseAlarmSound(this)"></label>
        <button class="btn ghost" onclick="previewAlarmSound()">${previewAudio ? '■ Stop' : '▶ Listen'}</button>
        ${r.sound ? '<button class="btn ghost" onclick="removeAlarmSound()">Remove</button>' : ''}</div>
    </div>
    <div class="card span-12"><div class="card-top"><h3>Angel-number affirmations</h3><span class="soft-icon">✦</span></div>
      <p>A short affirmation at the magic times, a different one every day.</p>
      <div class="angel-grid">${ANGEL_TIMES.map((a, slot) => `<label class="angel-tile${r.angel[a.time] ? '' : ' off'}"><span class="angel-head"><strong>${a.label}</strong><span class="switch"><input type="checkbox" ${r.angel[a.time] ? 'checked' : ''} onchange="toggleAngelTime('${a.time}',this.checked)" aria-label="${a.label} affirmation"><span></span></span></span><em>“${esc(affirmationFor(date, slot))}”</em><small>Today’s affirmation</small></label>`).join('')}</div>
    </div>
    <div class="card span-12"><div class="card-top"><h3>${pushStatus.state === 'on' ? 'Also add them to my calendar (optional)' : 'Get reminders when the app is closed'}</h3><span class="soft-icon">▦</span></div>
      <p>${pushStatus.state === 'on' ? 'A backup for phones where notifications are limited: your calendar app reminds you at the exact time too.' : 'Your phone’s own calendar app reminds you at the exact time, even when Manifest & Bloom is closed. It works offline and costs nothing.'} This adds your personal reminders and the affirmations you have switched on, with a different affirmation for each day of the week.</p>
      <button class="btn primary stack-gap" onclick="downloadReminderCalendar()">Add to my phone calendar</button>
      <details class="stack-gap"><summary>How to add it</summary><ol class="muted">
        <li>Tap <strong>Add to my phone calendar</strong> and open the downloaded file <em>manifest-and-bloom-reminders.ics</em>.</li>
        <li>Choose your calendar app (Samsung Calendar, Outlook and most others open it straight away).</li>
        <li>Using Google Calendar? On a computer, open calendar.google.com → Settings → <em>Import & export</em> → choose the file. Then, in that calendar’s settings, set the event notification to <em>0 minutes before</em>.</li>
        <li>Changed your reminders later? Add the file again; it updates the same events.</li></ol></details>
    </div>
  </div>`;
}
// Small card on the Settings page.
function renderReminderCard() {
  const r = remindersState();
  const count = r.personal.filter(x => x.enabled).length, angels = ANGEL_TIMES.filter(a => r.angel[a.time]).length;
  return `<div class="card"><h3>Reminders & alarms</h3><p class="muted">${count} personal reminder${count === 1 ? '' : 's'} · ${angels} of 3 angel-number affirmations on${r.sound ? ` · alarm music: ${esc(r.sound.name)}` : ''}.</p><button class="btn ghost stack-gap" onclick="setPage('reminders')">Open reminders</button></div>`;
}
