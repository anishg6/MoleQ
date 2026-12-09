"""Runtime validation against the shared JSON Schemas in packages/compute-spec/schemas (same files as TS)."""
from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from .config import SCHEMA_DIR
from .errors import ApiError

BASE = "https://moleq.local/schemas/v1/"


@lru_cache(maxsize=1)
def _registry() -> Registry:
    resources = []
    for p in SCHEMA_DIR.glob("*.schema.json"):
        doc = json.loads(p.read_text())
        resources.append((doc["$id"], Resource.from_contents(doc)))
    return Registry().with_resources(resources)


@lru_cache(maxsize=None)
def validator(name: str) -> Draft202012Validator:
    schema = json.loads((SCHEMA_DIR / f"{name}.schema.json").read_text())
    return Draft202012Validator(schema, registry=_registry())


def validate(name: str, instance: Any, *, as_api_error: bool = True) -> None:
    errs = sorted(validator(name).iter_errors(instance), key=lambda e: list(e.absolute_path))
    if not errs:
        return
    if not as_api_error:
        raise AssertionError(f"{name}: " + "; ".join(e.message for e in errs[:3]))
    e = errs[0]
    path = "/".join(str(x) for x in e.absolute_path) or "/"
    # For oneOf failures, report the most specific sub-error.
    if e.context:
        best = max(e.context, key=lambda c: len(list(c.absolute_path)))
        path = "/".join(str(x) for x in best.absolute_path) or path
        msg = best.message
    else:
        msg = e.message
    raise ApiError("INVALID_REQUEST", f"Request does not match schema v1 at {path}: {msg}", field_path=path)
