"""CPU dataset reader. The model-facing dictionary has RGB and text only."""
import json
import random
import subprocess
from collections import defaultdict
from pathlib import Path


def read_video(path, indices=None, size=None):
    import numpy as np
    probe = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=width,height', '-of', 'json', str(path)]))['streams'][0]
    width, height = size or (probe['width'], probe['height'])
    filters = []
    if indices is not None:
        if not indices or list(indices) != sorted(set(indices)) or min(indices) < 0:
            raise ValueError('indices must be nonempty, unique, sorted, and nonnegative')
        filters.append('select=' + '+'.join(f'eq(n\\,{i})' for i in indices))
    if size: filters.append(f'scale={width}:{height}:flags=area')
    cmd = ['ffmpeg', '-v', 'error', '-nostdin', '-threads', '1', '-filter_threads', '1', '-i', str(path)]
    if filters: cmd += ['-vf', ','.join(filters)]
    cmd += ['-vsync', '0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-threads', '1', 'pipe:1']
    raw = subprocess.check_output(cmd)
    frames = np.frombuffer(raw, dtype=np.uint8).reshape(-1, height, width, 3)
    if indices is not None and len(frames) != len(indices):
        raise ValueError(f'Incomplete frame selection: {path}')
    return frames


def memory_category(row):
    variant = row['observation']['variant']
    if variant['strategy'] == 'irregular-regions': return 'irregular'
    return 'single' if variant['k'] == 1 else 'multi'


class TrainingDataset:
    """Index/epoch deterministic sampling; no masks, depth, or type flags returned.

    Resolve current once when constructing this object to pin an export revision.
    Resizing and temporal selection are synchronized for target and condition.
    Random augmentation, tensor normalization, and model encoding belong to trainer.
    """
    def __init__(self, run, epoch_size=10000, epoch=0, indices=None, size=None, split='train'):
        self.run = Path(run).resolve()
        self.export = (self.run / 'current').resolve(strict=True)
        self.config = json.loads((self.run / 'sampling.json').read_text())
        if split not in ('train', 'validation'): raise ValueError(split)
        self.rows = [json.loads(line) for line in (self.export / (split + '.jsonl')).read_text().splitlines()]
        self.epoch_size, self.epoch = epoch_size, epoch
        self.indices, self.size = indices, size
        self.white, self.memory = {}, defaultdict(lambda: defaultdict(list))
        self.by_id = {r['id']: r for r in self.rows}
        for row in self.rows:
            if row['use_first_frame']: continue
            if row['family'] == 'white': self.white[row['target_id']] = row
            else: self.memory[row['target_id']][memory_category(row)].append(row)
        self.white_ids, self.memory_ids = sorted(self.white), sorted(self.memory)
        if not self.white_ids: raise ValueError('No prepared sources')

    def __len__(self): return self.epoch_size

    def set_epoch(self, epoch): self.epoch = epoch

    def record(self, index):
        if not 0 <= index < len(self): raise IndexError(index)
        rng = random.Random(f"{self.config['seed']}:{self.epoch}:{index}")
        use_white = rng.random() < self.config['white_probability'] or not self.memory_ids
        if use_white:
            row = self.white[rng.choice(self.white_ids)]
        else:
            categories = self.memory[rng.choice(self.memory_ids)]
            names = sorted(categories)
            weights = [self.config['memory_category_weights'][name] for name in names]
            category = rng.choices(names, weights=weights)[0]
            row = rng.choice(categories[category])
        if rng.random() < self.config['first_frame_probability']:
            row = self.by_id[row['id'].removesuffix('/no-first') + '/first']
        return row

    def __getitem__(self, index):
        row = self.record(index)
        target = read_video(self.run / row['paths']['target'], self.indices, self.size)
        control = read_video(self.run / row['condition_video'], self.indices, self.size)
        if target.shape != control.shape: raise ValueError('Unaligned control and target')
        if self.indices is None and len(target) != row['video']['frames']:
            raise ValueError('Unexpected frame count')
        first = None
        if row['first_frame_image'] is not None:
            first = read_video(self.run / row['first_frame_image'], [0], self.size)[0]
        # This is the entire model input contract. Provenance/QC stays in manifests.
        return {'controlnet_rgb': control, 'target_rgb': target,
                'prompt': row['prompt'], 'first_frame_rgb': first}
