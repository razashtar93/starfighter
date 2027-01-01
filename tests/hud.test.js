// HUD declutter invariants (v3.2.3, Raz playtest screenshot):
// mission collapsed by default, version only on start screen,
// throttle clear of the mission panel, labels de-stack by real width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { destackMarkers } from '../src/ui/ui.js?v=3.4.0';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/ui/ui.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

test('mission collapsed by default, tap expands panel with pause + version', () => {
  assert.match(html, /<button id="missionBtn"[^>]*aria-expanded="false"/,
    'collapsed mission button in play');
  assert.match(html, /<div id="objectiveBox" hidden>/, 'mission panel hidden by default');
  assert.match(html, /id="missionPauseBtn"/, 'pause inside expanded panel');
  assert.match(html, /id="missionCloseBtn"/, 'close collapses');
  assert.match(html, /id="missionVersion">Version [\d.]+</, 'small version in mission panel');
  assert.match(html, /id="pauseVersion">Version [\d.]+</, 'small version in pause panel');
  assert.match(html, /id="pauseMission"/, 'pause panel shows the mission');
  assert.match(ui, /setMissionOpen\(!missionOpen\)/, 'tap toggles');
  assert.match(ui, /actions\.missionOpen\?\.\(open, keepPaused\)/, 'main pauses sim while reading');
  assert.match(main, /missionPaused/, 'sim frozen while mission panel open');
  assert.match(main, /!storyPaused && !missionPaused/, 'stepSim gated on mission panel');
});

test('version only on start screen, hidden in play', () => {
  assert.match(ui, /\$\('version'\)\.hidden = screen !== 'menu'/,
    'version label menu-only');
  assert.match(html, /<div id="version">Version [\d.]+<\/div>/, 'label still on menu');
});

test('layout D: right instrument column, throttle left of it', () => {
  const throttle = html.match(/#throttleWrap \{[^}]+\}/)[0];
  assert.match(throttle, /right: calc\(var\(--sar\) \+ 108px\)/,
    'throttle left of the instrument column, clear of mission panel');
  const objective = html.match(/#objectiveBox \{[^}]+\}/)[0];
  assert.match(objective, /top: calc\(var\(--sat\) \+ 70px\); right: calc\(var\(--sar\) \+ 190px\)/,
    'expanded panel left of the column');
  const radar = html.match(/#radar \{[^}]+\}/)[0];
  assert.match(radar, /top: calc\(var\(--sat\) \+ 72px\); right: calc\(var\(--sar\) \+ 12px\)/,
    'radar top of right column');
  const attitude = html.match(/#attitude \{[^}]+\}/)[0];
  assert.match(attitude, /top: calc\(var\(--sat\) \+ 166px\); right: calc\(var\(--sar\) \+ 12px\)/,
    'attitude below radar in right column');
  assert.match(html, /#missionBtn \{[^}]*right: calc\(var\(--sar\) \+ 12px\)/, 'mission top-right');
  assert.match(html, /#pauseBtn \{[^}]*right: calc\(var\(--sar\) \+ 74px\)/, 'pause left of mission');
  assert.match(ui, /maxLabelX = window\.innerWidth - 118 - half/, 'labels left of column');
  // Portrait: same right column, panel below it left of the column.
  const portrait = html.slice(html.indexOf('@media (orientation: portrait)'));
  assert.match(portrait, /#throttleWrap \{ right: calc\(var\(--sar\) \+ 20px\); bottom: calc\(var\(--sab\) \+ 124px\)/);
  assert.match(portrait, /#radar \{[^}]*right: calc\(var\(--sar\) \+ 12px\)/);
  assert.match(portrait, /#attitude \{[^}]*top: calc\(var\(--sat\) \+ 160px\); right: calc\(var\(--sar\) \+ 12px\)/);
  assert.match(portrait, /#objectiveBox \{[^}]*top: calc\(var\(--sat\) \+ 248px\)/);
});

test('labels de-stack by real text width, stack up at screen bottom', () => {
  // Screenshot case: three long labels on one row must not overlap.
  const pts = [
    { x: 400, y: 200, w: 190, h: 34 },
    { x: 470, y: 205, w: 180, h: 34 },
    { x: 540, y: 198, w: 200, h: 34 },
  ];
  const out = destackMarkers(pts, 150, 26, 30, 320);
  for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
    const overlap = Math.abs(out[i].x - out[j].x) * 2 < pts[i].w + pts[j].w
      && Math.abs(out[i].y - out[j].y) * 2 < pts[i].h + pts[j].h;
    assert.ok(!overlap, `labels ${i}/${j} boxes do not overlap`);
  }
  // Near the bottom, extra labels stack upward instead of off-screen.
  const low = destackMarkers([
    { x: 400, y: 300, w: 180, h: 34 },
    { x: 410, y: 305, w: 180, h: 34 },
    { x: 405, y: 298, w: 180, h: 34 },
  ], 150, 26, 30, 320);
  assert.ok(low.every((p) => p.y <= 340), 'no label pushed far below maxY');
  assert.match(ui, /label\.length \* 7\.2/, 'marker width from real text');
  assert.match(ui, /\.slice\(0, 4\)/, 'nearest 4 enemy labels max');
});
