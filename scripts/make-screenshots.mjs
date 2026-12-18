// Generates store and web-manifest screenshots from the real site with sample guest data.
// Usage: node scripts/make-screenshots.mjs   -> writes screenshots/*.png
// Phone shots are 1080x1920 (Google Play allows at most a 2:1 aspect ratio); the wide shot is 1920x1080.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBrowser } from '../tests/e2e/web-harness.mjs';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'screenshots');
fs.mkdirSync(out, { recursive: true });

const sample = `(() => {
  const d = n => { const x = new Date(); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };
  state.scripts.push({ title: 'The morning I chose myself', text: 'I woke up early, made tea and wrote three pages about the life I am building. It felt calm and clear.', category: 'Personal growth', date: d(1) }, { title: 'A promise to my future self', text: 'Small steps, every day. I am learning to trust my own pace.', category: 'Health & wellbeing', date: d(3) });
  state.gratitude.push({ title: 'Sunday walk', text: 'The light through the trees and a long call with my sister.', date: d(0) }, { title: 'Warm soup', text: 'A friend dropped by with soup when I was tired.', date: d(2) });
  state.affirmations.push({ text: 'I am becoming the best version of myself.', category: 'Personal', date: d(0) }, { text: 'I welcome calm, joy and meaningful work.', category: 'Personal', date: d(4) });
  state.goals.push({ title: 'Run my first 5K', date: d(10), status: 'In Progress', progress: 60, target: 'March' }, { title: 'Read 12 books this year', date: d(20), status: 'Achieved', progress: 100, achievedAt: new Date().toISOString() });
  const moods = ['Calm', 'Hopeful', 'Joyful', 'Grateful', 'Calm', 'Tired', 'Hopeful', 'Calm', 'Joyful', 'Grateful'];
  moods.forEach((mood, i) => state.moodCheckins.push({ id: 'shot-' + i, date: d(i), mood, note: i === 0 ? 'A gentle, steady day.' : '', createdAt: new Date().toISOString() }));
  for (let i = 0; i < 9; i++) state.routines[d(i) + 'r1'] = true;
  state.intention = 'Move gently, speak kindly, finish one meaningful thing.';
  save();
})()`;

await withBrowser(async b => {
  await b.viewport(540, 960, true, 2);
  await b.open(); await b.eval('localStorage.clear()'); await b.open();
  await b.eval(`document.querySelector('.notify-dialog [data-later]')?.click()`);
  await b.eval(`document.querySelector('#welcomeName').value='Maya';continueAsGuest()`); await b.sleep(400);
  await b.eval(sample);
  const shots = [['home', 'phone-1-home'], ['mood', 'phone-2-mood'], ['insights', 'phone-3-insights'], ['gratitude', 'phone-4-gratitude'], ['goals', 'phone-5-goals']];
  for (const [page, name] of shots) {
    await b.eval(`setPage('${page}');window.scrollTo(0,0);document.querySelector('#toast').classList.remove('show')`); await b.sleep(500);
    await b.screenshot(path.join(out, `${name}.png`));
  }
  await b.viewport(1920, 1080, false, 1);
  await b.eval(`setPage('insights');window.scrollTo(0,0)`); await b.sleep(500);
  await b.screenshot(path.join(out, 'wide-1-insights.png'));
  await b.eval('localStorage.clear()');
}, { port: 4195, debugPort: 9345 });
console.log(`Screenshots written to ${out}`);
