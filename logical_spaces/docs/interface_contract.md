# Logical Spaces Interface Contract

Interface contracts connect each module's responsibilities, state ownership, and typed dependencies directly to the shared runtime. Every Logical Space is a self-contained ES module at `spaces/<id>.mjs` exporting `contract` and `create(api)`. Multiple modules compose into a single shared world. Because Logical Spaces represent functional boundaries, their geometry may freely overlap in 3D space.

## Module Declaration

```javascript
export const contract = {
  id: 'pool',
  summary: 'Swimming pool advancing with shared world time',
  owns: ['pool.level'],
  requires: {
    vehiclePose: { from: 'vehicles.pose', type: 'pose' }
  },
  provides: {
    waterLevel: 'number',
    changed: 'event'
  }
};
```

In practice, modules declare only the inputs they actually consume and must implement every declared data output and state key. `id` must match the filename and pattern `[a-z][a-z0-9-]{0,47}`; owned state keys must start with `<id>.`. Data and event port names start with a letter and contain letters, digits, or underscores (up to 48 characters).

| Field | Semantics | Checked at Integration |
| --- | --- | --- |
| `id` | Unique module identifier | Naming format, duplicates, match with filename |
| `summary` | Responsibility description | Non-empty string |
| `owns` | Mutable state keys written by this module | `<id>.` prefix, duplicates, defined via `defineState` |
| `requires` | Typed input ports and sources | Source port existence and exact type match |
| `provides` | Exported output ports and types | Valid port type and registered getter for non-event ports |

Each `requires` entry specifies `from: '<module>.<port>'`. `provides` lists local port names without the module prefix.

## Port Types

| Type | Value Shape | Typical Use |
| --- | --- | --- |
| `number` | Finite number | Shared clock, water level, construction progress |
| `boolean` | Boolean | Door state, feature toggle |
| `string` | String | Label or discrete mode |
| `position` | `[x, y, z]` of finite numbers | World position |
| `pose` | `{x, y, z, yaw}` of finite numbers | Vehicle position and heading |
| `entity-set` | Array of entity ID strings | Set of buildings or props created by a module |
| `json` | `structuredClone`-compatible data | Fleet descriptors, obstacle lists, structured metadata |
| `event` | Event port carrying cloneable payloads | Interaction or state-change notifications |

Type checking does not enforce full domain semantics—for example, producer and consumer modules must still agree on the schema of fields inside a `json` obstacle list.

## State Ownership

Register all mutable simulation state with the shared runtime:

```javascript
export const contract = {
  id: 'pool',
  summary: 'Continuously filling pool',
  owns: ['pool.level'],
  requires: {},
  provides: { waterLevel: 'number' }
};

export function create(api) {
  api.defineState('pool.level', 0);
  api.provide('waterLevel', () => api.getState('pool.level'));
  return {
    tick(dt) {
      const next = Math.min(2, api.getState('pool.level') + 0.01 * dt);
      api.setState('pool.level', next);
    }
  };
}
```

`defineState` accepts only keys listed in `contract.owns`, and `setState` allows writes only by the owning module. Reads return structured copies so consumers cannot mutate another owner's state in place. Cross-module coordination must flow through bound inputs or explicit commands rather than duplicating authoritative state (such as vehicle pose) across modules.

All mutable state that must survive save/restore/reset must be registered via `defineState`/`setState` instead of hidden mutable closures. Snapshots capture registered state, entities, Travelers, seats, and the shared clock; the runtime cannot inspect arbitrary JavaScript closure variables.

## Lifecycle & Runtime Binding

1. Published modules are imported, their contracts validated, and each `create(api)` runs to register state, entities, output getters, and event listeners.
2. Once all modules are created, `bind()` validates every input binding, verifies output getters, and validates seat `poseInput` and `controlTarget` references.
3. `start()` runs on every module, followed by a unified `render()`, output type validation, presentation metadata validation, and capture of the initial reset snapshot.
4. Each `tick(dt)` advances the shared world clock, calls every module's `tick`, dispatches queued events, and runs a unified `render()`.
5. Explicit commands also trigger a unified `render()`. Save, restore, and reset operate atomically across the entire runtime.

Modules may register closures in `create()` that read inputs later, but must not call `api.input(...)` during `create()` before all providers exist. Cyclic runtime dependency graphs are allowed, though modules must avoid infinite recursion between getters.

Optional lifecycle and command hooks returned from `create(api)`:

```javascript
return {
  start() {},
  tick(dt) {},
  render() {},
  commands: {
    toggleDoor(args) {},
    drive({ throttle, steer, dt }) {}
  }
};
```

`tick` updates registered state and `render` derives entity transforms/visibility from state so snapshot restoration immediately reconstructs the visual scene.

## Data & Event API

| API | Purpose |
| --- | --- |
| `api.defineState(key, initial)` | Define a state key declared in `contract.owns` |
| `api.getState(key)` | Read a structured copy of any registered state key |
| `api.setState(key, value)` | Write a state key owned by this module |
| `api.provide(name, getter)` | Implement a declared data output port |
| `api.input(name)` | Read a bound input port (returns a structured copy) |
| `api.on(inputName, callback)` | Subscribe to a declared event input |
| `api.emit(outputName, payload)` | Emit an event on a declared event output |
| `api.command(moduleId, commandName, args)` | Invoke a command exposed by a module |
| `api.time()` | Read shared world time in seconds |

Event producers declare `provides: { changed: 'event' }` and consumers declare `requires: { changed: { from: 'producer.changed', type: 'event' } }`. Commands are exposed via the `commands` object returned from `create(api)` rather than as data ports; seat bindings verify that `controlTarget` commands exist.

## Geometry & Driver Camera

Coordinates are in meters with `+Y` up (`[x, y, z]`). `yaw` is in radians, with positive yaw turning local `+Z` toward `+X`. Entity `size` specifies full `[width, height, depth]` dimensions (not half-extents).

| API | Purpose |
| --- | --- |
| `api.entity(options)` | Create an owned entity with ID prefixed by `<id>/` |
| `api.updateEntity(id, patch)` | Update an owned entity's transform, appearance, or collision |
| `api.getEntity(id)` | Read a structured copy of an entity descriptor |
| `api.addSeat(options)` | Register an exclusive seat, optional `poseInput`, and `controlTarget` |
| `api.setSpawn([x, y, z])` | Set initial Traveler spawn positions (typically called once by the layout module) |
| `api.setMetadata(key, json)` | Publish module descriptions, inspection info, or presentation metadata |

Example driver seat registration:

```javascript
api.addSeat({
  id: 'cockpit/driver',
  position: [0, 1.6, 0],
  poseInput: 'vehiclePose',
  controlTarget: 'vehicles.drive'
});
```

When `poseInput` is set, `position` is in vehicle-local coordinates and the runtime computes world position and camera heading from the bound pose; without `poseInput`, `position` is in world coordinates. The shared engine enforces exclusive seat occupancy across Travelers and routes `WASD` driving input to `controlTarget` with `{ throttle, steer, dt }`. The default driver camera looks along vehicle-local `+Z`.

Interactive doors should update both visible geometry and collision geometry. Entity tags (`door`, `vehicle`, `water`, `construction`) enable optional verification probes. Current geometry and collision are whitebox prototypes rather than a full rigid-body physics engine.

## Scene Controls, Viewpoint & Visual Rotation

Modules can expose scene-specific controls and presentation metadata without touching the DOM or modifying framework files. Typically a single layout module publishes `scene` and `view`; if multiple modules set them, the first loaded declaration wins:

```javascript
api.setMetadata('scene', {
  title: 'Flight Deck',
  description: 'Enable Scene Keyboard Controls or hold the buttons below.'
});
api.setMetadata('view', { position: [24, 18, 28], target: [0, 2, 0] });
api.setMetadata('controls', [
  { id: 'forward', label: 'Forward', command: 'move', args: { direction: 1 }, key: 'KeyW', hold: true },
  { id: 'toggle', label: 'Toggle State', command: 'toggle', key: 'KeyE' }
]);
```

`controls` is an array of `{ id, label, command, args?, key?, hold? }` objects:
- `id`: unique within the declaring module; `label`: shown on the UI button.
- `command`: local command name from this module's returned `commands` (not `module.command`); verified to exist at bind/validation time.
- `args`: optional JSON object.
- `key`: optional `KeyboardEvent.code` (e.g. `KeyW`, `KeyF`, `Space`, `ArrowUp`). `Escape` is reserved for releasing pointer lock and clearing held inputs and cannot be bound.
- `hold: true`: calls the command once per animation frame while held, passing `{ ...args, dt }` where `dt` is the frame delta in seconds. Releasing stops calls without sending a separate release event, so handlers should apply `dt`-scaled incremental updates rather than latching persistent throttles. Without `hold`, clicks or initial non-repeat keydowns trigger once.

**Scene Keyboard Controls** starts off by default. When enabled, only bound keys are intercepted for scene commands (preventing simultaneous walking, `E` interaction, or `F` flight); unbound keys retain default behavior. If multiple modules bind the same key, all matching controls run, so workers should coordinate bindings on the board. Toggling the switch off restores default controls and clears held states. Sidebar buttons always work regardless of the keyboard toggle; pausing the world halts held controls while one-shot buttons remain active. Window blur, `Escape`, and pointer-lock exit all clear held inputs to prevent stuck controls. Keep presentation metadata stable, as changing it rebuilds buttons and clears held input.

`view.position` and `view.target` must be distinct finite 3D vectors. They define the initial and Overview camera; if omitted, the viewer frames the scene automatically. `view` does not modify Traveler, vehicle, or free-flight physics state.

`api.entity` and `api.updateEntity` also accept optional finite radian `pitch` and `roll` fields (default `0`), rendered with Three.js Euler `YXZ` order (`pitch` X, `yaw` Y, `roll` Z). **Pitch and roll are visual only; walking collision and region bounds keep yaw-only box semantics.** Tilted decorative objects should use `collider: false`, paired with separate upright colliders if solid collision is needed.

## Bundled Town Contract Summary

The pre-generated town in `examples/generated-town/` uses the following modules (other prompts may choose different functional decompositions):

| Module | Owned State | Inputs | Outputs |
| --- | --- | --- | --- |
| `town` | `town.doors`, `town.pool`, `town.construction` | None | `clock:number`, `obstacles:json`, `waterLevel:number`, `progress:number`, `buildings:entity-set` |
| `vehicles` | `vehicles.cars` | `obstacles <- town.obstacles` (`json`) | `pose:pose`, `pose2:pose`, `fleet:json` |
| `cockpit` | None | `vehiclePose <- vehicles.pose`, `vehiclePose2 <- vehicles.pose2` (`pose`) | `driverPosition:position`, `secondDriverPosition:position` |

See the actual modules in [town.mjs](../examples/generated-town/spaces/town.mjs), [vehicles.mjs](../examples/generated-town/spaces/vehicles.mjs), and [cockpit.mjs](../examples/generated-town/spaces/cockpit.mjs).

## Publication & Validation

Each module file has a single publishing author. Workers use `tools/context` inside their workspace to attach `spaces/<id>.mjs` via `note` or `done`, and peers fetch snapshots with `expand`/`apply`. Republishing an unchanged peer file does not transfer ownership, whereas conflicting contents published by two authors for the same file fail integration.

Integration collects only files published on the blackboard and combines them with the run's frozen runtime framework. Unpublished local edits or edits to local copies of framework files never enter the assembled world.

Validate a workspace locally:

```bash
node check.mjs
```

Or validate the bundled generated town:

```bash
node examples/generated-town/check.mjs
```

Validation requires at least two modules, at least one live cross-module binding, registered mutable state, valid geometry, clock progression, snapshot persistence, and checks any tagged doors/seats. Passing automated checks does not guarantee every qualitative natural-language goal or downstream appearance/video fidelity.

See [world/API.txt](../world/API.txt) for the complete API summary and [world/engine.mjs](../world/engine.mjs) for the reference runtime implementation.

## Online Expansion Contracts

`--grow` builds append-only world revisions. Existing module files are seeded read-only into subsequent region build runs and must not be modified. For each new region, the harness provides ground, continuous cross-roads, and a read-only anchor module while agents build the new application modules.

A region anchor such as `r-xp1-zp0` provides `bounds:json` (`{ minX, minZ, maxX, maxZ, centerX, centerZ }`) and `clock:number`. New application module IDs must start with `r-xp1-zp0-`, depend directly or transitively on the anchor, and include at least one new application module owning registered mutable state.

All new geometry must stay within the assigned region bounds, and no collider may block either 8-meter center road corridor. New modules cannot call `setSpawn` or execute state-mutating commands against existing modules during attachment. Time-dependent logic should initialize relative to `api.time()` or accumulate `tick(dt)` rather than assuming world time starts at zero.

In the browser, `world.appendModules(definitions)` instantiates new modules, validates bindings, and runs `start()` only for the newly attached modules. On success, existing states, entities, Travelers, seat occupancy, and shared time remain intact and a new reset checkpoint is recorded; on failure, the runtime rolls back cleanly to the pre-attachment world.

See **[Continuous Exploration & World Expansion](growing_world.md)** for scheduling, persistence, and HTTP endpoints.
