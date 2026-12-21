import * as T from 'three';
import {WORKSHOP_POOL as C} from './workshop-pool-config.mjs';

// Fixed topology: animated water, stream and ripples use rigid transforms only.
// Compact recordings save flow anchors and time; replay never integrates the live clock.
export class WorkshopPool {
  constructor(scene) {
    this.elapsed = 0;
    this.anchorTime=0;this.anchorDepth=C.initialDepth;this.flowRate=1;
    this.root = new T.Group(); this.root.name = 'workshop-pool';
    this.root.position.fromArray(C.position); scene.add(this.root);
    this.meshes = []; this.colliders = [];
    this.materials = {
      shell: new T.MeshStandardMaterial({color:'#e4e7e3',roughness:.85}),
      tile: new T.MeshStandardMaterial({color:'#d2dcda',roughness:.75}),
      metal: new T.MeshStandardMaterial({color:'#8f9d9f',roughness:.28,metalness:.55}),
      water: new T.MeshStandardMaterial({color:'#b6cccc',roughness:.24,metalness:.12}),
      foam: new T.MeshStandardMaterial({color:'#f6faf8',roughness:.4}),
      dark: new T.MeshStandardMaterial({color:'#708182',roughness:.9}),
    };
    const box = (name,size,position,material='shell',solid=false) => {
      const m=this.mesh(name,new T.BoxGeometry(...size),material);m.position.fromArray(position);
      if(solid)this.colliders.push({key:m.userData.mainworldKey,entityKey:'workshop-pool',
        center:position.map((v,i)=>v+C.position[i]),half:size.map(v=>v/2),yaw:0,solid:true,walkable:true});
      return m;
    };
    box('basin/floor',[10.64,.18,6.64],[0,.09,0],'tile',true);
    for(const side of [-1,1]) {
      box('basin/side-'+side,[.32,1.5,6.64],[side*5.16,.93,0],'tile',true);
      box('deck/side-'+side,[1.68,1.68,10],[side*6.16,.84,0],'shell',true);
      box('coping/side-'+side,[.5,.08,6.8],[side*5.25,1.64,0]);
    }
    // Pool walls and walking deck have separate collision bounds; the interior stays open.
    box('basin/north',[10,1.5,.32],[0,.93,-3.16],'tile',true);
    box('deck/north',[10.64,1.68,1.68],[0,.84,-4.16],'shell',true);
    box('basin/south',[10,1.5,.32],[0,.93,3.16],'tile',true);
    box('deck/south',[10.64,1.68,1.68],[0,.84,4.16],'shell',true);
    box('coping/south',[10,.08,.5],[0,1.64,3.25]);
    box('coping/north',[10,.08,.5],[0,1.64,-3.25]);
    // Eight low steps provide a continuous walking route from the workshop to the rim.
    for(let i=0;i<8;i++) {
      const h=(i+1)*.21,z=-8.375+i*.45;
      box('stairs/step-'+i,[2.4,h,.46],[0,h/2,z],'shell',true);
      box('stairs/tread-'+i,[2.3,.008,.055],[0,h+.004,z-.17],'dark');
    }
    for(const side of [-1,1]) {
      this.pipe('stairs/rail-'+side,[[side*1.12,1,-8.4],[side*1.12,2.52,-5.15],[side*1.12,2.52,-4.6]],.028);
      for(const z of [-8.35,-6.1,-4.65]) {
        const foot=z<-5?Math.max(.21,(z+8.6)/3.6*1.68):1.68;
        this.segment('stairs/post-'+side+'-'+z,[side*1.12,foot,z],[side*1.12,foot+.84,z],.026,'metal');
      }
    }
    // U-shaped pool ladder: two continuous curved rails and four submerged treads.
    for(const side of [-1,1]) {
      const x=-2+side*.32;
      this.pipe('ladder/rail-'+side,[[x,1.69,-3.85],[x,2.35,-3.85],[x,2.56,-3.55],
        [x,2.55,-3.15],[x,2.26,-2.68],[x,.43,-2.68]],.035);
      box('ladder/anchor-'+side,[.16,.055,.18],[x,1.705,-3.85],'metal');
    }
    for(let i=0;i<4;i++) {
      const y=.5+i*.31;
      box('ladder/tread-'+i,[.66,.055,.22],[-2,y,-2.68],'metal',true);
      for(let j=0;j<3;j++)box('ladder/grip-'+i+'-'+j,[.58,.006,.013],[-2,y+.031,-2.75+j*.065],'dark');
    }
    // Fixed inlet pipe, with its outlet pointing down inside the basin.
    this.pipe('inlet/pipe',[[4.15,.14,-4.35],[4.15,2.65,-4.35],[4.15,2.92,-4.12],
      [4.15,2.92,-2.85],[4.15,2.7,-2.55],[4.15,2.5,-2.55]],.075);
    for(const y of [.32,1.2,2.2]) {
      const ring=this.mesh('inlet/collar-'+y,new T.TorusGeometry(.086,.012,8,20),'dark');
      ring.position.set(4.15,y,-4.35);ring.rotation.x=Math.PI/2;
    }
    this.stream=this.mesh('water/inlet-stream',new T.CylinderGeometry(.046,.062,1,12),'water');
    this.stream.position.set(4.15,0,-2.55);
    this.water=this.mesh('water/surface',new T.PlaneGeometry(9.98,5.98),'water');
    this.water.rotation.x=-Math.PI/2;
    this.ripples=Array.from({length:4},(_,i)=>{
      const m=this.mesh('water/ripple-'+i,new T.TorusGeometry(.19,.009,6,36),'foam');
      m.rotation.x=-Math.PI/2;return m;
    });
    this.drops=Array.from({length:8},(_,i)=>this.mesh('water/splash-'+i,new T.SphereGeometry(.022,6,4),'foam'));
    // Tile seams and level marks make the rising surface legible without textures.
    for(let x=-4;x<=4;x++)box('tile/floor-x-'+x,[.012,.006,6],[x,.184,0],'shell');
    for(let z=-2;z<=2;z++)box('tile/floor-z-'+z,[10,.006,.012],[0,.184,z],'shell');
    for(let i=0;i<7;i++) {
      const y=.28+i*.2;
      box('level/mark-'+i,[i%2?.18:.3,.024,.009],[-3.5,y,2.994],'dark');
      for(const side of [-1,1])box('tile/wall-'+side+'-'+i,[.009,.01,6],[side*4.997,y,0],'shell');
    }
    this.update();
  }

  mesh(name,geometry,material) {
    const m=new T.Mesh(geometry,this.materials[material]);m.name='workshop-pool/'+name;
    m.userData={mainworldKey:m.name,projectable:true};this.root.add(m);this.meshes.push(m);return m;
  }
  pipe(name,points,radius) {
    const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)),false,'centripetal');
    return this.mesh(name,new T.TubeGeometry(curve,64,radius,10,false),'metal');
  }
  segment(name,a,b,radius,material) {
    const from=new T.Vector3(...a),to=new T.Vector3(...b),delta=to.clone().sub(from);
    const m=this.mesh(name,new T.CylinderGeometry(radius,radius,delta.length(),10),material);
    m.position.copy(from.add(to).multiplyScalar(.5));m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return m;
  }
  parameters() {return {anchorTime:this.anchorTime,anchorDepth:this.anchorDepth,flowRate:this.flowRate};}
  capture() {return {...this.parameters(),elapsed:this.elapsed};}
  restoreParameters(state) {
    this.anchorTime=state?.anchorTime??0;this.anchorDepth=state?.anchorDepth??C.initialDepth;this.flowRate=state?.flowRate??1;
  }
  restore(state) {this.restoreParameters(state);this.setTime(state?.elapsed??0);}
  setTime(time) {this.elapsed=Math.max(0,Number(time));this.update();}
  setFlowRate(rate,time=this.elapsed) {
    if(!Number.isFinite(rate)||rate<0||rate>4)throw Error('Flow rate must be between 0× and 4×');
    this.setTime(time);this.anchorDepth=this.state().depth;this.anchorTime=time;this.flowRate=rate;this.update();
  }
  step(dt) {this.elapsed+=Math.max(0,dt);this.update();}
  state() {
    const amount=this.anchorDepth+Math.max(0,this.elapsed-this.anchorTime)*C.risePerSecond*this.flowRate;
    const full=amount>=C.maxDepth-1e-9,depth=full?C.maxDepth:amount,flowing=!full&&this.flowRate>0;
    return {elapsed:this.elapsed,depth,waterY:C.position[1]+C.floor+depth,
      flowRate:this.flowRate,risePerSecond:flowing?C.risePerSecond*this.flowRate:0,
      full,autoClosed:full,filling:flowing,flowing,valveOpen:flowing,
      remainingSeconds:this.flowRate>0?(C.maxDepth-depth)/(C.risePerSecond*this.flowRate):null,position:[...C.position]};
  }
  update() {
    const s=this.state(),y=C.floor+s.depth;
    this.water.position.y=y;this.stream.position.y=(2.5+y)/2;this.stream.scale.y=2.5-y;
    this.stream.visible=s.flowing;this.stream.scale.x=this.stream.scale.z=Math.sqrt(this.flowRate);
    this.ripples.forEach((m,i)=>{const phase=(this.elapsed*.8+i/4)%1;
      m.visible=s.flowing;
      // Keep the largest ripple inside the inlet corner of the pool.
      m.position.set(4.15,y+.012+i*.001,-2.55);m.scale.setScalar(.25+phase*1.9);
    });
    this.drops.forEach((m,i)=>{const t=(this.elapsed*2+i/8)%1,a=i*Math.PI/4,r=.035+.18*t;
      m.visible=s.flowing;
      m.position.set(4.15+Math.cos(a)*r,y+.015+.18*4*t*(1-t),-2.55+Math.sin(a)*r);
      m.scale.setScalar(.7+.3*(1-t));
    });
    this.root.updateMatrixWorld(true);
  }
  setTheme(theme) {
    const colors=theme==='semantic'?{shell:'#dad5c8',tile:'#c0d6d5',water:'#65b8c3'}:
      {shell:'#e4e7e3',tile:'#d2dcda',water:'#b6cccc'};
    for(const [k,color] of Object.entries(colors))this.materials[k].color.set(color);
  }
}
