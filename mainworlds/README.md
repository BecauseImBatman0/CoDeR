# CoDeR MainWorlds I–IV

Four interactive, browser-based Three.js white-model worlds with built-in compact trajectory recording and automatic offline RGB-D / G-buffer export.

## Worlds Included

1. **MainWorld I · Genesis** (`experiments/MainWorld/worldsystem/`) — 12-district town, enterable home interior, drivable vehicles, rocket launch system, egocentric hand interactions (piano, bottle, cup fill, filling pool), and shared multi-traveler world clock.
2. **MainWorld II · Silverhaven** (`experiments/MainWorld2/`) — Medieval riverside kingdom with stone bridges, sword-in-the-stone, weapon handling (sword/spear/staff), flight traversal, and a soaring dragon.
3. **MainWorld III · Pinefire & Stars** (`experiments/MainWorld3/`) — 8-planet miniature solar system with curved-horizon exploration, variable gravity, campfire base, beacons, and flyable spacecraft (autopilot + manual).
4. **MainWorld IV · White City Crossfire** (`experiments/MainWorld4/`) — Dual-player tactical urban courtyard with switchable players (`Tab`), P9 pistol / R4 rifle / S8 6× scoped sniper, patrolling adversaries, and synchronized two-view recording.

## Quickstart

**MainWorld III** runs immediately with only Python 3.11+ (standard library) and a WebGL2 browser.

### 1. Prepare Local MANO & SMPL+H Assets (Required for MainWorlds I, II, and IV)

Because **MANO v1.2** and **SMPL+H** are licensed by the Max Planck Institute for non-commercial research and cannot be redistributed in this repository, download the official archives directly after accepting their license terms:

1. Download **MANO v1.2** (`mano_v1_2.zip`) and **SMPL+H** (`smplh.tar.xz`, neutral model) from <https://mano.is.tue.mpg.de/>.
2. Install NumPy/SciPy (`pip install numpy scipy`) and convert both archives into local browser assets:

```bash
python3 scripts/prepare_body_assets.py \
  --mano /path/to/mano_v1_2.zip \
  --smplh /path/to/smplh.tar.xz

# Verify all generated runtime assets are in place:
python3 scripts/prepare_body_assets.py --check
```

This generates the local runtime files (ignored by `.gitignore`) under:
- `experiments/smplh-ego-world/world/experiments/mano-piano/assets/` (`MANO_{LEFT,RIGHT}.{bin,json}`)
- `experiments/smplh-ego-world/world/experiments/smplh-piano/assets/` (`SMPLH_{LEFT,RIGHT}.{bin,json}`)
- `experiments/MainWorld4/assets/` (`body.{bin,json}`) and `experiments/MainWorld4/poses/evaluated/` (`*.bin`)

### 2. Launch the Local Server

```bash
python3 serve.py --host 127.0.0.1 --port 8080
```

Then open `http://127.0.0.1:8080/` in a WebGL2-capable browser to view the gallery and enter any world.

## Recording & Offline Export

- Inside any world, press **`P`** (or click the **Record** button) to begin recording compact trajectory samples (camera poses, world clock, dynamic states, input events).
- Press **`P`** again to stop and upload the trajectory to the local server (`experiments/<World>/worldsystem/runs/recordings/real_interaction/<timestamp-id>/`).
- Click **View Files** to open the recording result page, preview videos, and monitor offline export progress.
- **Offline RGB-D / G-buffer baking** runs automatically after saving if `node` (22+), `playwright` (with Chromium), and `ffmpeg`/`ffprobe` are installed. See [../rendering/offline_export/README.md](../rendering/offline_export/README.md) for setup and CLI usage.
