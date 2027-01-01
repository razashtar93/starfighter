// Hull collision regression (v3.4.1, Raz): the player could fly
// straight through enemy ships. Ram = swept hit, separation, damage
// scaled by closing speed, cooldown, capital shields still rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, stepSim, jumpToPhase, COLLISION, ramDamage, segmentSphereEntry }
  from '../src/sim/sim.js?v=3.5.0';

// Park one enemy dead ahead, everything else far away and stunned,
// wingmen dead so only the ram can hurt it.
function ramSetup(kind = null, ahead = 120) {
  const sim = createSim();
  const p = sim.player;
  sim.drones.forEach((d) => { d.alive = false; });
  sim.enemies.forEach((x, i) => {
    x.x = 9000 + i * 100; x.y = 9000; x.z = 9000; x.stun = 999;
  });
  const e = sim.enemies[0];
  if (kind) { e.kind = kind; }
  const radii = { drone: 8, fighter: 9, brute: 16, mech: 13, tower: 24, crescent: 34, boss: 58 };
  const hps = { drone: 30, fighter: 48, brute: 150, mech: 90, tower: 260, crescent: 420, boss: 780 };
  if (kind) { e.radius = radii[kind]; e.hp = e.maxHp = hps[kind]; }
  Object.assign(e, { x: p.x, y: p.y, z: p.z - ahead, vx: 0, vy: 0, vz: 0, stun: 999,
    shieldUp: kind === 'boss' || kind === 'tower' || kind === 'crescent' });
  p.throttle = 1;
  return { sim, p, e };
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function fly(sim, seconds, input = {}) {
  let min = Infinity;
  const e = sim.enemies[0];
  for (let i = 0; i < seconds * 60; i++) {
    stepSim(sim, { steerX: 0, steerY: 0, fire: false, ...input }, 1 / 60);
    if (e.alive) min = Math.min(min, dist(sim.player, e));
  }
  return min;
}

test('ramming a scout: no pass-through, enemy destroyed, player hurt', () => {
  const { sim, p, e } = ramSetup('drone');
  const hullShield = p.hull + p.shield;
  const min = fly(sim, 4);
  assert.equal(e.alive, false, 'small enemy destroyed by ram');
  assert.ok(sim.kills >= 1, 'ram kill counts');
  assert.ok(p.hull + p.shield < hullShield, 'player took ram damage');
  assert.ok(sim.events.some((ev) => ev.type === 'shipCollision'), 'collision event');
});

test('never inside a surviving hull (brute at max speed, no tunneling)', () => {
  const { sim, p, e } = ramSetup('brute');
  e.hp = e.maxHp = 99999;
  const R = e.radius + COLLISION.playerRadius;
  let min = Infinity;
  for (let i = 0; i < 360; i++) {
    stepSim(sim, { steerX: 0, steerY: 0, fire: false }, 1 / 60);
    min = Math.min(min, dist(p, e));
    assert.ok(dist(p, e) >= R - 0.6, `inside hull at frame ${i}: ${dist(p, e)} < ${R}`);
  }
  assert.ok(min >= R - 0.6);
});

test('graze hurts far less than head-on', () => {
  assert.ok(ramDamage(15).player < ramDamage(160).player * 0.45);
  assert.ok(ramDamage(15).enemy < ramDamage(160).enemy * 0.5);
  assert.ok(ramDamage(10000).player <= COLLISION.playerDamageMax, 'capped, not instant death');
});

test('mothership: shielded ram pushes out, shield shrugs damage', () => {
  const { sim, p, e } = ramSetup('boss', 220);
  const hp0 = e.hp;
  fly(sim, 5);
  assert.equal(e.alive, true);
  assert.ok(e.hp > hp0 - 30, `shield absorbed ram (${hp0} -> ${e.hp})`);
  assert.ok(dist(p, e) >= e.radius + COLLISION.playerRadius - 0.6, 'not inside mothership');
});

test('cooldown: grinding along a hull does not multi-hit', () => {
  const { sim, p, e } = ramSetup('brute');
  e.hp = e.maxHp = 99999;
  fly(sim, 1.2); // impact + bounce
  const hits1 = sim.events.filter((ev) => ev.type === 'shipCollision').length;
  assert.equal(hits1, 1, 'exactly one damage tick for the impact');
});

test('swept segment catches a full-frame tunnel', () => {
  // One frame at max speed crosses ~2.2 units; a huge dt step in tests
  // must still register entry through a small hull.
  const t = segmentSphereEntry({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: -100 },
    { x: 0, y: 0, z: 0 }, 16);
  assert.ok(t !== null && t > 0.4 && t < 0.5);
  assert.equal(segmentSphereEntry({ x: 50, y: 0, z: 100 }, { x: 50, y: 0, z: -100 },
    { x: 0, y: 0, z: 0 }, 16), null, 'clean miss stays a miss');
});

test('ram kill advances the wave like a laser kill', () => {
  const sim = createSim();
  const p = sim.player;
  sim.drones.forEach((d) => { d.alive = false; });
  // Leave exactly one enemy in wave 1, dead ahead.
  sim.enemies.slice(1).forEach((x) => { x.alive = false; });
  const e = sim.enemies[0];
  Object.assign(e, { x: p.x, y: p.y, z: p.z - 100, vx: 0, vy: 0, vz: 0, stun: 999 });
  p.throttle = 1;
  fly(sim, 4);
  assert.equal(e.alive, false);
  assert.equal(sim.wave, 2, 'wave 2 spawned after ram cleared wave 1');
});

test('invincible dev mode: separation holds, no player damage', () => {
  const { sim, p, e } = ramSetup('brute');
  e.hp = e.maxHp = 99999;
  sim.invincible = true;
  fly(sim, 4);
  assert.equal(p.hull, 100);
  assert.ok(dist(p, e) >= e.radius + COLLISION.playerRadius - 0.6);
});
