// Mission lookup helpers: current chapter, objective marker target, and
// enemy display names. Split from sim.js (800-line module cap); sim.js
// re-exports these so existing imports keep working.
import { MISSIONS, WORLD } from '../content/config.js?v=3.5.0';

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function currentMission(sim) {
  return MISSIONS[Math.min(sim.phaseIndex, MISSIONS.length - 1)];
}

export function objectiveTarget(sim) {
  const mission = currentMission(sim);
  if (sim.over) return null;
  // Patrol first; then the planet itself / the climb (no portal).
  const patrolAlive = sim.enemies.some((e) => e.alive);
  if (mission.id === 'descend' && !patrolAlive) {
    return { ...WORLD.entryPoint, label: 'Verdania atmosphere' };
  }
  if (mission.id === 'ascend' && !patrolAlive) {
    return { x: sim.player.x, y: WORLD.exitAltitude + 40, z: sim.player.z,
      label: 'Climb to orbit' };
  }
  if (mission.id === 'boss') {
    const boss = sim.enemies.find((e) => e.alive && e.kind === 'boss');
    if (boss) return { x: boss.x, y: boss.y, z: boss.z, label: labelOf('boss'), enemyId: boss.id };
  }
  let best = null, bestD = Infinity;
  for (const e of sim.enemies) {
    if (!e.alive) continue;
    const d = dist3(sim.player, e);
    if (d < bestD) { bestD = d; best = e; }
  }
  if (!best) return null;
  return { x: best.x, y: best.y, z: best.z, label: labelOf(best.kind), enemyId: best.id };
}

export function labelOf(kind) {
  return { drone: 'Gorgak scout', fighter: 'Gorgak flyer', brute: 'Gorgak brute', mech: 'Gorgak walker', tower: 'SIPHON TOWER', crescent: 'GORGAK CRUISER', boss: 'THE DEVOURER' }[kind] || kind;
}

