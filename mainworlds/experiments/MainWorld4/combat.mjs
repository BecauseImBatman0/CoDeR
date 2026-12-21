// Gameplay tuning, not a claim of measured firearm ballistics.
export const WEAPONS = Object.freeze({
  pistol: Object.freeze({name:'P9 · Pistol', mode:'Semi-auto', capacity:12, damage:34, interval:.23, reload:1.35, kick:.95, rise:.024, spread:.0018}),
  rifle: Object.freeze({name:'R4 · Rifle', mode:'Full-auto', capacity:30, damage:25, interval:.1, reload:1.85, kick:.62, rise:.012, spread:.003}),
  sniper: Object.freeze({name:'S8 · Sniper', mode:'Bolt-action · 6×', capacity:5, damage:100, interval:1.25, reload:2.5, kick:1.65, rise:.045, spread:.007}),
});

// Exact underdamped spring solution; stable across different display frame rates.
export class Spring {
  constructor(frequency=16, damping=.72){this.frequency=frequency;this.damping=damping;this.x=0;this.v=0;}
  impulse(value){this.v+=value;}
  step(dt){
    const w=this.frequency,z=this.damping,wd=w*Math.sqrt(1-z*z),a=this.x,b=(this.v+z*w*a)/wd;
    const c=Math.cos(wd*dt),s=Math.sin(wd*dt),e=Math.exp(-z*w*dt);
    this.x=e*(a*c+b*s);this.v=e*((b*wd-z*w*a)*c+(-a*wd-z*w*b)*s);
  }
  reset(){this.x=this.v=0;}
}

export class Arsenal {
  constructor(){this.reset();}
  reset(){this.selected='pistol';this.ammo={pistol:12,rifle:30,sniper:5};this.cooldown=0;this.reloading=0;this.trigger=false;this.edge=false;this.shots=0;}
  get spec(){return WEAPONS[this.selected];}
  select(id){if(!WEAPONS[id]||id===this.selected)return false;this.selected=id;this.reloading=0;this.cooldown=Math.max(this.cooldown,.2);this.cancel();return true;}
  press(){if(!this.trigger)this.edge=true;this.trigger=true;}
  release(){this.trigger=false;}
  cancel(){this.trigger=false;this.edge=false;}
  reload(){if(this.reloading||this.ammo[this.selected]===this.spec.capacity)return false;this.reloading=this.spec.reload;this.cancel();return true;}
  step(dt){this.cooldown=Math.max(0,this.cooldown-dt);if(this.reloading){this.reloading=Math.max(0,this.reloading-dt);if(!this.reloading)this.ammo[this.selected]=this.spec.capacity;}}
  fire(){
    const requested=this.selected==='rifle'?(this.trigger||this.edge):this.edge;this.edge=false;
    if(!requested||this.cooldown>1e-7||this.reloading)return false;
    if(!this.ammo[this.selected]){this.reload();return false;}
    this.ammo[this.selected]--;this.cooldown=this.spec.interval;this.shots++;return true;
  }
}
