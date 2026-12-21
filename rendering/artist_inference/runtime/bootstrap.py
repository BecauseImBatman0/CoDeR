import os, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / 'upstream'))
def dependency(group):
    return HERE / 'deps' / group
for k in ['USE_TF', 'USE_FLAX']:
    os.environ.setdefault(k, '0')
