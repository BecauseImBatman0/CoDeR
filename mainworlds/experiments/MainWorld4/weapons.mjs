import * as T from 'three';
import {bevelBox,outlinedPlate,beam,batchParts} from './geometry.mjs';

// Authored fictional game assets, with individually named mechanical details.
export function buildGun(id){
  const root=new T.Group();root.name='weapon/'+id;
  const materials={metal:new T.MeshStandardMaterial({color:'#bfc5c2',roughness:.36,metalness:.28}),dark:new T.MeshStandardMaterial({color:'#66716d',roughness:.74}),pale:new T.MeshStandardMaterial({color:'#e2e5df',roughness:.5,metalness:.16}),inset:new T.MeshStandardMaterial({color:'#4c5854',roughness:.58}),lens:new T.MeshStandardMaterial({color:'#728e84',roughness:.17,metalness:.45})};
  const add=(name,g,p=[0,0,0],m='metal',rotation=[0,0,0],parent=root)=>{const o=new T.Mesh(g,materials[m]);o.name=name;o.position.fromArray(p);o.rotation.set(...rotation);parent.add(o);return o;};
  const box=(name,size,p,m='metal',rotation=[0,0,0],parent=root,b=.002)=>add(name,bevelBox(size,b),p,m,rotation,parent);
  const cylinder=(name,r,len,p,m='metal',rotation=[Math.PI/2,0,0],parent=root,segments=24)=>add(name,new T.CylinderGeometry(r,r,len,segments),p,m,rotation,parent);
  const ring=(name,r,t,p,m='metal',parent=root)=>add(name,new T.TorusGeometry(r,t,8,32),p,m,[0,0,0],parent);
  const screw=(name,p,side=1,parent=root)=>{cylinder(name,.0038,.002,p,'metal',[0,0,Math.PI/2],parent,12);box(name+'/slot',[.0025,.0012,.004],[p[0]+side*.0014,p[1],p[2]],'inset',[0,0,0],parent,.0002);};
  const guard=(name,points,parent=root)=>{for(let i=1;i<points.length;i++)add(name+'/'+i,beam(points[i-1],points[i],.0034,10),[0,0,0],'dark',[0,0,0],parent);};
  let muzzle,slide=null,bolt=null;
  if(id==='pistol'){
    slide=new T.Group();slide.name='slide';root.add(slide);
    box('chamfered-slide',[.046,.049,.219],[0,.014,-.044],'metal',[0,0,0],slide,.004);
    box('slide-top-flat',[.033,.004,.18],[0,.041,-.052],'pale',[0,0,0],slide);
    box('polymer-frame',[.042,.028,.182],[0,-.026,-.029],'dark');
    const gripShape=[[-.021,-.035],[.019,-.035],[.019,-.072],[.013,-.142],[-.023,-.141],[-.027,-.071]];
    add('contoured-backstrap',outlinedPlate(gripShape,.052,.003),[0,0,.04],'dark',[-.12,0,0]);
    box('magazine-floorplate',[.043,.008,.058],[-.006,-.142,.049],'inset');
    for(const side of [-1,1]){
      box('grip-panel/'+side,[.003,.075,.036],[side*.023,-.098,.046],'metal',[-.12,0,0]);
      for(let row=0;row<11;row++)for(let col=0;col<5;col++){
        const g=new T.OctahedronGeometry(.0017,0);add(`grip-stipple/${side}/${row}/${col}`,g,[side*.0255,-.062-row*.0064,.032+col*.006],'dark');
      }
      for(let i=0;i<8;i++)box('rear-serration/'+side+'/'+i,[.003,.035,.0025],[side*.024,.011,.010+i*.007],'inset',[0,0,.12*side],slide,.0005);
      for(let i=0;i<4;i++)box('front-serration/'+side+'/'+i,[.0025,.029,.0025],[side*.024,.008,-.136+i*.008],'dark',[0,0,0],slide,.0004);
      box('rear-sight/'+side,[.011,.010,.017],[side*.015,.050,.040],'inset',[0,0,0],slide);
      cylinder('rear-sight-dot/'+side,.0015,.001,[side*.015,.052,.049],'pale',[Math.PI/2,0,0],slide,10);
      screw('frame-pin/'+side,[side*.023,-.027,.002],side);
    }
    box('front-sight',[.006,.010,.012],[0,.049,-.139],'inset',[0,0,0],slide);
    cylinder('front-sight-dot',.0014,.001,[0,.052,-.131],'pale',[Math.PI/2,0,0],slide,10);
    box('ejection-port',[.003,.02,.047],[.024,.022,-.038],'inset',[0,0,0],slide);
    box('barrel-hood',[.002,.014,.031],[.026,.024,-.038],'pale',[0,0,0],slide);
    cylinder('barrel',.013,.208,[0,.012,-.074]);ring('muzzle-crown',.0102,.0028,[0,.012,-.179]);
    cylinder('recessed-bore',.008,.003,[0,.012,-.177],'inset');
    cylinder('recoil-guide',.005,.026,[0,-.017,-.129],'metal');
    box('slide-release',[.007,.005,.026],[-.024,-.019,.015],'metal');
    box('takedown-latch',[.004,.008,.013],[-.024,-.027,-.041],'inset');
    box('mag-release',[.004,.01,.009],[-.026,-.058,.018],'inset');
    guard('rounded-trigger-guard',[[0,-.034,-.070],[0,-.066,-.071],[0,-.078,-.059],[0,-.078,-.016],[0,-.066,-.005],[0,-.038,-.005]]);
    guard('curved-trigger',[[0,-.033,-.019],[0,-.049,-.027],[0,-.063,-.019]]);
    for(let i=0;i<3;i++)box('underbarrel-rail/'+i,[.032,.005,.006],[0,-.043,-.08+i*.013],'dark');
    muzzle=[0,.012,-.183];
  }else{
    const sniper=id==='sniper';
    box('upper-receiver',[.067,.059,.245],[0,.013,-.011],'metal',[0,0,0],root,.004);
    box('lower-receiver',[.063,.046,.165],[0,-.034,.015],'pale',[0,0,0],root,.004);
    cylinder('buffer-tube',.027,.16,[0,.011,.175],'inset');
    box('adjustable-stock',[.065,.074,.14],[0,-.010,.261],'dark',[.08,0,0],root,.004);
    box('cheek-rest',[.073,.03,.16],[0,.039,.257],'metal',[0,0,0],root,.004);
    box('stock-heel',[.072,.128,.025],[0,-.029,.34],'dark',[.05,0,0],root,.004);
    for(let i=0;i<10;i++)box('rubber-butt-rib/'+i,[.072,.003,.005],[0,.026-i*.011,.355],'inset');
    box('stock-adjustment-lever',[.038,.012,.075],[0,-.06,.22],'metal',[-.15,0,0]);
    add('ergonomic-grip',outlinedPlate([[-.025,-.05],[.025,-.05],[.024,-.09],[.008,-.175],[-.029,-.166],[-.031,-.09]],.061,.004),[0,0,.067],'dark',[-.12,0,0]);
    for(const side of [-1,1])for(let i=0;i<9;i++)box('grip-groove/'+side+'/'+i,[.002,.003,.035],[side*.029,-.085-i*.008,.072],'inset');
    box('magwell',[.066,.028,.086],[0,-.065,-.048],'metal');
    box('magazine',[.047,sniper?.095:.177,.083],[0,sniper?-.116:-.155,-.052],'dark',[-.1,0,0],root,.004);
    for(const side of [-1,1])for(let i=0;i<3;i++)box('magazine-channel/'+side+'/'+i,[.002,sniper?.065:.14,.007],[side*.025,sniper?-.119:-.157,-.083+i*.025],'metal',[-.1,0,0]);
    box('magazine-base',[.055,.009,.084],[0,sniper?-.17:-.244,-.043],'inset');
    cylinder('barrel-nut',.043,.047,[0,.006,-.153],'dark');
    cylinder('free-float-handguard',.039,sniper?.33:.30,[0,.007,sniper?-.32:-.30],'metal',[Math.PI/2,0,0],root,12);
    for(const side of [-1,1])for(let i=0;i<8;i++){
      box('handguard-vent/'+side+'/'+i,[.003,.013,.021],[side*.038,.010,-.185-i*.032],'inset');
      if(i%2===0)screw('handguard-fastener/'+side+'/'+i,[side*.04,-.015,-.19-i*.032],side);
    }
    for(let i=0;i<25;i++)box('picatinny-tooth/'+i,[.053,.009,.010],[0,.050,.10-i*.024],'dark');
    cylinder('barrel',sniper?.016:.012,sniper?.37:.18,[0,.007,sniper?-.65:-.535],'metal');
    if(sniper)for(let i=0;i<6;i++){const a=i*Math.PI/3;box('barrel-flute/'+i,[.003,.003,.23],[Math.cos(a)*.015,.007+Math.sin(a)*.015,-.655],'inset',[0,0,a]);}
    const end=sniper?-.858:-.64;
    cylinder('muzzle-device',.023,.056,[0,.007,end+.027],'dark');
    ring('muzzle-crown',.016,.005,[0,.007,end],'metal');cylinder('recessed-bore',.010,.004,[0,.007,end+.004],'inset');
    for(const side of [-1,1])for(let i=0;i<3;i++)box('muzzle-port/'+side+'/'+i,[.002,.017,.005],[side*.023,.007,end+.012+i*.012],'inset');
    guard('trigger-guard',[[0,-.054,.045],[0,-.09,.033],[0,-.094,-.002],[0,-.063,-.014]]);
    guard('curved-trigger',[[0,-.05,.022],[0,-.071,.013],[0,-.082,.024]]);
    for(const side of [-1,1]){
      for(const z of [-.1,.08])screw('receiver-pin/'+side+'/'+z,[side*.035,-.028,z],side);
      cylinder('selector/'+side,.009,.004,[side*.036,-.031,.055],'dark',[0,0,Math.PI/2]);
      box('selector-lever/'+side,[.004,.006,.020],[side*.040,-.032,.061],'inset',[.35,0,0]);
    }
    box('ejection-port',[.003,.022,.064],[.035,.010,-.015],'inset');
    box('dust-cover',[.004,.019,.063],[.038,-.010,-.015],'dark',[0,0,-.5]);
    box('charging-handle',[.10,.008,.018],[0,.043,.107],'inset');
    if(sniper){
      const scope=new T.Group();scope.name='telescopic-sight';root.add(scope);
      const profile=[[.029,-.195],[.048,-.18],[.048,-.125],[.032,-.080],[.032,.10],[.042,.13],[.042,.19],[.035,.19],[.035,.15],[.024,.10],[.024,-.08],[.039,-.14],[.039,-.17],[.029,-.18]];
      const g=new T.LatheGeometry(profile.map(([r,z])=>new T.Vector2(r,z)),48);add('scope-shell',g,[0,.13,-.026],'dark',[Math.PI/2,0,0],scope);
      cylinder('ocular-glass',.033,.002,[0,.13,.156],'lens',[Math.PI/2,0,0],scope);
      cylinder('objective-glass',.038,.002,[0,.13,-.194],'lens',[Math.PI/2,0,0],scope);
      for(const z of [-.075,.062]){
        ring('scope-clamp/'+z,.034,.007,[0,.13,z],'metal',scope);box('scope-riser/'+z,[.037,.061,.025],[0,.077,z],'metal',[0,0,0],scope);
        for(const side of [-1,1])screw('scope-clamp-bolt/'+side+'/'+z,[side*.04,.13,z],side,scope);
      }
      for(let i=0;i<32;i++){const a=i*Math.PI/16;box('zoom-ring-knurl/'+i,[.003,.003,.029],[Math.cos(a)*.043,.13+Math.sin(a)*.043,.118],'metal',[0,0,a],scope,.0005);}
      cylinder('elevation-turret',.023,.039,[0,.176,-.017],'metal',[0,0,0],scope);
      cylinder('windage-turret',.023,.036,[.041,.13,-.017],'metal',[0,0,Math.PI/2],scope);
      for(let i=0;i<16;i++){const a=i*Math.PI/8;box('turret-knurl/'+i,[.003,.024,.003],[Math.cos(a)*.024,.179,-.017+Math.sin(a)*.024],'inset',[0,a,0],scope,.0005);}
      bolt=new T.Group();bolt.name='bolt';root.add(bolt);add('bolt-lever',beam([.033,.018,.055],[.104,-.018,.055],.007),[0,0,0],'metal',[0,0,0],bolt);add('bolt-knob',new T.SphereGeometry(.016,16,10),[.106,-.019,.055],'dark',[0,0,0],bolt);
      for(const side of [-1,1]){add('folded-bipod/'+side,beam([side*.028,-.03,-.41],[side*.031,-.054,-.22],.008),[0,0,0],'dark');box('bipod-foot/'+side,[.025,.015,.022],[side*.031,-.054,-.22],'metal');}
    }else{
      for(const z of [.076,-.060])box('carry-handle-riser/'+z,[.04,.046,.019],[0,.072,z],'dark');
      box('carry-handle-bridge',[.045,.014,.19],[0,.101,.003],'dark');
      for(const side of [-1,1])box('rear-aperture-guard/'+side,[.009,.026,.028],[side*.025,.107,.066],'metal');
      ring('rear-aperture',.008,.0025,[0,.117,.068],'inset');
      for(const side of [-1,1])add('front-sight-tower/'+side,beam([side*.027,.012,-.45],[0,.102,-.45],.006),[0,0,0],'dark');
      box('front-sight-post',[.005,.018,.005],[0,.110,-.45],'inset');
    }
    muzzle=[0,.007,end-.007];
  }
  const flash=new T.Mesh(new T.ConeGeometry(id==='sniper'?.07:.04,.15,7),new T.MeshBasicMaterial({color:'#fff0bc',toneMapped:false}));
  flash.name='muzzle-flash';flash.position.fromArray(muzzle);flash.position.z-=.06;flash.rotation.x=-Math.PI/2;flash.visible=false;flash.userData.keepSeparate=true;root.add(flash);
  root.userData.slide=slide;root.userData.bolt=bolt;batchParts(root);
  return {root,muzzle:new T.Vector3(...muzzle),flash,slide,bolt};
}
