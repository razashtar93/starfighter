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

// v3.0.2 flight-feel QA (Raz: "points up, moves straight" + camera must
// ALWAYS be behind the ship). Serve repo root: python3 -m http.server 8124
// then: node qa/qa-flight-v302.mjs [baseUrl]
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: BASE });
for (let i = 0; i < 60; i++) { await sleep(500); if (await evaluate('!!window.__starfighter').catch(() => false)) break; }
check('page booted', await evaluate('!!window.__starfighter'));
check('version 3.0.2', await evaluate(`document.getElementById('version').textContent.includes('3.0.2')`));
for (let i = 0; i < 90; i++) {
  if (await evaluate(`!document.getElementById('playBtn').disabled`).catch(() => false)) break;
  await sleep(1000);
}
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'low'; sf.world.setQuality('low');
  sf.actions.devJump('boss');
  const style = document.createElement('style');
  style.id = 'qa-safe-area';
  style.textContent = ':root{--sat:59px;--sab:34px;--sal:0px;--sar:0px}';
  document.head.appendChild(style); })()`);
await sleep(1200);

async function fly(steerX, steerY, label) {
  await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    p.x = 0; p.y = 120; p.z = 260; p.yaw = 0; p.pitch = 0; p.roll = 0;
    p.steerX = 0; p.steerY = 0; p.throttle = 0.45; p.speed = 80;
    sf.input.throttle = 0.45; sf.input.steerX = ${steerX}; sf.input.steerY = ${steerY};
    sf.sim.enemies.forEach(e => { e.x += 3000; }); // clear view, keep flock
    sf.world.snapCamera(sf.sim); })()`);
  await sleep(150);
  await evaluate(`(() => { const sf = window.__starfighter;
    for (let i = 0; i < 75; i++) {
      sf.step(1/60, { steerX: ${steerX}, steerY: ${steerY}, fire: false, ball: false });
      if (i % 8 === 0 || i === 74) sf.world.render(sf.sim, 1/60);
    } })()`);
  await sleep(200);
  const info = await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    const cam = sf.world.cameraInfo();
    const fwd = { x: -Math.sin(p.yaw) * Math.cos(p.pitch), y: Math.sin(p.pitch),
                  z: -Math.cos(p.yaw) * Math.cos(p.pitch) };
    const rel = { x: cam.x - p.x, y: cam.y - p.y, z: cam.z - p.z };
    const behind = -(rel.x * fwd.x + rel.y * fwd.y + rel.z * fwd.z);
    const d = Math.hypot(rel.x, rel.y, rel.z);
    const ndc = sf.world.project(p.x, p.y, p.z);
    const drones = sf.sim.drones.filter(dr => dr.alive)
      .map(dr => sf.world.project(dr.x, dr.y, dr.z));
    return { pitch: p.pitch, yaw: p.yaw, roll: p.roll, vy: p.vy, behind,
             viewDot: behind / d, nx: ndc.nx, ny: ndc.ny,
             dronesIn: drones.filter(dr => Math.abs(dr.nx) < 0.98 && Math.abs(dr.ny) < 0.98).length,
             droneNx: drones.map(dr => +dr.nx.toFixed(2)) }; })()`);
  console.log(label, JSON.stringify(Object.fromEntries(
    Object.entries(info).map(([k, v]) => [k, Array.isArray(v) ? v : +v.toFixed(3)]))));
  check(`${label}: camera behind ship`, info.behind > 30 && info.viewDot > 0.72,
    `behind=${info.behind.toFixed(0)} viewDot=${info.viewDot.toFixed(2)}`);
  await shot(`${label}-v302.png`);
  return info;
}

const pLevel = await fly(0, 0, 'portrait-level');
check('portrait level: ship near center, smaller in frame',
  Math.abs(pLevel.nx) < 0.12 && Math.abs(pLevel.ny) < 0.4, `nx=${pLevel.nx.toFixed(2)} ny=${pLevel.ny.toFixed(2)}`);
check('portrait level: all 6 drones in frame', pLevel.dronesIn === 6,
  `in=${pLevel.dronesIn} nx=${pLevel.droneNx.join(',')}`);
const pClimb = await fly(0, 1, 'portrait-climb');
check('portrait climb: nose up AND velocity climbs', pClimb.pitch > 0.55 && pClimb.vy > 25,
  `pitch=${pClimb.pitch.toFixed(2)} vy=${pClimb.vy.toFixed(0)}`);
const pDive = await fly(0, -1, 'portrait-dive');
check('portrait dive: nose down AND velocity dives', pDive.pitch < -0.55 && pDive.vy < -25,
  `pitch=${pDive.pitch.toFixed(2)} vy=${pDive.vy.toFixed(0)}`);
const pTurn = await fly(1, 0, 'portrait-turn');
check('portrait turn: banked, heading swung', pTurn.roll < -0.45 && pTurn.yaw < -0.9,
  `roll=${pTurn.roll.toFixed(2)} yaw=${pTurn.yaw.toFixed(2)}`);

// Portrait layout: safe area + no overlaps (radar moved off the ship).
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
  const radar = layout.boxes.radar;
  check('radar not over ship center', radar.right < layout.w * 0.45,
    `radar right=${radar.right.toFixed(0)} of ${layout.w}`);
}

await send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
await sleep(700);
await fly(0, 0, 'landscape-level');
const lClimb = await fly(0, 1, 'landscape-climb');
check('landscape climb: nose up AND velocity climbs', lClimb.pitch > 0.55 && lClimb.vy > 25);
await fly(0, -1, 'landscape-dive');
await fly(1, 0, 'landscape-turn');
await evaluate(`(() => { window.__starfighter.input.steerX = 0; window.__starfighter.input.steerY = 0; })()`);
check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL FLIGHT QA PASSED' : `\n${failures} QA CHECK(S) FAILED`);
ws.close(); chrome.kill();
process.exit(failures === 0 ? 0 : 1);
