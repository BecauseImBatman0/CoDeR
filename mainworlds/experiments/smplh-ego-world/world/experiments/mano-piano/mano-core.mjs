import * as THREE from 'three';

export function decodeMano(metadata, buffer) {
  if (metadata.schema !== 'codeworld.mano.v1' || metadata.vertices !== 778 || metadata.parents.length !== 16) throw Error('Invalid MANO asset');
  const arrays = {};
  for (const [name, entry] of Object.entries(metadata.arrays)) {
    const Type = entry.dtype === '<u4' ? Uint32Array : Float32Array;
    arrays[name] = new Type(buffer, entry.offset, entry.count);
    if (!arrays[name].every(Number.isFinite)) throw Error('Invalid MANO array: ' + name);
  }
  return {metadata, ...arrays};
}

export async function loadManoModels(manifestURL = new URL('./assets/manifest.json', import.meta.url)) {
  const get = async url => {const r = await fetch(url, {cache: 'no-store'}); if (!r.ok) throw Error(`MANO asset unavailable (${r.status})`); return r;};
  const manifest = await (await get(manifestURL)).json();
  const entries = await Promise.all(['left', 'right'].map(async side => {
    const url = new URL(manifest.models[side], manifestURL);
    const metadata = await (await get(url)).json();
    const buffer = await (await get(new URL(metadata.binary, url))).arrayBuffer();
    if (globalThis.crypto?.subtle) {
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), b => b.toString(16).padStart(2, '0')).join('');
      if (hash !== metadata.binarySha256) throw Error('MANO checksum mismatch: ' + side);
    }
    return [side, decodeMano(metadata, buffer)];
  }));
  return Object.fromEntries(entries);
}

export function axisAnglesToMatrices(pose) {
  if (pose.length !== 48 || !Array.from(pose).every(Number.isFinite)) throw TypeError('Expected 48 finite axis-angle values');
  return Array.from({length: 16}, (_, i) => {
    const axis = new THREE.Vector3(...pose.slice(i * 3, i * 3 + 3));
    const angle = axis.length();
    return angle < 1e-12 ? new THREE.Matrix4() : new THREE.Matrix4().makeRotationAxis(axis.divideScalar(angle), angle);
  });
}

/** Full MANO LBS: shape blend shapes, pose correctives and all 16 skin weights.
 * Rotations are absolute local MANO rotations (flat hand mean), not PCA values.
 */
export function createManoEvaluator(model) {
  const {metadata: meta, template, regressor, shapedirs, posedirs, weights} = model;
  const shaped = new Float64Array(template.length), joints = new Float64Array(48);
  const positions = new Float32Array(template.length), jointPositions = new Float32Array(48);
  const transforms = Array.from({length: 16}, () => new THREE.Matrix4());
  const skin = transforms.map(() => new THREE.Matrix4()), feature = new Float64Array(135);
  const basis = new THREE.Matrix4().set(...meta.basis[0], 0, ...meta.basis[1], 0, ...meta.basis[2], 0, 0, 0, 0, 1);
  const canonical = new THREE.Matrix4(), temp = new THREE.Matrix4();
  let shapeKey;
  return {
    positions, jointPositions, transforms, joints, shaped, basis,
    evaluate(rotations, betas = Array(10).fill(0), vertexIndices = null) {
      if (rotations.length !== 16 || rotations.some(r => !r?.isMatrix4 || !r.elements.every(Number.isFinite))) throw TypeError('Expected 16 rotation matrices');
      if (betas.length !== 10 || !Array.from(betas).every(Number.isFinite)) throw TypeError('Expected 10 shape coefficients');
      const key = Array.from(betas).join(',');
      if (key !== shapeKey) {
        for (let c = 0; c < shaped.length; c++) {
          let value = template[c];
          for (let b = 0; b < 10; b++) value += shapedirs[c * 10 + b] * betas[b];
          shaped[c] = value;
        }
        joints.fill(0);
        for (let j = 0; j < 16; j++) for (let v = 0; v < 778; v++) {
          const weight = regressor[j * 778 + v];
          for (let c = 0; c < 3; c++) joints[j * 3 + c] += weight * shaped[v * 3 + c];
        }
        shapeKey = key;
      }
      for (let j = 1; j < 16; j++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        feature[(j - 1) * 9 + r * 3 + c] = rotations[j].elements[c * 4 + r] - (r === c ? 1 : 0);
      }
      // Keep native transforms until every descendant has been evaluated.
      for (let j = 0; j < 16; j++) {
        const parent = meta.parents[j], offset = j * 3;
        transforms[j].copy(rotations[j]);
        transforms[j].setPosition(joints[offset] - (parent < 0 ? 0 : joints[parent * 3]),
          joints[offset + 1] - (parent < 0 ? 0 : joints[parent * 3 + 1]),
          joints[offset + 2] - (parent < 0 ? 0 : joints[parent * 3 + 2]));
        if (parent >= 0) transforms[j].premultiply(transforms[parent]);
        skin[j].copy(transforms[j]).multiply(temp.makeTranslation(-joints[offset], -joints[offset + 1], -joints[offset + 2]));
      }
      canonical.makeScale(meta.scale, meta.scale, meta.scale).multiply(basis).multiply(temp.makeTranslation(-joints[0], -joints[1], -joints[2]));
      for (let j = 0; j < 16; j++) {
        transforms[j].premultiply(canonical);
        skin[j].premultiply(canonical);
        jointPositions.set(transforms[j].elements.slice(12, 15), j * 3);
      }
      for (let index = 0; index < (vertexIndices?.length ?? 778); index++) {
        const v = vertexIndices ? vertexIndices[index] : index;
        const p = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          const index = v * 3 + c, start = index * 135;
          let value = shaped[index];
          for (let f = 0; f < 135; f++) value += posedirs[start + f] * feature[f];
          p[c] = value;
        }
        let x = 0, y = 0, z = 0;
        for (let j = 0; j < 16; j++) {
          const w = weights[v * 16 + j];
          if (!w) continue;
          const m = skin[j].elements;
          x += w * (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]);
          y += w * (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]);
          z += w * (m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]);
        }
        positions.set([x, y, z], v * 3);
      }
      return this;
    },
  };
}
