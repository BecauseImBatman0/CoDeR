import * as THREE from 'three';
const BRIDGE_RINGS = 5;

export function decodeSmplhArm(metadata, buffer) {
  if (metadata.schema !== 'codeworld.smplh-arm.v1' || metadata.sourceJointCount !== 52) throw Error('Invalid SMPL+H arm asset');
  const model = {metadata};
  for (const [name, a] of Object.entries(metadata.arrays)) {
    model[name] = new (a.dtype === '<u4' ? Uint32Array : Float32Array)(buffer, a.offset, a.count);
    if (!model[name].every(Number.isFinite)) throw Error('Invalid SMPL+H array: ' + name);
  }
  return model;
}
export async function loadSmplhArms(base = new URL('./assets/manifest.json', import.meta.url)) {
  const get = async u => {const r = await fetch(u, {cache: 'no-store'}); if (!r.ok) throw Error(`Failed to load SMPL+H (${r.status})`); return r;};
  const manifest = await (await get(base)).json();
  return Object.fromEntries(await Promise.all(Object.entries(manifest.models).map(async ([side, file]) => {
    const url = new URL(file, base), meta = await (await get(url)).json();
    const data = await (await get(new URL(meta.binary, url))).arrayBuffer();
    if (globalThis.crypto?.subtle) {
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), b => b.toString(16).padStart(2, '0')).join('');
      if (hash !== meta.binarySha256) throw Error('SMPL+H checksum mismatch');
    }
    return [side, decodeSmplhArm(meta, data)];
  })));
}

/** Exact cropped SMPL+H LBS at zero shape, with original pose correctives.
 * Arm ancestors with identical skin transforms have their weights summed.
 * Optional axial scaling retargets the original bones onto the scene's IK.
 */
export function createSmplhArmEvaluator(model) {
  const joints = model.metadata.joints.map(a => new THREE.Vector3(...a));
  const directions = [joints[1].clone().sub(joints[0]).normalize(), joints[2].clone().sub(joints[1]).normalize(), joints[2].clone().sub(joints[1]).normalize()];
  const positions = new Float32Array(model.template.length), skin = joints.map(() => new THREE.Matrix4());
  const feature = new Float64Array(27);
  return {positions, joints,
    evaluate(globalRotations, targetJoints, axialScales = [1, 1, 1], radialScales = [1, 1, 1]) {
      const local = [new THREE.Matrix4(), globalRotations[0].clone().invert().multiply(globalRotations[1]), globalRotations[1].clone().invert().multiply(globalRotations[2])];
      for (let j = 0; j < 3; j++) {
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) feature[j * 9 + r * 3 + c] = local[j].elements[c * 4 + r] - +(r === c);
        const d = directions[j].toArray(), stretch = new THREE.Matrix4();
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) stretch.elements[c * 4 + r] = +(r === c) * radialScales[j] + (axialScales[j] - radialScales[j]) * d[r] * d[c];
        skin[j].copy(globalRotations[j]).multiply(stretch).multiply(new THREE.Matrix4().makeTranslation(...joints[j].clone().negate().toArray()));
        skin[j].elements[12] += targetJoints[j].x; skin[j].elements[13] += targetJoints[j].y; skin[j].elements[14] += targetJoints[j].z;
      }
      for (let v = 0; v < model.metadata.vertices; v++) {
        const p = [0, 0, 0];
        for (let c = 0; c < 3; c++) {
          const index = v * 3 + c; p[c] = model.template[index];
          for (let f = 0; f < 27; f++) p[c] += model.posedirs[index * 27 + f] * feature[f];
        }
        let x = 0, y = 0, z = 0;
        for (let j = 0; j < 3; j++) {
          const w = model.weights[v * 3 + j], m = skin[j].elements;
          x += w * (m[0]*p[0]+m[4]*p[1]+m[8]*p[2]+m[12]);
          y += w * (m[1]*p[0]+m[5]*p[1]+m[9]*p[2]+m[13]);
          z += w * (m[2]*p[0]+m[6]*p[1]+m[10]*p[2]+m[14]);
        }
        positions.set([x, y, z], v * 3);
      }
      return positions;
    },
  };
}

function frame(direction, dorsal) {
  const z = direction.clone().normalize(), y = dorsal.clone().addScaledVector(z, -dorsal.dot(z));
  if (y.lengthSq() < 1e-8) y.set(0, 0, 1).addScaledVector(z, -z.z);
  y.normalize(); const x = new THREE.Vector3().crossVectors(y, z).normalize();
  return new THREE.Matrix4().makeBasis(x, y, z);
}

export function createSmplhArmRig({model, side = model?.metadata.side, material, identity = `arm/${side}`} = {}) {
  if (model?.metadata.side !== side) throw Error('SMPL+H handedness mismatch');
  const ownsMaterial = !material;
  material ??= new THREE.MeshStandardMaterial({color: 0xe6e4df, roughness: .9});
  const root = new THREE.Group(); root.name = identity;
  root.userData = {entityKey: identity, semantic: 'arm', projectable: true, side, armModel: 'SMPL+H'};
  const evaluator = createSmplhArmEvaluator(model), count = model.metadata.vertices;
  // Original arm surface plus a curved transition with matching hand tangents.
  const capIndex = count + 16 * BRIDGE_RINGS;
  const positions = new Float32Array((capIndex + 1) * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  const mesh = new THREE.Mesh(geometry, material); mesh.name = identity + '/smplh-surface'; mesh.frustumCulled = false;
  mesh.userData = {entityKey: identity, partKey: mesh.name, semantic: 'skin', semanticClass: 'arm', projectable: true, side,
    armModel: 'SMPL+H', sourceSha256: model.metadata.sourceSha256, originalVertices: count, originalTriangles: model.faces.length / 3};
  root.add(mesh);
  const basis = new THREE.Matrix4().set(...model.metadata.wristBasis[0], 0, ...model.metadata.wristBasis[1], 0, ...model.metadata.wristBasis[2], 0, 0, 0, 0, 1);
  const dorsalNative = new THREE.Vector3(...model.metadata.wristBasis[1]);
  const native = evaluator.joints;
  const nativeFrames = [frame(native[1].clone().sub(native[0]), dorsalNative).invert(), frame(native[2].clone().sub(native[1]), dorsalNative).invert()];
  const joints = {shoulder: new THREE.Vector3(), elbow: new THREE.Vector3(), wrist: new THREE.Vector3()};
  const reach = {reachable: true, upperLength: .30, forearmLength: .27, shoulderCorrection: new THREE.Vector3(), source: 'SMPL+H/IK'};
  let connected = false, rimCorrespondence, sourceRim, seamOrder;
  const api = {root, mesh, meshes: [mesh], forearm: mesh, upperarm: mesh, joints, reach, modelType: 'SMPL+H', evaluator,
    seamIndices: Array.from({length: 16}, (_, i) => count + i),
    update({wrist, shoulder, elbowPosition, wristAttachment}) {
      if (wristAttachment?.length !== 16) throw Error('SMPL+H needs the MANO wrist rim');
      root.updateWorldMatrix(true, false); wrist.updateWorldMatrix(true, false);
      const relative = root.matrixWorld.clone().invert().multiply(wrist.matrixWorld);
      joints.shoulder.copy(shoulder); joints.elbow.copy(elbowPosition); joints.wrist.setFromMatrixPosition(relative);
      const dorsal = new THREE.Vector3(0, 1, 0).transformDirection(relative);
      const upper = joints.elbow.clone().sub(joints.shoulder), lower = joints.wrist.clone().sub(joints.elbow);
      const rotations = [frame(upper, dorsal).multiply(nativeFrames[0]), frame(lower, dorsal).multiply(nativeFrames[1]), new THREE.Matrix4().extractRotation(relative).multiply(basis)];
      const targets = [joints.shoulder, joints.elbow, joints.wrist];
      reach.upperLength = upper.length(); reach.forearmLength = lower.length();
      positions.set(evaluator.evaluate(rotations, targets, [upper.length()/native[1].distanceTo(native[0]), lower.length()/native[2].distanceTo(native[1]), 1], [1.18, 1.12, 1.12]));
      for (let i = 0; i < 16; i++) positions.set(wristAttachment[i].position.clone().applyMatrix4(relative).toArray(), (count + i) * 3);
      if (!rimCorrespondence) {
        // Follow actual boundary edges, never a projection of the posed arm:
        // a bent wrist can reorder projected angles and leave missing faces.
        sourceRim = [...model.metadata.wristBoundary];
        const directedEdge = (a,b) => {
          for(let i=0;i<model.faces.length;i+=3)for(let k=0;k<3;k++)if(model.faces[i+k]===a&&model.faces[i+(k+1)%3]===b)return true;
          return false;
        };
        if(!directedEdge(sourceRim[0],sourceRim[1]))sourceRim.reverse();
        const nativePoints = sourceRim.map(i=>new THREE.Vector3().fromArray(model.template,i*3).sub(native[2]).applyMatrix4(basis));
        const center = nativePoints.reduce((sum,p)=>sum.add(p),new THREE.Vector3()).multiplyScalar(1/nativePoints.length);
        const nativeAngle = i=>{const p=new THREE.Vector3().fromArray(model.template,i*3).sub(native[2]).applyMatrix4(basis).sub(center);return Math.atan2(p.y,p.x);};
        const handCenter=wristAttachment.reduce((sum,p)=>sum.add(p.position),new THREE.Vector3()).multiplyScalar(1/16);
        const handAngle=i=>{const p=wristAttachment[i-count].position.clone().sub(handCenter);return Math.atan2(p.y,p.x);};
        const area=nativePoints.reduce((sum,p,i)=>{const q=nativePoints[(i+1)%nativePoints.length];return sum+p.x*q.y-p.y*q.x;},0);
        seamOrder=[...api.seamIndices].sort((a,b)=>Math.sign(area)*(handAngle(a)-handAngle(b)));
        const distance=a=>Math.abs(Math.atan2(Math.sin(a),Math.cos(a)));
        const start=sourceRim.reduce((best,vertex,i)=>distance(nativeAngle(vertex)-handAngle(seamOrder[0]))<distance(nativeAngle(sourceRim[best])-handAngle(seamOrder[0]))?i:best,0);
        sourceRim=[...sourceRim.slice(start),...sourceRim.slice(0,start)];
        rimCorrespondence=Array(16);
        seamOrder.forEach((vertex,i)=>{const t=i/16*sourceRim.length,k=Math.floor(t);rimCorrespondence[vertex-count]={a:sourceRim[k],b:sourceRim[(k+1)%sourceRim.length],t:t-k};});
      }
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(relative);
      const wristDirection = new THREE.Vector3(0, 0, 1).transformDirection(relative);
      for (let i = 0; i < 16; i++) {
        const link = rimCorrespondence[i], start = new THREE.Vector3().fromArray(positions, (count+i)*3);
        const end = new THREE.Vector3().fromArray(positions, link.a*3).lerp(new THREE.Vector3().fromArray(positions, link.b*3), link.t);
        const normal = wristAttachment[i].normal.clone().applyNormalMatrix(normalMatrix);
        const distance = start.distanceTo(end);
        const t0 = wristDirection.clone().addScaledVector(normal, -wristDirection.dot(normal)).normalize().multiplyScalar(distance);
        const t1 = lower.clone().negate().normalize().multiplyScalar(distance);
        for (let r = 1; r < BRIDGE_RINGS; r++) {
          const t = r / BRIDGE_RINGS, t2=t*t, t3=t2*t;
          const p = start.clone().multiplyScalar(2*t3-3*t2+1).addScaledVector(t0,t3-2*t2+t)
            .addScaledVector(end,-2*t3+3*t2).addScaledVector(t1,t3-t2);
          positions.set(p.toArray(), (count+r*16+i)*3);
        }
      }
      const shoulderCenter = new THREE.Vector3();
      for (const i of model.metadata.shoulderBoundary) shoulderCenter.addScaledVector(new THREE.Vector3().fromArray(positions, i * 3), 1 / model.metadata.shoulderBoundary.length);
      positions.set(shoulderCenter.toArray(), capIndex * 3);
      if (!connected) {
        const a = sourceRim, seam = seamOrder;
        const b = seam.map(i => i + (BRIDGE_RINGS-1)*16);
        const indices = [...model.faces];
        const triangle = (i,j,k) => indices.push(i,j,k);
        for (let r = 0; r < BRIDGE_RINGS-1; r++) for (let i = 0; i < 16; i++) {
          const a = seam[i]+r*16, b = seam[(i+1)%16]+r*16;
          triangle(a,b,a+16); triangle(b,b+16,a+16);
        }
        let i = 0, j = 0;
        while (i < a.length || j < b.length) {
          const nextA = i < a.length ? (i+1)/a.length : Infinity;
          const nextB = j < b.length ? (j+1)/b.length : Infinity;
          if (nextA < nextB) {triangle(a[(i+1)%a.length], a[i%a.length], b[j%b.length]); i++;}
          else {triangle(a[i%a.length], b[j%b.length], b[(j+1)%b.length]); j++;}
        }
        const cap = [...model.metadata.shoulderBoundary];
        let forward=false;
        for(let i=0;i<model.faces.length;i+=3)for(let k=0;k<3;k++)if(model.faces[i+k]===cap[0]&&model.faces[i+(k+1)%3]===cap[1])forward=true;
        if(!forward)cap.reverse();
        for (let i = 0; i < cap.length; i++) indices.push(capIndex, cap[(i+1)%cap.length], cap[i]);
        geometry.setIndex(indices); connected = true;
      }
      geometry.attributes.position.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingSphere();
      for (let i = 0; i < 16; i++) geometry.attributes.normal.setXYZ(count+i, ...wristAttachment[i].normal.clone().applyNormalMatrix(normalMatrix).toArray());
      geometry.attributes.normal.needsUpdate = true;
      return api;
    },
    dispose() {geometry.dispose(); if (ownsMaterial) material.dispose();},
  };
  return api;
}
