// Conservative envelope including the retracted boarding equipment.
export const ROCKET_VIEW_BOUNDS=Object.freeze({half:[8,12.4,8],centerY:12.1});
// Intersect a vertical sweep of the rocket envelope with the six view planes.
// The resulting height is where its last corner clears this fixed view.
export function verticalExitHeight(frustum,origin){
 const {half,centerY}=ROCKET_VIEW_BOUNDS;let low=0,high=Infinity;
 for(const {normal:n,constant} of frustum.planes){
  const d=n.x*origin[0]+n.y*(origin[1]+centerY)+n.z*origin[2]+constant+Math.abs(n.x)*half[0]+Math.abs(n.y)*half[1]+Math.abs(n.z)*half[2];
  if(Math.abs(n.y)<1e-10){if(d<0)return null;continue;}
  if(n.y<0)high=Math.min(high,d/-n.y);else low=Math.max(low,-d/n.y);
 }
 return high>=low&&Number.isFinite(high)?Math.max(0,high)+.01:null;
}
