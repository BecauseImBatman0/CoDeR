import * as T from 'three';
import {CUP_FILL as C} from './cup-fill-config.mjs';

// Alpha glass stays compatible with the existing beauty/depth recording pipeline.
// Fixed meshes and time/flow anchors preserve every fill state during offline replay.
export class CupFill {
  constructor(scene) {
    this.elapsed=0;this.anchorTime=0;this.anchorDepth=0;this.flowRate=1;
    this.root=new T.Group();this.root.name='cup-fill';this.root.position.fromArray(C.position);scene.add(this.root);
    this.meshes=[];this.colliders=[];
    this.materials={
      white:new T.MeshStandardMaterial({color:'#e3e7e5',roughness:.85}),
      metal:new T.MeshStandardMaterial({color:'#83989b',metalness:.6,roughness:.22}),
      dark:new T.MeshStandardMaterial({color:'#809596',roughness:.9}),
      glass:new T.MeshStandardMaterial({color:'#d9edef',roughness:.12,metalness:.05,transparent:true,opacity:.16,depthWrite:false,side:T.DoubleSide}),
      edge:new T.MeshStandardMaterial({color:'#95b8bd',roughness:.2,transparent:true,opacity:.65,depthWrite:false}),
      water:new T.MeshStandardMaterial({color:'#79bfc8',roughness:.16,metalness:.05,transparent:true,opacity:.65,depthWrite:false}),
      foam:new T.MeshStandardMaterial({color:'#e5f9fa',roughness:.3}),
    };
    const box=(key,size,pos,mat='white',solid=false)=>{
      const m=this.mesh(key,new T.BoxGeometry(...size),mat);m.position.fromArray(pos);
      if(solid)this.colliders.push({key:m.name,entityKey:'cup-fill',center:pos.map((v,i)=>v+C.position[i]),half:size.map(v=>v/2),yaw:0,solid:true,walkable:false});
      return m;
    };
    box('table/top',[1.2,.06,.8],[0,1.1,0],'white',true);
    for(const x of [-.5,.5])for(const z of [-.3,.3])box(`table/leg-${x}-${z}`,[.055,1.07,.055],[x,.535,z],'metal',true);
    // A small draining tray and contrasting inset make the clear vessel readable.
    box('tray/base',[.32,.009,.30],[0,1.134,.16],'dark');
    for(let i=0;i<9;i++)box('tray/rib-'+i,[.012,.004,.28],[-.14+i*.035,1.140,.16]);
    const cupPosition=new T.Vector3(...C.cup);
    // Hollow open mouth, continuous inner/outer walls and a solid glass base.
    const profile=[[0,0],[.043,0],[.043,C.height],[C.innerRadius,C.height],
      [C.innerRadius,C.bottom],[0,C.bottom]].map(p=>new T.Vector2(...p));
    this.glass=this.mesh('glass/shell',new T.LatheGeometry(profile,64),'glass');this.glass.position.copy(cupPosition);
    for(const [name,y,r] of [['lip',C.height,.041],['base',.004,.041]]) {
      const m=this.mesh('glass/'+name,new T.TorusGeometry(r,.0015,8,64),'edge');m.rotation.x=Math.PI/2;m.position.copy(cupPosition);m.position.y+=y;
    }
    // Graduations are physical narrow marks on the front face, not a texture.
    for(let i=1;i<=5;i++)box('glass/mark-'+i,[i%2?.011:.017,.001,.0007],[-.016,C.cup[1]+.015+i*.023,C.cup[2]+.0405],'dark');
    const curve=new T.CatmullRomCurve3([[.20,1.13,-.12],[.20,1.47,-.12],[.16,1.57,-.09],[.05,1.57,.11],[0,1.54,.16],[0,C.outlet,.16]].map(p=>new T.Vector3(...p)),false,'centripetal');
    this.mesh('tap/pipe',new T.TubeGeometry(curve,48,.015,12,false),'metal');
    const mount=this.mesh('tap/mount',new T.CylinderGeometry(.035,.04,.018,24),'metal');mount.position.set(.20,1.14,-.12);
    this.valve=box('tap/lever',[.065,.012,.015],[.20,1.22,-.12],'metal');
    this.water=this.mesh('water/body',new T.CylinderGeometry(C.waterRadius,C.waterRadius,1,64),'water');
    this.water.position.copy(cupPosition);
    this.meniscus=this.mesh('water/meniscus',new T.TorusGeometry(C.waterRadius-.001,.0009,8,64),'water');
    this.meniscus.rotation.x=Math.PI/2;
    this.stream=this.mesh('water/stream',new T.CylinderGeometry(.0035,.0045,1,12),'water');
    this.ripples=Array.from({length:3},(_,i)=>{const m=this.mesh('water/ripple-'+i,new T.TorusGeometry(.01,.00055,6,32),'foam');m.rotation.x=Math.PI/2;return m;});
    this.drops=Array.from({length:6},(_,i)=>this.mesh('water/drop-'+i,new T.SphereGeometry(.0015,6,4),'foam'));
    this.update();
  }
  mesh(key,geometry,material) {
    const m=new T.Mesh(geometry,this.materials[material]);m.name='cup-fill/'+key;
    m.userData={mainworldKey:m.name,projectable:true};this.root.add(m);this.meshes.push(m);return m;
  }
  parameters(){return {anchorTime:this.anchorTime,anchorDepth:this.anchorDepth,flowRate:this.flowRate};}
  capture(){return {...this.parameters(),elapsed:this.elapsed};}
  restoreParameters(s){this.anchorTime=s?.anchorTime??0;this.anchorDepth=s?.anchorDepth??0;this.flowRate=s?.flowRate??1;}
  restore(s){this.restoreParameters(s);this.setTime(s?.elapsed??0);}
  setTime(t){this.elapsed=Math.max(0,Number(t));this.update();}
  setFlowRate(rate,time=this.elapsed){
    if(!Number.isFinite(rate)||rate<0||rate>4)throw Error('Flow rate must be between 0× and 4×');
    this.setTime(time);this.anchorDepth=this.state().depth;this.anchorTime=time;this.flowRate=rate;this.update();
  }
  restart(time){this.anchorTime=time;this.anchorDepth=0;if(this.flowRate===0)this.flowRate=1;this.setTime(time);}
  state(){
    const amount=this.anchorDepth+Math.max(0,this.elapsed-this.anchorTime)*C.risePerSecond*this.flowRate;
    const full=amount>=C.maxDepth-1e-9,depth=full?C.maxDepth:amount,flowing=!full&&this.flowRate>0;
    return {elapsed:this.elapsed,depth,volumeMl:Math.PI*C.waterRadius**2*depth*1e6,
      waterY:C.position[1]+C.cup[1]+C.bottom+depth,flowRate:this.flowRate,full,flowing,autoClosed:full};
  }
  update(){
    const s=this.state(),floor=C.cup[1]+C.bottom,top=floor+s.depth;
    this.water.visible=this.meniscus.visible=s.depth>1e-8;
    this.water.position.set(C.cup[0],floor+s.depth/2,C.cup[2]);this.water.scale.y=Math.max(1e-8,s.depth);
    this.meniscus.position.set(C.cup[0],top,C.cup[2]);
    this.stream.position.set(C.cup[0],(C.outlet+top)/2,C.cup[2]);this.stream.scale.set(Math.sqrt(this.flowRate),C.outlet-top,Math.sqrt(this.flowRate));this.stream.visible=s.flowing;
    this.valve.rotation.y=s.flowing?Math.PI/2:0;
    this.ripples.forEach((m,i)=>{const t=(this.elapsed*1.5+i/3)%1;m.visible=s.flowing;m.position.set(C.cup[0],top+.0008+i*.0002,C.cup[2]);m.scale.setScalar(.25+t*2.8);});
    this.drops.forEach((m,i)=>{const t=(this.elapsed*3+i/6)%1,a=i*Math.PI/3,r=.003+.018*t;m.visible=s.flowing;m.position.set(C.cup[0]+Math.cos(a)*r,top+.003+.014*4*t*(1-t),C.cup[2]+Math.sin(a)*r);});
    this.root.updateMatrixWorld(true);
  }
  setTheme(theme){this.materials.white.color.set(theme==='semantic'?'#d6d1c4':'#e3e7e5');}
}
