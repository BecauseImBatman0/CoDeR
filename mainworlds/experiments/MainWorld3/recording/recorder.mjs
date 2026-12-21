import {WorldRecorder} from '../../MainWorld/worldsystem/recording/recorder.mjs';
// Navigation HTML is not a ResourceTiming resource; include the scene entry
// explicitly so frozen replay can start without depending on the live website.
export class SolarRecorder extends WorldRecorder {
  send(type,value){if(type==='start')value={...value,resources:[...new Set([...value.resources,'experiments/MainWorld3/index.html','experiments/MainWorld3/styles.css'])]};return super.send(type,value);}
}
