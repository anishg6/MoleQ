"""Content-addressed local artifact and result store. NumPy arrays are written with
allow_pickle=False; every read verifies the SHA-256, declared shape and dtype. IDs are
validated before touching the filesystem (no path traversal)."""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

import numpy as np

from ..errors import ApiError

_SHA = re.compile(r"^[0-9a-f]{64}$")
_RESULT_ID = re.compile(r"^(scf|ham)-[0-9a-f]{16}$")


class Store:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.artifacts = root / "artifacts"
        self.results = root / "results"
        self.logs = root / "logs"
        for d in (self.artifacts, self.results, self.logs):
            d.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _atomic_write(path: Path, data: bytes) -> None:
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            os.replace(tmp, path)
        except BaseException:
            Path(tmp).unlink(missing_ok=True)
            raise

    # ---- arrays ----
    def put_array(self, arr: np.ndarray, *, axis_labels: list[str], unit: Optional[str] = None) -> Dict[str, Any]:
        arr = np.ascontiguousarray(arr, dtype=np.float64)
        buf = io.BytesIO()
        np.save(buf, arr, allow_pickle=False)
        data = buf.getvalue()
        sha = hashlib.sha256(data).hexdigest()
        path = self.artifacts / f"{sha}.npy"
        if not path.exists():
            self._atomic_write(path, data)
        ref: Dict[str, Any] = {"sha256": sha, "mediaType": "application/x-npy", "byteLength": len(data),
                               "shape": list(arr.shape), "dtype": "float64", "axisLabels": axis_labels}
        if unit:
            ref["unit"] = unit
        return ref

    def get_array(self, ref: Dict[str, Any]) -> np.ndarray:
        data = self._read_verified(ref)
        arr = np.load(io.BytesIO(data), allow_pickle=False)
        if list(arr.shape) != list(ref.get("shape", arr.shape)) or arr.dtype != np.float64:
            raise ApiError("ARTIFACT_CORRUPT", f"Artifact {ref['sha256'][:12]} has unexpected shape/dtype.", 500, recoverable=False)
        return arr

    # ---- JSON blobs ----
    def put_json(self, obj: Any, media_type: str = "application/json") -> Dict[str, Any]:
        data = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode()
        sha = hashlib.sha256(data).hexdigest()
        path = self.artifacts / f"{sha}.json"
        if not path.exists():
            self._atomic_write(path, data)
        return {"sha256": sha, "mediaType": media_type, "byteLength": len(data)}

    def get_json(self, ref: Dict[str, Any]) -> Any:
        return json.loads(self._read_verified(ref))

    def _read_verified(self, ref: Dict[str, Any]) -> bytes:
        sha = ref.get("sha256", "")
        if not _SHA.match(sha):
            raise ApiError("ARTIFACT_CORRUPT", "Invalid artifact reference.", 400, recoverable=False)
        ext = ".npy" if ref.get("mediaType") == "application/x-npy" else ".json"
        path = self.artifacts / f"{sha}{ext}"
        if not path.exists():
            raise ApiError("NOT_FOUND", f"Artifact {sha[:12]} is not in the local store.", 404)
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != sha:
            raise ApiError("ARTIFACT_CORRUPT", f"Artifact {sha[:12]} failed its checksum.", 500, recoverable=False)
        return data

    # ---- result records ----
    def put_result(self, record: Dict[str, Any]) -> None:
        rid = record["id"]
        if not _RESULT_ID.match(rid):
            raise ValueError(f"bad result id {rid}")
        self._atomic_write(self.results / f"{rid}.json", json.dumps(record, allow_nan=False).encode())

    def get_result(self, rid: str) -> Dict[str, Any]:
        if not _RESULT_ID.match(rid):
            raise ApiError("NOT_FOUND", f"Unknown result ID {rid!r}.", 404)
        path = self.results / f"{rid}.json"
        if not path.exists():
            raise ApiError("NOT_FOUND", f"Result {rid} is not in the local store (it may have been computed on another machine).", 404)
        return json.loads(path.read_text())

    def has_result(self, rid: str) -> bool:
        return bool(_RESULT_ID.match(rid)) and (self.results / f"{rid}.json").exists()
