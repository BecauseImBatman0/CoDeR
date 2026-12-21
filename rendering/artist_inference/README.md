# CoDeR Artist Video Diffusion Rendering

Multi-GPU (4× 80 GB) video diffusion inference runtime and local job scripts for rendering recorded MainWorld white-model + depth sequences into photorealistic or stylized 1280×704 @ 24 fps videos.

Built on MiniMax-H3 (Ref2VA + ControlNet-Union depth/visibility conditioning) with FSDP4/SP4 DiT parallelism, 4-way parallel Qwen text encoding, and 4-way tiled VAE decoding.

## Hardware & Software Requirements

- **GPUs**: 4× 80 GB NVIDIA GPUs (e.g., A100 / A800 / H100 / H800) on a single node (`world = 4`).
- **System**: Linux x86_64, Python 3.11, CUDA 12.8-compatible driver, `ffmpeg` and `ffprobe`, ≥ 256 GB host RAM recommended.
- **Model Weights** (downloaded separately; not included in this repository):
  1. Base [`MiniMaxAI/MiniMax-H3`](https://huggingface.co/MiniMaxAI/MiniMax-H3) weights (`transformer_ref`, text encoder, VAE, tokenizer/processor/scheduler)
  2. CoDeR Artist weights from [`fangzx/CoDeR`](https://huggingface.co/fangzx/CoDeR) (sharded `safetensors` containing the full fine-tuned ControlNet branch + LoRA adapters; no separate ControlNet-Union download required)

## Installation

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install torch==2.9.0 torchvision==0.24.0 torchaudio==2.9.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements.txt
python3 scripts/check_environment.py --require-gpus
```

## Download Model Weights

Inference requires the original **MiniMax-H3** base weights and the **CoDeR Artist** weights (which include both the full fine-tuned ControlNet branch and the DiT LoRA adapters, so no separate ControlNet-Union download is required):

```bash
# Original MiniMax-H3 base backbone, text encoder, VAE, tokenizer & scheduler:
huggingface-cli download MiniMaxAI/MiniMax-H3 --local-dir ./models/MiniMax-H3

# CoDeR Artist weights (fine-tuned ControlNet branch + DiT LoRA adapters, ~16.3 GB):
huggingface-cli download fangzx/CoDeR --local-dir ./models/CoDeR
```

This creates:
- `./models/MiniMax-H3/` — original `MiniMaxAI/MiniMax-H3` base weights
- `./models/CoDeR/` — `coder_artist-00001-of-00004.safetensors` .. `coder_artist-00004-of-00004.safetensors` + `coder_artist.safetensors.index.json`

## One-Click 124-Frame Demos (Fastest Start)

Three verified 124-frame scenes (1280×704 @ 24 fps, lossless white-model + depth) are bundled in [`examples/`](examples/README.md):

| Preset ID | Scene | Mode |
| :--- | :--- | :--- |
| `campfire_night` | Lakeside Cabin Campfire | Nighttime firelight + first-frame guidance |
| `gymnast_anime` | Indoor Gymnastics Motion | 2D Japanese anime restyling + first-frame guidance |
| `arcade_library` | Timber-Arched Library Traversal | Photorealistic traversal (text + whitebox + depth only, no first-frame image) |

`run_demo.sh` automatically initializes a temporary 4-GPU FSDP4/SP4 service, renders all selected demos in a single model-load pass, builds `side_by_side.mp4` comparisons, and cleanly shuts down the 4-GPU workers when finished:

```bash
# List bundled demos or verify assets/payloads without GPUs:
bash run_demo.sh --list
bash run_demo.sh --demo all --dry-run

# One-click inference on a single demo (uses ./models/MiniMax-H3 and ./models/CoDeR by default):
bash run_demo.sh \
  --demo campfire_night \
  --model-root ./models/MiniMax-H3 \
  --checkpoint ./models/CoDeR \
  --output ./demo_outputs
# Run all 3 demos in a single model-load pass:
# bash run_demo.sh --demo all --model-root ./models/MiniMax-H3 --checkpoint ./models/CoDeR --output ./demo_outputs
# Disable first-frame guidance:
# bash run_demo.sh --demo campfire_night --no-first-image --model-root ./models/MiniMax-H3 --checkpoint ./models/CoDeR --output ./demo_outputs_noimg
```

Each completed demo writes `generated.mp4`, `generated.mkv` (lossless FFV1), `side_by_side.mp4` (whitebox vs. rendered), `first.png`, `last.png`, and `metadata.json` under `./demo_outputs/<demo_id>/`. You can also pass custom 124-frame inputs via `--white`, `--depth`, `--prompt`, and optional `--first-image`, or reuse an already running service with `--service-run /path/to/service-run`.

## Multi-Clip Trajectory Workflow

### 1. Prepare a Job from a Completed MainWorld Offline Render

After recording a trajectory in MainWorlds (`P` to start/stop) and completing offline export (producing `white.mkv`, `bundle.json`, and `capture/`):

```bash
python3 scripts/prepare_job.py \
  --render /path/to/recording/renders/<render_id> \
  --output /path/to/prepared-jobs/my-scene \
  --prompt "Photorealistic sunlit coastal town with natural stone, wood, and soft sky lighting."
  # Optional: --first-image /path/to/style-or-first-frame.png
```

Long recordings are automatically partitioned into 124-frame windows overlapping by 1 frame (with final-frame cloning only on the last window).

### 2. Initialize & Start the 4-GPU Resident Inference Service

```bash
python3 scripts/setup_runtime.py \
  --run /path/to/service-runs/run-01 \
  --model-root ./models/MiniMax-H3 \
  --checkpoint ./models/CoDeR

CUDA_VISIBLE_DEVICES=0,1,2,3 bash scripts/start_inference.sh /path/to/service-runs/run-01
```

Wait until `/path/to/service-runs/run-01/service-ready.json` appears (status reaches `idle_waiting_for_case`).

### 3. Run Local Inference & Assemble Clips

In a second terminal:

```bash
python3 scripts/run_local_job.py \
  --run /path/to/service-runs/run-01 \
  --job /path/to/prepared-jobs/my-scene \
  --output /path/to/outputs/my-scene
```

This submits each 124-frame clip sequentially (extracting the overlapping boundary frame from the previous clip as the native image reference for continuation), verifies SHA-256 and decode integrity, and assembles the deduplicated final outputs:
- `joined.mkv` (lossless FFV1)
- `joined.mp4` (H.264 preview)
- `assembly.json` (metadata and checksums)

## Surface Reprojection Feedback

For long-horizon appearance memory across revisited geometry, run `../reprojection/reproject.py` on the generated clips and recorded `capture/` to compute `memory.mkv` and `coverage.mkv` before conditioning subsequent clips.
