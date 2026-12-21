// Keep both rendering presets so comparisons do not depend on overwritten defaults.
const freeze=value=>{for(const child of Object.values(value))if(child&&typeof child==='object')freeze(child);return Object.freeze(value);};
export const WHITE_PROFILES=freeze({
 'legacy-white':{id:'legacy-white',label:'Legacy White (darker)',source:'experiments/world-production/app.mjs',exposure:1,background:0xdfe6e6,hemisphere:{sky:0xf2f6ff,ground:0xc5c9ba,intensity:.75},sun:{color:0xfff7ed,intensity:1.2,position:[-30,70,40]},fog:null,roomLightIntensity:16,shadows:false,albedo:'#e4e7e3',homeOutlines:true},
 'v4-ego90-white':{id:'v4-ego90-white',label:'Default White (v4-ego90)',source:'white-profile.mjs',exposure:1.02,background:0xe8e8e8,hemisphere:{sky:0xffffff,ground:0x999999,intensity:2},sun:{color:0xffffff,intensity:2.1,position:[-3,7,4]},fog:{near:38,far:100},roomLightIntensity:0,shadows:false,albedo:'#e4e4e4',homeOutlines:false}
});
export const WHITE_PROFILE=WHITE_PROFILES['v4-ego90-white'];
