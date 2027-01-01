// Starfighter: Guardians of Verdania — content and tuning as data.
// Player-facing text is English (Raz's choice for this game, 2026-12-24);
// development material is English too.
export const VERSION = '3.5.0';

// Remote telemetry (opt-in, anonymous; PRIVACY.md + telemetry/README.md).
// Empty endpoint = server not deployed yet: client fully disabled, no
// consent prompt, no sends. After deploying the Worker, set this to
// https://starfighter-telemetry.<account>.workers.dev/v1/session
export const TELEMETRY = { endpoint: '' };

export const PLAYER = {
  hull: 100,
  shield: 60,
  shieldRegenPerSec: 7,
  shieldRegenDelay: 4,
  // GTA-plane flight: the ship ALWAYS flies forward. Throttle 0..1 maps to
  // minSpeed..maxSpeed; there is no stop, no brake, no boost button.
  minSpeed: 38,
  maxSpeed: 132,
  defaultThrottle: 0.45,
  throttleRate: 0.55, // throttle units per second from keys / slider drag
  yawRate: 0.88, // rad/s = 50 deg/s heading turn (CALIBRATION.md: Ace Combat-derived 42-55)
  pitchRate: 0.80, // 46 deg/s (reference target 38-50)
  maxPitch: 0.96, // ~55 deg soft-clamp zone top (reference +-55-65), never near-vertical
  pitchLevelRate: 2.4, // 1/s auto-level: ~90% level in 1.15s (reference 0.8-1.2s)
  pitchLevelDeadband: 0.08, // |steerY| below this counts as released
  maxBank: 1.02, // ~58 deg visual bank (reference 50-65; below 40 reads as sliding)
  steerSmoothing: 8, // 1/s exponential smoothing of stick input
  laserCooldown: 0.13,
  laserDamage: 10,
  laserSpeed: 560,
  laserLife: 1.15,
  // Magnetic energy ball: press to charge, press again to release.
  ballChargeTime: 1.6,   // seconds from press to fully charged
  ballHoldTime: 5,       // charged ball must fire within this, else safe discharge
  ballWarnTime: 2,       // warning blink during the last seconds of hold
  ballCooldown: 6,       // independent cooldown after firing
  ballDischargeCooldown: 2.5, // shorter cooldown after a safe discharge
  ballDamage: 90,
  ballSpeed: 340,
  ballLife: 3.2,
  ballRadius: 7,
  ballBlastRadius: 95,   // AoE burst on impact
  ballStun: 3.6,
  shieldDropTime: 7,
  lockRange: 620,
  lockCone: 0.55,
};

// Gorgak cyborg types:
//  drone/fighter/brute - Mint biomechanical manta ships at three scales
//  mech    - ground walker guarding the siphon towers
//  crescent- mid-size Gorgak cruiser (half-scale mothership class), shielded
//  tower   - siphon tower eating Verdania's core, shielded
//  boss    - the organic mothership; shield shrugs off lasers, energy ball drops it
export const ENEMIES = {
  drone:   { hp: 30,  radius: 8,  speed: 52, fireRange: 340, fireCd: [1.6, 2.7], boltDamage: 5,  score: 150, orbit: 100 },
  fighter: { hp: 48,  radius: 9,  speed: 86, fireRange: 400, fireCd: [1.2, 2.0], boltDamage: 6,  score: 300, orbit: 130 },
  // v3.2.2 balance: planet triple-fire spaced out (longer cooldowns)
  // and the boss slowed/softened — bot runs died to concentrated
  // volleys before the shield-drop loop could repeat.
  brute:   { hp: 150, radius: 16, speed: 34, fireRange: 460, fireCd: [2.4, 3.4], boltDamage: 9,  score: 700, orbit: 190 },
  mech:    { hp: 90,  radius: 13, speed: 15, fireRange: 480, fireCd: [2.4, 3.6], boltDamage: 10, score: 450, orbit: 0 },
  tower:   { hp: 260, radius: 24, speed: 0,  fireRange: 520, fireCd: [2.2, 3.2], boltDamage: 8,  score: 1200, orbit: 0 },
  crescent:{ hp: 420, radius: 34, speed: 26, fireRange: 560, fireCd: [1.6, 2.4], boltDamage: 9,  score: 1800, orbit: 240 },
  boss:    { hp: 780, radius: 58, speed: 12, fireRange: 680, fireCd: [1.0, 1.5], boltDamage: 6,  score: 3000, orbit: 300 },
};

export const MISSIONS = [
  { id: 'drones',  zone: 'space',  title: 'Silence in Orbit', detail: 'Clear four waves of Gorgak scout ships from the asteroid belt.',
    // Chapter 1 pacing (v3.2.1): one group of 7 weak ships melted in
    // 8-20s under aim assist + 6 wingmen (measured with a steering
    // bot), so the upgrade screen popped almost immediately. Four
    // waves, ~5.5x the hull, flyers and brutes late — a real first
    // mission of a few minutes for a human pilot.
    waves: [
      ['drone', 'drone', 'drone', 'drone', 'drone'],
      ['drone', 'drone', 'drone', 'drone', 'drone', 'fighter', 'fighter'],
      ['drone', 'drone', 'drone', 'drone', 'fighter', 'fighter', 'fighter', 'brute'],
      ['fighter', 'fighter', 'fighter', 'brute', 'brute'],
    ] },
  { id: 'descend', zone: 'space',  title: 'Descent into Fire', detail: 'Gorgak interceptors guard the descent. Clear them, then fly down to Verdania.',
    // v3.2.2: transition chapters were empty (bot: 5.7s / 18.6s of
    // pure flight). Interceptor patrols guard the way; atmosphere
    // entry/exit opens only once the patrol is cleared.
    waves: [
      ['drone', 'drone', 'drone', 'drone', 'drone', 'fighter', 'fighter'],
      ['fighter', 'fighter', 'fighter', 'fighter', 'brute'],
      ['fighter', 'fighter', 'fighter', 'fighter', 'brute', 'brute'],
      ['fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'brute'],
    ] },
  { id: 'planet',  zone: 'planet', title: 'Heart of the Fields', detail: 'Charge an energy ball to drop the siphon tower shield, then destroy its core.' },
  { id: 'ascend',  zone: 'planet', title: 'Return to Orbit', detail: 'Interceptors block the climb. Clear them, then return to orbit.',
    waves: [
      ['fighter', 'fighter', 'fighter', 'fighter', 'drone', 'drone'],
      ['fighter', 'fighter', 'fighter', 'drone', 'brute'],
      ['fighter', 'fighter', 'fighter', 'fighter', 'brute', 'brute'],
      ['fighter', 'fighter', 'fighter', 'fighter', 'fighter', 'brute'],
    ] },
  { id: 'boss',    zone: 'space',  title: 'The Devourer', detail: 'Energy ball drops its shield — strike the pulsing core.' },
];

export const WORLD = {
  spaceBound: 980,          // soft sphere radius in the space sector
  planetSize: 2800,         // terrain is planetSize x planetSize
  planetCeiling: 460,
  // Verdania in the space scene (scenes.js renders it there): fly to
  // the planet itself, no portal. Entry triggers inside the
  // atmosphere shell; exit triggers at climb altitude (v3.5.0).
  planetCenter: { x: -140, y: -880, z: -420 },
  planetRadius: 560,
  atmosphereEntryRadius: 665,
  entryPoint: { x: -140, y: -215, z: -420 },
  exitAltitude: 452,
  bossSpawn: { x: 0, y: 130, z: 560 },
};

// Atmosphere-only flight effects (v3.3.0, Raz): a vapor cone needs air,
// so it can only form in the planet zone above a transonic-feel speed
// threshold and never in space. Crepuscular rays are quality-gated so
// the adaptive governor can shed them before frame rate suffers.
export const ATMOSPHERE = {
  vaporConeSpeed: 104,     // units/s where the cone starts to form
  vaporConeFullSpeed: 126, // units/s where it is fully formed
  vaporConeFadeRate: 2.6,  // 1/s fade in/out (no popping)
  rayCount: 12,            // light shafts at full quality
};
export function vaporConeAmount(zone, speed) {
  if (zone !== 'planet') return 0; // no air in space, ever
  const t = (speed - ATMOSPHERE.vaporConeSpeed)
    / (ATMOSPHERE.vaporConeFullSpeed - ATMOSPHERE.vaporConeSpeed);
  return Math.max(0, Math.min(1, t));
}
// quality: user setting; tier: adaptive auto tier (perf.js).
// Returns how many ray shafts to draw and their intensity scale, and
// whether the vapor cone shell may render at all.
export function atmosphereQuality(quality, tier = 0) {
  if (quality === 'low' || (quality === 'auto' && tier >= 2)) {
    return { rays: 0, rayIntensity: 0, vaporCone: false };
  }
  if (quality === 'medium' || (quality === 'auto' && tier === 1)) {
    return { rays: 6, rayIntensity: 0.72, vaporCone: true };
  }
  return { rays: ATMOSPHERE.rayCount, rayIntensity: 1, vaporCone: true };
}

// Side-engine exhaust anchors in ship-local space (nose = -Z), pure data
// so tests can pin them. Procedural fallback nacelles: x=+-2.6. Real
// Blue Arrow GLB (merge-5, scaled to 27 wingspan, faceMinusZ): side
// nacelle exhausts at x=+-11.3, y=-0.7, z=+8.65, measured from the GLB
// 'engines' mesh bounds. v3.2.3 left thrust glow at x=+-2.6, z=13.5/20,
// pooling light behind the CENTER trapezoid (dormant hyperspace
// engine) while side engines stayed dark (Raz). Nothing emits from
// the trapezoid in normal flight.
export const ENGINE_ANCHORS_PROC = [
  { x: -2.6, y: 0.15, z: 6.0 }, { x: 2.6, y: 0.15, z: 6.0 },
];
export const ENGINE_ANCHORS_REAL = [
  { x: -11.3, y: -0.7, z: 8.65 }, { x: 11.3, y: -0.7, z: 8.65 },
];

// Deterministic hash noise so the simulation, the terrain mesh and the tests
// all agree on the same world without shipping a heightmap file.
export function hash2(x, z) {
  let h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
}
function smoothNoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, z, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * smoothNoise(x * freq, z * freq);
    norm += amp; amp *= 0.5; freq *= 2.03;
  }
  return sum / norm; // 0..1
}

// Planet terrain height. Ocean floor is below 0, beaches near 2, snow-capped
// mountains up to ~165. A carved river valley winds through the middle.
//
// v3.3.0 hydraulic-erosion look (Raz picked the technique from a reel):
// domain-warped ridged multifractal for branching crests, narrow gully
// channels carved down the mountain flanks (where water would run), and
// faint strata terracing on steep rock. The analytic field is baked ONCE
// into a node grid at module load (prewarm pays it, gameplay never does),
// and terrainHeight() interpolates the exact triangles the terrain mesh
// is built from (scenes.js) — so collision height and visual height are
// the same surface, not two approximations of it.
function ridged(x, z, octaves = 4) {
  let sum = 0, amp = 0.55, freq = 1, norm = 0, weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(2 * smoothNoise(x * freq, z * freq) - 1);
    const shaped = n * n * weight; // sharpen crests, suppress detail in valleys
    sum += shaped * amp;
    norm += amp;
    weight = Math.max(0.15, Math.min(1, shaped * 1.6));
    amp *= 0.52; freq *= 2.13;
  }
  return sum / norm; // 0..1, 1 on a crest line
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// Erosion features at a point, shared by height + shading + tests.
// mountain: 0 lowland .. 1 high range. gully: 0..1 channel strength
// (1 in the middle of a carved channel). ridge: crest sharpness.
export function terrainErosionAt(x, z) {
  const s = WORLD.planetSize;
  const nx = x / s + 0.5, nz = z / s + 0.5;
  // Domain warp bends the ranges so crests branch instead of running
  // in straight noise contours.
  const wx = nx + (fbm(nx * 2.6 + 31.7, nz * 2.6 + 11.3, 3) - 0.5) * 0.11;
  const wz = nz + (fbm(nx * 2.6 + 17.9, nz * 2.6 + 27.1, 3) - 0.5) * 0.11;
  const ridge = ridged(wx * 5.4 + 4.1, wz * 5.4 + 6.6, 4);
  const mountain = smoothstep(0.44, 0.82, ridge);
  // Gully channels: narrow lines where a warped noise field crosses its
  // midpoint, denser on the flanks. Two scales: main ravines + rills.
  const chanA = fbm(wx * 15 + 43.2, wz * 15 + 8.8, 3);
  const chanB = fbm(wx * 34 + 5.5, wz * 34 + 51.9, 2);
  const gullyA = Math.pow(clamp01(1 - Math.abs(2 * chanA - 1) * 2.6), 2);
  const gullyB = Math.pow(clamp01(1 - Math.abs(2 * chanB - 1) * 3.1), 2);
  const gully = clamp01((gullyA * 0.85 + gullyB * 0.45)) * mountain;
  return { ridge, mountain, gully };
}

function analyticTerrainHeight(x, z) {
  const s = WORLD.planetSize;
  const nx = x / s + 0.5, nz = z / s + 0.5;
  const continent = fbm(nx * 3.1 + 7.3, nz * 3.1 + 2.9, 4);      // land vs ocean
  const hills = fbm(nx * 11 + 1.7, nz * 11 + 8.4, 4);
  const ero = terrainErosionAt(x, z);
  let h = (continent - 0.42) * 120 + (hills - 0.5) * 26;
  // Mountain ranges: crest term keeps the old ~130-unit relief, the
  // flank term fills the foothills so ranges read as massifs, then
  // erosion carves gullies back down the flanks.
  h += Math.pow(smoothstep(0.46, 0.95, ero.ridge), 1.35) * 112;
  h += ero.mountain * 27;
  h -= ero.gully * (10 + ero.mountain * 17);   // ravines up to ~27 deep
  // Strata terracing on high rock: faint benches, like layered stone.
  if (h > 55) h += Math.sin(h * 0.32 + ero.ridge * 2.2) * 1.15 * ero.mountain;
  // River: distance to a winding center line, carve a channel to water level.
  const riverX = Math.sin(nz * 9.0) * 260 + Math.sin(nz * 23.0) * 70;
  const riverDist = Math.abs(x - riverX);
  if (h > 1 && riverDist < 90) {
    const t = 1 - riverDist / 90;
    h = h * (1 - t * t) + 0.6 * (t * t);
  }
  // Flatten a landing plain around the main base so turrets sit on ground.
  const baseDist = Math.hypot(x - 240, z + 420);
  if (baseDist < 430) {
    const t = Math.max(0, 1 - baseDist / 430);
    h = h * (1 - t * 0.88) + 14 * (t * 0.88);
  }
  // Island falloff: edges sink into ocean so the world reads as an island.
  const edge = Math.max(Math.abs(nx - 0.5), Math.abs(nz - 0.5)) * 2;
  if (edge > 0.78) h -= (edge - 0.78) / 0.22 * 90;
  return h;
}

// Baked node grid: 280 segments over 2800 units = 10-unit spacing, fine
// enough that gullies (40+ units wide) survive into the mesh. Baked at
// module load; the mesh in scenes.js uses these exact nodes/triangles.
export const TERRAIN_GRID = (() => {
  const segments = 280;
  const size = WORLD.planetSize;
  const step = size / segments;
  const nodes = segments + 1;
  const heights = new Float32Array(nodes * nodes);
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      heights[j * nodes + i] = analyticTerrainHeight(-size / 2 + i * step, -size / 2 + j * step);
    }
  }
  return { segments, size, step, nodes, heights };
})();
export function terrainNodeHeight(i, j) {
  const { nodes, heights } = TERRAIN_GRID;
  const ci = Math.max(0, Math.min(nodes - 1, i));
  const cj = Math.max(0, Math.min(nodes - 1, j));
  return heights[cj * nodes + ci];
}
// Height on the rendered surface: piecewise-linear over the same
// triangles (diagonal from (i+1,j) to (i,j+1)) the mesh is built with.
export function terrainHeight(x, z) {
  const { segments, size, step } = TERRAIN_GRID;
  const gx = Math.max(0, Math.min(segments, (x + size / 2) / step));
  const gz = Math.max(0, Math.min(segments, (z + size / 2) / step));
  const i = Math.min(segments - 1, Math.floor(gx));
  const j = Math.min(segments - 1, Math.floor(gz));
  const fx = gx - i, fz = gz - j;
  const h00 = terrainNodeHeight(i, j), h10 = terrainNodeHeight(i + 1, j);
  const h01 = terrainNodeHeight(i, j + 1), h11 = terrainNodeHeight(i + 1, j + 1);
  if (fx + fz <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
}
// Slope magnitude (rise over run) from the same surface, for shading
// and tests: snow rests on gentle high ground, cliffs stay bare rock.
export function terrainSlopeAt(x, z) {
  const e = TERRAIN_GRID.step;
  const gx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
  const gz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
  return Math.hypot(gx, gz);
}

// Biome by height + moisture. Returns [r,g,b] in 0..1 for vertex colors and
// a name the tests can assert on.
export function biomeAt(x, z, h = terrainHeight(x, z), slope = null) {
  const s = WORLD.planetSize;
  const moisture = fbm(x / s * 4.4 + 13.1, z / s * 4.4 + 3.7, 3);
  const desertBand = fbm(x / s * 2.2 + 21.5, z / s * 2.2 + 9.2, 2);
  if (h < 0.4) return { name: 'ocean-floor', color: [0.05, 0.20, 0.32] };
  if (h < 2.4) return { name: 'beach', color: [0.87, 0.76, 0.52] };
  // Snow settles on gentle high ground; steep faces stay bare rock
  // even above the snowline (v3.3.0 slope-aware shading).
  const steep = slope !== null && slope > 0.85;
  if (h > 104 && !steep) return { name: 'snow', color: [0.94, 0.96, 1.0] };
  if (h > 70) return { name: 'rock', color: [0.34, 0.32, 0.35] };
  if (desertBand > 0.62 && moisture < 0.5) {
    const dune = 0.92 + 0.14 * Math.sin(x * 0.05 + z * 0.021);
    return { name: 'desert', color: [0.88 * dune, 0.66 * dune, 0.36 * dune] };
  }
  if (moisture > 0.58) return { name: 'forest', color: [0.07, 0.32, 0.13] };
  // Verdania farmland: patchwork export fields on gentle lowland.
  if (h < 34) {
    const cell = hash2(Math.floor(x / 150), Math.floor(z / 150));
    if (cell < 0.3) return { name: 'field-gold', color: [0.85, 0.68, 0.28] };
    if (cell < 0.58) return { name: 'field-green', color: [0.32, 0.62, 0.22] };
    if (cell < 0.78) return { name: 'field-soil', color: [0.42, 0.3, 0.18] };
  }
  return { name: 'grass', color: [0.20, 0.48, 0.16] };
}

// Asteroid belt: deterministic ring the player weaves through. The sim uses
// the same list for collision; the renderer instances meshes from it.
export function asteroidField(count = 340) {
  const rocks = [];
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < count; i++) {
    const angle = rnd() * Math.PI * 2;
    const radius = 400 + (rnd() - 0.5) * 190;
    const y = (rnd() - 0.5) * 130 + Math.sin(angle * 3) * 26;
    const r = 5 + rnd() * 15;
    // Destructible (v3.3.0): HP scales with size — a small rock breaks
    // in ~4 laser hits (10 dmg), the biggest take ~10. Carve a path.
    // (rnd() order preserved so the belt layout is unchanged.)
    const hp = Math.round(20 + r * 4);
    rocks.push({
      x: Math.cos(angle) * radius,
      y,
      z: Math.sin(angle) * radius - 60,
      r, hp, maxHp: hp, alive: true, flash: 0,
      spin: (rnd() - 0.5) * 0.9,
      phase: rnd() * Math.PI * 2,
    });
  }
  return rocks;
}

// Level of detail (LOD): professionals swap detailed meshes for simple
// impostors with distance, because a far object covers few pixels and its
// detail is invisible anyway. Pure function so tests can pin the bands:
// 0 = full detail (near), 1 = simplified (mid), 2 = impostor / culled (far).
export const LOD = {
  treeNear: 720, treeFar: 1750,       // detailed tree -> single-cone impostor
  asteroidNear: 620, asteroidFar: 1500, // displaced rock -> plain polyhedron
  propNear: 560, propFar: 1100,       // bushes/cacti/flowers culled beyond
};
export function lodLevel(distance, near, far) {
  if (distance <= near) return 0;
  if (distance <= far) return 1;
  return 2;
}

// ---------------------------------------------------------------- story ---
// Story delivered in parts: intro (patrol -> distress call -> hyperspace
// jump) -> briefing before each chapter -> radio comms -> ending (the deep
// -space report signal; Rio never learns it was only a vanguard until then).
// All skippable, semi-transparent, never a center banner over gameplay.
export const STORY = {
  title: 'Starfighter: Guardians of Verdania',
  intro: {
    heading: 'VERDANIA',
    lines: [
      'Humanity spread across the galaxy long ago, and its forces wear their purpose in color: the Blue Watch guards the colonies, Green is the galactic military, White researches, Yellow negotiates. Red… nobody talks about Red.',
      'Captain Rio of the Blue Watch patrols a dozen colonies in the Blue Arrow, a warship with a dormant hyperspace engine and six unmanned Arrowhead drones flying spearhead ahead of her.',
      'Verdania is a farming and fishing world — warm families, greenhouses inside forests, golden export fields, boats on bright lakes. Technology and nature, side by side.',
      'Then the distress call came: "Blue Watch, this is Verdania — something is eating our planet from inside—"',
      'Rio charged the hyperspace engine. The trapezoid at the Arrow\'s stern began to glow.',
      'Jump.',
    ],
  },
  briefings: {
    drones: {
      chapter: 'Chapter 1 — Silence in Orbit',
      lines: [
        'You came out of hyperspace into an asteroid belt full of Gorgak scout ships — cyborg things, half organism, half machine, hungry for resources.',
        'Your Arrowheads fly ahead of you and take the first fire. Clear the belt, Rio, and find out what is happening on Verdania.',
      ],
    },
    descend: {
      chapter: 'Chapter 2 — Descent into Fire',
      lines: [
        'The belt is clear, but the distress call was right: Gorgak siphon towers are already standing in Verdania\'s fields, drinking the planet\'s core.',
        'No hyperspace for this — it is a normal flight down through the atmosphere. Low over the ocean, the lakes and the golden fields. Protect the families evacuating below.',
      ],
    },
    planet: {
      chapter: 'Chapter 3 — Heart of the Fields',
      lines: [
        'The main siphon tower is shielded. Your intake lasers cannot penetrate it.',
        'Use the magnetic energy ball: press once to charge — a wave runs from the core to both engines and the ball forms ahead of the ship — press again to release it. It cannot be held: after five seconds it safe-discharges. Drop the shield, then strike the core. A Gorgak crescent cruiser guards the fields.',
      ],
    },
    ascend: {
      chapter: 'Chapter 4 — Return to Orbit',
      lines: [
        'The tower is down and the convoy is safe. But look up, Rio — something enormous and organic just eclipsed the sun.',
        'Climb back to orbit. Whatever brought the Gorgak here is waiting for you.',
      ],
    },
    boss: {
      chapter: 'Final Chapter — The Devourer',
      lines: [
        'That is their mothership: a living leviathan with a burning orange core. Its shield absorbs laser fire, and its turrets will tear you apart.',
        'Charge the energy ball, drop the shield, lasers into the core. Repeat until it breaks. Verdania is watching, Captain.',
      ],
    },
  },
  comms: {
    missionStart: {
      drones: 'BLUE WATCH: Gorgak scouts in the belt. Weapons free, Rio.',
      descend: 'VERDANIA: Blue Arrow, we see you! They are already down here!',
      planet: 'FARM CONVOY: Guardian, keep those walkers off our families!',
      ascend: 'BLUE WATCH: Convoy safe. Climb, Rio — something organic is in orbit.',
      boss: 'BLUE WATCH: There it is. Energy ball first, then the core.',
    },
    objectiveComplete: {
      drones: 'DISTRESS SIGNAL: "—anyone… they are eating the fields—"',
      descend: 'VERDANIA: You made it down. The towers are over the farmland.',
      planet: 'FARM CONVOY: We are clear! Thank you, Blue Watch!',
      ascend: 'ARROWHEADS: Shield signature enormous. Formation tight, Captain.',
      boss: 'BLUE WATCH: Core breached! Get clear of the blast, Rio!',
    },
    bossShieldDown: 'ARROWHEADS: Shield down! Core exposed — hit it now!',
    bossShieldUp: 'BLUE WATCH: Its shield is back. Charge another ball.',
    bossEnrage: 'BLUE WATCH: The Devourer is enraged — turret fire doubling!',
    ballFirst: 'ARROWHEADS: Magnetic ball away. Their nervous systems just lit up.',
    ballWarning: 'BLUE ARROW: Energy ball critical — fire or it safe-discharges!',
    lowHull: 'ARROWHEADS: Hull critical, Rio! Break off and let the shield recharge!',
    droneLost: 'ARROWHEADS: One of us is down. The rest hold formation.',
  },
  ending: {
    heading: 'VERDANIA LIVES',
    lines: [
      'The Devourer\'s core went supernova in silence, and the Gorgak scattered like sparks from a fire.',
      'Below, over golden fields and bright lakes, farming families pointed at the sky and cheered for a blue ship and her six little arrows.',
      'Captain Rio turned the Blue Arrow for home, already thinking about the next colony on the patrol route.',
      'Then, in the wreckage, the scopes caught one last signal — not a distress call. A report, transmitting into deep space.',
      'Someone out there now knows about Verdania. About the Blue Watch. About Rio.',
      'It was only a vanguard.',
      '— TO BE CONTINUED IN PART 2 —',
    ],
  },
};

// Core Energy upgrades between chapters. Levels persist (storage.js).
export const UPGRADES = [
  { id: 'lasers', name: 'Triple Lasers', icon: '✦',
    detail: 'A third laser joins the intake cannons.', maxLevel: 1, cost: 1 },
  { id: 'ball', name: 'Ball Overcharge', icon: '◉',
    detail: 'Bigger energy ball, faster charge and cooldown.', maxLevel: 2, cost: 1 },
  { id: 'shield', name: 'Aegis Shield', icon: '⬢',
    detail: '+30 shield capacity and faster recharge.', maxLevel: 2, cost: 1 },
  { id: 'engine', name: 'Ion Engine', icon: '➤',
    detail: 'Higher top speed, tighter turns, tougher Arrowheads.', maxLevel: 2, cost: 1 },
];
