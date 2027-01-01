import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSave, saveSave } from '../src/platform/storage.js?v=3.5.0';
import { state } from '../src/app/state.js?v=3.5.0';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('storage: first visit and corrupt data fall back safely', () => {
  const empty = { getItem: () => null, setItem: () => {} };
  const save = loadSave(empty);
  assert.equal(save.settings.music, true);
  assert.equal(save.progress.best, 0);
  const corrupt = { getItem: () => '{broken', setItem: () => {} };
  assert.equal(loadSave(corrupt).settings.quality, 'auto');
  let stored = null;
  const mem = { getItem: () => stored, setItem: (k, v) => { stored = v; } };
  state.progress.best = 7777;
  saveSave(state, mem);
  assert.equal(loadSave(mem).progress.best, 7777);
  state.upgrades = { lasers: 1, ball: 2, shield: 0, engine: 1 };
  state.coreEnergy = 2;
  saveSave(state, mem);
  const restored = loadSave(mem);
  assert.deepEqual(restored.upgrades, state.upgrades, 'upgrades persist');
  assert.equal(restored.coreEnergy, 2, 'core energy persists');
});

test('every DOM id referenced by ui/main/input exists in index.html', () => {
  const html = read('../index.html');
  const ids = new Set([...html.matchAll(/ id="([\w-]+)"/g)].map((m) => m[1]));
  for (const file of ['../src/ui/ui.js', '../src/main.js', '../src/platform/input.js']) {
    const src = read(file);
    for (const m of src.matchAll(/\$\('([\w-]+)'\)|getElementById\('([\w-]+)'\)/g)) {
      const id = m[1] || m[2];
      assert.ok(ids.has(id), `${file} references missing #${id}`);
    }
  }
});

test('menu is the starting screen with sane defaults', () => {
  assert.equal(state.screen, 'menu');
  assert.equal(state.settings.sfx, true);
});

test('phone interruptions pause cleanly: hidden tab, cancelled touch, music', () => {
  const main = read('../src/main.js');
  assert.ok(main.includes("addEventListener('visibilitychange'"));
  assert.ok(main.includes('if (document.hidden) pauseGame();'));
  assert.ok(main.includes('pauseMusic();'), 'pause stops the music');
  assert.ok(main.includes('resumeMusic();'), 'resume restarts the music');
  const input = read('../src/platform/input.js');
  assert.ok(input.includes("addEventListener('touchcancel'"),
    'a cancelled touch cannot leave input stuck on');
  assert.ok(input.includes("addEventListener('blur'"), 'blur clears held input');
  const audio = read('../src/platform/audio.js');
  assert.ok(audio.includes('export function resumeMusic()'));
  assert.ok(audio.includes('observing-the-star.ogg'), 'recorded CC0 music loop, plays on silent');
});

test('dev mode buttons exist for planet, boss, victory, defeat', () => {
  const html = read('../index.html');
  for (const id of ['devPlanetBtn', 'devBossBtn', 'devVictoryBtn', 'devDefeatBtn',
    'devInvincibleBtn', 'devRepairBtn']) {
    assert.ok(html.includes(`id="${id}"`), `#${id} in settings`);
  }
});
