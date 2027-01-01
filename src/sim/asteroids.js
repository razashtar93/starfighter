// Destructible asteroids (v3.3.0, Raz): pure sim logic, no DOM/Three.
// Destructible asteroids (v3.3.0, Raz): laser hits chip HP by size,
// cracks flash, and a broken rock explodes into capped fragment debris
// that keeps drifting and can damage the ship. Dead rocks leave the
// collision set, so sustained fire carves a path through the belt.
export const ROCK_FRAGMENT_CAP = 72;
export function damageAsteroid(sim, rock, amount, hit = rock, dir = null) {
  if (!rock || rock.alive === false) return false;
  rock.hp -= amount;
  rock.flash = 1;
  if (rock.hp > 0) {
    sim.events.push({ type: 'asteroidHit', x: hit.x, y: hit.y, z: hit.z,
      hpFrac: rock.hp / rock.maxHp, scale: rock.r / 9 });
    return false;
  }
  rock.alive = false;
  rock.hp = 0;
  sim.score += Math.round(rock.r * 12);
  const count = Math.min(9, 4 + Math.round(rock.r / 3));
  for (let i = 0; i < count; i++) {
    // Deterministic spread from rock phase + index (no RNG in sim).
    const a = rock.phase + i * 2.39996; // golden angle
    const b = Math.sin(rock.phase * 3 + i * 1.7);
    const sp = 14 + ((i * 37) % 23);
    const frag = {
      x: rock.x + Math.cos(a) * rock.r * 0.4,
      y: rock.y + b * rock.r * 0.35,
      z: rock.z + Math.sin(a) * rock.r * 0.4,
      vx: Math.cos(a) * sp + (dir ? dir.x * 16 : 0),
      vy: b * sp * 0.8 + (dir ? dir.y * 16 : 0),
      vz: Math.sin(a) * sp + (dir ? dir.z * 16 : 0),
      r: 1.3 + ((i * 29) % 20) / 10, // 1.3..3.2
      life: 16, spin: 0.6 + ((i * 13) % 17) / 10,
      phase: rock.phase + i * 1.31,
    };
    if (sim.rockFragments.length >= ROCK_FRAGMENT_CAP) sim.rockFragments.shift();
    sim.rockFragments.push(frag);
  }
  sim.events.push({ type: 'explosion', x: rock.x, y: rock.y, z: rock.z,
    big: rock.r > 13, scale: 0.7 + rock.r / 8, kind: 'asteroid' });
  sim.events.push({ type: 'asteroidBroken', x: rock.x, y: rock.y, z: rock.z,
    fragments: count, scale: rock.r / 9 });
  return true;
}


// Ship vs rocks + fragment drift/damage, one sim step (space zone).
export function stepAsteroids(sim, dt, damagePlayer) {
  const p = sim.player;
  for (const rock of sim.asteroids) {
    if (rock.alive === false) continue; // carved path stays open
    const dd = Math.hypot(p.x - rock.x, p.y - rock.y, p.z - rock.z);
    if (dd < rock.r + 4) {
      if (p.asteroidCd <= 0) {
        damagePlayer(sim, 9);
        p.asteroidCd = 0.8;
      }
      const push = (rock.r + 14) / Math.max(dd, 0.1);
      p.x = rock.x + (p.x - rock.x) * push;
      p.y = rock.y + (p.y - rock.y) * push;
      p.z = rock.z + (p.z - rock.z) * push;
      sim.events.push({ type: 'crash' });
      break;
    }
  }
  // Fragment debris drifts, tumbles and can hurt the ship.
  for (const f of sim.rockFragments) {
    f.life -= dt;
    f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
    f.phase += f.spin * dt;
    if (!sim.over && f.life > 0
      && Math.hypot(p.x - f.x, p.y - f.y, p.z - f.z) < f.r + 4) {
      damagePlayer(sim, Math.round(4 + f.r * 2));
      sim.events.push({ type: 'fragmentHit', x: f.x, y: f.y, z: f.z });
      f.life = 0; // fragment shatters on the hull/shield
    }
  }
  for (const rock of sim.asteroids) {
    if (rock.flash > 0) rock.flash = Math.max(0, rock.flash - dt * 4);
  }
  let n = 0;
  for (let i = 0; i < sim.rockFragments.length; i++) {
    if (sim.rockFragments[i].life > 0) sim.rockFragments[n++] = sim.rockFragments[i];
  }
  sim.rockFragments.length = n;
}

// One laser vs the belt: returns true when the laser is spent on a rock.
export function laserVsAsteroids(sim, l, laserDamage) {
  for (const rock of sim.asteroids) {
    if (rock.alive === false) continue;
    const dx = l.x - rock.x, dy = l.y - rock.y, dz = l.z - rock.z;
    const rr = rock.r + 2;
    if (dx * dx + dy * dy + dz * dz < rr * rr) {
      const sp = Math.hypot(l.vx, l.vy, l.vz) || 1;
      damageAsteroid(sim, rock, l.damage ?? laserDamage, l,
        { x: l.vx / sp, y: l.vy / sp, z: l.vz / sp });
      return true;
    }
  }
  return false;
}
