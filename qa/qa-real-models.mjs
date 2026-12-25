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
const PORT = 9343;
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
await send('Emulation.setDeviceMetricsOverride', { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: BASE });
for (let i = 0; i < 60; i++) { await sleep(500); if (await evaluate('!!window.__starfighter').catch(() => false)) break; }
check('page booted', await evaluate('!!window.__starfighter'));
await evaluate(`(() => { const sf = window.__starfighter;
  sf.state.settings.quality = 'medium'; sf.world.setQuality('medium'); })()`);
const loaded = await evaluate('window.__starfighter.world.assetsReady');
check('models loaded', loaded >= 16, String(loaded));
check('real mothership file loaded', await evaluate(
  `window.__starfighter.world.modelSource('capital') === 'assets/models/mothership.glb'`),
  await evaluate(`window.__starfighter.world.modelSource('capital')`));
check('real crescent file loaded', await evaluate(
  `window.__starfighter.world.modelSource('crescent') === 'assets/models/crescent.glb'`),
  await evaluate(`window.__starfighter.world.modelSource('crescent')`));
check('version 3.0.0', await evaluate(`document.getElementById('version').textContent.includes('3.0.0')`));
// Settings credits visible.
await evaluate(`document.getElementById('settingsBtn').click()`);
await sleep(400);
check('in-game CC-BY credits', await evaluate(
  `document.getElementById('settingsOverlay').textContent.includes('Tink') &&
   document.getElementById('settingsOverlay').textContent.includes('Jungle Jim')`));
await shot('02-settings-credits-real-v300.png');
await evaluate(`document.getElementById('settingsCloseBtn').click()`);

// Chapter 3: crescent cruiser over Verdania, face it head-on (blades toward player).
await evaluate(`window.__starfighter.actions.devJump('planet')`);
await waitFade();
check('crescent present chapter 3', await evaluate(
  `window.__starfighter.sim.enemies.some(e => e.kind === 'crescent' && e.alive)`));
await evaluate(`(() => { const sf = window.__starfighter;
  const c = sf.sim.enemies.find(e => e.kind === 'crescent');
  sf.sim.player.x = c.x - 55; sf.sim.player.y = c.y + 30; sf.sim.player.z = c.z + 175;
  sf.sim.player.yaw = Math.atan2(-(c.x - sf.sim.player.x), -(c.z - sf.sim.player.z));
  sf.sim.player.pitch = -0.08; sf.input.throttle = 0.05;
  sf.world.snapCamera(sf.sim); })()`);
await sleep(1500);
await shot('05b-midship-crescent-real-v300.png');
// Shield down + closer: verify the real crescent shape/blades clearly.
await evaluate(`(() => { const sf = window.__starfighter;
  const c = sf.sim.enemies.find(e => e.kind === 'crescent');
  c.shieldUp = false; c.shieldDownUntil = sf.sim.time + 999;
  sf.sim.player.x = c.x - 45; sf.sim.player.y = c.y - 28; sf.sim.player.z = c.z + 150;
  sf.sim.player.yaw = Math.atan2(-(c.x - sf.sim.player.x), -(c.z - sf.sim.player.z));
  sf.sim.player.pitch = 0.1; sf.input.throttle = 0.05;
  c.yaw = Math.atan2(-(sf.sim.player.x - c.x), -(sf.sim.player.z - c.z)); c.vx = 10;
  sf.world.snapCamera(sf.sim); })()`);
await sleep(1200);
await shot('05c-midship-crescent-noshield-real-v300.png');
console.log('draw calls (planet/crescent frame):',
  await evaluate('window.__starfighter.world.renderer.info.render.calls'),
  'tris:', await evaluate('window.__starfighter.world.renderer.info.render.triangles'));

// Boss: organic mothership, three-quarter front view of the eye cluster.
await evaluate(`window.__starfighter.actions.devJump('boss')`);
await waitFade();
await evaluate(`(() => { const sf = window.__starfighter;
  const boss = sf.sim.enemies.find(e => e.kind === 'boss');
  sf.sim.player.x = boss.x - 150; sf.sim.player.y = boss.y + 34;
  sf.sim.player.z = boss.z + 195;
  sf.sim.player.yaw = Math.atan2(-(boss.x - sf.sim.player.x), -(boss.z - sf.sim.player.z));
  sf.sim.player.pitch = -0.05;
  sf.input.throttle = 0.05; sf.world.snapCamera(sf.sim); })()`);
await sleep(1500);
check('boss present', await evaluate(
  `window.__starfighter.sim.enemies.some(e => e.kind === 'boss' && e.alive)`));
await shot('07-mothership-real-v300.png');
console.log('draw calls (boss frame):',
  await evaluate('window.__starfighter.world.renderer.info.render.calls'),
  'tris:', await evaluate('window.__starfighter.world.renderer.info.render.triangles'));
// Head-on: orange eye cluster + core should face the player.
await evaluate(`(() => { const sf = window.__starfighter;
  const boss = sf.sim.enemies.find(e => e.kind === 'boss');
  sf.sim.player.x = boss.x; sf.sim.player.y = boss.y + 16; sf.sim.player.z = boss.z + 255;
  sf.sim.player.yaw = 0; sf.sim.player.pitch = -0.02; sf.input.throttle = 0.05;
  sf.world.snapCamera(sf.sim); })()`);
await sleep(1500);
await shot('07b-mothership-headon-real-v300.png');
// Shield down: verify organic hull + orange eye cluster clearly.
await evaluate(`(() => { const sf = window.__starfighter;
  const boss = sf.sim.enemies.find(e => e.kind === 'boss');
  boss.shieldUp = false; boss.shieldDownUntil = sf.sim.time + 999;
  sf.sim.player.x = boss.x - 110; sf.sim.player.y = boss.y - 55; sf.sim.player.z = boss.z + 200;
  sf.sim.player.yaw = Math.atan2(-(boss.x - sf.sim.player.x), -(boss.z - sf.sim.player.z));
  sf.sim.player.pitch = 0.14; sf.input.throttle = 0.05;
  boss.yaw = Math.atan2(-(sf.sim.player.x - boss.x), -(sf.sim.player.z - boss.z)); boss.vx = 10;
  sf.world.snapCamera(sf.sim); })()`);
await sleep(1200);
await shot('07c-mothership-noshield-real-v300.png');

const realErrors = pageErrors.filter((e) => !/favicon/.test(e));
check('no page errors', realErrors.length === 0, realErrors.join(' | ').slice(0, 300));
console.log(failures ? `${failures} FAILURES` : 'ALL PASS');
chrome.kill();
process.exit(failures ? 1 : 0);
