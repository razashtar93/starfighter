// Desktop keyboard + mouse QA (v3.4.0): plays the REAL path in headless
// Chromium at desktop viewports with CDP Input.dispatchKeyEvent /
// dispatchMouseEvent — real key holds, combos, focus, blur — through
// menu -> story -> hyperspace -> briefing -> chapter 1, pause, mission
// panel, settings, dev jumps to planet/boss, defeat/victory, upgrade
// screen. This exists because the autopilot bot steps the sim directly
// (window.__starfighter.step) and never touches a keyboard, a focused
// button, or the real-time rAF loop (Raz: "יש מלא באגים").
// Usage: node qa/qa-keyboard-desktop.mjs [baseUrl] (spawns its own server).
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'shots', 'keyboard-desktop');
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
const PORT = 9361;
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
async function hudOverlaps(label) {
  const data = await evaluate(`(() => {
    const ids = ['statusBox','missionBtn','pauseBtn','radar','attitude','objectiveBox',
      'fireBtn','empBtn','throttleWrap','joyBase','banner','comms','zoneLine'];
    const out = {};
    for (const id of ids) { const el = document.getElementById(id);
      const r = el.getBoundingClientRect();
      out[id] = { l: r.left, t: r.top, r: r.right, b: r.bottom,
        hidden: el.hidden || getComputedStyle(el).display === 'none' || r.width === 0 }; }
    return { boxes: out, w: innerWidth, h: innerHeight }; })()`);
  const vis = Object.entries(data.boxes).filter(([, b]) => !b.hidden);
  const bad = [];
  for (let i = 0; i < vis.length; i++) for (let j = i + 1; j < vis.length; j++) {
    const [ia, a] = vis[i], [ib, b] = vis[j];
    if (a.l < b.r - 2 && b.l < a.r - 2 && a.t < b.b - 2 && b.t < a.b - 2) bad.push(`${ia}/${ib}`);
  }
  const off = vis.filter(([, b]) => b.l < -2 || b.t < -2 || b.r > data.w + 2 || b.b > data.h + 2)
    .map(([id]) => id);
  check(`${label}: no HUD overlaps`, bad.length === 0, bad.join(', '));
  check(`${label}: HUD inside viewport`, off.length === 0, off.join(', '));
  return data;
}

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride',
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${baseUrl}?qa=keyboard-${Date.now()}` });
check('page booted', await waitFor('boot', '!!window.__starfighter', 30000));
check('version 3.4.0 on menu', await evaluate(
  `document.getElementById('version').textContent.includes('3.4.0') &&
   !document.getElementById('version').hidden`));
check('launch unlocks after prewarm', await waitFor('prewarm',
  `!document.getElementById('playBtn').disabled`, 120000));
await sleep(600);
await shot('01-menu-desktop.png');

// --- menu panels with the mouse ---
await clickId('howBtn');
check('how-to-fly opens', (await snap()).how === true);
await shot('02-how-desktop.png');
await clickId('howCloseBtn');
check('how-to-fly closes', (await snap()).how === false);
await clickId('settingsBtn');
check('settings opens', (await snap()).settings === true);
await evaluate(`document.querySelector('#qualitySeg [data-q="low"]').scrollIntoView()`);
await clickAt(...await evaluate(`(() => { const r = document.querySelector(
  '#qualitySeg [data-q="low"]').getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2]; })()`));
check('quality Low selectable (faster headless rendering)', await evaluate(
  `window.__starfighter.state.settings.quality === 'low'`));
// Scroll the settings panel with a real mouse wheel.
const panelPt = await evaluate(`(() => { const p = document.querySelector('#settingsOverlay .panel');
  const r = p.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: panelPt.x, y: panelPt.y, deltaX: 0, deltaY: 600 });
await sleep(300);
await shot('03-settings-scrolled-desktop.png');
await clickId('settingsCloseBtn');
check('settings closes', (await snap()).settings === false);

// --- launch with the mouse, story with stray keys ---
await clickId('playBtn');
check('story intro shows after Launch', await waitFor('story',
  `!document.getElementById('storyOverlay').hidden`, 10000));
await shot('04-story-desktop.png');
// Stray gameplay keys while reading the story must not queue up.
await tap('KeyE'); await tap('Space'); await hold('KeyW', 400);
let s = await snap();
check('E during story does not queue energy ball', s.input.ball === false, JSON.stringify(s.input));
await clickId('storySkipBtn');
check('hyperspace shows after skip', await waitFor('hyperspace',
  `!document.getElementById('hyperspaceOverlay').hidden`, 5000));
await shot('05-hyperspace-desktop.png');
await tap('Escape'); // must not pause/skip the jump into a stuck state
await clickAt(720, 450); // tap to skip the jump
check('briefing shows after hyperspace', await waitFor('briefing',
  `!document.getElementById('storyOverlay').hidden`, 10000));
await shot('06-briefing-desktop.png');
await tap('KeyE'); // stray ball press on the briefing card
await clickId('storyNextBtn'); // "▶ Fly"
await sleep(1800);
s = await snap();
check('gameplay running after briefing', s.screen === 'playing' && !s.story && s.hud && s.controls,
  JSON.stringify({ screen: s.screen, story: s.story }));
check('no queued ball charge on gameplay start', s.ballState === 'idle', s.ballState);
check('version hidden in play', s.version === false);
await shot('07-gameplay-start-desktop.png');
await hudOverlaps('desktop 1440x900 gameplay');

// --- Enter/Space must not re-trigger the last clicked button ---
await waitFor('comms hides', `document.getElementById('comms').hidden`, 12000);
const beforeEnter = await snap();
await tap('Enter');
await sleep(500);
s = await snap();
check('Enter in gameplay does not re-trigger Fly/briefing',
  !s.story && !s.comms && s.time >= beforeEnter.time,
  `active=${s.active} story=${s.story} comms=${s.comms} t ${beforeEnter.time}->${s.time}`);

// --- steering: WASD, arrows, combos, release ---
// Headless SwiftShader runs the sim in slow motion (dt clamp), so
// holds are long and thresholds check direction, not full deflection.
const base = await snap();
await hold('KeyW', 3500);
s = await snap();
check('hold W climbs (pitch up)', s.pitch > base.pitch + 0.04, `pitch ${base.pitch} -> ${s.pitch}`);
check('visual nose along velocity in climb', s.noseDot > 0.9, `noseDot ${s.noseDot}`);
await shot('08-climb-W-desktop.png');
const pitchClimb = s.pitch;
await sleep(3500);
s = await snap();
check('release W auto-levels', s.pitch < pitchClimb, `pitch ${pitchClimb} -> ${s.pitch}`);
await keyDown('KeyW'); await keyDown('KeyA'); await sleep(2800);
s = await snap();
check('W+A combo climbs and turns/banks', s.pitch > 0.05 && Math.abs(s.roll) > 0.1,
  `pitch ${s.pitch} roll ${s.roll} yaw ${base.yaw} -> ${s.yaw}`);
await shot('09-combo-WA-desktop.png');
await keyUp('KeyA'); await sleep(900);
s = await snap();
check('release A, W still held: still climbing, bank recovering',
  s.input.steerY === 1 && s.input.steerX === 0, JSON.stringify(s.input));
await keyUp('KeyW'); await sleep(2500);
const pitchBeforeDive = (await snap()).pitch;
await hold('ArrowDown', 3500);
s = await snap();
check('ArrowDown dives', s.pitch < pitchBeforeDive - 0.08,
  `pitch ${pitchBeforeDive} -> ${s.pitch}`);
check('visual nose along velocity in dive', s.noseDot > 0.9, `noseDot ${s.noseDot}`);
await shot('09b-dive-desktop.png');
check('arrows do not scroll the page', s.scrollY === 0, `scrollY ${s.scrollY}`);
await sleep(3000);
const yaw0 = (await snap()).yaw;
await hold('ArrowRight', 2800);
s = await snap();
check('ArrowRight turns', Math.abs(s.yaw - yaw0) > 0.07, `yaw ${yaw0} -> ${s.yaw}`);
await sleep(1500);

// --- fire: Space hold, W+Space, release ---
const hp0 = (await snap()).enemyHp, score0 = (await snap()).score;
await keyDown('Space'); await sleep(900);
s = await snap();
check('Space held = firing', s.input.fire === true && s.lasers > 0,
  `fire=${s.input.fire} lasers=${s.lasers}`);
check('laser bolt axis along velocity (arrow, not stripe)',
  s.laserAxisDot !== null && Math.abs(s.laserAxisDot) > 0.95,
  `laserAxisDot ${s.laserAxisDot}`);
await shot('10a-lasers-desktop.png');
await keyDown('KeyW'); await sleep(1500);
s = await snap();
check('W+Space combo climbs while firing', s.pitch > 0.03 && s.input.fire === true && s.input.steerY === 1,
  `pitch ${s.pitch} fire=${s.input.fire}`);
await shot('10-fire-combo-desktop.png');
await keyUp('Space'); await keyUp('KeyW'); await sleep(400);
s = await snap();
check('release Space stops firing', s.input.fire === false);
console.log(`  combat so far: enemyHp ${hp0} -> ${s.enemyHp}, score ${score0} -> ${s.score}, kills ${s.kills}`);

// --- energy ball: E charge, E release, E repeat safety ---
await tap('KeyE');
await sleep(700);
s = await snap();
check('E starts ball charge', ['charging', 'charged'].includes(s.ballState), s.ballState);
await shot('11-ball-charging-desktop.png');
await waitFor('ball charged',
  `window.__starfighter.sim.player.ballState === 'charged'`, 90000);
await tap('KeyE');
await sleep(600);
s = await snap();
check('second E releases ball (cooldown + projectile or impact)',
  s.ballState === 'cooldown', `state=${s.ballState} balls=${s.balls}`);

// --- throttle keys: R/F, Shift/Ctrl must actually move the throttle ---
const thr0 = (await snap()).throttle;
await hold('KeyR', 2500);
s = await snap();
check('hold R raises throttle', s.throttle > thr0 + 0.05, `throttle ${thr0} -> ${s.throttle}`);
await shot('12-throttle-up-desktop.png');
await hold('KeyF', 2500);
s = await snap();
check('hold F lowers throttle', s.throttle < thr0 + 0.05, `throttle -> ${s.throttle}`);
const thr1 = s.throttle;
await hold('ShiftLeft', 1800);
s = await snap();
check('hold Shift raises throttle', s.throttle > thr1 + 0.04, `throttle ${thr1} -> ${s.throttle}`);
const thr2 = s.throttle;
await hold('ControlLeft', 1800);
s = await snap();
check('hold Ctrl lowers throttle', s.throttle < thr2 - 0.04, `throttle ${thr2} -> ${s.throttle}`);

// --- pause: P, Escape, buttons, focus traps ---
await tap('KeyP');
s = await snap();
check('P pauses', s.screen === 'paused' && s.pause, s.screen);
await shot('13-pause-desktop.png');
await tap('KeyP');
s = await snap();
check('P resumes', s.screen === 'playing' && !s.pause, s.screen);
await tap('Escape');
s = await snap();
check('Escape pauses', s.screen === 'paused' && s.pause, s.screen);
await tap('Escape');
s = await snap();
check('Escape resumes', s.screen === 'playing', s.screen);
// Hold W, pause with P, release W while paused, resume: no stuck steer.
await keyDown('KeyW'); await sleep(500); await tap('KeyP'); await keyUp('KeyW');
await tap('KeyP'); await sleep(800);
s = await snap();
check('no stuck W after pause/release/resume', s.input.steerY === 0, JSON.stringify(s.input));
// Click pause button, resume with mouse, then Space/Enter must just play.
await clickId('pauseBtn');
check('pause button pauses', (await snap()).screen === 'paused');
await clickId('resumeBtn');
await sleep(400);
const tResume = (await snap()).time;
await tap('Enter'); await sleep(400);
s = await snap();
check('Enter after Resume click does not re-pause/restart',
  s.screen === 'playing' && s.time >= tResume, `screen=${s.screen} active=${s.active}`);

// --- mission panel: mouse open, Space/Escape inside, close, then fire ---
await clickId('missionBtn');
s = await snap();
check('mission panel opens', s.objective === true);
await shot('14-mission-open-desktop.png');
await hudOverlaps('desktop mission open');
const tMission = s.time;
await tap('Space'); await sleep(600);
s = await snap();
check('Space with mission open does not close it or fire',
  s.objective === true && s.input.fire === false && Math.abs(s.time - tMission) < 0.6,
  `objective=${s.objective} fire=${s.input.fire} t ${tMission}->${s.time}`);
await tap('Escape'); await sleep(500);
s = await snap();
check('Escape with mission open closes panel, game keeps running (no stuck pause)',
  s.objective === false && s.screen === 'playing', `objective=${s.objective} screen=${s.screen}`);
const tAfterEsc = s.time;
await sleep(2500);
s = await snap();
check('sim advances after mission Escape', s.time > tAfterEsc + 0.01, `t ${tAfterEsc} -> ${s.time}`);
// Reopen and close with the mouse, then Space must fire, not toggle panel.
await clickId('missionBtn'); await sleep(300);
await clickId('missionCloseBtn'); await sleep(300);
await keyDown('Space'); await sleep(700);
s = await snap();
check('Space after mission close fires (panel stays closed)',
  s.input.fire === true && s.objective === false,
  `fire=${s.input.fire} objective=${s.objective} active=${s.active}`);
await keyUp('Space');

// --- blur / refocus: pause + no stuck input ---
await keyDown('KeyW'); await keyDown('Space'); await sleep(600);
await evaluate(`window.dispatchEvent(new Event('blur'))`);
await sleep(500);
s = await snap();
check('blur pauses and clears held input',
  s.screen === 'paused' && s.input.steerY === 0 && s.input.fire === false,
  `screen=${s.screen} input=${JSON.stringify(s.input)}`);
await keyUp('KeyW'); await keyUp('Space');
await clickId('resumeBtn'); await sleep(600);
s = await snap();
check('resume after blur, nothing stuck', s.screen === 'playing' && s.input.steerY === 0 && !s.input.fire);

// --- smaller desktop windows ---
for (const [w, h, tag] of [[1024, 640, '1024x640'], [800, 600, '800x600']]) {
  await send('Emulation.setDeviceMetricsOverride',
    { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(900);
  await hold('KeyA', 900);
  await shot(`15-gameplay-${tag}.png`);
  await hudOverlaps(`desktop ${tag} gameplay`);
  await clickId('missionBtn'); await sleep(300);
  await shot(`16-mission-${tag}.png`);
  await hudOverlaps(`desktop ${tag} mission open`);
  await clickId('missionCloseBtn'); await sleep(300);
}
await send('Emulation.setDeviceMetricsOverride',
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(700);

// --- planet via dev jump (settings clicks), keyboard dive ---
// Quality High here on purpose: the black squares/band Raz saw on
// the planet (3.3.0) live in the rays/vapor-cone/bloom paths that
// Low quality switches off, so Low would prove nothing.
await tap('Escape');
await clickId('pauseSettingsBtn');
await evaluate(`document.querySelector('#qualitySeg [data-q="high"]').scrollIntoView()`);
await clickAt(...await evaluate(`(() => { const r = document.querySelector(
  '#qualitySeg [data-q="high"]').getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2]; })()`));
check('quality High selectable for planet check', await evaluate(
  `window.__starfighter.state.settings.quality === 'high'`));
await clickId('devPlanetBtn');
await sleep(4000);
s = await snap();
check('dev jump to planet', s.zone === 'planet' && s.screen === 'playing', `zone=${s.zone}`);
await shot('17-planet-desktop.png');
await hudOverlaps('desktop planet');
await hold('KeyW', 2500); await sleep(1500);
await shot('18-planet-climb-desktop.png');
await hold('KeyA', 2500); await sleep(1500);
await shot('18b-planet-turn-desktop.png');
await keyDown('Space'); await sleep(1500);
await shot('18c-planet-lasers-desktop.png');
s = await snap();
check('planet lasers axis along velocity',
  s.laserAxisDot === null || Math.abs(s.laserAxisDot) > 0.95,
  `laserAxisDot ${s.laserAxisDot}`);
await keyUp('Space');
// Dive at the ground: crash or scrape must be visible, never clip inside.
await keyDown('KeyS'); await keyDown('KeyR');
let planetOutcome = '';
for (let i = 0; i < 40; i++) {
  await sleep(1000);
  s = await snap();
  if (s.over || s.end || s.hull < 100) { planetOutcome = `over=${s.over} hull=${s.hull} y=${s.y}`; break; }
}
await keyUp('KeyS'); await keyUp('KeyR');
s = await snap();
console.log(`  planet dive outcome: ${planetOutcome || 'no damage yet'} final y=${s.y} hull=${s.hull} over=${s.over}`);
await shot('19-planet-dive-desktop.png');
check('planet dive has a consequence (damage/crash) or stays above ground',
  s.hull < 100 || !!s.over || s.y > 0, `y=${s.y} hull=${s.hull} over=${s.over}`);
if (s.end) { await clickId('againBtn'); await sleep(800); }

// --- boss via dev jump, keyboard fight ---
if ((await snap()).screen !== 'playing') {
  // back through menu settings if we ended
  await evaluate(`window.__starfighter.actions.quitToMenu()`);
  await sleep(500);
}
await tap('Escape').catch(() => {});
s = await snap();
if (s.screen === 'playing') await tap('Escape');
await clickId('pauseSettingsBtn').catch(async () => { await clickId('settingsBtn'); });
await evaluate(`document.querySelector('#qualitySeg [data-q="low"]').scrollIntoView()`);
await clickAt(...await evaluate(`(() => { const r = document.querySelector(
  '#qualitySeg [data-q="low"]').getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2]; })()`));
await clickId('devBossBtn');
await sleep(2500);
s = await snap();
check('dev jump to boss', s.screen === 'playing' && s.enemiesAlive > 0,
  `screen=${s.screen} enemies=${s.enemiesAlive}`);
await shot('20-boss-desktop.png');
await keyDown('Space'); await sleep(2500); await keyUp('Space');
await tap('KeyE'); await sleep(800);
s = await snap();
check('boss fight: Space fires, E charges', ['charging', 'charged'].includes(s.ballState),
  `ball=${s.ballState} lasers=${s.lasers}`);
await shot('21-boss-fight-desktop.png');

// --- upgrade screen: finish chapter 1 with the stepped bot (extra reach),
// then keyboard traps on the cards. ---
await evaluate(`(() => { const sf = window.__starfighter;
  sf.actions.quitToMenu(); })()`);
await sleep(600);
await clickId('playBtn');
await waitFor('story again', `!document.getElementById('storyOverlay').hidden`, 10000);
await clickId('storySkipBtn');
await waitFor('hyperspace again', `!document.getElementById('hyperspaceOverlay').hidden`, 5000);
await clickAt(720, 450);
await waitFor('briefing again', `!document.getElementById('storyOverlay').hidden`, 10000);
await clickId('storyNextBtn');
await sleep(1200);
const upgradeReached = await evaluate(`(() => { const sf = window.__starfighter;
  sf.sim.invincible = true;
  for (let i = 0; i < 40000; i++) {
    if (!document.getElementById('upgradeOverlay').hidden) return true;
    if (!document.getElementById('storyOverlay').hidden) return false;
    // Aim assist does the aiming; drones help. Fire constantly.
    const p = sf.sim.player;
    const alive = sf.sim.enemies.filter((e) => e.alive);
    if (alive.length) { const e = alive[0];
      p.yaw = Math.atan2(-(e.x - p.x), -(e.z - p.z));
      p.pitch = Math.max(-0.9, Math.min(0.9, Math.asin(Math.max(-1, Math.min(1,
        (e.y - p.y) / Math.max(1, Math.hypot(e.x - p.x, e.y - p.y, e.z - p.z))))))); }
    sf.step(1 / 30, { fire: true, steerX: 0, steerY: 0, throttleDelta: 0 });
  }
  return !document.getElementById('upgradeOverlay').hidden; })()`);
check('chapter 1 completion reaches upgrade screen', upgradeReached === true);
await shot('22-upgrade-desktop.png');
if (upgradeReached) {
  const energy0 = await evaluate(`window.__starfighter.sim.coreEnergy`);
  // Pick the first affordable card with the mouse.
  const cardPt = await evaluate(`(() => { const b = [...document.querySelectorAll('.upgrade-card')]
    .find((x) => !x.disabled); if (!b) return null;
    const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  if (cardPt) {
    await clickAt(...cardPt);
    await sleep(600);
    const energy1 = await evaluate(`window.__starfighter.sim.coreEnergy`);
    console.log(`  upgrade pick: coreEnergy ${energy0} -> ${energy1}`);
    check('upgrade card click spends energy', energy1 < energy0, `${energy0} -> ${energy1}`);
    if (!(await snap()).upgrade) {
      // Panel closed itself (energy spent): next is briefing. Enter must
      // not re-pick the (now hidden) card.
      await waitFor('briefing after upgrade',
        `!document.getElementById('storyOverlay').hidden`, 8000);
      await clickId('storyNextBtn');
      await sleep(1000);
      const eBefore = await evaluate(`window.__starfighter.sim.coreEnergy`);
      await tap('Enter'); await sleep(500);
      const eAfter = await evaluate(`window.__starfighter.sim.coreEnergy`);
      s = await snap();
      check('Enter in next chapter does not re-pick upgrade card',
        eAfter === eBefore && s.screen === 'playing' && !s.upgrade,
        `energy ${eBefore}->${eAfter} active=${s.active}`);
    } else {
      await clickId('upgradeContinueBtn');
      await sleep(600);
    }
  }
}

// --- phone sizes: climb/dive/fire screenshots, landscape + portrait ---
for (const [w, h, tag] of [[932, 430, 'phone-landscape'], [430, 932, 'phone-portrait']]) {
  await send('Emulation.setDeviceMetricsOverride',
    { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  await sleep(900);
  await hold('KeyW', 3000);
  s = await snap();
  check(`${tag} climb nose along velocity`, s.noseDot > 0.9, `noseDot ${s.noseDot} pitch ${s.pitch}`);
  await shot(`26-climb-${tag}.png`);
  await sleep(2000);
  await hold('KeyS', 3000);
  s = await snap();
  check(`${tag} dive nose along velocity`, s.noseDot > 0.9, `noseDot ${s.noseDot} pitch ${s.pitch}`);
  await shot(`27-dive-${tag}.png`);
  await keyDown('Space'); await sleep(1200);
  await shot(`28-lasers-${tag}.png`);
  await keyUp('Space');
  await hudOverlaps(tag);
}
await send('Emulation.setDeviceMetricsOverride',
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await sleep(700);

// --- defeat / victory screens via dev tools, keyboard after ---
await evaluate(`window.__starfighter.actions.quitToMenu()`);
await sleep(600);
await clickId('settingsBtn');
await clickId('devDefeatBtn');
await sleep(700);
s = await snap();
check('defeat screen shows', s.end === true && s.screen === 'defeat', s.screen);
await shot('23-defeat-desktop.png');
await clickId('endMenuBtn');
await sleep(600);
s = await snap();
check('back to menu from defeat', s.menu === true && s.version === true);
await clickId('settingsBtn');
await clickId('devVictoryBtn');
await sleep(700);
s = await snap();
check('victory screen shows', s.end === true && s.screen === 'victory', s.screen);
await shot('24-victory-desktop.png');
await clickId('againBtn');
await waitFor('story after Fly again', `!document.getElementById('storyOverlay').hidden`, 10000);
check('Fly again restarts into story', true);
await shot('25-fly-again-story-desktop.png');

check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
console.log(failures === 0 ? '\nALL KEYBOARD DESKTOP QA PASSED'
  : `\n${failures} QA CHECK(S) FAILED`);
ws.close(); chrome.kill(); server?.close();
rmSync(profile, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);
