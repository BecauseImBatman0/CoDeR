import {CONTACT_POSES} from '../smplh-ego-world/shared/ego-contact-poses.mjs';
export const GRIP_STORAGE_KEY='mainworld2/sword-grip/v1';
export const DEFAULT_GRIP={version:1,pose:structuredClone(CONTACT_POSES.bottle.pose),wristOffset:[0,0,0],wristDegrees:[0,0,0]};
export function validateGrip(value){
 const array=(v,n,min,max)=>Array.isArray(v)&&v.length===n&&v.every(x=>Number.isFinite(x)&&x>=min&&x<=max);
 if(value?.version!==1||!Array.isArray(value.pose?.joints)||value.pose.joints.length!==5||!value.pose.joints.every(v=>array(v,3,-Math.PI,Math.PI))||!array(value.pose.spread,5,-.65,.65)||!Number.isFinite(value.pose.thumbOpposition)||value.pose.thumbOpposition<0||value.pose.thumbOpposition>1||!array(value.wristOffset,3,-.15,.15)||!array(value.wristDegrees,3,-90,90))throw Error('Invalid sword grip parameters or out-of-range values');
 return structuredClone(value);
}
export function loadGrip(){try{return validateGrip(JSON.parse(localStorage.getItem(GRIP_STORAGE_KEY)));}catch{return structuredClone(DEFAULT_GRIP);}}
