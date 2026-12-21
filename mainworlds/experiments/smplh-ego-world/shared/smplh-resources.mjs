// Shared, experiment-local model resources for current and future scenes.
import {loadManoModels} from '../world/experiments/mano-piano/mano-core.mjs';
import {loadSmplhArms} from '../world/experiments/smplh-piano/smplh-arm.mjs';
export {createManoHandRig} from '../world/experiments/mano-piano/mano-rig.mjs';
export {createSmplhArmRig} from '../world/experiments/smplh-piano/smplh-arm.mjs';
let cached;
export function loadHandAndArmModels(){
 return cached??=Promise.all([loadManoModels(),loadSmplhArms()]).then(([hands,arms])=>({hands,arms})).catch(error=>{cached=null;throw error;});
}
