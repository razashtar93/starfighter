// Enemy bolt fire: cooldowns, staggered triple-bursts (v3.2.2).
// Split from sim.js (800-line module cap); pure, no DOM/Three.
import { ENEMIES } from '../content/config.js?v=3.5.0';

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function enemyFire(sim, e, dt) {
  const def = ENEMIES[e.kind];
  const p = sim.player;
  const d = dist3(e, p);
  if (d > def.fireRange || sim.over || e.stun > 0) return;
  // v3.2.2: triple-fire heavies stagger their burst (one bolt every
  // 0.22s) instead of a single concentrated volley — same total fire,
  // but a pilot can weave between bolts.
  if (e.burstLeft > 0) {
    e.burstCd -= dt;
    if (e.burstCd > 0) return;
    e.burstLeft -= 1;
    e.burstCd = 0.22;
  } else {
    e.fireCd -= dt;
    if (e.fireCd > 0) return;
    const [lo, hi] = def.fireCd;
    e.fireCd = (lo + Math.random() * (hi - lo)) * (e.enraged ? 0.6 : 1);
    const shots = (e.kind === 'boss' || e.kind === 'brute' || e.kind === 'tower' || e.kind === 'crescent') ? 3 : 1;
    e.burstLeft = shots - 1;
    e.burstCd = 0.22;
  }
  const boltSpeed = e.kind === 'mech' ? 190 : e.kind === 'fighter' ? 300 : 245;
  const lead = d / boltSpeed * 0.72;
  const spread = e.kind === 'boss' ? 26
    : (e.kind === 'tower' || e.kind === 'crescent') ? 32
    : e.kind === 'brute' ? 20 : 15;
  const tx = p.x + p.vx * lead + (Math.random() - 0.5) * spread - e.x;
  const ty = p.y + p.vy * lead + (Math.random() - 0.5) * spread - e.y;
  const tz = p.z + p.vz * lead + (Math.random() - 0.5) * spread - e.z;
  const len = Math.hypot(tx, ty, tz) || 1;
  sim.bolts.push({
    x: e.x, y: e.y, z: e.z,
    vx: tx / len * boltSpeed,
    vy: ty / len * boltSpeed + (e.kind === 'mech' ? 26 : 0), // mortar arc
    vz: tz / len * boltSpeed,
    life: 3.4, damage: def.boltDamage, gravity: e.kind === 'mech' ? 34 : 0,
  });
  sim.events.push({ type: 'enemyFire', x: e.x, y: e.y, z: e.z });
}
