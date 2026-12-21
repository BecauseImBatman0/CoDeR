"""Small, dependency-free provenance and native-example adapter helpers."""
import ast
import hashlib
import json
import os
from pathlib import Path
import subprocess


def read(path):
    return json.loads(Path(path).read_text())


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                                    separators=(',', ':')).encode()).hexdigest()


def save(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + f'.{os.getpid()}.pending')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(path)


def freeze(path, value):
    if Path(path).exists():
        if read(path) != value:
            raise ValueError(f'Frozen artifact differs: {path}; use a new run')
    else:
        save(path, value)


def configure(source, settings):
    """Change only top-level assignments; verify all other native AST nodes."""
    tree = ast.parse(source)
    lines, edits, found = source.splitlines(keepends=True), [], set()
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            name = node.targets[0].id
            if name in settings:
                found.add(name)
                edits.append((node.lineno - 1, node.end_lineno, f'{name} = {settings[name]!r}\n'))
                node.value = ast.parse(repr(settings[name]), mode='eval').body
    if found != set(settings):
        raise ValueError(f'Missing native settings: {set(settings) - found}')
    for start, end, replacement in reversed(edits):
        lines[start:end] = [replacement]
    result = ''.join(lines)
    if ast.dump(tree) != ast.dump(ast.parse(result)):
        raise ValueError('Native inference AST changed beyond settings')
    return result


def validate_video(path, width=1280, height=704):
    info = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate',
        '-of', 'json', str(path)]))['streams'][0]
    n, d = map(int, info['r_frame_rate'].split('/'))
    if (info['width'], info['height'], int(info['nb_read_frames']), n / d) != (width, height, 124, 24):
        raise ValueError(f'Video clock/canvas differs: {path}: {info}')
    subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-threads', '2', '-i', str(path),
                    '-map', '0:v:0', '-f', 'null', '-'], check=True)
    return {'sha256': sha(path), 'probe': info, 'full_decode': 'passed'}
