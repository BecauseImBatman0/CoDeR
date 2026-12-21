"""Visibility mask resampling and causal multi-clip feedback validation."""
import av
import numpy as np
import torch

from artifacts import read, sha


def validate_feedback(request: dict) -> None:
    if not request.get("chunk"):
        assert not request.get("video_reference"), "Chunk 0 does not accept continuation video_reference"
        return
    assert request["first_image_reference"] and not request.get("first_frame_condition")
    assert request["image_reference_role"] == "target_first_frame"
    for name in ("video_reference", "coverage"):
        entry = request[name]
        assert sha(entry["path"]) == entry["sha256"]
    proof = request["reprojection"]
    assert sha(proof["path"]) == proof["sha256"]
    record = read(proof["path"])
    assert record["causal"] and max(record["source_geometry_frames"]) <= request["case"]["start"]
    assert record["source_sha256"] == request["previous_lossless_sha256"]
    assert record["target_frames"] == list(range(request["case"]["start"], request["case"]["start"] + 124))
    assert record["files"]["memory.mkv"] == request["video_reference"]["sha256"]
    assert record["files"]["coverage.mkv"] == request["coverage"]["sha256"]
    assert request["first_frame_global_index"] == request["case"]["start"]
    assert sha(request["image_reference"]) == request["image_reference_sha256"]


def resample_visibility(coverage: torch.Tensor, shape=(37, 44, 80)) -> torch.Tensor:
    assert coverage.ndim == 3
    visible = (coverage > 0).to(torch.float32)[None, None]
    return torch.nn.functional.interpolate(visible, size=shape, mode="trilinear", align_corners=False)


def visibility(path):
    with av.open(str(path)) as file:
        data = np.stack([frame.to_ndarray(format="gray") for frame in file.decode(video=0)])
    assert data.shape == (124, 704, 1280)
    result = resample_visibility(torch.from_numpy(data))
    assert result.shape == (1, 1, 37, 44, 80) and torch.isfinite(result).all()
    return {"visibility": result}, dict(recipe="coverage>0 trilinear align_corners=False", device="CPU")
