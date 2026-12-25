// Adaptive quality governor (pure logic, unit-testable).
//
// Raz reported lag/stutter moments on iPhone (2026-12-24). The old auto
// mode waited 3s, averaged FPS once, and dropped straight to Low — too
// late, too blunt, and never recovered. This governor instead:
//  - tracks an EMA of frame time plus a spike counter (frames > 34ms),
//  - steps quality DOWN one tier at a time when the average is slow or
//    spikes are frequent, with a cooldown so it cannot oscillate,
//  - steps back UP only after a sustained fast window (hysteresis),
//  - never exceeds the starting tier.
// Tiers are applied by world.setQualityTier(): pixel-ratio cap, bloom
// post pass, and shadow map size/on-off.

export const QUALITY_TIERS = ['balanced', 'reduced', 'low'];

export function createQualityGovernor(startTier = 0) {
  return {
    tier: startTier,
    startTier,
    emaMs: 16.7,
    spikes: 0,
    frames: 0,
    sinceChange: 0, // seconds since last tier change
    fastTime: 0,    // sustained fast seconds (for step-up)
    changes: 0,
  };
}

// Feed one frame. dtSeconds is the real (uncapped) frame interval.
// Returns the new tier index if it changed this frame, else null.
export function governorStep(gov, dtSeconds) {
  if (!(dtSeconds > 0) || dtSeconds > 0.5) return null; // ignore tab-switch gaps
  const ms = dtSeconds * 1000;
  gov.emaMs += (ms - gov.emaMs) * 0.05;
  gov.frames += 1;
  gov.sinceChange += dtSeconds;
  if (ms > 34) gov.spikes += 1;
  // Decay the spike counter slowly so old spikes stop mattering.
  if (gov.frames % 240 === 0) gov.spikes = Math.floor(gov.spikes / 2);

  const slow = gov.emaMs > 24 || gov.spikes >= 6;
  const fast = gov.emaMs < 17.5 && gov.spikes <= 1;
  gov.fastTime = fast ? gov.fastTime + dtSeconds : 0;

  if (slow && gov.tier < QUALITY_TIERS.length - 1 && gov.sinceChange > 1.5) {
    gov.tier += 1;
    gov.changes += 1;
    gov.sinceChange = 0;
    gov.spikes = 0;
    gov.fastTime = 0;
    return gov.tier;
  }
  if (fast && gov.tier > gov.startTier && gov.fastTime > 6 && gov.sinceChange > 6) {
    gov.tier -= 1;
    gov.changes += 1;
    gov.sinceChange = 0;
    gov.fastTime = 0;
    return gov.tier;
  }
  return null;
}

// Staggered prewarm runner: runs heavy construction steps one per frame
// on the menu/loading screen, reporting progress and per-step timings,
// so gameplay never pays scene-build / shader-compile spikes mid-flight.
export async function runPrewarmSteps(steps, onProgress = () => {}) {
  const timings = {};
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  for (let i = 0; i < steps.length; i++) {
    const [label, fn] = steps[i];
    onProgress(i / steps.length, label);
    await nextFrame(); // let the loading bar paint before the heavy step
    const t0 = performance.now();
    await fn();
    timings[label] = Math.round(performance.now() - t0);
  }
  onProgress(1, 'Ready');
  return timings;
}
