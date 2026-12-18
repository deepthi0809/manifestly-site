// Shared, dependency-free insight and monthly-report logic for the website and the Android app.
// Loaded by the website as a classic script (window.BloomInsights) and imported by the app.
// It only reads data that is already on the device; nothing here uploads or stores anything.
(function (root) {
  const MOODS = ['Calm', 'Hopeful', 'Joyful', 'Grateful', 'Tired', 'Anxious', 'Mixed', 'Not sure'];
  const HEAVY_MOODS = new Set(['Tired', 'Anxious']);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  const pad = n => String(n).padStart(2, '0');
  const formatDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseDate = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (key, n) => { const d = parseDate(key); d.setDate(d.getDate() + n); return formatDate(d); };

  // Accepts 'YYYY-MM-DD', a full ISO timestamp or a Date and returns the local calendar day.
  function dayKey(value) {
    if (!value) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : formatDate(value);
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : formatDate(parsed);
  }
  const monthOf = key => (key ? key.slice(0, 7) : null);
  const list = value => (Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []);

  // Builds the common shape from either platform's data.
  // input: { scripts, gratitude, affirmations, goals, vision, moods, routineDates, methodDates, games, affirmationDates }
  function normalize(input = {}) {
    const dated = items => list(items).map(item => ({ ...item, day: dayKey(item.date || item.createdAt || item.updatedAt) })).filter(item => item.day);
    return {
      scripts: dated(input.scripts),
      gratitude: dated(input.gratitude),
      affirmations: dated(input.affirmations),
      goals: dated(input.goals),
      vision: dated(input.vision),
      moods: list(input.moods).map(m => ({ ...m, day: dayKey(m.date || m.createdAt) })).filter(m => m.day && typeof m.mood === 'string'),
      games: list(input.games).filter(g => g.completed !== false && g.completed !== 0 && !String(g.gameId || '').startsWith('daily:'))
        .map(g => ({ ...g, day: dayKey(g.date || g.playedAt) })).filter(g => g.day),
      routineDates: [...new Set((input.routineDates || []).map(dayKey).filter(Boolean))],
      methodDates: [...new Set((input.methodDates || []).map(dayKey).filter(Boolean))],
      affirmationDates: [...new Set((input.affirmationDates || []).map(dayKey).filter(Boolean))],
    };
  }

  function activeDays(data) {
    const days = new Set();
    for (const key of ['scripts', 'gratitude', 'affirmations', 'goals', 'vision', 'moods', 'games']) for (const item of data[key]) days.add(item.day);
    for (const key of ['routineDates', 'methodDates', 'affirmationDates']) for (const day of data[key]) days.add(day);
    return days;
  }

  // Consecutive active days ending today, or ending yesterday so a streak is not "lost" before the day is over.
  function currentStreak(days, today) {
    let cursor = days.has(today) ? today : addDays(today, -1);
    let count = 0;
    while (days.has(cursor)) { count++; cursor = addDays(cursor, -1); }
    return count;
  }
  function longestStreak(days) {
    const sorted = [...days].sort();
    let best = 0, run = 0, previous = null;
    for (const day of sorted) { run = previous && addDays(previous, 1) === day ? run + 1 : 1; best = Math.max(best, run); previous = day; }
    return best;
  }
  function moodBreakdown(moods) {
    const counts = new Map();
    for (const m of moods) counts.set(m.mood, (counts.get(m.mood) || 0) + 1);
    return [...counts.entries()].map(([mood, count]) => ({ mood, count })).sort((a, b) => b.count - a.count || a.mood.localeCompare(b.mood));
  }
  const goalAchievedDay = goal => (goal.status === 'Achieved' ? dayKey(goal.achievedAt || goal.updatedAt || goal.date) : null);

  function monthlyReport(input, month, today = formatDate(new Date())) {
    if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('Month must be in YYYY-MM format.');
    const data = normalize(input);
    const inMonth = items => items.filter(item => monthOf(item.day) === month);
    const [year, monthNumber] = month.split('-').map(Number);
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const allActive = activeDays(data);
    const monthActive = new Set([...allActive].filter(day => monthOf(day) === month));
    const previousMonth = formatDate(new Date(year, monthNumber - 2, 1)).slice(0, 7);
    const previousActive = [...allActive].filter(day => monthOf(day) === previousMonth).length;
    const moods = inMonth(data.moods);
    const breakdown = moodBreakdown(moods);
    const counts = {
      journal: inMonth(data.scripts).length,
      gratitude: inMonth(data.gratitude).length,
      affirmations: inMonth(data.affirmations).length,
      visionItems: inMonth(data.vision).length,
      goalsAdded: inMonth(data.goals).length,
      goalsAchieved: data.goals.filter(goal => monthOf(goalAchievedDay(goal)) === month).length,
      moodCheckins: moods.length,
      games: inMonth(data.games).length,
      routineDays: data.routineDates.filter(day => monthOf(day) === month).length,
      methodDays: data.methodDates.filter(day => monthOf(day) === month).length,
      activeDays: monthActive.size,
    };
    const isCurrentMonth = month === today.slice(0, 7);
    const elapsedDays = isCurrentMonth ? Number(today.slice(8, 10)) : daysInMonth;
    const highlights = [];
    if (!monthActive.size) highlights.push('A quiet month. Whenever you return, your space is here for you.');
    else {
      highlights.push(`You showed up for yourself on ${monthActive.size} of ${elapsedDays} day${elapsedDays === 1 ? '' : 's'}.`);
      if (counts.gratitude) highlights.push(`You noticed ${counts.gratitude} moment${counts.gratitude === 1 ? '' : 's'} of gratitude.`);
      if (counts.goalsAchieved) highlights.push(`You celebrated ${counts.goalsAchieved} achieved goal${counts.goalsAchieved === 1 ? '' : 's'}.`);
      if (breakdown[0]) highlights.push(`Your most frequent check-in mood was ${breakdown[0].mood.toLowerCase()}.`);
      if (previousActive && monthActive.size > previousActive) highlights.push(`That is ${monthActive.size - previousActive} more active day${monthActive.size - previousActive === 1 ? '' : 's'} than last month.`);
    }
    return {
      month, label: `${MONTHS[monthNumber - 1]} ${year}`, daysInMonth, elapsedDays, counts,
      moodBreakdown: breakdown, topMood: breakdown[0]?.mood || null,
      longestStreak: longestStreak(monthActive), previousMonth, previousActiveDays: previousActive, highlights,
    };
  }

  function insights(input, today = formatDate(new Date())) {
    const data = normalize(input);
    const days = activeDays(data);
    const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map(day => ({ day, active: days.has(day) }));
    const recentMoods = data.moods.filter(m => m.day > addDays(today, -14) && m.day <= today);
    const weekdayCounts = Array(7).fill(0);
    for (const day of days) weekdayCounts[parseDate(day).getDay()]++;
    const bestWeekday = days.size ? WEEKDAYS[weekdayCounts.indexOf(Math.max(...weekdayCounts))] : null;
    const openGoals = data.goals.filter(goal => goal.status !== 'Achieved');
    const suggestions = [];
    const sinceWeek = addDays(today, -6);
    if (!data.gratitude.some(g => g.day >= sinceWeek)) suggestions.push({ id: 'gratitude', text: 'Write down one small thing you appreciated this week.' });
    if (recentMoods.length >= 3 && recentMoods.filter(m => HEAVY_MOODS.has(m.mood)).length / recentMoods.length >= 0.5) suggestions.push({ id: 'rest', text: 'Recent check-ins feel heavy. A slower day, a short walk or the Calm Corner may help. If things feel hard for a while, consider talking to someone you trust.' });
    if (openGoals.some(goal => !Number(goal.progress))) suggestions.push({ id: 'goal-step', text: 'Pick one goal and choose the smallest next step you could take today.' });
    if (!data.moods.some(m => m.day === today)) suggestions.push({ id: 'mood', text: 'Check in with how you feel today. There are no wrong answers.' });
    return {
      today, currentStreak: currentStreak(days, today), longestStreak: longestStreak(days), totalActiveDays: days.size,
      last7, activeLast7: last7.filter(d => d.active).length, moodBreakdown14: moodBreakdown(recentMoods), bestWeekday,
      openGoals: openGoals.length, achievedGoals: data.goals.length - openGoals.length, suggestions,
    };
  }

  // Months that have any activity, newest first, always including the current month.
  function availableMonths(input, today = formatDate(new Date())) {
    const months = new Set([today.slice(0, 7)]);
    for (const day of activeDays(normalize(input))) months.add(monthOf(day));
    return [...months].sort().reverse();
  }

  const api = { MOODS, dayKey, normalize, monthlyReport, insights, availableMonths, currentStreak, longestStreak };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BloomInsights = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
