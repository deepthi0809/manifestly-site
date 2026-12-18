/* Manifest & Bloom reminder logic shared by the page (window.ReminderCore), the service worker
   (importScripts) and the Node unit tests (require). Pure functions only: no storage, no DOM. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReminderCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const REMINDER_KINDS = {
    manifestation: { label: 'Manifestation', phrase: "it's your manifestation time", page: '369' },
    journaling: { label: 'Journaling', phrase: "it's your journaling time", page: 'script' },
    gratitude: { label: 'Gratitude', phrase: "it's your gratitude time", page: 'gratitude' },
    affirmation: { label: 'Affirmations', phrase: "it's your affirmation time", page: 'affirm' },
    vision: { label: 'Vision board', phrase: "it's time to visit your vision board", page: 'vision' },
    routine: { label: 'Daily routine', phrase: "it's time for your daily routine", page: 'routine' },
    mood: { label: 'Mood check-in', phrase: 'how are you feeling today?', page: 'mood' },
    custom: { label: 'My own words', phrase: '', page: 'home' },
  };
  const ANGEL_TIMES = [
    { time: '11:11', label: '11:11 AM', number: '11:11' },
    { time: '15:33', label: '3:33 PM', number: '3:33' },
    { time: '23:11', label: '11:11 PM', number: '11:11' },
  ];
  // At least 21 entries, so the 21 weekly calendar events (3 times × 7 days) are all different.
  const GOOD_VIBES = [
    'I believe in myself.', "I'm worth achieving everything I dream of.", 'I know I achieve what I set my heart on.',
    'I am enough, exactly as I am.', 'Good things are flowing to me right now.', 'I trust the timing of my life.',
    'I am becoming the person I am meant to be.', 'My dreams are already on their way to me.', 'I choose peace over worry.',
    'I am worthy of love, joy and abundance.', 'Every day I grow stronger and wiser.', 'I attract what I believe I deserve.',
    'I am proud of how far I have come.', 'My energy creates my reality.', 'I deserve every good thing coming my way.',
    'I am calm, confident and capable.', 'The universe is working in my favour.', 'I welcome miracles into my life.',
    'I radiate kindness and it returns to me.', 'I am the author of my story.', 'Abundance comes to me easily.',
    'I honour my pace; I am right on time.', 'My heart is open to beautiful surprises.', 'I can do hard things gently.',
    'I am grateful for this moment.', 'I release doubt and choose faith.', 'Success is natural to me.',
    'I am safe, supported and loved.', 'Today I take one brave step.', 'I bloom where I am planted.',
  ];

  const validTime = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const cleanLabel = text => String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const localDateKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dayNumber = dateKey => { const [y, m, d] = dateKey.split('-').map(Number); return Math.floor(Date.UTC(y, m - 1, d) / 86400000); };
  const minutesOf = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  // A different affirmation for each time slot, changing every day.
  const affirmationFor = (dateKey, slot) => GOOD_VIBES[(dayNumber(dateKey) * ANGEL_TIMES.length + slot) % GOOD_VIBES.length];
  const greeting = name => { const n = String(name || '').trim(); return n ? `Hi ${n}` : 'Hi there'; };
  function messageFor(rem, name) {
    if (rem.kind === 'custom' || !REMINDER_KINDS[rem.kind]) return `${greeting(name)}, ${cleanLabel(rem.label) || "it's your me time"} ✨`;
    return `${greeting(name)}, ${REMINDER_KINDS[rem.kind].phrase} ✨`;
  }
  // Every distinct time that needs a notification (enabled personal reminders and angel times).
  function scheduleTimes(config) {
    const personal = Array.isArray(config?.personal) ? config.personal : [];
    const angel = config?.angel || {};
    return [...new Set([
      ...personal.filter(r => r && r.enabled !== false && validTime(r.time)).map(r => r.time),
      ...ANGEL_TIMES.filter(a => angel[a.time] !== false).map(a => a.time),
    ])].sort();
  }
  // Reminders whose time was between `before` minutes ago and `after` minutes from now that have
  // not been shown yet today. Keys match on the page and in the service worker, so each reminder
  // is delivered once.
  function dueReminders(config, now, fired = {}, { before = 2, after = 0 } = {}) {
    const date = localDateKey(now), nowMin = now.getHours() * 60 + now.getMinutes();
    const isDue = t => { const diff = nowMin - minutesOf(t); return diff >= -after && diff <= before; };
    const due = [];
    for (const rem of Array.isArray(config?.personal) ? config.personal : []) {
      if (!rem || rem.enabled === false || !validTime(rem.time) || typeof rem.id !== 'string') continue;
      const key = `${rem.id}@${date}`;
      const kind = REMINDER_KINDS[rem.kind] ? rem.kind : 'custom';
      if (isDue(rem.time) && !fired[key]) due.push({ key, title: 'Manifest & Bloom', body: messageFor({ ...rem, kind }, config.name), page: REMINDER_KINDS[kind].page, alarm: rem.alarm === true, time: rem.time });
    }
    ANGEL_TIMES.forEach((a, slot) => {
      const key = `angel-${a.time}@${date}`;
      if ((config?.angel || {})[a.time] !== false && isDue(a.time) && !fired[key]) due.push({ key, title: `${a.number} ✦ Good vibes`, body: affirmationFor(date, slot), page: 'affirm', alarm: false, time: a.time });
    });
    return due;
  }
  // Keeps only the "already shown" keys from the last three days.
  function pruneFired(fired, now) {
    const keep = new Set([0, 1, 2].map(n => { const d = new Date(now); d.setDate(d.getDate() - n); return localDateKey(d); }));
    const out = {};
    for (const key of Object.keys(fired || {})) if (keep.has(key.split('@')[1])) out[key] = true;
    return out;
  }
  return { REMINDER_KINDS, ANGEL_TIMES, GOOD_VIBES, validTime, cleanLabel, localDateKey, dayNumber, minutesOf, affirmationFor, greeting, messageFor, scheduleTimes, dueReminders, pruneFired };
});
