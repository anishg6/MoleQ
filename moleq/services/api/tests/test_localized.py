"""orbitals.localized (intrinsic bond orbitals) and enclosed-fraction isosurfaces.

Oracles and tolerances:
- IBOs are a unitary rotation of the occupied space: max |D_IBO − D_canonical| and max |LᵀSL − I| below 1e-10;
  localization gradient below 1e-6.
- Types follow textbook bonding for the curated hydrocarbons (counts of core, σ and π orbitals).
- Planar ethene: on random points, π orbitals change sign under reflection through the molecular plane and σ/core
  orbitals do not (|ψ(σr) ∓ ψ(r)| < 1e-5 · max|ψ|; the library coordinates are planar to ~1e-6 Å, so exact
  symmetry is not expected beyond ~1e-7). The π normal is parallel to the plane normal.
- Enclosed fraction: for H2 stretched to 8 Å (negligible overlap) the σg isovalue that encloses f of |ψ|² is
  φ(r_f)/√2, with r_f from a 1D radial integral of the STO-3G 1s contraction (scipy quad): agreement within 1%.
  The returned isovalue encloses f ± 0.01 on an independent finer, shifted grid.
- Meshes are closed (each edge shared by two faces), wound counter-clockwise outward (positive enclosed volume)
  and their normals point outward."""
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pyscf.data.nist import BOHR
from scipy.integrate import quad
from scipy.optimize import brentq

from conftest import METHOD, h2_snapshot, library_snapshot
from app.contracts import validate
from app.electronic_structure.field import evaluate_vectors, orbital_isosurface
from app.electronic_structure.localized import classify, localize, localized_orbitals
from app.electronic_structure.rhf import load_scf, run_rhf
from app.errors import ApiError
from app.main import create_app


def scf(store, snapshot):
    return run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snapshot, "method": METHOD}, store)


def analysed(store, rec):
    """The endpoint's analysis: localized orbitals with signs and display order fixed by classify."""
    _, mol, C = load_scf(store, rec["id"])
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    loc = localize(mol, C, occ, eps)
    info = classify(mol, loc, [n["atomId"] for n in rec["snapshot"]["nuclei"]])
    return mol, C, occ, loc, info


@pytest.fixture(scope="module")
def ethene(tmp_path_factory):
    from app.artifacts.store import Store
    st = Store(tmp_path_factory.mktemp("eth"))
    rec = scf(st, library_snapshot("ethene"))
    return st, rec, localized_orbitals(st, rec["id"], "bonds", 0.9, 0.12, True)


def test_ibos_are_a_unitary_rotation_of_the_occupied_orbitals(ethene):
    store, rec, res = ethene
    mol, C, occ, loc, _ = analysed(store, rec)
    S = mol.intor("int1e_ovlp")
    c_occ = C[:, occ > 0]
    assert np.abs(c_occ @ c_occ.T - loc.L @ loc.L.T).max() < 1e-10
    assert np.abs(loc.L.T @ S @ loc.L - np.eye(loc.L.shape[1])).max() < 1e-10
    # Every localized orbital is a combination of occupied canonical orbitals only (no virtual admixture).
    assert np.abs(C[:, occ == 0].T @ S @ loc.L).max() < 1e-10
    d = res["diagnostics"]
    assert d["densityResidual"] < 1e-10 and d["orthonormalityResidual"] < 1e-10 and d["iaoSpanResidual"] < 1e-10
    assert d["localizationGradient"] < 1e-6 and d["warnings"] == []
    validate("localized-orbitals", res, as_api_error=False)


@pytest.mark.parametrize("entry,counts,labels", [
    ("hydrogen", {"core": 0, "lone-pair": 0, "sigma": 1, "pi": 0}, {"σ H–H": 1}),
    ("methane", {"core": 1, "lone-pair": 0, "sigma": 4, "pi": 0}, {"σ C–H": 4}),
    ("ethane", {"core": 2, "lone-pair": 0, "sigma": 7, "pi": 0}, {"σ C–H": 6, "σ C–C": 1}),
    ("ethene", {"core": 2, "lone-pair": 0, "sigma": 5, "pi": 1}, {"σ C–H": 4, "σ C–C": 1, "π C–C": 1}),
    ("acetylene", {"core": 2, "lone-pair": 0, "sigma": 3, "pi": 2}, {"σ C–H": 2, "σ C–C": 1, "π C–C": 2}),
    ("benzene", {"core": 6, "lone-pair": 0, "sigma": 12, "pi": 3}, {"σ C–H": 6, "σ C–C": 6}),
])
def test_bond_types_follow_textbook_bonding(store, entry, counts, labels):
    rec = scf(store, library_snapshot(entry))
    res = localized_orbitals(store, rec["id"], "bonds", 0.9, 0.2, False)
    assert res["counts"] == counts
    assert res["nOccupied"] == rec["nElectrons"] // 2
    for label, n in labels.items():
        assert sum(o["label"] == label for o in res["orbitals"]) == n, [o["label"] for o in res["orbitals"]]
    for o in res["orbitals"]:
        assert (o["surfaces"] == []) == (o["type"] == "core")  # cores are drawn only on request


def test_singlet_carbene_has_a_lone_pair(store):
    from app.hashing import snapshot_hash
    nuclei = [{"atomId": "c1", "atomicNumber": 6, "cartPos": [0.0, 0.0, 0.0]}, {"atomId": "h1", "atomicNumber": 1, "cartPos": [0.0, 0.86, 0.55]},
              {"atomId": "h2", "atomicNumber": 1, "cartPos": [0.0, -0.86, 0.55]}]
    state = {"charge": 0, "multiplicity": 1}
    snap = {"moleculeId": "m", "moleculeRevision": 1, "conformerId": "c", "geometryUnit": "angstrom", "nuclei": nuclei, "electronicState": state,
            "inputHash": snapshot_hash(nuclei, state)}
    res = localized_orbitals(store, scf(store, snap)["id"], "bonds", 0.9, 0.2, False)
    assert res["counts"] == {"core": 1, "lone-pair": 1, "sigma": 2, "pi": 0}
    lp = next(o for o in res["orbitals"] if o["type"] == "lone-pair")
    assert lp["centers"] == ["c1"] and lp["centroid"][2] < -0.05  # points away from the two hydrogens


def test_reflection_symmetry_through_the_molecular_plane(ethene):
    store, rec, res = ethene
    mol, _, _, loc, _ = analysed(store, rec)
    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]])
    center = nuclei.mean(0)
    normal = np.linalg.svd(nuclei - center)[2][-1]
    assert np.abs((nuclei - center) @ normal).max() < 1e-3  # the curated ethene is planar
    pts = center + np.random.default_rng(3).normal(scale=1.5, size=(400, 3))
    mirror = pts - 2 * np.outer((pts - center) @ normal, normal)
    psi = mol.eval_gto("GTOval_sph", pts / BOHR) @ loc.L
    psi_m = mol.eval_gto("GTOval_sph", mirror / BOHR) @ loc.L
    for i, o in enumerate(res["orbitals"]):
        tol = 1e-5 * np.abs(psi[:, i]).max()
        if o["type"] == "pi":
            assert np.abs(psi_m[:, i] + psi[:, i]).max() < tol
            assert abs(np.dot(o["planeNormal"], normal)) > 0.999
        else:
            assert np.abs(psi_m[:, i] - psi[:, i]).max() < tol


def test_sign_conventions(ethene):
    store, rec, res = ethene
    mol, _, _, loc, info = analysed(store, rec)
    pos = {n["atomId"]: np.array(n["cartPos"]) for n in rec["snapshot"]["nuclei"]}
    at = lambda i, p: float((mol.eval_gto("GTOval_sph", np.asarray(p)[None, :] / BOHR) @ loc.L[:, i])[0])
    for i, o in enumerate(info):
        if o["type"] == "core":
            assert at(i, pos[o["centers"][0]]) > 0
        elif o["type"] == "sigma":
            assert at(i, (pos[o["centers"][0]] + pos[o["centers"][1]]) / 2) > 0
        elif o["type"] == "pi":
            n = np.array(o["planeNormal"])
            mid = (pos[o["centers"][0]] + pos[o["centers"][1]]) / 2
            assert at(i, mid + 0.7 * n) > 0 > at(i, mid - 0.7 * n)
            assert n[2] > 0 or (abs(n[2]) <= 1e-6 and n[1] > 0) or (abs(n[2]) <= 1e-6 and abs(n[1]) <= 1e-6 and n[0] > 0)


def test_hybrids_point_along_their_bonds(store):
    rec = scf(store, library_snapshot("ethene"))
    res = localized_orbitals(store, rec["id"], "hybrids", 0.9, 0.2, False)
    _, mol, _ = load_scf(store, rec["id"])
    pos = {n["atomId"]: np.array(n["cartPos"]) for n in rec["snapshot"]["nuclei"]}
    z = {n["atomId"]: n["atomicNumber"] for n in rec["snapshot"]["nuclei"]}
    for o in res["orbitals"]:
        if o["type"] == "core":
            continue
        assert len(o["surfaces"]) == len(o["hybrids"]) == len(o["centers"]) == 2
        assert abs(sum(h["weight"] for h in o["hybrids"]) - o["twoCenterFraction"]) < 1e-9
        for h in o["hybrids"]:
            assert abs(h["sCharacter"] + h["pCharacter"] - 1) < 1e-9
            if z[h["atomId"]] == 1:
                assert h["label"] == "s"
            elif o["type"] == "pi":
                assert h["label"] == "p"
            else:
                n = h["pCharacter"] / h["sCharacter"]
                assert (1.3 < n < 2.2) if o["label"] == "σ C–C" else (2.0 < n < 3.2)
    # The surfaces split the bond: each hybrid's positive lobe lies on its own atom's side of the bond midpoint.
    for o in res["orbitals"]:
        if o["type"] != "sigma":
            continue
        a, b = (pos[x] for x in o["centers"])
        for s in o["surfaces"]:
            own = pos[s["atomId"]]
            other = b if own is a else a
            v = np.array(s["positive"]["vertices"]).reshape(-1, 3).mean(0)
            assert np.dot(v - (a + b) / 2, own - other) > 0


def stretched_h2_isovalue(mol, f):
    """|ψ| on the surface enclosing f of |ψ|² for σg = (φ_A + φ_B)/√2 with non-overlapping 1s functions."""
    shell = mol._basis["H"][0]
    al = np.array([p[0] for p in shell[1:]])
    d = np.array([p[1] for p in shell[1:]])
    phi = lambda r: float(np.sum(d * (2 * al / np.pi) ** 0.75 * np.exp(-al * r * r)))
    norm = 4 * np.pi * quad(lambda r: phi(r) ** 2 * r * r, 0, 40)[0]
    prob = lambda R: 4 * np.pi * quad(lambda r: phi(r) ** 2 * r * r, 0, R)[0] / norm
    rf = brentq(lambda R: prob(R) - f, 1e-3, 30)
    return phi(rf) / np.sqrt(norm) / np.sqrt(2)


@pytest.mark.parametrize("f", [0.5, 0.9])
def test_enclosed_fraction_matches_the_analytic_stretched_h2_value(store, f):
    rec = scf(store, h2_snapshot(8.0))
    _, mol, _ = load_scf(store, rec["id"])
    exact = stretched_h2_isovalue(mol, f)
    canonical = orbital_isosurface(store, rec["id"], f"{rec['id']}/mo0", None, 0.1, f)
    assert abs(canonical["isovalue"] - exact) / exact < 0.01, (canonical["isovalue"], exact)
    loc = localized_orbitals(store, rec["id"], "bonds", f, 0.1, False)
    (o,) = loc["orbitals"]
    assert o["label"] == "σ H–H"
    assert abs(o["surfaces"][0]["isovalue"] - exact) / exact < 0.01


def test_isovalue_encloses_the_fraction_on_an_independent_grid(ethene):
    store, rec, res = ethene
    mol, _, _, loc, _ = analysed(store, rec)
    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]])
    h = 0.07
    lo = nuclei.min(0) - 3.2 + h / 3  # shifted against the service grid
    shape = np.ceil((nuclei.max(0) - nuclei.min(0) + 6.4) / h).astype(int)
    for o in res["orbitals"]:
        if o["type"] == "core":
            continue
        psi = evaluate_vectors(mol, loc.L[:, [o["index"]]], lo, shape, h)[0]
        c = o["surfaces"][0]["isovalue"]
        inside = float((psi[np.abs(psi) >= c] ** 2).sum() * (h / BOHR) ** 3)
        assert abs(inside - 0.9) < 0.01, (o["label"], inside)
    core = next(o for o in res["orbitals"] if o["type"] == "core")
    assert core["surfaces"][0]["refined"] and abs(core["surfaces"][0]["enclosedFraction"] - 0.9) < 0.005


def edges_closed_and_outward(mesh):
    v = np.array(mesh["vertices"]).reshape(-1, 3)
    f = np.array(mesh["faces"]).reshape(-1, 3)
    n = np.array(mesh["normals"]).reshape(-1, 3)
    e = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    _, counts = np.unique(e, axis=0, return_counts=True)
    volume = np.einsum("ij,ij->i", v[f[:, 0]], np.cross(v[f[:, 1]], v[f[:, 2]])).sum() / 6
    outward = np.mean(np.einsum("ij,ij->i", n, v - v.mean(0)) > 0)
    return bool(np.all(counts == 2)), float(volume), float(outward)


def test_meshes_are_closed_counter_clockwise_and_lit_from_outside(ethene):
    _, _, res = ethene
    pi = next(o for o in res["orbitals"] if o["type"] == "pi")
    for lobe in ("positive", "negative"):
        closed, volume, outward = edges_closed_and_outward(pi["surfaces"][0][lobe])
        assert closed and volume > 0.5 and outward > 0.95, (lobe, closed, volume, outward)


def test_canonical_field_by_enclosed_fraction(ethene):
    store, rec, res = ethene
    homo = orbital_isosurface(store, rec["id"], f"{rec['id']}/mo{rec['homoIndex']}", None, 0.12, 0.9)
    pi = next(o for o in res["orbitals"] if o["type"] == "pi")
    # Ethene's HOMO is its only π orbital, so it equals the π IBO up to sign: same 90% isovalue.
    assert abs(homo["isovalue"] - pi["surfaces"][0]["isovalue"]) < 1e-3
    assert homo["isovalueMethod"] == "enclosed-fraction" and abs(homo["enclosedFractionAchieved"] - 0.9) < 1e-3 and not homo["refined"]
    core = orbital_isosurface(store, rec["id"], f"{rec['id']}/mo0", None, 0.15, 0.9)
    assert core["refined"] and abs(core["enclosedFractionAchieved"] - 0.9) < 0.005  # 0.15 Å cannot resolve the 1s cusp
    fixed = orbital_isosurface(store, rec["id"], f"{rec['id']}/mo{rec['homoIndex']}", 0.05, 0.12)
    assert fixed["isovalueMethod"] == "fixed" and fixed["isovalue"] == 0.05 and 0.85 < fixed["enclosedFractionAchieved"] < 0.92
    with pytest.raises(ApiError):
        orbital_isosurface(store, rec["id"], f"{rec['id']}/mo0", 0.05, 0.12, 0.9)


def test_invalid_requests_are_typed(ethene):
    store, rec, _ = ethene
    for args in [("ring", 0.9, 0.12, False), ("bonds", 0.99, 0.12, False), ("bonds", 0.9, 0.01, False)]:
        with pytest.raises(ApiError) as e:
            localized_orbitals(store, rec["id"], *args)
        assert e.value.code == "INVALID_REQUEST"
    with pytest.raises(ApiError) as e:
        localized_orbitals(store, "scf-unknown", "bonds", 0.9, 0.12, False)
    assert e.value.code == "NOT_FOUND"


def test_api_routes_validate_requests_and_responses(tmp_path):
    with TestClient(create_app(tmp_path / "data")) as client:
        job = client.post("/api/v1/jobs", json={"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": library_snapshot("ethene"), "method": METHOD,
                                                "resources": {"threads": 1, "memoryMiB": 512}}).json()
        t = time.time()
        while job["status"] in ("queued", "running"):
            assert time.time() - t < 60
            time.sleep(0.1)
            job = client.get(f"/api/v1/jobs/{job['id']}").json()
        rid = job["resultId"]
        body = {"schemaVersion": 1, "operation": "orbitals.localized", "scfResultId": rid, "representation": "hybrids",
                "enclosedFraction": 0.8, "spacing": 0.15, "includeCore": False}
        r = client.post("/api/v1/orbitals/localized", json=body)
        assert r.status_code == 200, r.json()
        res = r.json()
        validate("localized-orbitals", res, as_api_error=False)
        assert res["counts"]["pi"] == 1 and all(len(o["surfaces"]) == len(o["centers"]) for o in res["orbitals"] if o["type"] != "core")
        assert client.post("/api/v1/orbitals/localized", json={**body, "representation": "lobes"}).json()["error"]["code"] == "INVALID_REQUEST"
        field = {"schemaVersion": 1, "operation": "orbitals.field", "scfResultId": rid, "orbitalId": f"{rid}/mo7", "spacing": 0.15}
        assert client.post("/api/v1/orbitals/field", json={**field, "enclosedFraction": 0.9}).json()["isovalueMethod"] == "enclosed-fraction"
        assert client.post("/api/v1/orbitals/field", json={**field, "isovalue": 0.05}).json()["isovalueMethod"] == "fixed"
        both = client.post("/api/v1/orbitals/field", json={**field, "isovalue": 0.05, "enclosedFraction": 0.9})
        assert both.status_code == 422 and both.json()["error"]["code"] == "INVALID_REQUEST"
        assert client.post("/api/v1/orbitals/field", json=field).status_code == 422
