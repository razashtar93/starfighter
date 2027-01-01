// Terrain / water collision for the planet zone (pure, unit-testable).
// Swept segment sampling so a fast ship cannot tunnel into a mountain;
// impact speed into the surface normal decides scrape vs fatal crash.
import { terrainHeight } from '../content/config.js?v=3.4.0';

// --- Terrain / water impact -------------------------------------------------
// Raz's playtest bug (2026-12-24): the ship flew into a mountain and ended
// up inside it, invisible, game not over. The old code only clamped the
// ship above the height at its own (x,z) and dealt 7 damage, so a head-on
// mountain at speed read as "inside the rock". Now the swept segment from
// the previous to the new position is sampled (no tunneling at speed), the
// impact speed into the terrain normal decides scrape vs fatal crash:
//  - gentle contact (slow descent, shallow slope): scrape damage, push up.
//  - hard impact (dive into ground/water, head-on into a steep slope):
//    the ship explodes and the game ends in defeat.
export const CRASH = {
  clearance: 6,        // ship belly clearance above the surface
  fatalImpactSpeed: 22, // units/s into the surface normal = destroyed
  waterLevel: 1.0,     // matches the ocean plane in scenes.js
  scrapeDamage: 7,
  scrapeCooldown: 0.5,
};

export function surfaceHeight(x, z) {
  return Math.max(terrainHeight(x, z), CRASH.waterLevel);
}

function surfaceNormal(x, z) {
  const e = 6;
  const gx = (surfaceHeight(x + e, z) - surfaceHeight(x - e, z)) / (2 * e);
  const gz = (surfaceHeight(x, z + e) - surfaceHeight(x, z - e)) / (2 * e);
  const inv = 1 / Math.hypot(gx, 1, gz);
  return { x: -gx * inv, y: inv, z: -gz * inv };
}

// Swept test of segment prev->cur against terrain/water. `vel` is the ship
// velocity. Returns null when clear, else the first contact point with the
// impact speed into the surface and whether it is fatal.
export function terrainImpact(prev, cur, vel) {
  const dist = Math.hypot(cur.x - prev.x, cur.y - prev.y, cur.z - prev.z);
  const steps = Math.max(1, Math.ceil(dist / 3)); // sample every ~3 units
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = prev.x + (cur.x - prev.x) * t;
    const y = prev.y + (cur.y - prev.y) * t;
    const z = prev.z + (cur.z - prev.z) * t;
    const surface = surfaceHeight(x, z);
    if (y < surface + CRASH.clearance) {
      const n = surfaceNormal(x, z);
      const impactSpeed = Math.max(0, -(vel.x * n.x + vel.y * n.y + vel.z * n.z));
      const depth = surface + CRASH.clearance - y;
      return {
        x, y: surface + CRASH.clearance, z, surface, impactSpeed, depth,
        fatal: impactSpeed >= CRASH.fatalImpactSpeed,
      };
    }
  }
  return null;
}

