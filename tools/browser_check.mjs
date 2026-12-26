// Headless Chrome driver over the DevTools protocol (no dependencies; Node 22+).
// Usage: node tools/browser_check.mjs <url> [--wait ms] [--eval "js"]... [--shot out.png] [--size WxH]
//        [--shot-at ms:file.png]... [--click x,y@ms]... [--drag x1,y1,x2,y2@ms]... [--reduced-motion]
// Prints one JSON object: { console: [...], exceptions: [...], evals: [...] }.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const url = args[0];
const opt = { wait: 3000, evals: [], shots: [], size: '1100x700', clicks: [], drags: [] };
for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if (a === '--wait') opt.wait = Number(args[++i]);
  else if (a === '--eval') opt.evals.push(args[++i]);
  else if (a === '--shot') opt.shots.push({ at: null, file: args[++i] });
  else if (a === '--shot-at') { const [t, f] = args[++i].split(/:(.+)/); opt.shots.push({ at: Number(t), file: f }); }
  else if (a === '--size') opt.size = args[++i];
  else if (a === '--click') { const [p, t] = args[++i].split('@'); opt.clicks.push({ p: p.split(',').map(Number), at: Number(t) }); }
  else if (a === '--drag') { const [p, t] = args[++i].split('@'); opt.drags.push({ p: p.split(',').map(Number), at: Number(t) }); }
}
const [W, H] = opt.size.split('x').map(Number);
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'cdp-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${port}`, `--window-size=${W},${H}`, '--enable-unsafe-swiftshader', ...(args.includes('--reduced-motion') ? ['--force-prefers-reduced-motion'] : []), 'about:blank'], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getWs() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(150);
  }
  throw new Error('chrome did not start');
}

const ws = new WebSocket(await getWs());
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const report = { console: [], exceptions: [], evals: [] };
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  else if (d.method === 'Runtime.consoleAPICalled') {
    const text = d.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (['error', 'warning', 'assert'].includes(d.params.type)) report.console.push(`${d.params.type}: ${text}`);
  } else if (d.method === 'Runtime.exceptionThrown') {
    report.exceptions.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  } else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') {
    report.console.push(`log-error: ${d.params.entry.text} ${d.params.entry.url || ''}`);
  }
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: Number(process.env.DPR || 1), mobile: false });
await send('Page.navigate', { url });

const shot = async (file) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(file, Buffer.from(r.result.data, 'base64'));
};
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });

const events = [
  ...opt.shots.filter((s) => s.at !== null).map((s) => ({ at: s.at, run: () => shot(s.file) })),
  ...opt.clicks.map((c) => ({ at: c.at, run: async () => { await mouse('mousePressed', c.p[0], c.p[1]); await mouse('mouseReleased', c.p[0], c.p[1]); } })),
  ...opt.drags.map((d) => ({ at: d.at, run: async () => {
    await mouse('mousePressed', d.p[0], d.p[1]);
    for (let k = 1; k <= 8; k++) await mouse('mouseMoved', d.p[0] + ((d.p[2] - d.p[0]) * k) / 8, d.p[1] + ((d.p[3] - d.p[1]) * k) / 8);
    await mouse('mouseReleased', d.p[2], d.p[3]);
  } })),
].sort((a, b) => a.at - b.at);
const t0 = Date.now();
for (const e of events) { await sleep(Math.max(0, e.at - (Date.now() - t0))); await e.run(); }
await sleep(Math.max(0, opt.wait - (Date.now() - t0)));
for (const expr of opt.evals) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  report.evals.push(r.result.exceptionDetails ? { error: r.result.exceptionDetails.exception?.description } : r.result.result.value);
}
for (const s of opt.shots.filter((s) => s.at === null)) await shot(s.file);
console.log(JSON.stringify(report));
ws.close();
chrome.kill();
process.exit(0);
