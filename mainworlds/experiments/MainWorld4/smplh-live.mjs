import * as T from 'three';
export const eulerQuaternion=degrees=>new T.Quaternion().setFromEuler(new T.Euler(...degrees.map(T.MathUtils.degToRad),'XYZ'));
export const quaternionDegrees=q=>new T.Euler().setFromQuaternion(q,'XYZ').toArray().slice(0,3).map(T.MathUtils.radToDeg);
export function rawHandPose(degrees){
  return [0,0,0,...degrees.flatMap(a=>{const q=eulerQuaternion(a);if(q.w<0)q.set(-q.x,-q.y,-q.z,-q.w);const angle=2*Math.acos(T.MathUtils.clamp(q.w,-1,1)),sin=Math.sqrt(Math.max(0,1-q.w*q.w));return sin<1e-9?[0,0,0]:[q.x,q.y,q.z].map(x=>x/sin*angle);})];
}
