import {WHITE_PROFILES as SHARED_PROFILES} from '../MainWorld/worldsystem/white-profile.mjs';
// MainWorld3 is in space: preserve white geometry and V4 lighting against a dark sky.
export const SPACE_BACKGROUND=0x07131f;
export const WHITE_PROFILES=Object.fromEntries(Object.entries(SHARED_PROFILES).map(([id,profile])=>[id,{...profile,background:SPACE_BACKGROUND,fog:null}]));
export const WHITE_PROFILE=WHITE_PROFILES['v4-ego90-white'];
