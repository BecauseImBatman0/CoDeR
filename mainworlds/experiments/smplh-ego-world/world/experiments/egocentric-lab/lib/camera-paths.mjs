import * as THREE from 'three';
const clamp=THREE.MathUtils.clamp, lerp=THREE.MathUtils.lerp;
export const smooth=(a,b,t)=>{const u=clamp((t-a)/(b-a),0,1);return u*u*(3-2*u);};
export const CAMERA_PATHS=[
 {id:'task',title:'Follow Hands & Object',kind:'egocentric',description:'Gaze follows hands and target object with natural pitch and subtle body sway'},
 {id:'look',title:'Look Down / Up / Around',kind:'egocentric',description:'Look up from the desk toward the window and back to the hands with yaw and pitch motion'},
 {id:'lean',title:'Lean In Closer',kind:'egocentric',description:'Lean forward, shift laterally, and lower eye height to inspect the held object before pulling back'},
 {id:'turn',title:'Wide Look Around',kind:'egocentric',description:'Over 90 deg horizontal scan combined with pitch and torso lean'},
 {id:'rise',title:'Crouch / Stand Up',kind:'egocentric',description:'Eye height rises from 1.08 m to 1.50 m while keeping focus on the interaction target'},
 {id:'arc',title:'Rising Arc',kind:'detached',description:'Detached camera rises along a 140 deg arc, approaches, and descends toward the desk'},
 {id:'approach',title:'Wide to Hand Close-Up',kind:'detached',description:'Camera descends from a wide room view along a 3D curve into a hand close-up'}
];
export function cameraPose(id,u,focus=[0,.91,-.32],{scenario='bottle'}={}){
 if(scenario==='piano-index'&&id==='task')return {eye:[.24610811656275915,1.3123851780063212,-.013565698297253487],target:[.25,.95,-.245],fov:58,up:[0,1,0]};
 const a=u*Math.PI*2, base=scenario==='piano'?[0,1.43,-.10]:scenario==='gestures'?[0,1.21,.10]:[0,1.17,.12], eye=new THREE.Vector3(...base), target=new THREE.Vector3(...(scenario==='piano'?[0,.855,-.26]:focus));
 if(id==='task'&&scenario!=='piano') {eye.x=.009*Math.sin(a);eye.y+=.008*Math.sin(a*.5);target.x+=.006*Math.sin(a);}
 if(id==='look'||id==='turn'){
  const yaw=(id==='turn'?58:27)*Math.PI/180*Math.sin(a-Math.PI/2), pitch=(-28+32*Math.sin(a-.45))*Math.PI/180;
  eye.x=.045*Math.sin(a); eye.y+=.055*Math.sin(a*.5);eye.z+=.035*Math.cos(a);
  target.copy(eye).add(new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch)));
 }
 if(id==='lean'){const s=Math.sin(Math.PI*u)**2;eye.set(.065*Math.sin(a),base[1]-(scenario==='piano'?.12:.06)*s,base[2]-.045*s);target.x+=.012*Math.sin(a);}
 if(id==='rise'){eye.set(.045*Math.sin(a),1.08+.42*(.5-.5*Math.cos(a)),.53-.1*Math.sin(Math.PI*u));}
 if(id==='arc'){const angle=THREE.MathUtils.degToRad(-70+140*u),r=1.35+.20*Math.cos(a);eye.set(Math.sin(angle)*r,1.35+1.0*Math.sin(Math.PI*u),Math.cos(angle)*r-.35);target.set(0,.84,-.32);}
 if(id==='approach'){const s=smooth(0,.8,u);eye.set(lerp(1.05,-.10,s)+.12*Math.sin(a),lerp(2.05,1.14,s),lerp(1.5,.29,s));target.set(0,.86,-.32);}
 if(!CAMERA_PATHS.some(p=>p.id===id))throw Error('Unknown camera path: '+id);
 return {eye:eye.toArray(),target:target.toArray(),fov:id==='arc'?56:scenario==='piano'?68:62,up:[0,1,0]};
}
export function describePath(id,frames=124){return describePoses(Array.from({length:frames},(_,i)=>cameraPose(id,i/(frames-1))),id);}
export function describePoses(poses,id='custom'){const frames=poses.length;let distance=0;const yaw=[],pitch=[];
 poses.forEach((p,i)=>{const d=p.target.map((x,j)=>x-p.eye[j]);yaw.push(Math.atan2(d[0],-d[2])*180/Math.PI);pitch.push(Math.atan2(d[1],Math.hypot(d[0],d[2]))*180/Math.PI);if(i)distance+=Math.hypot(...p.eye.map((x,j)=>x-poses[i-1].eye[j]));});
 const span=a=>Math.max(...a)-Math.min(...a);
 return {id,frames,yawRangeDegrees:span(yaw),pitchRangeDegrees:span(pitch),heightRangeMeters:span(poses.map(p=>p.eye[1])),distanceMeters:distance,poses};
}
