// Shared by the browser, audio exporter and contact animation. C4 = MIDI 60.
const LETTERS='CDEFGAB', SEMITONES=[0,2,4,5,7,9,11];
export const PIANO_FINGER_NAMES=Object.freeze(['thumb','index','middle','ring','pinky']);
export const PIANO_PERFORMANCE=Object.freeze({transposeOctaves:1});
export const PIANO_KEYBOARD=Object.freeze({firstOctave:1,whiteKeys:36,firstNote:'C1',lastNote:'C6'});
export function parsePianoScore(source,{bpm=100,transposeOctaves=0}={}){
 if(!Number.isFinite(bpm)||bpm<30||bpm>240)throw Error('Tempo must be 30–240 BPM');
 if(!Number.isInteger(transposeOctaves))throw Error('Octave transposition must be an integer');
 const tracks=[],events=[],assumptions=[];
 for(const [side,label] of [['left','Left'],['right','Right']]){
  const lines=source.split(/\r?\n/),line=lines.find(l=>new RegExp(`^${label} hand\\s*:`,'i').test(l));
  if(!line)throw Error(`Missing ${label} hand part`);
  const bars=line.split('|').slice(1,-1);
  if(!bars.length)throw Error(`Missing bars for ${label} hand`);
  const fingerLine=lines.find(l=>new RegExp(`^${label} fingering\\s*:`,'i').test(l));
  const fingerBars=fingerLine?.split('|').slice(1,-1);
  if(fingerBars&&fingerBars.length!==bars.length)throw Error(`${label} hand: fingering bar count does not match notes`);
  const fingerNotation=[];
  let previous=null;const track=[];
  bars.forEach((bar,barIndex)=>{
   const instructions=fingerBars?.[barIndex].replace(/\s+/g,'').toLowerCase().match(/thumb|index|middle|ring|pinky|-/g);
   if(fingerBars&&(!instructions||instructions.join('')!==fingerBars[barIndex].replace(/\s+/g,'').toLowerCase()))throw Error(`${label} hand bar ${barIndex+1}: invalid fingering`);
   // Rest marks may be omitted in fingering lines. Only the note line sets time.
   const fingers=instructions?.filter(f=>f!=='-');let fingerCursor=0;const fingerBeats=[];
   const beats=bar.trim().split(/\s+/);if(beats.length!==4)throw Error(`${label} bar ${barIndex+1}: expected four beats`);
   beats.forEach((group,beatIndex)=>{
    const tokens=group.match(/(?:[A-G][0-8]?|-)/g);
    if(!tokens||tokens.join('')!==group)throw Error(`Invalid beat: ${group}`);
    const fingerTokens=[];
    tokens.forEach((token,j)=>{
     if(token==='-'){fingerTokens.push('-');return;}
     const letter=token[0],degree=LETTERS.indexOf(letter);let octave=Number(token[1]);
     if(token.length===1){
      if(previous===null)throw Error('First note needs an octave');
      // Omitted octaves in this supplied score continue the descending bass line.
      octave=Math.floor(previous/7);if(octave*7+degree>=previous)octave--;
      assumptions.push({side,bar:barIndex+1,token,resolved:`${letter}${octave}`});
     }
     previous=octave*7+degree;const sourceNote=`${letter}${octave}`;octave+=transposeOctaves;
     const midi=(octave+1)*12+SEMITONES[degree],keyIndex=(octave-PIANO_KEYBOARD.firstOctave)*7+degree;
     if(keyIndex<0||keyIndex>=PIANO_KEYBOARD.whiteKeys)throw Error(`Note outside ${PIANO_KEYBOARD.firstNote}–${PIANO_KEYBOARD.lastNote} keyboard: ${letter}${octave}`);
     const finger=fingers?PIANO_FINGER_NAMES.indexOf(fingers[fingerCursor++]):side==='right'?Math.min(4,degree):({G:0,F:1,E:2,D:3,C:4,B:0,A:1}[letter]);
     if(finger<0)throw Error(`${label} bar ${barIndex+1}: missing fingering for ${sourceNote}`);
     fingerTokens.push(String(finger+1));
     const event={id:`${side}-${track.length}`,side,sourceNote,note:`${letter}${octave}`,midi,keyIndex,
      startBeat:barIndex*4+beatIndex+j/tokens.length,durationBeats:1/tokens.length,bar:barIndex+1,
      finger,fingerName:PIANO_FINGER_NAMES[finger],fingerSource:fingers?'score':'automatic'};
     track.push(event);events.push(event);
    });
    fingerBeats.push(fingerTokens.join(''));
   });
   if(fingers&&fingerCursor!==fingers.length)throw Error(`${label} bar ${barIndex+1}: extra fingering entries`);
   fingerNotation.push(fingerBeats.join(' '));
  });
  tracks.push({side,bars:bars.length,fingerNotation,sourceFingerNotation:fingerBars?.map(bar=>bar.trim())??null,sourceNotation:bars.map(bar=>bar.trim()),notation:bars.map(bar=>bar.trim().replace(/([A-G])([0-8])/g,(_,n,o)=>n+(Number(o)+transposeOctaves))),events:track});
 }
 if(tracks[0].bars!==tracks[1].bars)throw Error('Hands must contain equal numbers of bars');
 const totalBeats=tracks[0].bars*4;
 // Legato contact and sound share an explicit per-hand release boundary.
 // Preserve notated durations/rests; performed notes sustain through each rest.
 for(const track of tracks)track.events.forEach((event,i)=>{
  event.releaseBeat=track.events[i+1]?.startBeat??totalBeats;
  event.heldDurationBeats=event.releaseBeat-event.startBeat;
 });
 return {title:'symphony9 · Two Hands, Four Bars',bpm,transposeOctaves,meter:[4,4],totalBeats,durationSeconds:totalBeats*60/bpm,
  articulation:'hold-until-next-note-per-hand',
  octaveConvention:'C4 = middle C (MIDI 60)',assumptions,tracks,events:events.sort((a,b)=>a.startBeat-b.startBeat)};
}
export function scoreAt(score,beat){
 const active=score.events.filter(e=>beat>=e.startBeat&&beat<e.releaseBeat);
 return {beat,bar:Math.min(score.totalBeats/4,Math.floor(beat/4)+1),activeNotes:active.map(e=>({...e})),
  hands:score.tracks.map(track=>{
   const current=active.find(e=>e.side===track.side);
   const previous=track.events.filter(e=>e.startBeat<=beat).at(-1)??track.events[0];
   const next=track.events.find(e=>e.startBeat>beat)??previous;
   // Do not interpolate the wrist off the current key before the next attack.
   // At the next onset, transfer contact directly to the new scored finger/key.
   return {side:track.side,event:current??previous,next,move:0,press:current?1:0};
  })};
}
