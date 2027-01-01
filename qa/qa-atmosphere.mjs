// Atmosphere QA (v3.5.0): real keyboard dive into Verdania + climb
// out, cloud whiteout screenshots. Usage: node qa/qa-atmosphere.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'shots', 'atmosphere');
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

// --- headless Chromium via CDP, desktop viewport, fresh profile ---
const PORT = 9369;
const profile = `/tmp/starfighter-kb-qa-${process.pid}`;
const chrome = spawn(CHROME, ['--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--use-gl=swiftshader', '--enable-unsafe-swiftshader', `--user-data-dir=${profile}`,
  '--autoplay-policy=no-user-gesture-required', '--window-size=1440,900', 'about:blank'],
  { stdio: 'ignore' });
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

// --- real input helpers (CDP Input domain, not DOM .click()) ---
const KEYS = {
  KeyW: ['w', 87], KeyA: ['a', 65], KeyS: ['s', 83], KeyD: ['d', 68],
  KeyE: ['e', 69], KeyR: ['r', 82], KeyF: ['f', 70], KeyP: ['p', 80],
  Space: [' ', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Tab: ['Tab', 9],
  ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40],
  ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
  ShiftLeft: ['Shift', 16, 8], ControlLeft: ['Control', 17, 2],
};
async function keyEvent(code, type, autoRepeat = false) {
  const [key, vk, modifiers = 0] = KEYS[code];
  await send('Input.dispatchKeyEvent', {
    type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
    modifiers, autoRepeat,
  });
}
const keyDown = (code) => keyEvent(code, 'keyDown');
const keyUp = (code) => keyEvent(code, 'keyUp');
async function tap(code, holdMs = 90) {
  await keyDown(code); await sleep(holdMs); await keyUp(code); await sleep(60);
}
// Hold a key like a human: initial keyDown, OS auto-repeat keyDowns, keyUp.
async function hold(code, ms) {
  await keyDown(code);
  const end = Date.now() + ms;
  while (Date.now() < end) { await sleep(Math.min(120, Math.max(0, end - Date.now()))); if (Date.now() < end) await keyEvent(code, 'keyDown', true); }
  await keyUp(code);
}
async function clickId(id) {
  const pt = await evaluate(`(() => { const el = document.getElementById('${id}');
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const top = document.elementFromPoint(cx, cy);
    return { x: cx, y: cy, w: r.width, h: r.height,
      hidden: el.hidden || r.width === 0,
      coveredBy: top && top !== el && !el.contains(top)
        ? (top.id || top.className || top.tagName) : null }; })()`);
  if (pt.hidden) throw new Error(`clickId ${id}: element hidden/zero-size`);
  if (pt.coveredBy) throw new Error(`clickId ${id}: covered by ${pt.coveredBy}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await sleep(50);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await sleep(120);
  return pt;
}
async function clickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(50);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await sleep(120);
}
const snap = () => evaluate(`(() => { const sf = window.__starfighter, s = sf.sim, p = s.player;
  const vis = (id) => !document.getElementById(id).hidden;
  return { screen: sf.state.screen, time: +s.time.toFixed(2), phase: s.phaseIndex,
    zone: s.zone, score: s.score, kills: s.kills, over: s.over,
    pitch: +p.pitch.toFixed(3), yaw: +p.yaw.toFixed(3), roll: +p.roll.toFixed(3),
    x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z),
    speed: Math.round(p.speed), throttle: +p.throttle.toFixed(3),
    hull: Math.round(p.hull), ballState: p.ballState, balls: s.balls.length,
    lasers: s.lasers.length,
    enemiesAlive: s.enemies.filter((e) => e.alive).length,
    enemyHp: Math.round(s.enemies.filter((e) => e.alive).reduce((a, e) => a + e.hp, 0)),
    input: { steerX: sf.input.steerX, steerY: sf.input.steerY, fire: sf.input.fire,
      ball: sf.input.ball, throttle: sf.input.throttle, throttleDelta: sf.input.throttleDelta },
    active: document.activeElement?.id || document.activeElement?.tagName,
    story: vis('storyOverlay'), pause: vis('pauseOverlay'), settings: vis('settingsOverlay'),
    how: vis('howOverlay'), menu: vis('menu'), hud: vis('hud'), controls: vis('controls'),
    objective: vis('objectiveBox'), comms: vis('comms'), banner: vis('banner'),
    upgrade: vis('upgradeOverlay'), end: vis('endOverlay'),
    hyperspace: vis('hyperspaceOverlay'), version: vis('version'),
    scrollY: window.scrollY,
    // Visual nose direction (model nose is -Z; getWorldDirection is +Z)
    // dotted with velocity: 1 = nose along travel, -1 = nose backwards.
    noseDot: (() => { const v = sf.world.camera.position.clone();
      sf.world.ship.getWorldDirection(v);
      const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
      return +((-v.x * p.vx - v.y * p.vy - v.z * p.vz) / sp).toFixed(3); })(),
    // First visible laser bolt: cylinder axis (+Y through its
    // quaternion) dotted with its velocity. 1 = arrow along travel,
    // 0 = stripe across the screen (Raz 2027-01-01).
    laserAxisDot: (() => { const i = sf.world.laserPool.findIndex((m) => m.visible);
      if (i < 0 || !s.lasers[i]) return null;
      const v = sf.world.camera.position.clone().set(0, 1, 0)
        .applyQuaternion(sf.world.laserPool[i].quaternion);
      const l = s.lasers[i], sp = Math.hypot(l.vx, l.vy, l.vz) || 1;
      return +((v.x * l.vx + v.y * l.vy + v.z * l.vz) / sp).toFixed(3); })() }; })()`);
async function waitFor(label, expr, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await evaluate(expr).catch(() => false)) return true;
    await sleep(250);
  }
  console.log(`TIMEOUT waiting for ${label}`);
  return false;
}
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride',
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${baseUrl}?qa=atmo-${Date.now()}` });
check('page booted', await waitFor('boot', '!!window.__starfighter', 30000));
check('version 3.5.0 on menu', await evaluate(
  `document.getElementById('version').textContent.includes('3.5.0')`));
check('launch unlocks', await waitFor('prewarm',
  `!document.getElementById('playBtn').disabled`, 120000));
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'low'; sf.world.setQuality('low'); })()`);
await clickId('playBtn');
await waitFor('story', `!document.getElementById('storyOverlay').hidden`, 10000);
await clickId('storySkipBtn');
await waitFor('hyperspace', `!document.getElementById('hyperspaceOverlay').hidden`, 5000);
await clickAt(720, 450);
await waitFor('briefing', `!document.getElementById('storyOverlay').hidden`, 10000);
await clickId('storyNextBtn');
await sleep(1500);
check('gameplay running', (await snap()).screen === 'playing');

// Chapter 2, patrol cleared: fly down to Verdania itself (no portal).
await evaluate(`(() => { const s = window.__starfighter.sim, p = s.player;
  s.phaseIndex = 1; s.wave = 4; s.enemies = [];
  s.drones.forEach((d) => { d.alive = false; });
  Object.assign(p, { x: -140, y: -60, z: -420, yaw: 0, pitch: -0.5, throttle: 1 });
})()`);
await sleep(800);
await shot('atmo-01-approach.png');
await keyDown('ShiftLeft'); await keyDown('KeyS'); // dive + throttle, real keys
let cloudShot = false, entered = false;
for (let i = 0; i < 240; i++) {
  await sleep(500);
  const st = await evaluate(`(() => { const s = window.__starfighter.sim;
    return { zone: s.zone, phase: s.transition.phase,
      white: parseFloat(document.getElementById('fade').style.opacity || 0),
      y: Math.round(s.player.y) }; })()`);
  if (!cloudShot && st.white > 0.35) { await shot('atmo-02-cloud-entry.png'); cloudShot = true; }
  if (st.zone === 'planet' && st.phase === 'none') { entered = true; break; }
}
await keyUp('KeyS'); await keyUp('ShiftLeft');
check('entered atmosphere to planet zone', entered);
check('cloud whiteout seen', cloudShot);
await sleep(600);
await shot('atmo-03-emerge-planet.png');
// Dismiss briefing/upgrade card if it appeared after emerge.
for (let i = 0; i < 6; i++) {
  const vis = await evaluate(`(() => {
    const s = !document.getElementById('storyOverlay').hidden;
    const u = !document.getElementById('upgradeOverlay').hidden;
    return { s, u }; })()`);
  if (!vis.s && !vis.u) break;
  if (vis.u) await clickId('upgradeContinueBtn').catch(() => {});
  else await clickId('storyNextBtn').catch(() => {});
  await sleep(700);
}

// Chapter 4, patrol cleared: climb out through the clouds.
await evaluate(`(() => { const s = window.__starfighter.sim, p = s.player;
  s.phaseIndex = 3; s.wave = 4; s.enemies = [];
  Object.assign(p, { x: 0, y: 400, z: 0, yaw: 0, pitch: 0.6, throttle: 1 });
})()`);
await shot('atmo-04-climb.png');
await keyDown('ShiftLeft'); await keyDown('KeyW');
let exitCloud = false, exited = false;
for (let i = 0; i < 240; i++) {
  await sleep(500);
  const st = await evaluate(`(() => { const s = window.__starfighter.sim;
    return { zone: s.zone, phase: s.transition.phase,
      white: parseFloat(document.getElementById('fade').style.opacity || 0),
      y: Math.round(s.player.y) }; })()`);
  if (!exitCloud && st.white > 0.35) { await shot('atmo-05-cloud-exit.png'); exitCloud = true; }
  if (st.zone === 'space' && st.phase === 'none') { exited = true; break; }
}
await keyUp('KeyW'); await keyUp('ShiftLeft');
check('climbed out to orbit (space zone)', exited);
check('exit cloud whiteout seen', exitCloud);
await sleep(600);
await shot('atmo-06-emerge-orbit.png');
check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILURES`);
chrome.kill(); if (server) server.close();
process.exit(failures ? 1 : 0);
