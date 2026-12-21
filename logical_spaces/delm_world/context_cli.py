"""Adapt DeLM's original CLI to per-worker native-process records."""
import json
import os
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from delm_world.upstream import VENDOR
sys.path.insert(0, str(VENDOR))
from board import context_client as client


def main():
    records = Path(os.environ['DELM_RECORDS_DIR'])
    records.mkdir(parents=True, exist_ok=True)
    client.RECORDS = records
    client.SKIP_DIRS = client.SKIP_DIRS | {'.delm','tools'}
    def record_error(action, error):
        with (records/'context-command-errors.jsonl').open('a') as stream:
            stream.write(json.dumps(dict(time_ns=time.monotonic_ns(), action=action,
                type=type(error).__name__, reason=str(getattr(error,'reason',error))))+'\n')
    client.record_command_error = record_error
    client.main()


if __name__ == '__main__':
    main()
