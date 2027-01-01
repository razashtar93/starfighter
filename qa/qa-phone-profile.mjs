// Phone-profile QA harness (v3.3.1, Raz: the game is for phone
// hardware — every change must account for phone performance).
// Runs the real game headless at a large-phone landscape viewport with
// CDP CPU throttling, and FAILS when a scene exceeds its hard budget:
// draw calls, triangles, JS heap. Budgets are set from measured
// v3.3.1 numbers + headroom; raising one needs a deliberate edit here
// with the phone cost stated. Headless SwiftShader frame times are
// NOT phone FPS — they only prove the page runs; real-device numbers
// come from ?telemetry=1 on Raz's iPhone (FPS / frame p95 / draws /
// tris / quality tier overlay).
// Usage: node qa/qa-phone-profile.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'shots');
mkdirSync(OUT, { recursive: true });
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
};
// Hard phone budgets per scene (medium quality = the auto tier-1 /
// user-medium profile a struggling phone actually runs).
const BUDGETS = {
  menu:   { drawCalls: 90,  triangles: 200_000 },
  space:  { drawCalls: 260, triangles: 600_000 },
  planet: { drawCalls: 340, triangles: 2_600_000 },
  heapMB: 150,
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

const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9361;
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

await send('Page.enable'); await send('Runtime.enable');
await send('Log.enable'); await send('Performance.enable');
// Large phone landscape (iPhone Pro Max class CSS pixels), DPR 2 —
// the renderer caps pixel ratio itself (auto tier 0: 1.75).
await send('Emulation.setDeviceMetricsOverride',
  { width: 932, height: 430, deviceScaleFactor: 2, mobile: true });
// CPU throttling: 4x slowdown approximates a mid phone CPU vs desktop
// for JS/sim cost. GPU here is SwiftShader (software), so frame times
// are reported for regression only, never as phone FPS.
await send('Emulation.setCPUThrottlingRate', { rate: 4 });
await send('Page.navigate', { url: `${baseUrl}?qa=phone-profile-${Date.now()}` });
for (let i = 0; i < 80; i++) {
  if (await evaluate('!!window.__starfighter').catch(() => false)) break;
  await sleep(500);
}
check('page booted', await evaluate('!!window.__starfighter'));
console.log('version', await evaluate(
  `document.getElementById('version').textContent.trim()`));
// Stop the menu orbit render + drop SwiftShader fill while loading:
// software GL at DPR 2 would starve model parsing under CPU throttle
// (the phone GPU is not what this harness measures).
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.screen = 'paused';
  sf.world.renderer.setPixelRatio(0.5);
  sf.world.renderer.setSize(innerWidth, innerHeight, false); })()`);
let ready = false;
for (let i = 0; i < 180; i++) {
  if (await evaluate(`!document.getElementById('playBtn').disabled`).catch(() => false)) {
    ready = true; break;
  }
  await sleep(1000);
}
check('prewarm finished under CPU throttle', ready);
let modelsReady = false;
for (let i = 0; i < 180; i++) {
  const a = await evaluate(
    `window.__starfighter.world.atmosphereInfo().engineAnchors[0]?.x`).catch(() => null);
  if (Math.abs(a) === 11.3) { modelsReady = true; break; } // real Blue Arrow applied
  await sleep(1000);
}
console.log('modelsLoaded', await evaluate(
  `window.__starfighter.world.modelsLoaded`),
  'shipSource', await evaluate(
  `window.__starfighter.world.modelSource('ship')`));
check('real models applied before measuring budgets', modelsReady);

await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.screen = 'paused';
  sf.state.settings.quality = 'medium'; sf.world.setQuality('medium');
  sf.world.renderer.setPixelRatio(0.5); // SwiftShader fill is not the phone GPU
  sf.world.renderer.setSize(innerWidth, innerHeight, false); })()`);

async function measure(tag, setupExpr) {
  const info = await evaluate(`(() => { const sf = window.__starfighter;
    ${setupExpr}
    const t0 = performance.now();
    sf.world.render(sf.sim, 0.016);
    const renderMs = performance.now() - t0;
    const perf = sf.world.perfInfo();
    return { ...perf, renderMs: Math.round(renderMs),
      atmo: sf.world.atmosphereInfo() }; })()`);
  const b = BUDGETS[tag];
  console.log(tag, JSON.stringify(info));
  check(`${tag} draw calls <= ${b.drawCalls}`, info.drawCalls <= b.drawCalls,
    `${info.drawCalls} draws`);
  check(`${tag} triangles <= ${(b.triangles / 1e6).toFixed(2)}M`,
    info.triangles <= b.triangles, `${(info.triangles / 1e6).toFixed(2)}M tris`);
  return info;
}

// Menu orbit frame (hero light + ship + space backdrop).
const menuInfo = await evaluate(`(() => { const sf = window.__starfighter;
  sf.world.renderMenu(sf.sim, 14.4); // dark side of the orbit
  return sf.world.perfInfo(); })()`);
console.log('menu', JSON.stringify(menuInfo));
check(`menu draw calls <= ${BUDGETS.menu.drawCalls}`,
  menuInfo.drawCalls <= BUDGETS.menu.drawCalls, `${menuInfo.drawCalls} draws`);
check('menu triangles within budget',
  menuInfo.triangles <= BUDGETS.menu.triangles,
  `${(menuInfo.triangles / 1000).toFixed(0)}k tris`);

// Space combat frame.
await measure('space', `sf.actions.devJump('boss');
  const p = sf.sim.player; p.x = 0; p.y = 80; p.z = 300;
  p.yaw = 0; p.pitch = 0; p.roll = 0; p.throttle = 1; p.speed = 132;
  sf.world.snapCamera(sf.sim);`);

// Planet frame at full throttle: rays + vapor cone active (the v3.3.0
// additions under audit), medium quality.
const planet = await measure('planet', `sf.actions.devJump('planet');
  const p = sf.sim.player; p.x = -40; p.y = 205; p.z = 430;
  p.yaw = 0.42; p.pitch = -0.14; p.roll = 0.1; p.throttle = 1; p.speed = 132;
  sf.world.snapCamera(sf.sim);
  for (let i = 0; i < 4; i++) sf.world.render(sf.sim, 0.5);`);
check('planet rays shed to medium count (<=6)', planet.atmo.rayCount <= 6,
  `rays=${planet.atmo.rayCount}`);
check('vapor cone active in atmosphere (sanity)', planet.atmo.vaporCone > 0.5);

// Governor low tier must shed the expensive transparent effects.
const low = await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'auto'; sf.world.setQuality('auto');
  sf.world.setQualityTier(2);
  for (let i = 0; i < 4; i++) sf.world.render(sf.sim, 0.5);
  return { perf: sf.world.perfInfo(), atmo: sf.world.atmosphereInfo() }; })()`);
console.log('planet low tier', JSON.stringify(low));
check('governor tier 2: rays off, cone off, post off',
  !low.atmo.raysVisible && low.atmo.vaporCone < 0.05 && !low.perf.postEnabled);

// JS heap budget (CDP Performance metrics).
const metrics = await send('Performance.getMetrics');
const heap = metrics.result.metrics.find((m) => m.name === 'JSHeapUsedSize');
const heapMB = heap ? heap.value / 1048576 : null;
console.log('JS heap MB', heapMB?.toFixed(1));
check(`JS heap <= ${BUDGETS.heapMB}MB`, heapMB !== null && heapMB <= BUDGETS.heapMB);

check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
writeFileSync(join(OUT, 'phone-profile.json'),
  JSON.stringify({ budgets: BUDGETS, menu: menuInfo, planet, low, heapMB }, null, 2));
console.log(failures === 0 ? '\nALL PHONE-PROFILE BUDGETS PASSED'
  : `\n${failures} PHONE-PROFILE CHECK(S) FAILED`);
ws.close(); chrome.kill(); server.close();
process.exit(failures === 0 ? 0 : 1);
