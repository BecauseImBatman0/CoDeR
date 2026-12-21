// Framework-owned runtime. Modules describe geometry and behavior through scoped APIs.
const copy = value => structuredClone(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const ID = /^[a-z][a-z0-9-]{0,47}$/;
const PORT = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;
const TYPES = new Set(['pose','position','number','boolean','string','entity-set','json','event']);
const SHAPES = new Set(['box','sphere','cylinder','cone','plane','torus']);
const fail = message => { throw new Error(message); };

export function validateContract(contract) {
  if (!contract || !ID.test(contract.id || '')) fail('Contract needs a lowercase id (letters, digits, hyphens)');
  if (typeof contract.summary !== 'string' || !contract.summary.trim()) fail(`${contract.id}: summary required`);
  if (!Array.isArray(contract.owns) || !contract.owns.every(k => typeof k === 'string' && k.startsWith(contract.id+'.'))) fail(`${contract.id}: owned state keys must start with '${contract.id}.'`);
  if (new Set(contract.owns).size !== contract.owns.length) fail(`${contract.id}: duplicate state ownership`);
  for (const [name,type] of Object.entries(contract.provides || {})) {
    if (!PORT.test(name) || !TYPES.has(type)) fail(`${contract.id}: invalid provided port ${name}`);
  }
  for (const [name,input] of Object.entries(contract.requires || {})) {
    if (!PORT.test(name) || !input || typeof input.from !== 'string' || !TYPES.has(input.type)) fail(`${contract.id}: invalid input ${name}`);
    const parts = input.from.split('.');
    if (parts.length !== 2 || !ID.test(parts[0]) || !PORT.test(parts[1])) fail(`${contract.id}: invalid binding ${input.from}`);
  }
  return contract;
}

function checkValue(type, value, label) {
  const valid = type==='json' || (type==='number' && finite(value)) || (type==='boolean' && typeof value==='boolean') ||
    (type==='string' && typeof value==='string') || (type==='entity-set' && Array.isArray(value) && value.every(v=>typeof v==='string')) ||
    (type==='position' && Array.isArray(value) && value.length===3 && value.every(finite)) ||
    (type==='pose' && value && ['x','y','z','yaw'].every(k=>finite(value[k])));
  if (!valid) fail(`${label}: value violates port type ${type}`);
}

export class World {
  constructor({seed=42, travelers=2}={}) {
    this.seed=seed;this.time=0;this.paused=false;this.modules=new Map();this.states=new Map();
    this.entities=new Map();this.outputs=new Map();this.bindings=[];this.listeners=new Map();
    this.seats=new Map();this.events=[];this.initial=null;this.metadata={};
    this.travelers=Array.from({length:travelers},(_,i)=>({id:`traveler-${i+1}`,position:[i*2,0,8],yaw:0,pitch:0,seat:null}));
  }
  addModule(definition) {
    const contract=copy(validateContract(definition.contract));
    if (this.modules.has(contract.id)) fail(`Duplicate module ${contract.id}`);
    if (typeof definition.create!=='function') fail(`${contract.id}: export create(api)`);
    for (const key of contract.owns) if (this.states.has(key)) fail(`Duplicate owner for ${key}`);
    const entry={contract,hooks:{}};this.modules.set(contract.id,entry);
    entry.hooks=definition.create(this.api(contract.id)) || {};
    for (const key of contract.owns) if (!this.states.has(key)) fail(`${contract.id}: declared state ${key} was not defined`);
    return this;
  }
  api(owner) {
    const world=this;
    const ownedEntity=id=>{const e=world.entities.get(id);if(!e||e.owner!==owner)fail(`${owner}: entity ${id} is not owned`);return e;};
    return Object.freeze({
      seed:world.seed, time:()=>world.time,
      defineState(key,value) {
        if (!world.modules.get(owner).contract.owns.includes(key)) fail(`${owner}: undeclared state ${key}`);
        if (world.states.has(key)) fail(`State already defined: ${key}`);
        world.states.set(key,{owner,value:copy(value)});return key;
      },
      getState:key=>world.readState(key),
      setState:(key,value)=>world.writeState(owner,key,value),
      entity(options) {
        const id=options.id;
        if (typeof id!=='string'||!id.startsWith(owner+'/')||world.entities.has(id)) fail(`${owner}: entity id must be unique and start with '${owner}/'`);
        const e={shape:'box',position:[0,0,0],size:[1,1,1],yaw:0,color:'#e5e7e8',collider:false,visible:true,...copy(options),owner};
        world.validateEntity(e);world.entities.set(id,e);return id;
      },
      updateEntity(id,patch) {
        const e=ownedEntity(id);
        if (Object.keys(patch).some(k=>!['position','size','yaw','pitch','roll','color','visible','collider','label'].includes(k))) fail(`${owner}: unsupported entity update`);
        const next={...e,...copy(patch)};world.validateEntity(next);world.entities.set(id,next);
      },
      getEntity:id=>copy(world.entities.get(id) || null),
      provide(name,getter) {
        const type=world.modules.get(owner).contract.provides?.[name];
        if (!type||type==='event'||typeof getter!=='function') fail(`${owner}: invalid getter port ${name}`);
        const key=owner+'.'+name;if(world.outputs.has(key))fail(`Duplicate output ${key}`);
        world.outputs.set(key,{type,getter});
      },
      input:name=>world.readInput(owner,name),
      on(name,callback) {
        const input=world.modules.get(owner).contract.requires?.[name];
        if (!input||input.type!=='event'||typeof callback!=='function') fail(`${owner}: invalid event input ${name}`);
        const list=world.listeners.get(input.from)||[];list.push({owner,callback});world.listeners.set(input.from,list);
      },
      emit(name,payload) {
        if(world.modules.get(owner).contract.provides?.[name]!=='event')fail(`${owner}: undeclared event output ${name}`);
        world.events.push({from:owner+'.'+name,payload:copy(payload)});
      },
      addSeat(options) {
        if (!options.id?.startsWith(owner+'/')||world.seats.has(options.id)) fail(`${owner}: seat id must be unique and scoped`);
        if (!Array.isArray(options.position)||options.position.length!==3||!options.position.every(finite)) fail(`${owner}: seat position must be [x,y,z]`);
        world.seats.set(options.id,{owner,occupant:null,...copy(options)});
      },
      command:(module,name,args={})=>{
        if(world.appending && !world.appending.has(module))fail('Expansion cannot command existing modules during attachment');
        return world.command(module,name,args);
      },
      setSpawn(position) {
        if(world.appending)fail('Expansion cannot change Traveler spawns');
        if (!Array.isArray(position)||position.length!==3||!position.every(finite)) fail('Spawn requires [x,y,z]');
        world.travelers.forEach((t,i)=>{t.position=[position[0]+i*1.5,position[1],position[2]];});
      },
      setMetadata:(key,value)=>{world.validateMetadata(owner,key,value);world.metadata[owner+'.'+key]=copy(value);},
    });
  }
  validateEntity(e) {
    if (!SHAPES.has(e.shape)||!Array.isArray(e.position)||e.position.length!==3||!e.position.every(finite)||
        !Array.isArray(e.size)||e.size.length!==3||!e.size.every(v=>finite(v)&&v>0)||!finite(e.yaw)||
        (e.pitch!==undefined&&!finite(e.pitch))||(e.roll!==undefined&&!finite(e.roll))) fail(`${e.id}: invalid geometry/transform`);
    if (e.interaction && (typeof e.interaction.command!=='string'||!e.interaction.command)) fail(`${e.id}: interaction.command required`);
  }
  validateMetadata(owner,key,value) {
    const object=v=>v&&typeof v==='object'&&!Array.isArray(v),vector=v=>Array.isArray(v)&&v.length===3&&v.every(finite);
    if(key==='controls') {
      if(!Array.isArray(value))fail(`${owner}: controls metadata must be an array`);
      const ids=new Set();
      for(const c of value){
        if(!object(c)||typeof c.id!=='string'||!c.id.trim()||ids.has(c.id)||typeof c.label!=='string'||!c.label.trim()||
          typeof c.command!=='string'||!c.command.trim()||c.command.includes('.')||
          (c.args!==undefined&&!object(c.args))||(c.hold!==undefined&&typeof c.hold!=='boolean')||
          (c.key!==undefined&&(typeof c.key!=='string'||!/^[A-Za-z][A-Za-z0-9]*$/.test(c.key)||c.key==='Escape')))
          fail(`${owner}: invalid scene control`);
        ids.add(c.id);
      }
    } else if(key==='view') {
      if(!object(value)||!vector(value.position)||!vector(value.target)||value.position.every((v,i)=>v===value.target[i]))
        fail(`${owner}: view needs distinct finite position and target vectors`);
    } else if(key==='scene') {
      if(!object(value)||typeof value.title!=='string'||!value.title.trim()||(value.description!==undefined&&typeof value.description!=='string'))
        fail(`${owner}: scene needs a title and optional description`);
    }
  }
  validatePresentation() {
    for(const [name,value] of Object.entries(this.metadata)){
      const split=name.indexOf('.'),owner=name.slice(0,split),key=name.slice(split+1);
      this.validateMetadata(owner,key,value);
      if(key==='controls')for(const control of value)
        if(typeof this.modules.get(owner)?.hooks.commands?.[control.command]!=='function')
          fail(`${owner}: scene control ${control.id} refers to missing command ${control.command}`);
    }
  }
  bind(startIds=null) {
    this.bindings=[];
    for (const [id,{contract}] of this.modules) {
      for (const [name,input] of Object.entries(contract.requires || {})) {
        const [producer,port]=input.from.split('.');const declared=this.modules.get(producer)?.contract.provides?.[port];
        if (declared!==input.type) fail(`${id}.${name}: missing or incompatible binding ${input.from} (${input.type})`);
        if (input.type!=='event'&&!this.outputs.has(input.from)) fail(`No getter for ${input.from}`);
        this.bindings.push({from:input.from,to:id+'.'+name,type:input.type});
      }
      for (const [port,type] of Object.entries(contract.provides || {})) if(type!=='event'&&!this.outputs.has(id+'.'+port)) fail(`${id}: missing output implementation ${port}`);
    }
    for (const [id,seat] of this.seats) {
      if (seat.poseInput && this.modules.get(seat.owner).contract.requires?.[seat.poseInput]?.type!=='pose') fail(`${id}: poseInput must bind a pose`);
      if (seat.controlTarget) {
        const [module,command]=seat.controlTarget.split('.');
        if (!this.modules.get(module)?.hooks.commands?.[command]) fail(`${id}: missing controlTarget ${seat.controlTarget}`);
      }
    }
    for (const [id,{hooks}] of this.modules) if(!startIds||startIds.has(id))hooks.start?.();
    this.render();this.validateOutputs();this.validatePresentation();this.initial=this.snapshot();return this;
  }
  appendModules(definitions) {
    if(!this.initial)fail('Initialize the world before appending modules');
    if(!definitions.length)return this;
    const mapCopy=map=>new Map([...map].map(([k,v])=>[k,copy(v)]));
    const previous={modules:new Map(this.modules),states:mapCopy(this.states),entities:mapCopy(this.entities),
      outputs:new Map(this.outputs),bindings:copy(this.bindings),listeners:new Map([...this.listeners].map(([k,v])=>[k,[...v]])),
      seats:mapCopy(this.seats),events:copy(this.events),travelers:copy(this.travelers),metadata:copy(this.metadata),
      time:this.time,paused:this.paused,initial:this.initial};
    const before=this.snapshot();
    try{
      this.appending=new Set(definitions.map(d=>d.contract?.id));
      for(const definition of definitions)this.addModule(definition);
      this.bind(this.appending);
      const after=this.snapshot();
      for(const key of ['time','travelers'])if(JSON.stringify(after[key])!==JSON.stringify(before[key]))fail(`Expansion changed existing ${key}`);
      for(const [key,value] of Object.entries(before.states))if(JSON.stringify(after.states[key])!==JSON.stringify(value))fail(`Expansion changed state ${key}`);
      for(const e of before.entities)if(JSON.stringify(this.entities.get(e.id))!==JSON.stringify(e))fail(`Expansion changed entity ${e.id}`);
      for(const [id,seat] of before.seats)if(JSON.stringify(this.seats.get(id))!==JSON.stringify(seat))fail(`Expansion changed seat ${id}`);
      this.initial=this.snapshot(); // Reset in a growing world returns to its latest attachment checkpoint.
      return this;
    }catch(error){Object.assign(this,previous);throw error;}
    finally{delete this.appending;}
  }
  readState(key) {const state=this.states.get(key);if(!state)fail(`Unknown state ${key}`);return copy(state.value);}
  writeState(owner,key,value) {
    const state=this.states.get(key);if(!state||state.owner!==owner)fail(`${owner}: cannot write state ${key}`);
    this.states.set(key,{owner,value:copy(value)});
  }
  readInput(owner,name) {
    const input=this.modules.get(owner).contract.requires?.[name];if(!input||input.type==='event')fail(`${owner}: unknown data input ${name}`);
    const output=this.outputs.get(input.from);if(!output)fail(`${owner}: input ${name} is not ready; read inputs in start/tick/render, not create`);
    const value=output.getter();checkValue(input.type,value,input.from);return copy(value);
  }
  validateOutputs() {for(const [name,o] of this.outputs){checkValue(o.type,o.getter(),name);}}
  render() {for(const {hooks} of this.modules.values())hooks.render?.();}
  tick(seconds) {
    if(!finite(seconds)||seconds<0||seconds>3600)fail('tick accepts 0..3600 finite seconds');
    if(this.paused)return;
    for(let left=seconds;left>1e-9;){const dt=Math.min(left,.05);this.time+=dt;
      for(const {hooks} of this.modules.values())hooks.tick?.(dt);
      let count=0;while(this.events.length){if(++count>1000)fail('Event loop exceeded 1000 deliveries');const event=this.events.shift();for(const listener of this.listeners.get(event.from)||[])listener.callback(copy(event.payload));}
      this.render();left-=dt;
    }
  }
  command(module,name,args={}) {
    const fn=this.modules.get(module)?.hooks.commands?.[name];if(typeof fn!=='function')fail(`Unknown command ${module}.${name}`);
    const result=fn(copy(args));this.render();return result===undefined?null:copy(result);
  }
  seatPose(id) {
    const seat=this.seats.get(id);if(!seat)fail(`Unknown seat ${id}`);
    const p=seat.poseInput?this.readInput(seat.owner,seat.poseInput):{x:0,y:0,z:0,yaw:0};
    const [x,y,z]=seat.position,c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    return {position:[p.x+c*x+s*z,p.y+y,p.z-s*x+c*z],yaw:p.yaw+(seat.yaw??Math.PI)};
  }
  enterSeat(travelerId,seatId) {
    const t=this.travelers.find(t=>t.id===travelerId),s=this.seats.get(seatId);
    if(!t||!s||t.seat||(s.occupant&&s.occupant!==t.id))return false;
    s.occupant=t.id;t.seat=seatId;return true;
  }
  leaveSeat(travelerId) {
    const t=this.travelers.find(t=>t.id===travelerId);if(!t?.seat)return false;
    const s=this.seats.get(t.seat),p=this.seatPose(t.seat);s.occupant=null;t.seat=null;
    t.position=[p.position[0]+Math.cos(p.yaw)*2.5,0,p.position[2]-Math.sin(p.yaw)*2.5];return true;
  }
  camera(travelerId) {
    const t=this.travelers.find(t=>t.id===travelerId);if(!t)fail(`Unknown traveler ${travelerId}`);
    if(t.seat){const p=this.seatPose(t.seat);return {position:p.position,yaw:p.yaw+t.yaw,pitch:t.pitch};}
    return {position:[t.position[0],t.position[1]+1.7,t.position[2]],yaw:t.yaw,pitch:t.pitch};
  }
  collides(position,radius=.28) {
    for(const e of this.entities.values()){
      if(!e.collider||!e.visible||e.position[1]+e.size[1]/2<=position[1]+.1||e.position[1]-e.size[1]/2>=position[1]+1.7)continue;
      const dx=position[0]-e.position[0],dz=position[2]-e.position[2],c=Math.cos(e.yaw),s=Math.sin(e.yaw);
      const x=c*dx-s*dz,z=s*dx+c*dz;
      if(Math.abs(x)<e.size[0]/2+radius&&Math.abs(z)<e.size[2]/2+radius)return true;
    }return false;
  }
  move(travelerId,dx,dz) {
    const t=this.travelers.find(t=>t.id===travelerId);if(!t||t.seat)return;
    const x=[t.position[0]+dx,t.position[1],t.position[2]],z=[t.position[0],t.position[1],t.position[2]+dz];
    if(!this.collides(x))t.position[0]=x[0];z[0]=t.position[0];if(!this.collides(z))t.position[2]=z[2];
  }
  interact(travelerId) {
    const t=this.travelers.find(t=>t.id===travelerId);if(!t)return null;
    if(t.seat)return this.leaveSeat(t.id);
    const candidates=[];
    for(const [id] of this.seats){const p=this.seatPose(id).position;const d=Math.hypot(p[0]-t.position[0],p[2]-t.position[2]);if(d<3.5)candidates.push({distance:d,seat:id});}
    for(const e of this.entities.values())if(e.interaction){const d=Math.hypot(e.position[0]-t.position[0],e.position[2]-t.position[2]);if(d<3.5)candidates.push({distance:d,entity:e});}
    const first=candidates.sort((a,b)=>a.distance-b.distance)[0];if(!first)return null;
    return first.seat?this.enterSeat(t.id,first.seat):this.command(first.entity.owner,first.entity.interaction.command,first.entity.interaction.args || {});
  }
  snapshot() {
    return JSON.parse(JSON.stringify({schema:'delm-world.snapshot.v1',seed:this.seed,time:this.time,states:Object.fromEntries(this.states),
      entities:[...this.entities.values()],travelers:this.travelers,seats:[...this.seats],metadata:this.metadata}));
  }
  restore(snapshot) {
    if(snapshot.schema!=='delm-world.snapshot.v1'||snapshot.seed!==this.seed)fail('Snapshot schema/seed mismatch');
    if(Object.keys(snapshot.states).sort().join()!==[...this.states.keys()].sort().join())fail('Snapshot state layout mismatch');
    for(const [key,state] of Object.entries(snapshot.states))if(state.owner!==this.states.get(key).owner)fail(`Snapshot changed owner: ${key}`);
    const entities=new Map(snapshot.entities.map(e=>{this.validateEntity(e);const current=this.entities.get(e.id);if(!current||current.owner!==e.owner||current.shape!==e.shape)fail('Snapshot entity ownership mismatch');return [e.id,copy(e)];}));
    if(entities.size!==this.entities.size||!finite(snapshot.time)||snapshot.time<0)fail('Snapshot geometry/time mismatch');
    if(!Array.isArray(snapshot.travelers)||snapshot.travelers.length!==this.travelers.length)fail('Snapshot traveler layout mismatch');
    const travelerIds=new Set(this.travelers.map(t=>t.id)),seenTravelers=new Set(),seenOccupants=new Set();
    const seats=new Map(copy(snapshot.seats));
    if(seats.size!==this.seats.size||snapshot.seats.length!==this.seats.size)fail('Snapshot seat layout mismatch');
    for(const [id,seat] of seats){const current=this.seats.get(id);if(!current)fail('Unknown snapshot seat');
      const a={...seat,occupant:null},b={...current,occupant:null};if(JSON.stringify(a)!==JSON.stringify(b))fail('Snapshot changed seat definition/ownership');
      if(seat.occupant!==null){if(!travelerIds.has(seat.occupant)||seenOccupants.has(seat.occupant))fail('Snapshot violates exclusive seats');seenOccupants.add(seat.occupant);}
    }
    for(const t of snapshot.travelers){
      if(!travelerIds.has(t.id)||seenTravelers.has(t.id)||!Array.isArray(t.position)||t.position.length!==3||!t.position.every(finite)||!finite(t.yaw)||!finite(t.pitch))fail('Invalid snapshot traveler');
      seenTravelers.add(t.id);
      const claimed=[...seats].find(([,s])=>s.occupant===t.id)?.[0]??null;
      if(t.seat!==claimed)fail('Snapshot seat/Traveler occupancy mismatch');
    }
    const previous={states:this.states,entities:this.entities,travelers:this.travelers,seats:this.seats,time:this.time,metadata:this.metadata,events:this.events};
    try{
      this.states=new Map(Object.entries(copy(snapshot.states)));this.entities=entities;this.travelers=copy(snapshot.travelers);
      this.seats=seats;this.time=snapshot.time;this.metadata=copy(snapshot.metadata);this.events=[];this.render();this.validateOutputs();this.validatePresentation();
    }catch(error){Object.assign(this,previous);throw error;}
  }
  reset(){if(!this.initial)fail('World not initialized');this.restore(this.initial);}
  describe(){const bounds=[Infinity,Infinity,-Infinity,-Infinity];for(const e of this.entities.values()){
      const c=Math.abs(Math.cos(e.yaw)),s=Math.abs(Math.sin(e.yaw)),x=(c*e.size[0]+s*e.size[2])/2,z=(s*e.size[0]+c*e.size[2])/2;
      bounds[0]=Math.min(bounds[0],e.position[0]-x);bounds[1]=Math.min(bounds[1],e.position[2]-z);bounds[2]=Math.max(bounds[2],e.position[0]+x);bounds[3]=Math.max(bounds[3],e.position[2]+z);
    }return {seed:this.seed,time:this.time,bounds:bounds.every(finite)?bounds:null,modules:[...this.modules.values()].map(m=>copy(m.contract)),bindings:copy(this.bindings),
    entities:this.entities.size,seats:this.seats.size,states:[...this.states].map(([key,s])=>({key,owner:s.owner})),metadata:copy(this.metadata)};}
}

export async function loadWorld(manifest) {
  const world=new World({seed:manifest.seed??42,travelers:manifest.travelers??2});
  for(const name of manifest.modules){const definition=await import(new URL('./'+name,import.meta.url));world.addModule(definition);}
  return world.bind();
}
