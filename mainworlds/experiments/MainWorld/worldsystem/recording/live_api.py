"""Persist observations from the live browser without replaying the world."""
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import threading
import time
import uuid

from .api import HERE, ROOT, LOCK, WORKERS, folder, read, sha, write

WIDTH, HEIGHT = 1280, 704
PIXEL_BYTES = WIDTH * HEIGHT * 4
MAX_HEADER = 512 * 1024
MAX_PACKET = 4 + MAX_HEADER + PIXEL_BYTES * 2
CONFIG = HERE / 'live-capture.json'
PREFIX = '/experiments/MainWorld/worldsystem/api/recordings/'
SESSIONS = {}
SESSIONS_LOCK = threading.Lock()


def configuration():
    result = read(CONFIG) if CONFIG.exists() else {'enabled': False}
    if os.environ.get('MAINWORLD_LIVE_CAPTURE_TEST') == '1':
        result = {**result, 'enabled': True}
    return result


def unpack(data):
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
        packet = stream.read(MAX_PACKET + 1)
    if not 4 < len(packet) <= MAX_PACKET:
        raise ValueError('Invalid RGB-D packet size')
    length = struct.unpack_from('<I', packet)[0]
    if not 0 < length <= MAX_HEADER or len(packet) != 4 + length + PIXEL_BYTES * 2:
        raise ValueError('Invalid RGB-D binary layout')
    record = json.loads(packet[4:4 + length])
    if record.get('schema') != 'mainworld.live-rgbd-frame.v1':
        raise ValueError('Unknown observation schema')
    if not isinstance(record.get('index'), int) or not 0 <= record['index'] < 10000000:
        raise ValueError('Invalid observation index')
    if not isinstance(record.get('seconds'), (int, float)) or not math.isfinite(record['seconds']) or record['seconds'] < 0:
        raise ValueError('Invalid observation time')
    camera = record['camera']
    for key in ['world', 'view', 'projection']:
        if len(camera[key]) != 16 or not all(math.isfinite(v) for v in camera[key]):
            raise ValueError('Invalid camera matrix')
    if not 0 < camera['near'] < camera['far']:
        raise ValueError('Invalid clipping planes')
    return record, packet, 4 + length


class Session:
    def __init__(self, run):
        self.run, self.directory = run, run / 'observations'
        self.lock = threading.Lock()
        self.frame_locks = {}
        metadata = read(run / 'recording.json')
        if metadata.get('liveCapture', {}).get('schema') != 'mainworld.live-rgbd.v1':
            raise ValueError('Recording was not started with direct observation capture')
        (self.directory / 'frames').mkdir(parents=True, exist_ok=True)
        self.journal = self.directory / 'received.jsonl'
        self.frames = {}
        if self.journal.exists():
            for line in self.journal.read_text().splitlines():
                if line:
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    self.frames[row['index']] = row
        # Payloads are independently fsynced. Rebuild secondary journal entries
        # after an interrupted process without discarding acknowledged images.
        for path in (self.directory / 'frames').glob('*.rgbd.gz'):
            index = int(path.name.split('.')[0])
            if index not in self.frames:
                data = path.read_bytes()
                record, _, _ = unpack(data)
                self.frames[index] = {'index': index, 'seconds': record['seconds'], 'worldTime': record['worldTime'],
                                      'compactFrame': record['compactFrame'], 'path': 'frames/' + path.name,
                                      'bytes': len(data), 'sha256': sha(data)}

    def save(self, data):
        record, packet, offset = unpack(data)
        del packet
        index, digest = record['index'], sha(data)
        with self.lock:
            frame_lock = self.frame_locks.setdefault(index, threading.Lock())
        with frame_lock:
            with self.lock:
                previous = self.frames.get(index)
                if previous:
                    if previous['sha256'] != digest:
                        raise ValueError('Changed duplicate observation')
                    return {'saved': True, 'duplicate': True, 'index': index}
                if (self.directory / 'manifest.json').exists():
                    raise ValueError('Observation capture is already closed')
            relative = f'frames/{index:09d}.rgbd.gz'
            write(self.directory / relative, data)
            row = {'index': index, 'seconds': record['seconds'], 'worldTime': record['worldTime'],
                   'compactFrame': record['compactFrame'], 'path': relative,
                   'bytes': len(data), 'sha256': digest}
            with self.lock:
                with self.journal.open('ab') as stream:
                    stream.write((json.dumps(row, separators=(',', ':')) + '\n').encode())
                self.frames[index] = row
        return {'saved': True, 'index': index, 'bytes': len(data)}

    def finish(self, value):
        count, duration = value['frames'], value['duration']
        if not isinstance(count, int) or count < 1 or not math.isfinite(duration) or duration < 0:
            raise ValueError('Empty or invalid observation capture')
        with self.lock:
            target = self.directory / 'manifest.json'
            if target.exists():
                old = read(target)
                if old['frameCount'] != count or old['duration'] != duration:
                    raise ValueError('Changed duplicate observation finish')
                return old
            if set(self.frames) != set(range(count)):
                raise ValueError('Unacknowledged observation frames')
            rows = [self.frames[i] for i in range(count)]
            if any(a['seconds'] > b['seconds'] for a, b in zip(rows, rows[1:])):
                raise ValueError('Observation timestamps are not monotonic')
            if rows[-1]['seconds'] > duration + .001:
                raise ValueError('Observation exceeds recording duration')
            manifest = {'schema': 'mainworld.live-rgbd.v1', 'state': 'complete',
                        'worldId': read(self.run / 'recording.json')['worldId'],
                        'width': WIDTH, 'height': HEIGHT, 'targetFPS': 24,
                        'frameCount': count, 'duration': duration, 'frames': rows,
                        'rgb': {'encoding': 'rgba8', 'colorSpace': 'srgb', 'lossless': True},
                        'depth': {'encoding': 'float32-le', 'units': 'world units (metres)',
                                  'meaning': 'positive camera-space Z from the same render depth attachment',
                                  'invalid': 0, 'rowOrder': 'top-left', 'lossless': True},
                        'packet': {'compression': 'gzip', 'layout': 'uint32-le JSON byte length, UTF-8 JSON, RGBA8, float32 depth',
                                   'rgbBytes': PIXEL_BYTES, 'depthBytes': PIXEL_BYTES, 'rowOrder': 'top-left'},
                        'camera': 'per-observation world/view/projection matrices and calibrated intrinsics',
                        'sampling': 'actual visible observations with monotonic timestamps; no simulated intermediate states',
                        'metrics': value.get('metrics', {}),
                        'actualObservationFPS': count / max(duration, .000001),
                        'maximumObservationGapSeconds': max((b['seconds'] - a['seconds'] for a, b in zip(rows, rows[1:])), default=0),
                        'completedAt': datetime.now(timezone.utc).isoformat(),
                        'inferenceSubmitted': False, 'requiresWorldReplay': False}
            write(target, manifest)
            shutil.copy2(HERE / 'live-viewer.html', self.directory / 'index.html')
            shutil.copy2(HERE / 'read_rgbd.py', self.directory / 'read_rgbd.py')
        with LOCK:
            status = read(self.run / 'status.json')
            status['observations'] = {'state': 'complete', 'frames': count,
                                      'bytes': sum(r['bytes'] for r in rows),
                                      'url': 'observations/', 'manifest': 'observations/manifest.json',
                                      'capture': 'browser-live', 'requiresWorldReplay': False}
            write(self.run / 'status.json', status)
        return manifest


def session(run):
    with SESSIONS_LOCK:
        return SESSIONS.setdefault(str(run), Session(run)) if str(run) not in SESSIONS else SESSIONS[str(run)]


def complete(run):
    return (run / 'observations/manifest.json').is_file()


def queue_render(run, status, settings):
    key = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S-') + uuid.uuid4().hex[:6]
    derived = run / 'renders' / key
    derived.mkdir(parents=True)
    write(derived / 'settings.json', {**settings, 'backend': 'browser-live', 'trajectory': status['id']})
    write(derived / 'status.json', {'state': 'queued'})
    shutil.copy2(HERE / 'live-result.html', derived / 'index.html')
    row = {'id': key, 'state': 'queued', 'backend': 'browser-live', **{k: settings[k] for k in ['profile', 'exposure', 'hemisphereIntensity', 'sunIntensity']},
           'url': f'renders/{key}/', 'trigger': 'live-observations-finished', 'requiresWorldReplay': False}
    status['renders'].append(row)
    status['autoRenderId'] = key
    write(run / 'status.json', status)
    from .live_pack import prepare
    WORKERS.submit(prepare, run, derived)
    return row


def handle(handler, path):
    if not path.startswith(PREFIX):
        return False
    parts = path[len(PREFIX):].strip('/').split('/')
    recognized = parts == ['live-capabilities'] or len(parts) == 2 and parts[1] in ['observations', 'observations-finish']
    if not recognized:
        return False
    def reply(value, code=200):
        data = json.dumps(value, ensure_ascii=False).encode()
        handler.send_response(code)
        handler.send_header('Content-Type', 'application/json')
        handler.send_header('Content-Length', str(len(data)))
        handler.end_headers()
        handler.wfile.write(data)
    try:
        if parts == ['live-capabilities']:
            if handler.command != 'GET':
                raise ValueError('GET required')
            reply({'schema': 'mainworld.live-capabilities.v1', 'enabled': bool(configuration().get('enabled')),
                   'width': WIDTH, 'height': HEIGHT, 'fps': 24, 'maxInFlight': 2})
            return True
        if handler.command != 'POST':
            raise ValueError('POST required')
        size = int(handler.headers.get('Content-Length', 0))
        if not 0 < size <= MAX_PACKET:
            raise ValueError('Invalid observation upload length')
        data = handler.rfile.read(size)
        if len(data) != size:
            raise ValueError('Truncated observation upload')
        run = folder(parts[0])
        item = session(run)
        if parts[1] == 'observations':
            reply(item.save(data))
        else:
            manifest = item.finish(json.loads(data))
            with SESSIONS_LOCK:
                SESSIONS.pop(str(run), None)
            reply({'saved': True, 'state': 'complete', 'frames': manifest['frameCount'], 'requiresWorldReplay': False})
    except Exception as error:
        reply({'error': str(error)}, 400)
    return True
