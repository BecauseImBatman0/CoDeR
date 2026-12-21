export const contract={id:'town',summary:'Roads, houses and an interactive doorway',owns:['town.doorOpen'],provides:{spawn:'position',roads:'json'},requires:{}};
export function create(api){
 api.defineState('town.doorOpen',false);api.setSpawn([0,0,10]);api.provide('spawn',()=>[0,0,10]);api.provide('roads',()=>({centerZ:0,width:8}));
 api.entity({id:'town/ground',size:[100,.2,100],position:[0,-.11,0],color:'#8a9f76'});
 api.entity({id:'town/road',size:[100,.04,8],position:[0,.02,0],color:'#66727a'});
 for(let i=0;i<4;i++){const x=-24+i*16,z=-14;api.entity({id:`town/house-${i}`,size:[9,7,8],position:[x,3.5,z],color:'#c5c1b7',collider:true});api.entity({id:`town/roof-${i}`,shape:'cone',size:[13,4,12],position:[x,9,z],color:'#9f9a95'});}
 api.entity({id:'town/door',size:[1.8,2.6,.15],position:[0,1.3,7],color:'#b2a693',collider:true,tags:['door'],interaction:{command:'toggleDoor',label:'Toggle door'}});
 api.entity({id:'town/door-left',size:[2,3,.3],position:[-2,1.5,7],collider:true});api.entity({id:'town/door-right',size:[2,3,.3],position:[2,1.5,7],collider:true});
 return {commands:{toggleDoor(){api.setState('town.doorOpen',!api.getState('town.doorOpen'));}},render(){api.updateEntity('town/door',{yaw:api.getState('town.doorOpen')?Math.PI/2:0,position:api.getState('town.doorOpen')?[-.9,1.3,6.1]:[0,1.3,7]});}};
}
