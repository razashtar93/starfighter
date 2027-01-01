import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHASE, wrapAngle, deadzoneAngleStep, headingBasis,
  createChaseCamera, snapChaseCamera, chaseCameraStep,
} from '../src/sim/camera.js?v=3.5.0';
import {
  createSim, stepSim, jumpToPhase, terrainImpact, surfaceHeight,
} from '../src/sim/sim.js?v=3.5.0';

const idle = { steerX: 0, steerY: 0, fire: false, ball: false, throttle: null, throttleDelta: 0 };
function run(sim, input, seconds) {
  for (let i = 0; i < Math.round(seconds * 60); i++) stepSim(sim, input, 1 / 60);
}

// --- Camera: stable frame, ship moves inside it (Raz playtest 2026-12-24) ---

test('camera deadzone: small heading changes do not move the frame at all', () => {
  assert.equal(deadzoneAngleStep(0, 0.02, CHASE.yawDeadzone, CHASE.yawFollowRate, 1 / 60), 0);
  assert.equal(deadzoneAngleStep(0, -0.025, CHASE.yawDeadzone, CHASE.yawFollowRate, 1 / 60), 0);
  // Past the deadzone it moves, but only toward the deadzone edge.
  let yaw = 0;
  for (let i = 0; i < 600; i++) yaw = deadzoneAngleStep(yaw, 1.0, CHASE.yawDeadzone, CHASE.yawFollowRate, 1 / 60);
  assert.ok(Math.abs(yaw - (1.0 - CHASE.yawDeadzone)) < 0.01,
    `frame settles at deadzone edge, ship stays offset (yaw=${yaw})`);
});

test('camera heading lags ship heading in a turn; frame rotates gradually', () => {
  const player = { x: 0, y: 100, z: 0, yaw: 0, pitch: 0, steerX: 1, steerY: 0 };
  const cam = snapChaseCamera(createChaseCamera(), player);
  // Ship yaws right at full rate for 0.5s; camera must lag well behind.
  for (let i = 0; i < 30; i++) {
    player.yaw -= 0.88 / 60; // calibrated yawRate
    player.x += Math.sin(-player.yaw) * 1.4;
    player.z -= Math.cos(player.yaw) * 1.4;
    chaseCameraStep(cam, player, 1 / 60);
  }
  const lag = Math.abs(wrapAngle(player.yaw - cam.yaw));
  assert.ok(lag > 0.05 && lag < 0.22, `reference lag 5-12deg only (lag=${lag})`);
  assert.ok(Math.abs(cam.yaw) > 0.05, 'frame does follow, just gradually');
  assert.ok(Math.abs(cam.yaw) < Math.abs(player.yaw), 'frame never snaps to ship heading');
});

test('steer offset: ship shifts toward stick side/top inside the frame', () => {
  const mk = (steerX, steerY) => {
    const player = { x: 0, y: 100, z: 0, yaw: 0, pitch: 0, steerX, steerY };
    const cam = snapChaseCamera(createChaseCamera(), player);
    for (let i = 0; i < 90; i++) chaseCameraStep(cam, player, 1 / 60);
    return cam;
  };
  const right = mk(1, 0), left = mk(-1, 0), up = mk(0, 1), down = mk(0, -1), center = mk(0, 0);
  assert.ok(right.offsetX > CHASE.maxOffsetX * 0.85, 'full right stick = max right offset');
  assert.ok(left.offsetX < -CHASE.maxOffsetX * 0.85, 'full left stick = max left offset');
  assert.ok(up.offsetY > CHASE.maxOffsetY * 0.85, 'climb = ship up in frame');
  assert.ok(down.offsetY < -CHASE.maxOffsetY * 0.85, 'dive = ship down in frame');
  assert.ok(Math.abs(center.offsetX) < 0.01 && Math.abs(center.offsetY) < 0.01, 'no stick = centered');
  // Look target shifts opposite the offset, which is what moves the ship
  // across the screen (ship right of center when steering right).
  assert.ok(right.lookX < center.lookX - 5, 'look target shifts left, ship appears right');
  assert.ok(up.lookY < center.lookY - 2.5, 'look target shifts down, ship appears up');
  // Portrait: smaller sideways offset so the ship stays on the narrow screen.
  const player = { x: 0, y: 100, z: 0, yaw: 0, pitch: 0, steerX: 1, steerY: 0 };
  const camP = snapChaseCamera(createChaseCamera(), player, 80, 25);
  for (let i = 0; i < 90; i++) chaseCameraStep(camP, player, 1 / 60, { back: 80, up: 25, portrait: true });
  assert.ok(camP.offsetX < right.offsetX, 'portrait offset is tighter');
});

test('camera pitch tracks ship pitch closely (nose/travel never disagree)', () => {
  // Regression (Raz v3.0.1): 62% pitch share + wide deadzone left the
  // nose 33 deg off the frame at max pitch - "points up, moves straight".
  const player = { x: 0, y: 100, z: 0, yaw: 0, pitch: 0, steerX: 0, steerY: 1 };
  const cam = snapChaseCamera(createChaseCamera(), player);
  player.pitch = 0.82; // max climb
  for (let i = 0; i < 300; i++) chaseCameraStep(cam, player, 1 / 60);
  assert.ok(player.pitch - cam.pitch < 0.06,
    `nose within 3.5 deg of frame (ship ${player.pitch}, cam ${cam.pitch})`);
  assert.ok(cam.pitch > 0.7, 'camera climbs with the ship');
  assert.ok(CHASE.yawDeadzone <= 0.04 && CHASE.pitchDeadzone <= 0.03, 'tiny deadzone');
  assert.ok(CHASE.maxOffsetX <= 11 && CHASE.maxOffsetY <= 6, 'bounded steer offset');
});

// --- Terrain crash: explosion + defeat, no ending up inside a mountain ---

test('crash: diving into the ground destroys the ship and ends the game', () => {
  const sim = createSim();
  jumpToPhase(sim, 2);
  sim.events.length = 0;
  // Empty spot: (240,-420) is the siphon tower — hull collision
  // (v3.4.1) now bounces the ship off it before the ground.
  Object.assign(sim.player, {
    x: -600, z: -420, y: surfaceHeight(-600, -420) + 60,
    pitch: -1.0, yaw: 0, throttle: 1, speed: 120,
  });
  run(sim, { ...idle, steerY: -1 }, 1.5); // held dive (release auto-levels)
  assert.equal(sim.over, 'defeat');
  assert.equal(sim.defeatReason, 'crash');
  assert.equal(sim.player.hull, 0);
  const types = sim.events.map((e) => e.type);
  assert.ok(types.includes('explosion'), 'big explosion on crash');
  assert.ok(types.includes('defeat'), 'defeat event for the end screen');
  assert.ok(sim.events.some((e) => e.type === 'crash' && e.fatal), 'fatal crash event');
  assert.ok(sim.player.y >= surfaceHeight(sim.player.x, sim.player.z),
    'wreck rests on the surface, not inside the terrain');
});

test('crash: head-on into a mountain at speed is fatal (Raz bug)', () => {
  const sim = createSim();
  jumpToPhase(sim, 2);
  // Eroded peak near (-850, 950) rises to ~178; fly level into its slope.
  Object.assign(sim.player, { x: -840, z: 1130, y: 130, pitch: 0, yaw: 0, throttle: 0.8, speed: 100 });
  for (let i = 0; i < 60 * 5 && !sim.over; i++) {
    stepSim(sim, idle, 1 / 60);
    sim.player.pitch = 0; // keep it level, straight into the slope
  }
  assert.equal(sim.over, 'defeat');
  assert.equal(sim.defeatReason, 'crash');
});

test('crash: swept segment cannot tunnel through a peak in one step', () => {
  // Eroded range near (-850, 950) peaks ~178 (v3.3.0 terrain).
  const hit = terrainImpact(
    { x: -840, y: 130, z: 1130 }, { x: -840, y: 130, z: 800 },
    { x: 0, y: 0, z: -160 });
  assert.ok(hit, 'contact found along the segment');
  assert.ok(hit.fatal, `head-on impact is fatal (${hit.impactSpeed.toFixed(1)} u/s)`);
  assert.ok(hit.z > 800 && hit.z < 1130, 'contact at the slope, not past the peak');
});

test('crash: diving into the sea is fatal; gentle scrape only damages', () => {
  const sea = createSim();
  jumpToPhase(sea, 2);
  Object.assign(sea.player, { x: -1200, z: -1200, y: 70, pitch: -0.96, yaw: 0, throttle: 1, speed: 120 });
  run(sea, { ...idle, steerY: -1 }, 1.5); // held dive (released stick auto-levels)
  assert.equal(sea.over, 'defeat');
  assert.equal(sea.defeatReason, 'crash');

  const scrape = createSim();
  jumpToPhase(scrape, 2);
  Object.assign(scrape.player, {
    x: 240, z: -420, y: surfaceHeight(240, -420) + 8,
    pitch: -0.15, yaw: 0, throttle: 0, speed: 40,
  });
  const shield0 = scrape.player.shield;
  run(scrape, idle, 0.5);
  assert.equal(scrape.over, null, 'gentle scrape does not end the game');
  assert.ok(scrape.player.shield < shield0, 'scrape still damages');
  assert.ok(scrape.player.y >= surfaceHeight(scrape.player.x, scrape.player.z) + 5,
    'ship rides above the surface after a scrape');
});

test('camera ALWAYS behind ship: hard climb, dive and turn (Raz v3.0.1)', () => {
  // Simulate the ship flying its nose direction at speed while pitch/yaw
  // change hard; every frame the camera must stay behind the travel
  // plane, rear three-quarter view, never above/front.
  for (const [label, steer] of [['climb', { steerX: 0, steerY: 1 }],
                                ['dive', { steerX: 0, steerY: -1 }],
                                ['turn', { steerX: 1, steerY: 0 }],
                                ['climb-turn', { steerX: -1, steerY: 1 }]]) {
    const sim = createSim();
    const p = sim.player;
    p.x = 0; p.y = 200; p.z = 0; p.yaw = 0; p.pitch = 0; p.throttle = 0.8;
    const cam = snapChaseCamera(createChaseCamera(), p, 80, 25);
    for (let i = 0; i < 240; i++) {
      stepSim(sim, { ...steer, fire: false, ball: false, throttle: 0.8 }, 1 / 60);
      chaseCameraStep(cam, p, 1 / 60, { back: 80, up: 25, portrait: true });
      const { fwd, right, up } = headingBasis(p.yaw, p.pitch);
      const rel = { x: cam.x - p.x, y: cam.y - p.y, z: cam.z - p.z };
      const behind = -(rel.x * fwd.x + rel.y * fwd.y + rel.z * fwd.z);
      const lateral = Math.abs(rel.x * right.x + rel.y * right.y + rel.z * right.z);
      const above = rel.x * up.x + rel.y * up.y + rel.z * up.z;
      assert.ok(behind >= 80 * CHASE.minBehindShare - 0.01,
        `${label} frame ${i}: camera behind ship (${behind.toFixed(1)})`);
      assert.ok(lateral <= 80 * CHASE.maxLateralShare + 0.01,
        `${label} frame ${i}: not far sideways (${lateral.toFixed(1)})`);
      assert.ok(above <= 25 * 1.9 + 0.01,
        `${label} frame ${i}: not above canopy line (${above.toFixed(1)})`);
      // View direction (camera -> ship) aligned with travel: rear view.
      const d = Math.hypot(rel.x, rel.y, rel.z);
      const viewDot = -(rel.x * fwd.x + rel.y * fwd.y + rel.z * fwd.z) / d;
      assert.ok(viewDot > 0.72, `${label} frame ${i}: rear view (dot=${viewDot.toFixed(2)})`);
    }
    if (label === 'climb') assert.ok(p.pitch > 0.6 && p.vy > 30, 'climb really climbs');
    if (label === 'dive') assert.ok(p.pitch < -0.6 && p.vy < -30, 'dive really dives');
  }
});
