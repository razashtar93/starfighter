// Menu opening-screen rotation glitch QA.
// Raz (2026-12-26): on the opening screen (landscape, maybe portrait too)
// during the ship's half-rotation, parts suddenly disappear and return.
// This captures renderMenu(sim, t) frame-by-frame over a full camera
// orbit (a = t*0.16 -> full turn at t ~= 39.3s) in landscape + portrait,
// hides the DOM menu so the ship is unobstructed, and writes frames +
// a contact sheet per orientation for frame-by-frame inspection.
// Usage: node qa/qa-menu-glitch.mjs [label]   (label: before|after)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const label = process.argv[2] || 'before';
const OUT = join(QA_DIR, 'shots', `menu-glitch-${label}`);
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
};

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown',
  '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  const file = path === ROOT || path.endsWith('/') ? join(ROOT, 'index.html') : path;
  if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;
console.log('baseUrl', baseUrl, 'label', label);

const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9359;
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
}

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride',
  { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: `${baseUrl}?qa=menu-glitch-${label}-${Date.now()}` });
for (let i = 0; i < 60; i++) {
  if (await evaluate('!!window.__starfighter').catch(() => false)) break;
  await sleep(500);
}
check('page booted', await evaluate('!!window.__starfighter'));
console.log('version', await evaluate(
  `document.getElementById('version').textContent.trim()`));
let ready = false;
for (let i = 0; i < 120; i++) {
  if (await evaluate(`!document.getElementById('playBtn').disabled`).catch(() => false)) {
    ready = true; break;
  }
  await sleep(1000);
}
check('prewarm finished (real ship model applied)', ready);
console.log('ship model source', await evaluate(
  `window.__starfighter.world.modelSource('ship')`));
// Inspect the real ship model's meshes: culling, material side/alpha,
// bounding spheres — the usual suspects for parts popping in/out.
const shipInfo = await evaluate(`(async () => {
  const assets = await import('/src/render/models/assets.js?v=' +
    document.getElementById('version').textContent.trim().split(' ')[1]);
  const model = assets.makeModel('ship', 27, { faceMinusZ: true });
  const rows = [];
  model.traverse((o) => { if (o.isMesh) {
    o.geometry.computeBoundingSphere();
    const bs = o.geometry.boundingSphere;
    rows.push({ name: o.name || o.geometry.type, frustumCulled: o.frustumCulled,
      side: o.material.side, transparent: o.material.transparent,
      opacity: o.material.opacity, depthWrite: o.material.depthWrite,
      bsCenter: bs.center.toArray().map((v) => +v.toFixed(2)),
      bsRadius: +bs.radius.toFixed(2),
      worldScale: o.getWorldScale(o.position.clone()).toArray().map((v) => +v.toFixed(3)) });
  } });
  return rows; })()`);
console.log('ship meshes', JSON.stringify(shipInfo, null, 1));

// Freeze the rAF loop's menu rendering by pausing screen state, hide all
// DOM overlays, then drive renderMenu(sim, t) deterministically.
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.screen = 'paused'; // stops main loop rendering over our frames
  const hide = document.createElement('style');
  hide.textContent = 'body > *:not(canvas){display:none!important}';
  document.head.appendChild(hide);
  sf.world.renderer.setPixelRatio(0.5);
  sf.world.renderer.setSize(innerWidth, innerHeight, false);
})()`);

const TIMES = [];
const T0 = +(process.env.MENU_T0 || 0), T1 = +(process.env.MENU_T1 || 39.3);
const STEP = +(process.env.MENU_STEP || 1.31);
for (let t = T0; t <= T1 + 1e-6; t += STEP) TIMES.push(+t.toFixed(2));

async function captureOrbit(tag) {
  const stats = [];
  for (let i = 0; i < TIMES.length; i++) {
    const t = TIMES[i];
    const info = await evaluate(`(() => { const sf = window.__starfighter;
      sf.world.renderMenu(sf.sim, ${t});
      const c = sf.world.camera;
      return { cam: [c.position.x, c.position.y, c.position.z].map((v) => +v.toFixed(1)),
        drawCalls: sf.world.renderer.info.render.calls,
        triangles: sf.world.renderer.info.render.triangles }; })()`);
    await sleep(60);
    await shot(`${tag}-${String(i).padStart(2, '0')}-t${t.toFixed(1)}.png`);
    stats.push({ i, t, ...info });
    console.log(tag, i, 't=' + t, 'cam', info.cam.join(','),
      'calls', info.drawCalls, 'tris', info.triangles);
  }
  return stats;
}

const landStats = await captureOrbit('landscape');
if (process.env.MENU_LANDSCAPE_ONLY) {
  writeFileSync(join(OUT, 'stats.json'),
    JSON.stringify({ label, landscape: landStats }, null, 2));
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  console.log('frames in', OUT);
  ws.close(); chrome.kill(); server.close();
  process.exit(failures === 0 ? 0 : 1);
}

await send('Emulation.setDeviceMetricsOverride',
  { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
await sleep(700);
await evaluate(`(() => { const sf = window.__starfighter;
  sf.world.renderer.setPixelRatio(0.5);
  sf.world.renderer.setSize(innerWidth, innerHeight, false);
  sf.world.resize(); })()`);
const portStats = await captureOrbit('portrait');

writeFileSync(join(OUT, 'stats.json'),
  JSON.stringify({ label, landscape: landStats, portrait: portStats }, null, 2));
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log('frames in', OUT);
console.log(failures === 0 ? '\nMENU GLITCH CAPTURE DONE'
  : `\n${failures} CHECK(S) FAILED`);
ws.close(); chrome.kill(); server.close();
process.exit(failures === 0 ? 0 : 1);
