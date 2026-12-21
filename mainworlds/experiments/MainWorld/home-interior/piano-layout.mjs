import {PIANO_GEOMETRY} from '../../smplh-ego-world/world/experiments/egocentric-lab/lib/interaction-space.mjs';
import {deepGeometry} from '../../smplh-ego-world/world/experiments/piano-depth-1p5/depth-1p5.mjs';
// Keep the established C1–C6 keyboard and key travel, fitted to the small grand's width.
export const KEYBOARD={...deepGeometry(PIANO_GEOMETRY),keyWidth:1.144/36};
export const NUMBER_KEYS=Object.freeze(['G3','A3','B3','C4','D4','E4','F4','G4','A4'].map((note,i)=>({digit:String(i+1),note,keyIndex:(Number(note[1])-1)*7+'CDEFGAB'.indexOf(note[0]),midi:(Number(note[1])+1)*12+[0,2,4,5,7,9,11]['CDEFGAB'.indexOf(note[0])]})));
