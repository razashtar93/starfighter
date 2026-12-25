// Attitude ladder QA: level / climb-bank / dive-bank screenshots in
// landscape + portrait, layout overlap checks vs radar/controls/score.
// Usage: node qa/qa-attitude.mjs [baseUrl] (spawns its own server).
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'shots');
mkdirSync(OUT, { recursive: true });

const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
};

// --- static server for the repo root (unless a baseUrl was given) ---
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown',
  '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml' };
let server = null;
let baseUrl = process.argv[2];
if (!baseUrl) {
  server = createServer((req, res) => {
    const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    const file = path === ROOT || path.endsWith('/') ? join(ROOT, 'index.html') : path;
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
}
console.log('baseUrl', baseUrl);

// --- headless Chromium via CDP ---
const PORT = 9353;
const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try {
    const t = await (await fetch(`http://localhost:${PORT}/json/list`)).json();
    wsUrl = t.find((x) => x.type === 'page')?.webSocketDebuggerUrl;
  } catch { /* chrome not up yet */ }
  if (!wsUrl) await sleep(200);
}
if (!wsUrl) { console.error('chrome did not start'); chrome.kill(); process.exit(2); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let msgId = 0; const pending = new Map(); const pageErrors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') {
    pageErrors.push(m.params.exceptionDetails?.exception?.description || 'exception');
  } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    pageErrors.push(m.params.args?.map((a) => a.value || a.description).join(' '));
  } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
    pageErrors.push(m.params.entry.text);
  }
});
const send = (method, params = {}) => new Promise((res) => {
  const i = ++msgId; pending.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
async function evaluate(expression) {
  const res = await send('Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) {
    throw new Error('evaluate failed: ' +
      (res.result.exceptionDetails.exception?.description || expression));
  }
  return res.result?.result?.value;
}


async function shot(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name), Buffer.from(res.result.data, 'base64'));
  console.log('shot', name);
}
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride',
  { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: `${baseUrl}?qa=attitude-${Date.now()}` });
for (let i = 0; i < 60; i++) {
  if (await evaluate('!!window.__starfighter').catch(() => false)) break;
  await sleep(500);
}
check('page booted', await evaluate('!!window.__starfighter'));
check('version 3.2.2', await evaluate(
  `document.getElementById('version').textContent.includes('3.2.2')`));
for (let i = 0; i < 90; i++) {
  if (await evaluate(`!document.getElementById('playBtn').disabled`).catch(() => false)) break;
  await sleep(1000);
}
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'low'; sf.world.setQuality('low');
  sf.actions.devJump('boss');
  const style = document.createElement('style');
  style.textContent = ':root{--sat:20px;--sab:20px;--sal:20px;--sar:20px}';
  document.head.appendChild(style); })()`);
await sleep(1000);

async function pose(pitchDeg, rollDeg, yawDeg, name) {
  await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    p.x = 0; p.y = 120; p.z = 260;
    p.pitch = ${pitchDeg} * Math.PI / 180;
    p.roll = ${rollDeg} * Math.PI / 180;
    p.yaw = ${yawDeg} * Math.PI / 180;
    sf.sim.enemies.forEach(e => { e.x += 3000; });
    sf.world.snapCamera(sf.sim);
    sf.world.render(sf.sim, 1 / 60);
    sf.updateHud(sf.sim, sf.world); })()`);
  await sleep(250);
  // Re-assert pose (the live loop may have stepped) then draw + shoot.
  await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    p.pitch = ${pitchDeg} * Math.PI / 180;
    p.roll = ${rollDeg} * Math.PI / 180;
    p.yaw = ${yawDeg} * Math.PI / 180;
    sf.updateHud(sf.sim, sf.world); })()`);
  await shot(name);
}
async function layout(label) {
  const boxes = await evaluate(`(() => {
    const ids = ['attitude','radar','fireBtn','empBtn','throttleWrap','joyBase',
      'pauseBtn','statusBox','objectiveBox','zoneLine'];
    const out = {};
    for (const id of ids) {
      const r = document.getElementById(id).getBoundingClientRect();
      out[id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return { boxes: out, w: innerWidth, h: innerHeight }; })()`);
  const a = boxes.boxes.attitude;
  check(`${label}: attitude inside safe area`,
    a.left >= 19 && a.top >= 19 && a.right <= boxes.w - 19 && a.bottom <= boxes.h - 19,
    JSON.stringify(a));
  const overlaps = [];
  for (const [id, b] of Object.entries(boxes.boxes)) {
    if (id === 'attitude') continue;
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      overlaps.push(id);
  }
  check(`${label}: attitude overlaps nothing`, overlaps.length === 0, overlaps.join(', '));
}

await pose(0, 0, 0, 'attitude-landscape-level.png');
await layout('landscape');
await pose(28, 45, -42, 'attitude-landscape-climb-bank.png'); // roll+ = bank left
await pose(-28, -45, -42, 'attitude-landscape-dive-bank.png'); // roll- = bank right
await send('Emulation.setDeviceMetricsOverride',
  { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sleep(700);
await pose(0, 0, 0, 'attitude-portrait-level.png');
await layout('portrait');
await pose(28, 45, -42, 'attitude-portrait-climb-bank.png');
await pose(-28, -45, -42, 'attitude-portrait-dive-bank.png');
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL ATTITUDE QA PASSED' : `\n${failures} QA CHECK(S) FAILED`);
ws.close(); chrome.kill(); server?.close();
process.exit(failures === 0 ? 0 : 1);
