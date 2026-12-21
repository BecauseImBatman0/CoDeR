export const contract = {
  id:'town', summary:'Twelve walkable town blocks, interiors, persistent pool and timed construction',
  owns:['town.doors','town.pool','town.construction'], requires:{},
  provides:{clock:'number',obstacles:'json',waterLevel:'number',progress:'number',buildings:'entity-set'}
};
export function create(api) {
  api.defineState('town.doors',[false,false,false]);
  api.defineState('town.pool',{level:0.12,filling:true,lastTime:0});
  api.defineState('town.construction',{progress:0,lastTime:0});
  const solids=[], buildings=[], doors=[];
  const box=(id,p,s,extra={})=>{
    api.entity({id:'town/'+id,position:p,size:s,color:'#e6e8e6',...extra});
    if(extra.collider && p[1]-s[1]/2<1.7)solids.push({x:p[0],z:p[2],w:s[0],d:s[2]});
  };
  box('ground',[18,-.25,0],[164,.5,128],{color:'#aeb9ad',tags:['ground']});
  for(const x of [-54,-18,18,54,90]){
    box('road-v'+x,[x,.005,0],[8,.02,112],{color:'#737b7d',tags:['road']});
    for(let z=-54;z<56;z+=6)box('dash-v'+x+'-'+z,[x,.022,z],[.12,.015,2],{color:'#e8e8d9'});
  }
  for(const z of [-40,-14,14,40]){
    box('road-h'+z,[18,.025,z],[152,.02,8],{color:'#737b7d',tags:['road']});
    for(let x=-56;x<96;x+=6)if(![-54,-18,18,54,90].some(v=>Math.abs(v-x)<5))box('dash-h'+z+'-'+x,[x,.04,z],[2,.015,.12],{color:'#e8e8d9'});
  }
  for(let col=0;col<4;col++)for(let row=0;row<3;row++){
    const bx=-36+col*36,bz=[-27,0,27][row],block=col*3+row;
    box('block-'+block,[bx,.06,bz],[28,.12,row===1?20:18],{color:'#d1d4d0',tags:['block'],label:'Block '+(block+1)});
    for(let slot=0;slot<4;slot++){
      const x=bx+(slot%2?7:-7),z=bz+(slot<2?-5:5),n=block*4+slot;
      const id='building-'+n;buildings.push('town/'+id);
      const interior=n===0||n===4||n===8,h=interior?4.2:5+(n%4)*1.6;
      if(interior){
        const di=doors.length;
        box(id,[x,.15,z],[8,.18,6],{tags:['building','interior'],label:['Workshop — enter','Reading room — enter','Town hall — enter'][di]});
        for(const [part,p,s] of [
          ['back',[x,h/2,z-3],[8,h,.3]],['left',[x-4,h/2,z],[.3,h,6]],['right',[x+4,h/2,z],[.3,h,6]],
          ['front-left',[x-2.6,h/2,z+3],[2.8,h,.3]],['front-right',[x+2.6,h/2,z+3],[2.8,h,.3]],
          ['lintel',[x,3.6,z+3],[2.4,1.2,.3]],['roof',[x,h+.12,z],[8.4,.24,6.4]]
        ])box(id+'-'+part,p,s,{collider:true});
        doors.push({x,z:z+3});
        box('door-'+di,[x,1.5,z+3],[2.4,3,.22],{collider:true,color:'#a6b1b5',tags:['door'],label:'E · open / close door',interaction:{command:'toggleDoor',args:{index:di}}});
        // The mutable door is published separately from immutable wall obstacles.
        solids.pop();
        box(id+'-desk',[x, .65,z-1],[2,1.1,1],{collider:true,color:'#bdc3c2'});
        box(id+'-bench',[x-2,.4,z],[.8,.8,2],{collider:true});
      }else{
        box(id,[x,h/2+.15,z],[8,h,6],{collider:true,tags:['building'],color:n%2?'#dce0df':'#eff0ec',label:'Building '+(n+1)});
        box(id+'-roof',[x,h+.28,z],[8.3,.24,6.3],{color:'#b6bfbe'});
        for(const dx of [-2,2])box(id+'-window'+dx,[x+dx,2.3,z+3.015],[1.2,1.3,.035],{color:'#8dabad'});
      }
      box(id+'-path',[x,.14,z+4.2],[2.4,.04,2.4],{color:'#eeeae0'});
    }
  }
  // Pool is deliberately independent of visibility and interaction distance.
  box('pool-base',[0,.1,-51],[14,.2,9],{color:'#adbfc4',tags:['pool']});
  for(const [id,p,s] of [['north',[0,.9,-55.5],[14,1.8,.4]],['south',[0,.9,-46.5],[14,1.8,.4]],['west',[-7,.9,-51],[.4,1.8,9]],['east',[7,.9,-51],[.4,1.8,9]]])box('pool-'+id,p,s,{collider:true,color:'#d7e3e1'});
  box('water',[0,.22,-51],[13.5,.05,8.5],{color:'#63b9cf',tags:['water'],label:'Pool · continuously filling'});
  box('valve',[8.2,.85,-48],[.7,1.7,.7],{collider:true,color:'#709eae',label:'E · pause / resume water',interaction:{command:'toggleFill'}});
  box('faucet',[6.3,2,-51],[1.5,.18,.2],{color:'#879b9f'});
  box('stream',[5.8,1.1,-51],[.08,1.6,.08],{color:'#80d2eb',tags:['water']});
  box('site-base',[36,.12,52],[18,.24,14],{color:'#b8b6a9',tags:['construction'],label:'Construction · world clock / 180 seconds'});
  for(let i=0;i<6;i++){
    const x=30+(i%3)*6,z=48+Math.floor(i/3)*8;
    box('column-'+i,[x,.25,z],[.45,.5,.45],{tags:['construction'],color:'#a0aaa7'});
  }
  for(let i=0;i<3;i++)box('site-beam-'+i,[30+i*6,5,52],[.4,.4,8.5],{tags:['construction'],visible:false});
  box('site-walls',[36,2,48],[12,4,.3],{tags:['construction'],visible:false});
  box('site-roof',[36,5.4,52],[13,.4,9],{tags:['construction'],visible:false,color:'#d7ddda'});
  box('site-sign',[25,1.2,47],[1.8,2.4,.2],{label:'Construction grows over 180s',tags:['construction']});
  api.setSpawn([-43,0,-25.8]);
  api.setMetadata('counts',{blocks:12,buildings:48,enterable:3,roadWidth:8});
  api.setMetadata('help','WASD walk; E doors, valve, seats; two Travelers share exclusive seats. Pool north of town; construction south. Save/load/reset and pause use viewer controls.');
  api.provide('clock',()=>api.time());
  api.provide('buildings',()=>buildings);
  api.provide('waterLevel',()=>api.getState('town.pool').level);
  api.provide('progress',()=>api.getState('town.construction').progress);
  api.provide('obstacles',()=>[...solids,...doors.flatMap((d,i)=>api.getState('town.doors')[i]?[]:[{x:d.x,z:d.z,w:2.4,d:.22}])]);
  const render=()=>{
    const opened=api.getState('town.doors');
    doors.forEach((d,i)=>api.updateEntity('town/door-'+i,{position:[d.x+(opened[i]?2.6:0),1.5,d.z],collider:!opened[i],label:'E · '+(opened[i]?'close':'open')+' door'}));
    const pool=api.getState('town.pool');
    api.updateEntity('town/water',{position:[0,.2+pool.level,-51],label:'Pool '+Math.round(pool.level/1.5*100)+'% · '+(pool.filling?'filling':'paused')});
    const drop=Math.max(.02,1.9-(.2+pool.level));
    api.updateEntity('town/stream',{position:[5.8,.2+pool.level+drop/2,-51],size:[.08,drop,.08],visible:pool.filling&&pool.level<1.5});
    const p=api.getState('town.construction').progress,h=Math.max(.5,p*5);
    for(let i=0;i<6;i++)api.updateEntity('town/column-'+i,{position:[30+(i%3)*6,h/2+.24,48+Math.floor(i/3)*8],size:[.45,h,.45]});
    for(let i=0;i<3;i++)api.updateEntity('town/site-beam-'+i,{visible:p+1e-10>=.5});
    api.updateEntity('town/site-walls',{visible:p+1e-10>=.7});
    api.updateEntity('town/site-roof',{visible:p>=1});
    api.updateEntity('town/site-sign',{label:'Construction '+Math.floor(p*100)+'% · shared world time'});
  };
  return {render,tick(){
    const now=api.time(),pool=api.getState('town.pool'),site=api.getState('town.construction');
    pool.level=Math.min(1.5,pool.level+(pool.filling?Math.max(0,now-pool.lastTime)*.012:0));pool.lastTime=now;
    site.progress=Math.min(1,site.progress+Math.max(0,now-site.lastTime)/180);
    if(site.progress>1-1e-10)site.progress=1;site.lastTime=now;
    api.setState('town.pool',pool);api.setState('town.construction',site);
  },commands:{
    toggleDoor({index=0}={}){if(!Number.isInteger(index)||index<0||index>=doors.length)return false;const d=api.getState('town.doors');d[index]=!d[index];api.setState('town.doors',d);return d[index];},
    toggleFill(){const p=api.getState('town.pool');p.filling=!p.filling;api.setState('town.pool',p);return p.filling;}
  }};
}
