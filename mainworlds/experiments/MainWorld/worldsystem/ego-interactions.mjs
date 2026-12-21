import * as THREE from 'three';
import {EGO_STATIONS} from './ego-stations.mjs';
import {buildEgoProps, solveEgoArm} from './ego-primitives.mjs';
import {loadHandAndArmModels, createManoHandRig, createSmplhArmRig} from '../../smplh-ego-world/shared/smplh-resources.mjs';
import {sampleScene, smooth} from '../../smplh-ego-world/shared/ego-motion.mjs';
import {InteractionSpace} from '../../smplh-ego-world/world/experiments/egocentric-lab/lib/interaction-space.mjs';
import {CONTACT_POSES} from '../../smplh-ego-world/shared/ego-contact-poses.mjs';
import {INDEX_SCORE} from '../../smplh-ego-world/world/experiments/piano-single-index/single-index.mjs';
import {parsePianoScore, PIANO_PERFORMANCE} from '../../smplh-ego-world/world/experiments/egocentric-lab/lib/piano-score.mjs';
import {PianoAudio} from '../../smplh-ego-world/world/experiments/egocentric-lab/lib/piano-audio.mjs';

const V = array => new THREE.Vector3().fromArray(array);
const assetURL = name => new URL('../../smplh-ego-world/world/experiments/' + name, import.meta.url);
const visible = mesh => { for (let node = mesh; node; node = node.parent) if (!node.visible) return false; return true; };

export class EgoInteractions {
  constructor(scene) {
    this.root = new THREE.Group(); this.root.name = 'mainworld/ego'; scene.add(this.root);
    this.stations = new Map(); this.active = null; this.ready = false; this.playing = false; this.time = 0;
    this.body = new THREE.Matrix4(); this.bodyRotation = new THREE.Quaternion(); this.release = null; this.doorVelocity = 0;
    this.theme = 'white'; this.pianoMode = 'single-index'; this.meshes = []; this.colliders = [];
    for (const spec of EGO_STATIONS) {
      const root = new THREE.Group(); root.name = `ego/${spec.id}`; root.position.fromArray(spec.position); this.root.add(root);
      const station = {...spec, root}; this.stations.set(spec.id, station);
      if (spec.id !== 'piano') Object.assign(station, buildEgoProps(spec.id, root));
      const pad = new THREE.Mesh(new THREE.BoxGeometry(spec.id === 'piano' ? 5.2 : 4, .025, 4.5), new THREE.MeshStandardMaterial({color: '#e4e7e3', roughness: .92}));
      pad.position.set(0, -.015, -.65); pad.name = 'platform'; root.add(pad);
      if (station.object) {
        const initial = sampleScene(spec.id, 0).object;
        station.object.position.fromArray(initial.position); station.object.quaternion.fromArray(initial.quaternion);
        if (spec.id === 'phone-pickup') station.object.visible = false;
      }
      this.registerTree(root, spec.id === 'piano' ? 'piano-ground' : spec.id);
    }
    this.updateColliders();
  }
  registerTree(root, prefix) {
    let index = 0;
    root.traverse(mesh => {
      if (!mesh.isMesh || mesh.userData.mainworldKey) return;
      mesh.userData.mainworldKey = `ego/${prefix}/${index++}/${mesh.name || 'surface'}`;
      mesh.userData.projectable = true;
      mesh.userData.egoWhiteMaterial = mesh.material;
      mesh.castShadow = false; mesh.receiveShadow = false;
      this.meshes.push(mesh);
    });
  }
  async initialize() {
    const [models, response] = await Promise.all([loadHandAndArmModels(), fetch(assetURL('egocentric-lab/music/symphony9.json'))]);
    if (!response.ok) throw new Error('Failed to load piano score');
    this.score = await response.json();
    this.handRoot = new THREE.Group(); this.handRoot.name = 'ego/traveler'; this.root.add(this.handRoot);
    const material = new THREE.MeshStandardMaterial({color: '#e4e7e3', roughness: .92});
    this.hands = ['left', 'right'].map(side => createManoHandRig({model: models.hands[side], side, material}));
    this.arms = ['left', 'right'].map(side => createSmplhArmRig({model: models.arms[side], side, material}));
    for (const rig of [...this.hands, ...this.arms]) this.handRoot.add(rig.root);
    this.registerTree(this.handRoot, 'traveler'); this.handRoot.visible = false;
    const station = this.stations.get('piano');
    this.piano = new InteractionSpace(station.root, {pianoScore: this.score});
    this.piano.pianoHandFactory = options => createManoHandRig({...options, model: models.hands[options.side]});
    this.piano.pianoArmFactory = options => createSmplhArmRig({...options, model: models.arms[options.side]});
    this.piano.setScene('piano-index'); this.piano.handGroup.visible = false;
    this.piano.keys.forEach(key => key.pivot.rotation.x = 0);
    this.registerTree(this.piano.anchor, 'piano');
    this.audio = {
      'single-index': new PianoAudio(INDEX_SCORE, assetURL('piano-single-index/index.wav')),
      'two-hands': new PianoAudio(this.score, assetURL('egocentric-lab/music/symphony9.wav')),
    };
    // Initialize arm topology without displaying hands in the free world.
    this.active = 'hands-raise'; this.body.makeTranslation(57, 0, 43); this.seek(0); this.active = null; this.handRoot.visible = false;
    this.ready = true; this.setTheme(this.theme); this.updateColliders();
    return this;
  }
  setTraveler(actor) {
    this.actor = actor;
    this.bodyRotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), actor.yaw);
    this.body.compose(V(actor.position), this.bodyRotation, new THREE.Vector3(1, 1, 1));
  }
  bodyPoint(point, parent = this.handRoot) {
    return parent.worldToLocal(V(point).applyMatrix4(this.body));
  }
  shoulder(i, parent = this.handRoot) {
    if (this.active === 'piano') return this.bodyPoint([i ? .22 : -.22, 1.20, -.10], parent);
    if (this.active === 'steering-wheel') return this.bodyPoint([i ? .19 : -.19, 1.24, -.08], parent);
    const local = this.current?.shoulders?.[i] ?? [i ? .19 : -.19, this.active === 'piano' ? 1.20 : 1.34, .09];
    if(this.active==='phone-pickup'&&i===1&&this.phoneFrame)return parent.worldToLocal(V(local).applyMatrix4(this.phoneFrame));
    // Only the authored small torso lean is retained; door camera/body travel is discarded.
    return this.bodyPoint(this.active === 'door-push' ? [i ? .19 : -.19, 1.34, .09] : local, parent);
  }
  nearby(position, yaw = this.actor?.yaw ?? 0) {
    let nearest = null, distance = Infinity;
    for (const station of this.stations.values()) {
      const delta = V(station.position).sub(V(position));
      if (Math.abs(delta.y) > .35) continue;
      const local = V(position).sub(V(station.position));
      const d = Math.hypot(local.x, local.z);
      // Actions start at arm's reach, on the accessible front side of the prop.
      const portable = ['phone-pickup', 'hands-raise'].includes(station.id);
      if (d > (portable ? .9 : .55) || (!portable && local.z < -.10)) continue;
      if (!portable && Math.cos(yaw) < .45) continue;
      if (!portable) {
        const body = new THREE.Matrix4().compose(V(position), new THREE.Quaternion().setFromAxisAngle(V([0,1,0]), yaw), V([1,1,1]));
        let target, shoulder;
        if (station.id === 'door-push') {
          target = V(CONTACT_POSES.door.wrist).applyQuaternion(station.object.quaternion).add(station.object.position);
          shoulder = [.19,1.34,.09];
        } else if (station.id === 'bottle-pickup') {
          const reference = sampleScene(station.id, 3.7); target = V(reference.hands[1].position); shoulder = reference.shoulders[1];
        } else if (station.id === 'steering-wheel') {
          target = V(sampleScene(station.id, 0).hands[1].position); shoulder = [.19,1.24,-.08];
        } else { target = V([.22,.933,-.075]); shoulder = [.22,1.20,-.10]; }
        if (target.add(V(station.position)).distanceTo(V(shoulder).applyMatrix4(body)) > .575) continue;
      }
      if (d < distance) { nearest = station; distance = d; }
    }
    return nearest;
  }
  enter(id) {
    if (!this.ready) throw new Error('Hand assets are still loading');
    if (!this.stations.has(id)) throw new Error('Unknown interaction');
    this.exit(); this.active = id; this.playing = true; this.release = null; this.carryFrame = null;
    if (id === 'door-push') this.doorVelocity = 0;
    this.handRoot.visible = id !== 'piano'; this.piano.handGroup.visible = id === 'piano';
    if (id === 'phone-pickup') this.stations.get(id).object.visible = true;
    this.seek(0); return this.getState();
  }
  releaseHands(reason = 'Releasing hands') {
    if (!this.active || this.release) return;
    this.stopAudio(); this.playing = false;
    const hands = this.active === 'piano' ? this.piano.hands : this.hands;
    const inverse = this.body.clone().invert();
    this.release = {time: 0, reason, hands: hands.map(hand => ({
      position: hand.root.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse),
      quaternion: this.bodyRotation.clone().invert().multiply(hand.root.getWorldQuaternion(new THREE.Quaternion())),
    }))};
    if (this.active === 'phone-pickup' || (this.active === 'bottle-pickup' && this.carryFrame)) {
      const object = this.stations.get(this.active).object;
      object.updateWorldMatrix(true, false);
      this.release.grip = hands[1].root.matrixWorld.clone().invert().multiply(object.matrixWorld);
    }
    if (this.active === 'piano') this.piano.keys.forEach(key => key.pivot.rotation.x = 0);
    this.current.contact = false;
  }
  exit() {
    if (!this.active) return;
    const id = this.active, station = this.stations.get(id);
    this.stopAudio(); this.playing = false;
    if (id === 'bottle-pickup' || id === 'phone-pickup') {
      const initial = sampleScene(id, 0).object;
      station.object.position.fromArray(initial.position); station.object.quaternion.fromArray(initial.quaternion);
      if (id === 'phone-pickup') station.object.visible = false;
    }
    if (id === 'piano') { this.piano.handGroup.visible = false; this.piano.keys.forEach(key => key.pivot.rotation.x = 0); }
    this.handRoot.visible = false; this.active = null; this.time = 0; this.current = null; this.release = null; this.updateColliders();
  }
  get duration() { return this.active === 'piano' ? (this.pianoMode === 'single-index' ? INDEX_SCORE : this.score).durationSeconds : this.stations.get(this.active)?.duration ?? 0; }
  seek(seconds) {
    if (!this.active) return;
    if (!Number.isFinite(seconds)) throw new Error('Invalid action time');
    this.time = THREE.MathUtils.clamp(seconds, 0, this.duration);
    this.poseHands();
  }
  poseHands() {
    if (!this.active) return;
    const station = this.stations.get(this.active), id = this.active;
    this.root.updateMatrixWorld(true);
    if (this.release) { this.poseRelease(); return; }
    if (id === 'piano') {
      this.current = this.piano.update(this.time / this.duration);
      this.current.phase = this.piano.state.phase;
      const hands = this.piano.hands, parent = this.piano.handGroup;
      if (this.time < .45) {
        const rest = sampleScene('hands-raise', 0).hands, amount = smooth(this.time / .45);
        hands.forEach((hand, i) => {
          hand.root.position.lerp(this.bodyPoint(rest[i].position, parent), 1 - amount);
          hand.root.quaternion.slerp(this.bodyRotation.clone().multiply(new THREE.Quaternion().fromArray(rest[i].quaternion)), 1 - amount);
        });
        this.current.attachment = {contacts: []}; this.piano.keys.forEach(key => key.pivot.rotation.x = 0);
      }
      const unreachable = hands.some((hand, i) => hand.root.visible && hand.root.position.distanceTo(this.shoulder(i, parent)) > .585);
      if (unreachable) this.releaseHands('Moved away from keys · releasing hands');
      this.current.arms = hands.map((hand, i) => solveEgoArm(id, this.current, hand, this.piano.armRigs[i], this.shoulder(i, parent), hand.side));
    } else {
      const current = this.current = sampleScene(id, id==='phone-pickup'?4.8:this.time);
      if(id==='phone-pickup')current.phase=this.time<.65?'Raising phone into view':'Holding phone along view';
      this.handRoot.position.fromArray(station.position); this.handRoot.updateMatrixWorld(true);
      const rest = sampleScene('hands-raise', 0).hands;
      let frame = station.root.matrixWorld.clone();
      if (id === 'phone-pickup' || id === 'hands-raise') frame.copy(this.body);
      if(id==='phone-pickup'){
        const pose=this.actor.camera(),eye=V(pose.position),target=V(pose.target),direction=target.clone().sub(eye).normalize();
        const orientation=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(eye,target,new THREE.Vector3(0,1,0)));
        const center=eye.clone().addScaledVector(direction,.48).addScaledVector(new THREE.Vector3(0,1,0).applyQuaternion(orientation),-.045-.65*(1-smooth(this.time/.65)));
        const origin=center.sub(V(current.object.position).applyQuaternion(orientation));
        frame.compose(origin,orientation,new THREE.Vector3(1,1,1));this.phoneFrame=frame.clone();
      }
      if (id === 'bottle-pickup' && this.time >= 3.7) {
        // Capture the grasp frame once, so carrying never jumps to an authored origin.
        this.carryFrame ??= this.body.clone().invert().multiply(station.root.matrixWorld);
        frame.copy(this.body).multiply(this.carryFrame);
      }
      const localFrame = this.handRoot.matrixWorld.clone().invert().multiply(frame);
      const rotation = new THREE.Quaternion().setFromRotationMatrix(localFrame);
      if (id === 'door-push') {
        const angle = station.object.rotation.y;
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        const wrist = V(CONTACT_POSES.door.wrist).applyQuaternion(q).add(station.object.position);
        const reach = smooth(this.time / .45), release = smooth((this.time - 2.1) / .45);
        const hand = current.hands[1], idle = this.bodyPoint(rest[1].position);
        hand.position = idle.clone().lerp(wrist, reach * (1 - release)).toArray();
        const palm = new THREE.Quaternion().fromArray(sampleScene('door-push', 2.6).hands[1].quaternion);
        hand.quaternion = this.bodyRotation.clone().multiply(new THREE.Quaternion().fromArray(rest[1].quaternion)).slerp(q.multiply(palm), reach * (1 - release)).toArray();
        current.contact = this.time >= .45 && this.time < 2.1;
        current.phase = this.time < .45 ? 'Reaching for door panel' : current.contact ? 'Pushing door · walk freely' : 'Releasing and lowering arm';
        current.object = {position: station.object.position.toArray(), quaternion: station.object.quaternion.toArray(), angle};
      } else {
        station.object.position.copy(V(current.object.position).applyMatrix4(localFrame));
        station.object.quaternion.copy(rotation).multiply(new THREE.Quaternion().fromArray(current.object.quaternion));
      }
      current.arms = this.hands.map((hand, i) => {
        const state = current.hands[i], isIdle = i === 0 && !['hands-raise', 'steering-wheel'].includes(id);
        if (isIdle) {
          hand.root.position.copy(this.bodyPoint(rest[i].position));
          hand.root.quaternion.copy(this.bodyRotation).multiply(new THREE.Quaternion().fromArray(rest[i].quaternion));
        } else {
          hand.root.position.copy(V(state.position).applyMatrix4(id === 'door-push' ? new THREE.Matrix4() : localFrame));
          hand.root.quaternion.copy(id === 'door-push' ? new THREE.Quaternion() : rotation).multiply(new THREE.Quaternion().fromArray(state.quaternion));
          // Reach begins at the traveler's actual resting hand, not the station origin.
          if (id === 'bottle-pickup' && this.time < 2.8) {
            const sourceRest = V(rest[i].position).applyMatrix4(localFrame);
            hand.root.position.add(this.bodyPoint(rest[i].position).sub(sourceRest).multiplyScalar(1 - smooth(this.time / 2.8)));
          }
          if (id === 'steering-wheel') {
            const amount = smooth(this.time / .5);
            hand.root.position.lerp(this.bodyPoint(rest[i].position), 1 - amount);
            hand.root.quaternion.slerp(this.bodyRotation.clone().multiply(new THREE.Quaternion().fromArray(rest[i].quaternion)), 1 - amount);
          }
        }
        if (state.pose.joints) hand.setJointPose(state.pose); else hand.setPose(state.pose);
        const shoulder = this.shoulder(i);
        if (!isIdle && (id !== 'bottle-pickup' || this.time >= 2.8) && (id !== 'steering-wheel' || this.time >= .5) && hand.root.position.distanceTo(shoulder) > .585 && !['phone-pickup', 'hands-raise'].includes(id) && !this.carryFrame) this.releaseHands('Out of reach · releasing hands');
        const before = hand.root.position.clone();
        const result = solveEgoArm(id, current, hand, this.arms[i], shoulder, hand.side);
        if (i === 1 && (id === 'phone-pickup' || this.carryFrame)) station.object.position.add(hand.root.position.clone().sub(before));
        return result;
      });
    }
    this.root.updateMatrixWorld(true);
  }
  poseRelease() {
    const parent = this.active === 'piano' ? this.piano.handGroup : this.handRoot;
    const hands = this.active === 'piano' ? this.piano.hands : this.hands;
    const arms = this.active === 'piano' ? this.piano.armRigs : this.arms;
    const rest = sampleScene('hands-raise', 0).hands, amount = smooth(this.release.time / .32);
    this.current.phase = this.release.reason;
    this.current.arms = hands.map((hand, i) => {
      hand.root.position.copy(this.bodyPoint(this.release.hands[i].position.clone().lerp(V(rest[i].position), amount).toArray(), parent));
      const q = this.release.hands[i].quaternion.clone().slerp(new THREE.Quaternion().fromArray(rest[i].quaternion), amount);
      hand.root.quaternion.copy(parent.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(this.bodyRotation).multiply(q);
      return solveEgoArm(this.active, this.current, hand, arms[i], this.shoulder(i, parent), hand.side);
    });
    this.root.updateMatrixWorld(true);
    if (this.release.grip) {
      const object = this.stations.get(this.active).object;
      const matrix = object.parent.matrixWorld.clone().invert().multiply(hands[1].root.matrixWorld).multiply(this.release.grip);
      matrix.decompose(object.position, object.quaternion, object.scale);
      object.updateMatrixWorld(true);
    }
  }
  moveDoor(angle) {
    const object = this.stations.get('door-push').object, previous = object.rotation.y;
    object.rotation.y = THREE.MathUtils.clamp(angle, 0, 1.45); this.updateColliders();
    // A swinging panel must not enter the traveler's collision capsule.
    if (this.doorBlocked?.()) { object.rotation.y = previous; this.doorVelocity = 0; this.updateColliders(); return false; }
    return true;
  }
  step(dt,{mechanisms=true}={}) {
    const door = this.stations.get('door-push').object;
    if (this.active === 'door-push' && this.playing && !this.release && this.time >= .45 && this.time < 2.1) {
      this.doorVelocity = door.rotation.y < 1.44 ? .9 : 0;
      if(mechanisms)this.moveDoor(door.rotation.y + this.doorVelocity * dt);
    } else if (mechanisms&&this.doorVelocity > .01) {
      this.moveDoor(door.rotation.y + this.doorVelocity * dt);
      this.doorVelocity *= Math.exp(-.6 * dt);
    }
    if (!this.active) return;
    if (this.release) {
      this.release.time += dt; this.poseRelease();
      if (this.release.time >= .32) this.exit();
      return;
    }
    if (this.playing) {
      const audio = this.active === 'piano' ? this.audio[this.pianoMode] : null;
      this.time = Math.min(this.duration, audio?.source ? audio.seconds : this.time + dt);
    }
    this.poseHands();
    if (this.playing && (this.time >= this.duration || (this.active === 'door-push' && this.time >= 2.55))) {
      if (['bottle-pickup', 'phone-pickup'].includes(this.active)) this.playing = false;
      else this.releaseHands('Action complete · lowering hands');
      this.stopAudio();
    }
  }
  pause() { this.playing = false; this.stopAudio(); }
  stopAudio() { if (this.audio) for (const audio of Object.values(this.audio)) audio.stop(); }
  restartAudio() { const audio = this.active === 'piano' && this.audio[this.pianoMode]; if (audio?.enabled) audio.start(this.time); }
  async enableAudio() {
    if (this.active !== 'piano') return;
    const mode = this.pianoMode, audio = this.audio[mode]; await audio.unlock();
    if (this.active === 'piano' && this.pianoMode === mode && this.playing) audio.start(this.time);
  }
  setPianoMode(mode) {
    if (!['single-index', 'two-hands'].includes(mode)) throw new Error('Unknown piano mode');
    this.stopAudio(); this.pianoMode = mode;
    // Remove detached meshes before rebuilding; keep only current, stable paths.
    this.meshes = this.meshes.filter(mesh => !mesh.userData.mainworldKey.startsWith('ego/piano/'));
    this.piano.setScene(mode === 'single-index' ? 'piano-index' : 'piano');
    this.piano.setPianoVariant(mode === 'two-hands' ? 'expressive' : 'original');
    this.piano.anchor.traverse(mesh => { if (mesh.isMesh) delete mesh.userData.mainworldKey; });
    this.registerTree(this.piano.anchor, 'piano');
    this.piano.handGroup.visible = this.active === 'piano'; this.setTheme(this.theme);
    if (this.active === 'piano') { this.seek(0); this.playing = true; }
    this.updateColliders();
  }
  setTheme(theme) {
    this.theme = theme;
    for (const mesh of this.meshes) {
      if (!mesh.userData.egoSemanticMaterial) {
        let hash = 0; for (const c of mesh.userData.mainworldKey) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
        mesh.userData.egoSemanticMaterial = new THREE.MeshStandardMaterial({color: new THREE.Color().setHSL((hash % 360) / 360, .24, .62), roughness: .9});
      }
      mesh.material = theme === 'semantic' ? mesh.userData.egoSemanticMaterial : mesh.userData.egoWhiteMaterial;
    }
  }
  updateColliders() {
    this.root.updateMatrixWorld(true); this.colliders = [];
    for (const mesh of this.meshes) {
      if (!visible(mesh) || mesh.userData.handModel || mesh.userData.armModel || mesh.userData.mainworldKey.startsWith('ego/traveler/')) continue;
      if (this.piano && this.piano.handGroup.getObjectById(mesh.id)) continue;
      mesh.geometry.computeBoundingBox(); const bounds = mesh.geometry.boundingBox;
      const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
      mesh.matrixWorld.decompose(position, rotation, scale);
      const center = bounds.getCenter(new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
      const half = bounds.getSize(new THREE.Vector3()).multiply(scale).multiplyScalar(.5);
      const euler = new THREE.Euler().setFromQuaternion(rotation, 'YXZ');
      let yaw = euler.y;
      if (Math.abs(euler.x) + Math.abs(euler.z) > 1e-5) {
        const box = bounds.clone().applyMatrix4(mesh.matrixWorld); box.getCenter(center); box.getSize(half).multiplyScalar(.5); yaw = 0;
      }
      if (Math.max(half.x, half.y, half.z) < .04) continue;
      this.colliders.push({key: mesh.userData.mainworldKey, entityKey: mesh.userData.mainworldKey, center: center.toArray(), half: half.toArray(), yaw, solid: true, walkable: false});
    }
  }
  getState() {
    const result = {ready: this.ready, active: this.active, playing: this.playing, time: this.time, duration: this.duration,
      pianoMode: this.pianoMode, phase: this.current?.phase ?? '', station: this.stations.get(this.active)?.position ?? null,
      releasing: Boolean(this.release), cameraMode: 'traveler', doorAngle: this.stations.get('door-push').object.rotation.y,
      colliders: this.colliders.length, audioEnabled: this.audio?.[this.pianoMode]?.enabled ?? false};
    if (!this.active) return result;
    if (this.active === 'piano') return {...result, frame: {...this.piano.exportState(), arms: this.current.arms}};
    const station = this.stations.get(this.active);
    return {...result, frame: {...this.current,
      object: {...this.current.object, position: station.object.position.toArray(), quaternion: station.object.quaternion.toArray(), matrixWorld: station.object.matrixWorld.toArray()},
      hands: this.hands.map((hand, i) => ({...this.current.hands[i], position: hand.root.position.toArray(), quaternion: hand.root.quaternion.toArray(), joints: hand.getPose().joints,
        matrixWorld: hand.root.matrixWorld.toArray(), tips: hand.getTipPositions().map(tip => tip.toArray())})),
      arms: this.current.arms.map(arm => ({...arm, worldShoulder: this.handRoot.localToWorld(V(arm.shoulder)).toArray(), worldElbow: this.handRoot.localToWorld(V(arm.elbow)).toArray(), worldWrist: this.handRoot.localToWorld(V(arm.wrist)).toArray()}))}};
  }
  seamError() {
    const hands = this.active === 'piano' ? this.piano.hands : this.hands;
    const arms = this.active === 'piano' ? this.piano.armRigs : this.arms;
    let worst = 0;
    hands.forEach((hand, i) => {
      if (!hand.root.visible) return;
      const arm = arms[i];
      hand.getWristAttachment().forEach((point, k) => {
        const expected = point.position.clone().applyMatrix4(hand.root.matrixWorld);
        const actual = new THREE.Vector3().fromBufferAttribute(arm.mesh.geometry.attributes.position, arm.seamIndices[k]).applyMatrix4(arm.root.matrixWorld);
        worst = Math.max(worst, actual.distanceTo(expected));
      });
    }); return worst;
  }
  pianoContacts() {
    if (this.active !== 'piano') return [];
    return (this.piano.state.attachment?.contacts ?? []).map(contact => {
      const hand = this.piano.hands[contact.side === 'left' ? 0 : 1], key = this.piano.keys[contact.keyIndex];
      const local = key.mesh.worldToLocal(hand.getTipPositions()[contact.finger].clone());
      key.mesh.geometry.computeBoundingBox(); const box = key.mesh.geometry.boundingBox;
      return {note: contact.note, side: contact.side, surfaceError: Math.abs(local.y - box.max.y),
        insideKey: local.x >= box.min.x - .005 && local.x <= box.max.x + .005 && local.z >= box.min.z - .005 && local.z <= box.max.z + .005};
    });
  }
  manifest() {
    this.root.updateMatrixWorld(true);
    return this.meshes.map(mesh => ({key: mesh.userData.mainworldKey, source: 'smplh-ego-world', projectable: true,
      vertices: mesh.geometry.attributes.position.count, triangles: (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3,
      address: 'mesh key + triangle index + barycentric coordinates', deformable: Boolean(mesh.userData.handModel || mesh.userData.armModel),
      matrixWorld: mesh.matrixWorld.toArray()}));
  }
}
