// Third-person chase camera math (pure, unit-testable; world.js applies it).
//
// Raz's spec, two playtests 2026-12-24:
//  - v3.0.0 felt "1D / first-person-wrong": camera locked rigidly to the
//    heading, whole world rotating around a dead-center ship.
//  - v3.0.1 overcorrected: a wide deadzone frame lagged so far that the
//    ship pointed up while travel read as straight, and in a hard climb
//    the camera ended up above/front-ish, seeing the whole ship from
//    the wrong side. "Camera must ALWAYS be behind the ship."
//
// So: the camera sits behind+above the ship along the SHIP's own
// heading/pitch basis, looking along the travel direction — rear
// three-quarter view always, nose pointing away (up-screen in a climb).
// Only a small lag/offset remains for feel: a tiny heading deadzone,
// fast springs, and a bounded steer offset that shifts the ship a
// little inside the frame. A hard constraint then enforces the camera
// stays behind the ship's travel plane no matter what the springs do.

export const CHASE = {
  yawDeadzone: 0.03,     // rad (~2 deg): feel only, never a stuck frame
  pitchDeadzone: 0.02,
  yawFollowRate: 6.0,    // tau~0.17s: ~8deg trail in a full turn (reference 5-12)
  pitchFollowRate: 8.0,
  pitchFollowShare: 1.0, // camera pitches WITH the ship, full share
  posFollowRate: 9.0,    // tau~0.11s position smoothing (reference 0.08-0.15)
  offsetRate: 6.0,       // 1/s spring for the steer offset
  maxOffsetX: 10,        // world units the ship shifts sideways at full stick
  maxOffsetY: 5,         // world units the ship shifts up/down at full stick
  lookAhead: 36,         // look target distance ahead of the ship
  minBehindShare: 0.62,  // camera never closer than this share of `back`
  maxLateralShare: 0.4,  // ... nor farther sideways than this share
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Orthonormal basis for a heading: fwd = travel direction (matches
// sim.forwardOf), right = ship's right wing, up = ship's canopy side.
export function headingBasis(yaw, pitch) {
  const fwd = {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
  const right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const up = {
    x: right.y * fwd.z - right.z * fwd.y,
    y: right.z * fwd.x - right.x * fwd.z,
    z: right.x * fwd.y - right.y * fwd.x,
  };
  return { fwd, right, up };
}

// Visual orientation of a flying model, as Euler angles (order YXZ)
// for world.js to apply. Models here are authored nose = -Z (player,
// drones, procedural enemies) or nose = +Z (kit/Sketchfab enemies,
// yaw flipped by PI). Raz playtest 2027-01-01: pressing up, the ship
// travelled up but its nose pointed DOWN, engines on top. Cause was
// rotation.x = -pitch for a -Z nose: Rx(-pitch) sends (0,0,-1) to
// y = -sin(pitch). For a -Z nose the pitch sign is +pitch; only the
// +Z-nose enemies (yaw + PI) take -pitch. Pure so tests can pin the
// visual nose direction to the velocity direction.
export function shipEuler(yaw, pitch, roll = 0, nosePlusZ = false) {
  return nosePlusZ
    ? { x: -pitch, y: yaw + Math.PI, z: roll }
    : { x: pitch, y: yaw, z: roll };
}

// Quaternion rotating the +Y axis onto `dir` (normalized). Laser bolt
// geometry is a cylinder whose long axis is +Y, so this alone aligns
// the bolt with its velocity. Raz 2027-01-01: bolts looked like short
// stripes across the screen because syncPool applied this quaternion
// and then an extra rotateX(-PI/2), leaving the cylinder perpendicular
// to travel. No second rotation may follow this one.
export function boltQuaternion(dir) {
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const x = dir.x / len, y = dir.y / len, z = dir.z / len;
  if (y < -0.999999) return { x: 1, y: 0, z: 0, w: 0 }; // straight down
  // q = (UP x dir, 1 + UP.dir), normalized.
  const qx = z, qy = 0, qz = -x, qw = 1 + y;
  const qlen = Math.hypot(qx, qy, qz, qw) || 1;
  return { x: qx / qlen, y: qy / qlen, z: qz / qlen, w: qw / qlen };
}

// Shortest signed angle from `from` to `to`, in (-PI, PI].
export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

// Move `current` heading toward `target`, but only once the error exceeds
// the deadzone, and then only toward the deadzone edge.
export function deadzoneAngleStep(current, target, deadzone, rate, dt) {
  const err = wrapAngle(target - current);
  if (Math.abs(err) <= deadzone) return current;
  const goal = target - Math.sign(err) * deadzone;
  const blend = 1 - Math.exp(-rate * dt);
  return current + wrapAngle(goal - current) * blend;
}

export function createChaseCamera() {
  return {
    yaw: 0, pitch: 0,
    x: 0, y: 40, z: 380,
    offsetX: 0, offsetY: 0,
    lookX: 0, lookY: 0, lookZ: 0,
  };
}

// Behind+above point relative to a heading basis (ship or camera).
function behindPoint(player, basis, back, up) {
  return {
    x: player.x - basis.fwd.x * back + basis.up.x * up,
    y: player.y - basis.fwd.y * back + basis.up.y * up,
    z: player.z - basis.fwd.z * back + basis.up.z * up,
  };
}

// Hard-reset behind the ship (game start, zone jump, dev jump).
export function snapChaseCamera(cam, player, back = 54, up = 17) {
  cam.yaw = player.yaw;
  cam.pitch = player.pitch;
  cam.offsetX = 0;
  cam.offsetY = 0;
  const pt = behindPoint(player, headingBasis(cam.yaw, cam.pitch), back, up);
  cam.x = pt.x; cam.y = pt.y; cam.z = pt.z;
  return cam;
}

// Advance the chase camera one step. `player` needs x/y/z/yaw/pitch and
// the smoothed steerX/steerY from the sim. `opts`: { back, up, portrait }.
export function chaseCameraStep(cam, player, dt, opts = {}) {
  const back = opts.back ?? 54;
  const up = opts.up ?? 17;
  const step = clamp(dt, 0, 0.05);

  // 1) Heading: tiny deadzone + fast spring. The frame trails the ship
  //    by a couple of degrees at most, so nose and travel agree.
  cam.yaw = deadzoneAngleStep(cam.yaw, player.yaw,
    CHASE.yawDeadzone, CHASE.yawFollowRate, step);
  cam.pitch = deadzoneAngleStep(cam.pitch, player.pitch * CHASE.pitchFollowShare,
    CHASE.pitchDeadzone, CHASE.pitchFollowRate, step);

  // 2) Steer offset: ship drifts a little toward the stick in-frame.
  const maxX = opts.portrait ? CHASE.maxOffsetX * 0.72 : CHASE.maxOffsetX;
  const blendOff = 1 - Math.exp(-CHASE.offsetRate * step);
  cam.offsetX += (clamp(player.steerX || 0, -1, 1) * maxX - cam.offsetX) * blendOff;
  cam.offsetY += (clamp(player.steerY || 0, -1, 1) * CHASE.maxOffsetY - cam.offsetY) * blendOff;

  // 3) Position: behind+above along the camera heading basis (full
  //    pitch: in a climb the camera drops behind/below in world space
  //    and looks up the travel direction, ship seen from the rear).
  const basis = headingBasis(cam.yaw, cam.pitch);
  const pt = behindPoint(player, basis, back, up);
  const blendPos = 1 - Math.exp(-CHASE.posFollowRate * step);
  cam.x += (pt.x - cam.x) * blendPos;
  cam.y += (pt.y - cam.y) * blendPos;
  cam.z += (pt.z - cam.z) * blendPos;

  // 4) Hard constraint in the SHIP's basis: always behind the travel
  //    plane, never far sideways, never high above the canopy line.
  const ship = headingBasis(player.yaw, player.pitch);
  let rx = cam.x - player.x, ry = cam.y - player.y, rz = cam.z - player.z;
  const along = rx * ship.fwd.x + ry * ship.fwd.y + rz * ship.fwd.z;
  const minAlong = -back * CHASE.minBehindShare;
  if (along > minAlong) {
    const d = minAlong - along;
    cam.x += ship.fwd.x * d; cam.y += ship.fwd.y * d; cam.z += ship.fwd.z * d;
    rx = cam.x - player.x; ry = cam.y - player.y; rz = cam.z - player.z;
  }
  const lateral = rx * ship.right.x + ry * ship.right.y + rz * ship.right.z;
  const maxLat = back * CHASE.maxLateralShare;
  if (Math.abs(lateral) > maxLat) {
    const d = clamp(lateral, -maxLat, maxLat) - lateral;
    cam.x += ship.right.x * d; cam.y += ship.right.y * d; cam.z += ship.right.z * d;
    rx = cam.x - player.x; ry = cam.y - player.y; rz = cam.z - player.z;
  }
  const above = rx * ship.up.x + ry * ship.up.y + rz * ship.up.z;
  const maxAbove = up * 1.9;
  if (above > maxAbove) {
    const d = maxAbove - above;
    cam.x += ship.up.x * d; cam.y += ship.up.y * d; cam.z += ship.up.z * d;
  }

  // 5) Look along travel, shifted opposite the steer offset.
  cam.lookX = player.x + basis.fwd.x * CHASE.lookAhead
    + basis.up.x * (3 - cam.offsetY) - basis.right.x * cam.offsetX;
  cam.lookY = player.y + basis.fwd.y * CHASE.lookAhead
    + basis.up.y * (3 - cam.offsetY) - basis.right.y * cam.offsetX;
  cam.lookZ = player.z + basis.fwd.z * CHASE.lookAhead
    + basis.up.z * (3 - cam.offsetY) - basis.right.z * cam.offsetX;
  return cam;
}
