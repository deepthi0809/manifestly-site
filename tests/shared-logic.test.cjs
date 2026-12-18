// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ProfileName = require(path.join(__dirname, '..', 'lib', 'profileName.js'));
const Insights = require(path.join(__dirname, '..', 'lib', 'bloomInsights.js'));

test('preferred names: Unicode letters and spaces, normalised, max 40 characters', () => {
  assert.equal(ProfileName.normalizePreferredName('  Ana   María '), 'Ana María');
  for (const ok of ['Zoë', 'محمد علي', 'प्रिया', '李 小龙', 'a'.repeat(40)]) assert.ok(ProfileName.isValidPreferredName(ok), ok);
  for (const bad of ['Rose 2', 'Rose 🌸', "O'Brien", 'Mary-Jane', 'a'.repeat(41), '', '   ', null, 42]) assert.equal(ProfileName.normalizePreferredName(bad), null, String(bad));
});

const sample = {
  scripts: [{ date: '2026-12-01', text: 'a' }, { date: '2026-12-02', text: 'b' }, { date: '2026-11-20', text: 'old' }],
  gratitude: [{ date: '2026-12-03', text: 'tea' }],
  affirmations: [{ date: '2026-12-05', text: 'I am calm' }],
  goals: [{ date: '2026-11-01', status: 'Achieved', updatedAt: '2026-12-04T10:00:00', progress: 100 }, { date: '2026-12-02', status: 'Not Started', progress: 0 }],
  vision: [],
  moods: [{ date: '2026-12-01', mood: 'Calm' }, { date: '2026-12-02', mood: 'Calm' }, { date: '2026-12-03', mood: 'Anxious' }],
  routineDates: ['2026-12-03', '2026-12-04'],
  methodDates: [],
  games: [{ playedAt: '2026-12-05T09:00:00', gameId: 'thought-flip', completed: true }, { date: '2026-12-05', gameId: 'daily:x', completed: true }, { date: '2026-12-06', gameId: 'focus-sprint', completed: false }],
};

test('monthly report counts only the selected month', () => {
  const report = Insights.monthlyReport(sample, '2026-12', '2026-12-17');
  assert.equal(report.label, 'December 2026');
  assert.equal(report.daysInMonth, 31);
  assert.equal(report.elapsedDays, 17);
  assert.deepEqual(report.counts, { journal: 2, gratitude: 1, affirmations: 1, visionItems: 0, goalsAdded: 1, goalsAchieved: 1, moodCheckins: 3, games: 1, routineDays: 2, methodDays: 0, activeDays: 5 });
  assert.equal(report.topMood, 'Calm');
  assert.equal(report.longestStreak, 5); // Dec 1-5 consecutive
  assert.equal(report.previousMonth, '2026-11');
  assert.equal(report.previousActiveDays, 2); // Nov 1 goal, Nov 20 script
  assert.ok(report.highlights.some(h => h.includes('5 of 17 days')));
});

test('monthly report for an empty month and invalid input', () => {
  const report = Insights.monthlyReport({}, '2025-02', '2026-12-17');
  assert.equal(report.daysInMonth, 28);
  assert.equal(report.counts.activeDays, 0);
  assert.match(report.highlights[0], /quiet month/);
  assert.throws(() => Insights.monthlyReport({}, 'December'), /YYYY-MM/);
});

test('streaks: current streak survives until the day ends, longest across gaps', () => {
  const days = new Set(['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-15', '2026-12-16']);
  assert.equal(Insights.currentStreak(days, '2026-12-16'), 2);
  assert.equal(Insights.currentStreak(days, '2026-12-17'), 2); // yesterday still counts
  assert.equal(Insights.currentStreak(days, '2026-12-18'), 0);
  assert.equal(Insights.longestStreak(days), 3);
  assert.equal(Insights.longestStreak(new Set(['2026-12-31', '2027-01-01'])), 2); // across a year boundary
});

test('insights: last 7 days, heavy-mood suggestion, today mood prompt', () => {
  const result = Insights.insights(sample, '2026-12-06');
  assert.equal(result.last7.length, 7);
  assert.equal(result.last7[6].day, '2026-12-06');
  assert.equal(result.currentStreak, 5);
  assert.equal(result.openGoals, 1);
  assert.ok(result.suggestions.some(s => s.id === 'goal-step'));
  assert.ok(result.suggestions.some(s => s.id === 'mood'));
  assert.ok(!result.suggestions.some(s => s.id === 'gratitude'), 'gratitude was written within 7 days');
  const heavy = Insights.insights({ moods: [{ date: '2026-12-04', mood: 'Anxious' }, { date: '2026-12-05', mood: 'Tired' }, { date: '2026-12-06', mood: 'Calm' }] }, '2026-12-06');
  assert.ok(heavy.suggestions.some(s => s.id === 'rest'));
});

test('ignores malformed records instead of throwing', () => {
  const result = Insights.insights({ scripts: [null, 5, { date: 'not a date' }, { text: 'no date' }], moods: [{ date: '2026-12-01' }], games: 'x' }, '2026-12-06');
  assert.equal(result.totalActiveDays, 0);
  assert.deepEqual(Insights.availableMonths({}, '2026-12-06'), ['2026-12']);
});
