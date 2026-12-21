import * as THREE from 'three';

// A seated shoulder location: the upper arm drops toward the elbow while the
// forearm reaches over the front edge of the keyboard. Metres, handGroup space.
export const PIANO_SHOULDERS = Object.freeze({left: [-.22, 1.20, .18], right: [.22, 1.20, .18]});
export const pianoShoulder = side => new THREE.Vector3(...PIANO_SHOULDERS[side]);
export const pianoRoll = side => side === 'right' ? -.12 : .12;

export function pianoWristYaw(hand, palm) {
  const p = hand.evaluator.jointPositions;
  const axis = new THREE.Vector3(p[12]-p[0], p[13]-p[1], p[14]-p[2]);
  axis.applyAxisAngle(new THREE.Vector3(0,0,1), pianoRoll(hand.side));
  const anatomicalYaw = Math.atan2(axis.x, -axis.z), shoulder = PIANO_SHOULDERS[hand.side];
  const reachYaw = Math.atan2(palm[0]-shoulder[0], shoulder[2]-palm[2]);
  return anatomicalYaw - reachYaw;
}

// Both links bend in a vertical plane that turns at the shoulder. Therefore
// their horizontal directions agree, and elbow flexion adjusts reach/depth.
export function pianoElbowHint(side, wrist) {
  return pianoShoulder(side).add(wrist).multiplyScalar(.5).add(new THREE.Vector3(0,-.3,0));
}
