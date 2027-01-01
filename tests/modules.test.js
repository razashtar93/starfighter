import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
// Layered layout (2027-01-01 refactor, mechanical move from flat src/):
// main.js wires everything; sim/ is pure; render/ reads the sim;
// ui/ renders DOM from sim state; platform/ touches browser APIs;
// content/ is data; observability/ is telemetry; app/ is shared state.
const SRC = [
  'main.js', 'app/state.js', 'content/config.js',
  'sim/sim.js', 'sim/missions.js', 'sim/enemy-fire.js', 'sim/asteroids.js',
  'sim/terrain.js', 'sim/camera.js', 'sim/perf.js', 'sim/collision.js', 'sim/transition.js',
  'render/world.js', 'render/scenes.js', 'render/effects.js',
  'render/sky-fx.js', 'render/gfx.js',
  'render/models/assets.js', 'render/models/procedural.js',
  'render/models/enemy-models.js', 'render/models/planet-assets.js',
  'ui/ui.js', 'ui/attitude.js',
  'platform/input.js', 'platform/audio.js', 'platform/storage.js',
  'observability/telemetry.js', 'observability/telemetry-client.js',
];
const layerOf = (rel) => (rel === 'main.js' ? 'main' : rel.split('/')[0]);
// Which layers each layer may import. main wires all; content is data
// (imports nothing); sim never reaches render/ui/platform/three/DOM.
const ALLOWED = {
  main: ['app', 'content', 'sim', 'render', 'ui', 'platform', 'observability'],
  app: ['content'],
  content: [],
  sim: ['content', 'sim'],
  render: ['content', 'sim', 'render'],
  ui: ['content', 'sim', 'ui'],
  platform: ['content', 'platform'],
  observability: ['content', 'observability'],
};
function importsOf(rel) {
  const src = read(`../src/${rel}`);
  return [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
}
function resolveImport(fromRel, spec) {
  const clean = spec.split('?')[0];
  if (!clean.startsWith('.')) return null; // bare specifier (three)
  return normalize(join(dirname(fromRel), clean)).replaceAll('\\', '/');
}

test('module layout: layered folders, small composition root', () => {
  for (const rel of SRC) {
    assert.ok(existsSync(new URL(`../src/${rel}`, import.meta.url)), `src/${rel} exists`);
  }
  // No stray flat modules left behind in src/ root besides main.js.
  const srcRoot = fileURLToPath(new URL('../src/', import.meta.url));
  const flat = readdirSync(srcRoot).filter((f) => f.endsWith('.js'));
  assert.deepEqual(flat, ['main.js'], 'only the entry point sits in src/ root');
  const mainLines = read('../src/main.js').split('\n').length;
  assert.ok(mainLines < 400, `main.js stays a composition root (${mainLines} lines)`);
  // No god files: every module stays reviewable (world.js was 2029 lines
  // before the v3.0.0 pre-publish split into procedural/scenes/effects).
  for (const rel of SRC) {
    const lines = read(`../src/${rel}`).split('\n').length;
    assert.ok(lines < 800, `src/${rel} under 800 lines (${lines})`);
  }
});

test('layer import rules: sim pure, render/ui read-only, no cycles', () => {
  const graph = new Map();
  for (const rel of SRC) {
    const deps = [];
    for (const spec of importsOf(rel)) {
      const target = resolveImport(rel, spec);
      if (target === null) {
        // Bare imports (three) only in render layer.
        assert.equal(layerOf(rel), 'render',
          `src/${rel} imports '${spec}' outside render/`);
        continue;
      }
      if (target.startsWith('..')) continue; // vendor/ bundle
      assert.ok(SRC.includes(target), `src/${rel} imports unknown module ${target}`);
      deps.push(target);
      assert.ok(ALLOWED[layerOf(rel)].includes(layerOf(target)),
        `src/${rel} (${layerOf(rel)}) must not import src/${target} (${layerOf(target)})`);
    }
    graph.set(rel, deps);
  }
  const visiting = new Set(), done = new Set();
  const visit = (node, path) => {
    assert.ok(!visiting.has(node), `import cycle: ${[...path, node].join(' -> ')}`);
    if (done.has(node)) return;
    visiting.add(node);
    for (const dep of graph.get(node) || []) visit(dep, [...path, node]);
    visiting.delete(node);
    done.add(node);
  };
  for (const rel of SRC) visit(rel, []);
  for (const rel of SRC.filter((r) => r.startsWith('sim/'))) {
    const src = read(`../src/${rel}`);
    assert.ok(!/\b(document|window)\./.test(src),
      `src/${rel} has no DOM`);
    assert.ok(!src.includes("from 'three'"), `src/${rel} has no three.js`);
  }
});

test('version is consistent: label, cache-busts, config', () => {
  const html = read('../index.html');
  const label = html.match(/Version ([\d.]+)/)?.[1];
  assert.ok(label, 'version label on the menu');
  const config = read('../src/content/config.js');
  assert.ok(config.includes(`VERSION = '${label}'`), 'config VERSION matches label');
  const busts = [...html.matchAll(/\?v=([\d.]+)/g)].map((m) => m[1]);
  assert.ok(busts.length >= 2 && busts.every((v) => v === label),
    'every cache-bust in index.html matches the label');
  for (const rel of SRC) {
    for (const spec of importsOf(rel)) {
      if (!spec.startsWith('.')) continue;
      assert.ok(spec.endsWith(`?v=${label}`),
        `src/${rel} import '${spec}' carries cache-bust ?v=${label}`);
    }
  }
});

test('player-facing text is English; no Hebrew UI strings', () => {
  const html = read('../index.html');
  assert.ok(html.includes('<html lang="en" dir="ltr">'));
  assert.ok(!/[\u0590-\u05FF]/.test(html), 'index.html has no Hebrew text');
  for (const rel of SRC) {
    assert.ok(!/[\u0590-\u05FF]/.test(read(`../src/${rel}`)), `src/${rel} has no Hebrew text`);
  }
});

test('phone layout invariants are in the CSS', () => {
  const html = read('../index.html');
  assert.ok(html.includes('viewport-fit=cover'));
  for (const inset of ['safe-area-inset-top', 'safe-area-inset-bottom',
    'safe-area-inset-left', 'safe-area-inset-right']) {
    assert.ok(html.includes(inset), `${inset} used`);
  }
  // Every fixed control/HUD anchor adds its safe-area inset.
  for (const anchor of ['#fireBtn', '#empBtn', '#throttleWrap', '#pauseBtn', '#statusBox', '#objectiveBox', '#comms']) {
    const block = html.slice(html.indexOf(anchor), html.indexOf(anchor) + 420);
    assert.ok(block.includes('var(--sa'), `${anchor} is safe-area offset`);
  }
  assert.ok(html.includes('body.playing'), 'zoom/selection lock is scoped to gameplay');
});

test('graphics upgrade invariants: LOD, baked light, post, quality tiers', () => {
  const world = read('../src/render/world.js');
  const gfx = read('../src/render/gfx.js');
  // LOD: near detail, far impostors, culled props, distance bands from config.
  assert.ok(world.includes('updateAsteroidLod') && world.includes('updatePlanetLod'));
  assert.ok(world.includes('impostorMesh'), 'far trees use impostors');
  assert.ok(world.includes('lodLevel('), 'LOD bands come from the pure helper');
  // Baked / precomputed lighting: vertex AO + environment probes.
  assert.ok(gfx.includes('bakeVerticalAO'), 'baked vertex AO exists');
  assert.ok(world.includes('PMREMGenerator'), 'environment probes are prefiltered');
  assert.ok(read('../src/render/scenes.js').includes('baked AO'), 'terrain AO is baked (scenes.js)');
  // Mipmapped procedural textures, shader water/sky, bloom post pass.
  assert.ok(gfx.includes('tileFbm'), 'procedural tileable textures');
  assert.ok(gfx.includes('waterMaterial') && gfx.includes('skyMaterial'));
  assert.ok(gfx.includes('createPostFX'), 'bloom post pass exists');
  // Quality tiers actually switch effects: Low disables post + shadows.
  assert.ok(world.includes('postEnabled = !lowTier()'), 'Low tier disables bloom post');
  assert.ok(world.includes('castShadow = !lowTier()'), 'Low tier disables shadows');
  assert.ok(world.includes('setQualityTier'), 'adaptive quality tiers exist');
  assert.ok(world.includes('prewarm'), 'menu prewarm exists (no mid-game build spikes)');
  assert.ok(!gfx.includes('http://') && !gfx.includes('https://'), 'gfx loads nothing external');
  // Real CC0 models load from local files only.
  const assets = read('../src/render/models/assets.js');
  assert.ok(assets.includes('assets/models/'), 'models are local files');
  assert.ok(!assets.includes('https://'), 'no runtime CDN dependency');
});

test('v2: no missile, no boost, no Beethoven anywhere in the game', () => {
  const html = read('../index.html');
  for (const bad of ['missile', 'MISSILE', 'BOOST', 'beethoven', 'Beethoven']) {
    assert.ok(!html.includes(bad), `index.html has no ${bad}`);
    for (const name of SRC) {
      assert.ok(!read(`../src/${name}`).includes(bad), `src/${name} has no ${bad}`);
    }
  }
  assert.ok(html.includes('id="empBtn"'), 'PULSE button exists');
  assert.ok(html.includes('id="throttleWrap"'), 'throttle slider exists');
});

test('HUD is semi-transparent; mission is a small corner chip, no center banner', () => {
  const html = read('../index.html');
  const alphaOf = (selector) => {
    const block = html.slice(html.indexOf(selector), html.indexOf(selector) + 500);
    const m = block.match(/rgba\(\d+,\d+,\d+,([\d.]+)\)/);
    return m ? parseFloat(m[1]) : null;
  };
  for (const sel of ['#statusBox', '#objectiveBox', '#banner', '#comms', '#radar', '#pauseBtn', '#throttleWrap']) {
    const a = alphaOf(sel);
    assert.ok(a !== null && a <= 0.25, `${sel} background alpha ${a} <= 0.25 (game clearly visible through)`);
  }
  for (const sel of ['#fireBtn', '#empBtn', '#joyKnob']) {
    const block = html.slice(html.indexOf(sel), html.indexOf(sel) + 500);
    const bg = block.split('\n').find(l => l.includes('background:')) || '';
    const alphas = [...bg.matchAll(/rgba\(\d+,\d+,\d+,([\d.]+)\)/g)].map(m => parseFloat(m[1]));
    assert.ok(alphas.length && Math.max(...alphas) <= 0.65, `${sel} button alphas ${alphas} <= 0.65 (usable but see-through)`);
  }
  assert.ok(html.includes('text-shadow: 0 1px 3px rgba(0,0,0,.95)'), 'HUD text keeps strong shadow for readability');
  const objective = html.slice(html.indexOf('#objectiveBox'), html.indexOf('#objectiveBox') + 500);
  assert.ok(objective.includes('right:'), 'mission chip anchored to a corner');
  assert.ok(!objective.includes('left: 50%'), 'mission chip is not centered');
  const banner = html.slice(html.indexOf('#banner {'), html.indexOf('#banner {') + 500);
  assert.ok(!banner.includes('left: 50%'), 'no big center banner');
  const story = html.slice(html.indexOf('.story-overlay'), html.indexOf('.story-overlay') + 300);
  assert.ok(story.includes('rgba(2,6,20,.45)'), 'story cards semi-transparent');
  assert.ok(html.includes('id="storySkipBtn"'), 'story is skippable');
});

test('assets ledger exists and every model file is present', () => {
  const ledger = read('../ASSETS.md');
  assert.ok(ledger.includes('CC0'), 'license recorded');
  for (const name of ['ship', 'ship2', 'enemy-small', 'enemy-flying',
    'enemy-large', 'mech', 'rock', 'tree-spiral', 'base-large', 'dome']) {
    assert.ok(existsSync(new URL(`../assets/models/${name}.glb`, import.meta.url)), `${name}.glb present`);
    assert.ok(ledger.includes(`${name}.glb`), `${name} in ASSETS.md`);
  }
  assert.ok(existsSync(new URL('../assets/music/observing-the-star.ogg', import.meta.url)));
  assert.ok(ledger.includes('Observing the Star'));
  assert.ok(!existsSync(new URL('../assets/models/ship4.glb', import.meta.url)),
    'dead v1 capital hull ship4.glb removed');
});

test('real Sketchfab models ship optimized, fallbacks removed, credits in game', () => {
  const assets = read('../src/render/models/assets.js');
  assert.ok(assets.includes("capital: 'assets/models/mothership.glb'"), 'loader uses real Tink mothership');
  assert.ok(assets.includes("crescent: 'assets/models/crescent.glb'"), 'loader uses real Jungle Jim crescent');
  assert.ok(!assets.includes('fallback.glb'), 'no fallback model in loader');
  for (const name of ['mothership', 'crescent']) {
    const url = new URL(`../assets/models/${name}.glb`, import.meta.url);
    assert.ok(existsSync(url), `${name}.glb present`);
    assert.ok(statSync(url).size < 1.6 * 1024 * 1024, `${name}.glb phone-size budget`);
    assert.ok(!existsSync(new URL(`../assets/models/${name}-fallback.glb`, import.meta.url)),
      `${name} fallback removed from assets`);
  }
  const html = read('../index.html');
  for (const credit of ['Spaceship Organic', 'Tink', 'Alien Crescent Cruiser', 'Jungle Jim', 'CC-BY']) {
    assert.ok(html.includes(credit), `in-game credits mention ${credit}`);
  }
  const world = read('../src/render/world.js');
  assert.ok(world.includes('baseEmissive'), 'hit flash preserves authored emissive (orange eyes / amber lights)');
});

test('v3 design invariants: energy ball, no EMP/missile/boost/purple, credits', () => {
  const all = SRC.map((n) => read(`../src/${n}`)).join('\n') + read('../index.html');
  assert.ok(!/fireEmp|empRadius|EMP pulse/.test(all), 'old EMP radius weapon gone');
  assert.ok(!/missile|homing/i.test(all), 'no missiles');
  assert.ok(!/beethoven/i.test(all), 'no Beethoven');
  assert.ok(!/0x8a5cff|purple/i.test(all), 'no purple pulse');
  assert.ok(all.includes('Verdania') && all.includes('Gorgak') && all.includes('Blue Arrow'));
  assert.ok(all.includes('Blue Watch') && all.includes('Arrowhead'));
  const assets = read('../ASSETS.md');
  for (const credit of ['Quaternius', 'CC0', 'Tink', 'Jungle Jim', 'CC-BY', 'Mint']) {
    assert.ok(assets.includes(credit), `ASSETS.md credits ${credit}`);
  }
  assert.ok(!/[\u0590-\u05FF]/.test(all), 'game text is English only (no Hebrew in src/index)');
});

test('portrait layout: radar off the ship, wider portrait camera', () => {
  const html = read('../index.html');
  const portraitCss = html.slice(html.indexOf('@media (orientation: portrait)'));
  const radar = portraitCss.slice(portraitCss.indexOf('#radar {'), portraitCss.indexOf('#radar {') + 220);
  assert.ok(radar.includes('right: calc(var(--sar) + 12px)'), 'portrait radar in right instrument column, off the ship');
  assert.ok(!radar.includes('left: 50%'), 'portrait radar not centered');
  const world = read('../src/render/world.js');
  assert.ok(world.includes('back: portrait ? 68 : 30'), 'portrait camera farther back (ship smaller)');
  assert.ok(world.includes('portrait ? 80 + p.throttle * 4'), 'portrait FOV widened');
});

test('iOS zoom lock: viewport, touch-action, gesture guards (v3.2.1)', () => {
  const html = read('../index.html');
  // Viewport pins scale (necessary, though iOS Safari ignores it alone).
  for (const part of ['initial-scale=1', 'minimum-scale=1', 'maximum-scale=1', 'user-scalable=no']) {
    assert.ok(html.includes(part), `viewport has ${part}`);
  }
  assert.ok(html.includes('-webkit-text-size-adjust: 100%'), 'text-size-adjust locked');
  // Game surface layers refuse browser gestures; menus keep pan-y scroll.
  assert.ok(/html, body \{[^}]*touch-action: none/.test(html), 'html/body touch-action none');
  for (const sel of ['#game', '#hud', '#controls', '#markers']) {
    const block = html.slice(html.indexOf(sel + ' {'), html.indexOf(sel + ' {') + 220);
    assert.ok(block.includes('touch-action: none'), `${sel} touch-action none`);
  }
  for (const sel of ['.overlay', '.panel', '.story-panel']) {
    const blocks = [...html.matchAll(new RegExp(sel.replace('.', '\\.') + ' \\{[^}]*\\}', 'g'))].map((m) => m[0]);
    assert.ok(blocks.some((b) => b.includes('touch-action: pan-y')),
      `${sel} stays scrollable (pan-y)`);
  }
  // JS guards: pinch gestures, multi-touch, dblclick, double-tap in game.
  const input = read('../src/platform/input.js');
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick', 'touchmove', 'touchend']) {
    assert.ok(input.includes(`'${ev}'`), `zoom guard listens for ${ev}`);
  }
  assert.ok(input.includes('e.touches.length > 1'), 'pinch (multi-touch) blocked');
  assert.ok(input.includes("classList.contains('playing')"), 'double-tap guard scoped to gameplay');
  assert.ok(input.includes('initZoomLock();'), 'zoom lock wired in initInput');
});
