// Capture only bounded gameplay state. Geometry expansion happens offline.
export class SolarCompactState {
  constructor(runtime){this.runtime=runtime;this.catalog={schema:'mainworld.compact-trajectory.v2',adapter:'mainworld3.state.v1',worldId:runtime.world.rules.worldId};}
  sample({time,overview,profile,input={},events=[]}){const {actor,camera}=this.runtime;return {time,overview,profile:profile.id,input,events,pose:{position:camera.position.toArray(),quaternion:camera.quaternion.toArray(),fov:camera.fov,near:camera.near,far:camera.far,sourceAspect:camera.aspect},actor:actor.export(),satellites:this.runtime.satellites?.capture()??[]};}
  apply(sample){this.runtime.actor.restore(sample.actor);this.runtime.restoreScene(sample);}
}
