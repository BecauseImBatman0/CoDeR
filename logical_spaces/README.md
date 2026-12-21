# Logical Spaces

A multi-agent world builder that decomposes natural-language scene requests into functional modules with explicit interface contracts, builds them in parallel across coding agents, and integrates them into an explorable, interactive, state-preserving Three.js whitebox 3D world.

By default, Logical Spaces launches **2 builder agents** at **medium** reasoning effort. You can set any positive integer worker count with `--workers N`, configure reasoning effort with `--effort`, and choose a model via `--model <model>` (or rely on your existing Codex configuration). The default task builds a town with 12 blocks, 48 buildings (at least 3 with enterable interiors), roads, 6 vehicles (2 driveable), interactive doors, a continuously filling pool, and timed construction.

This directory is self-contained: source code, multi-agent coordination components, Three.js, offline fixture modules, and a bundled generated town are all included. Runtime outputs are written under `.local/runs/`. Downstream video/appearance rendering pipelines remain separate; this package directly produces executable whitebox 3D worlds.

## Requirements

| Use Case | Requirements |
| --- | --- |
| Live model generation | Python 3.11+, Node.js 22+, Codex CLI with active login, and model API access |
| Built-in offline demo | Python 3.11+, Node.js 22+ (no Codex CLI or model calls required) |
| Static preview of bundled town | Python HTTP server and a WebGL-capable browser (no model calls required) |

The Python core uses only the standard library—no `pip` packages are needed. Three.js is vendored locally with no CDN dependency. Builds run in native local processes with isolated workspaces and do not require Docker or a local inference GPU.

Codex CLI is auto-discovered from `PATH` or `~/.codex/packages/standalone/releases/`, or can be specified explicitly with `--codex-bin /path/to/codex`.

## Continuous Exploration & Live Expansion

```bash
bash run.sh \
  --grow \
  --workers 2 \
  --model <model> \
  --effort medium \
  --port 8045
```

Open `http://127.0.0.1:8045/world/`. This mode immediately loads the bundled town; whenever a Traveler or the free-flight observer camera approaches the boundary of loaded regions, background worker agents build new modules for the adjacent region. Once validated, the new modules attach directly into the running page without reloading the world or resetting existing vehicles, doors, water levels, seat occupancy, or the shared clock.

There is no hard-coded limit on total regions. One region builds at a time, with `--workers` agents collaborating inside that region. If exploration outpaces generation, unattached region boundaries temporarily block crossing until the build finishes. The UI includes controls to pause expansion and retry failed regions.

Verify the complete expansion loop offline without model calls:

```bash
bash run.sh --grow --demo --port 8045
```

Use `--base-world /path/to/world` to start from any other world directory containing `manifest.json`. After exiting, resume expansion from the printed run directory:

```bash
bash run.sh \
  --grow --resume-world /path/to/explore-run-dir \
  --workers 2 --model <model> --effort medium --port 8045
```

Region layout and module source are persisted on disk. Interactive state and camera pose auto-save every 10 seconds to browser `localStorage` (scoped to the run and world revision) and can also be saved manually. After expansion, the reset button returns to the latest attached region checkpoint. Distant-region unloading is not implemented yet, so long-term expansion is bounded by model generation speed, memory, and browser performance.

See **[Continuous Exploration & World Expansion](docs/growing_world.md)** for full details.

## Quick Start

Generate a town using the default task:

```bash
bash run.sh --port 8045
```

The default port is `8041` (adjustable via `--port`). Open `http://127.0.0.1:8045/` to monitor build progress; once validation passes, enter `http://127.0.0.1:8045/world/` to explore the 3D world. The server binds to loopback (`127.0.0.1`) and stays active until you press `Ctrl+C`.

Check environment readiness and Codex login without making model calls:

```bash
bash run.sh --check
```

## Usage Examples

### Custom prompt with explicit model settings

```bash
bash run.sh \
  --prompt 'Build a town with enterable buildings, driveable vehicles, and a continuously filling pool where vehicles and cockpit share pose through explicit ports' \
  --workers 2 \
  --model <model> \
  --effort medium \
  --port 8045
```

### Read the full prompt from a file

```bash
bash run.sh \
  --prompt-file examples/town_prompt.txt \
  --port 8045
```

### Scale the number of builder agents

```bash
bash run.sh \
  --workers 8 \
  --model <model> \
  --effort high \
  --port 8046
```

`--workers` accepts any positive integer (e.g. `1`, `2`, `3`, `4`, `8`, `16`, `32`). With `--workers 1`, a single agent implements all modules; the integrated world still must satisfy the contract requirement of at least two connected modules.

Worker count and module count are independent: a single agent can publish multiple modules, and agents do not need to manufacture artificial modules just to match the team size. The number of in-world Travelers (2) does not change with `--workers`.

Live builds launch one Codex session per worker. Increasing `--workers` increases token usage and coordination overhead; actual speedup depends on task parallelism and API concurrency limits.

### Configure reasoning effort

```bash
bash run.sh \
  --workers 8 \
  --model <model> \
  --reasoning-effort xhigh \
  --port 8045
```

`--reasoning-effort` is an alias for `--effort` (`low`, `medium`, `high`, `xhigh`, `max`; default `medium`). It is applied uniformly to all builder agents and passed explicitly as `model_reasoning_effort` to Codex, overriding any different global Codex default. The selected model must support the chosen level; failed requests are not automatically downgraded.

Verify environment and resolved configuration without calling the model:

```bash
bash run.sh --check --workers 8 --model <model> --effort high
```

The JSON output includes `workers`, `model`, and `effort`. Because `--check` does not invoke the model API, it does not verify server-side support for a particular model/effort combination.

### Offline deterministic demo

```bash
bash run.sh --demo --port 8045
```

Runs the built-in modules in `fixtures/spaces/` through the real shared blackboard, module assembly, and validation pipeline with zero model calls. Useful for verifying installation and interactive controls. Works with any positive `--workers` value (the demo contains 4 fixed fixture modules, so workers beyond 4 have no additional fixture modules to publish).

### Static preview of the bundled generated town

```bash
python3 -m http.server 8045 \
  --bind 127.0.0.1 \
  --directory examples/generated-town
```

Open `http://127.0.0.1:8045/`. This is a pre-generated multi-agent town containing 3 modules, 3 runtime bindings, and 530 geometry entities. In static preview mode there is no build-progress page—the world is served directly at the root path.

### Open the latest successful local run

```bash
bash run.sh --view-latest --port 8045
```

Reads `.local/runs/latest.json` without model calls. Requires at least one completed standard or `--demo` build under the target `--output` directory.

### Run headless (exit after build)

```bash
bash run.sh \
  --prompt-file examples/town_prompt.txt \
  --no-serve
```

Artifacts are still saved and can later be opened with `--view-latest`. Pass `--output /path/to/runs` to store outputs elsewhere (pass the same `--output` when using `--view-latest`).

## Interface Contracts

A Logical Space represents a functional boundary rather than a disjoint map region; multiple spaces may overlap geometrically. Each module lives at `spaces/<id>.mjs` and exports `contract` and `create(api)`.

| Field | Meaning | Constraints |
| --- | --- | --- |
| `id` | Module identifier | Starts with a lowercase letter, may contain digits and hyphens; must match filename |
| `summary` | Responsibility | Non-empty description |
| `owns` | Mutable state keys owned by this module | Prefixed with `<id>.`; registered via `api.defineState` |
| `requires` | Typed inputs | Maps local input names to `{ from: 'module.output', type }` |
| `provides` | Typed outputs | Maps output names to port types; data outputs require getters via `api.provide` |

The bundled town uses these live data bindings:

```text
town.obstacles  ──json──> vehicles.obstacles
vehicles.pose   ──pose──> cockpit.vehiclePose
vehicles.pose2  ──pose──> cockpit.vehiclePose2
```

For example, a cockpit module binding to a vehicle's pose:

```javascript
export const contract = {
  id: 'cockpit',
  summary: 'Driver seat and camera bound to live vehicle pose',
  owns: [],
  requires: {
    vehiclePose: { from: 'vehicles.pose', type: 'pose' }
  },
  provides: { driverPosition: 'position' }
};

export function create(api) {
  api.addSeat({
    id: 'cockpit/driver',
    position: [0, 1.6, 0],
    poseInput: 'vehiclePose',
    controlTarget: 'vehicles.drive'
  });
  api.provide('driverPosition', () => {
    const pose = api.input('vehiclePose');
    return [pose.x, pose.y + 1.6, pose.z];
  });
  return {};
}
```

This module pairs with a `vehicles` module providing `vehicles.pose` and exposing `vehicles.drive`. Register getters inside `create()`, and only read bound inputs once all modules are created and bound (inside getters, `start()`, `tick()`, `render()`, or commands).

State writes are restricted to the declaring owner; other modules read through typed ports or invoke explicit commands. Missing ports, type mismatches, and cross-owner writes fail validation.

See **[Interface Contract Reference](docs/interface_contract.md)** for full port types, lifecycle rules, events, scene controls, and online expansion contracts, and [world/API.txt](world/API.txt) for the concise agent-facing API specification.

## Multi-Agent Coordination & Integration Flow

1. The harness starts a local shared blackboard and provisions an isolated workspace for each worker. The first worker establishes initial actionable tasks and begins implementing its own modules.
2. Workers publish `FACT` / `FAIL` notes covering interfaces, responsibilities, dependencies, and check results, claim tasks exclusively, and build modules in parallel.
3. Each `spaces/<id>.mjs` file has a single publishing owner and is submitted via `note` or `done` with `--attach spaces/<id>.mjs`. Unpublished local files are never included in the final world.
4. The harness collects published modules from the blackboard snapshot, assembles one canonical world using a frozen copy of the runtime framework, and runs programmatic validation (`check.mjs`).
5. If validation fails, the harness resumes the same worker sessions with the concrete failure report for bounded repair rounds (default: 1 extra round). Failure and interruption records are preserved.

The coordination layer provides the shared blackboard, exclusive task claiming, `FACT`/`FAIL` notes, snapshots, and `expand`/`apply` conflict protection. Logical Spaces adds the world-building prompts, module runtime API, state ownership enforcement, typed bindings, unified integration, and Three.js viewer. Workers execute as native local processes under Codex's `workspace-write` sandbox rather than Docker containers.

## CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `--workers` | `2` | Number of builder agents (any positive integer) |
| `--model` | Codex config | Model name (falls back to `gpt-5` when unconfigured) |
| `--effort` / `--reasoning-effort` | `medium` | Reasoning effort for all workers (`low`, `medium`, `high`, `xhigh`, `max`) |
| `--timeout` | `900` | Per-worker, per-round timeout in seconds |
| `--repair-rounds` | `1` | Extra repair rounds after integration failure (`0`–`3`) |
| `--port` | `8041` | Loopback port for the dashboard and world viewer |
| `--output` | `.local/runs/` | Output directory relative to project root |
| `--framework` | `world/` | Optional compatible runtime directory (frozen with hashes per standalone build; not combined with `--grow`) |
| `--codex-bin` | Auto-discovered | Path to the Codex CLI executable |
| `--demo` | Off | Offline demo using `fixtures/spaces/` without model calls |
| `--view-latest` | Off | Preview the latest validated build under `--output` |
| `--no-serve` | Off | Exit after build completion without starting the preview loop |
| `--grow` | Off | Continuously append adjacent regions as you explore |
| `--base-world` | Bundled town | Initial world directory for `--grow` |
| `--resume-world` | None | Resume an existing `--grow` run directory |
| `--region-size` | `192` | Minimum region side length in meters (`>= 64`; auto-expanded to fit initial world) |
| `--prefetch-distance` | `48` | Boundary distance in meters to trigger prefetch generation (capped at 40% of effective region size) |

Run `bash run.sh --help` for the full option list.

## Directory Layout & Run Artifacts

```text
logical_spaces/
  README.md                    Overview, usage examples, and reference
  run.sh                       Entrypoint launcher (callable from any working directory)
  docs/interface_contract.md   Module interface contract specification
  docs/growing_world.md        Continuous exploration, expansion, recovery, and HTTP API guide
  world/                       Runtime engine, Three.js viewer, agent API spec, and validator
    vendor/                    Vendored Three.js and license
  static/                      Build progress dashboard
  fixtures/spaces/             Offline demo modules
  examples/town_prompt.txt     Default town prompt
  examples/generated-town/     Pre-generated town for standalone static preview or --grow base world
  tests/                       Coordination, integration, engine, and optional browser tests
  .local/runs/                 Run outputs (created on first run)
```

Each run directory contains:

| Path | Contents |
| --- | --- |
| `task.json` | Prompt, model, reasoning effort, and run settings |
| `framework/`, `framework-source.json` | Frozen runtime framework snapshot and SHA-256 inventory |
| `context.sqlite`, `context-bodies.sqlite` | Shared blackboard database and published code snapshots |
| `workers/agent-N/workspace/` | Isolated per-worker workspace |
| `candidates/round-N/` | Assembled world candidate, module provenance, and validation report |
| `run.json` | Stage status, worker summaries, and latest turn usage |
| `context-events.json`, `context-bodies.json` | Exported collaboration transcript on completion or exit |

Raw per-turn model usage is recorded in each worker's per-turn `events-N.jsonl` logs. When repair rounds occur, sum across rounds rather than treating the last turn summary in `run.json` as the cumulative total.

## Controls & Verification

Click the scene canvas to capture pointer lock: move or drive with **WASD**, look around with the mouse, interact or enter/exit seats with **E**, hold **Shift** to speed up, switch between the two Travelers with **Tab**, and release the mouse with **Esc**. The sidebar provides **Pause**, **Reset**, **Save State**, **Restore State**, **Overview**, **Free Flight**, and **Semantic Colors** toggles. Both Travelers share the same world and exclusive driver seats.

Press **F** or click **Free Flight** to switch to an independent observer camera starting from the active Traveler's viewpoint:

| Input | Free-Flight Action |
| --- | --- |
| `W` `A` `S` `D` | Move along the camera view direction and strafe (pitching up climbs while moving forward) |
| Mouse | Look around after clicking the scene (near-vertical pitch supported) |
| `Space` / `E` | Ascend |
| `Q` / `C` | Descend |
| `Shift` | Boost speed from 12 m/s to 36 m/s |
| `F` | Return to the active Traveler or driver camera |
| `Esc` | Release pointer lock while keeping the current camera mode |

The free-flight camera moves independently of Travelers and vehicles, passes through buildings for inspection, and remains usable while simulation time is paused. Switching Travelers or entering Overview exits free flight. Saving and restoring state persists both simulation state and camera view (including auto-saves in `--grow` mode).

During continuous exploration (`--grow`), the free-flight camera position triggers adjacent region generation while Travelers stay in place and keep their seat occupancy. You can fly freely across attached regions; unattached horizontal boundaries hold until generation completes.

Run the core test suite without model calls:

```bash
python3 -B -m unittest discover -s tests -v
node --test tests/engine.test.mjs
bash run.sh --demo --no-serve
node examples/generated-town/check.mjs
```

Automated validation covers contract declarations and live bindings, state ownership isolation, geometry validity, shared clock progression, snapshot/restore/reset, and optional door/seat interactions. In `--grow` mode, validation additionally checks region anchor dependencies, geometry bounds, 8 m connector road clearance, and live-state preservation during hot attachment. Absent optional features are marked `skipped`; passing programmatic checks does not guarantee every natural-language aesthetic goal. Movement and collision are whitebox prototypes.

Optional Playwright browser checks live in `tests/browser.mjs`, `tests/frame-timing.mjs`, `tests/exploration-browser.mjs`, `tests/flight-browser.mjs`, and `tests/scene-controls-browser.mjs`. They require Playwright and Chromium to be installed separately and are not required for normal operation.

## Third-Party Notices

- **Three.js**: pinned at `0.185.0`; provenance and license are in [world/vendor/SOURCE.json](world/vendor/SOURCE.json) and [world/vendor/LICENSE-three.txt](world/vendor/LICENSE-three.txt).
