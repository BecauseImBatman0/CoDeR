// Physical seven-segment countdown; entity signals are captured by compact recordings.
export const COUNTDOWN_SECONDS=5;
export const DISPLAY=[201,.16,-24];
export const DIGIT_SEGMENTS=['abcdef','bc','abdeg','abcdg','bcfg','acdfg','acdefg','abc','abcdefg','abcdfg'];
const prefix='rocket-access/countdown-';
const part=(key,size,position,material='metal',extra={})=>({key,size,position,material,rotation:[0,0,0],solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
export function launchDisplayEntities(){
 const defs=[],add=(name,parts)=>defs.push({key:prefix+name,type:'rocket_access',position:[...DISPLAY],yaw:Math.PI/2,parts,params:{kind:'launch countdown billboard'}});
 add('frame',[part('case',[11,6,.5],[0,6,0],'metal',{solid:true}),...[-4,4].map(x=>part('post-'+x,[.5,3.4,.6],[x,1.7,0],'metal',{solid:true})),...[-5.2,5.2].map(x=>part('edge-'+x,[.12,5.7,.12],[x,6,.31])),...[-2.7,2.7].map(y=>part('edge-'+y,[10.5,.12,.12],[0,6+y,.31]))]);
 add('screen',[part('face',[10.4,5.4,.06],[0,6,.28],'rubber',{signalState:'screen'})]);
 const segments={a:[0,8,2.05,.27],g:[0,6,2.05,.27],d:[0,4,2.05,.27],f:[-1.13,7,.27,1.65],b:[1.13,7,.27,1.65],e:[-1.13,5,.27,1.65],c:[1.13,5,.27,1.65]};
 for(const [digit,offset] of [-3.7,-1.75,1.75,3.7].entries())for(const [name,[x,y,w,h]] of Object.entries(segments)){
  const label=digit+'-'+name,px=offset+x*.7,py=6+(y-6)*.7;
  add('socket-'+label,[part('socket',[w*.7+.08,h*.7+.08,.08],[px,py,.34],'rubber',{signalState:'screen'})]);
  add('segment-'+label,[part('led',[w*.7,h*.7,.12],[px,py,.43],'signal_red',{signalState:'red'})]);
 }
 add('colon',[-.5,.5].map((y,i)=>part('dot-'+i,[.26,.26,.12],[0,6+y,.43],'signal_red',{signalState:'red'})));
 return defs;
}
export function countdownDigit(state){return state.phase==='countdown'?Math.max(0,5-Math.floor(state.clock*5/COUNTDOWN_SECONDS+1e-8)):state.phase==='ascent'&&state.clock<8?0:null;}
export function countdownText(state){return '00:'+String(countdownDigit(state)??0).padStart(2,'0');}
export function syncLaunchDisplay(actor,state){
 const digits=countdownText(state).replace(':','');
 actor.entityOverrides.set(prefix+'screen',{signal:'screen'});
 actor.entityOverrides.set(prefix+'colon',{signal:'red'});
 for(let i=0;i<4;i++)for(const name of 'abcdefg'){
  actor.entityOverrides.set(prefix+'socket-'+i+'-'+name,{signal:'screen'});
  actor.entityOverrides.set(prefix+'segment-'+i+'-'+name,{signal:DIGIT_SEGMENTS[Number(digits[i])].includes(name)?'red':'off'});
 }
}
