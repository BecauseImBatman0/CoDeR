// Human-scale cabin details, with a clear central aisle and unobstructed east hatch.
export function cabinParts(){
 const p=[],F=9.915;
 const box=(key,size,position,material='plaster',extra={})=>p.push({key:'cabin/'+key,size,position,rotation:[0,0,0],material,solid:false,walkable:false,bornAt:0,expiresAt:null,projectable:true,...extra});
 const mesh=(key,g,pos,material='metal',extra={})=>box(key,[1,1,1],pos,material,{meshGeometry:g,...extra});
 // Segmented deck with an uninterrupted center aisle.
 for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++)if(Math.hypot(Math.abs(x)+.46,Math.abs(z)+.46)<3.5)box(`deck-${x}-${z}`,[.965,.018,.965],[x,F+.009,z],'pavement');
 for(const x of [-.52,.52])box('aisle-'+x,[.025,.025,4.9],[x,F+.02,.1],'metal');
 for(const y of [F+.12,F+2.86])mesh('liner-ring-'+y,{kind:'torus',radius:3.52,tube:.035},[0,y,0],'metal',{rotation:[Math.PI/2,0,0]});
 for(const a of [.22,.65,2.2,2.62,3.8,4.3,4.9,5.5,5.95]){
  const x=Math.sin(a)*3.49,z=Math.cos(a)*3.49;
  box('rib-'+a,[.07,2.65,.06],[x,F+1.46,z],'metal',{rotation:[0,a,0]});
 }
 // Main desk, sloped instrument face and three recessed displays below the window.
 box('console',[2.48,.78,.72],[0,F+.39,-2.62],'metal',{solid:true});
 box('console-top',[2.6,.12,.89],[0,F+.87,-2.60],'plaster',{rotation:[-.15,0,0]});
 for(const x of [-.83,0,.83]){
  box('monitor-bezel-'+x,[.77,.46,.12],[x,F+1.11,-2.85],'metal',{rotation:[-.2,0,0]});
  box('monitor-pane-'+x,[.66,.35,.025],[x,F+1.11,-2.78],'glass',{rotation:[-.2,0,0]});
  for(let j=0;j<4;j++)box(`display-${x}-${j}`,[.10+j*.045,.018,.008],[x-.16+j*.065,F+.99+j*.06,-2.753],'plaster');
  for(let j=0;j<3;j++)mesh(`dial-${x}-${j}`,{kind:'cylinder',top:.049,bottom:.049,height:.025},[x-.19+j*.19,F+.974,-2.33],'metal');
 }
 for(const x of [-.32,0,.32])box('switch-'+x,[.11,.055,.12],[x,F+.977,-2.1],x===0?'signal_green':'metal');
 // Side instrument wings and grab handles stop short of the boarding aisle.
 for(const side of [-1,1]){
  box('console-wing-'+side,[.65,.84,1.05],[side*1.65,F+.42,-2.02],'metal',{solid:true});
  for(let j=0;j<4;j++)box(`wing-toggle-${side}-${j}`,[.14,.06,.08],[side*1.65,F+.87,-2.32+j*.2],'metal');
  mesh('handhold-'+side,{kind:'beam',from:[side*1.91,F+1.1,-2.38],to:[side*1.91,F+1.1,-1.68],radius:.035,segments:12},[0,0,0]);
 }
 // Two contoured seats, split cushions, headrests, harnesses and pedestal bases.
 for(const x of [-1.45,1.45]){
  mesh('seat-pedestal-'+x,{kind:'cylinder',top:.22,bottom:.34,height:.3},[x,F+.15,1.48]);
  box('seat-base-'+x,[.88,.20,.94],[x,F+.40,1.48],'metal',{solid:true});
  for(const side of [-1,1])box(`seat-cushion-${x}-${side}`,[.38,.15,.82],[x+side*.20,F+.57,1.44],'seat');
  box('seat-back-'+x,[.86,1.10,.18],[x,F+1.08,1.86],'seat',{solid:true,rotation:[-.12,0,0]});
  box('headrest-'+x,[.53,.30,.19],[x,F+1.78,1.94],'seat');
  for(const side of [-1,1]){
   box(`arm-${x}-${side}`,[.11,.12,.67],[x+side*.48,F+.92,1.42],'metal');
   box(`harness-${x}-${side}`,[.07,.76,.025],[x+side*.19,F+1.18,1.736],'metal',{rotation:[-.12,0,side*.13]});
  }
  box('buckle-'+x,[.17,.14,.05],[x,F+.80,1.72],'metal');
 }
 for(const x of [-.84,.84]){
  box('rear-locker-'+x,[.72,1.64,.44],[x,F+.82,3.03],'plaster',{solid:true});
  for(let j=0;j<3;j++){
   box(`locker-seam-${x}-${j}`,[.66,.018,.016],[x,F+.37+j*.49,3.26],'metal');
   box(`locker-pull-${x}-${j}`,[.20,.045,.05],[x,F+.55+j*.49,2.79],'metal');
  }
 }
 // Ceiling ventilation and inset light strips remain above standing head height.
 mesh('ceiling-vent',{kind:'cylinder',top:.64,bottom:.64,height:.08},[0,F+2.97,.6],'metal');
 for(let i=-3;i<=3;i++)box('vent-slot-'+i,[.77,.012,.025],[0,F+2.923,.6+i*.12],'plaster');
 for(const x of [-1.8,1.8])box('ceiling-light-'+x,[.12,.055,2.8],[x,F+2.97,0],'glass');
 return p;
}
