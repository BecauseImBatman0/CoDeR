// Deterministic finite-area flight. The same addressed rocket and cabin move
// between Earth and Moon patches; no duplicate cabin or generated video portal.

export const FLIGHT_TIMING = Object.freeze({boardingEnd: 2, transferAt: 5, landingAt: 8, altitude: 90});
const vec3 = (value, name) => {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) throw new Error(`${name} must be a finite XYZ vector`);
  return [...value];
};
const smooth = value => value * value * (3 - 2 * value);
const lifted = (pad, height) => [pad[0], pad[1] + height, pad[2]];

export function environmentAt(world, position) {
  position = vec3(position, 'position');
  const environments = world.environments ?? world.rules?.environments;
  // Production worlds predating the optional flight demo retain Earth gravity.
  if (!environments?.length) return {id: 'earth', gravity: 9.81};
  for (const environment of environments) {
    const lower = vec3(environment.bounds?.min, 'environment.bounds.min');
    const upper = vec3(environment.bounds?.max, 'environment.bounds.max');
    if (lower.some((value, axis) => value > upper[axis])) throw new Error('Environment bounds are inverted');
    if (!Number.isFinite(environment.gravity) || environment.gravity < 0) throw new Error('Environment gravity must be finite and nonnegative');
    if (position.every((value, axis) => value >= lower[axis] && value <= upper[axis])) {
      return {id: environment.id, gravity: environment.gravity};
    }
  }
  return {id: 'space', gravity: 0};
}

export function flightState(world, startSeconds, now) {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(now)) throw new Error('Flight clocks must be finite');
  if (!world.demo?.rocketKey) throw new Error('Flight requires a demo rocket link');
  const earth = vec3(world.demo.earthPad, 'earthPad');
  const moon = vec3(world.demo.moonPad, 'moonPad');
  const {boardingEnd, transferAt, landingAt, altitude} = FLIGHT_TIMING;
  const elapsed = Math.max(0, now - startSeconds);
  const rocketKey = world.demo.rocketKey;
  const rocket = world.entities?.find(entity => entity.key === rocketKey);
  const yaw = world.demo.rocketYaw ?? rocket?.yaw ?? 0;
  if (!Number.isFinite(yaw)) throw new Error('Rocket yaw must be finite');
  let phase, position;
  if (elapsed < boardingEnd) {
    phase = 'boarding'; position = [...earth];
  } else if (elapsed < transferAt) {
    phase = 'ascent'; position = lifted(earth, altitude * smooth((elapsed - boardingEnd) / (transferAt - boardingEnd)));
  } else if (elapsed < landingAt) {
    phase = elapsed === transferAt ? 'transfer' : 'descent';
    position = lifted(moon, altitude * (1 - smooth((elapsed - transferAt) / (landingAt - transferAt))));
  } else {
    phase = 'landed'; position = [...moon];
  }
  const relocation = {id: `${rocketKey}:flight:${startSeconds}:transfer`, type: 'relocate',
    entityKey: rocketKey, time: startSeconds + transferAt,
    from: lifted(earth, altitude), to: lifted(moon, altitude),
    fromEnvironment: environmentAt(world, earth).id, toEnvironment: environmentAt(world, moon).id,
    applied: elapsed >= transferAt};
  return {phase, position, yaw, environment: environmentAt(world, position), landed: elapsed >= landingAt,
    entityKey: rocketKey, vehicleKey: rocketKey, cabinSpaceId: rocket?.cabin?.spaceId ?? null,
    startSeconds, time: now, elapsed, transferred: relocation.applied, transfer: relocation,
    // The event ID is stable; consumers deduplicate it if they emit notifications.
    events: relocation.applied ? [relocation] : []};
}
