// Pure simulation: flight, weapons, drones, missions. No DOM/Three.
import { PLAYER, ENEMIES, MISSIONS, WORLD, UPGRADES, terrainHeight, asteroidField } from '../content/config.js?v=3.5.0';
import { CRASH, surfaceHeight, terrainImpact } from './terrain.js?v=3.5.0';
import { enemyFire } from './enemy-fire.js?v=3.5.0';
import { damageAsteroid, stepAsteroids, laserVsAsteroids } from './asteroids.js?v=3.5.0';
import { stepShipCollisions } from './collision.js?v=3.5.0';
import { createTransition, transitionTrigger, startTransition, stepTransition } from './transition.js?v=3.5.0';
export { transitionWhiteout, TRANSITION } from './transition.js?v=3.5.0';
export { COLLISION, segmentSphereEntry, ramDamage } from './collision.js?v=3.5.0';
export { damageAsteroid, ROCK_FRAGMENT_CAP } from './asteroids.js?v=3.5.0';
export { CRASH, surfaceHeight, terrainImpact } from './terrain.js?v=3.5.0';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function compactAlive(arr) {
  let n = 0;
  for (let i = 0; i < arr.length; i++) if (arr[i].life > 0) arr[n++] = arr[i];
  arr.length = n;
}

export function forwardOf(yaw, pitch) {
  return {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
}
export function speedForThrottle(throttle, maxSpeed = PLAYER.maxSpeed) {
  const t = clamp(throttle, 0, 1);
  return PLAYER.minSpeed + t * (maxSpeed - PLAYER.minSpeed);
}
// Derived stats from Core Energy upgrade levels (persisted by storage.js).
export function statsForUpgrades(upgrades = {}) {
  const ball = upgrades.ball ?? upgrades.emp ?? 0; // emp = v2 save key
  const shield = upgrades.shield || 0, engine = upgrades.engine || 0;
  return {
    laserCount: 2 + (upgrades.lasers ? 1 : 0),
    ballChargeTime: Math.max(0.8, PLAYER.ballChargeTime - ball * 0.35),
    ballCooldown: Math.max(3, PLAYER.ballCooldown - ball * 1.2),
    ballDamage: PLAYER.ballDamage + ball * 35,
    ballBlastRadius: PLAYER.ballBlastRadius + ball * 25,
    droneHp: 45 + engine * 25,
    droneDamage: 6 + engine * 2,
    shieldMax: PLAYER.shield + shield * 30,
    shieldRegen: PLAYER.shieldRegenPerSec + shield * 3,
    maxSpeed: PLAYER.maxSpeed + engine * 22,
    yawRate: PLAYER.yawRate + engine * 0.14,
  };
}
export function emptyUpgrades() {
  return Object.fromEntries(UPGRADES.map((u) => [u.id, 0]));
}
export function turnRadius(speed) { return speed / PLAYER.yawRate; }

let nextId = 1;
function spawnEnemy(sim, kind, x, y, z) {
  const def = ENEMIES[kind];
  const e = {
    id: nextId++, kind, x, y, z, vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: 0, hp: def.hp, maxHp: def.hp, radius: def.radius,
    fireCd: 1 + Math.random() * 1.6, burstLeft: 0, burstCd: 0,
    phase: Math.random() * Math.PI * 2,
    flash: 0, alive: true, stun: 0,
    shieldUp: kind === 'boss' || kind === 'tower' || kind === 'crescent', shieldDownUntil: 0,
  };
  sim.enemies.push(e);
  return e;
}

export function createSim(upgrades = emptyUpgrades()) {
  const sim = {
    zone: 'space',
    phaseIndex: 0,
    wave: 0, // current wave within a wave mission (chapter 1)
    time: 0,
    score: 0,
    kills: 0,
    over: null, // 'victory' | 'defeat'
    defeatReason: null, // 'crash' when the terrain/water killed the ship
    freeFlight: false,
    invincible: false,
    upgrades: { ...emptyUpgrades(), ...upgrades },
    coreEnergy: 0,
    commFlags: {},
    player: {
      x: 0, y: 24, z: 300, yaw: 0, pitch: 0, roll: 0,
      vx: 0, vy: 0, vz: 0, // velocity, always aligned with the nose
      steerX: 0, steerY: 0,
      throttle: PLAYER.defaultThrottle,
      speed: speedForThrottle(PLAYER.defaultThrottle, statsForUpgrades(upgrades).maxSpeed),
      hull: PLAYER.hull, shield: statsForUpgrades(upgrades).shieldMax,
      shieldDelay: 0, laserCd: 0, hurtFlash: 0, shieldFlash: 0,
      // Energy ball state machine: idle -> charging -> charged -> cooldown.
      ballState: 'idle', ballCharge: 0, ballHold: 0, ballCd: 0, ballWarned: false,
      scrapeCd: 0, asteroidCd: 0, ramCd: 0,
    },
    stats: statsForUpgrades(upgrades),
    drones: Array.from({ length: 6 }, (_, i) => ({
      id: i, side: i < 3 ? -1 : 1, slot: i % 3,
      x: 0, y: 24, z: 240, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, roll: 0,
      hp: statsForUpgrades(upgrades).droneHp, alive: true,
      fireCd: 0.8 + i * 0.22, targetId: null, mode: 'formation',
    })),
    balls: [], // magnetic energy ball projectiles
    enemies: [],
    lasers: [],   // player projectiles
    bolts: [],    // enemy projectiles
    asteroids: asteroidField(),
    rockFragments: [], // destructible-asteroid debris (v3.3.0), capped
    lockId: null,
    transition: createTransition(),
    events: [],
    banner: null,
  };
  startPhase(sim, 0, true);
  return sim;
}

export { currentMission, objectiveTarget, labelOf } from './missions.js?v=3.5.0';
import { currentMission } from './missions.js?v=3.5.0';

function setBanner(sim, title, detail) {
  sim.banner = { title, detail, until: sim.time + 4.2 };
  sim.events.push({ type: 'banner', title, detail });
}

// Wave missions: ch.1 wave 1 sits in the belt; other waves warp in ahead.
function spawnWave(sim, mission, wave) {
  const kinds = mission.waves[wave - 1] || [];
  if (wave === 1 && mission.id === 'drones') {
    const spots = [[-150,30,-160],[140,-20,-260],[-320,60,-40],[330,10,60],[-60,-50,-430]];
    kinds.forEach((kind, i) => spawnEnemy(sim, kind, ...spots[i % spots.length]));
    return;
  }
  const p = sim.player, fwd = forwardOf(p.yaw, 0);
  const right = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw) };
  kinds.forEach((kind, i) => {
    const ahead = 900 + (i % 3) * 140, lateral = (i - (kinds.length - 1) / 2) * 95;
    const x = p.x + fwd.x * ahead + right.x * lateral;
    const z = p.z + fwd.z * ahead + right.z * lateral;
    let y = Math.max(-120, Math.min(320, p.y + ((i % 4) - 1.5) * 45));
    if (sim.zone === 'planet') {
      y = Math.min(WORLD.planetCeiling - 60,
        Math.max(y, Math.max(terrainHeight(x, z), 0) + 70));
    }
    spawnEnemy(sim, kind, x, y, z);
  });
}

function startPhase(sim, index, silent = false, deferBriefing = false) {
  sim.phaseIndex = index;
  const mission = MISSIONS[index];
  if (!mission) return;
  sim.enemies = sim.enemies.filter((e) => e.alive && mission.id === 'boss' && e.kind === 'boss');
  if (mission.waves) {
    sim.wave = 1;
    spawnWave(sim, mission, 1);
  } else if (mission.id === 'planet') {
    const mechs = [[240, -420], [120, -300], [370, -540], [-260, -120]];
    for (const [x, z] of mechs) spawnEnemy(sim, 'mech', x, terrainHeight(x, z) + 13, z);
    const fighters = [[-200, 150, -500], [420, 170, -200], [-520, 140, 120]];
    for (const [x, y, z] of fighters) spawnEnemy(sim, 'fighter', x, y, z);
    spawnEnemy(sim, 'brute', 240, 190, -640);
    spawnEnemy(sim, 'crescent', -120, 230, -760);
    const tower = spawnEnemy(sim, 'tower', 240, terrainHeight(240, -420) + 42, -420);
    tower.yaw = 0;
  } else if (mission.id === 'boss') {
    spawnEnemy(sim, 'boss', WORLD.bossSpawn.x, WORLD.bossSpawn.y, WORLD.bossSpawn.z);
    spawnEnemy(sim, 'drone', -140, 90, 430);
    spawnEnemy(sim, 'drone', 140, 170, 430);
    spawnEnemy(sim, 'fighter', 0, 220, 380);
  }
  if (!silent) {
    setBanner(sim, mission.title, mission.detail);
    sim.events.push({ type: 'objective' });
    if (!deferBriefing) {
      sim.events.push({ type: 'comms', key: 'missionStart', mission: mission.id });
      sim.events.push({ type: 'briefing', mission: mission.id });
    }
  }
}

function advancePhase(sim, deferBriefing = false) {
  const done = currentMission(sim);
  sim.events.push({ type: 'comms', key: 'objectiveComplete', mission: done.id });
  if (sim.phaseIndex < MISSIONS.length - 1) {
    sim.coreEnergy += 1;
    sim.events.push({ type: 'coreEnergy', amount: 1, total: sim.coreEnergy });
  }
  if (sim.phaseIndex >= MISSIONS.length - 1) {
    sim.over = 'victory';
    sim.score += Math.round(sim.player.hull) * 10;
    sim.events.push({ type: 'victory' });
    return;
  }
  startPhase(sim, sim.phaseIndex + 1, false, deferBriefing);
}

// Zone swap at cloud-whiteout peak: reposition, keep heading/speed.
export function transitionZone(sim, zone) {
  sim.zone = zone;
  sim.lasers.length = 0; sim.bolts.length = 0; sim.balls.length = 0;
  sim.lockId = null;
  const p = sim.player;
  if (zone === 'planet') { p.x = 0; p.y = 300; p.z = 980; }
  else { p.x = 0; p.y = 60; p.z = 330; }
  // yaw/pitch/throttle/speed carry through: controls never reset.
  sim.events.push({ type: 'zone', zone });
}

export function damagePlayer(sim, amount) {
  const p = sim.player;
  if (sim.over || sim.invincible) return;
  p.shieldDelay = PLAYER.shieldRegenDelay;
  p.hurtFlash = 1;
  if (p.shield > 0) p.shieldFlash = 1; // shield bubble ripple
  const absorbed = Math.min(p.shield, amount);
  p.shield -= absorbed;
  p.hull -= (amount - absorbed);
  sim.events.push({ type: 'playerHit', amount, shielded: absorbed > 0 });
  if (p.hull > 0 && p.hull < 30 && !sim.commFlags.lowHull) {
    sim.commFlags.lowHull = true;
    sim.events.push({ type: 'comms', key: 'lowHull' });
  }
  if (p.hull <= 0) {
    p.hull = 0;
    sim.over = 'defeat';
    sim.events.push({ type: 'defeat' });
    sim.events.push({ type: 'explosion', x: p.x, y: p.y, z: p.z, big: true, scale: 3 });
  }
}

function crashIntoTerrain(sim, hit) {
  const p = sim.player;
  p.x = hit.x; p.y = hit.y; p.z = hit.z;
  p.hull = 0; p.shield = 0;
  sim.over = 'defeat';
  sim.defeatReason = 'crash';
  sim.events.push({ type: 'explosion', x: hit.x, y: hit.y, z: hit.z, big: true, scale: 3.4 });
  sim.events.push({ type: 'crash', fatal: true, x: hit.x, y: hit.y, z: hit.z });
  sim.events.push({ type: 'defeat', reason: 'crash' });
}

function damageEnemy(sim, e, amount, source = 'laser') {
  if (!e.alive) return;
  // Capital ship shield shrugs off lasers; energy ball drops it.
  if ((e.kind === 'boss' || e.kind === 'tower' || e.kind === 'crescent') && e.shieldUp && (source === 'laser' || source === 'ram')) {
    amount *= 0.08;
    sim.events.push({ type: 'shieldHit', x: e.x, y: e.y, z: e.z, enemyId: e.id });
  }
  e.hp -= amount;
  e.flash = 1;
  if (e.kind === 'boss' && !e.enraged && e.hp > 0 && e.hp < e.maxHp * 0.35) {
    e.enraged = true;
    sim.events.push({ type: 'comms', key: 'bossEnrage' });
    sim.events.push({ type: 'enrage', x: e.x, y: e.y, z: e.z });
  }
  sim.events.push({ type: 'hit', x: e.x, y: e.y, z: e.z, enemyId: e.id });
  if (e.hp <= 0) {
    e.alive = false;
    sim.kills += 1;
    sim.score += ENEMIES[e.kind].score;
    sim.events.push({
      type: 'explosion', x: e.x, y: e.y, z: e.z,
      big: e.kind === 'boss' || e.kind === 'tower' || e.kind === 'crescent' || e.kind === 'brute' || e.kind === 'mech',
      scale: e.kind === 'boss' ? 4.2 : e.kind === 'crescent' ? 3.0 : e.kind === 'tower' ? 2.6 : e.kind === 'brute' ? 2.0 : e.kind === 'mech' ? 1.7 : 1.15,
      kind: e.kind,
    });
    if (sim.lockId === e.id) sim.lockId = null;
    checkPhaseComplete(sim);
  }
}

function checkPhaseComplete(sim) {
  if (sim.over || sim.freeFlight) return;
  const mission = currentMission(sim);
  const alive = sim.enemies.some((e) => e.alive);
  if (mission.waves && !alive) {
    if (sim.wave < mission.waves.length) {
      sim.wave += 1;
      spawnWave(sim, mission, sim.wave);
      setBanner(sim, `Wave ${sim.wave} of ${mission.waves.length}`,
        mission.id === 'drones'
          ? (sim.wave === mission.waves.length
            ? 'Last wave — Gorgak brutes inbound. Hold the belt, Rio.'
            : 'More Gorgak scouts dropping into the belt.')
          : 'More Gorgak interceptors inbound.');
      sim.events.push({ type: 'objective' });
    } else if (mission.id === 'drones') advancePhase(sim);
    else {
      setBanner(sim, 'Patrol cleared',
        mission.id === 'descend' ? 'Fly to Verdania. Take her down through the clouds, Rio.'
          : 'Climb through the clouds to orbit, Rio.');
      sim.events.push({ type: 'objective' });
    }
  } else if (mission.id === 'planet' && !alive) advancePhase(sim);
  else if (mission.id === 'boss') {
    const bossAlive = sim.enemies.some((e) => e.alive && e.kind === 'boss');
    if (!bossAlive) advancePhase(sim);
  }
}

function updateLock(sim) {
  const p = sim.player;
  const fwd = forwardOf(p.yaw, p.pitch);
  let best = null, bestScore = Infinity;
  for (const e of sim.enemies) {
    if (!e.alive) continue;
    const dx = e.x - p.x, dy = e.y - p.y, dz = e.z - p.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > PLAYER.lockRange || d < 1) continue;
    const dot = (dx * fwd.x + dy * fwd.y + dz * fwd.z) / d;
    const angle = Math.acos(clamp(dot, -1, 1));
    if (angle > PLAYER.lockCone) continue;
    const score = angle * 400 + d * 0.25;
    if (score < bestScore) { bestScore = score; best = e; }
  }
  const newId = best ? best.id : null;
  if (newId !== sim.lockId && newId !== null) sim.events.push({ type: 'lock' });
  sim.lockId = newId;
}

export function lockedEnemy(sim) {
  return sim.enemies.find((e) => e.id === sim.lockId && e.alive) || null;
}

function fireLasers(sim) {
  const p = sim.player;
  const fwd = forwardOf(p.yaw, p.pitch);
  const right = { x: Math.cos(p.yaw), y: 0, z: -Math.sin(p.yaw) };
  const target = lockedEnemy(sim);
  for (const side of (sim.stats.laserCount >= 3 ? [-1, 0, 1] : [-1, 1])) {
    // Intake cannons at the nacelles (x=+-11.3), not hull center.
    const ox = p.x + right.x * 8.5 * side + fwd.x * 10;
    const oy = p.y - 0.7 + fwd.y * 10;
    const oz = p.z + right.z * 8.5 * side + fwd.z * 10;
    let dir = fwd;
    if (target) {
      // Gentle aim assist toward the locked target's predicted position.
      const d = dist3(p, target);
      const lead = d / PLAYER.laserSpeed;
      const tx = target.x + target.vx * lead - ox;
      const ty = target.y + target.vy * lead - oy;
      const tz = target.z + target.vz * lead - oz;
      const len = Math.hypot(tx, ty, tz) || 1;
      dir = { x: tx / len, y: ty / len, z: tz / len };
    }
    sim.lasers.push({
      x: ox, y: oy, z: oz,
      vx: dir.x * PLAYER.laserSpeed, vy: dir.y * PLAYER.laserSpeed, vz: dir.z * PLAYER.laserSpeed,
      life: PLAYER.laserLife, damage: PLAYER.laserDamage,
    });
  }
  sim.events.push({ type: 'laser' });
}

export function pressBall(sim) {
  const p = sim.player;
  if (sim.over) return false;
  if (p.ballState === 'idle' && p.ballCd <= 0) {
    p.ballState = 'charging'; p.ballCharge = 0; p.ballWarned = false;
    sim.events.push({ type: 'ballChargeStart', x: p.x, y: p.y, z: p.z });
    return true;
  }
  if (p.ballState === 'charged') return releaseBall(sim);
  return false; // charging (not ready) or cooling down: press ignored
}
export function releaseBall(sim) {
  const p = sim.player;
  if (p.ballState !== 'charged') return false;
  const fwd = forwardOf(p.yaw, p.pitch);
  const target = lockedEnemy(sim);
  let dir = fwd;
  if (target) { // gentle aim assist toward locked target
    const d = dist3(p, target), lead = d / PLAYER.ballSpeed;
    const tx = target.x + target.vx * lead - p.x;
    const ty = target.y + target.vy * lead - p.y;
    const tz = target.z + target.vz * lead - p.z;
    const len = Math.hypot(tx, ty, tz) || 1;
    dir = { x: tx / len, y: ty / len, z: tz / len };
  }
  sim.balls.push({
    x: p.x + fwd.x * 26, y: p.y + fwd.y * 26, z: p.z + fwd.z * 26,
    vx: dir.x * PLAYER.ballSpeed + fwd.x * p.speed * 0.35,
    vy: dir.y * PLAYER.ballSpeed + fwd.y * p.speed * 0.35,
    vz: dir.z * PLAYER.ballSpeed + fwd.z * p.speed * 0.35,
    life: PLAYER.ballLife, radius: PLAYER.ballRadius,
  });
  p.ballState = 'cooldown'; p.ballCd = sim.stats.ballCooldown; p.ballCharge = 0;
  sim.events.push({ type: 'ballFire', x: p.x, y: p.y, z: p.z });
  if (!sim.commFlags.ballFirst) {
    sim.commFlags.ballFirst = true;
    sim.events.push({ type: 'comms', key: 'ballFirst' });
  }
  return true;
}
function stepBallCharge(sim, dt) {
  const p = sim.player;
  if (p.ballState === 'charging') {
    p.ballCharge = Math.min(1, p.ballCharge + dt / sim.stats.ballChargeTime);
    if (p.ballCharge >= 1) {
      p.ballState = 'charged'; p.ballHold = PLAYER.ballHoldTime;
      sim.events.push({ type: 'ballReady', x: p.x, y: p.y, z: p.z });
    }
  } else if (p.ballState === 'charged') {
    p.ballHold -= dt;
    if (p.ballHold <= PLAYER.ballWarnTime && !p.ballWarned) {
      p.ballWarned = true;
      sim.events.push({ type: 'ballWarning', x: p.x, y: p.y, z: p.z });
      sim.events.push({ type: 'comms', key: 'ballWarning' });
    }
    if (p.ballHold <= 0) { // cannot hold it forever: safe discharge
      p.ballState = 'cooldown'; p.ballCd = PLAYER.ballDischargeCooldown; p.ballCharge = 0;
      sim.events.push({ type: 'ballDischarge', x: p.x, y: p.y, z: p.z });
    }
  } else if (p.ballState === 'cooldown') {
    p.ballCd -= dt;
    if (p.ballCd <= 0) { p.ballCd = 0; p.ballState = 'idle'; }
  }
}
function ballImpact(sim, ball) {
  if (sim.zone === 'space') {
    for (const rock of sim.asteroids) {
      if (rock.alive !== false && dist3(ball, rock) < sim.stats.ballBlastRadius + rock.r) {
        damageAsteroid(sim, rock, sim.stats.ballDamage, rock);
      }
    }
  }
  sim.events.push({ type: 'ballImpact', x: ball.x, y: ball.y, z: ball.z,
    radius: sim.stats.ballBlastRadius });
  for (const e of sim.enemies) {
    if (!e.alive) continue;
    if (dist3(ball, e) <= sim.stats.ballBlastRadius + e.radius) {
      e.stun = Math.max(e.stun, PLAYER.ballStun);
      if (e.kind === 'boss' || e.kind === 'tower' || e.kind === 'crescent') {
        e.shieldUp = false; e.shieldDownUntil = sim.time + PLAYER.shieldDropTime;
        if (e.kind === 'boss') sim.events.push({ type: 'comms', key: 'bossShieldDown' });
      }
      damageEnemy(sim, e, sim.stats.ballDamage, 'ball');
    }
  }
  sim.bolts = sim.bolts.filter((b) => dist3(ball, b) > sim.stats.ballBlastRadius);
}

export function droneFormationSlot(sim, d) {
  const p = sim.player;
  const fwd = forwardOf(p.yaw, p.pitch);
  const right = { x: Math.cos(p.yaw), y: 0, z: -Math.sin(p.yaw) };
  const ahead = 40 + d.slot * 14;              // spearhead: ahead of ship
  const lateral = d.side * (12 + d.slot * 11); // V arms; tight enough that
  // all six stay in a portrait phone frame (v3.0.1 arms were cut off)
  return {
    x: p.x + fwd.x * ahead + right.x * lateral,
    y: p.y + fwd.y * ahead + (d.slot - 1) * 3.5 + Math.sin(sim.time * 2 + d.id) * 0.8,
    z: p.z + fwd.z * ahead + right.z * lateral,
  };
}
function stepDrones(sim, dt) {
  const p = sim.player;
  const aliveEnemies = sim.enemies.filter((e) => e.alive);
  const inBattle = aliveEnemies.some((e) => dist3(p, e) < 620);
  for (const d of sim.drones) {
    if (!d.alive) continue;
    d.mode = inBattle ? 'battle' : 'formation';
    let tx, ty, tz, speedCap = 190;
    if (inBattle) {
      // Acquire target on own side when possible (3 right / 3 left).
      let target = aliveEnemies.find((e) => e.id === d.targetId);
      if (!target) {
        const right = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw) };
        const sided = aliveEnemies.filter((e) =>
          Math.sign((e.x - p.x) * right.x + (e.z - p.z) * right.z || d.side) === d.side);
        const pool = sided.length ? sided : aliveEnemies;
        target = pool.reduce((best, e) => (!best || dist3(d, e) < dist3(d, best) ? e : best), null);
        d.targetId = target ? target.id : null;
      }
      if (target) {
        // Orbit-strafe point around target, offset per drone.
        const a = sim.time * 0.55 + d.id * 1.05;
        tx = target.x + Math.cos(a) * 85;
        ty = target.y + 14 + Math.sin(sim.time * 1.3 + d.id) * 9;
        tz = target.z + Math.sin(a) * 85;
        speedCap = 235;
        d.fireCd -= dt;
        if (d.fireCd <= 0 && !sim.over && dist3(d, target) < 430) {
          d.fireCd = 1.05 + (d.id % 3) * 0.18;
          const dd = dist3(d, target), lead = dd / PLAYER.laserSpeed;
          const dx = target.x + target.vx * lead - d.x;
          const dy = target.y + target.vy * lead - (d.y - 2);
          const dz = target.z + target.vz * lead - d.z;
          const len = Math.hypot(dx, dy, dz) || 1;
          sim.lasers.push({ x: d.x, y: d.y - 2, z: d.z, // under-belly cannon
            vx: dx / len * PLAYER.laserSpeed, vy: dy / len * PLAYER.laserSpeed,
            vz: dz / len * PLAYER.laserSpeed,
            life: PLAYER.laserLife, damage: sim.stats.droneDamage, drone: true });
          sim.events.push({ type: 'droneFire', x: d.x, y: d.y, z: d.z });
        }
      }
    } else {
      d.targetId = null;
      const slot = droneFormationSlot(sim, d);
      tx = slot.x; ty = slot.y; tz = slot.z;
    }
    if (tx !== undefined) {
      const dx = tx - d.x, dy = ty - d.y, dz = tz - d.z;
      const dist = Math.hypot(dx, dy, dz);
      const want = Math.min(speedCap, dist * 2.6);
      const blend = Math.min(1, dt * 2.4);
      if (dist > 0.5) {
        d.vx += (dx / dist * want + forwardOf(p.yaw, p.pitch).x * p.speed * 0.55 - d.vx) * blend;
        d.vy += (dy / dist * want - d.vy) * blend;
        d.vz += (dz / dist * want + forwardOf(p.yaw, p.pitch).z * p.speed * 0.55 - d.vz) * blend;
      }
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (sim.zone === 'planet') d.y = Math.max(d.y, Math.max(terrainHeight(d.x, d.z), 0) + 12);
    }
    const sp = Math.hypot(d.vx, d.vz);
    d.yaw = sp > 6 ? Math.atan2(-d.vx, -d.vz) : p.yaw;
    d.pitch = clamp(Math.asin(clamp(d.vy / Math.max(1, Math.hypot(d.vx, d.vy, d.vz)), -1, 1)) * 0.7, -0.6, 0.6);
    d.roll = clamp(-(d.vx * Math.cos(p.yaw) - d.vz * Math.sin(p.yaw)) * 0.004, -0.7, 0.7);
  }
}
export function damageDrone(sim, d, amount) {
  if (!d.alive) return;
  d.hp -= amount;
  sim.events.push({ type: 'droneHit', x: d.x, y: d.y, z: d.z, id: d.id });
  if (d.hp <= 0) {
    d.alive = false;
    sim.events.push({ type: 'explosion', x: d.x, y: d.y, z: d.z, big: false, scale: 0.9, kind: 'arrowhead' });
    sim.events.push({ type: 'comms', key: 'droneLost' });
  }
}

function steerEnemy(sim, e, dt) {
  const def = ENEMIES[e.kind];
  const p = sim.player;
  if (e.stun > 0) { // EMP-disabled: drift and spark, no steering
    e.stun -= dt;
    e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
    e.vx *= 0.98; e.vy *= 0.98; e.vz *= 0.98;
    if (sim.zone === 'planet' && e.kind === 'mech') e.y = terrainHeight(e.x, e.z) + 13;
    return;
  }
  if (e.kind === 'tower') { e.yaw += dt * 0.25; return; } // siphon tower rotates slowly
  if (e.kind === 'mech') { // walker stomps toward the player, stays grounded
    const dx = p.x - e.x, dz = p.z - e.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d > 170) { e.vx = dx / d * def.speed; e.vz = dz / d * def.speed; e.x += e.vx * dt; e.z += e.vz * dt; }
    else { e.vx = 0; e.vz = 0; }
    e.y = terrainHeight(e.x, e.z) + 13 + Math.abs(Math.sin(sim.time * 2.2 + e.phase)) * 1.6;
    e.yaw = Math.atan2(-dx, -dz);
    return;
  }
  const dx = p.x - e.x, dy = p.y - e.y, dz = p.z - e.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  const radial = clamp((d - def.orbit) / 120, -0.7, 1);
  let strafe = 0.75, bob = 0.22;
  if (e.kind === 'drone') { strafe = 0.55; bob = 0.55; }   // sine weave swarm
  if (e.kind === 'fighter') { strafe = 1.15; bob = 0.12; } // strafing runs
  if (e.kind === 'brute') { strafe = 0.3; bob = 0.08; }    // slow menace
  if (e.kind === 'crescent') { strafe = 0.22; bob = 0.05; }
  const strafeDir = Math.sin(sim.time * (e.kind === 'fighter' ? 0.55 : 0.35) + e.phase) > 0 ? 1 : -1;
  const tx = -dz / d * strafeDir, tz = dx / d * strafeDir;
  const weave = e.kind === 'drone' ? Math.sin(sim.time * 2.6 + e.phase) * 0.5 : 0;
  let vx = (dx / d * radial + tx * strafe + weave * tx) * def.speed;
  let vy = (dy / d * radial + Math.sin(sim.time * 0.9 + e.phase) * bob) * def.speed;
  let vz = (dz / d * radial + tz * strafe + weave * tz) * def.speed;
  if (e.kind === 'boss') { vx *= 0.4; vy = Math.sin(sim.time * 0.3) * 4; vz *= 0.4; }
  const blend = Math.min(1, dt * 1.6);
  e.vx += (vx - e.vx) * blend; e.vy += (vy - e.vy) * blend; e.vz += (vz - e.vz) * blend;
  e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
  if (sim.zone === 'planet' && e.kind !== 'boss') {
    const floor = terrainHeight(e.x, e.z) + 26;
    if (e.y < floor) e.y = floor;
    e.y = Math.min(e.y, WORLD.planetCeiling - 30);
  }
  if (Math.hypot(e.vx, e.vy, e.vz) > 4) {
    e.yaw = Math.atan2(-dx, -dz); // aliens face the player they shoot at
    e.pitch = clamp(Math.asin(clamp(dy / d, -1, 1)) * 0.5, -0.5, 0.5);
  }
}


// input: { steerX, steerY (-1..1), fire, ball (edge press), throttle,
//          throttleDelta (-1..1 from keys) }
export function stepSim(sim, input, dt) {
  if (dt <= 0) return;
  dt = Math.min(dt, 0.05);
  sim.time += dt;
  const p = sim.player;

  const prevPos = { x: p.x, y: p.y, z: p.z }; // swept terrain test
  if (!sim.over) {
    // Smooth stick so turns feel like a plane, not a switch.
    const blend = Math.min(1, dt * PLAYER.steerSmoothing);
    p.steerX += (clamp(input.steerX || 0, -1, 1) - p.steerX) * blend;
    p.steerY += (clamp(input.steerY || 0, -1, 1) - p.steerY) * blend;
    p.yaw -= p.steerX * sim.stats.yawRate * dt; // stick right = turn right
    // Held stick pitches; released, nose auto-levels (v3.0.1 kept
    // pitch forever: "points up, moves straight" vs lagging frame).
    if (Math.abs(p.steerY) > PLAYER.pitchLevelDeadband) {
      p.pitch = clamp(p.pitch + p.steerY * PLAYER.pitchRate * dt,
        -PLAYER.maxPitch, PLAYER.maxPitch);
    } else {
      p.pitch *= Math.exp(-PLAYER.pitchLevelRate * dt);
      if (Math.abs(p.pitch) < 0.001) p.pitch = 0;
    }
    const targetRoll = -p.steerX * PLAYER.maxBank; // bank into the turn
    p.roll += (targetRoll - p.roll) * Math.min(1, dt * 7); // full bank ~0.3s (CALIBRATION.md)
    if (typeof input.throttle === 'number') p.throttle = clamp(input.throttle, 0, 1);
    if (input.throttleDelta) {
      p.throttle = clamp(p.throttle + input.throttleDelta * PLAYER.throttleRate * dt, 0, 1);
      // Write back, or the slider value above resets the keyboard
      // delta every frame and R/F/Shift/Ctrl do nothing (Raz).
      input.throttle = p.throttle;
    }
    const targetSpeed = speedForThrottle(p.throttle, sim.stats.maxSpeed);
    p.speed += (targetSpeed - p.speed) * Math.min(1, dt * 1.7);
    p.speed = Math.max(PLAYER.minSpeed, p.speed); // hard floor: never still
    // Velocity = nose direction x speed, stored for all readers.
    const fwd = forwardOf(p.yaw, p.pitch);
    p.vx = fwd.x * p.speed; p.vy = fwd.y * p.speed; p.vz = fwd.z * p.speed;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
  }

  if (sim.zone === 'space') {
    const d = Math.hypot(p.x, p.y, p.z + 60);
    if (d > WORLD.spaceBound) {
      const s = WORLD.spaceBound / d;
      p.x *= s; p.y *= s; p.z = (p.z + 60) * s - 60;
      sim.events.push({ type: 'boundWarning' });
    }
    stepAsteroids(sim, dt, damagePlayer);
  } else {
    const half = WORLD.planetSize / 2 - 60;
    p.x = clamp(p.x, -half, half);
    p.z = clamp(p.z, -half, half);
    if (p.y > WORLD.planetCeiling) {
      p.y = WORLD.planetCeiling;
      // At the ceiling the nose eases level instead of pointing up
      // while travel is clamped straight (nose/travel disagreement).
      if (p.pitch > 0) p.pitch = Math.max(0, p.pitch - dt * 1.4);
    }
    if (!sim.over) {
      const vel = { x: p.vx, y: p.vy, z: p.vz };
      const hit = terrainImpact(prevPos, p, vel);
      if (hit) {
        if (hit.fatal && !sim.invincible) {
          crashIntoTerrain(sim, hit);
        } else {
          // Gentle scrape: ride up over the surface, throttled damage.
          p.y = Math.max(p.y, surfaceHeight(p.x, p.z) + CRASH.clearance);
          if (p.pitch < 0.12) p.pitch = 0.12;
          if (p.scrapeCd <= 0) {
            p.scrapeCd = CRASH.scrapeCooldown;
            damagePlayer(sim, CRASH.scrapeDamage);
            sim.events.push({ type: 'crash', fatal: false, x: hit.x, y: hit.y, z: hit.z });
          }
        }
      }
    }
  }

  p.shieldDelay = Math.max(0, p.shieldDelay - dt);
  if (p.shieldDelay === 0 && !sim.over) {
    p.shield = Math.min(sim.stats.shieldMax, p.shield + sim.stats.shieldRegen * dt);
  }
  p.hurtFlash = Math.max(0, p.hurtFlash - dt * 2.4);
  p.scrapeCd = Math.max(0, p.scrapeCd - dt);
  p.asteroidCd = Math.max(0, (p.asteroidCd || 0) - dt);
  p.laserCd -= dt;
  p.shieldFlash = Math.max(0, p.shieldFlash - dt * 2.8);

  updateLock(sim);
  if (!sim.over && input.fire && p.laserCd <= 0) {
    fireLasers(sim);
    p.laserCd = PLAYER.laserCooldown;
  }
  if (!sim.over && input.ball) pressBall(sim);
  stepBallCharge(sim, dt);
  stepDrones(sim, dt);

  for (const e of sim.enemies) {
    if (!e.alive) continue;
    e.flash = Math.max(0, e.flash - dt * 5);
    if ((e.kind === 'boss' || e.kind === 'tower' || e.kind === 'crescent') && !e.shieldUp && sim.time > e.shieldDownUntil) {
      e.shieldUp = true;
      sim.events.push({ type: 'shieldUp', x: e.x, y: e.y, z: e.z });
      if (e.kind === 'boss') sim.events.push({ type: 'comms', key: 'bossShieldUp' });
    }
    steerEnemy(sim, e, dt);
    enemyFire(sim, e, dt);
  }

  // Hull collision vs every alive enemy — no flying inside (Raz).
  stepShipCollisions(sim, prevPos, dt, { damagePlayer, damageEnemy });

  for (const l of sim.lasers) {
    l.life -= dt;
    l.x += l.vx * dt; l.y += l.vy * dt; l.z += l.vz * dt;
    if (l.life <= 0) continue;
    for (const e of sim.enemies) {
      if (!e.alive) continue;
      if (dist3(l, e) < e.radius + 3) {
        damageEnemy(sim, e, l.damage ?? PLAYER.laserDamage);
        l.life = 0;
        break;
      }
    }
    if (sim.zone === 'planet' && l.life > 0 && l.y < Math.max(terrainHeight(l.x, l.z), 0)) l.life = 0;
    if (sim.zone === 'space' && l.life > 0
      && laserVsAsteroids(sim, l, PLAYER.laserDamage)) l.life = 0;
  }
  compactAlive(sim.lasers);

  // Energy balls: fly forward, burst on impact / terrain / expiry.
  for (const b of sim.balls) {
    b.life -= dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    let hit = b.life <= 0;
    if (!hit) for (const e of sim.enemies) {
      if (e.alive && dist3(b, e) < e.radius + b.radius) { hit = true; break; }
    }
    if (!hit && sim.zone === 'planet' && b.y < Math.max(terrainHeight(b.x, b.z), 0) + 2) hit = true;
    if (hit) { ballImpact(sim, b); b.life = 0; }
  }
  compactAlive(sim.balls);

  for (const b of sim.bolts) {
    b.life -= dt;
    if (b.gravity) b.vy -= b.gravity * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (!sim.over && dist3(b, p) < 8) {
      damagePlayer(sim, b.damage);
      b.life = 0;
    }
    if (b.life > 0) for (const d of sim.drones) {
      if (d.alive && dist3(b, d) < 7) { damageDrone(sim, d, b.damage); b.life = 0; break; }
    }
    if (sim.zone === 'planet' && b.life > 0 && b.y < Math.max(terrainHeight(b.x, b.z), 0)) {
      sim.events.push({ type: 'groundHit', x: b.x, y: b.y, z: b.z });
      b.life = 0;
    }
  }
  compactAlive(sim.bolts);

  if (!sim.over && !sim.freeFlight) {
    const kind = transitionTrigger(sim, currentMission(sim).id);
    if (kind) startTransition(sim, kind);
    stepTransition(sim, dt, {
      swap: (s, zone) => { transitionZone(s, zone); advancePhase(s, true); },
      complete: (s) => {
        const m = currentMission(s);
        s.events.push({ type: 'comms', key: 'missionStart', mission: m.id });
        s.events.push({ type: 'briefing', mission: m.id });
      },
    });
  }
}

// Spend Core Energy on an upgrade; returns true if applied.
export function applyUpgrade(sim, id) {
  const def = UPGRADES.find((u) => u.id === id);
  if (!def) return false;
  if ((sim.upgrades[id] || 0) >= def.maxLevel) return false;
  if (sim.coreEnergy < def.cost) return false;
  sim.coreEnergy -= def.cost;
  sim.upgrades[id] = (sim.upgrades[id] || 0) + 1;
  const oldShieldMax = sim.stats.shieldMax;
  sim.stats = statsForUpgrades(sim.upgrades);
  if (sim.stats.shieldMax > oldShieldMax) {
    sim.player.shield += sim.stats.shieldMax - oldShieldMax;
  }
  sim.events.push({ type: 'upgrade', id, level: sim.upgrades[id] });
  return true;
}

export function jumpToPhase(sim, index) {
  const mission = MISSIONS[index];
  if (!mission) return;
  sim.over = null;
  sim.freeFlight = false;
  sim.enemies = [];
  sim.transition = createTransition();
  if (sim.zone !== mission.zone) transitionZone(sim, mission.zone);
  startPhase(sim, index);
}

export function continueFreeFlight(sim) {
  sim.over = null;
  sim.freeFlight = true;
  sim.player.hull = Math.max(sim.player.hull, 60);
  sim.player.shield = sim.stats.shieldMax;
  setBanner(sim, 'Free flight', 'Verdania is safe. Fly wherever you like.');
}
