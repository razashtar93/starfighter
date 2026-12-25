// Headless QA harness: drives the real page in Chromium via CDP.
// Serves nothing itself — start a static server first, e.g.
//   python3 -m http.server 8123   (from the repo root)
// then: node qa/qa.mjs [baseUrl]
// Screenshots land in qa/shots/. Exits non-zero on any failed assertion.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || `http://localhost:8123/?qa=${Date.now()}`;
const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(HERE, 'shots');
mkdirSync(SHOTS, { recursive: true });
const CHROME = process.env.CHROME ||
  `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const PORT = 9333;

const chrome = spawn(CHROME, [
  '--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox',
  '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!ok) failures++;
}

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://localhost:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('chrome did not start');
}

const wsUrl = await connect();
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let msgId = 0;
const pending = new Map();
const pageErrors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    pageErrors.push(msg.params.exceptionDetails?.exception?.description || 'exception');
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    pageErrors.push(msg.params.args?.map((a) => a.value || a.description).join(' '));
  } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    pageErrors.push(msg.params.entry.text);
  }
});
function send(method, params = {}) {
  const id = ++msgId;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true,
  });
  if (res.result?.exceptionDetails) {
    throw new Error('evaluate failed: ' +
      (res.result.exceptionDetails.exception?.description || expression));
  }
  return res.result?.result?.value;
}
async function shot(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  const path = join(SHOTS, name);
  writeFileSync(path, Buffer.from(res.result.data, 'base64'));
  console.log('shot ', path);
  return path;
}
async function setViewport(width, height) {
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: true,
  });
  await sleep(350);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await setViewport(932, 430); // large iPhone, landscape
await send('Page.navigate', { url: BASE });
// Procedural texture generation + SwiftShader can be slow to first frame.
for (let i = 0; i < 40; i++) {
  await sleep(500);
  if (await evaluate('!!window.__starfighter').catch(() => false)) break;
}

check('page booted with QA hook', await evaluate('!!window.__starfighter'));
// Keep full graphics in QA: prevent the auto quality drop (SwiftShader is
// slow) while keeping the Auto pixel-ratio cap.
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'medium'; sf.world.setQuality('medium'); })()`);
const modelsLoaded = await evaluate('window.__starfighter.world.assetsReady');
check('CC0 models loaded', modelsLoaded >= 16, String(modelsLoaded));
check('menu visible, controls hidden',
  await evaluate(`!document.getElementById('menu').hidden &&
    document.getElementById('controls').hidden &&
    document.getElementById('hud').hidden`));
check('version label', await evaluate(
  `document.getElementById('version').textContent.includes('3.0.0')`));
await shot('01-menu-landscape-v300.png');

// Settings + dev tools visible.
await evaluate(`document.getElementById('settingsBtn').click()`);
await sleep(400);
check('settings open with dev tools', await evaluate(
  `!document.getElementById('settingsOverlay').hidden &&
   !!document.getElementById('devPlanetBtn')`));
await shot('02-settings-landscape-v300.png');
await evaluate(`document.getElementById('settingsCloseBtn').click()`);

// Play: controls + HUD appear, ship moves, fire works via real pointer events.
await evaluate(`document.getElementById('playBtn').click()`);
await sleep(500);
check('story intro card, skippable', await evaluate(
  `!document.getElementById('storyOverlay').hidden &&
   document.getElementById('storyLines').textContent.includes('Verdania') &&
   !!document.getElementById('storySkipBtn')`));
await shot('02b-story-intro-v300.png');
await evaluate(`document.getElementById('storyNextBtn').click()`);
await sleep(500);
check('hyperspace opening jump', await evaluate(
  `!document.getElementById('hyperspaceOverlay').hidden`));
await shot('02c-hyperspace-opening-v300.png');
await evaluate(`document.getElementById('hyperspaceOverlay').click()`);
await sleep(400);
check('chapter 1 briefing', await evaluate(
  `document.getElementById('storyHeading').textContent.includes('Silence in Orbit')`));
await evaluate(`document.getElementById('storyNextBtn').click()`);
await sleep(600);
check('playing: controls + HUD visible', await evaluate(
  `window.__starfighter.state.screen === 'playing' &&
   !document.getElementById('controls').hidden &&
   !document.getElementById('hud').hidden &&
   document.getElementById('menu').hidden`));
const z0 = await evaluate('window.__starfighter.sim.player.z');
await evaluate(`(() => {
  const btn = document.getElementById('fireBtn');
  btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7 }));
})()`);
await sleep(900);
const fired = await evaluate(`({
  lasers: window.__starfighter.sim.lasers.length,
  z: window.__starfighter.sim.player.z,
  fireHeld: window.__starfighter.input.fire })`);
check('held FIRE shoots and ship flies', fired.fireHeld && fired.z < z0 - 3 && fired.lasers > 0, JSON.stringify(fired));
await shot('03-gameplay-space-landscape-v300.png');
// Energy ball: press charges, press releases; flock ahead check.
const flock = await evaluate(`(() => { const sf = window.__starfighter;
  sf.sim.enemies.forEach(e => { e.x += 3000; }); return sf.sim.drones.map(d => ({side: d.side, dz: d.z - sf.sim.player.z})); })()`);
check('6 Arrowheads spearhead ahead (3+3)', flock.length === 6 &&
  flock.filter(d => d.side < 0).length === 3 && flock.filter(d => d.side > 0).length === 3,
  JSON.stringify(flock));
await shot('03a-space-flock-v300.png');
await evaluate(`(() => { const sf = window.__starfighter;
  sf.sim.player.ballState = 'idle'; sf.sim.player.ballCd = 0;
  document.getElementById('empBtn').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9 }));
})()`);
await sleep(900);
await shot('03b-ball-charging-v300.png');
// SwiftShader dilates sim time; advance deterministically via QA hook.
await evaluate(`(() => { const sf = window.__starfighter;
  for (let i = 0; i < 140; i++) sf.step(1/60, {}); })()`);
await sleep(300);
const charged = await evaluate(`window.__starfighter.sim.player.ballState`);
check('ball charged after press + wait', charged === 'charged', charged);
await evaluate(`document.getElementById('empBtn').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 10 }))`);
await sleep(350);
const ballState = await evaluate(`({ state: window.__starfighter.sim.player.ballState,
  balls: window.__starfighter.sim.balls.length })`);
check('second press releases ball + cooldown', ballState.state === 'cooldown', JSON.stringify(ballState));
await shot('03c-ball-fired-v300.png');
await evaluate(`(() => { const sf = window.__starfighter;
  sf.input.throttle = 0; sf.sim.player.throttle = 0; sf.sim.player.speed = 42; })()`);
await sleep(1600);
const slowSpeed = await evaluate('window.__starfighter.sim.player.speed');
check('zero throttle still flies', slowSpeed >= 37.9 && slowSpeed < 48, String(slowSpeed));
await evaluate(`window.__starfighter.input.throttle = 0.55`);
await evaluate(`(() => { const sf = window.__starfighter, d = sf.sim.enemies.find(e => e.alive);
  d.hp = 1; d.stun = 0;
  sf.sim.player.x = d.x; sf.sim.player.y = d.y; sf.sim.player.z = d.z + 95;
  sf.sim.player.yaw = 0; sf.sim.player.pitch = 0; sf.world.snapCamera(sf.sim);
  sf.input.fire = true;
  sf.world.explodeFx(d.x, d.y, d.z, 1.7, true);
})()`);
await sleep(260);
await shot('03c-explosion-v300.png');
await evaluate(`window.__starfighter.input.fire = false`);
// touchcancel must clear held fire.
await evaluate(`document.getElementById('fireBtn')
  .dispatchEvent(new TouchEvent('touchcancel', { bubbles: true }))`);
await sleep(150);
check('touchcancel clears held fire',
  await evaluate('window.__starfighter.input.fire === false'));

// Safe-area simulation: inject insets, assert boxes inside + no overlaps.
await evaluate(`(() => {
  const style = document.createElement('style');
  style.id = 'qa-safe-area';
  style.textContent = ':root{--sat:24px;--sab:21px;--sal:47px;--sar:47px}';
  document.head.appendChild(style);
})()`);
await sleep(300);
const layout = await evaluate(`(() => {
  const ids = ['fireBtn','empBtn','throttleWrap','joyBase','pauseBtn','statusBox','objectiveBox','radar'];
  const boxes = {};
  for (const id of ids) {
    const r = document.getElementById(id).getBoundingClientRect();
    boxes[id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom,
                  width: r.width, height: r.height };
  }
  return { boxes, w: innerWidth, h: innerHeight };
})()`);
{
  const safe = { left: 47, top: 24, right: layout.w - 47, bottom: layout.h - 21 };
  let inside = true;
  for (const [id, b] of Object.entries(layout.boxes)) {
    if (b.left < safe.left - 1 || b.top < safe.top - 1 ||
        b.right > safe.right + 1 || b.bottom > safe.bottom + 1) {
      inside = false;
      console.log('  outside safe area:', id, JSON.stringify(b));
    }
  }
  check('all controls/HUD inside simulated safe area (landscape)', inside);
  const ids = Object.keys(layout.boxes);
  let overlaps = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = layout.boxes[ids[i]], b = layout.boxes[ids[j]];
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
      overlaps.push(`${ids[i]} x ${ids[j]}`);
    }
  }
  check('no control/HUD overlaps (landscape)', overlaps.length === 0, overlaps.join(', '));
}
await shot('04-gameplay-safearea-landscape-v300.png');
await evaluate(`document.getElementById('qa-safe-area').remove()`);

// Dev jump: planet.
await evaluate(`window.__starfighter.actions.devJump('planet')`);
await sleep(1400);
check('dev jump to planet', await evaluate(
  `window.__starfighter.sim.zone === 'planet' &&
   window.__starfighter.state.screen === 'playing'`));
await shot('05-gameplay-planet-landscape-v300.png');
check('crescent cruiser on planet chapter', await evaluate(
  `window.__starfighter.sim.enemies.some(e => e.kind === 'crescent' && e.alive)`));
await evaluate(`(() => { const sf = window.__starfighter;
  const c = sf.sim.enemies.find(e => e.kind === 'crescent');
  sf.sim.player.x = c.x; sf.sim.player.y = c.y + 18; sf.sim.player.z = c.z + 230;
  sf.sim.player.yaw = 0; sf.sim.player.pitch = -0.04; sf.input.throttle = 0.05;
  sf.world.snapCamera(sf.sim); })()`);
await sleep(1300);
await shot('05b-midship-crescent-v300.png');
// Steer + boost over the terrain for a livelier frame.
await evaluate(`(() => {
  const sf = window.__starfighter;
  sf.input.steerX = 0.55; sf.input.throttle = 0.9; sf.input.fire = true;
})()`);
await sleep(1100);
await evaluate(`(() => { const sf = window.__starfighter;
  sf.input.steerX = 0; sf.input.throttle = 0.45; sf.input.fire = false; })()`);
await shot('06-gameplay-planet-bank-landscape-v300.png');
// Scenic v1.1.0 shots: forest/river, ocean coast, desert. Position the ship
// and let the chase camera settle; keep it slow so framing holds.
async function scenic(name, x, y, z, yaw, pitch) {
  await evaluate(`(() => { const sf = window.__starfighter, p = sf.sim.player;
    p.x = ${x}; p.y = ${y}; p.z = ${z}; p.yaw = ${yaw}; p.pitch = ${pitch};
    sf.input.throttle = 0.05; sf.world.snapCamera(sf.sim); })()`);
  await sleep(1600);
  await shot(name);
}
await scenic('15-planet-forest-river-v300.png', -60, 135, -60, 0.35, -0.2);
await scenic('16-planet-ocean-coast-v300.png', -980, 120, -980, 0, -0.18);
await scenic('17-planet-verdania-fields-v300.png', 240, 150, 80, 0.2, -0.22);
const drawCalls = await evaluate('window.__starfighter.world.renderer.info.render.calls');
console.log('draw calls (planet frame):', drawCalls);
check('draw calls sane (< 320)', drawCalls > 0 && drawCalls < 320, String(drawCalls));

// Dev jump: boss.
await evaluate(`window.__starfighter.actions.devJump('boss')`);
await sleep(5000); // let the zone fade finish even on slow SwiftShader
await evaluate(`(() => { // face the Dreadnought for the screenshot
  const sf = window.__starfighter, boss = sf.sim.enemies.find(e => e.kind === 'boss');
  sf.sim.player.x = boss.x - 185; sf.sim.player.y = boss.y + 34;
  sf.sim.player.z = boss.z - 105; sf.sim.player.yaw = -2.03; sf.sim.player.pitch = -0.05;
  sf.input.throttle = 0.05; sf.world.snapCamera(sf.sim);
})()`);
await sleep(1200);
check('boss present', await evaluate(
  `window.__starfighter.sim.enemies.some(e => e.kind === 'boss' && e.alive)`));
await shot('07-mothership-orange-v300.png');
console.log('draw calls (boss frame):',
  await evaluate('window.__starfighter.world.renderer.info.render.calls'));

// Pause via hidden tab.
await evaluate(`(() => {
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
})()`);
await sleep(250);
check('hidden tab auto-pauses', await evaluate(
  `window.__starfighter.state.screen === 'paused'`));
await shot('08-pause-landscape-v300.png');
await evaluate(`(() => {
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  window.__starfighter.actions.resume();
})()`);
await sleep(300);
check('resume works', await evaluate(
  `window.__starfighter.state.screen === 'playing'`));

// Victory + defeat screens via dev actions.
await evaluate(`window.__starfighter.actions.devEnd('victory')`);
await sleep(450);
// devEnd goes straight to end screen; story ending is exercised via sim event path in unit tests.
check('victory screen, controls hidden', await evaluate(
  `window.__starfighter.state.screen === 'victory' &&
   !document.getElementById('endOverlay').hidden &&
   document.getElementById('controls').hidden`));
await shot('09-victory-landscape-v300.png');
await evaluate(`window.__starfighter.actions.devEnd('defeat')`);
await sleep(450);
check('defeat screen', await evaluate(
  `window.__starfighter.state.screen === 'defeat'`));
await shot('10-defeat-landscape-v300.png');
// Back to lobby; settings still tappable.
await evaluate(`document.getElementById('endMenuBtn').click()`);
await sleep(500);
await evaluate(`document.getElementById('settingsBtn').click()`);
await sleep(350);
check('lobby after game: settings reopen', await evaluate(
  `window.__starfighter.state.screen === 'menu' &&
   !document.getElementById('settingsOverlay').hidden`));
await evaluate(`document.getElementById('settingsCloseBtn').click()`);

// Portrait: menu, settings, gameplay + layout assertions.
await setViewport(430, 932);
await sleep(500);
await shot('11-menu-portrait-v300.png');
await evaluate(`document.getElementById('settingsBtn').click()`);
await sleep(400);
await shot('12-settings-portrait-v300.png');
await evaluate(`document.getElementById('settingsCloseBtn').click()`);
await evaluate(`document.getElementById('playBtn').click()`);
await sleep(500);
await shot('11b-story-portrait-v300.png');
await evaluate(`document.getElementById('storySkipBtn').click()`);
await sleep(350);
await evaluate(`document.getElementById('storySkipBtn').click()`);
await sleep(900);
await evaluate(`(() => {
  const style = document.createElement('style');
  style.id = 'qa-safe-area';
  style.textContent = ':root{--sat:59px;--sab:34px;--sal:0px;--sar:0px}';
  document.head.appendChild(style);
})()`);
await sleep(300);
const pLayout = await evaluate(`(() => {
  const ids = ['fireBtn','empBtn','throttleWrap','joyBase','pauseBtn','statusBox','objectiveBox','radar'];
  const boxes = {};
  for (const id of ids) {
    const r = document.getElementById(id).getBoundingClientRect();
    boxes[id] = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return { boxes, w: innerWidth, h: innerHeight };
})()`);
{
  const safe = { left: 0, top: 59, right: pLayout.w, bottom: pLayout.h - 34 };
  let inside = true;
  for (const [id, b] of Object.entries(pLayout.boxes)) {
    if (b.left < safe.left - 1 || b.top < safe.top - 1 ||
        b.right > safe.right + 1 || b.bottom > safe.bottom + 1) {
      inside = false;
      console.log('  outside safe area (portrait):', id, JSON.stringify(b));
    }
  }
  check('all controls/HUD inside simulated safe area (portrait)', inside);
  const ids = Object.keys(pLayout.boxes);
  let overlaps = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = pLayout.boxes[ids[i]], b = pLayout.boxes[ids[j]];
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
      overlaps.push(`${ids[i]} x ${ids[j]}`);
    }
  }
  check('no control/HUD overlaps (portrait)', overlaps.length === 0, overlaps.join(', '));
}
await shot('13-gameplay-portrait-v300.png');
await evaluate(`window.__starfighter.actions.devJump('planet')`);
await sleep(1300);
await shot('14-gameplay-planet-portrait-v300.png');

check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL QA CHECKS PASSED' : `\n${failures} QA CHECK(S) FAILED`);
ws.close();
chrome.kill();
process.exit(failures === 0 ? 0 : 1);
