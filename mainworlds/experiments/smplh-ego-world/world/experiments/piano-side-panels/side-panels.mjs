export function addPianoSidePanels(space,g){
 const keyEdge=(g.whiteKeys-1)*g.keyWidth/2+(g.keyWidth-.0015*g.scale)/2;
 const inner=keyEdge+.003,outer=g.caseWidth/2,width=outer-inner,bottom=.769,top=g.baseY+g.halfThickness+g.blackRise+.004;
 return [-1,1].map(sign=>{
  const mesh=space.box(`piano/wood-side-${sign<0?'left':'right'}`,[width,top-bottom,.395],[sign*(inner+outer)/2,(top+bottom)/2,-.3625],space.station,space.materials.white);
  mesh.userData.materialKind='walnut veneer';mesh.userData.keyClearanceMeters=.003;
  return mesh;
 });
}
