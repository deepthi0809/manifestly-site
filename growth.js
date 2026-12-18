/* Manifest & Bloom website: Mood & Reflection, Growth Insights, Monthly Bloom Report,
   and journal-file import (reminders are in reminders.js). Loaded before app.js; uses app.js globals
   (state, bloomPlay, save, render, esc, header, card, empty, nice, toast, today) at call time.
   Everything here stays in this browser; nothing is uploaded. */
let reportMonth = null;
let moodDraft = '';

function growthEnsureState() {
  if (!Array.isArray(state.moodCheckins)) state.moodCheckins = [];
  state.moodCheckins = state.moodCheckins.filter(m => m && typeof m === 'object' && typeof m.mood === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.date || ''));
}
function growthInput() {
  growthEnsureState();
  return {
    scripts: state.scripts, gratitude: state.gratitude, affirmations: state.affirmations, goals: state.goals, vision: state.vision,
    moods: state.moodCheckins,
    routineDates: Object.keys(state.routines || {}).filter(key => state.routines[key] && /^\d{4}-\d{2}-\d{2}/.test(key)).map(key => key.slice(0, 10)),
    affirmationDates: Object.values(state.checks || {}).filter(Boolean),
    methodDates: state.method && [state.method.text, ...(state.method.morning || []), ...(state.method.afternoon || []), ...(state.method.night || [])].some(v => String(v || '').trim()) ? [state.method.date] : [],
    games: (typeof bloomPlay === 'object' && bloomPlay?.history) || [],
  };
}

/* ---------- Mood & Reflection ---------- */
function renderMoodPage(root) {
  growthEnsureState();
  const moods = window.BloomInsights.MOODS;
  const todays = state.moodCheckins.filter(m => m.date === today());
  const recent = [...state.moodCheckins].sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || ''))).slice(0, 30);
  const info = window.BloomInsights.insights(growthInput(), today());
  const max = Math.max(1, ...info.moodBreakdown14.map(m => m.count));
  root.innerHTML = header('HOW ARE YOU, REALLY?', 'Mood & reflection', 'A gentle check-in. There are no wrong answers, and nothing here is shared.', '') +
    `<div class="card"><h3>Today’s check-in</h3>${todays.length ? `<p class="muted">You have checked in ${todays.length} time${todays.length === 1 ? '' : 's'} today. You can add another whenever your mood shifts.</p>` : ''}
    <div class="mood-chips" role="radiogroup" aria-label="Choose a mood">${moods.map(m => `<button type="button" role="radio" aria-checked="${moodDraft === m}" class="mood-chip ${moodDraft === m ? 'active' : ''}" onclick="pickMood('${esc(m)}')">${esc(m)}</button>`).join('')}</div>
    <label class="field-label" for="moodNote">A note to yourself (optional)</label><textarea id="moodNote" maxlength="2000" rows="3" placeholder="What is on your mind?"></textarea>
    <p class="form-error" id="moodError" role="alert"></p><button class="btn primary" onclick="saveMoodCheckin()">Save check-in</button></div>
    <div class="grid stack-gap"><div class="card span-6"><h3>Last 14 days</h3>${info.moodBreakdown14.length ? info.moodBreakdown14.map(m => `<div class="bar-row"><span>${esc(m.mood)}</span><div class="bar"><i style="width:${Math.round(m.count / max * 100)}%"></i></div><small>${m.count}</small></div>`).join('') : '<p class="muted">Your mood pattern will appear after a few check-ins.</p>'}</div>
    <div class="card span-6"><h3>This week</h3><div class="week-dots">${info.last7.map(d => `<span class="${d.active ? 'on' : ''}" title="${esc(nice(d.day))}">${new Date(d.day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</span>`).join('')}</div><p class="muted">Days you showed up for yourself in any way are filled in.</p></div></div>
    <div class="section-head"><h2>Recent check-ins</h2></div>${recent.length ? recent.map(m => `<div class="card entry"><div class="entry-meta">${nice(m.date)}</div><h4>${esc(m.mood)}</h4>${m.note ? `<p>${esc(m.note)}</p>` : ''}<button class="btn ghost small-btn" onclick="deleteMoodCheckin('${esc(m.id)}')">Delete</button></div>`).join('') : empty('No check-ins yet', 'Choose a word above that is closest to how you feel.')}`;
}
function pickMood(mood) { moodDraft = mood; const note = document.querySelector('#moodNote')?.value || ''; render(); const field = document.querySelector('#moodNote'); if (field) field.value = note; }
function saveMoodCheckin() {
  growthEnsureState();
  const error = document.querySelector('#moodError');
  if (!window.BloomInsights.MOODS.includes(moodDraft)) { if (error) error.textContent = 'Choose the word closest to how you feel.'; return; }
  const note = String(document.querySelector('#moodNote')?.value || '').trim().slice(0, 2000);
  state.moodCheckins.push({ id: `mood-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, date: today(), mood: moodDraft, note, createdAt: new Date().toISOString() });
  moodDraft = ''; save(); render(); toast('Check-in saved ✦');
}
function deleteMoodCheckin(id) {
  growthEnsureState();
  if (!confirm('Delete this check-in?')) return;
  state.moodCheckins = state.moodCheckins.filter(m => m.id !== id); save(); render(); toast('Check-in deleted');
}

/* ---------- Growth Insights & Monthly Bloom Report ---------- */
function renderInsightsPage(root) {
  const input = growthInput(), now = today();
  const info = window.BloomInsights.insights(input, now);
  const months = window.BloomInsights.availableMonths(input, now);
  if (!reportMonth || !months.includes(reportMonth)) reportMonth = months[0];
  const report = window.BloomInsights.monthlyReport(input, reportMonth, now);
  const c = report.counts;
  const stat = (label, value) => `<div class="report-stat"><strong>${value}</strong><span>${label}</span></div>`;
  root.innerHTML = header('LOOK BACK WITH KINDNESS', 'Growth insights', 'Patterns from your own entries, calculated on this device. Consistency matters more than perfection.', '') +
    `<div class="grid">${card('Current streak', `${info.currentStreak} day${info.currentStreak === 1 ? '' : 's'}`, '✦', 'Days in a row you showed up.')}${card('Longest streak', `${info.longestStreak} day${info.longestStreak === 1 ? '' : 's'}`, '☆', 'Your personal best so far.')}${card('Goals', `${info.achievedGoals} achieved`, '❀', `${info.openGoals} still growing.`)}</div>
    ${info.suggestions.length ? `<div class="card stack-gap"><h3>Gentle suggestions</h3><ul class="soft-list">${info.suggestions.map(s => `<li>${esc(s.text)}</li>`).join('')}</ul>${info.bestWeekday ? `<p class="muted">You most often show up on ${esc(info.bestWeekday)}s.</p>` : ''}</div>` : ''}
    <div class="section-head"><h2>Monthly Bloom Report</h2><div class="report-actions"><label class="sr-only" for="reportMonth">Month</label><select id="reportMonth" onchange="reportMonth=this.value;render()">${months.map(m => `<option value="${m}" ${m === reportMonth ? 'selected' : ''}>${esc(window.BloomInsights.monthlyReport({}, m, now).label)}</option>`).join('')}</select> <button class="btn ghost small-btn" onclick="window.print()">Print or save as PDF</button></div></div>
    <div class="card report" id="monthlyReport"><div class="eyebrow">MONTHLY BLOOM REPORT</div><h3>${esc(report.label)}</h3>
    <ul class="soft-list">${report.highlights.map(h => `<li>${esc(h)}</li>`).join('')}</ul>
    <div class="report-grid">${stat('active days', c.activeDays)}${stat('journal entries', c.journal)}${stat('gratitude notes', c.gratitude)}${stat('mood check-ins', c.moodCheckins)}${stat('routine days', c.routineDays)}${stat('Bloom Play games', c.games)}${stat('goals added', c.goalsAdded)}${stat('goals achieved', c.goalsAchieved)}${stat('longest streak', report.longestStreak)}</div>
    ${report.moodBreakdown.length ? `<h4>Moods this month</h4>${report.moodBreakdown.map(m => `<div class="bar-row"><span>${esc(m.mood)}</span><div class="bar"><i style="width:${Math.round(m.count / report.moodBreakdown[0].count * 100)}%"></i></div><small>${m.count}</small></div>`).join('')}` : ''}
    <p class="tiny">Reports describe your own activity only. They are reflections, not predictions or guarantees.</p></div>`;
}

/* ---------- Import a journal file (from this website or the Android app) ---------- */
function mergeJournalSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('This file is not a Manifest & Bloom journal export.');
  growthEnsureState();
  const objects = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object' && !Array.isArray(x)) : []);
  // Images may be inline (exports) or stored separately (imageId), so compare entries without them.
  const keyOf = item => { if (item.id) return `id:${item.id}`; const { url, imageId, ...rest } = item; return `json:${JSON.stringify(rest)}`; };
  const added = {};
  for (const kind of ['scripts', 'affirmations', 'gratitude', 'goals', 'vision']) {
    const seen = new Set(state[kind].map(keyOf));
    // Android vision items point at files on the phone, which a browser cannot open.
    const incoming = objects(raw[kind]).filter(item => kind !== 'vision' || !/^(file|content):/i.test(String(item.url || '')));
    added[kind] = 0;
    for (const item of incoming) if (!seen.has(keyOf(item))) { state[kind].push(item); seen.add(keyOf(item)); added[kind]++; }
  }
  const moodIds = new Set(state.moodCheckins.map(m => m.id));
  added.moods = 0;
  for (const m of objects(raw.moodCheckins || raw.moods)) {
    if (typeof m.mood !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(String(m.date || ''))) continue;
    const id = String(m.id || `mood-import-${m.date}-${added.moods}`);
    if (moodIds.has(id)) continue;
    state.moodCheckins.push({ id, date: m.date, mood: m.mood.slice(0, 40), note: String(m.note || '').slice(0, 2000), createdAt: m.createdAt || new Date().toISOString() });
    moodIds.add(id); added.moods++;
  }
  if (raw.routines && typeof raw.routines === 'object') for (const [k, v] of Object.entries(raw.routines)) if (!(k in state.routines) && typeof v === 'boolean') state.routines[k] = v;
  if (raw.checks && typeof raw.checks === 'object') for (const [k, v] of Object.entries(raw.checks)) if (!state.checks[k] && typeof v === 'string') state.checks[k] = v;
  if (!state.intention && typeof raw.intention === 'string') state.intention = raw.intention.slice(0, 2000);
  if (raw.bloomPlay && typeof raw.bloomPlay === 'object' && typeof bloomPlay === 'object') {
    const ids = new Set((bloomPlay.history || []).map(h => h.id));
    added.games = 0;
    for (const h of objects(raw.bloomPlay.history)) if (h.id && !ids.has(h.id) && !h.cloudSynced) { bloomPlay.history = [...(bloomPlay.history || []), h]; ids.add(h.id); added.games++; }
    bloomPlay.history = (bloomPlay.history || []).sort((a, b) => String(b.playedAt || '').localeCompare(String(a.playedAt || ''))).slice(0, 100);
  }
  return added;
}
async function importJournalFile(input) {
  const file = input?.files?.[0];
  if (!file) return;
  try {
    if (file.size > 25 * 1024 * 1024) throw new Error('This file is larger than 25 MB.');
    const added = mergeJournalSnapshot(JSON.parse(await file.text()));
    save(); if (typeof saveBloomPlay === 'function') saveBloomPlay(); render();
    await migrateInlineImages();
    const total = Object.values(added).reduce((sum, n) => sum + n, 0);
    toast(total ? `Imported ${total} new record${total === 1 ? '' : 's'}. Existing entries were kept.` : 'Nothing new to import. Your existing entries were kept.');
  } catch (error) {
    toast(error instanceof SyntaxError ? 'This file could not be read as a journal export.' : (error.message || 'Import failed. Your existing entries were not changed.'));
  } finally { if (input) input.value = ''; }
}

/* ---------- Deep links (#mood, #insights …) used by app shortcuts and the Android app ---------- */
function startPageFromHash() {
  const wanted = decodeURIComponent(location.hash.slice(1));
  return wanted && document.querySelector(`#nav [data-page="${CSS.escape(wanted)}"]`) ? wanted : 'home';
}
window.addEventListener('hashchange', () => {
  const target = startPageFromHash();
  // Unknown or empty hashes resolve to 'home'; only follow links that name a real page.
  if (page !== 'welcome' && target !== page && (target !== 'home' || location.hash === '#home')) setPage(target);
});
