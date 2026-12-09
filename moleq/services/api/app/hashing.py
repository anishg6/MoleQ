"""Versioned canonical encodings shared with packages/kernel/src/snapshot.ts."""
from __future__ import annotations

import hashlib
import struct
from typing import Any, Dict, Iterable


def float64_hex(x: float) -> str:
    return struct.pack(">d", 0.0 if x == 0 else float(x)).hex()


def canonical_snapshot_encoding(nuclei: Iterable[Dict[str, Any]], state: Dict[str, int]) -> str:
    lines = ["moleq-snapshot-v1", "unit:angstrom", f"charge:{int(state['charge'])}", f"multiplicity:{int(state['multiplicity'])}"]
    for n in nuclei:
        x, y, z = n["cartPos"]
        lines.append(f"{n['atomId']}|{int(n['atomicNumber'])}|{float64_hex(x)}|{float64_hex(y)}|{float64_hex(z)}")
    return "\n".join(lines)


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def snapshot_hash(nuclei: Iterable[Dict[str, Any]], state: Dict[str, int]) -> str:
    return sha256_text(canonical_snapshot_encoding(nuclei, state))
