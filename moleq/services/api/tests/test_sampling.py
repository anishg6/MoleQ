"""orbitals.samples: |ψ|² point samples checked against analytic PySCF moments (oracle), plus determinism,
phase and validation. Moments are in bohr; sample positions are converted from Å with pyscf.data.nist.BOHR.

Tolerances: sample means within 5 standard errors + 0.01 bohr of ⟨r⟩; sample ⟨|r|²⟩ within 5 standard errors
+ 0.02 bohr² of ⟨r²⟩ + h²/4 (the variance added by the uniform in-cell jitter, h²/12 per axis). Both orbitals
tested are resolved by the 0.1 Å grid (tightest density Gaussian σ ≈ 0.27 bohr vs h = 0.19 bohr)."""
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pyscf.data.nist import BOHR

from conftest import METHOD, h2_snapshot, library_snapshot
from app.config import MAX_FIELD_POINTS
from app.contracts import validate
from app.electronic_structure.rhf import load_scf, run_rhf
from app.electronic_structure.sampling import orbital_samples, sampling_grid
from app.errors import ApiError
from app.main import create_app

H = 0.1  # Å


def scf(store, snapshot):
    return run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snapshot, "method": METHOD}, store)


@pytest.fixture(scope="module")
def ethene(tmp_path_factory):
    from app.artifacts.store import Store
    st = Store(tmp_path_factory.mktemp("eth"))
    return st, scf(st, library_snapshot("ethene"))


def analytic_moments(mol, c):
    """⟨r⟩ (bohr, origin 0) and ⟨r²⟩ (bohr²) of a normalized MO from PySCF one-electron integrals."""
    with mol.with_common_origin((0.0, 0.0, 0.0)):
        return np.einsum("i,xij,j->x", c, mol.intor("int1e_r"), c), float(c @ mol.intor("int1e_r2") @ c)


def pooled_samples(store, rec, idx, seeds=(1, 2)):
    """200 000 points from two independent seeded runs (100 000 is the per-request maximum)."""
    runs = [orbital_samples(store, rec["id"], f"{rec['id']}/mo{idx}", 100_000, s, H) for s in seeds]
    return runs[0], np.concatenate([np.array(r["points"]).reshape(-1, 3) for r in runs]) / BOHR


def check_moments(store, rec, idx):
    _, mol, C = load_scf(store, rec["id"])
    mean, msq = analytic_moments(mol, C[:, idx])
    res, pts = pooled_samples(store, rec, idx)
    n = len(pts)
    se_mean = pts.std(0, ddof=1) / np.sqrt(n)
    assert np.all(np.abs(pts.mean(0) - mean) < 5 * se_mean + 0.01), (pts.mean(0), mean, se_mean)
    r2 = (pts ** 2).sum(1)
    h_bohr = res["grid"]["spacing"] / BOHR
    assert abs(r2.mean() - (msq + h_bohr ** 2 / 4)) < 5 * r2.std(ddof=1) / np.sqrt(n) + 0.02, (r2.mean(), msq)
    assert abs(res["probabilityInBox"] - 1) < 2e-3
    return res, pts * BOHR


def test_h2_sigma_g_moments_and_single_phase(store):
    rec = scf(store, h2_snapshot())
    res, _ = check_moments(store, rec, 0)
    assert len(set(res["phase"])) == 1  # the bonding σg orbital has no node


def test_ethene_pi_homo_moments_and_phase_across_the_molecular_plane(ethene):
    store, rec = ethene
    res, pts = check_moments(store, rec, 7)  # 16 electrons: mo7 is the HOMO, the C=C π orbital
    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]])
    center = nuclei.mean(0)
    normal = np.linalg.svd(nuclei - center)[2][-1]
    d = (pts[: len(res["phase"])] - center) @ normal
    phase = np.array(res["phase"])
    away = np.abs(d) > 0.05
    assert away.mean() > 0.9
    agree = np.sign(d[away]) * phase[away]
    assert np.all(agree == agree[0])  # one sign above the plane, the other below
    assert 0.4 < (phase > 0).mean() < 0.6


def test_same_seed_same_points_and_other_seed_differs(ethene):
    store, rec = ethene
    oid = f"{rec['id']}/mo7"
    a = orbital_samples(store, rec["id"], oid, 500, 42, 0.15)
    b = orbital_samples(store, rec["id"], oid, 500, 42, 0.15)
    c = orbital_samples(store, rec["id"], oid, 500, 43, 0.15)
    assert a["points"] == b["points"] and a["phase"] == b["phase"]
    assert a["points"] != c["points"]
    assert len(a["points"]) == 3 * 500 and len(a["phase"]) == 500
    validate("orbital-samples", a, as_api_error=False)


@pytest.mark.parametrize("kwargs,field", [
    ({"count": 99}, "count"), ({"count": 100_001}, "count"), ({"seed": -1}, "seed"),
    ({"spacing": 0.01}, "spacing"), ({"orbital": "scf-other/mo1"}, "orbitalId"), ({"orbital": "mo999"}, "orbitalId"),
])
def test_invalid_requests_are_typed_errors(ethene, kwargs, field):
    store, rec = ethene
    orbital = kwargs.get("orbital", "mo1")
    oid = orbital if "/" in orbital else f"{rec['id']}/{orbital}"
    with pytest.raises(ApiError) as e:
        orbital_samples(store, rec["id"], oid, kwargs.get("count", 500), kwargs.get("seed", 0), kwargs.get("spacing", 0.15))
    assert e.value.code == "INVALID_REQUEST" and e.value.field_path == field


def test_grid_is_coarsened_to_the_limit_and_reports_the_spacing_used():
    nuclei = np.array([[0.0, 0.0, 0.0], [12.0, 9.0, 6.0]])
    h, shape, origin = sampling_grid(nuclei, 0.05)
    assert h > 0.05 and int(np.prod(shape)) <= MAX_FIELD_POINTS
    assert np.all(origin <= nuclei.min(0) - 3.5 + 1e-9) and np.all(origin + shape * h >= nuclei.max(0) + 3.5 - 1e-9)
    with pytest.raises(ApiError) as e:
        sampling_grid(np.array([[0.0, 0, 0], [500.0, 500, 500]]), 0.1)
    assert e.value.code == "RESOURCE_LIMIT"


def test_api_route_validates_request_and_response(tmp_path):
    with TestClient(create_app(tmp_path / "data")) as client:
        import time
        job = client.post("/api/v1/jobs", json={"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": h2_snapshot(), "method": METHOD,
                                                "resources": {"threads": 1, "memoryMiB": 512}}).json()
        t = time.time()
        while job["status"] in ("queued", "running"):
            assert time.time() - t < 60
            time.sleep(0.1)
            job = client.get(f"/api/v1/jobs/{job['id']}").json()
        rid = job["resultId"]
        body = {"schemaVersion": 1, "operation": "orbitals.samples", "scfResultId": rid, "orbitalId": f"{rid}/mo1", "count": 2000, "seed": 7, "spacing": 0.12}
        r = client.post("/api/v1/orbitals/samples", json=body)
        assert r.status_code == 200, r.json()
        res = r.json()
        validate("orbital-samples", res, as_api_error=False)
        assert res["count"] == 2000 and res["grid"]["spacing"] == pytest.approx(0.12) and set(res["phase"]) == {-1, 1}  # σu has a node
        bad = client.post("/api/v1/orbitals/samples", json={**body, "count": 10})
        assert bad.status_code == 422 and bad.json()["error"]["code"] == "INVALID_REQUEST"
