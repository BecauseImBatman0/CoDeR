"""Package already captured RGB frames locally without launching a headless renderer."""
import gzip
import hashlib
import json
import math
from pathlib import Path
import shutil
import struct
import subprocess
import time

from .api import LOCK, read, write


def prepare(run, derived):
    started = time.monotonic()
    def state(value, error=None):
        with LOCK:
            status = read(run / 'status.json')
            row = next(r for r in status['renders'] if r['id'] == derived.name)
            row['state'] = value
            if error:
                row['error'] = str(error)
            write(run / 'status.json', status)
    state('preparing')
    try:
        manifest = read(run / 'observations/manifest.json')
        frames, width, height = manifest['frames'], manifest['width'], manifest['height']
        count = max(1, math.ceil(manifest['duration'] * 24))
        command = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba',
                   '-s', f'{width}x{height}', '-r', '24', '-i', 'pipe:0',
                   '-map', '0:v:0', '-an', '-c:v', 'ffv1', '-level', '3', '-threads', '2',
                   '-pix_fmt', 'bgr0', str(derived / 'white.mkv'),
                   '-map', '0:v:0', '-an', '-c:v', 'libx264', '-threads', '8', '-preset', 'fast',
                   '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(derived / 'white.mp4')]
        mapping, cursor, decoded, decoded_index = [], 0, None, -1
        with (derived / 'prepare.log').open('ab', buffering=0) as log:
            process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=log, stderr=log)
            try:
                for i in range(count):
                    while cursor + 1 < len(frames) and frames[cursor + 1]['seconds'] <= i / 24:
                        cursor += 1
                    if cursor != decoded_index:
                        packet = gzip.decompress((run / 'observations' / frames[cursor]['path']).read_bytes())
                        header = struct.unpack_from('<I', packet)[0]
                        decoded = packet[4 + header:4 + header + width * height * 4]
                        decoded_index = cursor
                    process.stdin.write(decoded)
                    mapping.append(cursor)
                    if i % 24 == 0:
                        write(derived / 'progress.json', {'phase': 'encode', 'frame': i, 'total': count})
            finally:
                process.stdin.close()
                code = process.wait()
            if code:
                raise RuntimeError(f'Video packaging failed: {code}')
        write(derived / 'resampling.json', {'fps': 24, 'frames': count, 'mapping': mapping,
              'method': 'last actually captured observation at or before the output timestamp; initial observation covers startup'})
        write(derived / 'render-backend.json', {'kind': 'browser-live', 'requiresWorldReplay': False,
              'gpuWorkersAfterStop': 0, 'capturedFrames': manifest['frameCount']})
        files = {}
        for name in ['white.mkv', 'white.mp4', 'resampling.json', 'render-backend.json', 'settings.json']:
            path = derived / name
            with path.open('rb') as stream:
                files[name] = {'bytes': path.stat().st_size, 'sha256': hashlib.file_digest(stream, 'sha256').hexdigest()}
        write(derived / 'bundle.json', {'schema': 'mainworld.live-rgbd-bundle.v1', 'worldId': manifest['worldId'],
              'frames': count, 'capturedFrames': manifest['frameCount'], 'width': width, 'height': height, 'fps': 24,
              'duration': manifest['duration'], 'white': 'white.mkv', 'preview': 'white.mp4',
              'observations': '../../observations/manifest.json', 'files': files,
              'requiresWorldReplay': False, 'inferenceSubmitted': False,
              'notes': ['RGB, metric depth, camera and scene state were saved together during live rendering.',
                        'Video timing is a documented resampling of actual observations.',
                        'The original offline export remains available for surface-address / legacy V4 bundles.']})
        elapsed = time.monotonic() - started
        write(derived / 'timings.json', {'totalSeconds': elapsed, 'encodeAndBundleSeconds': elapsed,
                                        'worldReplaySeconds': 0, 'stateExpansionSeconds': 0})
        write(derived / 'status.json', {'state': 'complete', 'frames': count})
        state('complete')
    except Exception as error:
        write(derived / 'status.json', {'state': 'failed', 'error': str(error)})
        state('failed', error)
