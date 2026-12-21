import * as THREE from 'three';

const UPPER = .30, LOWER = .27, SIDES = 16;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const finiteVector = (v, label) => {
  if (!v?.isVector3 || !v.toArray().every(Number.isFinite)) throw new TypeError(`${label} must be a finite Vector3`);
};

function tube(segments) {
  const positions = new Float32Array(((segments + 1) * SIDES + 2) * 3), indices = [];
  for (let i = 0; i < segments; i++) for (let j = 0; j < SIDES; j++) {
    const a = i * SIDES + j, b = i * SIDES + (j + 1) % SIDES, c = a + SIDES, d = b + SIDES;
    // Centerline proceeds toward +Z in its transported local frame.
    indices.push(a, b, c, b, d, c);
  }
  const start = (segments + 1) * SIDES;
  for (let j = 0; j < SIDES; j++) {
    const next = (j + 1) % SIDES, last = segments * SIDES;
    indices.push(start, next, j, start + 1, last + j, last + next);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(indices); return geometry;
}

function cubic(p, t) {
  const u = 1 - t;
  return p[0].clone().multiplyScalar(u ** 3).addScaledVector(p[1], 3 * u * u * t)
    .addScaledVector(p[2], 3 * u * t * t).addScaledVector(p[3], t ** 3);
}
function tangent(p, t) {
  const u = 1 - t;
  const v = p[1].clone().sub(p[0]).multiplyScalar(3 * u * u)
    .addScaledVector(p[2].clone().sub(p[1]), 6 * u * t)
    .addScaledVector(p[3].clone().sub(p[2]), 3 * t * t);
  return v.lengthSq() > 1e-12 ? v.normalize() : p[3].clone().sub(p[0]).normalize();
}

function fillTube(geometry, segments, curve, initialX, initialTangent, radii, seam = null) {
  const attribute = geometry.getAttribute('position');
  let previous = initialTangent.clone().normalize(), x = initialX.clone().normalize(), y;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, center = cubic(curve, t), z = tangent(curve, t);
    x.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(previous, z));
    x.addScaledVector(z, -x.dot(z)).normalize(); y = new THREE.Vector3().crossVectors(z, x).normalize();
    const [width, depth] = radii(t);
    for (let j = 0; j < SIDES; j++) {
      const a = seam ? seam[j].angle : j / SIDES * Math.PI * 2, p = center.clone().addScaledVector(x, width * Math.cos(a)).addScaledVector(y, depth * Math.sin(a));
      if (seam && t < .2) {
        const blend = 1 - Math.min(1, t / .2), offset = seam[j].offset;
        p.addScaledVector(offset, blend * blend * (3 - 2 * blend));
      }
      attribute.setXYZ(i * SIDES + j, p.x, p.y, p.z);
    }
    previous = z;
  }
  attribute.setXYZ((segments + 1) * SIDES, ...curve[0].toArray());
  attribute.setXYZ((segments + 1) * SIDES + 1, ...curve[3].toArray());
  attribute.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingSphere();
  if (seam) {const normals = geometry.attributes.normal; for (let j = 0; j < SIDES; j++) normals.setXYZ(j, ...seam[j].normal.toArray()); normals.needsUpdate = true;}
  return {x, y, tangent: previous};
}

/** A local-metre arm. Add root beside wrist under the same parent.
 * update shoulder is in arm.root LOCAL coordinates; wrist may be anywhere in
 * the scene hierarchy and is converted through its actual matrixWorld.
 */
export function createArmRig({side = 'right', material, sleeveMaterial, identity = `arm/${side}`} = {}) {
  if (!['left', 'right'].includes(side)) throw new TypeError('side must be left or right');
  const ownsSkin = !material, ownsSleeve = !sleeveMaterial;
  material ??= new THREE.MeshStandardMaterial({color: 0xe6e4df, roughness: .9});
  sleeveMaterial ??= new THREE.MeshStandardMaterial({color: 0xbcc5c4, roughness: .95});
  const root = new THREE.Group(); root.name = identity;
  root.userData = {entityKey: identity, semantic: 'arm', projectable: true, side};
  const forearm = new THREE.Mesh(tube(24), material), upperarm = new THREE.Mesh(tube(18), sleeveMaterial);
  const meshes = [forearm, upperarm];
  meshes.forEach((mesh, i) => {
    mesh.name = `${identity}/${i ? 'sleeve-upperarm' : 'forearm'}`;
    mesh.userData = {entityKey: identity, partKey: mesh.name, semantic: i ? 'sleeve' : 'skin',
      semanticClass: 'arm', projectable: true, side};
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; root.add(mesh);
  });
  const joints = {shoulder: new THREE.Vector3(), elbow: new THREE.Vector3(), wrist: new THREE.Vector3()};
  const reach = {reachable: true, requestedDistance: 0, maximumReach: UPPER + LOWER,
    upperLength: UPPER, forearmLength: LOWER, shoulderCorrection: new THREE.Vector3()};
  const api = {root, meshes, forearm, upperarm, joints, reach,
    update({wrist, shoulder, elbowPosition, wristAttachment = null}) {
      if (!wrist?.isObject3D) throw new TypeError('wrist must be a Three.js Object3D');
      finiteVector(shoulder, 'shoulder');
      if (elbowPosition !== undefined) finiteVector(elbowPosition, 'elbowPosition');
      root.updateWorldMatrix(true, false); wrist.updateWorldMatrix(true, false);
      const relative = root.matrixWorld.clone().invert().multiply(wrist.matrixWorld);
      if (!relative.elements.every(Number.isFinite)) throw new TypeError('wrist transform must be finite');
      const wristPosition = new THREE.Vector3().setFromMatrixPosition(relative);
      const wristX = new THREE.Vector3(1, 0, 0).transformDirection(relative);
      const wristZ = new THREE.Vector3(0, 0, 1).transformDirection(relative);
      const requested = wristPosition.clone().sub(shoulder), requestedDistance = requested.length();
      const direction = requestedDistance > 1e-8 ? requested.clone().normalize() : new THREE.Vector3(0, 0, -1);
      // Keep the bone lengths and wrist attachment exact. For an unreachable
      // requested shoulder, report and apply a minimum shoulder translation.
      const distance = clamp(requestedDistance, .075, UPPER + LOWER - .005);
      const solvedShoulder = elbowPosition ? shoulder.clone() : wristPosition.clone().addScaledVector(direction, -distance);
      const along = (UPPER ** 2 - LOWER ** 2 + distance ** 2) / (2 * distance);
      const height = Math.sqrt(Math.max(0, UPPER ** 2 - along ** 2));
      let bend = new THREE.Vector3(side === 'right' ? .48 : -.48, -.9, .08);
      bend.addScaledVector(direction, -bend.dot(direction));
      if (bend.lengthSq() < 1e-8) bend = new THREE.Vector3(1, 0, 0).addScaledVector(direction, -direction.x);
      bend.normalize();
      const elbow = elbowPosition?.clone() ?? solvedShoulder.clone().addScaledVector(direction, along).addScaledVector(bend, height);
      joints.shoulder.copy(solvedShoulder); joints.elbow.copy(elbow); joints.wrist.copy(wristPosition);
      reach.requestedDistance = requestedDistance; reach.reachable = elbowPosition ? true : Math.abs(distance - requestedDistance) < 1e-7;
      reach.source = elbowPosition ? 'explicit-joints' : 'ik';
      reach.shoulderCorrection.copy(solvedShoulder).sub(shoulder);
      const towardsElbow = elbow.clone().sub(wristPosition).normalize(), towardsShoulder = solvedShoulder.clone().sub(elbow).normalize();
      const elbowTangent = towardsElbow.clone().add(towardsShoulder).normalize();
      // First ring is inside the hand's +Z wrist extension and shares its exact
      // X/Y plane. This overlap removes the wedge left by a straight cylinder.
      let seam = null;
      const wristBridge = wristPosition.clone().addScaledVector(wristZ, .014);
      if (wristAttachment) {
        if (wristAttachment.length !== SIDES) throw TypeError('Wrist attachment needs 16 points');
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(relative), wristY = new THREE.Vector3().crossVectors(wristZ, wristX).normalize();
        seam = wristAttachment.map(p => ({position: p.position.clone().applyMatrix4(relative), normal: p.normal.clone().applyNormalMatrix(normalMatrix)}));
        wristBridge.set(0, 0, 0); for (const point of seam) wristBridge.addScaledVector(point.position, 1 / SIDES);
        for (const point of seam) {const delta = point.position.clone().sub(wristBridge); point.angle = Math.atan2(delta.dot(wristY), delta.dot(wristX));
          point.offset = delta.addScaledVector(wristX, -.0278 * Math.cos(point.angle)).addScaledVector(wristY, -.0103 * Math.sin(point.angle));}
        seam.sort((a, b) => a.angle - b.angle);
      }
      const foreCurve = [wristBridge, wristBridge.clone().addScaledVector(wristZ, .060),
        elbow.clone().addScaledVector(elbowTangent, -.052), elbow];
      const frame = fillTube(forearm.geometry, 24, foreCurve, wristX, wristZ, t => {
        const s = t * t * (3 - 2 * t), bulge = Math.sin(Math.PI * t);
        return [.0278 + .0072 * s + .0035 * bulge, .0103 + .0222 * s + .0045 * bulge];
      }, seam);
      const upperCurve = [elbow, elbow.clone().addScaledVector(elbowTangent, .058),
        solvedShoulder.clone().addScaledVector(towardsShoulder, -.075), solvedShoulder];
      fillTube(upperarm.geometry, 18, upperCurve, frame.x, frame.tangent, t => {
        const s = t * t * (3 - 2 * t);
        return [.038 + .011 * s + .002 * Math.sin(Math.PI * t), .035 + .009 * s];
      });
      return api;
    },
    dispose() {
      forearm.geometry.dispose(); upperarm.geometry.dispose();
      if (ownsSkin) material.dispose(); if (ownsSleeve) sleeveMaterial.dispose();
    },
  };
  return api;
}
