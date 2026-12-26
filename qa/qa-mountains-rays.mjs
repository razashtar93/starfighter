// Mountains + crepuscular rays + vapor cone QA (v3.3.0).
// Usage: node qa/qa-mountains-rays.mjs [label] [baseUrl]
//   label defaults to "after"; use "before" on the previous build for
//   before/after screenshots from the identical viewpoint.
// Screenshots: qa/shots/mountains-<label>-landscape.png / -portrait.png
// plus a vapor-cone close shot and a space no-cone shot when supported.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'shots');
mkdirSync(OUT, { recursive: true });
const label = process.argv[2] || 'after';
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
};

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown',
  '.glb': 'model/gltf-binary', '.ogg': 'audio/ogg', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.svg': 'image/svg+xml' };
let server = null;
let baseUrl = process.argv[3];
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
console.log('baseUrl', baseUrl, 'label', label);

const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9357;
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
await send('Page.navigate', { url: `${baseUrl}?qa=mountains-${label}-${Date.now()}` });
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
check('prewarm finished', ready);

// Planet chapter, high quality so rays + vapor cone are at full strength.
// SwiftShader is slow; pixel ratio 0.6 keeps the shots timely.
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'medium'; sf.world.setQuality('medium');
  sf.world.renderer.setPixelRatio(0.3);
  const hide = document.createElement('style');
  hide.textContent = '#markers,#banner,#comms,#fade,#storyOverlay,#upgradeOverlay,#pauseOverlay,#endOverlay,#hyperspaceOverlay{display:none!important}';
  document.head.appendChild(hide);
  document.getElementById('fade').style.opacity = '0';
  sf.world.renderer.setSize(innerWidth, innerHeight, false);
  if (!sf.sim.invincible) sf.actions.devInvincible();
  sf.actions.devJump('planet'); sf.state.screen = 'paused'; })()`);
await sleep(600);

// Scenic descent viewpoint: high over the southern fields, nose toward
// the northern ranges with the sun ahead-left, full throttle so the
// vapor cone (atmosphere only) is formed. Stepped renders let the
// cone fade-in settle deterministically (large dt: SwiftShader is
// vertex-bound on the planet, so few renders at low pixel ratio).
async function poseLandscape() {
  return evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    p.x = -40; p.y = 205; p.z = 430; p.yaw = 0.42; p.pitch = -0.14; p.roll = 0.1;
    p.throttle = 1; p.speed = 132;
    sf.world.snapCamera(sf.sim);
    for (let i = 0; i < 4; i++) sf.world.render(sf.sim, 0.5);
    sf.updateHud(sf.sim, sf.world);
    return sf.world.perfInfo(); })()`);
}
const perfLand = await poseLandscape();
await sleep(250);
await shot(`mountains-${label}-landscape.png`);
console.log('landscape perf', JSON.stringify(perfLand));

await send('Emulation.setDeviceMetricsOverride',
  { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sleep(700);
await evaluate(`(() => { const sf = window.__starfighter;
  sf.world.renderer.setPixelRatio(0.4);
  sf.world.renderer.setSize(innerWidth, innerHeight, false); })()`);
const perfPort = await poseLandscape();
await sleep(250);
await shot(`mountains-${label}-portrait.png`);
console.log('portrait perf', JSON.stringify(perfPort));


// Engine rear view (both labels): space, full throttle, chase camera
// behind the ship — side nacelles vs center trapezoid must read clearly.
await send('Emulation.setDeviceMetricsOverride',
  { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
await sleep(500);
await evaluate(`(() => { const sf = window.__starfighter;
  sf.actions.devJump('boss'); sf.state.screen = 'paused';
  const p = sf.sim.player;
  p.x = 0; p.y = 80; p.z = 300; p.yaw = 0; p.pitch = 0; p.roll = 0;
  p.throttle = 1; p.speed = 132;
  sf.world.snapCamera(sf.sim);
  for (let i = 0; i < 4; i++) sf.world.render(sf.sim, 0.5);
  sf.updateHud(sf.sim, sf.world); })()`);
await sleep(250);
await shot(`engines-${label}-rear.png`);

if (label === 'after') {
  // Feature checks only exist on the new build.
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.actions.devJump('planet'); sf.state.screen = 'paused';
    const p = sf.sim.player;
    p.x = -40; p.y = 205; p.z = 430; p.yaw = 0.42; p.pitch = -0.14;
    p.throttle = 1; p.speed = 132;
    sf.world.snapCamera(sf.sim);
    for (let i = 0; i < 4; i++) sf.world.render(sf.sim, 0.5); })()`);
  const info = await evaluate(`(() => { const sf = window.__starfighter;
    return typeof sf.world.atmosphereInfo === 'function'
      ? sf.world.atmosphereInfo() : null; })()`);
  console.log('atmosphereInfo planet/full-throttle', JSON.stringify(info));
  check('crepuscular rays visible on planet at medium quality',
    !!info && info.raysVisible && info.rayCount > 0);
  check('vapor cone formed in atmosphere above speed threshold',
    !!info && info.vaporCone > 0.5, info && `cone=${info.vaporCone}`);

  // Quality gating: low tier removes rays and cone.
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.state.settings.quality = 'low'; sf.world.setQuality('low');
    for (let i = 0; i < 6; i++) sf.world.render(sf.sim, 0.2); })()`);
  const low = await evaluate(`window.__starfighter.world.atmosphereInfo()`);
  console.log('atmosphereInfo low quality', JSON.stringify(low));
  check('low quality disables rays + vapor cone',
    !low.raysVisible && low.vaporCone < 0.05);

  // Space: no air, never a vapor cone, even at full speed.
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.state.settings.quality = 'medium'; sf.world.setQuality('medium');
    sf.world.renderer.setPixelRatio(0.4);
    sf.world.renderer.setSize(innerWidth, innerHeight, false);
    sf.actions.devJump('boss');
    const p = sf.sim.player;
    p.throttle = 1; p.speed = 132;
    sf.world.snapCamera(sf.sim);
    for (let i = 0; i < 4; i++) sf.world.render(sf.sim, 0.5); })()`);
  await sleep(250);
  const space = await evaluate(`window.__starfighter.world.atmosphereInfo()`);
  console.log('atmosphereInfo space/full-throttle', JSON.stringify(space));
  check('no vapor cone in space at any speed', space.vaporCone < 0.01);
  check('no planet rays in space scene', !space.raysVisible);
  await shot(`mountains-${label}-space-no-cone.png`);

  // Destructible asteroid: weaken one rock, shoot it through the real
  // laser path, expect fragments + explosion, screenshot the debris.
  const ast = await evaluate(`(() => { const sf = window.__starfighter, sim = sf.sim;
    sf.actions.devJump('boss'); sf.state.screen = 'paused'; // space zone
    sim.enemies = [];
    const rock = sim.asteroids.find((r) => r.alive !== false);
    const p = sim.player;
    p.x = rock.x; p.y = rock.y; p.z = rock.z + rock.r + 120;
    p.yaw = 0; p.pitch = 0; p.roll = 0; p.throttle = 0.2; p.speed = 55;
    rock.hp = 5; // one laser hit from breaking
    const before = { alive: rock.alive !== false, fragments: (sim.rockFragments || []).length };
    for (let i = 0; i < 40 && rock.alive !== false; i++) {
      sf.step(1 / 60, { steerX: 0, steerY: 0, fire: true, throttle: 0.2 });
      p.x = rock.x; p.y = rock.y; p.z = rock.z + rock.r + 120; p.yaw = 0; p.pitch = 0;
    }
    for (let i = 0; i < 18; i++) {
      sf.step(1 / 60, { steerX: 0, steerY: 0, fire: false, throttle: 0.2 });
    }
    sf.world.snapCamera(sim);
    for (let i = 0; i < 3; i++) sf.world.render(sim, 0.2);
    return { before, aliveAfter: rock.alive !== false,
      fragments: (sim.rockFragments || []).length,
      fragCapOk: (sim.rockFragments || []).length <= 72 }; })()`);
  console.log('asteroid destruction', JSON.stringify(ast));
  check('laser breaks asteroid, fragments remain (capped)',
    ast.before.alive && !ast.aliveAfter && ast.fragments > 0 && ast.fragCapOk);
  await sleep(200);
  await shot(`asteroid-${label}-fragments.png`);
}
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL MOUNTAINS/RAYS QA PASSED'
  : `\n${failures} QA CHECK(S) FAILED`);
ws.close(); chrome.kill(); server?.close();
process.exit(failures === 0 ? 0 : 1);
