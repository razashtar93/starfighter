// Atmosphere entry/exit without a portal (v3.5.0 prototype, Raz).
// Pure state machine: approach -> entry/exit (cloud whiteout) -> swap
// at whiteout peak -> emerge. Controls stay live the whole way; the
// renderer only reads whiteout() for the cloud/fog mask + vapor.
import { WORLD } from '../content/config.js?v=3.5.0';

export const TRANSITION = {
  duration: 2.8, // s, swap at the midpoint whiteout peak
};

export function createTransition() {
  return { phase: 'none', t: 0, swapped: false, toZone: null };
}

// 0 at start/end, 1 at the swap midpoint. Smoothstepped so the cloud
// layer thickens gradually instead of a hard cut.
export function transitionWhiteout(tr) {
  if (!tr || tr.phase === 'none') return 0;
  const p = Math.min(1, tr.t / TRANSITION.duration);
  const tri = p < 0.5 ? p * 2 : (1 - p) * 2;
  return tri * tri * (3 - 2 * tri);
}

export function entryDistance(p) {
  const c = WORLD.planetCenter;
  return Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
}

// Can the transition start now? Patrol must be cleared first
// (chapters 2/4 flow preserved); no portal proximity anywhere.
export function transitionTrigger(sim, missionId) {
  if (sim.over || sim.freeFlight || sim.transition.phase !== 'none') return null;
  const patrolAlive = sim.enemies.some((e) => e.alive);
  if (patrolAlive) return null;
  if (missionId === 'descend' && sim.zone === 'space'
      && entryDistance(sim.player) <= WORLD.atmosphereEntryRadius) {
    return 'entry';
  }
  if (missionId === 'ascend' && sim.zone === 'planet'
      && sim.player.y >= WORLD.exitAltitude) {
    return 'exit';
  }
  return null;
}

export function startTransition(sim, kind) {
  sim.transition = {
    phase: kind, t: 0, swapped: false,
    toZone: kind === 'entry' ? 'planet' : 'space',
  };
  sim.events.push({ type: 'atmosphere', phase: kind });
}

// Advance; hooks.swap(sim, toZone) fires once at whiteout peak,
// hooks.complete(sim, kind) when the cloud clears.
export function stepTransition(sim, dt, hooks) {
  const tr = sim.transition;
  if (tr.phase === 'none') return;
  tr.t += dt;
  if (!tr.swapped && tr.t >= TRANSITION.duration / 2) {
    tr.swapped = true;
    hooks.swap(sim, tr.toZone);
  }
  if (tr.t >= TRANSITION.duration) {
    const kind = tr.phase;
    sim.transition = createTransition();
    hooks.complete(sim, kind);
  }
}
