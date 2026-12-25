import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSim, stepSim, jumpToPhase, continueFreeFlight, damagePlayer,
  currentMission, objectiveTarget, lockedEnemy, forwardOf,
  speedForThrottle, turnRadius, pressBall, releaseBall, droneFormationSlot, damageDrone, applyUpgrade, statsForUpgrades,
} from '../src/sim.js?v=3.2.1';
import { PLAYER, WORLD, STORY, UPGRADES, MISSIONS, terrainHeight, biomeAt, LOD, lodLevel }
  from '../src/config.js?v=3.2.1';

const idle = { steerX: 0, steerY: 0, fire: false, ball: false, throttle: null, throttleDelta: 0 };
function run(sim, input, seconds) {
  const steps = Math.round(seconds / (1 / 60));
  for (let i = 0; i < steps; i++) stepSim(sim, input, 1 / 60);
}

test('flight: GTA plane — always forward, stick up = nose up, right = turn + bank', () => {
  const sim = createSim();
  const start = { ...sim.player };
  run(sim, idle, 1);
  assert.ok(sim.player.z < start.z - 40, 'cruise flight moves toward -Z');
  // Stick right yaws right (forward gains +X) and banks into the turn.
  const yaw0 = sim.player.yaw;
  run(sim, { ...idle, steerX: 1 }, 0.6);
  assert.ok(sim.player.yaw < yaw0 - 0.4, 'stick right yaws right');
  assert.ok(forwardOf(sim.player.yaw, 0).x > 0.3, 'nose now points right of -Z');
  assert.ok(sim.player.roll < -0.5, 'ship banks into the turn (not roll-only)');
  // Stick up pitches the nose up; down pitches down.
  const sim2 = createSim();
  run(sim2, { ...idle, steerY: 1 }, 0.6);
  assert.ok(sim2.player.pitch > 0.32, 'pushing up climbs (46deg/s calibrated pitch)');
  assert.ok(sim2.player.y > 24 + 6, 'ship actually gains altitude');
  run(sim2, { ...idle, steerY: -1 }, 1.2);
  assert.ok(sim2.player.pitch < -0.3, 'pushing down dives');
});

test('throttle: speed never zero, slider + keys, turn radius grows with speed', () => {
  assert.equal(speedForThrottle(0), PLAYER.minSpeed);
  assert.ok(speedForThrottle(0) > 0, 'zero throttle still flies');
  assert.equal(speedForThrottle(1), PLAYER.maxSpeed);
  const sim = createSim();
  run(sim, { ...idle, throttle: 0 }, 3);
  assert.ok(sim.player.speed >= PLAYER.minSpeed - 0.01, 'never stands still');
  assert.ok(sim.player.speed < PLAYER.minSpeed + 6, 'settles near minimum speed');
  const z0 = sim.player.z;
  run(sim, { ...idle, throttle: 0 }, 1);
  assert.ok(Math.abs(sim.player.z - z0) > 20, 'still moving at zero throttle');
  run(sim, { ...idle, throttle: 1 }, 3);
  assert.ok(sim.player.speed > PLAYER.maxSpeed - 8, 'full throttle is fast');
  const t0 = sim.player.throttle;
  run(sim, { ...idle, throttle: null, throttleDelta: -1 }, 1);
  assert.ok(sim.player.throttle < t0 - 0.3, 'throttle keys lower the throttle');
  assert.ok(turnRadius(120) > turnRadius(40) * 2.5, 'faster = wider turn radius');
  assert.ok(Math.abs(turnRadius(PLAYER.yawRate * 50) - 50) < 0.001);
});

test('pitch is clamped so the ship cannot loop forever', () => {
  const sim = createSim();
  run(sim, { ...idle, steerY: 1 }, 4);
  assert.ok(sim.player.pitch <= PLAYER.maxPitch + 0.001);
});

test('lasers fire, travel and damage a locked drone', () => {
  const sim = createSim();
  const drone = sim.enemies[0];
  // Park the ship facing the drone, in lock range.
  sim.player.x = drone.x; sim.player.y = drone.y; sim.player.z = drone.z + 160;
  sim.player.yaw = 0; sim.player.pitch = 0;
  stepSim(sim, idle, 1 / 60);
  assert.equal(lockedEnemy(sim)?.id, drone.id, 'drone ahead is locked');
  const hp0 = drone.hp;
  run(sim, { ...idle, fire: true }, 1.2);
  assert.ok(drone.hp < hp0 || !drone.alive, 'lasers damage the drone');
});

test('energy ball: press charges, press releases, impact stuns + clears bolts, cooldown gates', () => {
  const sim = createSim();
  const drone = sim.enemies[0];
  sim.player.x = drone.x; sim.player.y = drone.y; sim.player.z = drone.z + 170;
  sim.player.yaw = 0; sim.player.pitch = 0;
  const far = sim.enemies[3];
  far.x = sim.player.x + 2000; far.y = sim.player.y; far.z = sim.player.z;
  const farHp = far.hp;
  stepSim(sim, { ...idle, ball: true }, 1 / 60); // press 1: start charge
  assert.equal(sim.player.ballState, 'charging');
  assert.equal(pressBall(sim), false, 'press during charging ignored');
  run(sim, idle, PLAYER.ballChargeTime + 0.1);
  assert.equal(sim.player.ballState, 'charged', 'ball fully charged');
  assert.ok(sim.events.some((e) => e.type === 'ballReady'));
  sim.player.x = drone.x; sim.player.y = drone.y; sim.player.z = drone.z + 190; sim.player.yaw = 0; sim.player.pitch = 0;
  sim.bolts.push({ x: drone.x, y: drone.y, z: drone.z + 30, vx: 0, vy: 0, vz: 0, life: 3, damage: 5 });
  stepSim(sim, { ...idle, ball: true }, 1 / 60); // press 2: release
  assert.equal(sim.player.ballState, 'cooldown');
  assert.equal(sim.balls.length, 1, 'ball projectile flying');
  assert.equal(pressBall(sim), false, 'cannot charge during cooldown');
  run(sim, idle, 1.2);
  assert.ok(sim.events.some((e) => e.type === 'ballImpact'), 'ball burst on impact');
  assert.ok(!drone.alive || drone.stun > 0 || drone.hp < drone.maxHp, 'impact damages/stuns');
  assert.equal(far.hp, farHp, 'far Gorgak untouched');
  run(sim, idle, PLAYER.ballCooldown + 0.3);
  assert.equal(sim.player.ballState, 'idle', 'cooldown expires');
});

test('energy ball: charged ball safe-discharges after 5s hold with warning', () => {
  const sim = createSim();
  sim.enemies = [];
  pressBall(sim);
  run(sim, idle, PLAYER.ballChargeTime + 0.1);
  assert.equal(sim.player.ballState, 'charged');
  run(sim, idle, PLAYER.ballHoldTime - PLAYER.ballWarnTime + 0.2);
  assert.ok(sim.events.some((e) => e.type === 'ballWarning'), 'warning before discharge');
  assert.equal(sim.player.ballState, 'charged', 'still held during warning');
  run(sim, idle, PLAYER.ballWarnTime + 0.2);
  assert.ok(sim.events.some((e) => e.type === 'ballDischarge'), 'safe discharge fired');
  assert.equal(sim.balls.length, 0, 'no projectile from discharge');
  assert.equal(sim.player.ballState, 'cooldown');
  assert.ok(sim.player.ballCd <= PLAYER.ballDischargeCooldown, 'shorter discharge cooldown');
  run(sim, idle, PLAYER.ballDischargeCooldown + 0.2);
  assert.equal(sim.player.ballState, 'idle');
});

test('siphon tower + crescent shield: lasers scratch, energy ball drops shield', () => {
  const sim = createSim();
  jumpToPhase(sim, 2);
  const tower = sim.enemies.find((e) => e.kind === 'tower');
  assert.ok(tower && tower.shieldUp, 'tower starts shielded');
  sim.player.x = tower.x; sim.player.y = tower.y; sim.player.z = tower.z + 200;
  sim.player.yaw = 0; sim.player.pitch = 0;
  const hp0 = tower.hp;
  run(sim, { ...idle, fire: true }, 1);
  assert.ok(hp0 - tower.hp < 12, `shielded tower barely scratched (${hp0 - tower.hp})`);
  assert.ok(sim.enemies.some((e) => e.kind === 'crescent' && e.shieldUp), 'crescent cruiser guards fields, shielded');
  sim.player.z = tower.z + 170; sim.player.y = tower.y;
  pressBall(sim);
  run(sim, idle, PLAYER.ballChargeTime + 0.1);
  sim.player.x = tower.x; sim.player.y = tower.y; sim.player.z = tower.z + 170;
  sim.player.yaw = 0; sim.player.pitch = 0;
  releaseBall(sim);
  run(sim, idle, 1.2);
  assert.equal(tower.shieldUp, false, 'energy ball drops the tower shield');
  const hp1 = tower.hp;
  run(sim, { ...idle, fire: true }, 1);
  assert.ok(hp1 - tower.hp > 25, 'lasers bite once shield is down');
});

test('explosion event on kill; Arrowhead flock spearhead ahead, scatter + fire in battle', () => {
  const sim = createSim();
  const drone = sim.enemies[0];
  drone.hp = 1;
  sim.player.x = drone.x; sim.player.y = drone.y; sim.player.z = drone.z + 110;
  sim.player.yaw = 0; sim.player.pitch = 0;
  run(sim, { ...idle, fire: true }, 1.2);
  const boom = sim.events.find((e) => e.type === 'explosion');
  assert.ok(boom && boom.scale >= 1, 'kill produces a scaled explosion event');
  // Arrowhead flock: spearhead AHEAD of ship in cruise, fires in battle.
  const sim2 = createSim();
  sim2.enemies = [];
  run(sim2, idle, 2.5);
  assert.equal(sim2.drones.length, 6);
  for (const d of sim2.drones) {
    assert.ok(d.z < sim2.player.z - 15, `drone ${d.id} ahead of ship (z ${d.z.toFixed(0)} vs ${sim2.player.z.toFixed(0)})`);
    assert.equal(Math.sign(d.x - sim2.player.x) || d.side, d.side, 'drone on its side');
  }
  assert.equal(sim2.drones.filter((d) => d.side < 0).length, 3, '3 left');
  assert.equal(sim2.drones.filter((d) => d.side > 0).length, 3, '3 right');
  const slot = droneFormationSlot(sim2, sim2.drones[0]);
  assert.ok(slot.z < sim2.player.z, 'formation slot is ahead');
  const sim3 = createSim();
  const d3 = sim3.enemies[0];
  sim3.player.x = d3.x; sim3.player.y = d3.y; sim3.player.z = d3.z + 260;
  run(sim3, idle, 3);
  assert.ok(sim3.drones.some((d) => d.mode === 'battle'), 'drones scatter in battle');
  assert.ok(sim3.events.some((e) => e.type === 'droneFire'), 'drones fire under-belly cannons');
  const victim = sim3.drones[0];
  damageDrone(sim3, victim, 9999);
  assert.equal(victim.alive, false, 'drones can be lost');
});

test('upgrades: core energy, triple lasers, ball/shield/engine stats persist in sim', () => {
  const sim = createSim();
  assert.equal(sim.stats.laserCount, 2);
  assert.equal(applyUpgrade(sim, 'lasers'), false, 'no core energy, no upgrade');
  sim.coreEnergy = 3;
  assert.equal(applyUpgrade(sim, 'lasers'), true);
  assert.equal(sim.stats.laserCount, 3, 'triple lasers online');
  assert.equal(applyUpgrade(sim, 'lasers'), false, 'maxed upgrade refuses');
  assert.equal(applyUpgrade(sim, 'ball'), true);
  assert.ok(sim.stats.ballDamage > PLAYER.ballDamage, 'ball damage grows');
  assert.ok(sim.stats.ballCooldown < PLAYER.ballCooldown, 'ball recharges faster');
  assert.ok(sim.stats.ballChargeTime < PLAYER.ballChargeTime, 'ball charges faster');
  assert.equal(applyUpgrade(sim, 'shield'), true);
  assert.equal(sim.stats.shieldMax, PLAYER.shield + 30);
  assert.equal(sim.coreEnergy, 0, 'core energy spent');
  const stats = statsForUpgrades({ engine: 2 });
  assert.ok(stats.maxSpeed > PLAYER.maxSpeed && stats.yawRate > PLAYER.yawRate);
  // Triple lasers actually fire three bolts.
  const sim2 = createSim({ lasers: 1 });
  sim2.enemies = [];
  stepSim(sim2, { ...idle, fire: true }, 1 / 60);
  assert.equal(sim2.lasers.length, 3);
});

test('story data: intro, briefing per mission, comms, ending with twist', () => {
  assert.ok(STORY.intro.lines.length >= 4);
  assert.ok(STORY.intro.lines.join(' ').includes('Rio'));
  assert.ok(STORY.intro.lines.join(' ').includes('Verdania'));
  assert.ok(STORY.intro.lines.join(' ').includes('Blue Watch'));
  assert.ok(STORY.intro.lines.join(' ').includes('Blue Arrow'));
  assert.ok(STORY.intro.lines.join(' ').toLowerCase().includes('hyperspace'));
  for (const m of MISSIONS) {
    assert.ok(STORY.briefings[m.id], `briefing for ${m.id}`);
    assert.ok(STORY.briefings[m.id].lines.length >= 2);
    assert.ok(STORY.comms.missionStart[m.id], `start comms for ${m.id}`);
    assert.ok(STORY.comms.objectiveComplete[m.id], `complete comms for ${m.id}`);
  }
  assert.ok(STORY.comms.bossShieldDown && STORY.comms.bossEnrage);
  const ending = STORY.ending.lines.join(' ');
  assert.ok(ending.includes('vanguard') && ending.includes('deep space'), 'twist ending');
  for (const u of UPGRADES) assert.ok(u.id && u.name && u.maxLevel >= 1);
});

test('shield absorbs first, regenerates after a quiet spell, hull death ends game', () => {
  const sim = createSim();
  sim.enemies = []; sim.asteroids = [];
  damagePlayer(sim, 30);
  assert.equal(sim.player.shield, PLAYER.shield - 30);
  assert.equal(sim.player.hull, PLAYER.hull);
  run(sim, idle, PLAYER.shieldRegenDelay + 2);
  assert.ok(sim.player.shield > PLAYER.shield - 30, 'shield regenerates');
  damagePlayer(sim, 500);
  assert.equal(sim.over, 'defeat');
});

test('mission chain: drones -> descend gate -> planet -> ascend -> boss -> victory', () => {
  const sim = createSim();
  assert.equal(currentMission(sim).id, 'drones');
  // Chapter 1 is four waves (v3.2.1): clearing one spawns the next.
  for (let wave = 0; wave < 6 && currentMission(sim).id === 'drones'; wave++) {
    for (const e of [...sim.enemies]) {
      if (!e.alive) continue;
      e.hp = 1;
      // Kill via a point-blank laser burst facing each drone.
      sim.player.x = e.x; sim.player.y = e.y; sim.player.z = e.z + 90;
      sim.player.yaw = 0; sim.player.pitch = 0;
      run(sim, { ...idle, fire: true }, 0.8);
    }
  }
  // Usually 'descend' next; occasionally the last kill happens beside the
  // gate and the player slips through it mid-burst, landing on 'planet'
  // directly (this flaked ~1 run in 8). Both are valid chain progress.
  assert.ok(['descend', 'planet'].includes(currentMission(sim).id),
    `after drones: ${currentMission(sim).id}`);
  if (currentMission(sim).id === 'descend') {
    // Fly into the descent gate.
    sim.player.x = WORLD.descentGate.x; sim.player.y = WORLD.descentGate.y;
    sim.player.z = WORLD.descentGate.z + 30; sim.player.yaw = 0; sim.player.pitch = 0;
    run(sim, idle, 1);
  }
  assert.equal(sim.zone, 'planet');
  assert.equal(currentMission(sim).id, 'planet');
  assert.ok(sim.enemies.some((e) => e.kind === 'mech'));
  assert.ok(sim.enemies.some((e) => e.kind === 'tower' && e.shieldUp));
  assert.ok(sim.enemies.some((e) => e.kind === 'fighter'));
  for (const e of [...sim.enemies]) e.alive = false;
  // Force the completion check through a real kill path:
  const turret = sim.enemies[0]; turret.shieldUp = false;
  turret.alive = true; turret.hp = 1;
  sim.player.x = turret.x; sim.player.y = turret.y + 6; sim.player.z = turret.z + 110;
  sim.player.yaw = 0; sim.player.pitch = 0;
  run(sim, { ...idle, fire: true }, 1);
  assert.equal(currentMission(sim).id, 'ascend');
  sim.player.x = WORLD.ascentGate.x; sim.player.y = WORLD.ascentGate.y;
  sim.player.z = WORLD.ascentGate.z + 30; sim.player.yaw = 0; sim.player.pitch = 0;
  run(sim, idle, 1);
  assert.equal(sim.zone, 'space');
  assert.equal(currentMission(sim).id, 'boss');
  const boss = sim.enemies.find((e) => e.kind === 'boss');
  assert.ok(boss && boss.alive);
  boss.hp = 1; boss.shieldUp = false;
  sim.player.x = boss.x; sim.player.y = boss.y; sim.player.z = boss.z + 220;
  sim.player.yaw = 0; sim.player.pitch = 0; // boss ahead toward -Z
  run(sim, { ...idle, fire: true }, 1.5);
  assert.equal(sim.over, 'victory');
});

test('planet flight: terrain collision hurts and pushes the ship up', () => {
  const sim = createSim();
  jumpToPhase(sim, 2);
  assert.equal(sim.zone, 'planet');
  sim.player.x = 240; sim.player.z = -420;
  sim.player.y = terrainHeight(240, -420) + 2;
  sim.player.pitch = -0.6;
  const hull0 = sim.player.hull, shield0 = sim.player.shield;
  run(sim, idle, 0.4);
  assert.ok(sim.player.y >= Math.max(terrainHeight(sim.player.x, sim.player.z), 0) + 6);
  assert.ok(sim.player.hull < hull0 || sim.player.shield < shield0, 'ground scrape damages');
});

test('asteroid collision damages and deflects', () => {
  const sim = createSim();
  const rock = sim.asteroids[0];
  sim.player.x = rock.x; sim.player.y = rock.y; sim.player.z = rock.z + rock.r + 2;
  sim.player.yaw = 0; sim.player.pitch = 0;
  const shield0 = sim.player.shield;
  run(sim, idle, 0.3);
  assert.ok(sim.player.shield < shield0 || sim.player.hull < PLAYER.hull);
});

test('enemies shoot back and bolts can hit the player', () => {
  const sim = createSim();
  const drone = sim.enemies[0];
  sim.player.x = drone.x; sim.player.y = drone.y; sim.player.z = drone.z + 150;
  sim.player.yaw = 0; sim.player.pitch = 0;
  let sawBolt = false;
  for (let i = 0; i < 60 * 6; i++) {
    stepSim(sim, idle, 1 / 60);
    if (sim.bolts.length) sawBolt = true;
    // Keep station so the drone stays in range.
    sim.player.x = drone.x; sim.player.y = drone.y; sim.player.z = drone.z + 150;
  }
  assert.ok(sawBolt, 'drone fired bolts');
});

test('objective target points at gate during descend, enemy otherwise', () => {
  const sim = createSim();
  assert.ok(objectiveTarget(sim).enemyId, 'drones phase targets an enemy');
  jumpToPhase(sim, 1);
  assert.equal(objectiveTarget(sim).label, 'Descent gate');
  jumpToPhase(sim, 4);
  assert.equal(currentMission(sim).id, 'boss');
});

test('free flight after victory clears objectives and restores the ship', () => {
  const sim = createSim();
  sim.over = 'victory';
  sim.player.hull = 12;
  continueFreeFlight(sim);
  assert.equal(sim.over, null);
  assert.equal(sim.freeFlight, true);
  assert.ok(sim.player.hull >= 60);
});

test('terrain has ocean, beaches, forest, desert and snowy peaks', () => {
  const seen = new Set();
  let min = Infinity, max = -Infinity;
  for (let x = -1300; x <= 1300; x += 65) {
    for (let z = -1300; z <= 1300; z += 65) {
      const h = terrainHeight(x, z);
      min = Math.min(min, h); max = Math.max(max, h);
      seen.add(biomeAt(x, z, h).name);
    }
  }
  assert.ok(min < 0, 'ocean floor below water');
  assert.ok(max > 80, 'mountains rise high');
  for (const biome of ['ocean-floor', 'beach', 'forest', 'snow', 'field-gold', 'field-green']) {
    assert.ok(seen.has(biome), `biome present: ${biome}`);
  }
});

test('forwardOf matches yaw/pitch conventions', () => {
  const f = forwardOf(0, 0);
  assert.ok(Math.abs(f.x) < 1e-9 && f.y === 0 && f.z === -1);
  assert.ok(forwardOf(0, 0.5).y > 0, 'positive pitch climbs');
  assert.ok(forwardOf(Math.PI / 2, 0).x < 0, 'positive yaw turns left');
});

test('LOD bands: full detail near, impostor mid, culled far', () => {
  assert.equal(lodLevel(0, LOD.treeNear, LOD.treeFar), 0);
  assert.equal(lodLevel(LOD.treeNear, LOD.treeNear, LOD.treeFar), 0);
  assert.equal(lodLevel(LOD.treeNear + 1, LOD.treeNear, LOD.treeFar), 1);
  assert.equal(lodLevel(LOD.treeFar, LOD.treeNear, LOD.treeFar), 1);
  assert.equal(lodLevel(LOD.treeFar + 1, LOD.treeNear, LOD.treeFar), 2);
  for (const [near, far] of [[LOD.asteroidNear, LOD.asteroidFar], [LOD.propNear, LOD.propFar]]) {
    assert.ok(near > 0 && far > near, 'bands are ordered');
    assert.equal(lodLevel(near - 1, near, far), 0);
    assert.equal(lodLevel(far + 1, near, far), 2);
  }
});

test('flight feel: velocity aligned with nose; release auto-levels (Raz v3.0.1)', () => {
  // Regression: pitch stayed at max after release and the camera lagged,
  // so the ship pointed up while travel read as straight.
  const sim = createSim();
  run(sim, { ...idle, steerY: 1 }, 1);
  const p = sim.player;
  assert.ok(p.pitch > 0.35 && p.pitch <= PLAYER.maxPitch, 'held stick climbs, capped');
  const fwd = forwardOf(p.yaw, p.pitch);
  const vlen = Math.hypot(p.vx, p.vy, p.vz);
  const dot = (p.vx * fwd.x + p.vy * fwd.y + p.vz * fwd.z) / vlen;
  assert.ok(dot > 0.9999, `velocity parallel to nose (dot=${dot})`);
  assert.ok(Math.abs(vlen - p.speed) < 0.01, 'velocity magnitude is speed');
  assert.ok(p.vy > p.speed * 0.3, 'climb pitch really gains altitude');
  const pitchHeld = p.pitch;
  run(sim, idle, 2.5);
  assert.ok(Math.abs(p.pitch) < pitchHeld * 0.25,
    `released stick auto-levels (${pitchHeld.toFixed(2)} -> ${p.pitch.toFixed(2)})`);
  assert.ok(Math.abs(p.vy) < p.speed * 0.15, 'level nose = level travel');
  // Dive mirrors climb.
  run(sim, { ...idle, steerY: -1 }, 1);
  assert.ok(p.pitch < -0.35 && p.vy < -p.speed * 0.3, 'held down dives');
  run(sim, idle, 2.5);
  assert.ok(Math.abs(p.pitch) < 0.15, 'dive also auto-levels');
});

test('flight feel: banked turn changes heading; formation fits portrait', () => {
  const sim = createSim();
  const yaw0 = sim.player.yaw;
  run(sim, { ...idle, steerX: 1 }, 1);
  assert.ok(sim.player.yaw < yaw0 - 0.7, 'banked right turn swings heading');
  assert.ok(sim.player.roll < -0.5 && sim.player.roll >= -PLAYER.maxBank - 0.01,
    'bank proportional and bounded');
  const fwd = forwardOf(sim.player.yaw, sim.player.pitch);
  assert.ok(fwd.x > 0.5, 'travel follows the new heading');
  // All six formation slots within a portrait-friendly lateral span.
  const sim2 = createSim();
  for (const d of sim2.drones) {
    const slot = droneFormationSlot(sim2, d);
    assert.ok(Math.abs(slot.x - sim2.player.x) <= 34,
      `drone ${d.id} lateral ${Math.abs(slot.x - sim2.player.x)} within portrait frame`);
    assert.ok(slot.z < sim2.player.z - 30, 'drones still lead ahead');
  }
});

test('chapter 1 pacing: four waves, upgrade energy only after the last', () => {
  const mission = MISSIONS[0];
  assert.equal(mission.waves.length, 4, 'four waves');
  const total = mission.waves.flat().length;
  assert.ok(total >= 24, `chapter 1 fields ${total} ships, not 7`);
  const sim = createSim();
  assert.equal(sim.wave, 1);
  assert.equal(sim.enemies.filter((e) => e.alive).length, mission.waves[0].length);
  // Clearing wave 1 spawns wave 2 — no phase advance, no Core Energy yet.
  for (const e of [...sim.enemies]) {
    e.hp = 1;
    sim.player.x = e.x; sim.player.y = e.y; sim.player.z = e.z + 90;
    sim.player.yaw = 0; sim.player.pitch = 0;
    run(sim, { ...idle, fire: true }, 0.8);
  }
  assert.equal(currentMission(sim).id, 'drones', 'still chapter 1 after wave 1');
  assert.equal(sim.wave, 2, 'wave 2 spawned');
  assert.equal(sim.coreEnergy, 0, 'no upgrade energy before genuine completion');
  assert.ok(sim.enemies.some((e) => e.alive), 'wave 2 is on the field');
});

test('chapter 1 takes minutes for a steering bot, not seconds', () => {
  const sim = createSim();
  const dt = 1 / 60;
  let t = 0;
  while (sim.phaseIndex === 0 && t < 600) {
    const p = sim.player;
    const tgt = objectiveTarget(sim);
    let sx = 0, sy = 0;
    if (tgt) {
      const dx = tgt.x - p.x, dy = tgt.y - p.y, dz = tgt.z - p.z;
      let dyaw = Math.atan2(-dx, -dz) - p.yaw;
      while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
      while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
      sx = Math.max(-1, Math.min(1, dyaw * 1.5));
      sy = Math.max(-1, Math.min(1, (Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch) * 2));
    }
    stepSim(sim, { ...idle, steerX: sx, steerY: sy, fire: true, throttle: 0.7 }, dt);
    t += dt;
  }
  assert.equal(sim.phaseIndex, 1, 'bot eventually clears chapter 1');
  assert.ok(t >= 90, `chapter 1 bot time ${t.toFixed(0)}s >= 90s (was 8-20s in 3.2.0)`);
  assert.equal(sim.kills, MISSIONS[0].waves.flat().length, 'every wave ship killed');
});
