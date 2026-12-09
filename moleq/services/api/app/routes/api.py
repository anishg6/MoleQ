from __future__ import annotations

from typing import Any, Dict

import numpy as np
import pyscf
import rdkit
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, PlainTextResponse, Response

from .. import config
from ..contracts import validate
from ..errors import ApiError
from ..chemistry.hydrogens import complete_hydrogens
from ..electronic_structure.field import orbital_isosurface
from ..electronic_structure.heatmap import orbital_density, orbital_heatmap
from ..electronic_structure.localized import localized_orbitals
from ..electronic_structure.sampling import orbital_samples
from ..electronic_structure.rhf import precheck_snapshot, scf_input_hash, scf_result_id
from ..hamiltonian.service import export_csv, export_json, precheck_hamiltonian

router = APIRouter(prefix="/api/v1")


def _state(request: Request):
    return request.app.state.store, request.app.state.jobs


@router.get("/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "appVersion": config.APP_VERSION, "engines": {"pyscf": pyscf.__version__, "rdkit": rdkit.__version__, "numpy": np.__version__}}


@router.get("/capabilities")
def capabilities() -> Dict[str, Any]:
    return {
        "schemaVersion": 1,
        "elements": sorted(config.SUPPORTED_ELEMENTS),
        "methods": [{"reference": "RHF", "closedShellOnly": True, "bases": config.SUPPORTED_BASES}],
        "mappings": ["jordan-wigner"],
        "conventionVersion": "moleq-hamiltonian-v1",
        "limits": {"maxAtoms": config.MAX_ATOMS, "maxBasisFunctions": config.MAX_BASIS_FUNCTIONS, "maxActiveOrbitals": config.MAX_ACTIVE_ORBITALS,
                   "maxConcurrentJobs": config.MAX_CONCURRENT_JOBS, "jobTimeoutSeconds": config.JOB_TIMEOUT_S},
        "versions": {"app": config.APP_VERSION, "adapter": config.ADAPTER_VERSION, "pyscf": pyscf.__version__, "rdkit": rdkit.__version__},
        "constants": _constants(),
    }


def _constants() -> Dict[str, Any]:
    import scipy
    import scipy.constants as sc
    ev = sc.physical_constants["Hartree energy in eV"]
    bohr = sc.physical_constants["Bohr radius"]
    return {"source": f"scipy.constants {scipy.__version__} (CODATA)", "hartreeToEv": ev[0], "bohrRadiusAngstrom": bohr[0] * 1e10}


@router.post("/jobs", status_code=202)
async def create_job(request: Request) -> Dict[str, Any]:
    store, jobs = _state(request)
    body = await _json(request)
    validate("request", body)
    if body["operation"] == "orbitals.generate":
        precheck_snapshot(body["snapshot"])
        ih = scf_input_hash(body["snapshot"]["inputHash"], body["method"])
        rid = scf_result_id(ih)
    else:
        ih = precheck_hamiltonian(store, body)
        rid = f"ham-{ih[:16]}"
    job = jobs.submit(body, ih, rid if store.has_result(rid) else None)
    return job.envelope()


@router.get("/jobs/{job_id}")
def get_job(job_id: str, request: Request) -> Dict[str, Any]:
    _, jobs = _state(request)
    job = jobs.get(job_id)
    if not job:
        raise ApiError("NOT_FOUND", f"Unknown job {job_id!r} (jobs are not kept across service restarts).", 404)
    return job.envelope()


@router.post("/jobs/{job_id}/cancel", status_code=202)
def cancel_job(job_id: str, request: Request) -> Dict[str, Any]:
    _, jobs = _state(request)
    job = jobs.get(job_id)
    if not job:
        raise ApiError("NOT_FOUND", f"Unknown job {job_id!r}.", 404)
    jobs.cancel(job)
    return job.envelope()


@router.get("/results/{result_id}")
def get_result(result_id: str, request: Request) -> Dict[str, Any]:
    store, _ = _state(request)
    return store.get_result(result_id)


@router.get("/hamiltonians/{result_id}/terms")
def get_terms(result_id: str, request: Request, representation: str = "pauli") -> Dict[str, Any]:
    store, _ = _state(request)
    ham = _ham(store, result_id)
    if representation not in ("pauli", "fermionic"):
        raise ApiError("INVALID_REQUEST", "representation must be 'pauli' or 'fermionic'.", 400, field_path="representation")
    key = "pauliTerms" if representation == "pauli" else "fermionicTerms"
    terms = store.get_json(ham["artifacts"][key])
    return {"representation": representation, "total": len(terms), "terms": terms}


@router.get("/hamiltonians/{result_id}/export")
def export(result_id: str, request: Request, format: str = "json") -> Response:
    store, _ = _state(request)
    ham = _ham(store, result_id)
    stem = f"moleq-{ham['activeSpace']['label'].replace('(', '').replace(')', '').replace(',', '-')}-{result_id}"
    if format == "json":
        import json
        return Response(json.dumps(export_json(store, ham), indent=1, allow_nan=False), media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="{stem}.json"'})
    if format in ("fermionic-csv", "pauli-csv"):
        rep = format.split("-")[0]
        return PlainTextResponse(export_csv(store, ham, rep), media_type="text/csv",
                                 headers={"Content-Disposition": f'attachment; filename="{stem}-{rep}.csv"'})
    raise ApiError("INVALID_REQUEST", "format must be json, fermionic-csv or pauli-csv.", 400, field_path="format")


@router.post("/orbitals/field")
async def orbital_field(request: Request) -> Dict[str, Any]:
    store, _ = _state(request)
    body = await _json(request)
    _validate_def("orbitalsField", body)
    from starlette.concurrency import run_in_threadpool
    iso = body.get("isovalue")
    frac = body.get("enclosedFraction")
    return await run_in_threadpool(orbital_isosurface, store, body["scfResultId"], body["orbitalId"], None if iso is None else float(iso),
                                   float(body["spacing"]), None if frac is None else float(frac))


@router.post("/orbitals/localized")
async def orbital_localized(request: Request) -> Dict[str, Any]:
    store, _ = _state(request)
    body = await _json(request)
    _validate_def("orbitalsLocalized", body)
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(localized_orbitals, store, body["scfResultId"], body["representation"], float(body["enclosedFraction"]),
                                   float(body["spacing"]), bool(body["includeCore"]))


@router.post("/orbitals/heatmap")
async def orbital_heatmap_route(request: Request) -> Dict[str, Any]:
    store, _ = _state(request)
    body = await _json(request)
    _validate_def("orbitalsHeatmap", body)
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(orbital_heatmap, store, body["scfResultId"], float(body["spacing"]))


@router.post("/orbitals/density")
async def orbital_density_route(request: Request) -> Dict[str, Any]:
    store, _ = _state(request)
    body = await _json(request)
    _validate_def("orbitalsDensity", body)
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(orbital_density, store, body["scfResultId"], body["orbitalId"], float(body["spacing"]))


@router.post("/orbitals/samples")
async def orbital_point_samples(request: Request) -> Dict[str, Any]:
    store, _ = _state(request)
    body = await _json(request)
    _validate_def("orbitalsSamples", body)
    from starlette.concurrency import run_in_threadpool
    return await run_in_threadpool(orbital_samples, store, body["scfResultId"], body["orbitalId"], int(body["count"]), int(body["seed"]), float(body["spacing"]))


@router.post("/chemistry/complete-hydrogens")
async def hydrogens(request: Request) -> Dict[str, Any]:
    body = await _json(request)
    _validate_def("completeHydrogens", body)
    return complete_hydrogens(body["atoms"], body["bonds"], body.get("targetAtomIds"))


def _ham(store, rid: str) -> Dict[str, Any]:
    rec = store.get_result(rid)
    if rec.get("kind") != "hamiltonian":
        raise ApiError("NOT_FOUND", f"{rid} is not a Hamiltonian result.", 404)
    return rec


def _validate_def(defname: str, body: Any) -> None:
    from jsonschema import Draft202012Validator
    from ..contracts import _registry
    v = Draft202012Validator({"$ref": f"https://moleq.local/schemas/v1/sync-ops.schema.json#/$defs/{defname}"}, registry=_registry())
    err = next(iter(sorted(v.iter_errors(body), key=lambda e: list(e.absolute_path))), None)
    if err is not None:
        path = "/".join(str(x) for x in err.absolute_path) or "/"
        raise ApiError("INVALID_REQUEST", f"Request does not match schema v1 at {path}: {err.message}", field_path=path)


async def _json(request: Request) -> Any:
    raw = await request.body()
    if len(raw) > config.MAX_BODY_BYTES:
        raise ApiError("RESOURCE_LIMIT", "Request body too large.", 413)
    import json
    try:
        return json.loads(raw)
    except ValueError:
        raise ApiError("INVALID_REQUEST", "Body is not valid JSON.", 400)
