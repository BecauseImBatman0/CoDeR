# Offline RGB-D / G-Buffer Export

When you record an interaction trajectory inside any of the four MainWorlds (press `P` to start and `P` again to stop), the browser uploads compact state samples (`recording.json` + `chunks/*.json.gz`) to `mainworlds/serve.py`.

By default, `mainworlds/serve.py` automatically triggers offline baking upon stopping a recording. You can also invoke offline baking or clip assembly manually via `export_recording.py`.

## Requirements

- **Node.js 22+**
- **Playwright + Chromium** (install via `npm install playwright && npx playwright install chromium`; optionally set `PLAYWRIGHT_PATH` and/or `CHROMIUM_EXECUTABLE`)
- **FFmpeg & ffprobe** in `PATH`
- **GPU Acceleration (optional)**: NVIDIA Vulkan/EGL driver libraries. If unavailable, `--backend auto` falls back automatically to SwiftShader software rendering.

## Outputs Produced

Each completed offline export directory (`renders/<render_id>/`) contains:

- `white.mkv` — Lossless FFV1 1280×704 @ 24 fps white-model video (no HUD)
- `white.mp4` — H.264 preview video
- `trajectory.json` & `resampling.json` — Exact 24 fps timeline and camera matrices
- `capture/geometry.json` & `capture/capture.json` — Frozen scene geometry and checksums
- `capture/frames/NNNN.gbuffer.bin.gz` — 5-plane G-buffer (triangle ID, barycentric U/V, normal/semantic, packed depth)
- `capture/frames/NNNN.state.bin.gz` — Per-frame dynamic mesh transforms / skinning state
- `clips/clip-NNNN/{white.mkv,memory.mkv,coverage.mkv,request.json}` — 124-frame windows (1-frame overlap between adjacent clips)
- `bundle.json` — Manifest & SHA-256 checksums

## Manual Usage

With `python3 ../../mainworlds/serve.py --port 8080` running:

```bash
# Re-bake a saved compact trajectory with custom backend/lighting
python3 export_recording.py bake \
  --trajectory ../../mainworlds/experiments/MainWorld/worldsystem/runs/recordings/real_interaction/<recording_id> \
  --output /tmp/custom-render \
  --port 8080 \
  --backend auto

# Reproject generated clip frames onto a subsequent clip using CPU projector
python3 export_recording.py v4 --run /path/to/render -- \
  reproject \
  --source clip-0000:120=/path/to/generated-clip-0000.mp4 \
  --target clip-0001 \
  --out /path/to/render/reprojections/iter-0001

# Assemble multi-clip generated videos into one seamless trajectory video
python3 export_recording.py v4 --run /path/to/render -- \
  assemble \
  --video clip-0000=/path/to/generated-clip-0000.mp4 \
  --video clip-0001=/path/to/generated-clip-0001.mp4 \
  --out /path/to/render/generated-trajectory.mp4
```
