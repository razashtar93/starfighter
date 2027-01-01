// Steering/evading balance bot (v3.2.2): plays a chapter in the pure
// sim at 60Hz — steers at the objective, strafing-runs enemies, weaves,
// charges the energy ball at shielded targets, avoids terrain.
// Used by tests/balance.test.js and runnable directly:
//   node qa/balance.mjs
import { createSim, stepSim, jumpToPhase, objectiveTarget, currentMission }
  from '../src/sim/sim.js?v=3.5.0';
import { terrainHeight } from '../src/content/config.js?v=3.5.0';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function runChapter(idx, upgrades = {}, maxT = 420) {
  const sim = createSim(upgrades);
  jumpToPhase(sim, idx);
  const dt = 1 / 60;
  let t = 0, retreat = false;
  while (sim.phaseIndex === idx && !sim.over && t < maxT) {
    const p = sim.player, tgt = objectiveTarget(sim);
    let sx = 0, sy = 0, ball = false;
    if (tgt) {
      let gx = tgt.x, gy = tgt.y, gz = tgt.z;
      const e0 = sim.enemies.find((e) => e.id === tgt.enemyId);
      if (e0) {
        const dd = Math.hypot(p.x - e0.x, p.y - e0.y, p.z - e0.z) || 1;
        if (dd < 190) retreat = true;
        if (dd > 430) retreat = false;
        if (retreat) {
          gx = p.x + (p.x - e0.x) / dd * 500;
          gy = p.y + 40;
          gz = p.z + (p.z - e0.z) / dd * 500;
        }
      }
      const dx = gx - p.x, dy = gy - p.y, dz = gz - p.z;
      let dyaw = Math.atan2(-dx, -dz) - p.yaw;
      while (dyaw > Math.PI) dyaw -= 2 * Math.PI;
      while (dyaw < -Math.PI) dyaw += 2 * Math.PI;
      // Stick right = yaw decreases, so steer against the yaw error.
      sx = clamp(-dyaw * 1.5, -1, 1) + (tgt.enemyId ? Math.sin(t * 1.3) * 0.18 : 0);
      sy = clamp((Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch) * 2, -1, 1)
        + Math.sin(t * 2.3) * 0.12;
      const e = sim.enemies.find((en) => en.id === tgt.enemyId);
      const d = Math.hypot(tgt.x - p.x, tgt.y - p.y, tgt.z - p.z);
      if (e && e.shieldUp && d < 520 && p.ballState === 'idle' && p.ballCd <= 0) ball = true;
      if (p.ballState === 'charged') ball = true;
    }
    if (sim.zone === 'planet') {
      const floor = Math.max(terrainHeight(p.x, p.z), 0) + 90;
      if (p.y < floor) sy = Math.max(sy, 0.85);
    }
    stepSim(sim, {
      steerX: clamp(sx, -1, 1), steerY: clamp(sy, -1, 1),
      fire: true, ball, throttle: 0.7,
    }, dt);
    sim.events.length = 0;
    t += dt;
  }
  const boss = sim.enemies.find((e) => e.kind === 'boss');
  return {
    chapter: idx + 1, id: currentMission(sim).id, t: +t.toFixed(1),
    over: sim.over, reason: sim.defeatReason, phase: sim.phaseIndex,
    hull: Math.round(sim.player.hull), shield: Math.round(sim.player.shield),
    kills: sim.kills, drones: sim.drones.filter((d) => d.alive).length,
    bossHp: boss ? Math.round(boss.hp) : null,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const end = { lasers: 1, shield: 2, ball: 2, engine: 1 };
  for (const [idx, up] of [[1, { lasers: 1 }], [2, { lasers: 1, shield: 1 }],
    [3, { lasers: 1, shield: 1, ball: 1 }], [4, end]]) {
    const runs = Array.from({ length: 5 }, () => runChapter(idx, up));
    console.log('CH' + (idx + 1), JSON.stringify(runs));
  }
}
