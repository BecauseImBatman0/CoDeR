export class PianoAudio {
 constructor(score,url=new URL('../music/symphony9.wav',import.meta.url)){this.url=url;this.score=score;this.context=null;this.source=null;this.offset=0;this.enabled=false;}
 async unlock(){
  this.context??=new AudioContext();await this.context.resume();
  if(!this.buffer){
   const response=await fetch(this.url,{cache:'no-store'});
   if(!response.ok)throw Error('Failed to load piano audio');
   this.buffer=await this.context.decodeAudioData(await response.arrayBuffer());
  }
  this.enabled=true;
 }
 stop(){if(this.source){this.source.stop();this.source.disconnect();this.source=null;}}
 start(seconds=0,rate=1){
  this.stop();this.offset=seconds;this.rate=rate;
  if(!this.enabled||this.context?.state!=='running')return false;
  const source=this.context.createBufferSource();source.buffer=this.buffer;source.playbackRate.value=rate;source.connect(this.context.destination);
  this.startedAt=this.context.currentTime;this.source=source;source.start(0,Math.min(seconds,this.buffer.duration));return true;
 }
 get seconds(){return this.source?this.offset+(this.context.currentTime-this.startedAt)*this.rate:this.offset;}
}
