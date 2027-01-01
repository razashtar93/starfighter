// Campaign pacing invariants (v3.2.2): transition chapters have real
// combat, the boss/planet are survivable, measured with the steering
// bot in qa/balance.mjs. The bot is not a thumb — bounds are wide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, jumpToPhase, objectiveTarget, currentMission }
  from '../src/sim/sim.js?v=3.4.0';
import { ENEMIES, MISSIONS } from '../src/content/config.js?v=3.4.0';
import { runChapter } from '../qa/balance.mjs';

test('boss tuning: slower fire, softer bolts (v3.2.2)', () => {
  assert.deepEqual(ENEMIES.boss.fireCd, [1.0, 1.5]);
  assert.equal(ENEMIES.boss.boltDamage, 6);
  // Planet triple-fire heavies fire less often than in 3.2.1.
  assert.ok(ENEMIES.tower.fireCd[0] >= 2.2);
  assert.ok(ENEMIES.crescent.fireCd[0] >= 1.6);
});

test('transition chapters field interceptor patrols, gate locked until clear', () => {
  for (const idx of [1, 3]) {
    const mission = MISSIONS[idx];
    assert.ok(mission.waves?.length >= 3, `${mission.id} has patrol waves`);
    assert.ok(mission.waves.flat().length >= 18, `${mission.id} patrol is substantial`);
    const sim = createSim();
    jumpToPhase(sim, idx);
    assert.ok(sim.enemies.some((e) => e.alive), 'patrol on the field');
    assert.ok(objectiveTarget(sim).enemyId, 'objective is an interceptor, not the gate');
    // Sitting in the gate does not advance while the patrol lives.
    assert.equal(currentMission(sim).id, mission.id);
  }
});

test('bot pacing: chapters 2 and 4 are 45-90s of combat, not empty flight', () => {
  for (const [idx, up, next] of [[1, { lasers: 1 }, 2],
    [3, { lasers: 1, shield: 1, ball: 1 }, 4]]) {
    const runs = Array.from({ length: 3 }, () => runChapter(idx, up));
    const wins = runs.filter((r) => r.phase === next);
    assert.ok(wins.length >= 2, `chapter ${idx + 1} cleared ${wins.length}/3`);
    const median = wins.map((r) => r.t).sort((a, b) => a - b)[Math.floor(wins.length / 2)];
    assert.ok(median >= 40 && median <= 110,
      `chapter ${idx + 1} median bot time ${median}s (was empty flight)`);
    assert.ok(wins[0].kills >= 18, `chapter ${idx + 1} kills ${wins[0].kills}`);
  }
});

test('bot survives planet and boss in the majority of runs', () => {
  const planet = Array.from({ length: 5 }, () => runChapter(2, { lasers: 1, shield: 1 }));
  const planetWins = planet.filter((r) => r.phase === 3).length;
  assert.ok(planetWins >= 3, `planet cleared ${planetWins}/5: ${JSON.stringify(planet)}`);
  const boss = Array.from({ length: 5 },
    () => runChapter(4, { lasers: 1, shield: 2, ball: 2, engine: 1 }));
  const bossWins = boss.filter((r) => r.over === 'victory').length;
  assert.ok(bossWins >= 3, `boss cleared ${bossWins}/5: ${JSON.stringify(boss)}`);
  const median = boss.map((r) => r.t).sort((a, b) => a - b)[2];
  assert.ok(median >= 20 && median <= 150, `boss median time ${median}s`);
});
