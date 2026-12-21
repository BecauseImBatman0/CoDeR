# Bundled 124-Frame Artist Inference Demos

Three ready-to-run 124-frame scenes (1280×704 @ 24 fps, lossless FFV1 `white.mkv` + `depth.mkv`) covering nighttime photorealism, 2D anime restyling, and text-only whitebox rendering:

| Preset ID | Scene | Mode & Guidance | Assets |
| :--- | :--- | :--- | :--- |
| `campfire_night` | Lakeside Cabin Campfire | Nighttime firelight + first-frame guidance | `campfire_night/{white.mkv,depth.mkv,first_frame.png,prompt.txt}` |
| `gymnast_anime` | Indoor Gymnastics Motion | 2D Japanese anime + first-frame guidance | `gymnast_anime/{white.mkv,depth.mkv,first_frame.png,prompt.txt}` |
| `arcade_library` | Timber-Arched Library Traversal | Photorealistic interior traversal (text + whitebox + depth only, no first-frame image) | `arcade_library/{white.mkv,depth.mkv,prompt.txt}` |

## Quick Commands

```bash
cd ..

# 1. Download base MiniMax-H3 and CoDeR Artist weights
huggingface-cli download MiniMaxAI/MiniMax-H3 --local-dir ./models/MiniMax-H3
huggingface-cli download fangzx/CoDeR --local-dir ./models/CoDeR

# 2. List all bundled demos / validate assets without GPU
bash run_demo.sh --list
bash run_demo.sh --demo all --dry-run

# 3. One-click 4-GPU inference on a single demo
bash run_demo.sh \
  --demo campfire_night \
  --model-root ./models/MiniMax-H3 \
  --checkpoint ./models/CoDeR \
  --output ./demo_outputs

# Run all 3 demos in a single model-load pass
bash run_demo.sh --demo all \
  --model-root ./models/MiniMax-H3 \
  --checkpoint ./models/CoDeR \
  --output ./demo_outputs

# Optionally disable first-frame guidance on a guided demo
bash run_demo.sh --demo campfire_night --no-first-image \
  --model-root ./models/MiniMax-H3 \
  --checkpoint ./models/CoDeR \
  --output ./demo_outputs_noimg
```
