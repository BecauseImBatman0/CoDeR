#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: bash scripts/start_inference.sh /path/to/service-run" >&2
  exit 2
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PACKAGE_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
RUN_DIR="$1"

test -f "$RUN_DIR/spec.json"
exec 9>"$RUN_DIR/service.lock"
flock -n 9 || { echo "This service run is already locked." >&2; exit 1; }

if [ -e "$RUN_DIR/service-ready.json" ] || [ -e "$RUN_DIR/resident-ready.json" ] || [ -e "$RUN_DIR/failure.json" ]; then
  echo "This run directory already has prior service state. Initialize a new run directory." >&2
  exit 1
fi

MODEL_ROOT="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["model_root"])' "$RUN_DIR/spec.json")"
export CUDA_VISIBLE_DEVICES="${CUDA_VISIBLE_DEVICES:-0,1,2,3}"
export CODER_MODEL_ROOT="${CODER_MODEL_ROOT:-$MODEL_ROOT}"
export OMP_NUM_THREADS=2 MKL_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
export USE_TF=0 USE_FLAX=0 TOKENIZERS_PARALLELISM=false PYTHONDONTWRITEBYTECODE=1
export PYTORCH_ALLOC_CONF=expandable_segments:True

exec python3 -m torch.distributed.run --standalone --nnodes=1 --nproc-per-node=4 -- \
  "$PACKAGE_ROOT/runtime/service.py" --run "$RUN_DIR"
