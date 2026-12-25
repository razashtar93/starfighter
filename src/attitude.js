// Attitude indicator math (Raz chose option 2, Ladder HUD): pitch
// ladder + bank arc + heading, futuristic cyan/amber, no blue/brown.
// Pure functions so tests can pin the conventions:
//  - pitch > 0 = nose up (climb); the ladder slides DOWN on screen.
//  - roll < 0 = bank right (stick right); the ladder tilts clockwise
//    on screen (canvas rotation = -roll) and the bank marker moves
//    right along the arc.
//  - heading: yaw 0 (forward -Z) = 000, turning right increases it.
export const ATTITUDE = {
  pxPerDeg: 2.1,        // ladder travel per degree of pitch (canvas px)
  marks: [10, 20, 30],  // pitch ladder rungs, degrees
  bankTicks: [-60, -30, 0, 30, 60],
};

export function headingDeg(yaw) {
  const deg = (-yaw * 180 / Math.PI) % 360;
  return (deg + 360) % 360;
}
export function headingText(yaw) {
  return `HDG ${String(Math.round(headingDeg(yaw)) % 360).padStart(3, '0')}°`;
}
export function attitudeGeometry(pitch, roll) {
  const pitchDeg = pitch * 180 / Math.PI;
  const bankDeg = -roll * 180 / Math.PI + 0; // + = bank right; +0 kills -0
  return {
    pitchDeg,
    bankDeg,
    ladderOffsetPx: pitchDeg * ATTITUDE.pxPerDeg, // climb -> ladder down
    ladderRotation: -roll + 0,                        // canvas clockwise = bank right
    markerAngle: bankDeg * Math.PI / 180 + 0,        // along the bank arc
  };
}
