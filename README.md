# CoDeR: Code Plans, Diffusion Renders
### Open-Ended Generative World Modeling

[![arXiv](https://img.shields.io/badge/arXiv-2609.26458-b31b1b.svg)](https://arxiv.org/abs/2609.26458) [![Project](https://img.shields.io/badge/Project-Website-5ca904.svg)](https://becauseimbatman0.github.io/CoDeR) [![Hugging Face](https://img.shields.io/badge/%F0%9F%A4%97%20Hugging%20Face-Models-dfb317.svg)](https://huggingface.co/fangzx/CoDeR)

<p align="center">
  <img src="assets/teaser.gif" alt="CoDeR Teaser Preview" width="100%">
</p>

---
## 🌍 1. Interactive MainWorlds I–IV

Four open-ended, browser-executable Three.js whitebox worlds with built-in compact trajectory recording (`P`) and automatic offline RGB-D / G-buffer baking.

| World | Entry Path | Key Mechanics & Features |
| :--- | :--- | :--- |
| **MainWorld I · Genesis** | `experiments/MainWorld/worldsystem/` | 12-district town, enterable home interior, drivable cars, rocket launchpad & lunar flight, dexterous ego hands (piano, bottle, cup fill, filling pool), shared multi-traveler world clock |
| **MainWorld II · Silverhaven** | `experiments/MainWorld2/` | Medieval riverside kingdom, stone bridges, interactive sword-in-the-stone, sword/spear/staff handling, flight traversal, rideable soaring dragon |
| **MainWorld III · Pinefire & Stars** | `experiments/MainWorld3/` | 8-planet miniature solar system, curved-horizon traversal, per-planet gravity, campfire base, beacons, spacecraft with autopilot & manual flight |
| **MainWorld IV · White City Crossfire** | `experiments/MainWorld4/` | Tactical urban courtyard, 2 switchable players (`Tab`), P9 pistol / R4 rifle / S8 6× scoped sniper, 6 patrolling opponents, synchronized dual-player recording |

### Quickstart

Only **Python 3.11+** (standard library) and a WebGL2 browser are required to serve and explore **MainWorld III** immediately. **MainWorlds I, II, and IV** use egocentric hand/arm/body meshes derived from **MANO v1.2** and **SMPL+H**, which are not redistributed in this repository due to their Max Planck Institute research license—download them once from the official website and convert them locally:

1. Register and download **MANO v1.2** (`mano_v1_2.zip`) and **SMPL+H** (`smplh.tar.xz` / Neutral model) from the official Max Planck Institute portal: <https://mano.is.tue.mpg.de/>
2. Generate the local browser meshes (`pip install numpy scipy`):

```bash
cd mainworlds
python3 scripts/prepare_body_assets.py \
  --mano /path/to/mano_v1_2.zip \
  --smplh /path/to/smplh.tar.xz

# Start the local MainWorlds server:
python3 serve.py --host 127.0.0.1 --port 8080
```

Open `http://127.0.0.1:8080/` to access the MainWorlds gallery. Inside any world:
- Press **`P`** (or click **Record**) to start recording compact interaction trajectories; press **`P`** again to stop and upload.
- Click **View Files** to monitor offline export progress and inspect outputs. When **Node.js 22+**, **Playwright/Chromium**, and **FFmpeg** are installed, the server automatically bakes 1280×704 @ 24 fps `white.mkv`, 5-plane G-buffers, and 124-frame clips. See [`mainworlds/README.md`](mainworlds/README.md).

---

## 🧩 2. Logical Spaces: Multi-Agent World Construction

A self-contained multi-agent world builder combining a shared-blackboard coordination harness with CoDeR's **Logical Spaces** contract runtime (requires Python 3.11+ and Node.js 22+; no Docker or local GPU required).

```bash
cd logical_spaces

# 1. Run the offline demo pipeline without calling an LLM:
bash run.sh --demo --port 8045

# 2. Explore and expand a world dynamically (--demo mode requires no LLM):
bash run.sh --grow --demo --port 8045

# 3. Generate a new world using multiple coding agents (requires Codex CLI login):
bash run.sh --workers 2 --effort medium --port 8045

# 4. Run Python & Node unit tests:
python3 -B -m unittest discover -s tests -v
node --test tests/engine.test.mjs
```

See [`logical_spaces/README.md`](logical_spaces/README.md), [`logical_spaces/docs/interface_contract.md`](logical_spaces/docs/interface_contract.md), and [`logical_spaces/docs/growing_world.md`](logical_spaces/docs/growing_world.md) for custom prompts, contract rules, and online world growth details.

---

## 🎬 3. Rendering Pipeline (Reprojection & Artist Diffusion)

The rendering toolchain converts recorded MainWorld trajectories into photorealistic or stylized 1280×704 @ 24 fps videos across three modular stages (see [`rendering/README.md`](rendering/README.md)):

### Stage A — Offline RGB-D / G-Buffer Export (`rendering/offline_export/`)

Bakes saved compact browser trajectories into lossless whitebox videos (`white.mkv`), per-frame triangle-ID / barycentric / normal / depth G-buffers (`capture/`), and 124-frame windows:

```bash
cd rendering/offline_export
python3 export_recording.py bake \
  --trajectory ../../mainworlds/experiments/MainWorld/worldsystem/runs/recordings/real_interaction/<recording_id> \
  --output /path/to/render-out \
  --port 8080 \
  --backend auto
```

### Stage B — Surface Reprojection (`rendering/reprojection/`)

Projects previously generated RGB frames back onto target viewpoints to produce appearance memory (`memory.mkv`) and visibility masks (`coverage.mkv`) on CPU or CUDA:

```bash
cd rendering/reprojection
pip install -r requirements.txt

# Verify installation with the self-contained synthetic CPU test:
python3 tests/test_reprojection.py --cli reproject.py

# Optional: compile the CUDA kernel for target GPU architecture (e.g., sm_80, sm_90):
python3 build_cuda.py --arch sm_80
```

See [`rendering/reprojection/README.md`](rendering/reprojection/README.md) for full CLI arguments and frame-mapping conventions.

### Stage C — Artist Video Diffusion Rendering (`rendering/artist_inference/`)

4-GPU (4× 80 GB NVIDIA GPUs, FSDP4/SP4) inference runtime built on **MiniMax-H3** Ref2VA + **ControlNet-Union** depth/visibility conditioning, bundled with **3 ready-to-run 124-frame demos** (`campfire_night`, `gymnast_anime`, `arcade_library`) in [`rendering/artist_inference/examples/`](rendering/artist_inference/examples/README.md).

#### Model Weights

Inference requires **two** Hugging Face model repositories downloaded into `rendering/artist_inference/models/` (no separate ControlNet-Union download is needed, as CoDeR Artist already includes the full fine-tuned ControlNet branch and DiT LoRA adapters):

| Model | Source | Local Directory | Contents |
| :--- | :--- | :--- | :--- |
| **MiniMax-H3 (Base)** | [`MiniMaxAI/MiniMax-H3`](https://huggingface.co/MiniMaxAI/MiniMax-H3) | `./models/MiniMax-H3` | Original frozen MiniMax-H3 backbone, Qwen text encoder, VAE, tokenizer & scheduler |
| **CoDeR Artist** | [`fangzx/CoDeR`](https://huggingface.co/fangzx/CoDeR) | `./models/CoDeR` | Fine-tuned ControlNet branch + DiT LoRA adapters (`coder_artist-*.safetensors`, ~16.3 GB) |

```bash
cd rendering/artist_inference
pip install torch==2.9.0 torchvision==0.24.0 torchaudio==2.9.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements.txt
python3 scripts/check_environment.py --require-gpus

# 1. Download original MiniMax-H3 base weights and CoDeR Artist weights:
huggingface-cli download MiniMaxAI/MiniMax-H3 --local-dir ./models/MiniMax-H3
huggingface-cli download fangzx/CoDeR --local-dir ./models/CoDeR

# 2. Validate bundled 124-frame demo assets (no GPU required):
bash run_demo.sh --list
bash run_demo.sh --demo all --dry-run

# 3. One-click 4-GPU inference demo (launches service, renders, saves side_by_side.mp4, cleans up):
bash run_demo.sh \
  --demo campfire_night \
  --model-root ./models/MiniMax-H3 \
  --checkpoint ./models/CoDeR \
  --output ./demo_outputs
# Run all 3 demos in one pass:   --demo all
# Disable first-frame guidance:  --no-first-image
```

For multi-clip MainWorld trajectories (`prepare_job.py`, `setup_runtime.py`, `run_local_job.py`) and custom inputs, see [`rendering/artist_inference/README.md`](rendering/artist_inference/README.md).


---

## 🙏 Acknowledgements

- We thank [**MiniMax-H3-Fun-Controlnet-Union**](https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union) (built on [MiniMax-H3](https://huggingface.co/MiniMaxAI/MiniMax-H3) and [VideoX-Fun](https://github.com/aigc-apps/VideoX-Fun)) for providing the ControlNet-Union architecture and pretrained weights adapted for MiniMax-H3.
- For faster diffusion inference, we recommend [**DMAD**](https://github.com/Yzmblog/DMAD), which can be combined with our Artist rendering pipeline to substantially accelerate sampling.

---

## 📖 Citation

If you find **CoDeR** useful in your research, please consider citing our work:

```bibtex
@article{fang2026code,
  title={Code plans, diffusion renders: Open-ended generative world modeling},
  author={Fang, Zixun and Shao, Yawen and Zhu, Kai and Xiao, Jie and Chen, Shihan and Liu, Yu and Fu, Xueyang and Cao, Yang and Zhai, Wei and Zha, Zheng-Jun},
  journal={arXiv preprint arXiv:2609.26458},
  year={2026}
}
```
