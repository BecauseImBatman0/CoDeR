#!/usr/bin/env python3
"""Prepare local browser runtime hand/arm/body meshes from official MANO & SMPL+H archives.

Because MANO v1.2 and SMPL+H are licensed by the Max Planck Institute for
non-commercial research and cannot be redistributed in this repository, download
them directly from the official MPI websites after agreeing to their licenses:

  1. MANO v1.2 (mano_v1_2.zip):  https://mano.is.tue.mpg.de/
  2. SMPL+H (smplh.tar.xz):      https://mano.is.tue.mpg.de/  (SMPL+H Extended / Neutral)

Then run this script once to generate the compact browser assets locally:

  python3 scripts/prepare_body_assets.py \
    --mano /path/to/mano_v1_2.zip \
    --smplh /path/to/smplh.tar.xz

Dependencies: Python 3.11+, numpy (and scipy if reading MANO .pkl sparse matrices).
"""
import argparse
from collections import Counter
import hashlib
import inspect
import io
import json
import pickle
from pathlib import Path
import tarfile
import types
import zipfile

import numpy as np

MAINWORLDS_ROOT = Path(__file__).resolve().parents[1]
MANO_OUT = MAINWORLDS_ROOT / "experiments/smplh-ego-world/world/experiments/mano-piano/assets"
SMPLH_ARM_OUT = MAINWORLDS_ROOT / "experiments/smplh-ego-world/world/experiments/smplh-piano/assets"
MW4_ROOT = MAINWORLDS_ROOT / "experiments/MainWorld4"
MANO_TIPS = [744, 320, 443, 554, 671]


class _ChumpyStub:
    """Minimal pure-Python stand-in for pickled Chumpy arrays inside legacy MANO .pkl files."""

    def __setstate__(self, state):
        if isinstance(state, dict):
            self.__dict__.update(state)
        elif isinstance(state, tuple):
            for item in state:
                if isinstance(item, dict):
                    self.__dict__.update(item)

    @property
    def r(self):
        for key in ("x", "_x", "r"):
            if key in self.__dict__:
                val = self.__dict__[key]
                return val.r if hasattr(val, "r") else np.asarray(val)
        raise AttributeError("Unrecognized Chumpy object state")


class _ManoUnpickler(pickle.Unpickler):
    def find_class(self, module, name):
        if module.startswith("chumpy"):
            return _ChumpyStub
        return super().find_class(module, name)


def _read_mano_pickle(payload: bytes) -> dict:
    for name, value in dict(
        bool=bool, int=int, float=float, complex=complex, object=object, str=str, unicode=str
    ).items():
        if name not in np.__dict__:
            setattr(np, name, value)
    if not hasattr(inspect, "getargspec"):
        inspect.getargspec = inspect.getfullargspec
    try:
        return _ManoUnpickler(io.BytesIO(payload), encoding="latin1").load()
    except ModuleNotFoundError as exc:
        if "scipy" in str(exc):
            raise RuntimeError(
                "MANO .pkl files contain SciPy sparse matrices. Install scipy first: pip install numpy scipy"
            ) from exc
        raise


def _to_array(value) -> np.ndarray:
    if hasattr(value, "toarray"):
        value = value.toarray()
    if hasattr(value, "r"):
        value = value.r
    return np.asarray(value)


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _pack_arrays(arrays: dict[str, tuple[np.ndarray, str]]) -> tuple[bytes, dict]:
    chunks, layout, offset = [], {}, 0
    for name, (values, dtype) in arrays.items():
        arr = np.asarray(values, dtype=dtype)
        packed = arr.tobytes()
        layout[name] = {
            "offset": offset,
            "count": int(arr.size),
            "shape": list(arr.shape),
            "dtype": dtype,
        }
        chunks.append(packed)
        offset += len(packed)
    return b"".join(chunks), layout


def _rotation(axis: np.ndarray) -> np.ndarray:
    angle = float(np.linalg.norm(axis))
    if angle < 1e-12:
        return np.eye(3)
    x, y, z = axis / angle
    skew = np.array([[0.0, -z, y], [z, 0.0, -x], [-y, x, 0.0]])
    return np.eye(3) + np.sin(angle) * skew + (1.0 - np.cos(angle)) * (skew @ skew)


def _align(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    cross = np.cross(a, b)
    cosine = np.clip(float(a @ b), -1.0, 1.0)
    norm = float(np.linalg.norm(cross))
    if norm < 1e-9:
        return np.eye(3)
    return _rotation((cross / norm) * np.arccos(cosine))


def _arm_rotations(joints, arm, target, side):
    shoulder, elbow, wrist = joints[arm]
    upper = np.linalg.norm(elbow - shoulder)
    lower = np.linalg.norm(wrist - elbow)
    delta = target - shoulder
    distance = np.linalg.norm(delta)
    direction = delta / distance
    along = (upper * upper - lower * lower + distance * distance) / (2 * distance)
    pole = np.array([side * 0.55, -1.0, -0.15])
    pole -= direction * (pole @ direction)
    pole /= np.linalg.norm(pole)
    target_elbow = shoulder + direction * along + pole * np.sqrt(max(0.0, upper * upper - along * along))
    r0 = _align(elbow - shoulder, target_elbow - shoulder)
    r1 = _align(wrist - elbow, target - target_elbow)
    r2 = _align(np.array([side, 0.0, 0.0]), np.array([0.0, 0.25, 1.0]))
    return r0, r0.T @ r1, r1.T @ r2


def _euler_xyz_matrices(angles_deg) -> np.ndarray:
    return np.array(
        [
            _rotation(np.deg2rad([a[0], 0.0, 0.0]))
            @ _rotation(np.deg2rad([0.0, a[1], 0.0]))
            @ _rotation(np.deg2rad([0.0, 0.0, a[2]]))
            for a in angles_deg
        ]
    )


def _boundary_loops(faces: np.ndarray) -> list[list[int]]:
    counts = Counter(
        tuple(sorted((int(a), int(b))))
        for tri in faces
        for a, b in zip(tri, np.roll(tri, -1))
    )
    adj: dict[int, list[int]] = {}
    for (a, b), count in counts.items():
        if count == 1:
            adj.setdefault(a, []).append(b)
            adj.setdefault(b, []).append(a)
    if not all(len(n) == 2 for n in adj.values()):
        raise ValueError("Unexpected non-manifold boundary in cropped SMPL+H arm surface")
    loops = []
    while adj:
        start = next(iter(adj))
        loop = []
        node = start
        prev = None
        while True:
            loop.append(node)
            nxt = adj.pop(node)
            prev, node = node, (nxt[0] if nxt[0] != prev else nxt[1])
            if node == start:
                break
        loops.append(loop)
    return loops


def convert_mano(source: Path) -> None:
    if not source.exists():
        raise FileNotFoundError(f"MANO source not found: {source}")
    payloads: dict[str, bytes] = {}
    licenses: dict[str, bytes] = {}
    if source.is_dir():
        for side in ("left", "right"):
            matches = [p for p in source.rglob(f"MANO_{side.upper()}.pkl") if "__MACOSX" not in p.parts]
            if len(matches) != 1:
                raise FileNotFoundError(f"Expected 1 MANO_{side.upper()}.pkl under {source}, found {len(matches)}")
            payloads[side] = matches[0].read_bytes()
        for lic in source.rglob("*"):
            if lic.is_file() and "license" in lic.name.lower():
                licenses[lic.name] = lic.read_bytes()
    else:
        with zipfile.ZipFile(source) as zf:
            for side in ("left", "right"):
                names = [n for n in zf.namelist() if Path(n).name == f"MANO_{side.upper()}.pkl" and "__MACOSX" not in n]
                if len(names) != 1:
                    raise FileNotFoundError(f"Expected 1 MANO_{side.upper()}.pkl in {source}, found {len(names)}")
                payloads[side] = zf.read(names[0])
            for n in zf.namelist():
                if not n.endswith("/") and "license" in Path(n).name.lower() and "__MACOSX" not in n:
                    licenses[Path(n).name] = zf.read(n)

    MANO_OUT.mkdir(parents=True, exist_ok=True)
    models = {}
    for side, payload in payloads.items():
        data = _read_mano_pickle(payload)
        vertices = _to_array(data["v_template"]).astype(np.float64)
        regressor = _to_array(data["J_regressor"]).astype(np.float64)
        joints = regressor @ vertices
        weights = _to_array(data["weights"]).astype(np.float64)
        faces = _to_array(data["f"]).astype(np.uint32)
        shapedirs = _to_array(data["shapedirs"])[:, :, :10]
        posedirs = _to_array(data["posedirs"]).reshape(len(vertices) * 3, 135)
        tree = _to_array(data["kintree_table"]).astype(np.int64)
        ids = {int(v): i for i, v in enumerate(tree[1])}
        parents = [-1] + [ids[int(v)] for v in tree[0, 1:]]

        assert vertices.shape == (778, 3) and weights.shape == (778, 16)
        assert regressor.shape == (16, 778) and np.allclose(weights.sum(axis=1), 1.0)

        x = joints[7] - joints[1]
        if side == "left":
            x = -x
        x /= np.linalg.norm(x)
        z = joints[0] - joints[4]
        z -= x * (z @ x)
        z /= np.linalg.norm(z)
        y = np.cross(z, x)
        basis = np.stack([x, y, z])
        assert np.linalg.det(basis) > 0.999
        scale = 0.18 / float(np.linalg.norm(vertices[MANO_TIPS[2]] - joints[0]))

        blob, layout = _pack_arrays(
            {
                "template": (vertices, "<f4"),
                "regressor": (regressor, "<f4"),
                "weights": (weights, "<f4"),
                "shapedirs": (shapedirs, "<f4"),
                "posedirs": (posedirs, "<f4"),
                "faces": (faces, "<u4"),
            }
        )
        stem = f"MANO_{side.upper()}"
        binary = f"{stem}.bin"
        meta = {
            "schema": "codeworld.mano.v1",
            "side": side,
            "vertices": 778,
            "jointCount": 16,
            "parents": parents,
            "tips": MANO_TIPS,
            "basis": basis.tolist(),
            "scale": scale,
            "arrays": layout,
            "binary": binary,
            "binarySha256": _sha256_bytes(blob),
            "source": source.name,
            "sourceSha256": _sha256_bytes(payload),
            "model": "MANO v1.2",
            "shapeComponents": 10,
            "poseConvention": "absolute local rotations; flat_hand_mean=True",
            "license": "MANO license; https://mano.is.tue.mpg.de/license.html",
        }
        (MANO_OUT / binary).write_bytes(blob)
        (MANO_OUT / f"{stem}.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        models[side] = f"{stem}.json"
        print(f"[MANO] Wrote {MANO_OUT / binary} ({len(blob):,} bytes)")

    for name, content in licenses.items():
        (MANO_OUT / name).write_bytes(content)
    (MANO_OUT / "manifest.json").write_text(
        json.dumps({"schema": "codeworld.mano.assets.v1", "models": models}, indent=2),
        encoding="utf-8",
    )


def _load_smplh_npz(source: Path) -> tuple[bytes, dict[str, bytes]]:
    if not source.exists():
        raise FileNotFoundError(f"SMPL+H source not found: {source}")
    licenses: dict[str, bytes] = {}
    if source.is_file() and source.suffix == ".npz":
        return source.read_bytes(), licenses
    if source.is_dir():
        candidates = (
            list(source.rglob("neutral/model.npz"))
            + list(source.rglob("SMPLH_NEUTRAL.npz"))
            + list(source.rglob("*neutral*.npz"))
        )
        if not candidates:
            raise FileNotFoundError(f"Could not find neutral/model.npz or SMPLH_NEUTRAL.npz under {source}")
        for lic in source.rglob("*"):
            if lic.is_file() and "license" in lic.name.lower():
                licenses[lic.name] = lic.read_bytes()
        return candidates[0].read_bytes(), licenses
    if source.suffix == ".zip":
        with zipfile.ZipFile(source) as zf:
            names = [
                n for n in zf.namelist()
                if not n.endswith("/") and (n.endswith("neutral/model.npz") or Path(n).name.lower() == "smplh_neutral.npz")
            ]
            if not names:
                raise FileNotFoundError(f"Could not find neutral/model.npz inside {source}")
            for n in zf.namelist():
                if not n.endswith("/") and "license" in Path(n).name.lower():
                    licenses[Path(n).name] = zf.read(n)
            return zf.read(names[0]), licenses
    with tarfile.open(source, "r:*") as tf:
        members = tf.getmembers()
        target = None
        for m in members:
            if not m.isfile():
                continue
            low = m.name.lower()
            if low.endswith("neutral/model.npz") or Path(m.name).name.lower() == "smplh_neutral.npz":
                target = m
            elif "license" in Path(m.name).name.lower():
                f = tf.extractfile(m)
                if f is not None:
                    licenses[Path(m.name).name] = f.read()
        if target is None:
            raise FileNotFoundError(f"Could not find neutral/model.npz inside {source}")
        f = tf.extractfile(target)
        assert f is not None
        return f.read(), licenses


def convert_smplh(source: Path) -> None:
    npz_bytes, licenses = _load_smplh_npz(source)
    source_sha = _sha256_bytes(npz_bytes)
    data = np.load(io.BytesIO(npz_bytes), allow_pickle=False)
    v = data["v_template"]
    faces = data["f"].astype(int)
    weights = data["weights"]
    regressor = data["J_regressor"]
    shapedirs = data["shapedirs"]
    posedirs = data["posedirs"]
    parents = data["kintree_table"][0].astype(int)
    parents[0] = -1
    joints = regressor @ v

    # 1. Cropped SMPL+H arms (for MainWorld I, II, IV)
    SMPLH_ARM_OUT.mkdir(parents=True, exist_ok=True)
    arm_manifest = {}
    for side, arm in [("left", [16, 18, 20]), ("right", [17, 19, 21])]:
        sign = 1 if side == "left" else -1
        mask = (
            (v[:, 0] * sign > joints[arm[0], 0] * sign - 0.025)
            & (v[:, 0] * sign < joints[arm[2], 0] * sign - 0.055)
            & (weights[:, arm].sum(1) > 0.5)
        )
        selected_faces = faces[mask[faces].all(1)]
        indices = np.unique(selected_faces)
        remap = np.full(len(v), -1)
        remap[indices] = np.arange(len(indices))
        triangles = remap[selected_faces]
        loops = _boundary_loops(triangles)
        wrist = max(loops, key=lambda ids: v[indices[ids], 0].mean() * sign)
        shoulder = min(loops, key=lambda ids: v[indices[ids], 0].mean() * sign)
        groups = []
        for joint in range(52):
            ancestor = joint
            while ancestor not in arm and ancestor >= 0:
                ancestor = int(parents[ancestor])
            groups.append(arm.index(ancestor) if ancestor in arm else 0)
        skin = np.stack([weights[indices][:, np.array(groups) == g].sum(1) for g in range(3)], axis=1)
        assert np.allclose(skin.sum(1), 1.0)
        features = [n for j in arm for n in range((j - 1) * 9, j * 9)]
        pose_slice = posedirs[indices][:, :, features]
        index_j, middle_j, pinky_j = ([22, 25, 28] if side == "left" else [37, 40, 43])
        x = joints[pinky_j] - joints[index_j]
        if side == "left":
            x = -x
        x /= np.linalg.norm(x)
        z = joints[arm[2]] - joints[middle_j]
        z -= x * (z @ x)
        z /= np.linalg.norm(z)
        y = np.cross(z, x)
        basis = np.stack([x, y, z])

        blob, layout = _pack_arrays(
            {
                "template": (v[indices], "<f4"),
                "weights": (skin, "<f4"),
                "posedirs": (pose_slice, "<f4"),
                "faces": (triangles, "<u4"),
                "sourceVertices": (indices, "<u4"),
            }
        )
        stem = f"SMPLH_{side.upper()}"
        binary = f"{stem}.bin"
        meta = {
            "schema": "codeworld.smplh-arm.v1",
            "model": "SMPL+H",
            "side": side,
            "gender": "neutral",
            "source": "smplh.tar.xz / neutral/model.npz",
            "sourceSha256": source_sha,
            "vertices": len(indices),
            "sourceVertexCount": 6890,
            "sourceJointCount": 52,
            "armJoints": arm,
            "joints": joints[arm].tolist(),
            "wristBasis": basis.tolist(),
            "wristBoundary": wrist,
            "shoulderBoundary": shoulder,
            "arrays": layout,
            "binary": binary,
            "binarySha256": _sha256_bytes(blob),
            "shape": "neutral, zero betas",
            "poseChannels": arm,
            "retarget": "Original LBS weights grouped by arm ancestor; longitudinal bone-length fitting; MANO seam bridge",
        }
        (SMPLH_ARM_OUT / binary).write_bytes(blob)
        (SMPLH_ARM_OUT / f"{stem}.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
        arm_manifest[side] = f"{stem}.json"
        print(f"[SMPL+H] Wrote {SMPLH_ARM_OUT / binary} ({len(blob):,} bytes)")

    for name, content in licenses.items():
        (SMPLH_ARM_OUT / name).write_bytes(content)
    (SMPLH_ARM_OUT / "manifest.json").write_text(json.dumps({"models": arm_manifest}, indent=2), encoding="utf-8")

    # 2. MainWorld4 neutral walking/ready clip (assets/body.{bin,json})
    frames, normals, poses, joint_frames = [], [], [], []
    scale = 1.78 / float(np.ptp(v[:, 1]))
    for frame in range(33):
        phase = (frame - 1) * 2 * np.pi / 32
        stride = 0.0 if frame == 0 else 0.42 * np.sin(phase)
        pose = np.zeros((52, 3))
        pose[1, 0] = stride
        pose[2, 0] = -stride
        pose[4, 0] = max(0.0, -stride) * 1.5
        pose[5, 0] = max(0.0, stride) * 1.5
        pose[7, 0] = -0.18 * max(0.0, -stride)
        pose[8, 0] = -0.18 * max(0.0, stride)
        for j in range(22, 52):
            pose[j, 2] = 0.60 if j < 37 else -0.60
        rotations = np.stack([_rotation(a) for a in pose])
        for arm, target, side_sign in [
            ([16, 18, 20], np.array([0.02, 0.105, 0.32]), 1),
            ([17, 19, 21], np.array([-0.055, 0.10, 0.29]), -1),
        ]:
            for idx_j, mat in zip(arm, _arm_rotations(joints, arm, target, side_sign)):
                rotations[idx_j] = mat
                theta = np.arccos(np.clip((np.trace(mat) - 1) / 2, -1, 1))
                pose[idx_j] = (
                    np.array([mat[2, 1] - mat[1, 2], mat[0, 2] - mat[2, 0], mat[1, 0] - mat[0, 1]])
                    * theta
                    / (2 * max(1e-9, np.sin(theta)))
                )
        feature = (rotations[1:] - np.eye(3)).reshape(-1)
        corrected = v + np.einsum("vcf,f->vc", posedirs, feature)
        transforms = np.repeat(np.eye(4)[None], 52, axis=0)
        for j in range(52):
            transforms[j, :3, :3] = rotations[j]
            transforms[j, :3, 3] = joints[j] - (joints[parents[j]] if parents[j] >= 0 else 0)
            if parents[j] >= 0:
                transforms[j] = transforms[parents[j]] @ transforms[j]
        skin = transforms.copy()
        skin[:, :3, 3] -= np.einsum("jab,jb->ja", skin[:, :3, :3], joints)
        blended = np.einsum("vj,jab->vab", weights, skin)
        verts = np.einsum("vab,vb->va", blended, np.c_[corrected, np.ones(len(v))])[:, :3]
        floor = verts[:, 1].min()
        verts[:, 1] -= floor
        verts *= scale
        n = np.zeros_like(verts)
        tri = verts[faces]
        face_normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
        for corner in range(3):
            np.add.at(n, faces[:, corner], face_normal)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        posed_joints = transforms[:, :3, 3].copy()
        posed_joints[:, 1] -= floor
        joint_frames.append(posed_joints * scale)
        frames.append(verts)
        normals.append(n)
        poses.append(pose.tolist())

    torso = (weights[:, :16].sum(axis=1) > 0.65) & (frames[0][:, 1] < 1.40)
    torso_faces = faces[torso[faces].all(axis=1)]
    body_blob, body_layout = _pack_arrays(
        {
            "positions": (np.array(frames), "<f4"),
            "normals": (np.array(normals), "<f4"),
            "jointPositions": (np.array(joint_frames), "<f4"),
            "faces": (faces, "<u4"),
            "torsoFaces": (torso_faces, "<u4"),
        }
    )
    mw4_assets = MW4_ROOT / "assets"
    mw4_assets.mkdir(parents=True, exist_ok=True)
    (mw4_assets / "body.bin").write_bytes(body_blob)
    body_meta = {
        "schema": "mainworld4.smplh-clip.v1",
        "model": "SMPL+H",
        "vertices": len(v),
        "joints": 52,
        "frames": 33,
        "walkFrames": 32,
        "binary": "body.bin",
        "arrays": body_layout,
        "poses": poses,
        "source": "smplh.tar.xz / neutral/model.npz",
        "sourceSha256": source_sha,
        "binarySha256": _sha256_bytes(body_blob),
        "evaluation": "Full neutral SMPL+H LBS with all weights and pose correctives; cyclic interpolated pose samples",
    }
    (mw4_assets / "body.json").write_text(json.dumps(body_meta), encoding="utf-8")
    print(f"[SMPL+H] Wrote {mw4_assets / 'body.bin'} ({len(body_blob):,} bytes)")

    # 3. MainWorld4 evaluated weapon/enemy pose meshes (poses/evaluated/*.bin)
    cur_path = MW4_ROOT / "poses/current.json"
    if cur_path.is_file():
        cur = json.loads(cur_path.read_text(encoding="utf-8"))
        # Editable model scaling matches export_editor_model.py (float32 quantized arrays)
        ed_template = v.copy()
        ed_template[:, 1] -= ed_template[:, 1].min()
        ed_template = (ed_template * scale).astype(np.float32).astype(np.float64)
        ed_shapedirs = (shapedirs * scale).astype(np.float32).astype(np.float64)
        ed_posedirs = (posedirs * scale).astype(np.float32).astype(np.float64)
        ed_regressor = regressor.astype(np.float32).astype(np.float64)
        ed_weights = weights.astype(np.float32).astype(np.float64)
        ed_faces = faces.astype(np.uint32).astype(int)

        entries = list(cur.get("slots", {}).values())
        if cur.get("enemyPose"):
            entries.append(cur["enemyPose"])
        for entry in entries:
            b = entry["pose"]["body"]
            rot = _euler_xyz_matrices(b["rotations"])
            shaped = ed_template + np.einsum("vcs,s->vc", ed_shapedirs, b["shape"])
            j_pos = ed_regressor @ shaped
            corrected = shaped + np.einsum("vcf,f->vc", ed_posedirs, (rot[1:] - np.eye(3)).reshape(-1))
            transforms = np.repeat(np.eye(4)[None], 52, axis=0)
            for j, parent in enumerate(parents):
                transforms[j, :3, :3] = rot[j]
                transforms[j, :3, 3] = j_pos[j] - (j_pos[parent] if parent >= 0 else 0)
                if parent >= 0:
                    transforms[j] = transforms[parent] @ transforms[j]
            skin = transforms.copy()
            skin[:, :3, 3] -= np.einsum("jab,jb->ja", skin[:, :3, :3], j_pos)
            verts = np.einsum("vab,vb->va", np.einsum("vj,jab->vab", ed_weights, skin), np.c_[corrected, np.ones(6890)])[:, :3]
            verts += b["translation"]
            transforms[:, :3, 3] += b["translation"]
            tri = verts[ed_faces]
            normal = np.zeros_like(verts)
            fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
            for corner in range(3):
                np.add.at(normal, ed_faces[:, corner], fn)
            normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
            blob = b"".join(np.asarray(a, dtype="<f4").tobytes() for a in (verts, normal, transforms.transpose(0, 2, 1)))
            rel_bin = entry["bodyAsset"]["binary"]
            dst = MW4_ROOT / rel_bin
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(blob)
            entry["bodyAsset"]["sha256"] = _sha256_bytes(blob)
            entry["bodyAsset"]["modelSha256"] = source_sha
            print(f"[SMPL+H] Wrote {dst} ({len(blob):,} bytes)")
        cur_path.write_text(json.dumps(cur, indent=2) + "\n", encoding="utf-8")


def check_assets() -> bool:
    required = [
        MANO_OUT / "MANO_LEFT.bin",
        MANO_OUT / "MANO_LEFT.json",
        MANO_OUT / "MANO_RIGHT.bin",
        MANO_OUT / "MANO_RIGHT.json",
        MANO_OUT / "manifest.json",
        SMPLH_ARM_OUT / "SMPLH_LEFT.bin",
        SMPLH_ARM_OUT / "SMPLH_LEFT.json",
        SMPLH_ARM_OUT / "SMPLH_RIGHT.bin",
        SMPLH_ARM_OUT / "SMPLH_RIGHT.json",
        SMPLH_ARM_OUT / "manifest.json",
        MW4_ROOT / "assets/body.bin",
        MW4_ROOT / "assets/body.json",
        MW4_ROOT / "poses/evaluated/pistol-hip.bin",
        MW4_ROOT / "poses/evaluated/rifle-hip.bin",
        MW4_ROOT / "poses/evaluated/sniper-hip.bin",
        MW4_ROOT / "poses/evaluated/enemy-pose.bin",
    ]
    missing = [p for p in required if not p.is_file()]
    if missing:
        print("Missing local MANO / SMPL+H runtime assets:")
        for p in missing:
            print("  -", p.relative_to(MAINWORLDS_ROOT))
        print("\nRun: python3 scripts/prepare_body_assets.py --mano /path/to/mano_v1_2.zip --smplh /path/to/smplh.tar.xz")
        return False
    print("All MANO and SMPL+H runtime assets are present.")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mano", type=Path, help="Path to official mano_v1_2.zip or directory with MANO_LEFT.pkl & MANO_RIGHT.pkl")
    parser.add_argument("--smplh", type=Path, help="Path to official smplh.tar.xz / zip / neutral/model.npz or extracted directory")
    parser.add_argument("--check", action="store_true", help="Check whether all runtime MANO / SMPL+H assets are present")
    args = parser.parse_args()

    if args.check and not args.mano and not args.smplh:
        raise SystemExit(0 if check_assets() else 1)
    if not args.mano and not args.smplh:
        parser.error("Provide --mano and/or --smplh (or pass --check)")

    if args.mano:
        convert_mano(args.mano.resolve())
    if args.smplh:
        convert_smplh(args.smplh.resolve())
    check_assets()


if __name__ == "__main__":
    main()
