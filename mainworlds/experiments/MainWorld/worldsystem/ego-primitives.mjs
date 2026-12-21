// Geometry and arm solver adapted from smplh-ego-world/shared/ego-world.mjs.
// Source motion and model assets are imported without alteration.
import * as T from 'three';
const V=a=>new T.Vector3(...a);
export function buildEgoProps(id,scene){
const white=new T.MeshStandardMaterial({color:0xe4e4e4,roughness:.87});
const pale=new T.MeshStandardMaterial({color:0xf3f3f3,roughness:.78});
const inset=new T.MeshStandardMaterial({color:0xc3c3c3,roughness:.9});
const soft=new T.MeshStandardMaterial({color:0xd4d4d4,roughness:.95});
function mesh(g,p=[0,0,0],m=white,parent=scene,name=''){const o=new T.Mesh(g,m);o.position.fromArray(p);o.castShadow=o.receiveShadow=true;o.name=name;parent.add(o);return o;}
const box=(size,p,m=white,parent=scene,name='')=>mesh(new T.BoxGeometry(...size),p,m,parent,name);
const cylinder=(r1,r2,h,p,m=white,parent=scene,name='')=>mesh(new T.CylinderGeometry(r1,r2,h,48),p,m,parent,name);
let object=new T.Group();object.name='interaction/'+id;scene.add(object);
if(['bottle-pickup','phone-pickup'].includes(id)){
 if(id==='bottle-pickup'){box([1.5,.055,.78],[0,.7325,-.58],white,scene,'table/top');
 for(const x of [-.65,.65])for(const z of [-.90,-.26])box([.055,.71,.055],[x,.35,z],white,scene,'table/leg');
 }
 if(id==='bottle-pickup'){
  cylinder(.033,.034,.17,[0,-.015,0],pale,object,'bottle/body');
  cylinder(.016,.033,.035,[0,.0875,0],pale,object,'bottle/shoulder');
  cylinder(.016,.016,.024,[0,.117,0],white,object,'bottle/neck');
  cylinder(.019,.019,.018,[0,.137,0],white,object,'bottle/cap');
  for(const y of [-.083,-.07,.035]){const r=mesh(new T.TorusGeometry(.0338,.0011,8,64),[0,y,0],white,object);r.rotation.x=Math.PI/2;}
 }else{
  const shape=new T.Shape(),w=.076,h=.153,r=.009;
  shape.moveTo(-w/2+r,-h/2);shape.lineTo(w/2-r,-h/2);shape.quadraticCurveTo(w/2,-h/2,w/2,-h/2+r);shape.lineTo(w/2,h/2-r);shape.quadraticCurveTo(w/2,h/2,w/2-r,h/2);shape.lineTo(-w/2+r,h/2);shape.quadraticCurveTo(-w/2,h/2,-w/2,h/2-r);shape.lineTo(-w/2,-h/2+r);shape.quadraticCurveTo(-w/2,-h/2,-w/2+r,-h/2);
  mesh(new T.ExtrudeGeometry(shape,{depth:.008,bevelEnabled:true,bevelThickness:.0015,bevelSize:.0015,bevelSegments:3,steps:1}),[0,0,-.004],white,object,'phone/body');
  box([.067,.137,.001],[0,0,.006],soft,object,'phone/screen');
  box([.021,.002,.001],[0,.063,.007],inset,object,'phone/speaker');
  box([.023,.0018,.001],[0,-.060,.007],pale,object,'phone/home-indicator');
  box([.002,.021,.004],[.039,.020,0],inset,object,'phone/side-button');
 }
}
if(id==='door-push'){
 const hinge=[-.43,0,-.34];
 box([.075,2.12,.13],[-.477,1.06,-.34],white);box([.075,2.12,.13],[.447,1.06,-.34],white);box([1.0,.075,.13],[-.015,2.1,-.34],white);
 box([1.5,2.8,.10],[-1.26,1.4,-.37],white);box([1.5,2.8,.10],[1.23,1.4,-.37],white);
 box([.84,2.04,.045],[.42,1.035,0],white,object,'door/panel');
 for(const y of [.55,1.55])box([.62,.76,.008],[.42,y,.026],pale,object,'door/inset');
 box([.055,.20,.009],[.73,1.03,.029],inset,object,'door/handle-plate');
 const handle=cylinder(.012,.012,.125,[.69,1.07,.065],white,object,'door/lever');handle.rotation.z=Math.PI/2;
 cylinder(.011,.011,.06,[.75,1.07,.04],white,object).rotation.x=Math.PI/2;
 box([.03,.32,.007],[.50,1.25,.028],soft,object,'door/push-plate');
 for(const y of [.25,1.03,1.85])cylinder(.013,.013,.095,[0,y,0],inset,object,'door/hinge');
}
if(id==='steering-wheel'){
 buildSteeringWheel(object,white);
 box([1.5,.21,.34],[0,1.02,-.69],white,scene,'dashboard');
 box([.46,.11,.018],[0,1.14,-.51],inset,scene,'dashboard/instruments');
 for(const x of [-.13,.13]){const dial=cylinder(.047,.047,.008,[x,1.14,-.493],pale,scene);dial.rotation.x=Math.PI/2;}
 box([1.6,.045,1.0],[0,.85,-.55],soft);box([.075,1.1,.075],[-.67,1.6,-.65]);box([.075,1.1,.075],[.67,1.6,-.65]);
}
return {object,materials:{white,pale,inset,soft}};
}
export function solveEgoArm(id,current,h,arm,shoulder,side){
 const wrist=h.root.position,delta=wrist.clone().sub(shoulder),requested=delta.length(),d=Math.max(.06,Math.min(.585,requested)),dir=delta.normalize();
 const corrected=shoulder.clone();if(requested>d)wrist.copy(shoulder).addScaledVector(dir,d);
 h.root.updateWorldMatrix(true,true);
 const upper=.31,lower=.28,along=(upper*upper-lower*lower+d*d)/(2*d),height=Math.sqrt(Math.max(0,upper*upper-along*along));
 const back=V([0,0,1]).applyQuaternion(h.root.quaternion);
 const bend=id==='hands-raise'?V([side==='right'?.55:-.55,-1,.15]).addScaledVector(back,.65):back.clone();bend.addScaledVector(dir,-bend.dot(dir));if(bend.lengthSq()<1e-8)bend.set(side==='right'?1:-1,-.1,0).addScaledVector(dir,-bend.dot(dir));bend.normalize();
 // The current phone motion always supplies the saved manual elbow pole.
 const manualPole=current.armPoleDegrees?.[side==='right'?1:0];
 if(Number.isFinite(manualPole)){const perpendicular=dir.clone().cross(bend).normalize(),theta=T.MathUtils.degToRad(manualPole);bend.multiplyScalar(Math.cos(theta)).addScaledVector(perpendicular,Math.sin(theta));}
 const elbow=corrected.clone().addScaledVector(dir,along).addScaledVector(bend,height);
 arm.update({wrist:h.root,shoulder:corrected,elbowPosition:elbow,wristAttachment:h.getWristAttachment()});
 const lowerDirection=elbow.clone().sub(wrist).normalize(),wristBendDegrees=T.MathUtils.radToDeg(Math.acos(T.MathUtils.clamp(lowerDirection.dot(back),-1,1)));
 return {wristBendDegrees,shoulder:corrected.toArray(),elbow:elbow.toArray(),wrist:wrist.toArray(),upperLength:upper,forearmLength:lower,shoulderCorrection:corrected.distanceTo(shoulder)};
}

// Shared wheel only: cabin integration must not import the workshop dashboard.
export function buildSteeringWheel(parent,material=new T.MeshStandardMaterial({color:0xe4e4e4,roughness:.87})){
 const add=(geometry,name,position)=>{const mesh=new T.Mesh(geometry,material);mesh.name='steering/'+name;mesh.position.fromArray(position);parent.add(mesh);return mesh;};
 add(new T.TorusGeometry(.18,.0165,16,96),'rim',[0,0,0]);
 add(new T.CylinderGeometry(.061,.061,.05,48),'hub',[0,0,-.008]).rotation.x=Math.PI/2;
 for(const a of [0,Math.PI,Math.PI*1.5])add(new T.BoxGeometry(.126,.025,.028),'spoke',[Math.cos(a)*.105,Math.sin(a)*.105,-.008]).rotation.z=a;
 return parent;
}
