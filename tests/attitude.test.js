// Ladder HUD invariants (option 2): math conventions + layout CSS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ATTITUDE, attitudeGeometry, headingDeg, headingText }
  from '../src/attitude.js?v=3.2.2';

const rad = (deg) => deg * Math.PI / 180;

test('attitude: level flight is zeroed, heading 000', () => {
  const g = attitudeGeometry(0, 0);
  assert.equal(g.pitchDeg, 0);
  assert.equal(g.bankDeg, 0);
  assert.equal(g.ladderOffsetPx, 0);
  assert.equal(g.ladderRotation, 0);
  assert.equal(headingText(0), 'HDG 000°');
});

test('attitude: climb slides ladder down, dive slides it up', () => {
  assert.ok(attitudeGeometry(rad(30), 0).ladderOffsetPx > 0, 'climb: ladder down');
  assert.ok(attitudeGeometry(rad(-30), 0).ladderOffsetPx < 0, 'dive: ladder up');
  assert.ok(Math.abs(attitudeGeometry(rad(10), 0).ladderOffsetPx
    - 10 * ATTITUDE.pxPerDeg) < 1e-9);
});

test('attitude: bank right (roll<0) tilts ladder clockwise, marker right', () => {
  const right = attitudeGeometry(0, rad(-45));
  assert.ok(right.bankDeg > 44 && right.bankDeg < 46);
  assert.ok(right.ladderRotation > 0, 'canvas clockwise for bank right');
  assert.ok(right.markerAngle > 0, 'marker moves right on the arc');
  const left = attitudeGeometry(0, rad(45));
  assert.ok(left.bankDeg < -44 && left.ladderRotation < 0 && left.markerAngle < 0);
});

test('attitude: heading wraps, right turn increases it', () => {
  assert.ok(Math.abs(headingDeg(rad(-90)) - 90) < 1e-9, 'yaw -90 = heading 090 (east)');
  assert.ok(Math.abs(headingDeg(rad(90)) - 270) < 1e-9);
  assert.equal(headingText(rad(-42)), 'HDG 042°');
  assert.equal(headingText(rad(1)), 'HDG 359°');
  assert.ok(headingDeg(rad(-720)) >= 0 && headingDeg(rad(-720)) < 360);
});

test('attitude layout: small, transparent, safe-area, both orientations', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<canvas id="attitude"/);
  const base = html.match(/#attitude \{[^}]+\}/)[0];
  assert.match(base, /bottom: calc\(var\(--sab\) \+ 100px\)/, 'above radar, safe-area');
  assert.match(base, /width: 190px; height: 132px/, 'small');
  assert.doesNotMatch(base, /background/, 'transparent, no blue/brown panel');
  assert.match(html, /@media \(orientation: portrait\) \{[\s\S]*?#attitude \{ width: 170px; height: 118px; bottom: calc\(var\(--sab\) \+ 150px\)/,
    'portrait placement clear of radar/controls');
  const ui = readFileSync(new URL('../src/ui.js', import.meta.url), 'utf8');
  assert.match(ui, /drawAttitude\(sim\)/, 'updated live from updateHud');
  assert.doesNotMatch(ui, /#92400e|#78350f|brown/i, 'no brown horizon');
});
