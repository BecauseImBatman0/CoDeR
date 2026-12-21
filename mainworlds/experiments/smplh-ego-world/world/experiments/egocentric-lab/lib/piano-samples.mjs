export const PIANO_SAMPLES={Fs2:42,A2:45,C3:48,Ds3:51,Fs3:54,A3:57,C4:60,Ds4:63,Fs4:66};
// Mix recorded piano attacks at the score's exact MIDI pitches. The nearest
// sample is at most one semitone away for the supplied transposed score.
export function renderSampledPiano(score,samples,{sampleRate=44100,tailSeconds=.8}={}){
 const length=Math.ceil((score.durationSeconds+tailSeconds)*sampleRate),channels=[new Float32Array(length),new Float32Array(length)],bindings=[];
 for(const event of score.events){
  const sample=samples.reduce((a,b)=>Math.abs(b.midi-event.midi)<Math.abs(a.midi-event.midi)?b:a);
  if(Math.abs(sample.midi-event.midi)>2)throw Error(`No nearby piano sample for ${event.note}`);
  const rate=2**((event.midi-sample.midi)/12)*sample.sampleRate/sampleRate,start=Math.round(event.startBeat*60/score.bpm*sampleRate),held=event.heldDurationBeats*60/score.bpm;
  bindings.push({event:event.id,note:event.note,sample:sample.name,semitones:event.midi-sample.midi});
  for(let i=0;i<Math.ceil((held+tailSeconds)*sampleRate)&&start+i<length;i++){
   const position=i*rate,index=Math.floor(position),fraction=position-index;
   if(index+1>=sample.channels[0].length)break;
   const time=i/sampleRate,envelope=Math.min(1,time/.002)*(time<=held?1:Math.exp(-(time-held)*11));
   for(let c=0;c<2;c++){
    const data=sample.channels[c],value=data[index]*(1-fraction)+data[index+1]*fraction;
    channels[c][start+i]+=value*envelope*(event.side==='left'?.78:1);
   }
  }
 }
 let peak=0;for(const channel of channels)for(const value of channel)peak=Math.max(peak,Math.abs(value));
 if(!Number.isFinite(peak)||peak<=0)throw Error('Empty or invalid piano samples');
 const gain=.85/peak;for(const channel of channels)for(let i=0;i<length;i++)channel[i]*=gain;
 return {channels,sampleRate,durationSeconds:length/sampleRate,bindings,gain};
}
