import {WorldRecorder} from '../MainWorld/worldsystem/recording/recorder.mjs';
import {SolarRecordingRegistry} from '../MainWorld3/recording/registry.mjs';
import {WORLD_ID} from './world.mjs';
import {SCOPE_OVERLAY} from './scope-overlay.mjs';

// Capture bounded actor / gun / camera parameters, never per-frame mesh arrays.
export class CombatCompactState {
  constructor(runtime){this.runtime=runtime;this.catalog={schema:'mainworld.compact-trajectory.v2',adapter:'mainworld4.state.v1',worldId:WORLD_ID,sceneId:runtime.sceneId??'courtyard',enemyLayout:structuredClone(runtime.enemyLayout),poseLibrary:{schema:'mainworld4.pose-library.v1',slots:Object.fromEntries(Object.entries(runtime.poseLibrary?.slots??{}).map(([k,{evaluated,...entry}])=>[k,structuredClone(entry)]))}};this.catalog.players=runtime.describe().travelers?.map(({id,name})=>({id,name}));this.catalog.recordingPlayerId=runtime.describe().activeTravelerId;if(runtime.poseLibrary?.enemyPose){const {evaluated,...entry}=runtime.poseLibrary.enemyPose;this.catalog.poseLibrary.enemyPose=structuredClone(entry);}}
  sample({input={},events=[]}){
    const {camera}=this.runtime,state=this.runtime.capture(),activeTravelerId='player-'+((state.activePlayerId??0)+1),travelers=state.players?.map(p=>({id:'player-'+(p.id+1),name:p.name,position:p.player.position,yaw:p.player.yaw,pitch:p.player.pitch,health:p.health,weapon:p.arsenal.selected,controlledSeconds:p.controlledSeconds}));
    return {worldClock:{time:this.runtime.time(),revision:0},worldTime:this.runtime.time(),activeTravelerId,travelers,time:this.runtime.time(),overview:false,input,events,pose:{position:camera.position.toArray(),quaternion:camera.quaternion.toArray(),fov:camera.fov,near:camera.near,far:camera.far,sourceAspect:camera.aspect},actor:{...state,perspective:'first'},profile:'v4-ego90-white'};
  }
  apply(s){this.runtime.restore(s);}
}
// Both recordings are projections of one sampled world, with identical frame
// numbers and timestamps. No second renderer or live geometry capture is needed.
export function playerPerspective(sample,id){
  const {perspectives,...shared}=sample.actor,p=shared.players[id],view=perspectives[id],m=shared.presentation?.players?.[id];
  return {...sample,activeTravelerId:'player-'+(id+1),pose:view.pose,actor:{...shared,...p,activePlayerId:id,controlPlayerId:shared.activePlayerId,view:view.view,perspective:view.view.cameraMode??'first',presentation:{...shared.presentation,position:m?.position??p.player.position,bob:m?.bob??p.bob,gait:m?.gait??p.playerGait,switchAmount:view.view.switchAmount}}};
}
export class CombatRecorder extends WorldRecorder {
  constructor(runtime,options){super(runtime,options);this.recordings=[];}
  state(){return {...super.state(),recordings:this.recordings??[],pairId:this.pairId};}
  async start(){
    if(this.active||this.busy)return;
    this.pairId=crypto.randomUUID();this.recordings=[];
    try{return await super.start();}catch(e){
      // Keep any successfully created session and captured samples recoverable
      // even if creating its companion failed.
      if(this.recordings[0]?.id){this.id=this.recordings[0].id;this.flush();}
      throw e;
    }
  }
  mergeResults(){
    const first=this.recordings.find(Boolean);if(!first)return null;
    return {...first,state:!this.pairId?first.state:this.recordings[0]?.state==='saved'&&this.recordings[1]?.state==='saved'?'saved':'partial',pairId:this.pairId,sessionUrl:first.sessionUrl,sessionDirectory:first.sessionDirectory,recordings:this.recordings.map(r=>r?{...r}:null)};
  }
  async send(type,value){
    if(type==='start'){
      const resources=[...new Set([...value.resources,'experiments/MainWorld4/index.html','experiments/MainWorld4/styles.css',SCOPE_OVERLAY.module])];
      for(let id=0;id<2;id++){
        const playerId='player-'+(id+1),catalog={...value.catalog,recordingPlayerId:playerId,simultaneousRecording:{id:this.pairId,playerIds:['player-1','player-2'],viewPlayerId:playerId,timebase:'shared sample frame and seconds'}};
        this.recordings[id]=await super.send('start',{...value,resources,catalog,activeTravelerId:playerId});
      }
      return this.mergeResults();
    }
    if(type==='chunk'){
      return Promise.all(this.recordings.map((r,id)=>super.send('chunk',{...value,id:r.id,samples:value.samples.map(s=>playerPerspective(s,id))})));
    }
    if(type==='finish'){
      const settled=await Promise.allSettled(this.recordings.map(async(r,id)=>{const result=await super.send('finish',{...value,id:r.id});this.recordings[id]=result;return result;}));
      this.result=this.mergeResults();
      const failed=settled.filter(r=>r.status==='rejected');if(failed.length)throw Error(failed.map(r=>r.reason.message).join('; '));
      return this.result;
    }
    return super.send(type,value);
  }
  note(type,detail){super.note(type,detail);if(this.active&&Number.isInteger(detail?.playerId)){const event=this.events.at(-1);if(event)event.travelerId='player-'+(detail.playerId+1);}}
  watchResult(){
    this.stopWatching();const generation=this.pollGeneration;if(!this.recordings.length||this.active)return;
    const poll=async()=>{
      let retry=false;
      for(const [id,recording] of this.recordings.entries()){
        if(!recording)continue;
        try{const response=await fetch(new URL('../MainWorld/worldsystem/api/recordings/'+recording.id,import.meta.url));if(!response.ok)throw Error('Status unavailable');const result=await response.json();if(this.pollGeneration!==generation)return;this.recordings[id]=result;const row=result.renders?.find(r=>r.id===result.autoRenderId);if(row&&['queued','preparing'].includes(row.state))retry=true;}catch{retry=true;}
      }
      if(this.pollGeneration!==generation)return;this.result=this.mergeResults();this.change(this.state());
      if(retry)this.resultTimer=setTimeout(poll,2500);
    };this.resultTimer=setTimeout(poll,0);
  }
  async recover(){
    if(this.active||this.busy)return;this.stopWatching();this.busy=true;this.change(this.state());
    try{
      // A single writer owns the durable outbox for both streams. Its existing
      // finish endpoint is idempotent, so a partial retry cannot double-export.
      const recovered=await super.send('recover');
      const discovered=[];
      for(const result of recovered){const response=await fetch(new URL(result.url+'recording.json',new URL('../MainWorld/worldsystem/',import.meta.url)));if(!response.ok)throw Error('Failed to read recovered recording metadata');const metadata=await response.json();discovered.push({result,pair:metadata.catalog?.simultaneousRecording,id:Number(metadata.catalog?.recordingPlayerId?.split('-')[1])-1});}
      const latest=discovered.filter(r=>r.pair).at(-1);
      if(latest){if(this.pairId!==latest.pair.id)this.recordings=[];this.pairId=latest.pair.id;for(const item of discovered)if(item.pair?.id===this.pairId)this.recordings[item.id]=item.result;
        // Recovering after a reload may leave only one unfinished stream in the
        // outbox. Look up its already-saved companion through the list endpoint.
        if(!this.recordings[0]||!this.recordings[1])await this.findCompanion();
      }else if(recovered.length){this.pairId=null;this.recordings=[recovered.at(-1)];}
      if(this.pairId&&(!this.recordings[0]||!this.recordings[1])){await this.findCompanion();if(!this.recordings[0]||!this.recordings[1])throw Error('Only one view found; dual-player recording recovery incomplete');}
      this.result=this.mergeResults();this.id=this.result?.id??this.id;this.error=null;return this.result;
    }catch(e){this.error=e.message;throw e;}finally{this.busy=false;this.change(this.state());this.watchResult();}
  }
  async findCompanion(){
    const response=await fetch(new URL('../MainWorld/worldsystem/api/recordings',import.meta.url));if(!response.ok)throw Error('Failed to locate companion recording');
    const data=await response.json(),items=Array.isArray(data)?data:(data.recordings??[]);
    for(const item of items){if(!item.url?.includes('/MainWorld4/'))continue;const metadataResponse=await fetch(new URL(item.url+'recording.json',new URL('../MainWorld/worldsystem/',import.meta.url)));if(!metadataResponse.ok)continue;const metadata=await metadataResponse.json();if(metadata.catalog?.simultaneousRecording?.id!==this.pairId)continue;const id=Number(metadata.catalog.recordingPlayerId.split('-')[1])-1;this.recordings[id]=item;if(this.recordings[0]&&this.recordings[1])break;}
  }
}
export class CombatRegistry extends SolarRecordingRegistry {
  constructor(runtime){
    super(runtime);
    this.manifest.screenOverlay={...SCOPE_OVERLAY};
    for(const p of this.manifest.parts)p.semantic=/enemy|smplh|mano|player/.test(p.key)?2:/weapon/.test(p.key)?9:/ground|paving/.test(p.key)?1:/tree/.test(p.key)?5:6;
    this.manifest.addressing='stable part/triangle/barycentric; complete SMPL-H bodies, MANO hands and SMPL-H arms evaluated from captured parameters';
  }
  sample(s){const out=super.sample(s);out.record.view.scopeOverlay={kind:SCOPE_OVERLAY.kind,enabled:s.actor.arsenal.selected==='sniper'&&s.actor.scope};out.record.activePlayerId=s.actor.activePlayerId??0;out.record.players=s.travelers??[];out.record.interactionParameters={activePlayerId:s.actor.activePlayerId??0,weapon:s.actor.arsenal.selected,enemies:s.actor.enemies,health:s.actor.health,aim:s.actor.aim,scope:s.actor.scope,shots:s.actor.arsenal.shots};return out;}
}
