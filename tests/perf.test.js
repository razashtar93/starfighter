import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  QUALITY_TIERS, createQualityGovernor, governorStep,
} from '../src/sim/perf.js?v=3.5.0';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
function feed(gov, dt, seconds) {
  let change = null;
  for (let t = 0; t < seconds; t += dt) {
    const c = governorStep(gov, dt);
    if (c !== null) change = c;
  }
  return change;
}

test('governor: smooth 60fps never steps down', () => {
  const gov = createQualityGovernor(0);
  assert.equal(feed(gov, 1 / 60, 10), null);
  assert.equal(gov.tier, 0);
});

test('governor: sustained slow frames step down one tier at a time', () => {
  const gov = createQualityGovernor(0);
  feed(gov, 1 / 30, 2); // 33ms frames
  assert.equal(gov.tier, 1, 'first step down to reduced');
  feed(gov, 1 / 30, 4);
  assert.equal(gov.tier, 2, 'still slow: down to low');
  feed(gov, 1 / 30, 6);
  assert.equal(gov.tier, QUALITY_TIERS.length - 1, 'never below the lowest tier');
});

test('governor: spike bursts trigger step-down even with ok average', () => {
  const gov = createQualityGovernor(0);
  // Mostly 60fps with a 60ms hitch every ~0.4s (construction/GC spikes).
  for (let i = 0; i < 60 * 6; i++) governorStep(gov, i % 24 === 0 ? 0.06 : 1 / 60);
  assert.ok(gov.tier >= 1, `hitches stepped quality down (tier=${gov.tier})`);
});

test('governor: recovers up only after sustained fast frames (hysteresis)', () => {
  const gov = createQualityGovernor(0);
  feed(gov, 1 / 30, 2);
  assert.equal(gov.tier, 1);
  feed(gov, 1 / 60, 3); // fast, but not sustained enough
  assert.equal(gov.tier, 1, 'no instant bounce back up');
  feed(gov, 1 / 60, 8);
  assert.equal(gov.tier, 0, 'sustained fast window steps back up');
  feed(gov, 1 / 60, 10);
  assert.equal(gov.tier, 0, 'never above the starting tier');
});

test('governor: tab-switch gaps are ignored, not treated as lag', () => {
  const gov = createQualityGovernor(0);
  governorStep(gov, 2.5);
  governorStep(gov, 0);
  assert.equal(gov.tier, 0);
  assert.equal(gov.spikes, 0);
});

test('prewarm: menu builds/compiles everything before Launch unlocks', () => {
  const world = read('../src/render/world.js');
  const main = read('../src/main.js');
  const html = read('../index.html');
  assert.ok(world.includes('runPrewarmSteps'), 'staggered prewarm steps');
  assert.ok(world.includes('renderer.compile(spaceScene'), 'space shaders precompiled');
  assert.ok(world.includes('renderer.compile(planetScene'), 'planet shaders precompiled');
  assert.ok(world.includes('uploadTextures'), 'textures pre-uploaded');
  assert.ok(world.includes('enemyPool'), 'enemy meshes pooled, no clone spikes');
  assert.ok(main.includes('world.prewarm(sim'), 'prewarm starts on the opening screen');
  assert.ok(main.includes('governorStep(governor, rawDt)'), 'adaptive quality wired to frame times');
  assert.ok(html.includes('id="loadingBar"') && html.includes('id="loadingText"'),
    'loading progress indication on the menu');
  assert.ok(html.includes('id="playBtn" disabled'), 'Launch locked until prewarm done');
});

test('big explosions do not throw (shake owned by world, not effects)', () => {
  const effects = read('../src/render/effects.js');
  const world = read('../src/render/world.js');
  assert.ok(!/^\s*if \(big\) shake =/m.test(effects),
    'effects.js must not reference the world-owned shake variable');
  assert.ok(world.includes("if (ev.big) shake = Math.max(shake, 0.55)"),
    'world applies big-explosion camera shake');
});

test('planet-assets module has no world-scope references', () => {
  const src = read('../src/render/models/planet-assets.js');
  assert.ok(!src.includes('lodTimer'), 'no lodTimer leak from the world split');
});
