"""Live API integration: real routes, real worker processes, real PySCF/RDKit (no mocks)."""
import time

import pytest
from fastapi.testclient import TestClient

from conftest import METHOD, h2_snapshot, library_snapshot
from app.contracts import validate
from app.main import create_app


@pytest.fixture()
def client(tmp_path):
    with TestClient(create_app(tmp_path / "data")) as c:
        yield c


def wait(client, job, timeout=120):
    t = time.time()
    while job["status"] in ("queued", "running", "cancelling"):
        assert time.time() - t < timeout, job
        time.sleep(0.2)
        job = client.get(f"/api/v1/jobs/{job['id']}").json()
    validate("job", job, as_api_error=False)
    return job


def scf_job(snapshot):
    return {"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snapshot, "method": METHOD, "resources": {"threads": 1, "memoryMiB": 512}}


def test_health_and_capabilities(client):
    assert client.get("/api/v1/health").json()["status"] == "ok"
    caps = client.get("/api/v1/capabilities").json()
    assert caps["elements"] == [1, 6, 7, 8, 9, 15, 16, 17, 35, 53] and caps["methods"][0]["bases"] == ["sto-3g"]


def test_full_ethene_workflow_with_contract_validation(client):
    job = client.post("/api/v1/jobs", json=scf_job(library_snapshot("ethene"))).json()
    validate("job", job, as_api_error=False)
    job = wait(client, job)
    assert job["status"] == "succeeded", job
    scf = client.get(f"/api/v1/results/{job['resultId']}").json()
    validate("scf-result", scf, as_api_error=False)
    ids = lambda xs: [f"{scf['id']}/mo{i}" for i in xs]
    req = {"schemaVersion": 1, "operation": "hamiltonian.generate", "scfResultId": scf["id"],
           "activeSpace": {"activeOrbitalIds": ids([6, 7, 8, 9]), "frozenOccupiedIds": ids(range(6)), "excludedVirtualIds": ids(range(10, 14))},
           "conventionVersion": "moleq-hamiltonian-v1", "mapping": "jordan-wigner", "coefficientThreshold": 1e-12}
    hjob = wait(client, client.post("/api/v1/jobs", json=req).json())
    assert hjob["status"] == "succeeded", hjob
    ham = client.get(f"/api/v1/results/{hjob['resultId']}").json()
    validate("hamiltonian-result", ham, as_api_error=False)
    assert ham["diagnostics"]["validation"] == "passed"
    terms = client.get(f"/api/v1/hamiltonians/{ham['id']}/terms?representation=pauli").json()
    assert terms["total"] == ham["pauli"]["termCount"]
    exp = client.get(f"/api/v1/hamiltonians/{ham['id']}/export?format=json")
    assert exp.status_code == 200 and "attachment" in exp.headers["content-disposition"]
    assert exp.json()["format"] == "moleq-hamiltonian"
    assert client.get(f"/api/v1/hamiltonians/{ham['id']}/export?format=pauli-csv").text.startswith("representation,operator")
    # identical resubmission reuses the stored result
    again = client.post("/api/v1/jobs", json=req).json()
    assert again["status"] == "succeeded" and again["resultId"] == ham["id"]
    # orbital isosurface from real coefficients
    f = client.post("/api/v1/orbitals/field", json={"schemaVersion": 1, "operation": "orbitals.field", "scfResultId": scf["id"], "orbitalId": f"{scf['id']}/mo7", "isovalue": 0.05, "spacing": 0.2}).json()
    assert len(f["positive"]["faces"]) > 0 and len(f["negative"]["faces"]) > 0
    assert 0.95 < f["normInBox"] < 1.01


@pytest.mark.parametrize("mutate,code", [
    (lambda s: s.update(inputHash="0" * 64), "INVALID_REQUEST"),
    (lambda s: s["electronicState"].update(charge=1), "INVALID_REQUEST"),  # hash no longer matches
])
def test_tampered_snapshots_rejected(client, mutate, code):
    snap = h2_snapshot()
    mutate(snap)
    r = client.post("/api/v1/jobs", json=scf_job(snap))
    assert r.status_code == 422 and r.json()["error"]["code"] == code


def test_invalid_states_and_elements_rejected_before_compute(client):
    r = client.post("/api/v1/jobs", json=scf_job(library_snapshot("methane", charge=1)))
    assert r.status_code == 422 and r.json()["error"]["code"] == "INVALID_ELECTRON_STATE"
    from app.hashing import snapshot_hash
    nuclei = [{"atomId": "a1", "atomicNumber": 14, "cartPos": [0, 0, 0]}, {"atomId": "a2", "atomicNumber": 1, "cartPos": [0, 0, 1.5]}]
    st = {"charge": 1, "multiplicity": 1}
    snap = {**h2_snapshot(), "nuclei": nuclei, "electronicState": st, "inputHash": snapshot_hash(nuclei, st)}
    r = client.post("/api/v1/jobs", json=scf_job(snap))
    err = r.json()["error"]
    assert err["code"] == "UNSUPPORTED_ELEMENT" and "supported: H, C, N, O, F, P, S, Cl, Br, I" in err["message"]  # Si is not in the editor set
    r = client.post("/api/v1/jobs", json={"schemaVersion": 1, "operation": "orbitals.generate"})
    assert r.json()["error"]["code"] == "INVALID_REQUEST"
    r = client.post("/api/v1/jobs", content=b"not json", headers={"content-type": "application/json"})
    assert r.json()["error"]["code"] == "INVALID_REQUEST"


def test_cancel_running_job_publishes_nothing(client):
    job = client.post("/api/v1/jobs", json=scf_job(library_snapshot("benzene"))).json()
    client.post(f"/api/v1/jobs/{job['id']}/cancel")
    job = wait(client, client.get(f"/api/v1/jobs/{job['id']}").json())
    assert job["status"] == "cancelled" and "resultId" not in job and job["error"]["code"] == "CANCELLED"


def test_unknown_ids_and_path_traversal(client):
    assert client.get("/api/v1/results/../../etc/passwd").status_code in (404, 422)
    assert client.get("/api/v1/results/scf-..%2F..%2Fx").status_code == 404
    assert client.get("/api/v1/results/scf-zz").json()["error"]["code"] == "NOT_FOUND"
    assert client.get("/api/v1/jobs/nope").status_code == 404


def test_untrusted_host_and_origin(client):
    assert client.get("/api/v1/health", headers={"host": "evil.example"}).status_code == 400
    r = client.get("/api/v1/health", headers={"origin": "http://evil.example"})
    assert "access-control-allow-origin" not in r.headers


def test_complete_hydrogens_proposals(client):
    body = {"schemaVersion": 1, "operation": "chemistry.completeHydrogens", "geometryUnit": "angstrom",
            "atoms": [{"id": "a1", "atomicNumber": 6, "position": [0, 0, 0]}, {"id": "a2", "atomicNumber": 6, "position": [1.34, 0, 0]}],
            "bonds": [{"id": "b3", "atomA": "a1", "atomB": "a2", "order": "double"}]}
    r = client.post("/api/v1/chemistry/complete-hydrogens", json=body).json()
    assert len(r["proposals"]) == 4 and {p["bondedTo"] for p in r["proposals"]} == {"a1", "a2"}
    body["bonds"][0]["order"] = "triple"
    body["atoms"].append({"id": "a3", "atomicNumber": 6, "position": [-1.4, 0, 0]})
    body["bonds"].append({"id": "b4", "atomA": "a1", "atomB": "a3", "order": "double"})
    r = client.post("/api/v1/chemistry/complete-hydrogens", json=body)
    assert r.json()["error"]["code"] == "INVALID_STRUCTURE"  # over-valent carbon reported, not "fixed"


@pytest.mark.parametrize("z,expected", [(8, 2), (7, 3), (16, 2), (15, 3), (9, 1), (17, 1), (35, 1), (53, 1), (6, 4)])
def test_complete_hydrogens_uses_rdkit_default_valence_for_editor_elements(client, z, expected):
    """A lone heavy atom gets its RDKit default valence in hydrogens (O→H2O, N→NH3, S→H2S, P→PH3, halogen→HX)."""
    body = {"schemaVersion": 1, "operation": "chemistry.completeHydrogens", "geometryUnit": "angstrom",
            "atoms": [{"id": "a1", "atomicNumber": z, "position": [0, 0, 0]}], "bonds": []}
    r = client.post("/api/v1/chemistry/complete-hydrogens", json=body)
    assert r.status_code == 200, r.json()
    props = r.json()["proposals"]
    assert len(props) == expected and all(p["bondedTo"] == "a1" and p["atomicNumber"] == 1 for p in props)


def test_complete_hydrogens_formaldehyde_and_unsupported_element(client):
    body = {"schemaVersion": 1, "operation": "chemistry.completeHydrogens", "geometryUnit": "angstrom",
            "atoms": [{"id": "a1", "atomicNumber": 6, "position": [0, 0, 0]}, {"id": "a2", "atomicNumber": 8, "position": [1.21, 0, 0]}],
            "bonds": [{"id": "b3", "atomA": "a1", "atomB": "a2", "order": "double"}]}
    props = client.post("/api/v1/chemistry/complete-hydrogens", json=body).json()["proposals"]
    assert [p["bondedTo"] for p in props] == ["a1", "a1"]  # carbonyl O takes none
    body["atoms"][1]["atomicNumber"] = 26  # Fe: outside the editor element set
    r = client.post("/api/v1/chemistry/complete-hydrogens", json=body)
    assert r.status_code == 422 and r.json()["error"]["code"] == "UNSUPPORTED_ELEMENT"
