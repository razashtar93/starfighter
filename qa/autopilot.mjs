// Autopilot playtest: drives the REAL game continuously in headless
// Chromium (CDP, same pattern as qa-flight-v302.mjs) — smooth stick
// sequences, lasers, energy ball, dev-jump to planet + boss chapters,
// then a portrait segment — capturing frames at 8fps of SIM time and
// pulling window.__starfighterTelemetry.
//
// Why stepped: headless SwiftShader renders this scene at ~2fps, and the
// game's dt cap (0.05s) would make real-time play run ~10x slow-motion
// (measured 2026-12-25: 102 frames / 4.3s of sim in a 42s script). So
// after the real menu/story click-through, the bot steps the sim at a
// fixed 60Hz with continuously interpolated stick input, renders, and
// captures every 0.125s of sim time. Same sim, same input path
// (window.__starfighter.step), honest sim-time video. Telemetry frames
// are recorded per capture chunk via __starfighterTelemetry.sampleFrame;
// their frameMs is the wall cost of stepping+rendering that chunk under
// SwiftShader — not phone frame time. Outputs (qa/autopilot-output/, gitignored):
//   autopilot.mp4      encoded capture (ffmpeg)
//   contact-sheet.png  key frames tiled (level/climb/dive/turn/fire/ball/
//                      planet/boss/portrait)
//   telemetry.json     full telemetry snapshot + summary + assertions
//   key-*.png          the individual key frames
//
// Usage: node qa/autopilot.mjs [baseUrl]
//   No baseUrl: spawns its own static server for the repo root.
//   With baseUrl: uses that already-running server, e.g.
//     python3 -m http.server 8000 &  node qa/autopilot.mjs http://localhost:8000/
// Env: CHROME=/path/to/chrome-headless-shell (default: playwright cache)
//
// Assertions (exit nonzero on failure): nose-vs-velocity angle < 5deg
// sustained, camera viewDot > 0.7, no page errors. Frame times are
// SwiftShader (software GL), NOT phone performance — read them as such.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const QA_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(QA_DIR, '..');
const OUT = join(QA_DIR, 'autopilot-output');
const FRAMES = join(OUT, 'frames');
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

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
const PORT = 9351;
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

// --- frame capture: one screenshot per 0.125s of sim time (8fps) ---
let frameIndex = 0;
async function captureFrame() {
  const res = await send('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
  writeFileSync(join(FRAMES, `frame-${String(frameIndex++).padStart(4, '0')}.jpg`),
    Buffer.from(res.result.data, 'base64'));
}
async function keyShot(name) {
  // Key frames at full pixel ratio for a crisp contact sheet; the video
  // frames run at half pixel ratio (SwiftShader fill-rate).
  const keyRatio = name === 'planet' ? 0.5 : 1; // planet: vertex-bound, see below
  await evaluate(`(() => { const sf = window.__starfighter; if (!sf) return;
    sf.world.renderer.setPixelRatio(${keyRatio});
    sf.world.renderer.setSize(innerWidth, innerHeight, false);
    sf.world.render(sf.sim, 1 / 60); })()`).catch(() => {});
  const res = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `key-${name}.png`), Buffer.from(res.result.data, 'base64'));
  await evaluate(`(() => { const sf = window.__starfighter; if (!sf) return;
    sf.world.renderer.setPixelRatio(0.5);
    sf.world.renderer.setSize(innerWidth, innerHeight, false); })()`).catch(() => {});
  console.log('key frame', name);
}

const summary = { baseUrl, segments: [] };
try {
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  // Large-phone landscape (primary orientation).
  await send('Emulation.setDeviceMetricsOverride',
    { width: 932, height: 430, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: `${baseUrl}?qa=autopilot-${Date.now()}` });
  for (let i = 0; i < 60; i++) {
    if (await evaluate('!!window.__starfighter').catch(() => false)) break;
    await sleep(500);
  }
  check('page booted', await evaluate('!!window.__starfighter'));
  check('telemetry exposed', await evaluate('!!window.__starfighterTelemetry'));
  summary.version = await evaluate(`document.getElementById('version').textContent.trim()`);
  console.log(summary.version);
  // Wait for prewarm (Launch unlocks) — SwiftShader can be slow.
  let ready = false;
  for (let i = 0; i < 180; i++) {
    if (await evaluate(`!document.getElementById('playBtn').disabled`).catch(() => false)) {
      ready = true; break;
    }
    await sleep(1000);
  }
  check('prewarm finished, Launch enabled', ready);

  await keyShot('menu');

  // Low quality: SwiftShader frame budget; flight/camera behavior is
  // quality-independent. Invincible so enemy fire cannot end the run early.
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.state.settings.quality = 'low'; sf.world.setQuality('low');
    sf.world.renderer.setPixelRatio(0.5);
    sf.world.renderer.setSize(innerWidth, innerHeight, false);
    if (!sf.sim.invincible) sf.actions.devInvincible();
    document.getElementById('playBtn').click(); })()`);
  await sleep(800);
  await evaluate(`document.getElementById('storySkipBtn').click()`); // intro
  await sleep(600);
  await evaluate(`document.getElementById('hyperspaceOverlay').click()`); // skip jump
  await sleep(600);
  await evaluate(`document.getElementById('storySkipBtn').click()`); // briefing
  await sleep(500);
  check('game playing after story flow',
    await evaluate(`window.__starfighter.state.screen === 'playing'`));

  // Freeze the rAF loop (screen flag only; HUD/controls stay visible, no
  // pause overlay) and drive the sim stepped at 60Hz from here — see the
  // header note. Stick targets interpolate smoothly per sim step, like a
  // thumb easing the joystick.
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.state.screen = 'paused';
    window.__starfighterTelemetry.clear();
    window.__starfighterTelemetry.start();
    window.__starfighterTelemetry.recordEvent('chapter',
      { chapter: 0, mission: 'drones' }, sf.sim.time);
    const bot = { tx: 0, ty: 0, cx: 0, cy: 0, fire: false, ball: false };
    window.__autopilot = bot;
    bot.advance = (seconds) => {
      const steps = Math.max(1, Math.round(seconds * 60));
      const t0 = performance.now();
      for (let i = 0; i < steps; i++) {
        const k = 0.1; // thumb smoothing per 1/60s step
        bot.cx += (bot.tx - bot.cx) * k;
        bot.cy += (bot.ty - bot.cy) * k;
        sf.input.steerX = bot.cx; sf.input.steerY = bot.cy;
        sf.input.fire = bot.fire;
        sf.step(1 / 60, { steerX: bot.cx, steerY: bot.cy,
          fire: bot.fire, ball: bot.ball });
        bot.ball = false;
      }
      sf.updateHud(sf.sim, sf.world);
      sf.world.render(sf.sim, 1 / 60);
      const ms = performance.now() - t0;
      window.__starfighterTelemetry.sampleFrame(sf.sim.time, seconds, ms,
        sf.sim, sf.world.camera.position, sf.input);
      const p = sf.sim.player;
      return { t: sf.sim.time, pitchDeg: p.pitch * 180 / Math.PI,
        yaw: p.yaw, hull: p.hull, ballState: p.ballState,
        chapter: sf.sim.phaseIndex, zone: sf.sim.zone };
    }; })()`);
  const stick = (tx, ty, fire = false) =>
    evaluate(`Object.assign(window.__autopilot, { tx: ${tx}, ty: ${ty}, fire: ${fire} })`);
  const CHUNK = 0.125; // sim seconds per captured frame (8fps video)
  // chunkSeconds > CHUNK thins captures where SwiftShader renders are
  // very expensive (planet terrain/vegetation: ~1min/frame measured);
  // those video stretches run correspondingly faster than sim time.
  async function segment(name, simSeconds, tx, ty, fire = false, keyAtEnd = true,
    chunkSeconds = CHUNK) {
    console.log(`segment ${name} (${simSeconds}s sim, stick ${tx},${ty}${fire ? ' +FIRE' : ''})`);
    summary.segments.push({ name, simSeconds, tx, ty, fire, chunkSeconds });
    await stick(tx, ty, fire);
    let last = null;
    for (let t = 0; t < simSeconds - 1e-9; t += chunkSeconds) {
      last = await evaluate(`window.__autopilot.advance(${chunkSeconds})`);
      await captureFrame();
    }
    console.log('  ->', JSON.stringify(last));
    if (keyAtEnd) await keyShot(name);
    return last;
  }

  await segment('level', 1.5, 0, 0);
  await segment('climb', 2, 0, 1);
  await segment('release-after-climb', 1.25, 0, 0);
  await segment('dive', 2, 0, -1);
  await segment('release-after-dive', 1.25, 0, 0);
  await segment('turn-left', 1.5, -1, 0);
  await segment('turn-right', 1.5, 1, 0);
  await segment('fire', 1.5, 0.25, 0.15, true);
  // Energy ball: press to charge, press again to release.
  console.log('segment ball-charge / ball-release');
  summary.segments.push({ name: 'ball', simSeconds: 3.25 });
  await stick(0, 0.1, false);
  await evaluate(`window.__autopilot.ball = true`);
  await segment('ball-charge', 1.75, 0, 0.1, false, false);
  await keyShot('ball-charged');
  await evaluate(`window.__autopilot.ball = true`);
  await segment('ball-released', 1.5, 0, 0.1, false, false);
  await keyShot('ball-released');

  // Planet chapter via dev jump, fly + fire over the surface.
  console.log('segment planet (dev jump)');
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.actions.devJump('planet'); sf.state.screen = 'paused';
    // Planet terrain/vegetation is the SwiftShader worst case: quarter
    // pixel ratio + sparse captures keep the run finite.
    sf.world.renderer.setPixelRatio(0.25);
    sf.world.renderer.setSize(innerWidth, innerHeight, false); })()`);
  await segment('planet-climb', 1, 0, 0.45, false, false, 1);
  await segment('planet', 3, 0.45, 0.1, true, true, 1);
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.world.renderer.setPixelRatio(0.5);
    sf.world.renderer.setSize(innerWidth, innerHeight, false); })()`);
  // Boss chapter: mothership spawns behind the ship, so turn around first.
  console.log('segment boss (dev jump + turn to face it)');
  await evaluate(`(() => { const sf = window.__starfighter; sf.actions.devJump('boss'); sf.state.screen = 'paused'; })()`);
  await segment('boss-turn', 2.5, 1, 0, false, false, 0.25);
  await segment('boss', 2, 0, 0.1, true, true, 0.25);
  // Portrait segment: narrow framing, level then climb.
  console.log('segment portrait');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 430, height: 932, deviceScaleFactor: 1, mobile: true });
  await sleep(900);
  await evaluate(`(() => { const sf = window.__starfighter;
    sf.world.resize();
    sf.world.renderer.setPixelRatio(0.5);
    sf.world.renderer.setSize(innerWidth, innerHeight, false);
    sf.world.snapCamera(sf.sim); })()`);
  await segment('portrait-level', 1.25, 0, 0, false, false, 0.25);
  await segment('portrait', 1.75, 0, 0.8, false, true, 0.25);
  await stick(0, 0, false);

  summary.capturedFrames = frameIndex;
  summary.captureFpsSimTime = 8;

  // --- telemetry + assertions ---
  const snap = await evaluate(`window.__starfighterTelemetry.snapshot()`);
  const frames = snap.frames.filter((f) => f.speed > 1);
  const angles = frames.map((f) => f.noseVelAngleDeg).filter((v) => v !== null);
  const sustainedBad = angles.filter((v) => v >= 5).length;
  const viewDots = frames.map((f) => f.viewDot).filter((v) => v !== null);
  summary.telemetry = {
    frames: snap.frameCount, totalFrames: snap.totalFrames,
    events: snap.events,
    noseVelAngleDeg: snap.stats.noseVelAngleDeg,
    angleFramesAtOrAbove5Deg: sustainedBad,
    viewDot: snap.stats.viewDot,
    viewDotFramesAtOrBelow07: viewDots.filter((v) => v <= 0.7).length,
    pitchDeg: snap.stats.pitchDeg,
    frameMsSwiftShader: snap.stats.frameMs,
    chaptersSeen: [...new Set(frames.map((f) => f.chapter))],
    zonesSeen: [...new Set(frames.map((f) => f.zone))],
    hullEnd: frames.at(-1)?.hull, dronesAliveEnd: frames.at(-1)?.dronesAlive,
  };
  writeFileSync(join(OUT, 'telemetry.json'),
    JSON.stringify({ summary, snapshot: snap }, null, 2));
  console.log(JSON.stringify(summary.telemetry, null, 2));

  check('nose-vs-velocity angle < 5deg sustained',
    angles.length > 100 && sustainedBad === 0,
    `mean=${snap.stats.noseVelAngleDeg.avg?.toFixed(3)}deg max=${snap.stats.noseVelAngleDeg.max?.toFixed(3)}deg badFrames=${sustainedBad}/${angles.length}`);
  check('camera viewDot > 0.7 (always behind ship)',
    viewDots.length > 100 && viewDots.every((v) => v > 0.7),
    `min=${snap.stats.viewDot.min?.toFixed(3)} badFrames=${summary.telemetry.viewDotFramesAtOrBelow07}/${viewDots.length}`);
  check('ball charge+fire events logged',
    snap.events.some((e) => e.type === 'ballChargeStart') &&
    snap.events.some((e) => e.type === 'ballFire'),
    snap.events.map((e) => e.type).join(','));
  check('planet + boss chapters reached',
    summary.telemetry.chaptersSeen.includes(2) && summary.telemetry.chaptersSeen.includes(4),
    `chapters=${summary.telemetry.chaptersSeen.join(',')}`);
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} finally {
  try { ws.close(); } catch { /* already closed */ }
  chrome.kill();
  if (server) server.close();
}

// --- encode video + contact sheet with ffmpeg ---
function ffmpeg(args, label) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args],
    { encoding: 'utf8' });
  if (r.status !== 0) console.error(`ffmpeg ${label} failed:`, r.stderr?.slice(-800));
  return r.status === 0;
}
if (frameIndex > 10) {
  // Portrait frames are padded into the landscape canvas.
  const okVideo = ffmpeg(['-framerate', '8', '-i', join(FRAMES, 'frame-%04d.jpg'),
    '-vf', 'scale=932:430:force_original_aspect_ratio=decrease,' +
      'pad=932:430:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-movflags', '+faststart',
    join(OUT, 'autopilot.mp4')], 'video');
  check('video encoded', okVideo, join(OUT, 'autopilot.mp4'));
  const keys = ['menu', 'level', 'climb', 'dive', 'turn-left', 'turn-right',
    'fire', 'ball-charged', 'planet', 'boss', 'portrait', 'ball-released']
    .filter((k) => existsSync(join(OUT, `key-${k}.png`)));
  const inputs = keys.flatMap((k) => ['-i', join(OUT, `key-${k}.png`)]);
  const tiles = keys.map((_, i) =>
    `[${i}:v]scale=466:260:force_original_aspect_ratio=decrease,` +
    `pad=466:260:(ow-iw)/2:(oh-ih)/2[t${i}]`).join(';');
  const okSheet = ffmpeg([...inputs, '-filter_complex',
    `${tiles};${keys.map((_, i) => `[t${i}]`).join('')}xstack=inputs=${keys.length}:` +
    'layout=0_0|466_0|932_0|1398_0|0_260|466_260|932_260|1398_260|' +
    '0_520|466_520|932_520|1398_520[out]',
    '-map', '[out]', '-frames:v', '1', join(OUT, 'contact-sheet.png')], 'contact sheet');
  check('contact sheet built', okSheet, `${keys.length} key frames`);
}
console.log(failures === 0 ? '\nAUTOPILOT PASSED' : `\n${failures} AUTOPILOT CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
