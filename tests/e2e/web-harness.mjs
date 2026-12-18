// Shared harness for real-browser website tests: starts scripts/serve.cjs and headless Chrome
// as child processes, exposes a tiny CDP client, and always shuts both down.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// headless: false opens a visible window (needed for real push messages, which headless Chrome cannot receive).
export async function withBrowser(run, { port = 4190, debugPort = 9340, headless = true } = {}) {
  const chrome = chromeCandidates.find(p => fs.existsSync(p));
  if (!chrome) throw new Error('Chrome or Edge was not found. Set CHROME_PATH.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-e2e-'));
  const server = spawn(process.execPath, [path.join(root, 'scripts', 'serve.cjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  const browser = spawn(chrome, [...(headless ? ['--headless=new', '--disable-gpu'] : ['--window-size=480,900', '--disable-features=NativeNotifications,SystemNotifications']), '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    let targets;
    for (let i = 0; i < 40 && !targets; i++) { await sleep(250); try { targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).filter(t => t.type === 'page'); if (!targets.length) targets = null; } catch { /* starting */ } }
    if (!targets) throw new Error('Chrome DevTools endpoint did not start.');
    ws = new WebSocket(targets[0].webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0; const pending = new Map(); const errors = []; const dialogs = []; const events = [];
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.method) { events.push(m); if (events.length > 300) events.shift(); }
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
      if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
    };
    const send = (method, params = {}) => new Promise((r, reject) => { const i = ++id; const timer = setTimeout(() => { pending.delete(i); reject(new Error(`${method} timed out after 20s: ${String(params.expression || '').slice(0, 80)}`)); }, 20000); pending.set(i, m => { clearTimeout(timer); r(m); }); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable'); await send('Page.enable');
    const api = {
      base: `http://127.0.0.1:${port}/`, errors, dialogs, events, sleep, send,
      async eval(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'evaluate failed'); return r.result?.result?.value; },
      async open(pathname = '') { await send('Page.navigate', { url: `http://127.0.0.1:${port}/${pathname}` }); await sleep(3000); },
      async viewport(width, height, mobile = false, deviceScaleFactor = 1) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile }); },
      async screenshot(file) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.result.data, 'base64')); },
      async setFile(selector, file) {
        const found = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
        const objectId = found.result?.result?.objectId;
        if (!objectId) throw new Error(`No element matches ${selector}`);
        const set = await send('DOM.setFileInputFiles', { files: [file], objectId });
        if (set.error) throw new Error(set.error.message);
      },
    };
    await send('DOM.enable');
    return await run(api);
  } finally {
    try { ws?.close(); } catch { /* closed */ }
    browser.kill(); server.kill();
    await sleep(1500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }); } catch { /* Chrome may still hold files briefly */ }
  }
}

export function reporter() {
  const results = [];
  const check = (label, ok, detail = '') => { results.push({ label, ok: Boolean(ok) }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`); };
  const done = () => { const failed = results.filter(r => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} checks passed`); return failed; };
  return { check, done };
}
