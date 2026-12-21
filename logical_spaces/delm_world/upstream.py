"""Load integrity-checked, unmodified DeLM coordination components."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / 'vendor/delm'


def verify_vendor():
    source = json.loads((VENDOR / 'SOURCE.json').read_text())
    for entry in source['files']:
        path = VENDOR / entry['path']
        if hashlib.sha256(path.read_bytes()).hexdigest() != entry['sha256']:
            raise RuntimeError(f"DeLM source integrity check failed: {entry['path']}")
    return source


verify_vendor()
sys.path.insert(0, str(VENDOR))
from board.protected_board import ProtectedBoard
from board.shared_context import BoardError
