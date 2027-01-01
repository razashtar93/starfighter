// v3.3.1 phone-GPU safety + menu glitch regression tests.
// Raz on iPhone: (1) menu ship parts disappeared/returned during the
// half-rotation (dark hull on the shadow side of the orbit);
// (2) planet surface showed a huge black jagged band — custom shader
// geometry (crepuscular ray shafts / vapor cone) misbehaving on a real
// phone GPU while headless SwiftShader passed. Root-cause class:
// GLSL undefined behavior — smoothstep with edge0 > edge1 and pow()
// of a possibly-negative base — which Apple GPUs may turn into NaN
// (black fragments) while desktop/SwiftShader tolerate it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { VERSION, ATMOSPHERE, atmosphereQuality }
  from '../src/content/config.js?v=3.5.0';

const srcDir = new URL('../src/', import.meta.url);
const srcFiles = readdirSync(srcDir, { recursive: true })
  .filter((f) => f.endsWith('.js'));
const read = (f) => readFileSync(new URL(f, srcDir), 'utf8');

test('version is at least 3.3.1', () => assert.ok(VERSION >= '3.3.1', VERSION));

test('no reversed smoothstep in any shader (GLSL undefined behavior)', () => {
  for (const f of srcFiles) {
    const src = read(f);
    for (const m of src.matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) {
      assert.ok(+m[1] < +m[2],
        `${f}: smoothstep(${m[1]}, ${m[2]}, ...) edge0 must be < edge1`);
    }
  }
});

test('no pow() of an unclamped possibly-negative base in shaders', () => {
  for (const f of srcFiles) {
    const src = read(f);
    assert.ok(!/pow\(\s*sin\(/.test(src), `${f}: pow(sin(...)) can be NaN`);
    assert.ok(!/pow\(\s*1\.0 - abs\(dot/.test(src),
      `${f}: fresnel pow base must be clamped to [0,1]`);
    assert.ok(!/pow\(\s*0\.72 - dot/.test(src),
      `${f}: atmosphere pow base must be clamped`);
  }
});

test('ray shafts: phone overdraw budget + near fade + alpha clamp', () => {
  assert.ok(ATMOSPHERE.rayCount <= 12, 'full-quality shafts capped for phone fill');
  assert.equal(atmosphereQuality('high', 0).rays, ATMOSPHERE.rayCount);
  assert.ok(atmosphereQuality('medium', 0).rays <= 6, 'medium sheds shafts');
  assert.equal(atmosphereQuality('auto', 1).rays,
    atmosphereQuality('medium', 0).rays, 'governor tier 1 sheds shafts');
  assert.equal(atmosphereQuality('auto', 2).rays, 0, 'governor tier 2 kills rays');
  assert.equal(atmosphereQuality('auto', 2).vaporCone, false,
    'governor tier 2 kills vapor cone');
  const gfx = read('render/gfx.js');
  assert.ok(gfx.includes('smoothstep(140.0, 460.0, vDist)'),
    'shafts fade out well before the camera reaches them');
  assert.ok(gfx.includes('if (a < 0.003) discard;'), 'faint shaft fragments discard');
  const scenes = read('render/scenes.js');
  assert.ok(scenes.includes('width: 24 + hash2(c.z, c.x) * 30'),
    'shaft width capped');
  assert.ok(scenes.includes('length: 420 + hash2(c.x * 3, c.z) * 110'),
    'shaft length capped');
});

test('vapor cone: clamped alpha, discard, smaller shell', () => {
  const proc = read('render/models/procedural.js');
  assert.ok(proc.includes('ConeGeometry(11.5, 20, 28, 4, true)'),
    'cone shell shrunk (less transparent overdraw)');
  assert.ok(proc.includes('if (a < 0.004) discard;'), 'faint cone fragments discard');
});

test('menu ship never vanishes: hero fill light + no frustum culling', () => {
  const world = read('render/world.js');
  const skyFx = read('render/sky-fx.js');
  assert.ok(skyFx.includes('createMenuFill'), 'menu hero fill light exists');
  assert.ok(skyFx.includes('light.position.copy(camera.position)'),
    'fill follows the menu camera through the orbit');
  assert.ok(world.includes('menuFill.update(spaceScene, camera, ship.position)'),
    'menu render drives the fill');
  assert.ok(world.includes('menuFill.hide();'), 'fill is off during gameplay');
  assert.ok(world.includes('o.frustumCulled = false'),
    'player ship parts are never frustum-culled');
});

test('planet triangle budget: real vegetation near-band only', () => {
  const world = read('render/world.js');
  assert.ok(world.includes('LOD.treeNear, LOD.treeNear'),
    'alien trees (748-1892 tris each) culled beyond the near band');
  assert.ok(!world.includes('LOD.propNear, LOD.propFar, (t, i)'),
    'real bush/plant models culled beyond the near band');
  const planetAssets = read('render/models/planet-assets.js');
  assert.ok(planetAssets.includes('mesh.castShadow = false; // phone tri budget'),
    'alien trees do not double their cost in the shadow pass');
});

test('slow model load: assets not marked applied before ship arrives', () => {
  const world = read('render/world.js');
  assert.ok(world.includes("if (assetsApplied || !modelReady('ship')) return;"),
    'prewarm cap cannot strand the procedural ship forever');
});
