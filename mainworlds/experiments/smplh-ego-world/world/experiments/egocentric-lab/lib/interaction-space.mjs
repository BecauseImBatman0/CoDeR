import {addPianoSidePanels} from '../../piano-side-panels/side-panels.mjs';
import {INDEX_SCORE,buildIndexPlan} from '../../piano-single-index/single-index.mjs';
import * as THREE from 'three';
import {createHandRig,HAND_POSES} from './hand-rig.mjs';
import {smooth} from './camera-paths.mjs';
import {createArmRig} from './arm-rig.mjs';
import {createArmKinematics} from './arm-kinematics.mjs';
import {scoreAt,PIANO_KEYBOARD} from './piano-score.mjs';
import {buildPianoHandPlan,applyPianoHandPlan,keyHeight,pianoKeyTarget} from '../../mano-piano/piano-motion.mjs';
import {pianoShoulder,pianoElbowHint} from '../../smplh-piano/piano-arm-posture.mjs';
import {createBarLiftPlan} from '../../piano-bar-lift/bar-lift.mjs';
import {frontGeometry} from '../../piano-front-edge/front-edge.mjs';
import {buildExpressivePlans,expressiveGeometry} from '../../piano-expressive/expressive.mjs';
const pianoScale=1.5,pianoOrigin=[0,.769,-.39];
const pianoPoint=p=>p.map((v,i)=>pianoOrigin[i]+(v-pianoOrigin[i])*pianoScale);
export const PIANO_GEOMETRY=Object.freeze({scale:pianoScale,whiteKeys:PIANO_KEYBOARD.whiteKeys,keyWidth:.024*pianoScale,keyLength:.26,blackLength:.15,maxKeyAngle:.065,palmHeight:.958,palmZ:-.175,caseWidth:(.75+.024*(PIANO_KEYBOARD.whiteKeys-28))*pianoScale,blackHeight:.024,blackRise:.018,hingeZ:-.47,contactZ:pianoPoint([0,.852,-.295])[2],baseY:pianoPoint([0,.852,-.48])[1],halfThickness:.0125*pianoScale});
const mix=THREE.MathUtils.lerp;
const vec=a=>new THREE.Vector3(...a);
export class InteractionSpace {
 constructor(scene,{pianoScore=null}={}){
  this.pianoScore=pianoScore;this.pianoVariant='original';this.pianoHandFactory=null;this.activeHandFactory=createHandRig;this.pianoArmFactory=null;this.activeArmFactory=createArmRig;
  this.scene=scene;this.anchor=new THREE.Group();this.anchor.name='workshop/W1';scene.add(this.anchor);
  this.root=new THREE.Group();this.root.name='interaction:workshop/W1';this.anchor.add(this.root);
  this.meshes=[];this.ids=1;this.materials={white:new THREE.MeshStandardMaterial({color:0xe2e5e2,roughness:.9}),hand:new THREE.MeshStandardMaterial({color:0xe6e4df,roughness:.9}),dark:new THREE.MeshStandardMaterial({color:0x677379,roughness:1}),sleeve:new THREE.MeshStandardMaterial({color:0xbcc5c4,roughness:1})};
  this.room=new THREE.Group();this.root.add(this.room);this.station=new THREE.Group();this.root.add(this.station);this.handGroup=new THREE.Group();this.root.add(this.handGroup);
  this.hands=['left','right'].map(side=>createHandRig({side,material:this.materials.hand}));this.hands.forEach(h=>{this.handGroup.add(h.root);h.root.traverse(o=>{if(o.isMesh)this.register(o,'hand/'+h.side);});});
  this.armKinematics=['left','right'].map(side=>createArmKinematics({side}));this.armKinematics.forEach(k=>this.handGroup.add(k.root));
  this.armRigs=['left','right'].map(side=>createArmRig({side,material:this.materials.hand,sleeveMaterial:this.materials.sleeve}));this.armRigs.forEach(arm=>{this.handGroup.add(arm.root);arm.meshes.forEach(m=>this.register(m,m.name));});
  this.box('room/floor',[4.8,.08,5],[0,-.04,-.65],this.room);this.box('room/back-lower',[4.8,.85,.10],[0,.425,-2.25],this.room);
  this.box('room/back-upper',[4.8,.40,.10],[0,2.6,-2.25],this.room);for(const x of [-2.05,2.05])this.box('room/window-side',[.70,1.65,.10],[x,1.675,-2.25],this.room);
  for(const x of [-1.70,0,1.70])this.box('room/window-mullion',[.04,1.55,.13],[x,1.625,-2.23],this.room);
  this.box('room/window-sill',[3.5,.055,.20],[0,.87,-2.18],this.room);
  this.box('room/left-wall',[.1,2.8,4.2],[-2.45,1.4,-.3],this.room);this.box('room/right-wall',[.1,2.8,4.2],[2.45,1.4,-.3],this.room);
  this.setScene('bottle');this.mode='white';
 }
 register(mesh,semantic){mesh.userData={...mesh.userData,surfaceId:this.ids++,semantic,projectable:true,whiteMaterial:mesh.material};this.meshes.push(mesh);return mesh;}
 mesh(geometry,material,parent,name){const mesh=new THREE.Mesh(geometry,material);mesh.name=name;parent.add(mesh);return this.register(mesh,name);}
 box(name,size,pos,parent=this.station,material=this.materials.white){const m=this.mesh(new THREE.BoxGeometry(...size),material,parent,name);m.position.set(...pos);return m;}
 clearStation(){this.station.traverse(o=>{if(o.isMesh){this.meshes=this.meshes.filter(m=>m!==o);o.geometry.dispose();}});this.station.clear();}
 replaceHands(factory){
  if(factory===this.activeHandFactory)return;
  const next=['left','right'].map(side=>factory({side,material:this.materials.hand}));
  for(const hand of this.hands){
   for(const mesh of hand.meshes){this.meshes=this.meshes.filter(m=>m!==mesh);mesh.userData.semanticMaterial?.dispose();mesh.userData.inspectionMaterial?.dispose();}
   this.handGroup.remove(hand.root);hand.dispose();
  }
  this.hands=next;this.activeHandFactory=factory;
  this.hands.forEach(h=>{this.handGroup.add(h.root);h.meshes.forEach(m=>this.register(m,'hand/'+h.side));});
 }
 replaceArms(factory){
  if(factory===this.activeArmFactory)return;
  const next=['left','right'].map(side=>factory({side,material:this.materials.hand,sleeveMaterial:this.materials.sleeve}));
  for(const arm of this.armRigs){
   for(const mesh of arm.meshes){this.meshes=this.meshes.filter(m=>m!==mesh);mesh.userData.semanticMaterial?.dispose();mesh.userData.inspectionMaterial?.dispose();}
   this.handGroup.remove(arm.root);arm.dispose();
  }
  this.armRigs=next;this.activeArmFactory=factory;
  this.armRigs.forEach(arm=>{this.handGroup.add(arm.root);arm.meshes.forEach(m=>this.register(m,m.name));});
 }
 setPianoVariant(variant){
  if(!['original','bar-lift','expressive'].includes(variant))throw Error('Unknown piano variant');
  if(variant==='expressive'&&this.pianoHandPlans&&!this.pianoExpressivePlans)this.pianoExpressivePlans=buildExpressivePlans(this.hands,this.pianoScore,PIANO_GEOMETRY,this.keys);
  this.pianoVariant=variant;
  if(this.pianoCase){
   const g=expressiveGeometry(PIANO_GEOMETRY),bottom=.769;
   const top=(variant==='expressive'||this.scenario==='piano-index')?g.baseY-g.keyLength*Math.sin(g.maxKeyAngle)-g.halfThickness*Math.cos(g.maxKeyAngle)-.008:.874;
   this.pianoCase.scale.y=(top-bottom)/.105;this.pianoCase.position.y=(top+bottom)/2;
  }
 }
 setScene(name){if(!['bottle','piano','piano-index','gestures'].includes(name))throw Error('Unknown interaction');this.clearStation();this.scenario=name;this.bottle=null;this.pianoCase=null;this.keys=[];
  const piano=name==='piano'||name==='piano-index';
  this.replaceHands(piano?(this.pianoHandFactory??createHandRig):createHandRig);
  this.replaceArms(piano?(this.pianoArmFactory??createArmRig):createArmRig);
  this.box('table/top',[1.45,.055,.85],[0,.745,-.40]);for(const x of [-.64,.64])for(const z of [-.73,-.06])this.box('table/leg',[.055,.72,.055],[x,.36,z]);
  if(name==='bottle'){
   this.bottle=new THREE.Group();this.bottle.name='bottle/B1';this.station.add(this.bottle);
   const profile=[[0,0],[.029,0],[.033,.012],[.034,.13],[.031,.16],[.019,.185],[.015,.19],[.015,.21]].map(([x,y])=>new THREE.Vector2(x,y));
   this.mesh(new THREE.LatheGeometry(profile,24),this.materials.white,this.bottle,'bottle/body');
   const cap=this.mesh(new THREE.CylinderGeometry(.017,.017,.019,24),this.materials.white,this.bottle,'bottle/cap');cap.position.y=.216;
   for(const y of [.035,.07,.105]){const ring=this.mesh(new THREE.TorusGeometry(.034,.0014,5,24),this.materials.white,this.bottle,'bottle/ridge');ring.rotation.x=Math.PI/2;ring.position.y=y;}
   this.bottle.position.set(.07,.774,-.32);
   this.box('table/coaster',[.105,.003,.105],[.07,.774,-.32]);
  }
  if(piano){
   const {keyWidth:width,keyLength,hingeZ,baseY,halfThickness,whiteKeys,caseWidth,blackHeight,blackRise,blackLength}=PIANO_GEOMETRY,center=(whiteKeys-1)/2;
   this.pianoCase=this.box('piano/case',[caseWidth,.105,.395],[0,.8215,-.3625]);this.box('piano/back',[caseWidth,.42,.075],[0,1.0405,hingeZ-.045]);
   for(let i=0;i<whiteKeys;i++){const x=(i-center)*width;const pivot=new THREE.Group();pivot.position.set(x,baseY,hingeZ);this.station.add(pivot);const key=this.box('piano/white-key-'+i,[width-.0015*pianoScale,halfThickness*2,keyLength],[0,0,keyLength/2],pivot);key.userData.keyIndex=i;const note='CDEFGAB'[i%7]+(PIANO_KEYBOARD.firstOctave+Math.floor(i/7));this.keys.push({pivot,mesh:key,baseY,topY:baseY+halfThickness,x,note,black:false});}
   for(let i=0;i<whiteKeys-1;i++)if([0,1,3,4,5].includes(i%7)){
    this.box('piano/black-key-'+i,[.014*pianoScale,blackHeight,blackLength],[(i+.5-center)*width,baseY+halfThickness+blackRise-blackHeight/2,hingeZ+blackLength/2],this.station,this.materials.white);
   }
   this.box('piano/music-rest',[.51,.36,.021],[0,1.303,hingeZ-.0675]);
   addPianoSidePanels(this,PIANO_GEOMETRY);
  }
  this.pianoHandPlans=name==='piano'&&this.pianoScore&&this.hands.every(h=>h.sampleTips)
   ?this.hands.map(h=>buildPianoHandPlan(h,this.pianoScore,PIANO_GEOMETRY,this.keys)):null;
  this.pianoLiftHandPlans=this.pianoHandPlans?.map(p=>createBarLiftPlan(p,this.pianoScore))??null;
  this.pianoExpressivePlans=null;
  this.indexPerformance=name==='piano-index'?buildIndexPlan(this.hands[1],PIANO_GEOMETRY,this.keys):null;
  this.hands.forEach((h,i)=>h.root.visible=name!=='piano-index'||i===1);
  this.armRigs.forEach((h,i)=>h.root.visible=name!=='piano-index'||i===1);
  if(this.pianoVariant==='expressive'||name==='piano-index')this.setPianoVariant(this.pianoVariant);
  this.root.updateMatrixWorld(true);this.update(0,{});if(this.mode)this.setMaterial(this.mode);
 }
 setMaterial(mode){this.mode=mode;for(const m of this.meshes){if(!m.userData.semanticMaterial){let h=0;for(const c of m.userData.semantic)h=(h*31+c.charCodeAt(0))>>>0;m.userData.semanticMaterial=new THREE.MeshBasicMaterial({color:new THREE.Color().setHSL((h%360)/360,.50,.56)});}m.material=mode==='semantic'?m.userData.semanticMaterial:m.userData.whiteMaterial;}if(this.wireframe)this.handGroup.traverse(m=>{if(m.isMesh){m.userData.inspectionMaterial??=new THREE.MeshBasicMaterial({color:0x244d69,wireframe:true});m.material=m.userData.inspectionMaterial;}});}
 setWireframe(enabled){this.wireframe=Boolean(enabled);this.setMaterial(this.mode);}
 poseHand(i,position,rotation,curls,spread){const hand=this.hands[i];hand.root.position.set(...position);hand.root.rotation.set(...rotation);hand.setPose({curl:curls,spread:spread??[0,0,0,0,0],thumbOpposition:.5});return hand;}
 update(u,{gesture='auto',manualCurl=null,manualSide='right',manualKeys=[],jointOverrides={left:{},right:{}},thumbOverrides={},armOverrides={left:{},right:{}}}={}){
  const rest=[.23,.88,.045],grip=[.119,.889,-.241], right=this.hands[1];let phase='Ready',attachment=null,focus=[0,.94,-.30];
  if(!this.pianoHandPlans&&this.scenario!=='piano-index'){this.poseHand(0,[-.19,.874,-.035],[.06,.08,-.05],[.18,.1,.13,.16,.2]);this.poseHand(1,rest,[.04,-.08,.08],[.18,.1,.13,.16,.2]);}
  if(this.scenario==='bottle'){
   const reach=smooth(.05,.24,u)*(1-smooth(.9,1,u)),lift=smooth(.34,.50,u)*(1-smooth(.68,.84,u));
   const p=rest.map((x,i)=>mix(x,grip[i],reach));p[1]+=.11*lift;p[2]+=.055*lift;p[0]-=.015*lift;
   const close=smooth(.24,.32,u)*(1-smooth(.84,.91,u));
   // Approach with an open thumb, then settle its pad against the bottle shoulder.
   // Limit each finger's flexion to the bottle surface instead of closing a fist.
   this.poseHand(1,p,[.13*lift*Math.sin(u*12),0,-Math.PI/2*reach],[.05+.05*close,.10+.39*close,.12+.43*close,.15+.35*close,.18+.15*close],[.04,0,0,0,0]);
   right.setPose({thumbOpposition:.10+.20*close});
   this.root.updateMatrixWorld(true);
   // A persistent rigid wrist-to-object transform is established at the grasp pose.
   const atGrip=new THREE.Matrix4().compose(vec(grip),new THREE.Quaternion().setFromEuler(new THREE.Euler(0,0,-Math.PI/2)),new THREE.Vector3(1,1,1));
   const initial=new THREE.Matrix4().makeTranslation(.07,.774,-.32);const localGrip=atGrip.clone().invert().multiply(initial);
   if(u>=.32&&u<=.84){const m=right.root.matrix.clone().multiply(localGrip);m.decompose(this.bottle.position,this.bottle.quaternion,this.bottle.scale);attachment={objectId:'bottle/B1',parentJoint:'hand/right/wrist',localMatrix:localGrip.toArray(),constraint:'rigid-grasp'};}else{this.bottle.position.set(.07,.774,-.32);this.bottle.quaternion.identity();}
   focus=[this.bottle.position.x,this.bottle.position.y+.12,this.bottle.position.z];
   phase=u<.05?'Ready':u<.24?'Reaching':u<.34?'Closing grip':u<.5?'Lifting':u<.68?'Inspecting bottle':u<.84?'Setting down':u<.91?'Releasing':'Retracting';
  }
  let music=null;
  if(this.scenario==='piano'&&this.pianoScore){
   music=scoreAt(this.pianoScore,u*this.pianoScore.totalBeats);
   this.keys.forEach(k=>k.pivot.rotation.x=0);
   const contacts=[];
   for(const [i,part] of music.hands.entries()){
    const manual=manualKeys.find(k=>i===0?k<14:k>=14);
    if(this.pianoHandPlans&&manual===undefined){
     const plan=(this.pianoVariant==='expressive'?this.pianoExpressivePlans:this.pianoVariant==='bar-lift'?this.pianoLiftHandPlans:this.pianoHandPlans)[i];
     const geometry=this.pianoVariant==='expressive'?expressiveGeometry(PIANO_GEOMETRY):PIANO_GEOMETRY;
     const movement=applyPianoHandPlan(this.hands[i],plan,geometry,this.keys,u*this.pianoScore.durationSeconds);
     contacts.push(...movement.contacts);part.moving=movement.moving;part.region=movement.region;if(movement.barLift)part.barLift=movement.barLift;continue;
    }
    if(manual!==undefined&&this.hands[i].sampleTips){
     const geometry=this.pianoVariant==='expressive'?{...frontGeometry(expressiveGeometry(PIANO_GEOMETRY)),palmHeight:.934,hoverClearance:.012}:PIANO_GEOMETRY;
     const hand=this.hands[i],key=this.keys[manual],target=pianoKeyTarget(hand,geometry,key.x);
     hand.root.position.set(...target.palm);hand.root.rotation.set(0,target.yaw,i===0?.12:-.12);hand.setJointPose(target.pose);
     key.pivot.rotation.x=geometry.maxKeyAngle;
     contacts.push({side:part.side,keyIndex:manual,finger:1,note:key.note,press:1});continue;
    }
    const event=manual===undefined?part.event:{keyIndex:manual,finger:1,note:'manual',side:part.side};
    const amount=manual===undefined?part.press:1,hand=this.poseHand(i,[0,.96,-.125],[0,0,0],[.08,.08,.08,.08,.08]);
    hand.setPose({thumbOpposition:.10,spread:[.08,0,0,0,0]});
    hand.setFingerPose(event.finger,{curl:.08+.32*amount});
    const tips=hand.getTipPositions({space:'local'}),key=this.keys[event.keyIndex];
    const nextKey=this.keys[part.next.keyIndex],move=manual===undefined?part.move:0;
    const tip=tips[event.finger].clone().lerp(tips[part.next.finger],move);
    hand.root.position.x=mix(key.x,nextKey.x,move)-tip.x;
    // Keep the fingertip pad on the same point of the actual rotating key.
    const {baseY,halfThickness,hingeZ}=PIANO_GEOMETRY;
    const angle=PIANO_GEOMETRY.maxKeyAngle*amount,z=PIANO_GEOMETRY.contactZ,localZ=(z-hingeZ-Math.sin(angle)*halfThickness)/Math.cos(angle);
    // Positive rotation lowers a key that extends along +Z.
    hand.root.position.z=z-tip.z;hand.root.position.y=baseY-Math.sin(angle)*localZ+Math.cos(angle)*halfThickness+(hand.fingertipContactOffset??.008)+.027*(1-amount)-tip.y;
    key.pivot.rotation.x=angle;
    if(amount>0)contacts.push({side:part.side,keyIndex:event.keyIndex,finger:event.finger,note:event.note,press:amount});
   }
   music.manual=manualKeys.length>0;
   attachment={type:'finger-key-contact',keyIndices:contacts.map(c=>c.keyIndex),contacts};
   phase=`Bar ${music.bar} / 4 · ${music.activeNotes.map(e=>e.note).join(' + ')||'Rest'}`;focus=[0,.9,-.32];
  }
  if(this.scenario==='piano-index'){
   const time=u*INDEX_SCORE.durationSeconds;music=scoreAt(INDEX_SCORE,u*INDEX_SCORE.totalBeats);
   this.keys.forEach(k=>k.pivot.rotation.x=0);
   const movement=this.indexPerformance.apply(this.keys,time);
   attachment={type:'finger-key-contact',keyIndices:movement.contacts.map(c=>c.keyIndex),contacts:movement.contacts};
   phase='Right index · '+(movement.contacts.map(c=>c.note).join(' ')||'Lift / shift');focus=[.25,.94,-.19];
  }
  if(this.scenario==='piano'&&!this.pianoScore){
   this.keys.forEach(k=>k.pivot.rotation.x=0);const beat=Math.floor(u*16),within=(u*16)%1,press=Math.sin(within*Math.PI)**2;
   const notes=[10,12,14,12,8,10,13,10,15,17,19,17,14,16,18,14];const note=notes[beat%notes.length];
   const chosen=manualKeys.length?manualKeys:[note];
   for(let i=0;i<2;i++){
    const base=i===0?[-.22,.926,-.125]:[.22,.926,-.125];const hand=this.poseHand(i,base,[0,0,0],[.15,.08,.07,.1,.15]);
    hand.setPose({thumbOpposition:.10,spread:[.08,0,0,0,0]});
    const keyIndex=chosen.find(n=>i===0?n<14:n>=14);if(keyIndex!==undefined){const key=this.keys[keyIndex],amount=manualKeys.length?1:press;hand.setFingerPose('index',{curl:.08+.46*amount});this.root.updateMatrixWorld(true);
     let tips=hand.getTipPositions({space:'local'});const tip=tips[1];hand.root.position.x=key.x-tip.x;
     this.root.updateMatrixWorld(true);const worldTip=hand.getTipPositions()[1];const localTip=this.root.worldToLocal(worldTip.clone());
     const top=keyHeight(PIANO_GEOMETRY,localTip.z,amount);hand.root.position.y+=top+(hand.fingertipContactOffset??.008)+.023*(1-amount)-localTip.y;key.pivot.rotation.x=PIANO_GEOMETRY.maxKeyAngle*amount;
    }
   }
   phase=manualKeys.length?'Manual key press':'Alternating two-hand play';attachment={type:'finger-key-contact',keyIndices:chosen};focus=[0,.9,-.32];
  }
  if(this.scenario==='gestures'){
   const cycle=['open','fist','victory','point','open'],step=Math.min(4,Math.floor(u*5)),g=gesture==='auto'?cycle[step]:gesture,next=gesture==='auto'?cycle[Math.min(4,step+1)]:g,blend=gesture==='auto'?smooth(.60,.96,u*5-step):0;
   const first=HAND_POSES[g]??HAND_POSES.open,last=HAND_POSES[next]??first,curl=first.curl.map((x,i)=>mix(x,last.curl[i],blend)),spread=first.spread.map((x,i)=>mix(x,last.spread[i],blend));
   for(let i=0;i<2;i++){const sign=i===0?-1:1;this.poseHand(i,[sign*.18,1.005,-.22],[Math.PI/2,.10*sign,.09*Math.sin(u*2*Math.PI)*sign],curl,spread);this.hands[i].setPose({thumbOpposition:mix(first.thumbOpposition,last.thumbOpposition,blend)});}
   phase={open:'Open palm',fist:'Fist',victory:'Victory sign',point:'Index point',grasp:'Half grasp'}[g];focus=[0,1.10,-.22];
  }
  if(manualCurl)this.hands[manualSide==='left'?0:1].setPose({curl:manualCurl});
  for(const [i,side] of ['left','right'].entries()){for(const [finger,joints] of Object.entries(jointOverrides[side]??{}))this.hands[i].setFingerPose(finger,{joints});if(thumbOverrides[side]!==undefined)this.hands[i].setPose({thumbOpposition:thumbOverrides[side]});}
  // Forearms share the actual wrist transform and end exactly at that joint.
  this.armKinematics.forEach((kin,i)=>{
   const hand=this.hands[i],side=i===0?'left':'right';
   const coordinated=['piano','piano-index'].includes(this.scenario)&&hand.sampleTips;
   const shoulder=coordinated?pianoShoulder(side):vec([i===0?-.22:.22,1.04,.34]);
   const elbowHint=coordinated?pianoElbowHint(side,hand.root.position):undefined;
   kin.solveIK({shoulder,wrist:hand.root.position.clone(),wristQuaternion:hand.root.quaternion.clone(),elbowHint});
   if(Object.keys(armOverrides[side]??{}).length)kin.setPose(armOverrides[side]);
   const points=kin.getJointPositions();hand.root.position.copy(points.wrist);hand.root.quaternion.copy(kin.solution.wristQuaternion);hand.setPose({});
   this.armRigs[i].update({wrist:hand.root,shoulder:points.shoulder,elbowPosition:points.elbow,wristAttachment:hand.getWristAttachment?.()});
  });
  // A held object follows the final FK wrist, including manual wrist/elbow DOFs.
  if(this.bottle&&attachment?.constraint==='rigid-grasp'){
   const m=right.root.matrix.clone().multiply(new THREE.Matrix4().fromArray(attachment.localMatrix));m.decompose(this.bottle.position,this.bottle.quaternion,this.bottle.scale);focus=[this.bottle.position.x,this.bottle.position.y+.12,this.bottle.position.z];
  }
  if(this.scenario==='piano'&&Object.values(armOverrides).some(v=>Object.keys(v).length)){this.keys.forEach(k=>k.pivot.rotation.x=0);attachment=null;phase='Arm joint check';}

  this.root.updateMatrixWorld(true);this.state={u,phase,attachment,focus,...(music?{music,pianoVariant:this.pianoVariant}:{}),armReach:this.armRigs.map(a=>({model:a.modelType??'procedural',reachable:a.reach.reachable,upperLength:a.reach.upperLength,forearmLength:a.reach.forearmLength,shoulderCorrection:a.reach.shoulderCorrection.toArray()})),spaceId:this.root.name,linkedEntity:this.anchor.name};return this.state;
 }
 exportState(){this.root.updateMatrixWorld(true);return {schema:'codeworld.egocentric-frame.v1',...this.state,scenario:this.scenario,armKinematics:this.armKinematics.map(k=>k.exportState()),anchorMatrix:this.anchor.matrixWorld.toArray(),spaceMatrix:this.root.matrixWorld.toArray(),hands:this.hands.map((h,i)=>({side:i===0?'left':'right',...(this.scenario==='piano-index'?{visible:h.root.visible}:{}),model:h.modelType??'procedural',wristMatrix:h.root.matrixWorld.toArray(),tips:h.getTipPositions().map(p=>p.toArray()),joints:h.fingers.map(f=>({name:f.name,matrices:f.bones.map(b=>b.matrixWorld.toArray())}))})),object:this.bottle?{id:'bottle/B1',matrix:this.bottle.matrixWorld.toArray()}:null,keys:this.keys.map((k,i)=>({id:i,note:k.note,matrix:k.pivot.matrixWorld.toArray(),angle:k.pivot.rotation.x}))};}
}
