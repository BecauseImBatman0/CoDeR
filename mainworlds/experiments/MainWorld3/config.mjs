export const WORLD_ID = 'mainworld3-small-solar-system-v1';
export const SEED = 20260912;
export const WALK_SPEED = 4;
export const RUN_MULTIPLIER = 1.65;
export const JUMP_SPEED = 5.7;
export const EYE_HEIGHT = 1.65;
// Radii are world dimensions, independent of the traveler's speed.
export const PLANETS = [
  {id:'timber',name:'Pinehearth',subtitle:'River-valley pines · Mountain cabin · Campfire camp',radius:88/Math.PI,gravity:9.8,center:[0,0,0],color:'#526b55',accent:'#a2b987',kind:'forest'},
  {id:'ember',name:'Ember Mesa',subtitle:'Layered mesas · Red-sand canyons · Stone-arch observatory',radius:40/Math.PI,gravity:7.2,center:[-108,24,-132],color:'#ab6847',accent:'#e4b881',kind:'desert'},
  {id:'ice',name:'Frostblue',subtitle:'Blue ice lakes · Fractured glaciers · Polar outpost',radius:64/Math.PI,gravity:4,center:[125,-12,-173],color:'#68999f',accent:'#bde1db',kind:'ice'},
  {id:'giant',name:'Ringmist',subtitle:'Emerald archipelagos · Ringed stardust · Cape lighthouse',radius:120/Math.PI,gravity:13,center:[87,58,142],color:'#347c87',accent:'#c4bc91',kind:'giant'},
  {id:'luna',name:'Quiet Moon',subtitle:'Overlapping craters · Lunar dust ridges · Ring observatory',radius:16,gravity:2.2,center:[-235,5,70],color:'#94959d',accent:'#d6d6ce',kind:'moon'},
  {id:'cinder',name:'Cinderridge',subtitle:'Wide caldera · Cooled lava flows · Geothermal station',radius:24,gravity:16,center:[280,-30,30],color:'#68514c',accent:'#df9362',kind:'volcanic'},
  {id:'salt',name:'Mirrorsalt',subtitle:'Cracked salt flats · Concentric terraces · Ancient stone gate',radius:20,gravity:5.5,center:[-40,85,300],color:'#c4b8b5',accent:'#e9d9c5',kind:'salt'},
  {id:'moss',name:'Mossdown',subtitle:'Gentle mossy hills · Winding gullies · Hillside windmills',radius:30,gravity:8.5,center:[20,0,-350],color:'#738066',accent:'#cfbb83',kind:'moss'},
].map(p=>({...p,seconds:2*Math.PI*p.radius/WALK_SPEED,jumpHeight:JUMP_SPEED**2/(2*p.gravity)}));
export const SUN = {center:[-280,85,-330],radius:30};
// Decorative orbiting moons: deliberately separate from visitable PLANETS.
export const SATELLITES = [
  {id:'tide-moon',name:'Tide Moon',parent:'giant',radius:5.4,orbitRadius:88,period:110,inclination:.35,node:.4,phase:2.6,kind:'ice-shell',reachable:false},
  {id:'ashen-moon',name:'Ashen Moon',parent:'moss',radius:4.3,orbitRadius:68,period:150,inclination:.6,node:-.6,phase:.7,kind:'cratered',reachable:false},
];
