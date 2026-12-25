// Targeted QA: real Sketchfab mothership (Tink) + crescent (Jungle Jim).
// Serve repo root first: python3 -m http.server 8124 (from the starfighter repo root)
// then: node qa/qa-real-models.mjs [baseUrl]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || `http://localhost:8124/?qa=${Date.now()}`;
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), 'shots');
mkdirSync(SHOTS, { recursive: true });
const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9349;
const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
  'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };

let wsUrl;
for (let i = 0; i < 50; i++) {
  try { const t = await (await fetch(`http://localhost:${PORT}/json/list`)).json();
    wsUrl = t.find((x) => x.type === 'page')?.webSocketDebuggerUrl; if (wsUrl) break; } catch {}
  await sleep(200);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let msgId = 0; const pending = new Map(); const pageErrors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails?.exception?.description || 'exception');
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') pageErrors.push(m.params.args?.map((a) => a.value || a.description).join(' '));
  else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') pageErrors.push(m.params.entry.text);
});
const send = (method, params = {}) => new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error('evaluate failed: ' + (res.result.exceptionDetails.exception?.description || expression));
  return res.result?.result?.value;
}
async function shot(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(SHOTS, name), Buffer.from(res.result.data, 'base64'));
  console.log('shot', name);
}

async function waitFade() {
  for (let i = 0; i < 60; i++) {
    const o = await evaluate(`parseFloat(document.getElementById('fade').style.opacity || 0)`);
    if (!o) return;
    await sleep(500);
  }
}
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: BASE });
for (let i = 0; i < 60; i++) { await sleep(500); if (await evaluate('!!window.__starfighter').catch(() => false)) break; }
for (let i = 0; i < 90; i++) {
  if (await evaluate(`!document.getElementById('playBtn').disabled`).catch(() => false)) break;
  await sleep(1000);
}
console.log('perfInfo', JSON.stringify(await evaluate(`window.__starfighter.world.perfInfo()`))); check('prewarm done portrait', await evaluate(`window.__starfighter.world.perfInfo().prewarmed`));
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'low'; sf.world.setQuality('low');
  sf.actions.devJump('boss');
  const style = document.createElement('style');
  style.id = 'qa-safe-area';
  style.textContent = ':root{--sat:59px;--sab:34px;--sal:0px;--sar:0px}';
  document.head.appendChild(style); })()`);
await sleep(1500);
const layout = await evaluate(`(() => {
  const ids = ['fireBtn','empBtn','throttleWrap','joyBase','pauseBtn','statusBox','objectiveBox','radar'];
  const boxes = {};
  for (const id of ids) {
    const r = document.getElementById(id).getBoundingClientRect();
    boxes[id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return { boxes, w: innerWidth, h: innerHeight }; })()`);
let inside = true; const overlaps = [];
for (const [id, b] of Object.entries(layout.boxes)) {
  if (b.left < -1 || b.top < 58 || b.right > layout.w + 1 || b.bottom > layout.h - 33) {
    inside = false; console.log('outside safe area:', id, JSON.stringify(b));
  }
}
const ids = Object.keys(layout.boxes);
for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
  const a = layout.boxes[ids[i]], b = layout.boxes[ids[j]];
  if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
    overlaps.push(`${ids[i]} x ${ids[j]}`);
}
check('portrait controls inside simulated safe area', inside);
check('portrait no control overlaps', overlaps.length === 0, overlaps.join(', '));
await shot('gameplay-portrait-v301.png');
const frameMs = await evaluate(`(() => { const sf = window.__starfighter;
  const times = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    sf.world.render(sf.sim, 1/60);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { median: +times[5].toFixed(1), max: +times[9].toFixed(1),
           drawCalls: sf.world.perfInfo().drawCalls };
})()`);
console.log('space render frame ms (SwiftShader):', JSON.stringify(frameMs));
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? 'ALL PORTRAIT QA PASSED' : `${failures} FAILED`);
ws.close(); chrome.kill();
process.exit(failures === 0 ? 0 : 1);
