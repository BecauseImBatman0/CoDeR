# CoDeR Surface Reprojection (CPU & CUDA)

Geometry-grounded surface reprojection for transferring previously generated RGB appearance across novel viewpoints and trajectories using per-pixel triangle IDs, barycentric coordinates, and depth buffers captured from MainWorld recordings.

## Contents

- `reproject.py` — Portable CLI entry point supporting both CPU (arbitrary frame ranges) and CUDA (`K=16` observations, `124` target frames).
- `ego_reprojection.py` — Pure NumPy/OpenCV CPU surface reprojection core and capture verifier.
- `gpu_geometry.py` — GPU geometry buffer preparation for the CUDA kernel.
- `gpu_project.cu` — CUDA surface projection kernel.
- `build_cuda.py` — Compiles `gpu_project.cu` into `build/gpu_project_v2.so` for a target GPU architecture (preserving `--fmad=false`).
- `tests/test_reprojection.py` — Self-contained synthetic capture unit test (CPU, no GPU required).

## Setup

Requires Python 3.11+ and `ffmpeg` / `ffprobe` in `PATH`.

```bash
pip install -r requirements.txt
```

## Verify with Synthetic Test (CPU)

```bash
python3 tests/test_reprojection.py --cli reproject.py
```

## Usage (CPU)

The input directory must contain a completed MainWorld capture (`capture/capture.json`, `capture/geometry.json`, `capture/frames/*.gbuffer.bin.gz`, `capture/frames/*.state.bin.gz`, and `../trajectory.json`).

```bash
python3 reproject.py /path/to/render/capture /path/to/output \
  --observations 0,15,30 \
  --source-video /path/to/generated-clip.mkv \
  --frame-map /path/to/source-frame-map.json \
  --white-video /path/to/render/white.mkv \
  --white-frame-map /path/to/white-frame-map.json \
  --target-start 0 \
  --target-count 124 \
  --backend cpu
```

- `--frame-map`: JSON object mapping geometry frame index (string) to source media frame index (int), e.g. `{"0": 0, "15": 15, "30": 30}`.
- `--white-frame-map`: JSON object mapping each target geometry frame index to its frame index in `--white-video`.
- Unknown / newly visible pixels preserve the decoded white-model RGB and have `coverage = 0`.

## Building & Using the CUDA Kernel (Optional)

Requires CUDA Toolkit (`nvcc`) and PyTorch with CUDA support.

```bash
python3 build_cuda.py --arch sm_80   # e.g. sm_80 (A100/A800), sm_89 (L40/4090), sm_90 (H100/H800)
```

Then invoke `reproject.py` with `--backend cuda --cuda-lib build/gpu_project_v2.so` (requires exactly 16 observations and 124 consecutive target frames).
