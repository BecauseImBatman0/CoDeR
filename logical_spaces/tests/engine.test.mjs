import {test} from 'node:test';
import assert from 'node:assert/strict';
import {World} from '../world/engine.mjs';
import * as town from '../fixtures/spaces/town.mjs';
import * as vehicles from '../fixtures/spaces/vehicles.mjs';
import * as cockpit from '../fixtures/spaces/cockpit.mjs';
import * as pool from '../fixtures/spaces/pool.mjs';
const fixture=()=>new World().addModule(town).addModule(vehicles).addModule(cockpit).addModule(pool).bind();

test('cross-owner writes and mutations through copied reads cannot alter shared state',()=>{
 const world=fixture();const before=world.readState('vehicles.pose'),copy=world.readState('vehicles.pose');copy.x=999;
 assert.deepEqual(world.readState('vehicles.pose'),before);assert.throws(()=>world.writeState('town','vehicles.pose',copy),/cannot write/);
});
test('offscreen systems advance by shared time and pause consistently',()=>{
 const world=fixture(),before=world.readState('pool.level');world.tick(30);assert.ok(world.readState('pool.level')>before);
 assert.ok(world.entities.get('pool/water').size[1]>.3);const paused=world.snapshot();world.paused=true;world.tick(20);assert.deepEqual(world.snapshot(),paused);
});
test('door interaction updates real geometry and the walking collision',()=>{
 const world=fixture();assert.equal(world.collides([0,0,7]),true);world.command('town','toggleDoor');assert.equal(world.collides([0,0,7]),false);
 world.reset();assert.equal(world.collides([0,0,7]),true);
});
test('independent cockpit camera follows the vehicle state and transforms its local offset',()=>{
 const world=fixture();assert.equal(world.enterSeat('traveler-1','cockpit/driver'),true);
 const before=world.camera('traveler-1');world.command('vehicles','drive',{throttle:1,steer:.3,dt:1});const after=world.camera('traveler-1');
 assert.ok(Math.hypot(after.position[0]-before.position[0],after.position[2]-before.position[2])>8);
 const p=world.readState('vehicles.pose');assert.equal(world.entities.get('vehicles/body').position[0],p.x);
 assert.deepEqual(after.position,[p.x,1.8,p.z]);assert.equal(world.enterSeat('traveler-2','cockpit/driver'),false);
});
test('snapshot restores vehicle transforms, occupancy, water and world clock together',()=>{
 const world=fixture();world.tick(2);world.enterSeat('traveler-1','cockpit/driver');const saved=world.snapshot();
 world.command('vehicles','drive',{throttle:1,dt:3});world.tick(15);world.leaveSeat('traveler-1');world.restore(saved);assert.deepEqual(world.snapshot(),saved);
 world.reset();assert.equal(world.time,0);assert.equal(world.seats.get('cockpit/driver').occupant,null);
});
test('driver camera looks in the direction of positive vehicle motion',()=>{
 const world=fixture();world.enterSeat('traveler-1','cockpit/driver');
 const camera=world.camera('traveler-1'),pose=world.readState('vehicles.pose');
 const dot=-Math.sin(camera.yaw)*Math.sin(pose.yaw)-Math.cos(camera.yaw)*Math.cos(pose.yaw);
 assert.ok(dot>.999999);
});
test('JSON save/load preserves state and rejects inconsistent occupancy atomically',()=>{
 const world=fixture();world.enterSeat('traveler-1','cockpit/driver');const saved=JSON.parse(JSON.stringify(world.snapshot()));
 world.tick(3);world.restore(saved);assert.deepEqual(world.snapshot(),saved);
 const bad=structuredClone(saved);bad.travelers[1].seat='cockpit/driver';const before=world.snapshot();
 assert.throws(()=>world.restore(bad),/occupancy mismatch/);assert.deepEqual(world.snapshot(),before);
 const invalid=structuredClone(saved);invalid.states['vehicles.pose'].value.x=NaN;
 assert.throws(()=>world.restore(invalid),/invalid geometry|violates port type/);assert.deepEqual(world.snapshot(),before);
});
test('event outputs only reach consumers through declared bindings',()=>{
 const world=new World().addModule({contract:{id:'producer',summary:'Event source',owns:[],provides:{pulse:'event'}},create(api){return {commands:{fire:()=>api.emit('pulse',{value:7})}};}})
 .addModule({contract:{id:'consumer',summary:'Event sink',owns:['consumer.value'],requires:{input:{from:'producer.pulse',type:'event'}}},create(api){api.defineState('consumer.value',0);api.on('input',e=>api.setState('consumer.value',e.value));return {};}}).bind();
 world.command('producer','fire');world.tick(.01);assert.equal(world.readState('consumer.value'),7);
});
test('a mismatched port contract fails before the world runs',()=>{
 const bad={...cockpit,contract:{...cockpit.contract,requires:{pose:{from:'vehicles.pose',type:'number'}}}};
 assert.throws(()=>new World().addModule(town).addModule(vehicles).addModule(bad).bind(),/incompatible binding/);
});
test('the simulation still rejects invalid deltas without changing world state',()=>{
 const world=fixture(),before=world.snapshot();
 for(const delta of [-.001,NaN,Infinity,-Infinity,3600.01,undefined]){
  assert.throws(()=>world.tick(delta),/tick accepts 0\.\.3600 finite seconds/);
  assert.deepEqual(world.snapshot(),before);
 }
});

const addition={contract:{id:'district',summary:'An additive live district',owns:['district.age'],
 requires:{spawn:{from:'town.spawn',type:'position'}},provides:{age:'number'}},create(api){
 api.defineState('district.age',0);api.provide('age',()=>api.getState('district.age'));
 api.entity({id:'district/house',position:[120,3,0],size:[8,6,8],collider:true});
 return {tick(dt){api.setState('district.age',api.getState('district.age')+dt);}};
}};
test('live append keeps the same world, camera, occupied seats and every existing state',()=>{
 const world=fixture();world.tick(15);world.command('town','toggleDoor');world.enterSeat('traveler-1','cockpit/driver');
 world.command('vehicles','drive',{throttle:1,steer:.2,dt:1});const before=world.snapshot(),camera=world.camera('traveler-1');
 assert.equal(world.appendModules([addition]),world);assert.equal(world.time,before.time);
 for(const [key,state] of Object.entries(before.states))assert.deepEqual(world.snapshot().states[key],state);
 assert.deepEqual(world.travelers,before.travelers);assert.deepEqual(world.camera('traveler-1'),camera);
 for(const entity of before.entities)assert.deepEqual(world.entities.get(entity.id),entity);
 const checkpoint=world.snapshot();world.tick(5);assert.ok(Math.abs(world.readState('district.age')-5)<1e-8);
 world.reset();assert.deepEqual(world.snapshot(),checkpoint);
});
test('failed append rolls back contracts, geometry and spawn changes',()=>{
 for(const kind of ['binding','spawn','command','type']){
  const world=fixture(),before=world.snapshot(),description=world.describe();
  const bad={contract:{id:'bad',summary:'Rejected addition',owns:[],requires:kind==='binding'?{x:{from:'missing.x',type:'number'}}:{},provides:{value:'number'}},create(api){
   api.entity({id:'bad/box',position:[100,1,0],size:[2,2,2]});
   if(kind==='spawn')api.setSpawn([100,0,100]);if(kind==='command')api.command('town','toggleDoor');
   api.provide('value',()=>kind==='type'?'invalid':1);return {};
  }};
  assert.throws(()=>world.appendModules([addition,bad]));
  assert.deepEqual(world.snapshot(),before);assert.deepEqual(world.describe(),description);
  world.tick(1);assert.equal(world.time,1);
 }
});
test('appending does not rerun an existing module startup hook',()=>{
 const world=fixture().appendModules([{contract:{id:'startup',summary:'Startup counter',owns:['startup.count'],provides:{count:'number'}},create(api){
  api.defineState('startup.count',0);api.provide('count',()=>api.getState('startup.count'));
  return {start(){api.setState('startup.count',api.getState('startup.count')+1);}};
 }}]);
 world.appendModules([addition]);assert.equal(world.readState('startup.count'),1);
});

test('scene controls bind local commands and reject invalid presentation metadata',()=>{
 const definition=(controls,commands={go(){}})=>({contract:{id:'controls',summary:'Scene input',owns:[]},create(api){
  api.setMetadata('scene',{title:'A scene',description:'Instructions'});
  api.setMetadata('view',{position:[10,8,12],target:[0,0,0]});
  api.setMetadata('controls',controls);return {commands};
 }});
 const valid=[{id:'go',label:'Go',command:'go',args:{speed:2},key:'KeyW',hold:true}];
 const world=new World().addModule(definition(valid)).bind();
 assert.deepEqual(world.metadata['controls.controls'],valid);
 const saved=world.snapshot();world.restore(saved);assert.deepEqual(world.snapshot(),saved);
 for(const invalid of [[{...valid[0],command:'missing'}],[{...valid[0],command:'peer.go'}],
  [{...valid[0],key:'Escape'}],[{...valid[0],hold:'yes'}],[valid[0],valid[0]]])
  assert.throws(()=>new World().addModule(definition(invalid)).bind(),/scene control/);
 const bad=structuredClone(saved);bad.metadata['controls.controls'][0].command='missing';
 assert.throws(()=>world.restore(bad),/missing command/);assert.deepEqual(world.snapshot(),saved);
 assert.throws(()=>world.api('controls').setMetadata('view',{position:[0,0,0],target:[0,0,0]}),/distinct finite/);
});

test('pitch and roll persist and update visuals without changing yaw-only collision',()=>{
 const world=new World().addModule({contract:{id:'tilt',summary:'Visual orientation',owns:[]},create(api){
  api.entity({id:'tilt/body',position:[0,1,0],size:[2,2,6],yaw:0,pitch:.4,roll:.2,collider:true});return {};
 }}).bind();
 const before=world.collides([.8,0,2]),snapshot=world.snapshot();
 world.api('tilt').updateEntity('tilt/body',{pitch:1.2,roll:1.3});assert.equal(world.collides([.8,0,2]),before);
 assert.equal(world.entities.get('tilt/body').pitch,1.2);world.restore(snapshot);
 assert.equal(world.entities.get('tilt/body').pitch,.4);assert.equal(world.entities.get('tilt/body').roll,.2);
 for(const patch of [{pitch:NaN},{roll:Infinity},{pitch:null}])assert.throws(()=>world.api('tilt').updateEntity('tilt/body',patch),/invalid geometry/);
});
