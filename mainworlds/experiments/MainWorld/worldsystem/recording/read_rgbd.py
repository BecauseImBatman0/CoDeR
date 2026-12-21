"""Read one direct observation as RGB/depth arrays and its original camera/state."""
import argparse
import gzip
import json
from pathlib import Path
import struct


def load(path, width=1280, height=704):
    import numpy as np
    packet = gzip.decompress(Path(path).read_bytes())
    size = struct.unpack_from('<I', packet)[0]
    record = json.loads(packet[4:4 + size])
    start, count = 4 + size, width * height
    if len(packet) != start + count * 8:
        raise ValueError('Unexpected RGB-D dimensions')
    rgba = np.frombuffer(packet, dtype=np.uint8, offset=start, count=count * 4).reshape(height, width, 4)
    depth = np.frombuffer(packet, dtype='<f4', offset=start + count * 4, count=count).reshape(height, width)
    return record, rgba[:, :, :3].copy(), depth.copy()


def unproject(record, depth):
    """World points; returned validity mask excludes sky/background depth=0."""
    import numpy as np
    h, w = depth.shape
    y, x = np.mgrid[:h, :w]
    k = record['camera']['intrinsics']
    camera = np.stack([(x + .5 - k['cx']) * depth / k['fx'],
                       -(y + .5 - k['cy']) * depth / k['fy'], -depth, np.ones_like(depth)], axis=-1)
    matrix = np.asarray(record['camera']['world']).reshape(4, 4, order='F')
    world = camera @ matrix.T
    return world[..., :3], depth > 0


if __name__ == '__main__':
    import numpy as np
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packet', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    record, rgb, depth = load(args.packet)
    args.output.mkdir(parents=True, exist_ok=True)
    np.save(args.output / 'rgb.npy', rgb)
    np.save(args.output / 'depth.npy', depth)
    (args.output / 'camera-and-state.json').write_text(json.dumps(record, indent=2) + '\n')
