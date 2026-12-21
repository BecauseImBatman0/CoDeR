// Reference pixels are retained so every wall opening can be traced to home.jpeg.
export const SCALE = .025;
export const HEIGHT = 2.8;
export const THICKNESS = .16;
export const point = (x, z) => [(x - 227) * SCALE, (z - 211) * SCALE];
export const walls = [
  {id:'north',a:[12,12],b:[442,12],windows:[[70,120]]},
  {id:'east',a:[442,12],b:[442,410],windows:[[57,112],[307,358]]},
  {id:'south',a:[12,410],b:[442,410],windows:[[44,105]]},
  {id:'west',a:[12,12],b:[12,410],doors:[[280.5,321.5]]},
  {id:'kitchen-east',a:[183,12],b:[183,164]},
  {id:'kitchen-south',a:[86,164],b:[183,164]},
  {id:'utility-south',a:[183,113],b:[282,113],doors:[[249,280]]},
  {id:'bedroom-north-west',a:[282,12],b:[282,156],doors:[[114,155]]},
  {id:'bedroom-north-south',a:[282,156],b:[442,156]},
  {id:'bath-west',a:[307,156],b:[307,264],doors:[[193,223]]},
  {id:'bath-partition',a:[360,156],b:[360,225],doors:[[193,223]]},
  {id:'bath-south',a:[360,225],b:[442,225]},
  {id:'bedroom-south-north',a:[282,264],b:[442,264]},
  {id:'bedroom-south-west',a:[282,264],b:[282,410],doors:[[326,367]]},
];
export const doorSpecs = [
  {id:'entry',hinge:[12,280.5],width:1.025,yaw:-Math.PI/2,openYaw:0,title:'Living Room Door'},
  {id:'bedroom-north',hinge:[282,155],width:1.025,yaw:Math.PI/2,openYaw:0,title:'Master Bedroom Door'},
  {id:'washroom',hinge:[307,223],width:.75,yaw:Math.PI/2,openYaw:0,title:'Washroom Door'},
  {id:'bedroom-south',hinge:[282,367],width:1.025,yaw:Math.PI/2,openYaw:0,title:'Second Bedroom Door'},
];
export const rooms = [
 {id:'living',name:'Living Room · Grand Piano',bounds:[12,164,282,410],at:[95,242]},
 {id:'kitchen',name:'Kitchen / Dining',bounds:[12,12,183,164],at:[92,95]},
 {id:'utility',name:'Utility Room',bounds:[183,12,282,113],at:[236,65]},
 {id:'bedroom-north',name:'Master Bedroom',bounds:[282,12,442,156],at:[350,119]},
 {id:'washroom',name:'Washroom',bounds:[307,156,442,264],at:[334,240]},
 {id:'bath',name:'Bathroom',bounds:[360,156,442,225],at:[396,202]},
 {id:'bedroom-south',name:'Second Bedroom',bounds:[282,264,442,410],at:[346,299]},
];
export const PIANO = {anchor:point(160,270),width:1.24,length:1.84,planScale:.8,yaw:-.12,whiteKeys:36,blackKeys:25};

// Small exterior landing makes both sides of the living-room entrance accessible.
export const ENTRY_LANDING={minX:-7.00,maxX:-5.10,minZ:1.20,maxZ:3.30};

export const INITIAL_PLAYER={position:point(350,119),yaw:Math.PI/2,pitch:-.08};
export const BOTTLE={position:[...point(120,33).slice(0,1),1.0175,point(120,33)[1]],radius:.034,height:.247};
