// Calibration invariants vs reference games (CALIBRATION.md, v3.2.1).
// Ranges come from Ace Combat-derived rates + Star Fox framing;
// estimates there are labelled as estimates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSim, stepSim } from '../src/sim/sim.js?v=3.5.0';
import { PLAYER } from '../src/content/config.js?v=3.5.0';
import { CHASE, createChaseCamera, snapChaseCamera, chaseCameraStep, wrapAngle }
  from '../src/sim/camera.js?v=3.5.0';
import { destackMarkers } from '../src/ui/ui.js?v=3.5.0';

const idle = { steerX: 0, steerY: 0, fire: false, ball: false, throttle: null, throttleDelta: 0 };
const deg = (r) => r * 180 / Math.PI;

function timeToTurn(targetRad) {
  const sim = createSim(); sim.enemies = [];
  let t = 0;
  while (Math.abs(sim.player.yaw) < targetRad && t < 10) {
    stepSim(sim, { ...idle, steerX: 1 }, 1 / 60); t += 1 / 60;
  }
  return { t, roll: Math.abs(sim.player.roll) };
}

test('calibration: heading turn rate and 90/180 times in reference range', () => {
  assert.ok(deg(PLAYER.yawRate) >= 42 && deg(PLAYER.yawRate) <= 55,
    `yawRate ${deg(PLAYER.yawRate)}deg/s in 42-55`);
  const t90 = timeToTurn(Math.PI / 2), t180 = timeToTurn(Math.PI);
  assert.ok(t90.t >= 1.6 && t90.t <= 2.1, `90deg turn ${t90.t}s in 1.6-2.1`);
  assert.ok(t180.t >= 3.2 && t180.t <= 4.2, `180deg turn ${t180.t}s in 3.2-4.2`);
  assert.ok(deg(t180.roll) >= 50 && deg(t180.roll) <= 65,
    `bank ${deg(t180.roll)}deg in 50-65`);
});

test('calibration: pitch rate, max pitch, auto-level in reference range', () => {
  assert.ok(deg(PLAYER.pitchRate) >= 38 && deg(PLAYER.pitchRate) <= 50);
  assert.ok(deg(PLAYER.maxPitch) >= 50 && deg(PLAYER.maxPitch) <= 65);
  const sim = createSim(); sim.enemies = [];
  for (let i = 0; i < 180; i++) stepSim(sim, { ...idle, steerY: 1 }, 1 / 60);
  const p0 = sim.player.pitch;
  assert.ok(Math.abs(p0 - PLAYER.maxPitch) < 0.02, 'reaches max pitch');
  let t = 0;
  while (Math.abs(sim.player.pitch) > p0 * 0.1 && t < 5) {
    stepSim(sim, idle, 1 / 60); t += 1 / 60;
  }
  assert.ok(t <= 1.6, `auto-level to 10% in ${t}s (was 3.17s pre-calibration)`);
});

test('calibration: camera lag 5-12deg in full turn, always behind', () => {
  const player = { x: 0, y: 100, z: 0, yaw: 0, pitch: 0, steerX: 1, steerY: 0 };
  const cam = snapChaseCamera(createChaseCamera(), player, 37, 12);
  for (let i = 0; i < 120; i++) {
    player.yaw -= PLAYER.yawRate / 60;
    player.x += Math.sin(-player.yaw) * 1.4;
    player.z -= Math.cos(player.yaw) * 1.4;
    chaseCameraStep(cam, player, 1 / 60, { back: 37, up: 12 });
  }
  const lag = Math.abs(deg(wrapAngle(player.yaw - cam.yaw)));
  assert.ok(lag >= 4 && lag <= 13, `camera lag ${lag}deg in ~5-12`);
  assert.ok(CHASE.posFollowRate >= 6 && CHASE.posFollowRate <= 13, 'position tau 0.08-0.15s');
});

test('visual: marker labels de-stack instead of overlapping', () => {
  const pts = [{ x: 400, y: 300 }, { x: 410, y: 305 }, { x: 405, y: 298 }, { x: 800, y: 300 }];
  const out = destackMarkers(pts);
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    assert.ok(Math.abs(out[i].x - out[j].x) >= 150 || Math.abs(out[i].y - out[j].y) >= 26,
      `labels ${i}/${j} do not overlap`);
  }
  assert.deepEqual(out[3], { x: 800, y: 300 }, 'isolated label unmoved');
});

test('visual: HUD panels truly transparent, no backdrop blur', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const sel of ['#statusBox', '#objectiveBox', '#radar', '#comms', '#banner']) {
    const block = html.slice(html.indexOf(sel + ' {'), html.indexOf(sel + ' {') + 420);
    const m = block.match(/background: rgba\(\d+,\d+,\d+,([\d.]+)\)/);
    assert.ok(m && parseFloat(m[1]) <= 0.14, `${sel} alpha ${m && m[1]} <= 0.14`);
    assert.ok(!block.includes('backdrop-filter'), `${sel} has no backdrop blur`);
  }
});
