export const contract={id:'cockpit',summary:'Independent cockpit binds its camera to the vehicle pose',owns:[],requires:{pose:{from:'vehicles.pose',type:'pose'}},provides:{}};
export function create(api){api.addSeat({id:'cockpit/driver',position:[0,1.8,0],poseInput:'pose',controlTarget:'vehicles.drive'});return {};}
