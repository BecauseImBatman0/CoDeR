import * as THREE from 'three';

const UPPER = .30, FOREARM = .27, PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
function triple(value, label) {
  if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== 3 || !Array.from(value).every(Number.isFinite)) throw new TypeError(`${label} must contain three finite radians`);
  return Array.from(value, wrap);
}
function scalar(value, label) {if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite`); return value;}
function vector(value, label) {if (!value?.isVector3 || !value.toArray().every(Number.isFinite)) throw new TypeError(`${label} must be a finite Vector3`);}

/** Genuine FK/IK hierarchy in metres. Input positions/quaternions for solveIK
 * are in root.parent coordinates; default link axes point along -Z.
 * Anatomical control values mirror automatically: shoulder/wrist X unchanged,
 * Y/Z negated on the left; positive forearmTwist is about the right arm's -Z.
 */
export function createArmKinematics({side = 'right'} = {}) {
  if (!['left', 'right'].includes(side)) throw new TypeError('side must be left or right');
  const sign = side === 'right' ? 1 : -1, root = new THREE.Group(); root.name = `arm-kinematics/${side}`;
  const node = name => {const n = new THREE.Group(); n.name = `${root.name}/${name}`; n.userData = {joint: name, side, rendered: false}; return n;};
  const shoulderNode = node('shoulder'), elbowNode = node('elbow'), twistNode = node('forearmTwist'), wristNode = node('wrist');
  root.add(shoulderNode); shoulderNode.add(elbowNode); elbowNode.position.z = -UPPER;
  elbowNode.add(twistNode); twistNode.add(wristNode); wristNode.position.z = -FOREARM;
  const joints = {shoulder: shoulderNode, elbow: elbowNode, forearmTwist: twistNode, wrist: wristNode};
  let pose = {shoulder: [0, 0, 0], elbowFlex: 0, forearmTwist: 0, wrist: [0, 0, 0]};
  let reach = {mode: 'fk', reachable: true, requestedDistance: UPPER + FOREARM, renderReachRange: [.075, .565],
    shoulderCorrection: [0, 0, 0], orientationErrorRadians: 0, positionErrorMeters: 0};
  const solution = {shoulder: new THREE.Vector3(), elbow: new THREE.Vector3(0, 0, -UPPER),
    wrist: new THREE.Vector3(0, 0, -UPPER - FOREARM), wristQuaternion: new THREE.Quaternion()};

  function anatomicalEuler(q) {
    const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
    return [e.x, sign * e.y, sign * e.z];
  }
  function updateSolution() {
    root.updateWorldMatrix(true, true);
    // Build parent-space matrices directly: this stays exact under any ancestor
    // rigid transform and does not confuse the shoulder origin with its parent.
    const shoulderMatrix = root.matrix.clone().multiply(shoulderNode.matrix);
    const elbowMatrix = shoulderMatrix.clone().multiply(elbowNode.matrix);
    const wristMatrix = elbowMatrix.clone().multiply(twistNode.matrix).multiply(wristNode.matrix);
    solution.shoulder.setFromMatrixPosition(shoulderMatrix);
    solution.elbow.setFromMatrixPosition(elbowMatrix); solution.wrist.setFromMatrixPosition(wristMatrix);
    solution.wristQuaternion.setFromRotationMatrix(wristMatrix).normalize();
  }
  function apply(next) {
    shoulderNode.rotation.set(next.shoulder[0], sign * next.shoulder[1], sign * next.shoulder[2], 'XYZ');
    elbowNode.rotation.set(next.elbowFlex, 0, 0, 'XYZ');
    twistNode.rotation.set(0, 0, -sign * next.forearmTwist, 'XYZ');
    wristNode.rotation.set(next.wrist[0], sign * next.wrist[1], sign * next.wrist[2], 'XYZ');
    pose = next; updateSolution();
  }
  const api = {root, joints, wristNode, solution, lengths: Object.freeze({upperArm: UPPER, forearm: FOREARM}),
    setPose(value = {}) {
      const next = {shoulder: value.shoulder === undefined ? [...pose.shoulder] : triple(value.shoulder, 'shoulder'),
        elbowFlex: value.elbowFlex === undefined ? pose.elbowFlex : clamp(scalar(value.elbowFlex, 'elbowFlex'), 0, 175 * PI / 180),
        forearmTwist: value.forearmTwist === undefined ? pose.forearmTwist : wrap(scalar(value.forearmTwist, 'forearmTwist')),
        wrist: value.wrist === undefined ? [...pose.wrist] : triple(value.wrist, 'wrist')};
      apply(next); reach = {...reach, mode: 'fk', orientationErrorRadians: null, positionErrorMeters: null}; return api;
    },
    solveIK({shoulder, wrist, wristQuaternion = new THREE.Quaternion(), elbowHint} = {}) {
      vector(shoulder, 'shoulder'); vector(wrist, 'wrist');
      if (!wristQuaternion?.isQuaternion || !wristQuaternion.toArray().every(Number.isFinite) || wristQuaternion.lengthSq() < 1e-10) throw new TypeError('wristQuaternion must be a finite nonzero Quaternion');
      if (elbowHint !== undefined) vector(elbowHint, 'elbowHint');
      const desiredQ = wristQuaternion.clone().normalize(), delta = wrist.clone().sub(shoulder), requestedDistance = delta.length();
      const direction = requestedDistance > 1e-8 ? delta.clone().normalize() : new THREE.Vector3(0, 0, -1);
      const distance = clamp(requestedDistance, .075, UPPER + FOREARM - .005);
      const actualShoulder = wrist.clone().addScaledVector(direction, -distance);
      const along = (UPPER ** 2 - FOREARM ** 2 + distance ** 2) / (2 * distance);
      const altitude = Math.sqrt(Math.max(0, UPPER ** 2 - along ** 2));
      const planeCenter = actualShoulder.clone().addScaledVector(direction, along);
      let bend = elbowHint ? elbowHint.clone().sub(planeCenter) : new THREE.Vector3(sign * .48, -.9, .08);
      bend.addScaledVector(direction, -bend.dot(direction));
      if (bend.lengthSq() < 1e-10) {
        bend = new THREE.Vector3(sign, 0, 0).addScaledVector(direction, -sign * direction.x);
        if (bend.lengthSq() < 1e-10) bend = new THREE.Vector3(0, 1, 0).addScaledVector(direction, -direction.y);
      }
      bend.normalize();
      const elbow = planeCenter.clone().addScaledVector(bend, altitude);
      const upperDirection = elbow.clone().sub(actualShoulder).normalize(), foreDirection = wrist.clone().sub(elbow).normalize();
      const flex = Math.acos(clamp(upperDirection.dot(foreDirection), -1, 1));
      const z = upperDirection.clone().negate();
      let y = foreDirection.clone().addScaledVector(upperDirection, -upperDirection.dot(foreDirection));
      if (y.lengthSq() < 1e-12) y = bend.clone().negate();
      y.normalize(); const x = new THREE.Vector3().crossVectors(y, z).normalize(); y.crossVectors(z, x).normalize();
      const shoulderQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      const foreQ = shoulderQ.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), flex));
      const relative = foreQ.clone().invert().multiply(desiredQ).normalize();
      // Separate axial rotation from wrist swing. All four controls are real
      // joints; later FK changes may independently rotate either axial joint.
      const twistNorm = Math.hypot(relative.z, relative.w);
      const axial = twistNorm > 1e-10 ? wrap(2 * Math.atan2(relative.z / twistNorm, relative.w / twistNorm)) : 0;
      const axialQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), axial);
      const wristLocalQ = axialQ.clone().invert().multiply(relative).normalize();
      // root owns only the solved shoulder translation. Shoulder rotation lives
      // in its articulated child, so all FK values have one consistent meaning.
      root.position.copy(actualShoulder); root.quaternion.identity(); root.scale.set(1, 1, 1);
      apply({shoulder: anatomicalEuler(shoulderQ), elbowFlex: flex, forearmTwist: -sign * axial, wrist: anatomicalEuler(wristLocalQ)});
      reach = {mode: 'ik', reachable: Math.abs(distance - requestedDistance) < 1e-7, requestedDistance,
        renderReachRange: [.075, UPPER + FOREARM - .005], shoulderCorrection: actualShoulder.clone().sub(shoulder).toArray(),
        orientationErrorRadians: solution.wristQuaternion.angleTo(desiredQ), positionErrorMeters: solution.wrist.distanceTo(wrist)};
      return api;
    },
    getPose() {return {shoulder: [...pose.shoulder], elbowFlex: pose.elbowFlex, forearmTwist: pose.forearmTwist, wrist: [...pose.wrist]};},
    getJointPositions({space = 'parent'} = {}) {
      if (!['parent', 'world'].includes(space)) throw new TypeError('space must be parent or world');
      updateSolution();
      if (space === 'world') return {shoulder: shoulderNode.getWorldPosition(new THREE.Vector3()),
        elbow: elbowNode.getWorldPosition(new THREE.Vector3()), wrist: wristNode.getWorldPosition(new THREE.Vector3())};
      return {shoulder: solution.shoulder.clone(), elbow: solution.elbow.clone(), wrist: solution.wrist.clone()};
    },
    exportState() {
      updateSolution();
      return {schema: 'codeworld.arm-kinematics.v1', side, lengths: {...api.lengths}, pose: api.getPose(),
        rootPosition: root.position.toArray(), rootMatrixWorld: root.matrixWorld.toArray(), reach: structuredClone(reach),
        coordinateSpace: 'root.parent metres; anatomical left/right mirrored radians; link axes -Z',
        joints: Object.fromEntries(Object.entries(joints).map(([name, n]) => [name, {
          position: n.position.toArray(), quaternion: n.quaternion.toArray(), matrixLocal: n.matrix.toArray(), matrixWorld: n.matrixWorld.toArray()}])),
        wristPositionParent: solution.wrist.toArray(), wristQuaternionParent: solution.wristQuaternion.toArray(),
        wristPositionWorld: wristNode.getWorldPosition(new THREE.Vector3()).toArray(),
        wristQuaternionWorld: wristNode.getWorldQuaternion(new THREE.Quaternion()).toArray()};
    },
  };
  apply(pose); return api;
}
