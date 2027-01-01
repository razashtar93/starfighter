// Player-vs-enemy hull collision (v3.4.1, Raz: "I can fly into enemy
// ships instead of colliding"). Pure sim logic, no DOM/Three: swept
// segment-vs-sphere so a fast ship cannot tunnel through a hull in one
// frame, push-out separation every frame so it can never stay inside,
// and ram damage scaled by closing speed (graze << head-on).
import { PLAYER } from '../content/config.js?v=3.5.0';
import { surfaceHeight, CRASH } from './terrain.js?v=3.5.0';

export const COLLISION = {
  playerRadius: 8,        // Blue Arrow hull sphere (wingspan 27, core body)
  cooldown: 1.0,          // s of ram-damage immunity after one impact
  bounceSpeed: 46,        // speed cap right after impact (just above min)
  playerDamageBase: 6,
  playerDamagePerSpeed: 0.18,
  playerDamageMax: 34,
  enemyDamageBase: 55,
  enemyDamagePerSpeed: 0.9,
  enemyDamageMax: 220,
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Earliest t in [0,1] where segment a->b enters sphere (c, r), or null.
// If a starts inside, t=0 (separation handles the rest).
export function segmentSphereEntry(a, b, c, r) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const fx = a.x - c.x, fy = a.y - c.y, fz = a.z - c.z;
  const A = dx * dx + dy * dy + dz * dz;
  const C = fx * fx + fy * fy + fz * fz - r * r;
  if (C <= 0) return 0;
  if (A < 1e-9) return null;
  const B = 2 * (fx * dx + fy * dy + fz * dz);
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const t = (-B - Math.sqrt(disc)) / (2 * A);
  return t >= 0 && t <= 1 ? t : null;
}

export function ramDamage(closing) {
  const c = Math.max(0, closing);
  return {
    player: clamp(COLLISION.playerDamageBase + c * COLLISION.playerDamagePerSpeed,
      COLLISION.playerDamageBase, COLLISION.playerDamageMax),
    enemy: clamp(COLLISION.enemyDamageBase + c * COLLISION.enemyDamagePerSpeed,
      COLLISION.enemyDamageBase, COLLISION.enemyDamageMax),
  };
}

// hooks: { damagePlayer(sim, amount), damageEnemy(sim, e, amount, source) }
// prevPos: player position before this frame's movement (swept test).
export function stepShipCollisions(sim, prevPos, dt, hooks) {
  const p = sim.player;
  p.ramCd = Math.max(0, (p.ramCd || 0) - dt);
  if (sim.over) return;
  for (const e of sim.enemies) {
    if (!e.alive) continue;
    const R = e.radius + COLLISION.playerRadius;
    const distNow = Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z);
    const t = distNow < R ? 0 : segmentSphereEntry(prevPos, p, e, R);
    if (t === null) continue;

    // Contact point + outward normal (enemy center -> player).
    let cx = t > 0 ? prevPos.x + (p.x - prevPos.x) * t : p.x;
    let cy = t > 0 ? prevPos.y + (p.y - prevPos.y) * t : p.y;
    let cz = t > 0 ? prevPos.z + (p.z - prevPos.z) * t : p.z;
    let nx = cx - e.x, ny = cy - e.y, nz = cz - e.z;
    let nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-6) { // dead-center overlap: push back along approach
      nx = prevPos.x - e.x; ny = prevPos.y - e.y; nz = prevPos.z - e.z;
      nl = Math.hypot(nx, ny, nz) || 1;
      cx = e.x + nx / nl * R; cy = e.y + ny / nl * R; cz = e.z + nz / nl * R;
    }
    nx /= nl; ny /= nl; nz /= nl;

    // Closing speed along the normal: head-on is high, a graze is low.
    const rvx = p.vx - (e.vx || 0), rvy = p.vy - (e.vy || 0), rvz = p.vz - (e.vz || 0);
    const closing = -(rvx * nx + rvy * ny + rvz * nz);

    // Separation ALWAYS (even in cooldown): sit on the hull surface,
    // never inside it, never through it.
    p.x = e.x + nx * (R + 0.5);
    p.y = e.y + ny * (R + 0.5);
    p.z = e.z + nz * (R + 0.5);
    // Never push the ship into the ground (mech/tower at surface).
    if (sim.zone === 'planet') {
      p.y = Math.max(p.y, surfaceHeight(p.x, p.z) + CRASH.clearance);
    }

    if (p.ramCd > 0) continue; // one impact, one damage tick
    p.ramCd = COLLISION.cooldown;

    // Bounce: bleed speed and deflect the nose away from the hull so
    // the next frames fly clear instead of grinding along it.
    p.speed = Math.min(p.speed, COLLISION.bounceSpeed);
    const fwd = { x: p.vx, y: p.vy, z: p.vz };
    const fl = Math.hypot(fwd.x, fwd.y, fwd.z) || 1;
    fwd.x /= fl; fwd.y /= fl; fwd.z /= fl;
    const dot = fwd.x * nx + fwd.y * ny + fwd.z * nz;
    let tx = fwd.x - dot * nx, ty = fwd.y - dot * ny, tz = fwd.z - dot * nz;
    let tl = Math.hypot(tx, ty, tz);
    if (tl < 0.05) { // pure head-on: pick the ship's right as tangent
      tx = Math.cos(p.yaw); ty = 0; tz = -Math.sin(p.yaw);
      tl = Math.hypot(tx, ty, tz) || 1;
    }
    tx /= tl; ty /= tl; tz /= tl;
    let ex = nx * 1.15 + tx * 0.85, ey = ny * 1.15 + ty * 0.85, ez = nz * 1.15 + tz * 0.85;
    const el = Math.hypot(ex, ey, ez) || 1;
    ex /= el; ey /= el; ez /= el;
    p.yaw = Math.atan2(-ex, -ez);
    p.pitch = clamp(Math.asin(clamp(ey, -1, 1)), -PLAYER.maxPitch, PLAYER.maxPitch);
    // Low over the surface, bounce up, not into a fatal terrain hit.
    if (sim.zone === 'planet' && p.y < surfaceHeight(p.x, p.z) + 30) {
      p.pitch = Math.max(p.pitch, 0.12);
    }
    p.vx = ex * p.speed; p.vy = ey * p.speed; p.vz = ez * p.speed;

    const dmg = ramDamage(closing);
    sim.events.push({
      type: 'shipCollision', x: cx, y: cy, z: cz,
      enemyId: e.id, kind: e.kind, closing,
      playerDamage: dmg.player, enemyDamage: dmg.enemy,
    });
    // Shielded capital hulls (boss/tower/crescent) shrug off the ram
    // like lasers — the energy-ball shield-drop loop still rules.
    hooks.damageEnemy(sim, e, dmg.enemy, 'ram');
    hooks.damagePlayer(sim, dmg.player);
    if (sim.over) return;
  }
}
