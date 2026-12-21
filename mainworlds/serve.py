#!/usr/bin/env python3
"""Unified HTTP server for the four CoDeR MainWorlds and their local recording API."""
import argparse
import importlib.util
import os
import re
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

ROOT = Path(__file__).resolve().parent


def _load_recording_handler(module_name: str, api_path: Path):
    pkg_dir = api_path.parent
    parent_dir = pkg_dir.parent
    if str(parent_dir) not in sys.path:
        sys.path.insert(0, str(parent_dir))
    spec = importlib.util.spec_from_file_location(module_name, api_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load recording module: {api_path}")
    # Load via package so relative imports inside recording/ resolve cleanly.
    pkg_name = f"_{module_name}_pkg"
    pkg_spec = importlib.util.spec_from_file_location(
        pkg_name,
        pkg_dir / "__init__.py" if (pkg_dir / "__init__.py").exists() else None,
        submodule_search_locations=[str(pkg_dir)],
    )
    import types
    pkg_mod = types.ModuleType(pkg_name)
    pkg_mod.__path__ = [str(pkg_dir)]
    sys.modules[pkg_name] = pkg_mod
    mod_name = f"{pkg_name}.api"
    mod_spec = importlib.util.spec_from_file_location(mod_name, api_path)
    mod = importlib.util.module_from_spec(mod_spec)
    sys.modules[mod_name] = mod
    mod_spec.loader.exec_module(mod)
    return mod.handle


MW1_4_RECORDING_API = _load_recording_handler(
    "mw14_recording",
    ROOT / "experiments/MainWorld/worldsystem/recording/api.py",
)


def dispatch_recording_api(handler, path: str) -> bool:
    return bool(MW1_4_RECORDING_API(handler, path))


class MainWorldHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".glb": "model/gltf-binary",
        ".gltf": "model/gltf+json",
        ".mjs": "text/javascript",
    }

    def do_GET(self):
        parsed = urlsplit(self.path)
        path = parsed.path
        if dispatch_recording_api(self, path):
            return
        # Support grouped two-view MainWorld IV recording URLs.
        prefix = "/experiments/MainWorld4/worldsystem/runs/recordings/real_interaction/"
        if path.startswith(prefix):
            parts = unquote(path[len(prefix):]).split("/")
            if len(parts) > 1 and parts[1] not in ("", "index.html", "session.json", "player-1", "player-2"):
                parent = ROOT / prefix.lstrip("/") / parts[0]
                member = parent / "player-1" / "/".join(parts[1:])
                if (
                    (parent / "session.json").is_file()
                    and member.resolve().is_relative_to((parent / "player-1").resolve())
                    and member.exists()
                ):
                    self.send_response(307)
                    location = quote(prefix + parts[0] + "/player-1/" + "/".join(parts[1:]), safe="/")
                    if parsed.query:
                        location += "?" + parsed.query
                    self.send_header("Location", location)
                    self.end_headers()
                    return
        super().do_GET()

    def do_POST(self):
        if not dispatch_recording_api(self, urlsplit(self.path).path):
            self.send_error(404)

    def send_head(self):
        """Support HTTP byte-range requests for MP4/MKV playback seeking."""
        self.video_bytes_remaining = None
        path = Path(self.translate_path(self.path))
        requested = self.headers.get("Range")
        if path.suffix.lower() not in (".mp4", ".mkv") or not requested or not path.is_file():
            return super().send_head()
        source = path.open("rb")
        size = os.fstat(source.fileno()).st_size
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested.strip())
        try:
            if not match or not any(match.groups()):
                raise ValueError("Invalid byte range")
            left, right = match.groups()
            start = int(left) if left else max(0, size - int(right))
            end = min(size - 1, int(right)) if left and right else size - 1
            if start > end or start >= size:
                raise ValueError("Unsatisfiable byte range")
        except ValueError:
            source.close()
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        source.seek(start)
        self.video_bytes_remaining = end - start + 1
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(self.video_bytes_remaining))
        self.end_headers()
        return source

    def copyfile(self, source, outputfile):
        if self.video_bytes_remaining is None:
            return super().copyfile(source, outputfile)
        while self.video_bytes_remaining:
            data = source.read(min(1024 * 1024, self.video_bytes_remaining))
            if not data:
                break
            outputfile.write(data)
            self.video_bytes_remaining -= len(data)

    def end_headers(self):
        if Path(urlsplit(self.path).path).suffix.lower() in (".mp4", ".mkv"):
            self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8080, help="Listen port (default: 8080)")
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), partial(MainWorldHandler, directory=str(ROOT)))
    print(f"CoDeR MainWorlds Gallery: http://{args.host}:{args.port}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
