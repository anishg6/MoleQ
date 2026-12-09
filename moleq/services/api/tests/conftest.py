from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

API_ROOT = Path(__file__).resolve().parents[1]
REPO = API_ROOT.parents[1]
sys.path.insert(0, str(API_ROOT))
sys.path.insert(0, str(REPO / "scripts"))

LIB = json.loads((REPO / "data" / "library" / "library.json").read_text())


def library_snapshot(entry_id: str, charge: int = 0, multiplicity: int = 1) -> dict:
    """Build a wire snapshot from a curated library entry (RDKit-generated test geometry)."""
    from app.hashing import snapshot_hash
    e = next(x for x in LIB["entries"] if x["id"] == entry_id)
    doc = e["template"]
    nuclei = [{"atomId": a["id"], "atomicNumber": a["atomicNumber"], "cartPos": doc["conformer"]["cartPosByAtomId"][a["id"]]} for a in doc["graph"]["atoms"]]
    state = {"charge": charge, "multiplicity": multiplicity}
    return {"moleculeId": "mol-test", "moleculeRevision": 1, "conformerId": "conf-1", "geometryUnit": "angstrom",
            "nuclei": nuclei, "electronicState": state, "inputHash": snapshot_hash(nuclei, state)}


def h2_snapshot(r: float = 0.74) -> dict:
    from app.hashing import snapshot_hash
    nuclei = [{"atomId": "a1", "atomicNumber": 1, "cartPos": [0.0, 0.0, 0.0]}, {"atomId": "a2", "atomicNumber": 1, "cartPos": [0.0, 0.0, r]}]
    state = {"charge": 0, "multiplicity": 1}
    return {"moleculeId": "mol-h2", "moleculeRevision": 1, "conformerId": "conf-1", "geometryUnit": "angstrom",
            "nuclei": nuclei, "electronicState": state, "inputHash": snapshot_hash(nuclei, state)}


METHOD = {"reference": "RHF", "basis": "sto-3g", "scfTolerance": 1e-10, "maxCycles": 100}


@pytest.fixture()
def store(tmp_path):
    from app.artifacts.store import Store
    return Store(tmp_path / "data")
