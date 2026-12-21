import * as T from 'three';
import {bevelBox,outlinedPlate,beam,batchParts} from './geometry.mjs';

// Equipment is additional geometry over the original SMPL-H surface.
export function buildEquipment(parent,id){
  const root=new T.Group();root.name='equipment';parent.add(root);
  const materials={shell:new T.MeshStandardMaterial({color:'#adb6a7',roughness:.79}),cloth:new T.MeshStandardMaterial({color:'#bbc3b3',roughness:.98}),trim:new T.MeshStandardMaterial({color:'#788572',roughness:.87}),buckle:new T.MeshStandardMaterial({color:'#d4d9cd',roughness:.47,metalness:.12}),glass:new T.MeshStandardMaterial({color:'#84968d',roughness:.25,metalness:.14})};
  const helmet=new T.Group(),vest=new T.Group(),belt=new T.Group();helmet.name='helmet';vest.name='plate-carrier';belt.name='utility-belt';root.add(helmet,vest,belt);
  const add=(group,name,g,p,m='cloth',rot=[0,0,0])=>{const mesh=new T.Mesh(g,materials[m]);mesh.name=name;mesh.position.fromArray(p);mesh.rotation.set(...rot);mesh.userData.equipment=true;group.add(mesh);return mesh;};
  const box=(g,n,size,p,m='cloth',rot)=>add(g,n,bevelBox(size,.006),p,m,rot);
  const shell=new T.SphereGeometry(1,32,16,0,Math.PI*2,0,Math.PI*.59);shell.scale(.137,.164,.155);add(helmet,'ballistic-shell',shell,[0,.11,0],'shell');
  const inner=new T.SphereGeometry(1,32,12,0,Math.PI*2,0,Math.PI*.59);inner.scale(.129,.156,.147);const innerMesh=add(helmet,'inner-shell',inner,[0,.11,0],'trim');innerMesh.material=innerMesh.material.clone();innerMesh.material.side=T.BackSide;
  const rim=new T.TorusGeometry(.142,.008,8,48);rim.scale(.95,1.04,1);add(helmet,'reinforced-rim',rim,[0,.065,0],'trim',[Math.PI/2,0,0]);
  box(helmet,'front-mount',[.043,.037,.014],[0,.164,.133],'buckle',[-.24,0,0]);
  box(helmet,'mount-slot',[.02,.014,.016],[0,.162,.142],'trim');
  for(const side of [-1,1]){
    box(helmet,'side-rail/'+side,[.016,.025,.095],[side*.133,.086,-.005],'trim');
    for(const z of [-.03,.025])add(helmet,'rail-bolt/'+side+'/'+z,new T.CylinderGeometry(.005,.005,.003,10),[side*.143,.086,z],'buckle',[0,0,Math.PI/2]);
    add(helmet,'chin-strap/'+side,beam([side*.112,.07,.02],[side*.067,-.065,.104],.008),[0,0,0],'trim');
    box(helmet,'ear-protection/'+side,[.035,.072,.057],[side*.132,.007,0],'shell',[0,0,side*.1]);
    box(helmet,'goggle-lens/'+side,[.074,.043,.018],[side*.044,.048,.138],'glass',[0,side*.12,0]);
    box(helmet,'goggle-frame/'+side,[.081,.052,.012],[side*.044,.048,.128],'trim',[0,side*.12,0]);
  }
  box(helmet,'goggle-bridge',[.024,.012,.025],[0,.055,.142],'trim');
  box(helmet,'chin-buckle',[.028,.018,.012],[0,-.063,.104],'buckle');
  const outline=[[-.14,-.22],[.14,-.22],[.17,-.10],[.17,.12],[.11,.20],[-.11,.20],[-.17,.12],[-.17,-.10]];
  add(vest,'front-armored-panel',outlinedPlate(outline,.055,.012),[0,0,.124],'cloth');
  add(vest,'rear-armored-panel',outlinedPlate(outline,.046,.012),[0,0,-.145],'shell');
  for(const side of [-1,1]){
    box(vest,'side-cummerbund/'+side,[.045,.18,.27],[side*.162,-.08,-.015],'trim');
    box(vest,'padded-shoulder/'+side,[.067,.042,.29],[side*.117,.194,-.012],'cloth',[0,0,side*.09]);
    box(vest,'shoulder-buckle/'+side,[.044,.045,.016],[side*.113,.134,.16],'buckle');
    box(vest,'shoulder-webbing/'+side,[.031,.115,.019],[side*.113,.119,.166],'trim');
  }
  for(let row=0;row<4;row++)for(let col=0;col<5;col++)box(vest,`molle/${row}/${col}`,[.046,.014,.01],[-.118+col*.059,.055-row*.052,.16],'trim');
  for(let i=0;i<3;i++){
    const x=(i-1)*.095;box(vest,'magazine-pouch/'+i,[.077,.132,.055],[x,-.128,.19],'cloth');
    box(vest,'pouch-flap/'+i,[.079,.035,.016],[x,-.08,.223],'shell');
    box(vest,'pouch-closure/'+i,[.015,.069,.008],[x,-.118,.231],'trim');
    box(vest,'magazine-top/'+i,[.045,.019,.033],[x,-.056,.195],'trim');
  }
  box(vest,'identity-patch',[.112,.039,.006],[0,.116,.159],'trim');
  for(let i=0;i<=id;i++)box(vest,'patch-mark/'+i,[.008,.019,.003],[-.04+i*.015,.116,.164],'buckle');
  box(vest,'radio',[.047,.095,.026],[-.149,.041,.18],'trim');
  add(vest,'radio-antenna',beam([-.149,.087,.18],[-.149,.22,.18],.003),[0,0,0],'trim');
  for(const side of [-1,1]){
    box(belt,'belt-side/'+side,[.043,.048,.30],[side*.176,0,.015],'trim');
    box(belt,'utility-pouch/'+side,[.075,.10,.092],[side*.187,-.03,-.025],'cloth');
  }
  box(belt,'belt-front',[.35,.048,.025],[0,0,.17],'trim');box(belt,'belt-buckle',[.05,.035,.014],[0,0,.19],'buckle');
  batchParts(root);
  const hits=[];root.traverse(o=>{if(o.isMesh){o.userData.enemyId=id;hits.push(o);}});
  return {root,helmet,vest,belt,hits,pose(joints){helmet.position.fromArray(joints,15*3);vest.position.fromArray(joints,9*3);vest.position.y-=.01;belt.position.fromArray(joints,0);belt.position.y-=.06;}};
}
