// v3.3.0 (Raz): hydraulic-erosion mountains + crepuscular rays, vapor
// cone in atmosphere only, destructible asteroids, side-engine thrust.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  VERSION, TERRAIN_GRID, terrainHeight, terrainNodeHeight, terrainErosionAt,
  terrainSlopeAt, biomeAt, asteroidField, vaporConeAmount, atmosphereQuality,
  ATMOSPHERE,
} from '../src/content/config.js?v=3.4.0';
import { surfaceHeight, terrainImpact } from '../src/sim/terrain.js?v=3.4.0';
import { createSim, stepSim, damageAsteroid, ROCK_FRAGMENT_CAP }
  from '../src/sim/sim.js?v=3.4.0';
import { ENGINE_ANCHORS_REAL, ENGINE_ANCHORS_PROC } from '../src/content/config.js?v=3.4.0';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const idle = { steerX: 0, steerY: 0, fire: false };

test('version is at least 3.3.1', () => assert.ok(VERSION >= '3.3.1', VERSION));

test('terrain collision surface is exactly the rendered triangle surface', () => {
  const { segments, size, step } = TERRAIN_GRID;
  assert.equal(segments, 280);
  // Nodes match the baked grid exactly.
  for (const [i, j] of [[0, 0], [140, 140], [280, 280], [37, 211]]) {
    assert.equal(
      terrainHeight(-size / 2 + i * step, -size / 2 + j * step),
      terrainNodeHeight(i, j));
  }
  // Interior points equal manual triangle interpolation (same diagonal
  // the mesh uses: (i+1,j)-(i,j+1)).
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let n = 0; n < 300; n++) {
    const x = (rnd() - 0.5) * (size - 40), z = (rnd() - 0.5) * (size - 40);
    const gx = (x + size / 2) / step, gz = (z + size / 2) / step;
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
    const h00 = terrainNodeHeight(i, j), h10 = terrainNodeHeight(i + 1, j);
    const h01 = terrainNodeHeight(i, j + 1), h11 = terrainNodeHeight(i + 1, j + 1);
    const expected = fx + fz <= 1
      ? h00 + (h10 - h00) * fx + (h01 - h00) * fz
      : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
    assert.ok(Math.abs(terrainHeight(x, z) - expected) < 1e-9,
      `height matches mesh triangle at ${x},${z}`);
    assert.equal(surfaceHeight(x, z), Math.max(terrainHeight(x, z), 1));
  }
  // Swept impact reports the same surface the player sees.
  const hit = terrainImpact(
    { x: -400, y: 260, z: -400 }, { x: -400, y: 40, z: -400 },
    { x: 0, y: -80, z: 0 });
  assert.ok(hit, 'dive into the range registers');
  assert.ok(Math.abs(hit.surface - Math.max(terrainHeight(hit.x, hit.z), 1)) < 1e-9);
  // Mesh construction uses the same grid (source invariant).
  const scenes = read('../src/render/scenes.js');
  assert.ok(scenes.includes('TERRAIN_GRID'), 'mesh from baked grid');
  assert.ok(scenes.includes('indices[k++] = a; indices[k++] = c; indices[k++] = b;'),
    'mesh diagonal matches collision interpolation');
});

test('erosion features: gullies carve mountain flanks, fields survive', () => {
  let gullyPts = 0, mountainPts = 0, fieldPts = 0, snowPts = 0;
  for (let x = -1300; x <= 1300; x += 25) {
    for (let z = -1300; z <= 1300; z += 25) {
      const e = terrainErosionAt(x, z);
      if (e.gully > 0.35) gullyPts++;
      if (e.mountain > 0.5) mountainPts++;
      const h = terrainHeight(x, z);
      const biome = biomeAt(x, z, h, terrainSlopeAt(x, z)).name;
      if (biome.startsWith('field')) fieldPts++;
      if (biome === 'snow') snowPts++;
    }
  }
  assert.ok(gullyPts > 150, `gully channels present (${gullyPts})`);
  assert.ok(mountainPts > 400, `mountain ranges present (${mountainPts})`);
  assert.ok(fieldPts > 800, `Verdania fields still readable (${fieldPts})`);
  assert.ok(snowPts > 20, `snowy peaks remain (${snowPts})`);
  // Slope-aware snow: a steep face above the snowline is bare rock.
  assert.equal(biomeAt(0, 0, 130, 1.4).name, 'rock');
  assert.equal(biomeAt(0, 0, 130, 0.2).name, 'snow');
});

test('crepuscular rays: built from crest anchors, quality-gated', () => {
  const gfx = read('../src/render/gfx.js');
  const scenes = read('../src/render/scenes.js');
  const world = read('../src/render/world.js');
  assert.ok(gfx.includes('export function crepuscularRays'), 'ray shafts exist');
  assert.ok(gfx.includes('uCount') && gfx.includes('uIntensity'), 'ray uniforms gated');
  assert.ok(scenes.includes('crepuscularRays(rayAnchors)'), 'rays anchored on crests');
  assert.ok(world.includes('atmosphereInfo'), 'QA surface exposes ray state');
  assert.equal(atmosphereQuality('high', 0).rays, ATMOSPHERE.rayCount);
  assert.ok(atmosphereQuality('medium', 0).rays > 0
    && atmosphereQuality('medium', 0).rays < ATMOSPHERE.rayCount, 'medium reduces rays');
  assert.equal(atmosphereQuality('auto', 1).rays, atmosphereQuality('medium', 0).rays);
  assert.equal(atmosphereQuality('low', 0).rays, 0, 'low disables rays');
  assert.equal(atmosphereQuality('auto', 2).rays, 0, 'adaptive low tier disables rays');
});

test('vapor cone: atmosphere only, speed threshold, quality-gated', () => {
  assert.equal(vaporConeAmount('space', 200), 0, 'never in space, any speed');
  assert.equal(vaporConeAmount('planet', ATMOSPHERE.vaporConeSpeed - 1), 0);
  assert.ok(vaporConeAmount('planet', ATMOSPHERE.vaporConeSpeed + 6) > 0);
  assert.equal(vaporConeAmount('planet', ATMOSPHERE.vaporConeFullSpeed), 1);
  assert.equal(atmosphereQuality('low', 0).vaporCone, false);
  assert.equal(atmosphereQuality('auto', 2).vaporCone, false);
  assert.equal(atmosphereQuality('medium', 0).vaporCone, true);
  const skyFx = read('../src/render/sky-fx.js');
  assert.ok(skyFx.includes('vaporConeAmount(sim.zone, sim.player.speed)'),
    'cone driven by zone + speed');
  assert.ok(read('../src/render/models/procedural.js').includes('vaporCone'), 'cone shell on ship');
});

test('asteroids: HP by size, several laser hits break them', () => {
  const field = asteroidField();
  for (const rock of field) {
    assert.ok(rock.hp >= 40 && rock.hp <= 100, `hp by size (${rock.r.toFixed(1)} -> ${rock.hp})`);
    assert.equal(rock.alive, true);
  }
  const sim = createSim();
  const small = [...sim.asteroids].sort((a, b) => a.r - b.r)[0];
  const hitsNeeded = Math.ceil(small.maxHp / 10);
  assert.ok(hitsNeeded >= 4, `small rock needs several hits (${hitsNeeded})`);
  for (let i = 0; i < hitsNeeded - 1; i++) {
    assert.equal(damageAsteroid(sim, small, 10), false, 'not broken yet');
    assert.ok(small.flash > 0, 'crack flash on hit');
  }
  const score0 = sim.score;
  assert.equal(damageAsteroid(sim, small, 10), true, 'breaks on the last hit');
  assert.equal(small.alive, false);
  assert.ok(sim.score > score0, 'score for carving');
  assert.ok(sim.rockFragments.length >= 4, 'fragments remain');
  assert.ok(sim.events.some((e) => e.type === 'asteroidBroken'));
  assert.ok(sim.events.some((e) => e.type === 'explosion' && e.kind === 'asteroid'));
});

test('asteroid fragments: capped, drift, damage ship, dead rock is open path', () => {
  const sim = createSim();
  sim.enemies = [];
  // Break many rocks: fragment pool stays capped.
  for (const rock of sim.asteroids.slice(0, 40)) damageAsteroid(sim, rock, 9999);
  assert.ok(sim.rockFragments.length <= ROCK_FRAGMENT_CAP,
    `fragments capped (${sim.rockFragments.length} <= ${ROCK_FRAGMENT_CAP})`);
  // A fragment on the ship damages it and shatters.
  const frag = sim.rockFragments[0];
  sim.player.x = frag.x; sim.player.y = frag.y; sim.player.z = frag.z;
  const shield0 = sim.player.shield;
  stepSim(sim, idle, 1 / 60);
  assert.ok(sim.player.shield < shield0, 'fragment damages ship');
  assert.ok(sim.events.some((e) => e.type === 'fragmentHit'));
  // Flying through a broken rock's space: no collision damage.
  const sim2 = createSim();
  sim2.enemies = [];
  const rock = sim2.asteroids[0];
  damageAsteroid(sim2, rock, 9999);
  sim2.rockFragments = [];
  sim2.player.x = rock.x; sim2.player.y = rock.y; sim2.player.z = rock.z + rock.r;
  sim2.player.yaw = 0; sim2.player.pitch = 0;
  const shield2 = sim2.player.shield;
  for (let i = 0; i < 30; i++) stepSim(sim2, idle, 1 / 60);
  assert.equal(sim2.player.shield, shield2, 'carved path: no rock collision');
});

test('lasers break asteroids through the real fire path', () => {
  const sim = createSim();
  sim.enemies = [];
  const rock = sim.asteroids[0];
  rock.hp = 5;
  sim.player.x = rock.x; sim.player.y = rock.y;
  sim.player.z = rock.z + rock.r + 120;
  sim.player.yaw = 0; sim.player.pitch = 0;
  for (let i = 0; i < 60 && rock.alive; i++) {
    stepSim(sim, { ...idle, fire: true, throttle: 0.2 }, 1 / 60);
    sim.player.x = rock.x; sim.player.y = rock.y;
    sim.player.z = rock.z + rock.r + 120; sim.player.yaw = 0; sim.player.pitch = 0;
  }
  assert.equal(rock.alive, false, 'laser fire broke the rock');
  assert.ok(sim.rockFragments.length > 0);
});

test('engines: thrust anchored on side nacelles, trapezoid dormant', () => {
  // Real GLB anchors measured from the engines mesh bounds.
  assert.equal(ENGINE_ANCHORS_REAL.length, 2);
  for (const a of ENGINE_ANCHORS_REAL) {
    assert.ok(Math.abs(a.x) > 10, `side nacelle, not center (x=${a.x})`);
    assert.ok(a.z > 7 && a.z < 10, `at the exhaust face (z=${a.z})`);
  }
  assert.ok(ENGINE_ANCHORS_REAL[0].x < 0 && ENGINE_ANCHORS_REAL[1].x > 0);
  for (const a of ENGINE_ANCHORS_PROC) assert.ok(Math.abs(a.x) > 2);
  const world = read('../src/render/world.js');
  const proc = read('../src/render/models/procedural.js');
  assert.ok(world.includes('applyEngineAnchors(ship, ENGINE_ANCHORS_REAL)'),
    'real model gets side-engine anchors');
  assert.ok(!world.includes('glow.position.z = 13.5'),
    'old center-trapezoid glow placement is gone');
  assert.ok(proc.includes('nozzle') && proc.includes('PointLight'),
    'nozzle discs + per-engine point lights');
  assert.ok(proc.includes('animateEngineFx'), 'engine animation owns thrust visuals');
});
