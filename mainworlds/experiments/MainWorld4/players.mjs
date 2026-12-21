import {Arsenal} from './combat.mjs';
import {createBody} from './actors.mjs';
import {buildGun} from './weapons.mjs';

export const PLAYER_NAMES=['Player 1','Player 2'];
export function initialPlayer(id,spawn){
  return {id,name:PLAYER_NAMES[id],player:{position:[spawn[0]+id*2.2,spawn[1],spawn[2]],yaw:0,pitch:-.022,vy:0,vx:0,vz:0,grounded:true},health:100,controlledSeconds:0,playerMoving:false,playerGait:0,bob:0,aim:false,aimBlend:0,scope:false,weaponSwitch:null,arsenal:{...new Arsenal()},springs:[[0,0],[0,0],[0,0]],lastHitEnemyId:null,hitTime:0,damageFlash:0,flashTime:0,view:null};
}

// All meshes exist before recording begins. Only the inactive player's full
// avatar is visible; the active player uses the established first-person rig.
export function createPlayerAvatar(model,id,scene,library){
  const body=createBody(model,'player-'+id,scene,false,'rifle');body.root.name='player/'+id+'/full-avatar';
  const guns={rifle:body.gun,pistol:buildGun('pistol'),sniper:buildGun('sniper')};
  for(const [weapon,gun] of Object.entries(guns)){gun.root.name='player/'+id+'/'+weapon;if(weapon!=='rifle')body.root.add(gun.root);}
  for(const mesh of body.hitMeshes){delete mesh.userData.enemyId;mesh.userData.playerId=id;}
  return {body,guns,pose(state,active){
    body.root.visible=!active;const weapon=state.arsenal.selected;
    body.setAuthored(library.enemyPose??library.slots[weapon+'-'+(state.aimBlend>.5?'aim':'hip')]??library.slots[weapon+'-hip']);
    body.root.position.fromArray(state.player.position);body.root.rotation.set(state.health<=0?Math.PI/2:0,state.player.yaw+Math.PI,0,'YXZ');body.pose(state.bob,state.playerGait??0,state.health>0?(state.bodyRecoil??state.springs?.[0]?.[0]??0):0,state.health>0?(state.bodyRoll??(state.springs?.[2]?.[0]??0)*.8):0);
    for(const [id,gun] of Object.entries(guns)){if(id!=='rifle'){gun.root.position.copy(body.gun.root.position);gun.root.quaternion.copy(body.gun.root.quaternion);gun.root.scale.copy(body.gun.root.scale);}gun.root.visible=id===weapon;gun.flash.visible=id===weapon&&state.flashTime>0&&state.health>0;if(gun.slide)gun.slide.position.z=gun.flash.visible?.018:0;}
  }};
}
