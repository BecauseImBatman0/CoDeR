export const MAX_WORLD_TIME=86400;
export function formatWorldTime(value){
 const t=Math.max(0,Math.min(MAX_WORLD_TIME,value)),whole=Math.floor(t);
 return [Math.floor(whole/3600),Math.floor(whole/60)%60,whole%60].map(n=>String(n).padStart(2,'0')).join(':')+'.'+Math.floor((t-whole)*10+1e-6);
}
export function parseWorldTime(text){
 const s=String(text).trim();if(!/^(?:\d+:)?(?:\d+:)?\d+(?:\.\d+)?$/.test(s))return null;
 const parts=s.split(':').map(Number);if(parts.length>1&&parts.slice(1).some(x=>x>=60))return null;
 const t=parts.reduce((sum,x)=>sum*60+x,0);return Number.isFinite(t)&&t>=0&&t<=MAX_WORLD_TIME?t:null;
}
export function mountWorldTime({element,state,seek,configure,onError}){
 const range=element.querySelector('#world-time-range'),input=element.querySelector('#world-time-input'),toggle=element.querySelector('#world-time-toggle'),speed=element.querySelector('#world-time-speed'),extent=element.querySelector('#world-time-extent'),end=element.querySelector('#world-time-end');
 const sizes=[600,3600,86400];let editing=false;
 range.addEventListener('input',()=>seek(Number(range.value),'slider'));
 input.addEventListener('focus',()=>editing=true);
 const commit=()=>{const t=parseWorldTime(input.value);if(t===null){input.setAttribute('aria-invalid','true');onError('Enter HH:MM:SS within 0 to 24 hours');return;}input.removeAttribute('aria-invalid');seek(t,'time-input');};
 input.addEventListener('change',commit);input.addEventListener('blur',()=>editing=false);input.addEventListener('keydown',e=>{if(e.key==='Enter'){commit();input.blur();}if(e.key==='Escape'){editing=false;input.value=formatWorldTime(state().time);input.blur();}});
 toggle.onclick=()=>configure({running:!state().running},'pause-button');
 speed.onchange=()=>configure({rate:Number(speed.value)},'speed-select');
 extent.onchange=()=>{range.max=extent.value;end.textContent=formatWorldTime(Number(extent.value)).slice(0,8);};
 for(const button of element.querySelectorAll('[data-time-step]'))button.onclick=()=>seek(Math.max(0,Math.min(MAX_WORLD_TIME,state().time+Number(button.dataset.timeStep))),'step-button');
 return {update(){const s=state();if(s.time>Number(range.max)){const n=sizes.find(x=>x>=s.time)??MAX_WORLD_TIME;range.max=String(n);extent.value=String(n);}
  range.value=String(s.time);range.setAttribute('aria-valuetext',formatWorldTime(s.time));range.style.setProperty('--progress',(100*s.time/Number(range.max))+'%');if(!editing)input.value=formatWorldTime(s.time);
  toggle.textContent=s.running?'Ⅱ Pause':'▶ Resume';toggle.setAttribute('aria-pressed',String(!s.running));speed.value=String(s.rate);end.textContent=formatWorldTime(Number(range.max)).slice(0,8);
 }};
}
