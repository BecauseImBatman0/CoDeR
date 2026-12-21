import * as THREE from 'three';
import {createManoEvaluator, axisAnglesToMatrices} from './mano-core.mjs';
import {FINGER_NAMES} from '../egocentric-lab/lib/hand-rig.mjs';

const CHAINS = [[13, 14, 15], [1, 2, 3], [4, 5, 6], [10, 11, 12], [7, 8, 9]];
const LIMITS = [[.45, 1.05, 1.15], [1.18, 1.48, .84], [1.18, 1.48, .84], [1.18, 1.48, .84], [1.18, 1.48, .84]];
const clamp = THREE.MathUtils.clamp;
function values(input, length) {
  if ((!Array.isArray(input) && !ArrayBuffer.isView(input)) || input.length !== length || !Array.from(input).every(Number.isFinite)) throw TypeError(`Expected ${length} finite values`);
  return Array.from(input);
}
function scalar(v) {if (!Number.isFinite(v)) throw TypeError('Expected finite value'); return v;}

export function createManoHandRig({model, side = model?.metadata.side, material, identity = `hand/${side}`} = {}) {
  if (!model || model.metadata.side !== side) throw Error('MANO handedness mismatch');
  const ownMaterial = !material;
  material ??= new THREE.MeshStandardMaterial({color: 0xe6e4df, roughness: .9});
  const root = new THREE.Group(); root.name = identity;
  root.userData = {entityKey: identity, side, projectable: true, semantic: 'hand', handModel: 'MANO'};
  const evaluator = createManoEvaluator(model), rotations = Array.from({length: 16}, () => new THREE.Matrix4());
  evaluator.evaluate(rotations);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(evaluator.positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(new THREE.BufferAttribute(model.faces, 1));
  const mesh = new THREE.Mesh(geometry, material); mesh.name = identity + '/mano-surface';
  mesh.userData = {entityKey: identity, partKey: mesh.name, semantic: 'skin', semanticClass: 'hand', semanticId: side === 'left' ? 201 : 202, projectable: true, side, handModel: 'MANO', sourceSha256: model.metadata.sourceSha256};
  mesh.frustumCulled = false; root.add(mesh);
  const edgeCounts = new Map();
  for (let i = 0; i < model.faces.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = model.faces[i + k], b = model.faces[i + (k + 1) % 3], key = [Math.min(a, b), Math.max(a, b)].join(',');
    edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
  }
  const wristIndices = [...new Set([...edgeCounts].filter(([, count]) => count === 1).flatMap(([edge]) => edge.split(',').map(Number)))];
  if (wristIndices.length !== 16) throw Error('Expected MANO 16-vertex wrist boundary');
  // Export the same 15 articulated joint transforms expected by the world.
  // The surface is CPU-skinned using all 16 weights, including pose correctives.
  const bones = Array.from({length: 16}, (_, j) => {
    const b = new THREE.Bone(); b.name = identity + '/mano-joint/' + j;
    b.matrixAutoUpdate = false; b.userData = {jointKey: b.name, projectable: true}; return b;
  });
  bones.forEach((b, j) => (model.metadata.parents[j] < 0 ? root : bones[model.metadata.parents[j]]).add(b));
  const fingers = FINGER_NAMES.map((name, i) => ({name, index: i, mesh, bones: CHAINS[i].map(j => bones[j]), flexion: [0, 0, 0]}));
  const state = {curl: [0, 0, 0, 0, 0], spread: [0, 0, 0, 0, 0], thumbOpposition: 0, angles: [null, null, null, null, null]};
  const basis = evaluator.basis, inverseBasis = basis.clone().transpose(), inverse = new THREE.Matrix4();
  const mirror = side === 'right' ? 1 : -1;
  const normal = new THREE.Vector3(0, 1, 0);
  const axes = CHAINS.map((chain, i) => chain.map((j, k) => {
    const from = new THREE.Vector3().fromArray(evaluator.jointPositions, j * 3);
    const to = k < 2 ? new THREE.Vector3().fromArray(evaluator.jointPositions, chain[k + 1] * 3) : new THREE.Vector3().fromArray(evaluator.positions, model.metadata.tips[i] * 3);
    return new THREE.Vector3().crossVectors(normal, to.sub(from).normalize()).normalize();
  }));
  let lastPose = '', betas = Array(10).fill(0);
  const tipEvaluator = createManoEvaluator(model), tipRotations = rotations.map(() => new THREE.Matrix4());
  function writeRotations(target, pose) {
    target[0].identity();
    CHAINS.forEach((chain, i) => chain.forEach((j, k) => {
      const r = new THREE.Matrix4().makeRotationAxis(axes[i][k], pose.joints[i][k]);
      if (k === 0) {
        r.premultiply(new THREE.Matrix4().makeRotationY(mirror * (pose.spread[i] - (i === 0 ? 1.15 * pose.thumbOpposition : 0))));
        if (i === 0) r.premultiply(new THREE.Matrix4().makeRotationZ(mirror * .45 * pose.thumbOpposition));
      }
      target[j].copy(inverseBasis).multiply(r).multiply(basis);
    }));
  }
  function refresh() {
    evaluator.evaluate(rotations, betas);
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals(); geometry.computeBoundingSphere();
    bones.forEach((b, j) => {
      const parent = model.metadata.parents[j];
      b.matrix.copy(evaluator.transforms[j]);
      if (parent >= 0) b.matrix.premultiply(inverse.copy(evaluator.transforms[parent]).invert());
      b.matrixWorldNeedsUpdate = true;
    });
    root.updateWorldMatrix(true, true);
  }
  function apply() {
    const key = JSON.stringify(state);
    if (key === lastPose) {root.updateWorldMatrix(true, true); return;}
    const joints = state.angles.map((angles, i) => angles ?? LIMITS[i].map(a => a * state.curl[i]));
    fingers.forEach((f, i) => {f.flexion = [...joints[i]];});
    writeRotations(rotations, {...state, joints});
    refresh(); lastPose = key;
  }
  const api = {
    root, mesh, meshes: [mesh], fingers, side, modelType: 'MANO', evaluator,
    // These tips are actual mesh vertices, not skeleton endpoints with a radius.
    fingertipContactOffset: 0,
    sampleTips(pose) {
      writeRotations(tipRotations, pose);
      tipEvaluator.evaluate(tipRotations, betas, model.metadata.tips);
      return model.metadata.tips.map(v => new THREE.Vector3().fromArray(tipEvaluator.positions, v * 3));
    },
    setJointPose(pose) {
      const joints = values(pose.joints.flat(), 15);
      const spread = values(pose.spread, 5), opposition = scalar(pose.thumbOpposition);
      state.angles = Array.from({length: 5}, (_, i) => joints.slice(i * 3, i * 3 + 3));
      state.spread = spread; state.thumbOpposition = opposition;
      apply(); return api;
    },
    setPose(pose = {}) {
      const curl = pose.curl === undefined ? null : values(pose.curl, 5).map(v => clamp(v, 0, 1));
      const spread = pose.spread === undefined ? null : values(pose.spread, 5).map(v => clamp(v, -.65, .65));
      const opposition = pose.thumbOpposition === undefined ? null : clamp(scalar(pose.thumbOpposition), 0, 1);
      if (curl) {state.curl = curl; state.angles.fill(null);}
      if (spread) state.spread = spread;
      if (opposition !== null) state.thumbOpposition = opposition;
      apply(); return api;
    },
    setFingerPose(finger, pose = {}) {
      const i = typeof finger === 'string' ? FINGER_NAMES.indexOf(finger) : finger;
      if (!Number.isInteger(i) || i < 0 || i > 4) throw TypeError('Unknown finger');
      const curl = pose.curl === undefined ? null : clamp(scalar(pose.curl), 0, 1);
      const spread = pose.spread === undefined ? null : clamp(scalar(pose.spread), -.65, .65);
      const angles = pose.joints === undefined ? null : values(pose.joints, 3).map((v, j) => clamp(v, 0, LIMITS[i][j]));
      if (curl !== null) {state.curl[i] = curl; state.angles[i] = null;}
      if (spread !== null) state.spread[i] = spread;
      if (angles) state.angles[i] = angles;
      apply(); return api;
    },
    setManoPose(pose, shape = betas) {
      const matrices = axisAnglesToMatrices(pose), coefficients = values(shape, 10);
      matrices.forEach((r, j) => rotations[j].copy(r)); betas = coefficients;
      lastPose = ''; refresh(); return api;
    },
    getPose() {return {curl: [...state.curl], spread: [...state.spread], thumbOpposition: state.thumbOpposition, joints: fingers.map(f => [...f.flexion])};},
    getTipPositions({space = 'world'} = {}) {
      if (!['world', 'local'].includes(space)) throw TypeError('Unknown coordinate space');
      root.updateWorldMatrix(true, true);
      return model.metadata.tips.map(v => {
        const p = new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, v);
        return space === 'local' ? p : p.applyMatrix4(root.matrixWorld);
      });
    },
    getWristAttachment() {
      return wristIndices.map(i => ({position: new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, i),
        normal: new THREE.Vector3().fromBufferAttribute(geometry.attributes.normal, i)}));
    },
    dispose() {geometry.dispose(); if (ownMaterial) material.dispose();},
  };
  apply(); return api;
}
