// Doorway crossings use the fixed, closed-door plane, never the moving leaf.
export function doorwayPoint(door,position){const dx=position[0]-door.root.position.x,dz=position[1]-door.root.position.z,c=Math.cos(door.yaw),s=Math.sin(door.yaw);return {x:c*dx-s*dz,z:s*dx+c*dz};}
// Test the complete closing sweep before moving, so the closer never blocks the next step.
export function closingSweepOccupied(door,position){
 const p=doorwayPoint(door,position),theta=door.root.rotation.y-door.yaw,r=.25,width=door.width;
 const segmentDistance=angle=>{const c=Math.cos(angle),s=-Math.sin(angle),t=Math.max(0,Math.min(width,p.x*c+p.z*s));return Math.hypot(p.x-t*c,p.z-t*s);};
 if(segmentDistance(0)<r||segmentDistance(theta)<r)return true;
 const angle=Math.atan2(-p.z,p.x);return angle>=Math.min(0,theta)&&angle<=Math.max(0,theta)&&Math.hypot(p.x,p.z)<width+r;
}
export class DoorMotion {
 constructor(doors){this.doors=doors;this.previous=null;for(const d of doors){d.swing=Math.PI/2;d.autoClosing=false;d.closePaused=false;d.crossing=null;d.closeDelay=0;}}
 resetTraveler(position){this.previous=[...position];for(const d of this.doors)d.crossing=null;}
 push(door,goal){door.autoClosing=false;door.closePaused=false;door.crossing=null;door.closeDelay=0;door.target=goal;door.velocity=0;}
 observe(position){if(!this.previous){this.resetTraveler(position);return;}
  for(const d of this.doors){if(d.autoCloseEnabled===false){d.crossing=null;continue;}const a=doorwayPoint(d,this.previous),b=doorwayPoint(d,position),dz=b.z-a.z;
   if(Math.abs(dz)>1e-8&&a.z*b.z<=0){const t=-a.z/dz,x=a.x+(b.x-a.x)*t;if(t>=0&&t<=1&&x>.06&&x<d.width-.06){d.crossing={side:Math.sign(dz),cleared:false};d.closeDelay=0;}}
   if(d.crossing&&!d.crossing.cleared){if(d.crossing.side*b.z>.34)d.crossing.cleared=true;else if(d.crossing.side*b.z<-.12)d.crossing=null;}
  }this.previous=[...position];
 }
 step(dt,position,activeDoor,moveDoor,onClose){this.observe(position);
  for(const d of this.doors){if(d.autoCloseEnabled===false){if(d.autoClosing)d.velocity=0;d.autoClosing=false;d.closePaused=false;d.crossing=null;}const local=doorwayPoint(d,position),occupied=Math.abs(local.z)<.34&&local.x>-.24&&local.x<d.width+.24;
   if(d.crossing?.cleared){d.closeDelay=occupied?0:d.closeDelay+dt;if(d.closeDelay>=.35){d.crossing=null;d.autoClosing=true;d.target=d.yaw;d.velocity=0;if(activeDoor===d){onClose();activeDoor=null;}}}
   if(d.autoClosing&&Math.abs(d.root.rotation.y-d.yaw)<1e-5){d.autoClosing=false;d.closePaused=false;d.velocity=0;}
   if(d.autoClosing){d.target=d.yaw;d.closePaused=occupied||closingSweepOccupied(d,position);d.velocity=d.closePaused?0:Math.sign(d.yaw-d.root.rotation.y)*.8;}
   if(!d.velocity)continue;
   const old=d.root.rotation.y,delta=d.target-old,next=old+Math.sign(delta)*Math.min(Math.abs(delta),Math.abs(d.velocity)*dt);
   if(!moveDoor(d,next)){d.velocity=0;if(d.autoClosing)d.closePaused=true;else{d.target=old;if(activeDoor===d)onClose();}}
   else if(Math.abs(next-d.target)<1e-5){d.velocity=0;if(d.autoClosing){d.autoClosing=false;d.closePaused=false;}}
   else if(!d.autoClosing&&activeDoor!==d)d.velocity*=Math.exp(-.6*dt);
   if(Math.abs(d.velocity)<.015)d.velocity=0;
  }
 }
}
