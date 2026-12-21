# CoDeR Rendering Pipeline

End-to-end rendering scripts bridging interactive Three.js white-model worlds (`../mainworlds/`) to photorealistic or stylized neural video rendering.

## Pipeline Overview

```text
MainWorlds Browser Recording (Press P)
        │  compact trajectory + frozen scene snapshot
        ▼
1. offline_export/       ──► white.mkv (1280×704 @ 24 fps) + 5-plane G-buffer + depth + 124f clips
        │
        ▼
2. reprojection/         ──► Geometry-grounded surface reprojection (memory.mkv + coverage.mkv)
        │                    using triangle IDs, barycentric coords, and depth (CPU or CUDA)
        ▼
3. artist_inference/     ──► 4-GPU MiniMax-H3 Ref2VA + ControlNet-Union video diffusion renderer
                             producing joined 1280×704 @ 24 fps rendered videos
```

## Subdirectories

| Directory | Description |
| --- | --- |
| [offline_export/](offline_export/README.md) | CLI wrapper and guide for baking browser trajectories into lossless white-model videos, 5-plane G-buffers, and 124-frame windows. |
| [reprojection/](reprojection/README.md) | Standalone CPU and CUDA surface reprojection tools (`reproject.py`, `ego_reprojection.py`, `gpu_project.cu`, `build_cuda.py`) plus synthetic CPU unit tests. |
| [artist_inference/](artist_inference/README.md) | Local 4-GPU Artist video diffusion inference runtime (`service.py`, `prepare_job.py`, `setup_runtime.py`, `run_local_job.py`), bundled 124-frame demos (`examples/`), and one-click `run_demo.sh` built on MiniMax-H3 / VideoX-Fun. |

> **Note on Model Weights**: Pretrained weights (`MiniMaxAI/MiniMax-H3` and CoDeR Artist weights from `fangzx/CoDeR`) are downloaded separately into `artist_inference/models/`. See [artist_inference/README.md](artist_inference/README.md) for download commands and environment setup.
