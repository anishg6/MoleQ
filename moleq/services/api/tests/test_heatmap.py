"""orbitals.heatmap and orbitals.density: volume data for the Orbitals view.

Oracles and tolerances
- Encoding: decode(encode(x)) is within half a code step (relative 10^(5/508) − 1 ≈ 2.3 %) for 1e-4 ≤ x ≤ 10;
  0 below 1e-4; 255 above 10.
- Layout and density: twice the decoded channel sum at a voxel (i, j, k) equals the RHF electron density
  ρ(r) = Σ_μν D_μν φ_μ φ_ν (PySCF eval_rho with D = 2 C_occ C_occᵀ, not the localized orbitals) at
  r = origin + h·(i, j, k), within the encoding error: relative 2.4 % plus 4 × 2e-4 for the channels' floors.
  Voxels are read independently of the service's own point generator (x-fastest: i + nx·(j + ny·k)).
- Per-orbital volumes: their codes reproduce |ψ_i|² of the localized orbitals at random voxels (same tolerance), every
  voxel outside an orbital's stored box is below the floor, and the decoded orbital volumes of one type sum to that
  channel within the encoding error.
- Normalization: valence orbitals hold ∫|ψ|² = 1 ± 0.02 on the grid; channel integrals equal their orbital counts
  (σ, π, n) within 0.02 per orbital; reported probabilities above each level decrease monotonically.
- Probability above a level agrees with an independent float computation on the same grid, bracketed by the
  thresholds one code step either side.
- Compositions: Σ_t w_t = 1 within 1e-10 for every canonical orbital; ethene HOMO π and LUMO π* (w > 0.99); water
  HOMO n (the 1b1 p lone pair, w > 0.99) and LUMO σ*.
- The vectorized IBO sweep reproduces PySCF's lo.ibo.ibo on virtual spaces within 1e-8.
- orbitals.density: the ψ ≥ 0 and ψ < 0 channels are disjoint; for ethene's π HOMO (antisymmetric under the
  molecular-plane reflection) each sign holds half of the probability within 0.01.
- Responses validate against orbital-heatmap / orbital-density schemas; routes reject invalid requests.
"""
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pyscf import lo
from pyscf.data.nist import BOHR
from pyscf.dft import numint

from conftest import METHOD, REPO, library_snapshot
from app.contracts import validate
from app.electronic_structure import heatmap as hm
from app.electronic_structure.heatmap import decode, decode_volume, encode, orbital_density, orbital_heatmap
from app.electronic_structure.localized import IAO_REFERENCE, classify, ibo_sweeps, localize
from app.electronic_structure.rhf import load_scf, run_rhf
from app.errors import ApiError
from app.main import create_app
from test_elements import CCCBDB_HF_STO3G, snapshot

STEP = 10 ** ((hm.LOG10_MAX - hm.LOG10_MIN) / 254) - 1  # relative size of one code step
TOL = 0.5 * STEP + 1e-3


def scf(store, snap):
    return run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snap, "method": METHOD}, store)


@pytest.fixture(scope="module")
def ethene(tmp_path_factory):
    from app.artifacts.store import Store
    st = Store(tmp_path_factory.mktemp("heat"))
    rec = scf(st, library_snapshot("ethene"))
    return st, rec, orbital_heatmap(st, rec["id"], 0.15)


def full_volume(entry, grid, channels):
    """Decoded codes of a stored box placed into the whole grid: [nz, ny, nx(, c)]."""
    nx, ny, nz = grid["shape"]
    out = np.zeros((nz, ny, nx, channels) if channels > 1 else (nz, ny, nx), dtype=np.uint8)
    if entry["shape"] != [0, 0, 0]:
        ox, oy, oz = entry["offset"]
        sx, sy, sz = entry["shape"]
        out[oz:oz + sz, oy:oy + sy, ox:ox + sx] = decode_volume(entry["data"], entry["shape"], channels)
    return out


def test_encoding_round_trip():
    x = np.logspace(-4, 1, 2001)
    back = decode(encode(x))
    assert np.all(np.abs(back / x - 1) <= 0.5 * STEP + 1e-12)
    assert encode(np.array([0.0, 9.99e-5, 1e-4, 10.0, 1e4])).tolist() == [0, 0, 1, 255, 255]
    for lv in hm.LEVELS:
        c = hm.level_code(lv)
        assert decode(np.array([c]))[0] >= 10 ** lv * (1 - 1e-12) and (c == 1 or decode(np.array([c - 1]))[0] < 10 ** lv)


def test_channels_reproduce_the_rhf_density(ethene):
    store, rec, res = ethene
    _, mol, C = load_scf(store, rec["id"])
    g = res["grid"]
    codes = full_volume(res["volume"], g, 4)
    vol = decode(codes)
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    dm = 2 * C[:, occ > 0] @ C[:, occ > 0].T
    rng = np.random.default_rng(5)
    nx, ny, nz = g["shape"]
    ijk = np.stack([rng.integers(0, n, 3000) for n in (nx, ny, nz)], axis=1)
    # Add the voxels around every nucleus, where the density is largest.
    origin, h = np.array(g["origin"]), g["spacing"]
    for n in rec["snapshot"]["nuclei"]:
        c = np.rint((np.array(n["cartPos"]) - origin) / h).astype(int)
        ijk = np.vstack([ijk, c + np.array([[a, b, d] for a in (-2, 0, 2) for b in (-2, 0, 2) for d in (-2, 0, 2)])])
    pts = origin + h * ijk
    rho = numint.eval_rho(mol, mol.eval_gto("GTOval_sph", pts / BOHR), dm)
    got = 2 * vol[ijk[:, 2], ijk[:, 1], ijk[:, 0]].sum(axis=1)
    saturated = (codes[ijk[:, 2], ijk[:, 1], ijk[:, 0]] == 255).any(axis=1)  # a channel above 10 bohr^-3 is stored as 10
    err = np.abs(got - rho) - (TOL * rho + 8e-4)
    assert err[~saturated].max() <= 0, float(err[~saturated].max())
    assert np.all(rho[saturated] >= got[saturated] * (1 - TOL))
    assert rho[~saturated].max() > 1.0  # the comparison includes high densities near nuclei


def test_orbital_volumes_boxes_and_normalization(ethene):
    store, rec, res = ethene
    _, mol, C = load_scf(store, rec["id"])
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    loc = localize(mol, C, occ, eps)
    info = classify(mol, loc, [n["atomId"] for n in rec["snapshot"]["nuclei"]])
    assert [o["label"] for o in info] == [o["label"] for o in res["orbitals"]]
    g = res["grid"]
    nx, ny, nz = g["shape"]
    rng = np.random.default_rng(11)
    sums = np.zeros((4, nz, ny, nx))
    for o in res["orbitals"]:
        codes = full_volume(o["volume"], g, 1)
        ox, oy, oz = o["volume"]["offset"]
        sx, sy, sz = o["volume"]["shape"]
        inside = np.zeros_like(codes, dtype=bool)
        inside[oz:oz + sz, oy:oy + sy, ox:ox + sx] = True
        assert not codes[~inside].any()
        # The stored codes are |ψ_i|² of this localized orbital (independent evaluation at random voxels in its box).
        ijk = np.stack([rng.integers(o0, o0 + s, 400) for o0, s in zip((ox, oy, oz), (sx, sy, sz))], axis=1)
        pts = np.array(g["origin"]) + g["spacing"] * ijk
        psi2 = (mol.eval_gto("GTOval_sph", pts / BOHR) @ loc.L[:, o["index"]]) ** 2
        raw = codes[ijk[:, 2], ijk[:, 1], ijk[:, 0]]
        got = decode(raw)
        ok = ((psi2 < 1e-4) & (raw == 0)) | ((raw == 255) & (psi2 >= 10 * (1 - TOL))) | (np.abs(got - psi2) <= TOL * psi2)
        assert ok.all(), o["label"]
        sums[o["channel"]] += decode(codes)
        p = o["probabilityAbove"]
        assert all(a >= b - 1e-12 for a, b in zip(p, p[1:])) and p[0] <= o["probabilityInBox"] + 1e-12
        if o["type"] != "core":
            assert abs(o["probabilityInBox"] - 1) < 0.02, o
    channels = decode(full_volume(res["volume"], g, 4))
    for k in range(4):
        ch = channels[..., k]
        # Summing decoded orbitals loses each orbital's sub-floor part (< 1e-4 each).
        n = max(res["channels"][k]["count"], 1)
        assert np.all(np.abs(sums[k] - ch) <= 2 * TOL * ch + n * 1e-4 + 1e-12), res["channels"][k]["type"]
    for c in res["channels"]:
        if c["type"] != "core":
            assert abs(c["integral"] - c["count"]) <= 0.02 * max(c["count"], 1)


def test_probability_above_level_matches_float_computation(ethene):
    store, rec, res = ethene
    _, mol, C = load_scf(store, rec["id"])
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    loc = localize(mol, C, occ, eps)
    classify(mol, loc, [n["atomId"] for n in rec["snapshot"]["nuclei"]])
    g = res["grid"]
    nx, ny, nz = g["shape"]
    k = np.arange(nx * ny * nz)
    pts = np.array(g["origin"]) + g["spacing"] * np.stack([k % nx, (k // nx) % ny, k // (nx * ny)], axis=1)
    dv = (g["spacing"] / BOHR) ** 3
    pi = next(o for o in res["orbitals"] if o["type"] == "pi")
    d = np.concatenate([(mol.eval_gto("GTOval_sph", pts[s:s + 50000] / BOHR) @ loc.L[:, pi["index"]]) ** 2 for s in range(0, len(pts), 50000)])
    for j, lv in enumerate(res["levels"]):
        hi = float(d[d >= 10 ** lv * (1 + STEP)].sum() * dv)
        lo_ = float(d[d >= 10 ** lv / (1 + STEP)].sum() * dv)
        assert hi - 1e-9 <= pi["probabilityAbove"][j] <= lo_ + 1e-9, (lv, hi, pi["probabilityAbove"][j], lo_)


def test_canonical_compositions(ethene, store):
    _, rec, res = ethene
    for c in res["canonical"]:
        assert abs(sum(x["weight"] for x in c["composition"]) - 1) < 0.01 * len(c["composition"]) + 1e-9
    assert res["diagnostics"]["compositionResidual"] < 1e-10
    homo, lumo = res["canonical"][rec["homoIndex"]], res["canonical"][rec["lumoIndex"]]
    assert homo["label"] == "π" and homo["composition"][0]["weight"] > 0.99
    assert lumo["label"] == "π*" and lumo["composition"][0]["type"] == "pi-star" and lumo["composition"][0]["weight"] > 0.99
    water = scf(store, snapshot(CCCBDB_HF_STO3G["H2O"][0]))
    wres = orbital_heatmap(store, water["id"], 0.2)
    assert wres["canonical"][water["homoIndex"]]["label"] == "n" and wres["canonical"][water["homoIndex"]]["composition"][0]["weight"] > 0.99
    assert wres["canonical"][water["lumoIndex"]]["label"] == "σ*"
    assert wres["counts"] == {"core": 1, "sigma": 2, "pi": 0, "lone-pair": 2}
    assert wres["virtualTypes"]["available"] and wres["virtualTypes"]["counts"]["sigma-star"] == 2


@pytest.mark.parametrize("entry", ["ethene", "benzene"])
def test_vectorized_ibo_matches_pyscf_on_the_virtual_space(store, entry):
    rec = scf(store, library_snapshot(entry))
    _, mol, C = load_scf(store, rec["id"])
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    loc = localize(mol, C, occ, eps)
    S = mol.intor_symmetric("int1e_ovlp")
    c_vir = C[:, occ == 0]
    ref = lo.ibo.ibo(mol, c_vir, iaos=loc.iao, exponent=4, grad_tol=1e-8, max_iter=300, minao=IAO_REFERENCE, verbose=0)
    starts = np.array([int(np.nonzero(loc.atom_of == a)[0][0]) for a in range(mol.natm)])
    mine = loc.iao @ ibo_sweeps(loc.iao.T @ S @ c_vir, starts)
    assert np.abs(ref - mine).max() < 1e-8


def test_canonical_density_splits_the_sign(ethene):
    store, rec, _ = ethene
    res = orbital_density(store, rec["id"], f"{rec['id']}/mo{rec['homoIndex']}", 0.15)
    validate("orbital-density", res, as_api_error=False)
    vol = full_volume(res["volume"], res["grid"], 2)
    assert not (vol[..., 0].astype(bool) & vol[..., 1].astype(bool)).any()
    dv = (res["grid"]["spacing"] / BOHR) ** 3
    pos, neg = decode(vol[..., 0]).sum() * dv, decode(vol[..., 1]).sum() * dv
    assert abs(pos - 0.5) < 0.01 and abs(neg - 0.5) < 0.01, (pos, neg)
    assert abs(res["probabilityInBox"] - 1) < 0.01


def test_contract_cache_and_errors(ethene):
    store, rec, res = ethene
    validate("orbital-heatmap", res, as_api_error=False)
    assert orbital_heatmap(store, rec["id"], 0.15) is res  # cached by result and spacing
    assert res["counts"] == {"core": 2, "sigma": 5, "pi": 1, "lone-pair": 0}
    assert res["channels"][1]["count"] == 1 and res["volume"]["channels"] == ["sigma", "pi", "lone-pair", "core"]
    with pytest.raises(ApiError) as e:
        orbital_heatmap(store, rec["id"], 0.05)
    assert e.value.code == "INVALID_REQUEST"
    with pytest.raises(ApiError) as e:
        orbital_density(store, rec["id"], "scf-other/mo1", 0.15)
    assert e.value.code == "INVALID_REQUEST"


def test_routes(tmp_path):
    with TestClient(create_app(tmp_path / "data")) as client:
        job = client.post("/api/v1/jobs", json={"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snapshot(CCCBDB_HF_STO3G["HCl"][0]),
                                                "method": METHOD, "resources": {"threads": 1, "memoryMiB": 512}}).json()
        import time
        t = time.time()
        while job["status"] in ("queued", "running"):
            assert time.time() - t < 60
            time.sleep(0.1)
            job = client.get(f"/api/v1/jobs/{job['id']}").json()
        assert job["status"] == "succeeded", job
        rid = job["resultId"]
        r = client.post("/api/v1/orbitals/heatmap", json={"schemaVersion": 1, "operation": "orbitals.heatmap", "scfResultId": rid, "spacing": 0.2})
        assert r.status_code == 200, r.json()
        res = r.json()
        validate("orbital-heatmap", res, as_api_error=False)
        assert res["counts"] == {"core": 5, "sigma": 1, "pi": 0, "lone-pair": 3}
        bad = client.post("/api/v1/orbitals/heatmap", json={"schemaVersion": 1, "operation": "orbitals.heatmap", "scfResultId": rid, "spacing": 2})
        assert bad.status_code == 422 and bad.json()["error"]["code"] == "INVALID_REQUEST"
        d = client.post("/api/v1/orbitals/density", json={"schemaVersion": 1, "operation": "orbitals.density", "scfResultId": rid,
                                                          "orbitalId": f"{rid}/mo8", "spacing": 0.2})
        assert d.status_code == 200, d.json()
        validate("orbital-density", d.json(), as_api_error=False)
        assert client.post("/api/v1/orbitals/density", json={"schemaVersion": 1, "operation": "orbitals.density", "scfResultId": rid,
                                                             "spacing": 0.2}).status_code == 422


def test_shared_response_fixtures_match_the_service(store):
    """The H2 responses that the TypeScript contract tests validate are this service's output (same schema, same data)."""
    import json
    from app.hashing import snapshot_hash
    responses = REPO / "packages" / "compute-spec" / "examples" / "responses"
    heat = json.loads((responses / "orbital-heatmap-h2.json").read_text())
    dens = json.loads((responses / "orbital-density-h2.json").read_text())
    validate("orbital-heatmap", heat, as_api_error=False)
    validate("orbital-density", dens, as_api_error=False)
    nuclei = [{"atomId": "h1", "atomicNumber": 1, "cartPos": [0.0, 0.0, 0.0]}, {"atomId": "h2", "atomicNumber": 1, "cartPos": [0.0, 0.0, 0.74]}]
    state = {"charge": 0, "multiplicity": 1}
    snap = {"moleculeId": "mol-h2", "moleculeRevision": 1, "conformerId": "conf-1", "geometryUnit": "angstrom", "nuclei": nuclei,
            "electronicState": state, "inputHash": snapshot_hash(nuclei, state)}
    rec = run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snap, "method": METHOD}, store)
    assert rec["id"] == heat["scfResultId"] == dens["scfResultId"]
    now = orbital_heatmap(store, rec["id"], 0.4)
    for key in ("counts", "grid", "levels", "encoding", "nOccupied"):
        assert now[key] == heat[key], key
    assert [c["label"] for c in now["canonical"]] == [c["label"] for c in heat["canonical"]] == ["σ", "σ*"]
    assert now["volume"]["offset"] == heat["volume"]["offset"] and now["volume"]["shape"] == heat["volume"]["shape"]
    # Stored bytes may differ by one code step across BLAS builds; compare decoded values within one step.
    a = decode_volume(now["volume"]["data"], now["volume"]["shape"], 4).astype(int)
    b = decode_volume(heat["volume"]["data"], heat["volume"]["shape"], 4).astype(int)
    assert np.abs(a - b).max() <= 1
    d = orbital_density(store, rec["id"], dens["orbitalId"], 0.4)
    assert d["volume"]["shape"] == dens["volume"]["shape"] and abs(d["probabilityInBox"] - dens["probabilityInBox"]) < 1e-6
