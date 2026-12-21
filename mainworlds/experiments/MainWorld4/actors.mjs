import * as T from 'three';
import {loadHandAndArmModels,createManoHandRig,createSmplhArmRig} from '../smplh-ego-world/shared/smplh-resources.mjs';
import {solveEgoArm} from '../MainWorld/worldsystem/ego-primitives.mjs';
import {buildGun} from './weapons.mjs';
import {buildClothing} from './clothing.mjs';
import {buildEquipment} from './equipment.mjs';
import {captureGrip,blendGrip,applyGrip,resolveGripPair} from './grip-pose.mjs';
import {eulerQuaternion,rawHandPose} from './smplh-live.mjs';
import {CONTACT_POSES} from '../smplh-ego-world/shared/ego-contact-poses.mjs';

const v=a=>new T.Vector3(...a);
export async function loadBody(){
  const url=new URL('./assets/body.json',import.meta.url),r=await fetch(url);if(!r.ok)throw Error('Failed to load SMPL-H body metadata');
  const meta=await r.json(),response=await fetch(new URL(meta.binary,url));if(!response.ok)throw Error('Failed to load SMPL-H body mesh');
  const buffer=await response.arrayBuffer(),model={meta};
  if(crypto.subtle){const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer)),b=>b.toString(16).padStart(2,'0')).join('');if(hash!==meta.binarySha256)throw Error('SMPL-H body asset checksum mismatch');}
  for(const [k,a] of Object.entries(meta.arrays))model[k]=new (a.dtype==='<u4'?Uint32Array:Float32Array)(buffer,a.offset,a.count);
  return model;
}

export function createBody(model,id,scene,player=false,weapon='pistol'){
  const geometry=new T.BufferGeometry(),count=model.meta.vertices*3;
  const legWeights=Float32Array.from({length:model.meta.vertices},(_,i)=>T.MathUtils.smoothstep(1.10-model.positions[i*3+1],0,.17));
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(count),3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('normal',new T.BufferAttribute(new Float32Array(count),3).setUsage(T.DynamicDrawUsage));
  geometry.setIndex(new T.BufferAttribute(player?model.torsoFaces:model.faces,1));
  const material=new T.MeshStandardMaterial({color:'#c8cebf',roughness:.87});
  const mesh=new T.Mesh(geometry,material);mesh.name='enemy/'+id+'/smplh-body';mesh.frustumCulled=false;mesh.castShadow=true;mesh.userData.bodyModel='SMPL+H';
  const root=new T.Group();root.name=(player?'player/':'enemy/')+id;root.add(mesh);scene.add(root);
  if(player)mesh.name='player/smplh-body';
  const gun=player?null:buildGun(weapon);if(gun){gun.root.name='enemy/'+id+'/weapon';root.add(gun.root);gun.root.rotation.y=Math.PI;}
  const equipment=player?null:buildEquipment(root,id),posedJoints=new Float32Array(156);
  const clothing=player?null:buildClothing(root,model,id);
  const hitMeshes=[mesh,...(equipment?.hits??[]),...(clothing?.hits??[])];
  let last='',authored=null;
  // Recoil changes only the gun's local transform. The authored body, hands,
  // clothing and equipment keep their normal pose, including walking animation.
  const recoilRotation=new T.Quaternion();
  function recoilGun(recoil,roll){
    if(!gun)return;
    gun.root.translateZ(recoil*.8);
    gun.root.quaternion.multiply(recoilRotation.setFromEuler(new T.Euler(recoil*3,0,roll)));
  }
  const api={root,mesh,material,gun,equipment,clothing,hitMeshes,weapon,setAuthored(entry){
    const next=entry?.evaluated?entry:null;
    if(authored?.revision===next?.revision)return;authored=next;last='';
  },pose(phase,moving,recoil=0,roll=0){
    recoil=T.MathUtils.clamp(recoil,-.01,.075);roll=T.MathUtils.clamp(roll,-.025,.025);
    const recoilKey='/recoil:'+recoil+','+roll;
    if(authored){
      const weight=T.MathUtils.clamp(Number(moving),0,1),f=((phase%(Math.PI*2)+Math.PI*2)%(Math.PI*2))/(Math.PI*2)*32,a=1+Math.floor(f),b=1+(Math.floor(f)+1)%32,t=f%1;
      const key=authored.revision+(weight>0?'/'+[a,b,t,weight].join(','):'/idle')+recoilKey;if(last===key)return;last=key;
      const {bodyAsset:asset,evaluated:data,pose:{body:config}}=authored;
      const blend=(source,stride,i)=>source[a*stride+i]*(1-t)+source[b*stride+i]*t;
      const shift=new T.Vector3(...[0,1,2].map(i=>(blend(model.jointPositions,156,i)-model.jointPositions[i])*weight));
      // Add the baked SMPL-H walking deformation below the waist. The saved
      // torso/arms/fingers keep their authored pose; only pelvis travel is shared.
      const pa=a*count,pb=b*count,positions=geometry.attributes.position.array,normals=geometry.attributes.normal.array,rootShift=shift.toArray();
      for(let vertex=0;vertex<model.meta.vertices;vertex++){
        const i=vertex*3,mask=legWeights[vertex],amount=mask*weight;
        for(let axis=0;axis<3;axis++){
          const j=i+axis;
          positions[j]=data[asset.positionsOffset+j]+rootShift[axis]*(1-mask)+(model.positions[pa+j]*(1-t)+model.positions[pb+j]*t-model.positions[j])*amount;
          normals[j]=data[asset.normalsOffset+j]+(model.normals[pa+j]*(1-t)+model.normals[pb+j]*t-model.normals[j])*amount;
        }
        if(amount>0){const length=Math.hypot(normals[i],normals[i+1],normals[i+2])||1;normals[i]/=length;normals[i+1]/=length;normals[i+2]/=length;}
      }
      geometry.attributes.position.needsUpdate=geometry.attributes.normal.needsUpdate=true;
      const chains={1:[1],2:[2],4:[1,4],5:[2,5],7:[1,4,7],8:[2,5,8],10:[1,4,7,10],11:[2,5,8,11]};
      const joint=j=>{
        const m=new T.Matrix4().fromArray(data,asset.matricesOffset+j*16),position=v([0,0,0]).setFromMatrixPosition(m);
        if(chains[j]){
          for(let axis=0;axis<3;axis++)position.setComponent(axis,position.getComponent(axis)+(blend(model.jointPositions,156,j*3+axis)-model.jointPositions[j*3+axis])*weight);
          const angle=chains[j].reduce((sum,k)=>sum+(model.meta.poses[a][k][0]*(1-t)+model.meta.poses[b][k][0]*t)*weight,0);
          m.multiply(new T.Matrix4().makeRotationX(angle));
        }else position.add(shift);
        return m.setPosition(position);
      };
      if(gun){const m=joint(config.anchor).multiply(new T.Matrix4().compose(v(config.gun.positionCm).multiplyScalar(.01),eulerQuaternion(config.gun.rotation),v([1,1,1])));m.decompose(gun.root.position,gun.root.quaternion,gun.root.scale);}
      recoilGun(recoil,roll);
      if(equipment)for(const [part,j,y] of [[equipment.helmet,15,0],[equipment.vest,9,-.01],[equipment.belt,0,-.06]])joint(j).multiply(new T.Matrix4().makeTranslation(0,y,0)).decompose(part.position,part.quaternion,part.scale);
      clothing?.update(geometry.attributes.position.array,geometry.attributes.normal.array,joint);
      return;
    }
    const f=((phase%(Math.PI*2)+Math.PI*2)%(Math.PI*2))/(Math.PI*2)*32;
    const weight=T.MathUtils.clamp(Number(moving),0,1),a=1+Math.floor(f),b=1+(Math.floor(f)+1)%32,t=f%1,key=(weight?[a,b,t,weight].join(','):'idle')+recoilKey;if(key===last)return;last=key;
    for(const [name,source] of [['position',model.positions],['normal',model.normals]]){
      const attr=geometry.attributes[name];for(let i=0;i<count;i++)attr.array[i]=(source[a*count+i]*(1-t)+source[b*count+i]*t)*weight+source[i]*(1-weight);attr.needsUpdate=true;
    }
    for(let i=0;i<156;i++)posedJoints[i]=(model.jointPositions[a*156+i]*(1-t)+model.jointPositions[b*156+i]*t)*weight+model.jointPositions[i]*(1-weight);
    if(gun){gun.root.rotation.set(0,Math.PI,0);gun.root.position.fromArray(posedJoints,21*3).add(v([-.03,.12,.04]));for(const p of [equipment.helmet,equipment.vest,equipment.belt])p.quaternion.identity();equipment.pose(posedJoints);}
    recoilGun(recoil,roll);
    if(clothing){
      const joint=j=>{
        const child=({1:4,2:5,4:7,5:8,7:10,8:11})[j],rest=v([0,0,0]).fromArray(model.jointPositions,child*3).sub(v([0,0,0]).fromArray(model.jointPositions,j*3)),current=v([0,0,0]).fromArray(posedJoints,child*3).sub(v([0,0,0]).fromArray(posedJoints,j*3));
        return new T.Matrix4().compose(v([0,0,0]).fromArray(posedJoints,j*3),new T.Quaternion().setFromUnitVectors(rest.normalize(),current.normalize()),v([1,1,1]));
      };
      clothing.update(geometry.attributes.position.array,geometry.attributes.normal.array,joint);
    }
  }};api.pose(0,false);return api;
}

export class ViewArms {
  constructor(camera){
    this.switchRoot=new T.Group();this.switchRoot.name='player/weapon-transition';camera.add(this.switchRoot);
    this.root=new T.Group();this.root.name='player/smplh-arms';this.switchRoot.add(this.root);
    this.mount=new T.Group();this.mount.name='player/weapon-mount';this.switchRoot.add(this.mount);
    this.guns=Object.fromEntries(['pistol','rifle','sniper'].map(id=>{const gun=buildGun(id);this.mount.add(gun.root);return [id,gun];}));
    this.selected='pistol';
  }
  async initialize(){
    const models=await loadHandAndArmModels(),material=new T.MeshStandardMaterial({color:'#e4e4e4',roughness:.86});
    this.hands=['left','right'].map(side=>createManoHandRig({model:models.hands[side],side,material}));
    this.arms=['left','right'].map(side=>createSmplhArmRig({model:models.arms[side],side,material}));
    for(const rig of [...this.hands,...this.arms])this.root.add(rig.root);
    this.hands.forEach((h,i)=>h.setJointPose(CONTACT_POSES[i?'wheel-right':'wheel-left'].pose));
    this.ready=true;this.defaultGrips={};
    for(const id of ['pistol','rifle','sniper'])for(const aim of [0,1]){this.pose({id,kick:0,roll:0,bob:0,reload:0,aim,flash:false});this.defaultGrips[id+'-'+(aim?'aim':'hip')]=captureGrip(this);}
    this.pose({id:'pistol',kick:0,roll:0,bob:0,reload:0,aim:0,flash:false});return this;
  }
  setPoseLibrary(library){
    this.poseLibrary=library;this.resolvedGrips={};
    for(const id of ['pistol','rifle','sniper']){
      const hip=library?.slots[id+'-hip']?.pose.firstPerson,aim=library?.slots[id+'-aim']?.pose.firstPerson;
      if(hip||aim)this.resolvedGrips[id]=resolveGripPair(hip,aim,this.defaultGrips[id+'-hip'],this.defaultGrips[id+'-aim']);
    }
  }
  pose({id,kick,roll,bob,reload,aim,flash,switchAmount=0}){
    const travel=switchAmount*switchAmount;
    this.switchRoot.position.set(0,travel?-1.15*travel:0,.10*travel);this.switchRoot.visible=switchAmount<.995;this.switchRoot.updateWorldMatrix(true,true);
    this.selected=id;const pistol=id==='pistol',scoped=id==='sniper'&&aim>.97;
    this.mount.position.set(pistol?0:.14,pistol?-.065:-.17,pistol?-.5:-.42);
    this.mount.position.lerp(v(pistol?[0,-.051,-.5]:id==='sniper'?[0,-.14,-.44]:[0,-.12,-.42]),aim);
    this.mount.position.y+=bob*.005-Math.sin(reload*Math.PI)*.22;this.mount.position.z+=kick*.6;
    this.mount.rotation.set(kick*2+Math.sin(reload*Math.PI)*.4,Math.sin(reload*Math.PI)*-.28,roll);
    this.mount.visible=this.root.visible=!scoped;
    for(const [key,gun] of Object.entries(this.guns)){gun.root.visible=key===id;gun.flash.visible=key===id&&flash;if(gun.slide)gun.slide.position.z=flash?.018:0;if(gun.bolt){gun.bolt.position.z=Math.max(0,kick)*2;gun.bolt.rotation.z=-Math.max(0,kick)*5;}}
    if(!this.ready)return;
    const grip=this.resolvedGrips?.[id];
    if(grip){applyGrip(this,blendGrip(grip.hip,grip.aim,aim),{kick,roll,bob,reload});this.customGrip=true;return;}
    if(this.customGrip){this.hands.forEach((h,i)=>{h.setManoPose(rawHandPose(this.defaultGrips[id+'-hip'].hands[i].joints),Array(10).fill(0));h.setJointPose(CONTACT_POSES[i?'wheel-right':'wheel-left'].pose);h.authoredPoseKey=null;});this.customGrip=false;}
    this.mount.updateWorldMatrix(true,true);this.root.updateWorldMatrix(true,false);
    const rotation=this.mount.quaternion;
    this.armStates=this.hands.map((hand,i)=>{
      const offset=i?[.08,-.17,.10]:pistol?[-.105,-.178,.13]:[-.11,-.10,-.10];
      hand.root.position.copy(v(offset).applyQuaternion(rotation).add(this.mount.position));
      hand.root.quaternion.copy(rotation).multiply(new T.Quaternion().fromArray(CONTACT_POSES[i?'wheel-right':'wheel-left'].quaternion));
      return solveEgoArm('steering-wheel',{armPoleDegrees:[-28,28]},hand,this.arms[i],v([i?.20:-.20,-.26,.045]),i?'right':'left');
    });
    this.root.updateMatrixWorld(true);
  }
  muzzle(){return this.guns[this.selected].root.localToWorld(this.guns[this.selected].muzzle.clone());}
  state(){return {id:this.selected,mount:{position:this.mount.position.toArray(),quaternion:this.mount.quaternion.toArray(),visible:this.mount.visible},hands:this.hands.map(h=>({position:h.root.position.toArray(),quaternion:h.root.quaternion.toArray(),pose:h.getPose()})),arms:this.armStates};}
}
