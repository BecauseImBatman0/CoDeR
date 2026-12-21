export const contract = {
  id:'cockpit', summary:'Two exclusive driver seats bound directly to live vehicle poses',
  owns:[],
  requires:{vehiclePose:{from:'vehicles.pose',type:'pose'},vehiclePose2:{from:'vehicles.pose2',type:'pose'}},
  provides:{driverPosition:'position',secondDriverPosition:'position'}
};
export function create(api) {
  const specs=[['driver','vehiclePose','vehicles.drive'],['driver-2','vehiclePose2','vehicles.drive2']];
  for(const [id,poseInput,controlTarget] of specs) api.addSeat({id:`cockpit/${id}`,
    position:[-.38,1.8,.15],poseInput,controlTarget});
  const position=input=>{const p=api.input(input),c=Math.cos(p.yaw),s=Math.sin(p.yaw);
    return [p.x-.38*c+.15*s,p.y+1.8,p.z+.38*s+.15*c];};
  api.provide('driverPosition',()=>position('vehiclePose'));
  api.provide('secondDriverPosition',()=>position('vehiclePose2'));
  api.setMetadata('seats','Two Travelers share each exclusive driver seat; camera translation and yaw follow the current vehicle pose.');
  return {};
}
