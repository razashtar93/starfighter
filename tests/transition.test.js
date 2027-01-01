// Atmosphere entry/exit without a portal (v3.5.0 prototype, Raz):
// fly to Verdania itself, cloud whiteout masks the swap, climb out
// the same way. Patrol must be cleared first; controls stay live.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, stepSim, jumpToPhase, objectiveTarget, currentMission,
  transitionWhiteout } from '../src/sim/sim.js?v=3.5.0';
import { WORLD } from '../src/content/config.js?v=3.5.0';

const idle = { steerX: 0, steerY: 0, fire: false };
function run(sim, input, seconds) {
  for (let i = 0; i < seconds * 60; i++) stepSim(sim, input, 1 / 60);
}
function clearedDescend() {
  const sim = createSim();
  jumpToPhase(sim, 1);
  for (const e of sim.enemies) e.alive = false;
  sim.wave = 4; // patrol done; objective is the planet
  return sim;
}

test('entry locked while patrol alive, even inside the atmosphere', () => {
  const sim = createSim();
  jumpToPhase(sim, 1);
  Object.assign(sim.player, { ...WORLD.entryPoint, pitch: -0.4 });
  run(sim, idle, 3.5);
  assert.equal(sim.zone, 'space');
  assert.equal(currentMission(sim).id, 'descend');
  assert.equal(sim.transition.phase, 'none');
});

test('entry: fly to planet, whiteout peaks, swap to surface, briefing after', () => {
  const sim = clearedDescend();
  Object.assign(sim.player, { x: WORLD.entryPoint.x, y: WORLD.entryPoint.y + 160,
    z: WORLD.entryPoint.z, yaw: 0, pitch: -0.9, throttle: 1 });
  let peak = 0, sawEntry = false;
  for (let i = 0; i < 60 * 8 && currentMission(sim).id !== 'planet'; i++) {
    stepSim(sim, { ...idle, steerY: -1 }, 1 / 60);
    peak = Math.max(peak, transitionWhiteout(sim.transition));
    if (sim.transition.phase === 'entry') sawEntry = true;
  }
  assert.ok(sawEntry, 'entry state machine ran');
  assert.ok(peak > 0.85, `whiteout peaked (${peak.toFixed(2)})`);
  // Let the cloud clear: briefing only after emerge.
  run(sim, idle, 3);
  assert.equal(sim.zone, 'planet');
  assert.equal(currentMission(sim).id, 'planet');
  assert.equal(sim.transition.phase, 'none');
  assert.ok(sim.events.some((e) => e.type === 'atmosphere' && e.phase === 'entry'));
  assert.ok(sim.events.some((e) => e.type === 'briefing' && e.mission === 'planet'));
  assert.ok(sim.player.y > 150, 'emerges above the surface, flying');
});

test('exit: climb to altitude, whiteout, emerge in orbit at boss chapter', () => {
  const sim = createSim();
  jumpToPhase(sim, 3);
  for (const e of sim.enemies) e.alive = false;
  sim.wave = 4;
  assert.equal(objectiveTarget(sim).label, 'Climb to orbit');
  sim.player.y = WORLD.exitAltitude - 60;
  sim.player.pitch = 0.8; sim.player.throttle = 1;
  let peak = 0;
  for (let i = 0; i < 60 * 8 && currentMission(sim).id !== 'boss'; i++) {
    stepSim(sim, { ...idle, steerY: 1 }, 1 / 60);
    peak = Math.max(peak, transitionWhiteout(sim.transition));
  }
  run(sim, idle, 3);
  assert.ok(peak > 0.85, `whiteout peaked (${peak.toFixed(2)})`);
  assert.equal(sim.zone, 'space');
  assert.equal(currentMission(sim).id, 'boss');
  assert.ok(sim.enemies.some((e) => e.kind === 'boss' && e.alive));
});

test('no portal proximity: entry works anywhere on the atmosphere shell', () => {
  const sim = clearedDescend();
  // Side of the planet, far from the entry marker.
  const c = WORLD.planetCenter;
  Object.assign(sim.player, { x: c.x + WORLD.atmosphereEntryRadius - 20,
    y: c.y, z: c.z, yaw: -Math.PI / 2, pitch: 0 });
  run(sim, idle, 3.2);
  assert.equal(sim.zone, 'planet');
});

test('controls live through transition: heading/speed carry, steer works', () => {
  const sim = clearedDescend();
  Object.assign(sim.player, { ...WORLD.entryPoint, yaw: 0.7, pitch: -0.3, throttle: 0.9 });
  const speed0 = sim.player.speed;
  run(sim, { ...idle, steerX: 1 }, 1.5); // steer during whiteout
  assert.ok(Math.abs(sim.player.yaw - 0.7) > 0.2, 'steering applied mid-transition');
  run(sim, idle, 2.5);
  assert.equal(sim.zone, 'planet');
  assert.ok(sim.player.speed > speed0 * 0.6, 'speed carried through swap');
  assert.equal(sim.over, null);
});
