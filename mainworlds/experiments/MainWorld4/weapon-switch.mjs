const ease=t=>t*t*(3-2*t);
export class WeaponSwitch {
  constructor(){this.reset();}
  reset(){this.phase='idle';this.elapsed=0;this.from=0;this.amount=0;this.target=null;this.outgoingView=null;}
  get active(){return this.phase!=='idle';}
  request(id,selected,view){
    if(!['pistol','rifle','sniper'].includes(id))return false;
    if((!this.active||this.phase==='enter')&&id===selected)return false;
    if(this.phase==='exit'){if(this.target===id)return false;this.target=id;return true;}
    this.target=id;this.from=this.amount;this.elapsed=0;this.phase='exit';this.outgoingView=view?structuredClone(view):null;return true;
  }
  step(dt,equip){
    let remaining=dt;
    while(this.active&&remaining>0){
      const duration=this.phase==='exit'?.20*Math.max(.05,1-this.from):.28,left=duration-this.elapsed,used=Math.min(remaining,left);this.elapsed+=used;remaining-=used;
      const t=this.elapsed+1e-10>=duration?1:Math.min(1,this.elapsed/duration);this.amount=this.phase==='exit'?this.from+(1-this.from)*ease(t):1-ease(t);
      if(t<1)break;
      if(this.phase==='exit'){equip(this.target);this.phase='enter';this.elapsed=0;this.from=1;this.amount=1;this.outgoingView=null;}
      else this.reset();
    }
  }
  snapshot(){return {phase:this.phase,elapsed:this.elapsed,from:this.from,amount:this.amount,target:this.target,outgoingView:this.outgoingView?structuredClone(this.outgoingView):null};}
  restore(state){this.reset();if(state)Object.assign(this,structuredClone(state));}
}
