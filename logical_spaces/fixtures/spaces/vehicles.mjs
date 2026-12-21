export const contract={id:'vehicles',summary:'Shared vehicle state and a drivable car',owns:['vehicles.pose'],requires:{roads:{from:'town.roads',type:'json'}},provides:{pose:'pose'}};
export function create(api){
 api.defineState('vehicles.pose',{x:4,y:0,z:0,yaw:Math.PI/2});api.provide('pose',()=>api.getState('vehicles.pose'));
 api.entity({id:'vehicles/body',size:[1.8,1.1,4],position:[4,.75,0],color:'#879ead',collider:true,tags:['vehicle']});
 api.entity({id:'vehicles/cabin',size:[1.6,.7,2],position:[4,1.55,0],color:'#a8bac4'});
 return {start(){api.setMetadata('roads',api.input('roads'));},commands:{drive({throttle=0,steer=0,dt=.05}){const p=api.getState('vehicles.pose');p.yaw+=steer*dt*1.1;p.x+=Math.sin(p.yaw)*throttle*dt*9;p.z+=Math.cos(p.yaw)*throttle*dt*9;api.setState('vehicles.pose',p);}},render(){const p=api.getState('vehicles.pose');api.updateEntity('vehicles/body',{position:[p.x,.75,p.z],yaw:p.yaw});api.updateEntity('vehicles/cabin',{position:[p.x,1.55,p.z],yaw:p.yaw});}};
}
