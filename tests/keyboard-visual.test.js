// Regression tests for Raz's 2027-01-01 keyboard/desktop playtest:
// nose pointed down in a climb, laser bolts flew as sideways stripes,
// keyboard throttle did nothing, and stray keys queued through cards.
// The autopilot bot steps the sim directly, so none of these paths
// (visual model orientation, bolt mesh axis, real input object
// reused across frames) were covered before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shipEuler, boltQuaternion, headingBasis } from '../src/sim/camera.js?v=3.4.0';
import { createSim, stepSim } from '../src/sim/sim.js?v=3.4.0';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const idle = { steerX: 0, steerY: 0, fire: false, ball: false, throttle: null, throttleDelta: 0 };

// Apply Euler YXZ (three.js order 'YXZ': R = Ry * Rx * Rz) to a vector,
// independently of the game code, so the test checks real geometry.
function applyEulerYXZ(e, v) {
  // Rz
  let x = Math.cos(e.z) * v.x - Math.sin(e.z) * v.y;
  let y = Math.sin(e.z) * v.x + Math.cos(e.z) * v.y;
  let z = v.z;
  // Rx
  const y2 = Math.cos(e.x) * y - Math.sin(e.x) * z;
  const z2 = Math.sin(e.x) * y + Math.cos(e.x) * z;
  y = y2; z = z2;
  // Ry
  const x3 = Math.cos(e.y) * x + Math.sin(e.y) * z;
  const z3 = -Math.sin(e.y) * x + Math.cos(e.y) * z;
  return { x: x3, y, z: z3 };
}
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

test('visual nose (-Z model) points along velocity in climb and dive', () => {
  for (const [yaw, pitch, roll] of [[0, 0.8, 0], [0, -0.8, 0], [1.2, 0.5, -0.6],
    [-2.4, -0.45, 0.7], [3.0, 0.95, 0.3], [0, 0, 0]]) {
    const nose = applyEulerYXZ(shipEuler(yaw, pitch, roll), { x: 0, y: 0, z: -1 });
    const fwd = headingBasis(yaw, pitch).fwd; // == sim velocity direction
    assert.ok(dot(nose, fwd) > 0.9999,
      `yaw=${yaw} pitch=${pitch}: nose ${JSON.stringify(nose)} vs fwd ${JSON.stringify(fwd)}`);
    assert.equal(Math.sign(nose.y), Math.sign(pitch) || 0,
      'climb pitch must raise the visual nose, dive must lower it');
  }
});

test('visual nose (+Z enemy hull, yaw flipped) also points along facing', () => {
  for (const [yaw, pitch] of [[0, 0.5], [0, -0.5], [2.0, 0.4], [-1.0, -0.3]]) {
    const nose = applyEulerYXZ(shipEuler(yaw, pitch, 0, true), { x: 0, y: 0, z: 1 });
    const fwd = headingBasis(yaw, pitch).fwd;
    assert.ok(dot(nose, fwd) > 0.9999, `yaw=${yaw} pitch=${pitch}`);
  }
});

test('world sync uses shipEuler, never the old inverted -pitch', () => {
  const world = read('../src/render/world.js');
  assert.ok(!world.includes('rotation.x = -p.pitch'), 'player pitch sign');
  assert.ok(!world.includes('m.rotation.x = -d.pitch'), 'drone pitch sign');
  assert.ok(world.includes('shipEuler(p.yaw, p.pitch, p.roll)'));
});

// Rotate vector by quaternion, independently of the game code.
function applyQuat(q, v) {
  const { x, y, z, w } = q;
  const ix = w * v.x + y * v.z - z * v.y;
  const iy = w * v.y + z * v.x - x * v.z;
  const iz = w * v.z + x * v.y - y * v.x;
  const iw = -x * v.x - y * v.y - z * v.z;
  return {
    x: ix * w + iw * -x + iy * -z - iz * -y,
    y: iy * w + iw * -y + iz * -x - ix * -z,
    z: iz * w + iw * -z + ix * -y - iy * -x,
  };
}

test('laser bolt long axis (+Y cylinder) aligns with velocity', () => {
  for (const dir of [{ x: 0, y: 0, z: -560 }, { x: 120, y: 300, z: -450 },
    { x: -400, y: -200, z: 100 }, { x: 0, y: -560, z: 0 }, { x: 560, y: 0, z: 0 }]) {
    const axis = applyQuat(boltQuaternion(dir), { x: 0, y: 1, z: 0 });
    const len = Math.hypot(dir.x, dir.y, dir.z);
    const want = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
    assert.ok(dot(axis, want) > 0.9999,
      `dir ${JSON.stringify(dir)} axis ${JSON.stringify(axis)}`);
  }
  const world = read('../src/render/world.js');
  assert.ok(!world.includes('rotateX(-Math.PI / 2)'),
    'no second rotation may turn the bolt perpendicular to travel');
});

test('keyboard throttle accumulates across frames with the slider value set', () => {
  // Real main loop reuses one input object whose throttle is the
  // slider value; the delta must write back or it resets every frame.
  const sim = createSim();
  const input = { ...idle, throttle: sim.player.throttle, throttleDelta: 1 };
  const start = sim.player.throttle;
  for (let i = 0; i < 60; i++) stepSim(sim, input, 1 / 60);
  assert.ok(sim.player.throttle > start + 0.4,
    `hold R 1s: throttle ${start} -> ${sim.player.throttle}`);
  input.throttleDelta = -1;
  for (let i = 0; i < 120; i++) stepSim(sim, input, 1 / 60);
  assert.ok(sim.player.throttle < 0.1,
    `hold F 2s: throttle -> ${sim.player.throttle}`);
});

test('lasers originate at the wide intake cannons, not the hull center', () => {
  const sim = createSim();
  sim.enemies.length = 0; // no lock target: straight ahead
  stepSim(sim, { ...idle, fire: true }, 1 / 60);
  assert.equal(sim.lasers.length, 2);
  const p = sim.player;
  const offsets = sim.lasers.map((l) => Math.abs(l.x - p.x)).sort((a, b) => a - b);
  assert.ok(offsets[0] > 7, `muzzle lateral offset ${offsets[0]} (intakes, wingspan 27)`);
  for (const l of sim.lasers) {
    assert.ok(l.z < p.z, 'bolt spawns ahead of the ship');
    assert.ok(l.vz < 0 && Math.abs(l.vx) < 1, 'bolt flies along the nose');
  }
});

test('stray keys on cards cannot queue: input/main guards are in place', () => {
  const input = read('../src/platform/input.js');
  assert.ok(input.includes("e.code === 'KeyE' && inFlight()"),
    'E only charges in open flight');
  assert.ok(input.includes("e.code === 'Enter' && inFlight()"),
    'Enter in flight cannot re-trigger a focused button');
  const main = read('../src/main.js');
  assert.ok(main.includes('input.ball = false; // a PULSE/E tap on a card'),
    'frame loop drops ball presses while a card is up');
  assert.ok(main.includes('if (isMissionOpen()) { setMissionOpen(false); return; }'),
    'Escape closes the mission panel before toggling pause');
  const ui = read('../src/ui/ui.js');
  assert.ok(ui.includes("e.target.closest?.('button')?.blur()"),
    'pointer-clicked buttons lose focus so Space/Enter stay game keys');
});
