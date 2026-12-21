# Continuous Exploration & World Expansion

`--grow` extends one-shot world generation into exploration-driven, append-only expansion. The initial world loads immediately; as you approach a loaded region's boundary, background build jobs generate adjacent regions and hot-attach validated modules into the live browser world while preserving all existing runtime state.

## Launch & Resume

Live model expansion:

```bash
bash run.sh \
  --grow --workers 2 --model <model> --effort medium --port 8045
```

Offline deterministic demo (no model calls):

```bash
bash run.sh --grow --demo --port 8045
```

Custom direction, region size, and prefetch distance:

```bash
bash run.sh \
  --grow --workers 4 --effort high \
  --prompt 'Expand a riverside town gradually with explorable houses, workshops, green spaces, and persistent interactive facilities' \
  --region-size 256 --prefetch-distance 80 --port 8045
```

`--region-size` sets the minimum side length in meters. The initial region expands automatically if needed to enclose the entire initial world with margin, and all subsequent regions inherit that grid size. `--prefetch-distance` is capped at 40% of the effective region side length. Regions connect through shared cross-roads, so custom themes must respect those road corridors.

By default, the initial world is `examples/generated-town/`. Pass `--base-world /path/to/world` to start from another directory containing `manifest.json`. Worlds that already contain an exploration hub should be resumed with `--resume-world` rather than re-imported as a new base world.

Each exploration session writes to a directory like `.local/runs/explore-<timestamp>-<id>/`. To resume after stopping:

```bash
bash run.sh \
  --grow --resume-world /path/to/explore-run-dir \
  --workers 2 --model <model> --effort medium --port 8045
```

Resuming preserves the saved region grid, overall direction, and attached modules. The current command's `--workers`, `--model`, `--effort`, and `--demo` settings apply to subsequent region builds. Pause state and failure records are restored so you can resume or retry from the UI. (`--view-latest` provides static preview only; use `--grow --resume-world` to resume background expansion.)

An exclusive file lock (`exploration.lock`) permits only one active expansion server per run directory to prevent conflicting concurrent publishes. Stop the existing server before resuming; read-only static previews may still inspect saved revisions concurrently.

## Exploration & Background Scheduling

Every two seconds, the browser reports up to two observer positions: normally the Travelers' positions, the driver camera position while seated, or the free-flight observer camera position (replacing the active Traveler's position) while flying. Simulated Travelers and vehicles remain untouched during flight. Whenever a reported position nears the boundary of a loaded cell, the scheduler queues missing 4-neighbor regions without duplicating cells already loaded, queued, active, or failed. Up to 4 regions may wait in the queue; one region builds at a time.

Each region job starts a fresh multi-agent build session using `--workers` parallel agents and up to `--repair-rounds` repair turns on integration failure. Workers exit once the region completes, and a new session starts when another frontier is approached.

The existing world continues running while a new region builds. Walking, driving, and free-flight cannot cross unattached horizontal boundaries—the HUD displays a waiting hint while free-flight still allows vertical movement. If exploration is faster than generation, you can wait or explore other loaded regions.

Cross-region exploration is verified for walking and free-flight (`WASD` move, `Space`/`E` ascend, `Q`/`C` descend, `Shift` boost, mouse look, `F` to return to Traveler). Free-flight passes through geometry without disturbing Traveler positions or seat occupancy. Note that vehicles in the bundled town define original district driving bounds inside their module source, which expansion preserves verbatim; cross-region driving requires vehicle modules built against extensible road/obstacle interfaces.

Clicking **Pause Expansion** stops dispatching new jobs and clears the pending queue while letting an in-flight region finish. Failed regions preserve their logs and are not retried automatically; clicking **Retry Failed Regions** clears failure locks so nearby regions can re-enter the queue. Shutting down the server stops any active background build job.

## Contracts & Hot Attachment

For each new region cell, the harness generates a read-only anchor module (for example `r-xp1-zp0`) providing ground geometry, continuous 8-meter-wide cross-roads, `bounds:json`, and `clock:number`. The initial shared clock hub is `ls-frontier`.

Builder agents can read existing modules and the region anchor, but cannot modify or replace seed files. They publish only new application modules, and integration validation verifies:

1. At least one new application module is published, every new module ID starts with `<anchor>-`, every new module depends directly or transitively on the region anchor, and at least one new application module owns registered mutable state.
2. All new geometry stays inside the assigned region bounds, and no collider blocks either 8-meter center road corridor.
3. All port types and state ownership checks pass, and attaching the new modules to a live world with advancing time and an occupied seat preserves all prior state.

Once validation passes, the server publishes a new immutable disk revision atomically. The browser imports only the newly added modules and calls `world.appendModules(definitions)` on the live `window.world` instance—without rebuilding existing modules or rerunning their `start()` hooks. If attachment fails, changes roll back atomically and the existing world remains playable while the UI surfaces the error.

All added geometry uses world coordinates. Road alignment and region sizing are enforced by the harness, while architectural layout, facilities, and interactions are generated by the agents. Passing programmatic checks does not prove full semantic or visual fidelity.

## Persistence & World Revisions

Region layouts, module sources, and every published revision are stored on disk. Interactive Traveler state and camera view (including free-flight pose) auto-save in browser `localStorage` every 10 seconds and on manual save; this is client-local persistence rather than server-side multiplayer synchronization. Camera view state is stored separately from `World.snapshot()` and is not module-owned simulation state.

Save keys are scoped by `run_id` and world `revision`. Reopening the same run and revision in the same browser and origin automatically restores the saved checkpoint. Switching browsers/origins or clearing storage restarts interactive state at the current revision's server-saved layout.

Each successful hot attachment establishes a new runtime reset checkpoint and immediately writes a save. **Reset to Latest Expansion** restores that checkpoint rather than rewinding to the original base town. Older-revision saves are not applied across schema/module changes.

```text
explore-<timestamp>-<id>/
  growth.json               Current revision path, pause state, failed cells, and theme
  run.json                  Dashboard-compatible status and active worker summaries
  context.sqlite            Recorded expansion attachment events
  framework-source.json     SHA-256 inventory of the frozen runtime snapshot
  versions/v0/              Initial world with exploration hub
  versions/v1/              Complete world after first expansion
  versions/v2/              Complete world after second expansion
  jobs/r-xm1-zp0/           Build, validation, and repair artifacts for region (-1, 0)
    request-<id>.json       Region bounds and read-only base revision path
    console.log             Region build log
    <timestamp>-<id>/       Full per-region build run directory
```

## HTTP API

These endpoints are served in `--grow` mode (static HTTP preview does not expose background expansion):

| Endpoint | Purpose |
| --- | --- |
| `GET /api/growth` | Current manifest, world revision, loaded cells, queue, and failure details |
| `POST /api/growth/visit` | Report observer positions, toggle expansion pause, or trigger failure retry |
| `GET /api/status` | Dashboard-compatible run and active worker status |
| `GET /world/manifest.json` | Latest validated and published world manifest |

`POST /api/growth/visit` expects `Content-Type: application/json`. While flying, the active observer reports the free-flight camera coordinates (including altitude):

```json
{
  "travelers": [
    {"id": "traveler-1", "position": [-75, 0, 0]}
  ]
}
```

Optional fields include `"enabled": false` (pause/resume expansion) and `"retry": true` (clear failure records to allow retrying nearby cells). At most two Travelers may be submitted, all coordinates must be finite numbers, and positions outside loaded regions do not schedule remote generation.

## Verification & Scale Limits

Core checks:

```bash
python3 -B -m unittest discover -s tests -v
node --test tests/engine.test.mjs
```

Optional Playwright browser checks against a running `--grow --demo` server on the bundled town:

```bash
node tests/exploration-browser.mjs http://127.0.0.1:8045/world/
node tests/flight-browser.mjs http://127.0.0.1:8045/world/
```

By default, browser scripts load Playwright from `.local/browser-tools/node_modules/playwright/index.mjs` and browser binaries from `.local/browsers/`. Override browser binaries via `PLAYWRIGHT_BROWSERS_PATH`.

Although there is no fixed cap on total regions, distant-region unloading and localized ticking are not implemented yet. Every loaded module continues to tick, rendering and collision scan all loaded entities, and disk revisions plus read-only seed context grow over time. Continuous expansion does not imply constant-time scaling at arbitrary world sizes. Downstream video/appearance rendering pipelines remain separate.
