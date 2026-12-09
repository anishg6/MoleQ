"""Shared-schema contract tests: the same example files are validated by Vitest (ajv) and here (jsonschema)."""
import json

import pytest

from conftest import REPO
from app.contracts import validate
from app.errors import ApiError
from app.hashing import canonical_snapshot_encoding, snapshot_hash

EX = REPO / "packages" / "compute-spec" / "examples"


@pytest.mark.parametrize("path", sorted((EX / "valid").glob("*.json")), ids=lambda p: p.name)
def test_valid_examples(path):
    validate("request", json.loads(path.read_text()))


@pytest.mark.parametrize("path", sorted((EX / "invalid").glob("*.json")), ids=lambda p: p.name)
def test_invalid_examples(path):
    with pytest.raises(ApiError) as e:
        validate("request", json.loads(path.read_text()))
    assert e.value.code == "INVALID_REQUEST"


def test_snapshot_hash_agrees_with_typescript_fixture():
    fx = json.loads((EX / "snapshot-hash.json").read_text())
    assert canonical_snapshot_encoding(fx["nuclei"], fx["electronicState"]) == fx["encoding"]
    assert snapshot_hash(fx["nuclei"], fx["electronicState"]) == fx["sha256"]
