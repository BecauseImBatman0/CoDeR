#!/usr/bin/env python3
"""Portable, explicit-input adapter for the unchanged CodeWorld surface projector."""
import argparse
import ctypes
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import time

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
os.environ.setdefault('OMP_NUM_THREADS', '1')
import cv2
import numpy as np

DEFAULT_ALGORITHM = Path(__file__).resolve().parent


def sha(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(8 * 1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def write_json(path, value):
    temporary = path.with_name(path.name + '.pending')
    temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False) + '\n')
    temporary.replace(path)


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def frame_mapping(path, indices, label):
    value = json.loads(Path(path).read_text())
    if not isinstance(value, dict):
        raise ValueError(f'{label} must be a JSON object: geometry frame -> media frame')
    result = {}
    for index in indices:
        item = value.get(str(index))
        if type(item) is not int or item < 0:
            raise ValueError(f'{label}: frame {index} needs an explicit nonnegative integer media index')
        result[index] = item
    return result


class Video:
    def __init__(self, path, width, height):
        self.path = Path(path).resolve()
        self.reader = cv2.VideoCapture(str(self.path))
        if not self.reader.isOpened():
            raise ValueError(f'Cannot open video: {self.path}')
        self.width, self.height = width, height
        self.next_index = 0

    def read(self, index):
        if index != self.next_index:
            if not self.reader.set(cv2.CAP_PROP_POS_FRAMES, index):
                raise ValueError(f'Cannot seek video frame {index}: {self.path}')
        ok, bgr = self.reader.read()
        if not ok:
            raise ValueError(f'Video frame {index} does not exist: {self.path}')
        self.next_index = index + 1
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        if rgb.shape != (self.height, self.width, 3):
            raise ValueError(f'Spatial alignment required: {self.path} frame {index} has {rgb.shape}; expected {(self.height, self.width, 3)}')
        return rgb

    def close(self):
        self.reader.release()


class LosslessWriter:
    def __init__(self, path, width, height, fps, gray=False):
        self.process = subprocess.Popen([
            'ffmpeg', '-v', 'error', '-n', '-f', 'rawvideo', '-pix_fmt', 'gray' if gray else 'rgb24',
            '-s', f'{width}x{height}', '-r', str(fps), '-i', 'pipe:0', '-an',
            '-c:v', 'ffv1', '-level', '3', '-coder', '0', '-slicecrc', '0',
            '-pix_fmt', 'gray' if gray else 'bgr0', '-threads', '2', str(path)
        ], stdin=subprocess.PIPE)
        self.closed = False

    def write(self, frame):
        self.process.stdin.write(np.ascontiguousarray(frame).tobytes())

    def close(self):
        if self.closed:
            return
        self.closed = True
        try:
            self.process.stdin.close()
        finally:
            code = self.process.wait()
        if code:
            raise RuntimeError(f'Lossless ffmpeg encoder failed with status {code}')


def prepare_cuda(cap, sources, targets, algorithm_dir, library, device):
    """Existing fixed-124 GPU geometry + fixed-K16 projector ABI; no kernel changes."""
    import torch
    if len(sources) != 16 or len(targets) != 124:
        raise ValueError('CUDA adapter requires exactly 16 observations and 124 consecutive target frames')
    if Path(library).name != 'gpu_project_v2.so':
        raise ValueError('Original gpu_geometry.prepare requires library filename gpu_project_v2.so')
    torch.cuda.set_device(device)
    geometry = load_module(algorithm_dir / 'gpu_geometry.py', 'codeworld_gpu_geometry')
    arrays, _, timing = geometry.prepare(cap, targets[0], Path(library).resolve().parent, [])
    order = np.argsort(-np.stack([s['partCoverage'] for s in sources], axis=1), axis=1, kind='stable').astype(np.int32)
    intr = np.array([[s['intr'][k] for k in ('fx', 'fy', 'cx', 'cy', 'near', 'far')] + [0, 0] for s in sources], np.float64)
    values = [cap.owner, np.stack([s['frame']['ids'] for s in sources]).astype(np.int32),
        np.stack([s['frame']['valid'] for s in sources]), np.stack([s['frame']['depth'] for s in sources]),
        np.stack([s['triangles'] for s in sources]), np.stack([s['normals'] for s in sources]),
        np.stack([s['visible'] for s in sources]), np.stack([s['distance'] for s in sources]),
        np.stack([s['rgb'] for s in sources]), intr, order, np.array([s['index'] for s in sources], np.int32)]
    tensors = [torch.from_numpy(np.ascontiguousarray(v)).to(device) for v in values]
    lib = ctypes.CDLL(str(Path(library).resolve()))
    function = lib.launch_project
    function.argtypes = [ctypes.c_void_p] * 21 + [ctypes.c_int] * 5 + [ctypes.c_void_p]
    function.restype = ctypes.c_int

    def project(local_index, white):
        # One target at a time bounds RGB/provenance allocations; geometry preparation
        # retains the original 124-frame allocation and therefore still needs ample VRAM.
        h, w = cap.height, cap.width
        rgb = torch.empty((1, h, w, 3), dtype=torch.uint8, device=device)
        coverage = torch.empty((1, h, w), dtype=torch.uint8, device=device)
        unused = [torch.empty(1, dtype=d, device=device) for d in (torch.int32, torch.float32, torch.uint8)]
        white_tensor = torch.from_numpy(np.ascontiguousarray(white[None])).to(device)
        inputs = [arrays['ids'][local_index:local_index+1], arrays['bary'][local_index:local_index+1],
                  arrays['valid'][local_index:local_index+1], white_tensor, *tensors, rgb, coverage, *unused]
        code = function(*[v.data_ptr() for v in inputs], 1, w, h, cap.n + 1, 0,
                        torch.cuda.current_stream().cuda_stream)
        if code:
            raise RuntimeError(f'launch_project returned CUDA error {code}')
        torch.cuda.synchronize()
        return rgb[0].cpu().numpy(), coverage[0].cpu().numpy().astype(bool), None

    return project, timing


def run(args):
    begin = time.monotonic()
    algorithm = args.algorithm_dir.resolve()
    core = load_module(algorithm / 'ego_reprojection.py', 'codeworld_surface_reprojection')
    selected = sorted(set(int(x) for x in args.observations.split(',')))
    if not 1 <= len(selected) <= 16:
        raise ValueError('Provide 1–16 distinct observation geometry frames')
    if args.target_start < 0 or args.target_count < 1:
        raise ValueError('Target start must be nonnegative and target count positive')
    if args.backend == 'cuda' and (len(selected) != 16 or args.target_count != 124):
        raise ValueError('CUDA adapter supports exactly K16 and 124 target frames; use CPU for other sizes')
    if args.backend == 'cuda' and args.write_provenance:
        raise ValueError('This CUDA adapter outputs RGB/coverage only; use CPU for per-pixel NPZ provenance')
    targets = list(range(args.target_start, args.target_start + args.target_count))
    if args.causal and max(selected) > min(targets):
        raise ValueError('--causal requires every source geometry frame <= the first target geometry frame')
    source_map = frame_mapping(args.frame_map, selected, 'Source frame map')
    white_map = frame_mapping(args.white_frame_map, targets, 'White frame map')
    cap = core.Capture(args.capture, verify_hashes=True)
    missing = sorted(set(selected + targets) - cap.records.keys())
    if missing:
        raise ValueError(f'Geometry frames not captured: {missing}')
    fps = float(args.fps if args.fps is not None else cap.meta['fps'])
    if not np.isfinite(fps) or fps <= 0:
        raise ValueError('Output fps must be positive and finite')
    # Probe the explicit white source before creating an output directory.
    white_video = Video(args.white_video, cap.width, cap.height)
    white_video.read(white_map[targets[0]])
    source_video = Video(args.source_video, cap.width, cap.height) if args.source_video else None
    sources, observations = [], []
    try:
        for index in selected:
            if source_video:
                rgb = source_video.read(source_map[index])
                source_path = source_video.path
            else:
                source_path = args.source_images.resolve() / f'{source_map[index]:04d}.png'
                bgr = cv2.imread(str(source_path), cv2.IMREAD_COLOR)
                if bgr is None:
                    raise ValueError(f'Cannot read appearance image: {source_path}')
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            if rgb.shape != (cap.height, cap.width, 3):
                raise ValueError(f'Spatial alignment required: appearance geometry frame {index} has shape {rgb.shape}')
            sources.append(core.source_observation(cap, index, rgb))
            observations.append({'geometryFrame': index, 'appearanceFrame': source_map[index],
                                 'rgbSha256': hashlib.sha256(rgb.tobytes()).hexdigest(),
                                 'imageSha256': sha(source_path) if not source_video else None})
    finally:
        if source_video:
            source_video.close()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    if args.save_frames:
        (output / 'frames').mkdir()
        (output / 'coverage').mkdir()
    if args.write_provenance:
        (output / 'provenance').mkdir()
    plan = {
        'schema': 'codeworld.portable-reprojection.v1', 'backend': args.backend,
        'algorithm': 'persistent-triangle-barycentric-deformation-part-reference-boundary-feather-v1',
        'algorithmSha256': sha(algorithm / 'ego_reprojection.py'),
        'capture': str(cap.root), 'captureSha256': sha(cap.root / 'capture.json'),
        'geometrySha256': cap.meta['geometrySha256'], 'captureFilesVerified': True,
        'sourceVideo': str(args.source_video.resolve()) if args.source_video else None,
        'sourceVideoSha256': sha(args.source_video) if args.source_video else None,
        'sourceImages': str(args.source_images.resolve()) if args.source_images else None,
        'whiteVideo': str(args.white_video.resolve()), 'whiteVideoSha256': sha(args.white_video),
        'observations': observations, 'sourceFrameMap': source_map, 'whiteFrameMap': white_map,
        'targetFrames': targets, 'outputFrameToGeometryFrame': targets,
        'width': cap.width, 'height': cap.height, 'fps': fps,
        'causal': max(selected) <= min(targets), 'causalRequired': args.causal,
        'generatedAlignment': 'Supplied mapping is explicit; RGB/geometry semantic alignment remains caller responsibility.',
        'unknownPixels': 'Exact decoded white RGB; no hole filling, inpainting, model inference or geometry edits.',
        'losslessVideo': 'FFV1 memory.mkv RGB; FFV1 coverage.mkv gray 0=unknown,255=known',
        'provenance': bool(args.write_provenance), 'cuda': None
    }
    write_json(output / 'plan.json', plan)
    writers, records = [], []
    try:
        gpu_project = None
        if args.backend == 'cuda':
            gpu_project, timing = prepare_cuda(cap, sources, targets, algorithm, args.cuda_library, args.device)
            plan['cuda'] = {'kernelSha256': sha(algorithm / 'gpu_project.cu'),
                            'librarySha256': sha(args.cuda_library), 'device': args.device,
                            'geometryTiming': timing, 'sourceCount': 16, 'geometryBatchFrames': 124}
            write_json(output / 'plan.json', plan)
        writers.append(LosslessWriter(output / 'memory.mkv', cap.width, cap.height, fps))
        writers.append(LosslessWriter(output / 'coverage.mkv', cap.width, cap.height, fps, gray=True))
        for local, index in enumerate(targets):
            white = white_video.read(white_map[index])
            if gpu_project:
                rgb, coverage, provenance = gpu_project(local, white)
            else:
                rgb, coverage, provenance = core.project_frame(cap, index, sources, white)
            if not np.array_equal(rgb[~coverage], white[~coverage]):
                raise RuntimeError(f'Unknown white pixels changed at geometry frame {index}')
            if provenance is not None:
                weights = provenance['weights']
                if np.max(np.abs(weights.sum(2)[coverage] - 1), initial=0) >= 1e-5 or np.any(weights[~coverage]):
                    raise RuntimeError(f'Invalid source contribution weights at geometry frame {index}')
            writers[0].write(rgb)
            writers[1].write(coverage.astype(np.uint8) * 255)
            if args.save_frames:
                for path, image in [(output / 'frames' / f'{index:04d}.png', cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)),
                                    (output / 'coverage' / f'{index:04d}.png', coverage.astype(np.uint8) * 255)]:
                    if not cv2.imwrite(str(path), image):
                        raise OSError(f'Cannot write image: {path}')
            if args.write_provenance:
                np.savez_compressed(output / 'provenance' / f'{index:04d}.npz', **provenance)
            record = {'outputFrame': local, 'geometryFrame': index, 'whiteFrame': white_map[index],
                      'coverage': float(coverage.mean()), 'unknownWhiteMaximumError': 0}
            records.append(record)
            print(json.dumps(record), flush=True)
        for writer in writers:
            writer.close()
    finally:
        white_video.close()
        for writer in writers:
            writer.close()
    files = {str(path.relative_to(output)): {'bytes': path.stat().st_size, 'sha256': sha(path)}
             for path in sorted(output.rglob('*')) if path.is_file()}
    complete = {'schema': 'codeworld.portable-reprojection.complete.v1', 'passed': True,
                'backend': args.backend, 'frames': len(records), 'observations': selected,
                'unknownWhitePreserved': True, 'seconds': time.monotonic() - begin,
                'records': records, 'files': files}
    write_json(output / 'complete.json', complete)
    print(json.dumps({'complete': str(output), 'frames': len(records)}), flush=True)
    return complete


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('capture', type=Path, help='Exported capture directory containing capture.json/geometry.json/frames')
    p.add_argument('output', type=Path, help='New output directory; existing directories are never overwritten')
    p.add_argument('--observations', required=True, help='1–16 comma-separated geometry frame indices, zero-based')
    source = p.add_mutually_exclusive_group(required=True)
    source.add_argument('--source-video', type=Path)
    source.add_argument('--source-images', type=Path, help='Appearance PNGs named 0000.png, 0001.png, ...')
    p.add_argument('--frame-map', required=True, type=Path, help='JSON geometry-frame -> appearance video/PNG-frame')
    p.add_argument('--white-video', required=True, type=Path, help='Aligned target white RGB video; decoded pixels are preserved exactly')
    p.add_argument('--white-frame-map', required=True, type=Path, help='JSON target geometry-frame -> white-video frame')
    p.add_argument('--target-start', required=True, type=int)
    p.add_argument('--target-count', required=True, type=int)
    p.add_argument('--fps', type=float, help='Output fps; default capture fps; never implicitly resamples inputs')
    p.add_argument('--backend', choices=('cpu', 'cuda'), default='cpu')
    p.add_argument('--device', default='cuda:0')
    p.add_argument('--cuda-library', type=Path, default=Path(__file__).resolve().parent / 'build/gpu_project_v2.so')
    p.add_argument('--algorithm-dir', type=Path, default=DEFAULT_ALGORITHM)
    p.add_argument('--causal', action='store_true', help='Reject source geometry frames later than the first target')
    p.add_argument('--save-frames', action='store_true', help='Also write lossless RGB/coverage PNGs named by geometry frame')
    p.add_argument('--write-provenance', action='store_true', help='CPU only: per-frame source_frames/weights/tap_masks NPZ')
    return p


if __name__ == '__main__':
    try:
        run(parser().parse_args())
    except Exception as error:
        print(f'{type(error).__name__}: {error}', file=sys.stderr)
        sys.exit(1)
