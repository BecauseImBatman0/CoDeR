export const contract = {
  id: 'vehicles',
  summary: 'Six town cars, two driveable with obstacle-aware steering and persistent poses',
  owns: ['vehicles.cars'],
  requires: {obstacles: {from: 'town.obstacles', type: 'json'}},
  provides: {pose: 'pose', pose2: 'pose', fleet: 'json'}
};

export function create(api) {
  const initial = [[-56,-27,0],[-20,0,0],[-36,42,Math.PI/2],[0,42,Math.PI/2],[36,42,Math.PI/2],[72,42,Math.PI/2]];
  api.defineState('vehicles.cars', initial.map(([x,z,yaw]) => ({x,y:0,z,yaw,speed:0})));
  const pose = index => {const {x,y,z,yaw}=api.getState('vehicles.cars')[index];return {x,y,z,yaw};};
  api.provide('pose', () => pose(0));
  api.provide('pose2', () => pose(1));
  api.provide('fleet', () => api.getState('vehicles.cars').map((p,i)=>({id:`vehicles/car-${i+1}`,driveable:i<2,...p})));
  const colors = ['#a8bbc6','#c3bba8','#d2d3d1','#b9bdc1','#bfc7bc','#c7c0cc'];
  const parts = [
    ['body',[0,.78,0],[2.05,.65,4.15]],
    ['hood',[0,1.08,1.25],[1.95,.3,1.45]],
    ['cabin',[0,1.38,-.35],[1.8,.75,1.95]],
    ['windshield',[0,1.48,.65],[1.6,.48,.06]],
    ['rear-window',[0,1.48,-1.35],[1.6,.48,.06]],
    ...[-1,1].flatMap(x=>[-1.28,1.28].map(z=>[`wheel-${x}-${z}`,[x,.4,z],[.24,.65,.65]])),
    ...[-.66,.66].map(x=>[`lamp-${x}`,[x,.84,2.1],[.45,.2,.08]])
  ];
  for(let i=0;i<6;i++) for(const [name,position,size] of parts) {
    api.entity({id:`vehicles/car-${i+1}-${name}`,position,size,
      color:name.startsWith('wheel')?'#50575b':name.includes('window')||name==='windshield'?'#667d88':name.startsWith('lamp')?'#faf8de':colors[i],
      collider:name==='body',tags:name==='body'?['vehicle']:[],
      label:name==='body'?`Car ${i+1}${i<2?' · E: drive / exit':''}`:undefined});
  }
  // Separating-axis test between two horizontal oriented boxes.
  const overlap=(a,aw,ad,b,bw,bd)=>{
    const ca=Math.cos(a.yaw),sa=Math.sin(a.yaw),cb=Math.cos(b.yaw),sb=Math.sin(b.yaw);
    const aa=[[ca,-sa],[sa,ca]],bb=[[cb,-sb],[sb,cb]],dx=b.x-a.x,dz=b.z-a.z;
    return [...aa,...bb].every(([x,z])=>Math.abs(dx*x+dz*z)<
      aw/2*Math.abs(aa[0][0]*x+aa[0][1]*z)+ad/2*Math.abs(aa[1][0]*x+aa[1][1]*z)+
      bw/2*Math.abs(bb[0][0]*x+bb[0][1]*z)+bd/2*Math.abs(bb[1][0]*x+bb[1][1]*z)+.08);
  };
  const driveCar=(index,args={})=>{
    const throttle=Math.max(-1,Math.min(1,Number(args.throttle)||0));
    const steer=Math.max(-1,Math.min(1,Number(args.steer)||0));
    const dt=Number(args.dt);
    if(!Number.isFinite(dt)||dt<=0)return pose(index);
    const duration=Math.min(dt,10), steps=Math.max(1,Math.ceil(duration/.025));
    const obstacles=api.input('obstacles');
    const cars=api.getState('vehicles.cars'), car=cars[index], h=duration/steps;
    for(let step=0;step<steps;step++) {
      const goal=throttle*(throttle<0?4:9);
      const speed=car.speed+Math.max(-12*h,Math.min(12*h,goal-car.speed));
      const yaw=car.yaw+steer*speed/3.1*h;
      const next={...car,x:car.x+Math.sin(yaw)*speed*h,z:car.z+Math.cos(yaw)*speed*h,yaw,speed};
      const blocked=next.x < -61 || next.x > 94 || next.z < -47 || next.z > 47 ||
        obstacles.some(o=>overlap(next,2.05,4.15,{x:o.x,z:o.z,yaw:0},o.w,o.d)) ||
        cars.some((p,j)=>j!==index&&overlap(next,2.05,4.15,p,2.05,4.15));
      if(blocked){car.speed=0;break;}
      Object.assign(car,next);
    }
    api.setState('vehicles.cars',cars);
    return pose(index);
  };
  const render=()=>{
    api.getState('vehicles.cars').forEach((car,i)=>{
      const c=Math.cos(car.yaw),s=Math.sin(car.yaw);
      for(const [name,[x,y,z]] of parts) api.updateEntity(`vehicles/car-${i+1}-${name}`,{
        position:[car.x+c*x+s*z,car.y+y,car.z-s*x+c*z],yaw:car.yaw});
    });
  };
  api.setMetadata('fleet',{total:6,driveable:2,commands:['vehicles.drive','vehicles.drive2'],
    controls:'E enters/exits nearest driver seat; WASD drives. Tab switches Travelers. Seats are exclusive.'});
  return {render,commands:{drive:args=>driveCar(0,args),drive2:args=>driveCar(1,args)}};
}
