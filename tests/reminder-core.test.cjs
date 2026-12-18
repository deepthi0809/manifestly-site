const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../lib/reminderCore.js');

const config = {
  name: 'Seetha',
  personal: [
    { id: 'rem-a', kind: 'journaling', time: '21:30', enabled: true },
    { id: 'rem-b', kind: 'custom', label: 'time to drink water', time: '21:30', enabled: true },
    { id: 'rem-c', kind: 'manifestation', time: '07:00', enabled: false },
  ],
  angel: { '11:11': true, '15:33': false, '23:11': true },
};

test('messages greet the user by name', () => {
  assert.equal(core.messageFor({ kind: 'manifestation' }, 'Seetha'), "Hi Seetha, it's your manifestation time ✨");
  assert.equal(core.messageFor({ kind: 'journaling' }, 'Shiv'), "Hi Shiv, it's your journaling time ✨");
  assert.equal(core.messageFor({ kind: 'custom', label: 'time to stretch' }, ''), 'Hi there, time to stretch ✨');
  assert.equal(core.messageFor({ kind: 'unknown' }, 'Asha'), "Hi Asha, it's your me time ✨");
});

test('schedule times include only enabled reminders and switched-on angel times', () => {
  assert.deepEqual(core.scheduleTimes(config), ['11:11', '21:30', '23:11']);
  assert.deepEqual(core.scheduleTimes({ personal: [], angel: { '11:11': false, '15:33': false, '23:11': false } }), []);
  assert.deepEqual(core.scheduleTimes({}), ['11:11', '15:33', '23:11']);
});

test('due reminders: window, dedupe and affirmations', () => {
  const at = (h, m) => new Date(2026, 11, 18, h, m);
  const due = core.dueReminders(config, at(21, 31), {}, { before: 3, after: 1 });
  assert.deepEqual(due.map(d => d.body), ["Hi Seetha, it's your journaling time ✨", 'Hi Seetha, time to drink water ✨']);
  assert.equal(due[0].key, 'rem-a@2026-12-18');
  assert.equal(due[0].page, 'script');
  assert.equal(core.dueReminders(config, at(21, 31), { 'rem-a@2026-12-18': true, 'rem-b@2026-12-18': true }).length, 0);
  assert.equal(core.dueReminders(config, at(21, 35), {}, { before: 3 }).length, 0);
  assert.equal(core.dueReminders(config, at(21, 29), {}, { before: 3, after: 1 }).length, 2, 'a push arriving a little early still shows');
  const angel = core.dueReminders(config, at(11, 11));
  assert.equal(angel.length, 1);
  assert.equal(angel[0].title, '11:11 ✦ Good vibes');
  assert.ok(core.GOOD_VIBES.includes(angel[0].body));
  assert.equal(core.dueReminders(config, at(15, 33)).length, 0, '3:33 is switched off');
  assert.equal(core.dueReminders(config, at(7, 0)).length, 0, 'disabled reminder');
});

test('affirmations differ by slot and by day', () => {
  assert.equal(new Set([0, 1, 2].map(i => core.affirmationFor('2026-12-18', i))).size, 3);
  assert.notEqual(core.affirmationFor('2026-12-18', 0), core.affirmationFor('2026-12-19', 0));
  assert.ok(core.GOOD_VIBES.length >= 21);
});

test('pruneFired keeps only the last three days', () => {
  const fired = { 'a@2026-12-18': true, 'b@2026-12-16': true, 'c@2026-12-15': true, __last: 1 };
  assert.deepEqual(core.pruneFired(fired, new Date(2026, 11, 18, 9)), { 'a@2026-12-18': true, 'b@2026-12-16': true });
});
