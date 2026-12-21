#!/usr/bin/env bash
set -euo pipefail
delm_world_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
export PYTHONPATH="$delm_world_root${PYTHONPATH:+:$PYTHONPATH}"
exec "${DELM_PYTHON:-python3}" -P -B -m delm_world "$@"
