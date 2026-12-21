"""Lossless media for causal appearance feedback; MP4 previews are separate."""
import json
from pathlib import Path
import subprocess
import numpy as np


def decode(path, gray=False):
    import av
    with av.open(str(path)) as container:
        frames = [frame.to_ndarray(format='gray' if gray else 'rgb24') for frame in container.decode(video=0)]
    result = np.stack(frames)
    assert result.shape == ((124, 704, 1280) if gray else (124, 704, 1280, 3)), result.shape
    return result


def encode(path, values, gray=False, preview=False):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    values=iter(values)
    first=next(values)
    height,width=first.shape[:2]
    from itertools import chain
    values=chain([first],values)
    command = ['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray' if gray else 'rgb24',
        '-s', f'{width}x{height}', '-r', '24', '-i', 'pipe:0', '-an']
    if preview:
        command += ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-threads', '4']
    else:
        command += ['-c:v', 'ffv1', '-level', '3', '-coder', '0', '-slicecrc', '0', '-slices', '24',
                    '-pix_fmt', 'gray' if gray else 'bgr0', '-threads', '8']
    process = subprocess.Popen(command + [str(path)], stdin=subprocess.PIPE)
    try:
        for frame in values:
            process.stdin.write(frame.tobytes())
    finally:
        process.stdin.close()
    assert process.wait() == 0, path
    return probe(path)


def probe(path):
    return json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate', '-of', 'json', str(path)]))['streams'][0]
