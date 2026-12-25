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
const PORT = 9347;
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
// v3.0.1 QA: deadzone chase camera (ship offsets in a stable frame) +
// terrain crash (explosion, then defeat screen). Serve repo root first:
// python3 -m http.server 8124 (from the starfighter repo root), then
// node qa/qa-camera-crash.mjs [baseUrl]
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: BASE });
for (let i = 0; i < 60; i++) { await sleep(500); if (await evaluate('!!window.__starfighter').catch(() => false)) break; }
check('page booted', await evaluate('!!window.__starfighter'));
check('version 3.0.1', await evaluate(`document.getElementById('version').textContent.includes('3.0.1')`));
await shot('loading-menu-v301.png');
// Prewarm must finish on the menu and unlock Launch.
let prewarmDone = false;
for (let i = 0; i < 90; i++) {
  prewarmDone = await evaluate(`!document.getElementById('playBtn').disabled &&
    window.__starfighter.world.perfInfo().prewarmed`).catch(() => false);
  if (prewarmDone) break;
  await sleep(1000);
}
check('prewarm finished, Launch unlocked', prewarmDone);
console.log('perfInfo', JSON.stringify(await evaluate(`window.__starfighter.world.perfInfo()`)));
await shot('menu-ready-v301.png');
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'low'; sf.world.setQuality('low'); // SwiftShader speed; layout/camera identical
  sf.actions.devJump('boss'); })()`);
await sleep(900);

// Park high over the fields, level, slow; snap frame; then steer.
async function parkAndSteer(steerX, steerY, label) {
  await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    p.x = 0; p.y = 60; p.z = 260; p.yaw = 0; p.pitch = 0; p.roll = 0;
    p.steerX = 0; p.steerY = 0; p.throttle = 0.15; p.speed = 55;
    sf.input.throttle = 0.15; sf.input.steerX = ${steerX}; sf.input.steerY = ${steerY};
    sf.world.snapCamera(sf.sim); })()`);
  await sleep(200);
  // Drive sim+camera deterministically ~0.6s (headless fps is far below
  // real time, so render steps are driven explicitly at 60Hz).
  await evaluate(`(() => { const sf = window.__starfighter;
    for (let i = 0; i < 36; i++) {
      sf.step(1/60, { steerX: ${steerX}, steerY: ${steerY}, fire: false, ball: false });
      sf.world.render(sf.sim, 1/60);
    } })()`);
  await sleep(250);
  const info = await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    const ndc = sf.world.project(p.x, p.y, p.z);
    return { ...sf.world.cameraInfo(), shipYaw: p.yaw, shipPitch: p.pitch, roll: p.roll,
             nx: ndc.nx, ny: ndc.ny }; })()`);
  console.log(label, JSON.stringify(Object.fromEntries(
    Object.entries(info).map(([k, v]) => [k, +v.toFixed(3)]))));
  await shot(`steer-${label}-v301.png`);
  return info;
}
const center = await parkAndSteer(0, 0, 'center');
check('centered when not steering', Math.abs(center.nx) < 0.08 && Math.abs(center.ny) < 0.35,
  `nx=${center.nx.toFixed(2)} ny=${center.ny.toFixed(2)}`);
const right = await parkAndSteer(1, 0, 'right');
check('steer right: ship offset right in frame', right.nx > 0.1, `nx=${right.nx.toFixed(2)}`);
check('steer right: camera yaw lags ship yaw',
  Math.abs(right.shipYaw - right.yaw) > 0.1 && Math.abs(right.yaw) < Math.abs(right.shipYaw),
  `shipYaw=${right.shipYaw.toFixed(2)} camYaw=${right.yaw.toFixed(2)}`);
check('steer right: ship banks', right.roll < -0.4, `roll=${right.roll.toFixed(2)}`);
const left = await parkAndSteer(-1, 0, 'left');
check('steer left: ship offset left in frame', left.nx < -0.1, `nx=${left.nx.toFixed(2)}`);
const up = await parkAndSteer(0, 1, 'up');
check('steer up: ship above center', up.ny > center.ny + 0.08, `ny=${up.ny.toFixed(2)} vs center ${center.ny.toFixed(2)}`);
const down = await parkAndSteer(0, -1, 'down');
check('steer down: ship below center', down.ny < center.ny - 0.08, `ny=${down.ny.toFixed(2)} vs center ${center.ny.toFixed(2)}`);
await evaluate(`(() => { window.__starfighter.input.steerX = 0; window.__starfighter.input.steerY = 0; })()`);

// Crash: dive into the ground; explosion first, defeat panel ~1.5s later.
await evaluate(`window.__starfighter.actions.devJump('planet')`);
await sleep(900);
await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
  p.x = 240; p.z = -420; p.y = 130; p.yaw = 0; p.pitch = -0.95; p.roll = 0;
  p.throttle = 0.9; p.speed = 115; sf.input.throttle = 0.9;
  sf.world.snapCamera(sf.sim); })()`);
await sleep(300);
await evaluate(`(() => { const sf = window.__starfighter;
  for (let i = 0; i < 120 && !sf.sim.over; i++)
    sf.step(1/60, { steerX: 0, steerY: 0, fire: false, ball: false }); })()`);
await evaluate(`(() => { const sf = window.__starfighter; for (let i = 0; i < 24; i++) sf.world.render(sf.sim, 1/60); })()`);
await sleep(400);
check('crash ends game in defeat', await evaluate(
  `window.__starfighter.sim.over === 'defeat' && window.__starfighter.sim.defeatReason === 'crash'`));
await shot('crash-explosion-v301.png');
await sleep(2200);
check('defeat screen after explosion', await evaluate(
  `window.__starfighter.state.screen === 'defeat' &&
   !document.getElementById('endOverlay').hidden &&
   document.getElementById('endTitle').textContent.includes('Crashed')`));
await shot('crash-defeat-v301.png');

// Portrait gameplay + safe-area/no-overlap (simulated insets).
await evaluate(`document.getElementById('restartBtn').click()`);
await sleep(600);
await evaluate(`(() => { const sf = window.__starfighter;
  sf.actions.devJump('boss');
  const style = document.createElement('style');
  style.id = 'qa-safe-area';
  style.textContent = ':root{--sat:59px;--sab:34px;--sal:0px;--sar:0px}';
  document.head.appendChild(style); })()`);
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await sleep(900);
const layout = await evaluate(`(() => {
  const ids = ['fireBtn','empBtn','throttleWrap','joyBase','pauseBtn','statusBox','objectiveBox','radar'];
  const boxes = {};
  for (const id of ids) {
    const r = document.getElementById(id).getBoundingClientRect();
    boxes[id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return { boxes, w: innerWidth, h: innerHeight }; })()`);
{
  let inside = true; const overlaps = [];
  for (const [id, b] of Object.entries(layout.boxes)) {
    if (b.left < -1 || b.top < 58 || b.right > layout.w + 1 || b.bottom > layout.h - 33) {
      inside = false; console.log('  outside safe area (portrait):', id, JSON.stringify(b));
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
}
await shot('gameplay-portrait-v301.png');

const frameMs = await evaluate(`(() => { const sf = window.__starfighter;
  const times = [];
  for (let i = 0; i < 12; i++) {
    const t0 = performance.now();
    sf.world.render(sf.sim, 1/60);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { median: +times[6].toFixed(1), max: +times[11].toFixed(1),
           drawCalls: sf.world.perfInfo().drawCalls, tier: sf.world.perfInfo().qualityTier };
})()`);
console.log('planet render frame ms (SwiftShader, not phone):', JSON.stringify(frameMs));
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL QA CHECKS PASSED' : `\n${failures} QA CHECK(S) FAILED`);
ws.close(); chrome.kill();
process.exit(failures === 0 ? 0 : 1);
