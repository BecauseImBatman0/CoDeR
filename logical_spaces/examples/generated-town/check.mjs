import {readdir} from 'node:fs/promises';
import {World} from './engine.mjs';
const checks=[];
const check=(name,fn)=>{try{const detail=fn();checks.push({name,status:'passed',detail:detail??null});}catch(e){checks.push({name,status:'failed',error:e.message});}};
const skip=(name,reason)=>checks.push({name,status:'skipped',reason});
try {
  const files=(await readdir(new URL('./spaces/',import.meta.url))).filter(f=>/^[a-z][a-z0-9-]*\.mjs$/.test(f)).sort();
  if(files.length<2)throw new Error('Need at least two published Logical Spaces modules');
  const world=new World();
  for(const file of files){const module=await import(new URL('./spaces/'+file,import.meta.url));if(module.contract?.id!==file.slice(0,-4))throw new Error(`${file}: contract.id must equal filename`);world.addModule(module);}
  world.bind();
  check('contracts_and_runtime_bindings',()=>{if(!world.bindings.length)throw new Error('Modules must have at least one real cross-module binding');return world.describe();});
  check('state_ownership',()=>{if(!world.states.size)throw new Error('No owned mutable state');const [key,state]=world.states.entries().next().value;const other=[...world.modules.keys()].find(x=>x!==state.owner);let rejected=false;try{world.writeState(other,key,{});}catch{rejected=true;}if(!rejected)throw new Error('Cross-owner write was accepted');});
  check('geometry',()=>{if(world.entities.size<1)throw new Error('No scene geometry');for(const e of world.entities.values())world.validateEntity(e);return {entities:world.entities.size};});
  const original=world.snapshot();
  check('shared_clock_and_offscreen_ticks',()=>{world.tick(30);if(Math.abs(world.time-original.time-30)>1e-6)throw new Error('World clock failed to advance');world.validateOutputs();return {seconds:30,changedStateKeys:[...world.states].filter(([k,s])=>JSON.stringify(s.value)!==JSON.stringify(original.states[k].value)).map(([k])=>k)};});
  check('snapshot_restore_and_reset',()=>{world.restore(original);if(JSON.stringify(world.snapshot())!==JSON.stringify(original))throw new Error('Snapshot did not restore the full state and geometry');world.tick(1);world.reset();if(JSON.stringify(world.snapshot())!==JSON.stringify(original))throw new Error('Reset differs from initial state');});
  if(world.seats.size){
    const seat=world.seats.keys().next().value;
    check('exclusive_shared_seat',()=>{if(!world.enterSeat('traveler-1',seat))throw new Error('First traveler could not enter');if(world.enterSeat('traveler-2',seat))throw new Error('Seat accepted two travelers');if(!world.leaveSeat('traveler-1')||!world.enterSeat('traveler-2',seat))throw new Error('Seat did not transfer after release');world.restore(original);});
    check('driver_camera_binding',()=>{world.enterSeat('traveler-1',seat);const actual=world.camera('traveler-1'),expected=world.seatPose(seat);if(actual.position.some((v,i)=>Math.abs(v-expected.position[i])>1e-8))throw new Error('Camera is not attached to seat transform');world.restore(original);});
  }else{skip('exclusive_shared_seat','No seats generated');skip('driver_camera_binding','No seats generated');}
  const doors=[...world.entities.values()].filter(e=>e.tags?.includes('door')&&e.interaction);
  if(doors.length)check('door_geometry_and_collision',()=>{for(const door of doors){const before=JSON.stringify(world.entities.get(door.id));
    const radius=Math.max(door.size[0],door.size[2])*.6,points=[];
    for(const x of [-radius,-radius/2,0,radius/2,radius])for(const z of [-radius,-radius/2,0,radius/2,radius])points.push([door.position[0]+x,Math.max(0,door.position[1]-door.size[1]/2),door.position[2]+z]);
    const collision=points.map(p=>world.collides(p));world.command(door.owner,door.interaction.command,door.interaction.args||{});world.tick(2);
    if(before===JSON.stringify(world.entities.get(door.id)))throw new Error(`${door.id}: interaction did not change actual door geometry`);
    if(!points.some((p,i)=>world.collides(p)!==collision[i]))throw new Error(`${door.id}: door interaction did not change collision geometry`);
    world.restore(original);
  }});
  else skip('door_geometry_and_collision','No tagged interactive doors generated');
  world.restore(original);
  const report={schema:'delm-world.validation.v1',passed:checks.every(c=>c.status!=='failed'),checks,world:world.describe(),modules:files.map(f=>'spaces/'+f)};
  console.log(JSON.stringify(report,null,2));process.exitCode=report.passed?0:1;
}catch(error){console.log(JSON.stringify({schema:'delm-world.validation.v1',passed:false,checks,error:error.stack},null,2));process.exitCode=1;}
