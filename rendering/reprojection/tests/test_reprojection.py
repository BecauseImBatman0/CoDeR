#!/usr/bin/env python3
"""CPU tests using a tiny synthetic capture; no historical recordings or GPU."""
import argparse
import gzip
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
sys.dont_write_bytecode = True
import cv2
import numpy as np

import tempfile

HERE = Path(__file__).resolve().parent.parent
DEFAULT_TEST_ROOT = Path(tempfile.gettempdir()) / "coder-reprojection-tests"
ORIGINAL = HERE / "ego_reprojection.py"
WIDTH, HEIGHT, FPS = 32, 24, 24


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + "\n")


def load_core(path):
    spec = importlib.util.spec_from_file_location("synthetic_test_ego_reprojection", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def make_fixture(root):
    """Rasterize two known planes analytically into the actual five-plane format."""
    root.mkdir(parents=True, exist_ok=True)
    capture = root / "capture"
    (capture / "frames").mkdir(parents=True, exist_ok=True)
    images = root / "source-images"
    images.mkdir(exist_ok=True)
    geometries, parts = [], []
    for index, (left, right) in enumerate([(-1.5, -0.25), (0.25, 1.5)]):
        geometries.append({
            "positions": [left, -0.75, -2, right, -0.75, -2, right, 0.75, -2, left, 0.75, -2],
            "indices": [0, 1, 2, 0, 2, 3],
            "dynamic": False,
        })
        parts.append({"id": index + 1, "key": "synthetic-left" if index == 0 else "synthetic-right",
                      "geometry": index, "semantic": 1, "firstTriangle": index * 2 + 1, "triangleCount": 2})
    geometry = {"schema": "synthetic.surface-address-test-geometry.v1", "worldId": "synthetic-test-only",
                "triangleCount": 4, "stateFloats": 34, "dynamicBase": 34,
                "parts": parts, "geometries": geometries}
    write_json(capture / "geometry.json", geometry)
    identity = np.eye(4, dtype=np.float32).flatten(order="F")
    intrinsics = {"fx": 16, "fy": 16, "cx": 16, "cy": 12, "near": 0.1, "far": 256}
    records, files = [], {}
    xx, yy = np.meshgrid(np.arange(WIDTH), np.arange(HEIGHT))
    points = np.stack([(xx + 0.5 - 16) / 8, -(yy + 0.5 - 12) / 8, np.full(xx.shape, -2)], -1)
    expected = []
    for frame in range(2):
        ids = np.zeros((HEIGHT, WIDTH), np.uint32)
        bary = np.zeros((HEIGHT, WIDTH, 3), np.float32)
        for part in parts[:frame + 1]:
            g = geometries[part["geometry"]]
            triangles = np.asarray(g["positions"]).reshape(-1, 3)[np.asarray(g["indices"]).reshape(-1, 3)]
            for offset, triangle in enumerate(triangles):
                a, b, c = triangle
                edge0, edge1 = b - a, c - a
                delta = points - a
                d00, d01, d11 = edge0 @ edge0, edge0 @ edge1, edge1 @ edge1
                denominator = d00 * d11 - d01 * d01
                first = (d11 * (delta @ edge0) - d01 * (delta @ edge1)) / denominator
                second = (d00 * (delta @ edge1) - d01 * (delta @ edge0)) / denominator
                weights = np.stack([1 - first - second, first, second], -1)
                inside = (weights.min(-1) >= -1e-12) & (ids == 0)
                ids[inside] = part["firstTriangle"] + offset
                bary[inside] = weights[inside]
        expected.append(ids)
        planes = np.zeros((5, HEIGHT, WIDTH, 4), np.uint8)
        planes[0, :, :, 0] = (ids >> 16) & 255
        planes[0, :, :, 1] = (ids >> 8) & 255
        planes[0, :, :, 2] = ids & 255
        planes[0, :, :, 3] = 255
        for channel in range(2):
            planes[channel + 1] = np.ascontiguousarray(bary[:, :, channel], dtype="<f4").view(np.uint8).reshape(HEIGHT, WIDTH, 4)
        planes[3] = np.array([128, 128, 255, 1], np.uint8)
        # PACK_WEIGHTS[0] == 1/256 and far == 256, so this encodes exactly 2 metres.
        planes[4, :, :, 0] = np.where(ids > 0, 2, 0)
        state = np.concatenate([np.r_[identity, np.float32(1)], np.r_[identity, np.float32(frame == 1)]]).astype("<f4")
        for suffix, payload in [("gbuffer", planes[:, ::-1].tobytes()), ("state", state.tobytes())]:
            name = f"frames/{frame:04d}.{suffix}.bin.gz"
            (capture / name).write_bytes(gzip.compress(payload, mtime=0))
            files[name] = {"sha256": sha(capture / name), "bytes": (capture / name).stat().st_size}
        records.append({"frame": frame, "seconds": frame / FPS,
                        "camera": {"view": identity.tolist(), "near": 0.1, "far": 256, "intrinsics": intrinsics}})
    write_json(root / "trajectory.json", {"schema": "mainworld.recorded-trajectory.v1", "syntheticTestOnly": True,
                                          "fps": FPS, "width": WIDTH, "height": HEIGHT, "frameCount": 2, "records": records})
    write_json(capture / "capture.json", {
        "schema": "smplh-ego-world.reprojection-capture.v1", "id": "synthetic-test-only",
        "syntheticTestOnly": True, "width": WIDTH, "height": HEIGHT, "fps": FPS,
        "frameCount": 2, "sourceFrameCount": 2, "partial": False,
        "geometrySha256": sha(capture / "geometry.json"), "records": records, "files": files,
        "source": {"directory": "..", "trajectorySha256": sha(root / "trajectory.json")},
    })
    rgb = np.stack([20 + 3 * xx, 40 + 4 * yy, 180 + (xx + yy) % 5], -1).astype(np.uint8)
    white = np.stack([232 + xx % 3, 234 + yy % 2, 236 + (xx + yy) % 2], -1).astype(np.uint8)
    cv2.imwrite(str(images / "0000.png"), cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
    cv2.imwrite(str(root / "white-reference.png"), cv2.cvtColor(white, cv2.COLOR_RGB2BGR))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                    "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "pipe:0", "-an",
                    "-c:v", "libx264", "-threads", "1", "-crf", "0", "-pix_fmt", "yuv444p",
                    str(root / "white.mp4")], input=np.stack([white, white]).tobytes(), check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                    "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "pipe:0", "-an",
                    "-c:v", "ffv1", "-threads", "1", "-pix_fmt", "bgr0", str(root / "source.mkv")],
                   input=np.stack([rgb, rgb]).tobytes(), check=True)
    write_json(root / "fixture-description.json", {
        "syntheticTestOnly": True, "notForDeliveryBundle": True,
        "description": "Two planar rectangle parts at z=-2; frame 1 reveals the right part. Observation 0 supplies only the left part.",
        "width": WIDTH, "height": HEIGHT, "frames": 2, "triangles": 4,
        "leftPixels": int(((expected[0] > 0) & (expected[0] < 3)).sum()),
        "newlyVisibleRightPixels": int((expected[1] >= 3).sum()),
    })
    return {"root": root, "capture": capture, "images": images, "rgb": rgb, "white": white, "ids": expected}


def check_core(core_path, fixture):
    core = load_core(core_path)
    cap = core.Capture(fixture["capture"], verify_hashes=True)
    source = core.source_observation(cap, 0, fixture["rgb"])
    rows = []
    for index in (0, 1):
        decoded = cap.frame(index)
        assert np.array_equal(decoded["ids"], fixture["ids"][index])
        assert np.array_equal(decoded["valid"], decoded["ids"] > 0)
        assert np.all(decoded["depth"][decoded["ids"] > 0] == 2)
        assert np.allclose(decoded["bary"][decoded["valid"]].sum(1), 1)
        rgb, covered, provenance = core.project_frame(cap, index, [source], fixture["white"], chunk=17)
        expected_known = (fixture["ids"][index] > 0) & (fixture["ids"][index] < 3)
        assert rgb.shape == (HEIGHT, WIDTH, 3) and covered.shape == (HEIGHT, WIDTH)
        assert np.array_equal(covered, expected_known)
        assert np.array_equal(rgb[covered], fixture["rgb"][covered])
        assert np.array_equal(rgb[~covered], fixture["white"][~covered])
        assert np.all(provenance["weights"][covered] == 1)
        assert np.all(provenance["weights"][~covered] == 0)
        assert np.all(provenance["source_frames"][covered] == 0)
        assert np.all(provenance["source_frames"][~covered] == -1)
        normal_chunk = core.project_frame(cap, index, [source], fixture["white"])
        assert np.array_equal(normal_chunk[0], rgb) and np.array_equal(normal_chunk[1], covered)
        for key in provenance:
            assert np.array_equal(normal_chunk[2][key], provenance[key])
        rows.append({"frame": index, "coveredPixels": int(covered.sum()),
                     "unobservedPixels": int((~covered).sum()), "knownRgbMaximumError": 0,
                     "unobservedWhiteMaximumError": 0, "chunkInvariant": True,
                     "newlyVisibleUnknownPixels": int(((fixture["ids"][index] >= 3) & ~covered).sum())})
    return {"passed": True, "implementation": str(core_path), "implementationSha256": sha(core_path),
            "dimensions": [WIDTH, HEIGHT], "frames": rows, "captureHashesVerified": True,
            "algorithmMocked": False, "gpuUsed": False}


def check_cli(cli, core_path, fixture, algorithm_dir=None, appearance="images"):
    source_map = fixture["root"] / "source-map.json"
    white_map = fixture["root"] / "white-map.json"
    write_json(source_map, {"0": 0})
    write_json(white_map, {"0": 0, "1": 1})
    output = fixture["root"].parent / ("cli-output-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%f"))
    command = [sys.executable, str(cli), str(fixture["capture"]), str(output),
               "--observations", "0", "--source-images", str(fixture["images"]),
               "--frame-map", str(source_map), "--white-video", str(fixture["root"] / "white.mp4"),
               "--white-frame-map", str(white_map), "--target-start", "0", "--target-count", "2",
               "--backend", "cpu", "--save-frames", "--write-provenance"]
    if algorithm_dir is not None:
        command.extend(["--algorithm-dir", str(algorithm_dir)])
    if appearance == "video":
        position = command.index("--source-images")
        command[position:position + 2] = ["--source-video", str(fixture["root"] / "source.mkv")]
    environment = dict(os.environ, CUDA_VISIBLE_DEVICES="", PYTHONDONTWRITEBYTECODE="1")
    completed = subprocess.run(command, text=True, capture_output=True, env=environment, timeout=90)
    assert completed.returncode == 0, (completed.stdout + completed.stderr)[-6000:]
    completion = json.loads((output / "complete.json").read_text())
    core = load_core(core_path)
    cap = core.Capture(fixture["capture"], verify_hashes=True)
    source = core.source_observation(cap, 0, fixture["rgb"])
    white_video = cv2.VideoCapture(str(fixture["root"] / "white.mp4"))
    memory_video = cv2.VideoCapture(str(output / "memory.mkv"))
    coverage_video = cv2.VideoCapture(str(output / "coverage.mkv"))
    assert white_video.isOpened() and memory_video.isOpened() and coverage_video.isOpened()
    assert int(memory_video.get(cv2.CAP_PROP_FRAME_COUNT)) == 2
    assert int(memory_video.get(cv2.CAP_PROP_FRAME_WIDTH)) == WIDTH
    assert int(memory_video.get(cv2.CAP_PROP_FRAME_HEIGHT)) == HEIGHT
    rows = []
    try:
        for index in range(2):
            ok, white_bgr = white_video.read()
            assert ok
            white = cv2.cvtColor(white_bgr, cv2.COLOR_BGR2RGB)
            expected, covered, provenance = core.project_frame(cap, index, [source], white)
            png = cv2.cvtColor(cv2.imread(str(output / "frames" / f"{index:04d}.png")), cv2.COLOR_BGR2RGB)
            mask = cv2.imread(str(output / "coverage" / f"{index:04d}.png"), cv2.IMREAD_GRAYSCALE)
            assert np.array_equal(png, expected), "CLI PNG differs from original CPU core"
            assert np.array_equal(mask > 0, covered), "CLI coverage differs from original CPU core"
            assert np.array_equal(png[~covered], white[~covered]), "Unknown pixels changed"
            with np.load(output / "provenance" / f"{index:04d}.npz") as archived:
                for key, value in provenance.items():
                    assert np.array_equal(archived[key], value), key
            ok, memory_bgr = memory_video.read()
            assert ok and np.array_equal(cv2.cvtColor(memory_bgr, cv2.COLOR_BGR2RGB), expected), "Lossless memory video changed RGB"
            ok, mask_bgr = coverage_video.read()
            assert ok and np.array_equal(mask_bgr[:, :, 0] > 0, covered)
            rows.append({"frame": index, "pngExactCoreMatch": True, "memoryVideoExactCoreMatch": True,
                         "coverageExactCoreMatch": True, "provenanceExactCoreMatch": True,
                         "decodedWhitePreserved": True, "coveredPixels": int(covered.sum())})
    finally:
        white_video.release()
        memory_video.release()
        coverage_video.release()
    return {"passed": True, "appearance": appearance, "command": command, "outputDirectory": str(output),
            "dimensions": [WIDTH, HEIGHT], "frames": rows, "complete": completion,
            "gpuUsed": False, "cudaVisibleDevices": ""}


def check_rejections(command, fixture):
    root = fixture["root"]
    write_json(root / "missing-source-map.json", {})
    write_json(root / "negative-source-map.json", {"0": -1})
    write_json(root / "uncaptured-source-map.json", {"9": 0})
    (root / "wrong-resolution").mkdir(exist_ok=True)
    cv2.imwrite(str(root / "wrong-resolution/0000.png"), np.zeros((HEIGHT, WIDTH - 2, 3), np.uint8))
    cases = [
        ("missing-source-map-entry", {"--frame-map": str(root / "missing-source-map.json")}, "explicit nonnegative integer"),
        ("negative-source-map-entry", {"--frame-map": str(root / "negative-source-map.json")}, "explicit nonnegative integer"),
        ("uncaptured-geometry", {"--observations": "9", "--frame-map": str(root / "uncaptured-source-map.json")}, "Geometry frames not captured"),
        ("wrong-source-resolution", {"--source-images": str(root / "wrong-resolution")}, "Spatial alignment required"),
        ("unsupported-cuda-shape", {"--backend": "cuda"}, "exactly K16 and 124 target frames"),
    ]
    reports = []
    for name, changes, expected in cases:
        invocation = list(command)
        output = root.parent / ("rejected-" + name + "-" + datetime.now(timezone.utc).strftime("%H%M%S%f"))
        invocation[3] = str(output)
        for flag, value in changes.items():
            invocation[invocation.index(flag) + 1] = value
        result = subprocess.run(invocation, capture_output=True, text=True, timeout=30,
                                env=dict(os.environ, CUDA_VISIBLE_DEVICES="", PYTHONDONTWRITEBYTECODE="1"))
        assert result.returncode != 0 and expected in result.stderr, name + ": " + result.stderr[-3000:]
        assert not (output / "complete.json").exists(), name + " emitted a success marker"
        reports.append({"case": name, "passed": True, "exitCode": result.returncode,
                        "expectedMessage": expected, "successMarkerAbsent": True})
    return {"passed": True, "cases": reports, "gpuUsed": False,
            "cudaShapeRejectedBeforeGpuSetup": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--core", type=Path, default=ORIGINAL)
    parser.add_argument("--fixture-dir", type=Path, default=DEFAULT_TEST_ROOT / "synthetic-capture")
    parser.add_argument("--report", type=Path, default=DEFAULT_TEST_ROOT / "test-report.json")
    parser.add_argument("--cli", type=Path, help="Also test the delivered portable CLI against the original core")
    parser.add_argument("--algorithm-dir", type=Path, help="Optional explicit algorithm directory for the CLI")
    args = parser.parse_args()
    started = time.monotonic()
    report = {"schema": "codeworld.synthetic-reprojection-test.v1", "startedAt": datetime.now(timezone.utc).isoformat(),
              "fixtureDirectory": str(args.fixture_dir), "fixtureOutsideBundle": "/bundle/" not in str(args.fixture_dir)}
    try:
        assert report["fixtureOutsideBundle"], "Synthetic fixture must remain outside the delivery bundle"
        fixture = make_fixture(args.fixture_dir)
        report["core"] = check_core(args.core, fixture)
        if args.cli is not None:
            report["cli"] = check_cli(args.cli.absolute(), args.core, fixture, args.algorithm_dir)
            report["cliVideo"] = check_cli(args.cli.absolute(), args.core, fixture, args.algorithm_dir, appearance="video")
            report["inputRejections"] = check_rejections(report["cli"]["command"], fixture)
        report["passed"] = True
    except Exception as error:
        report.update(passed=False, error=f"{type(error).__name__}: {error}")
        raise
    finally:
        report["elapsedSeconds"] = round(time.monotonic() - started, 6)
        args.report.parent.mkdir(parents=True, exist_ok=True)
        write_json(args.report, report)
        print(json.dumps(report))


if __name__ == "__main__":
    main()
