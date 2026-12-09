"""Active-space Hamiltonian correctness against PySCF CASCI/FCI and literal MO-basis formulas."""
import numpy as np
import pytest
from pyscf import ao2mo, fci, gto, mcscf, scf

from conftest import METHOD, h2_snapshot, library_snapshot
from app.electronic_structure.rhf import run_rhf
from app.errors import ApiError
from app.hamiltonian.active_space import ActiveSpaceError, active_space_integrals, parse_partition
from app.hamiltonian.service import export_csv, export_json, generate
from reconstruct_energy import reconstruct

TOL_E = 1e-7


def ham_request(scf_rec, active, frozen, excluded, thr=1e-12):
    ids = lambda xs: [f"{scf_rec['id']}/mo{i}" for i in xs]
    return {"schemaVersion": 1, "operation": "hamiltonian.generate", "scfResultId": scf_rec["id"],
            "activeSpace": {"activeOrbitalIds": ids(active), "frozenOccupiedIds": ids(frozen), "excludedVirtualIds": ids(excluded)},
            "conventionVersion": "moleq-hamiltonian-v1", "mapping": "jordan-wigner", "coefficientThreshold": thr}


@pytest.fixture(scope="module")
def ethene(tmp_path_factory):
    from app.artifacts.store import Store
    st = Store(tmp_path_factory.mktemp("eth"))
    rec = run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": library_snapshot("ethene"), "method": METHOD}, st)
    return st, rec


def test_h2_rhf_and_full_space_fci(store):
    rec = run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": h2_snapshot(), "method": METHOD}, store)
    # Independent PySCF reference run with the same settings.
    mol = gto.M(atom="H 0 0 0; H 0 0 0.74", basis="sto-3g", verbose=0)
    mf = scf.RHF(mol); mf.conv_tol = 1e-10; mf.kernel()
    assert abs(rec["energies"]["total"] - mf.e_tot) < 1e-9
    assert abs(rec["energies"]["total"] - (-1.1167593)) < 1e-6  # STO-3G H2 at 0.74 Å (Szabo–Ostlund-type benchmark value)
    ham = generate(ham_request(rec, [0, 1], [], []), store)
    e_fci = fci.FCI(mf).kernel()[0]
    assert abs(ham["diagnostics"]["sectorGroundEnergy"] - e_fci) < TOL_E
    assert ham["nQubits"] == 4 and ham["activeSpace"]["label"] == "CAS(2,2)"
    assert ham["pauli"]["termCount"] == 15  # well-known JW H2/STO-3G term count (with identity)
    assert ham["diagnostics"]["validation"] == "passed"


def test_ethene_rhf_dimensions(ethene):
    _, rec = ethene
    assert rec["nElectrons"] == 16 and rec["nMO"] == 14 and rec["homoIndex"] == 7
    assert rec["diagnostics"]["orthonormalityResidual"] < 1e-8
    assert [o["occupation"] for o in rec["orbitals"]] == [2] * 8 + [0] * 6


def test_ethene_cas44_matches_casci(ethene):
    st, rec = ethene
    ham = generate(ham_request(rec, [6, 7, 8, 9], range(6), range(10, 14)), st)
    d = ham["diagnostics"]
    assert ham["nQubits"] == 8 and ham["activeSpace"]["label"] == "CAS(4,4)"
    assert ham["activeSpace"]["activeAlphaElectrons"] == 2 == ham["activeSpace"]["activeBetaElectrons"]
    assert abs(d["sectorGroundEnergy"] - d["casciEnergy"]) < TOL_E
    assert abs(d["referenceDeterminantEnergy"] - rec["energies"]["total"]) < TOL_E
    assert d["fermionPauliMatrixResidual"] < 1e-9 and d["hermiticityResidual"] < 1e-10
    assert d["casciEnergy"] <= rec["energies"]["total"] + 1e-12  # variational


def test_frozen_core_integrals_match_literal_mo_formula(ethene):
    """Independent route: full MO-basis integrals + the documented formula (no get_jk)."""
    st, rec = ethene
    from app.electronic_structure.rhf import load_scf
    _, mol, C = load_scf(st, rec["id"])
    F, A = list(range(6)), [6, 7, 8, 9]
    part = parse_partition(rec["id"], [o["occupation"] for o in rec["orbitals"]], [f"{rec['id']}/mo{i}" for i in A],
                           [f"{rec['id']}/mo{i}" for i in F], [f"{rec['id']}/mo{i}" for i in range(10, 14)])
    e_core, h_eff, eri = active_space_integrals(mol, C, part)
    h = C.T @ scf.hf.get_hcore(mol) @ C
    g = ao2mo.restore(1, ao2mo.full(mol, C), C.shape[1])
    h_ref = np.array([[h[p, q] + sum(2 * g[p, q, i, i] - g[p, i, i, q] for i in F) for q in A] for p in A])
    e_ref = mol.energy_nuc() + 2 * sum(h[i, i] for i in F) + sum(2 * g[i, i, j, j] - g[i, j, j, i] for i in F for j in F)
    assert np.abs(h_eff - h_ref).max() < 1e-10
    assert abs(e_core - e_ref) < 1e-10
    assert np.abs(eri - g[np.ix_(A, A, A, A)]).max() < 1e-10
    # And PySCF CASCI effective Hamiltonian
    mf = scf.RHF(mol); mf.mo_coeff = C; mf.mo_occ = np.array([o["occupation"] for o in rec["orbitals"]], float)
    mc = mcscf.CASCI(mf, 4, 4)
    h1c, ecore_c = mc.get_h1eff(C)
    assert np.abs(h1c - h_eff).max() < 1e-10 and abs(ecore_c - e_core) < 1e-10


def test_noncontiguous_and_permuted_active_selection(ethene):
    st, rec = ethene
    a = generate(ham_request(rec, [5, 7, 8, 11], [0, 1, 2, 3, 4, 6], [9, 10, 12, 13]), st)
    b = generate(ham_request(rec, [11, 8, 5, 7], [0, 1, 2, 3, 4, 6], [9, 10, 12, 13]), st)
    assert abs(a["diagnostics"]["sectorGroundEnergy"] - a["diagnostics"]["casciEnergy"]) < TOL_E
    assert abs(a["diagnostics"]["sectorGroundEnergy"] - b["diagnostics"]["sectorGroundEnergy"]) < 1e-9  # permutation invariance
    assert a["id"] != b["id"]  # different ordering = different operator/qubit assignment


@pytest.mark.parametrize("active,frozen,excluded,msg", [
    ([6, 7], range(6), range(8, 14), "no possible excitations"),
    ([6, 7, 8, 9], range(5), range(10, 14), "classified"),
    ([6, 7, 8, 9], list(range(6)) + [8], range(10, 14), "more than one"),
    ([6, 7, 9], list(range(6)) + [10], [8, 11, 12, 13], "cannot be frozen"),
    ([5, 6, 7, 8], [0, 1, 2, 3, 4, 9], range(10, 14), "cannot be frozen"),
    ([6, 7, 8, 9], range(6), [10, 11, 12, 13], None),
])
def test_partition_validation(ethene, active, frozen, excluded, msg):
    _, rec = ethene
    occ = [o["occupation"] for o in rec["orbitals"]]
    ids = lambda xs: [f"{rec['id']}/mo{i}" for i in xs]
    if msg is None:
        parse_partition(rec["id"], occ, ids(active), ids(frozen), ids(excluded))
    else:
        with pytest.raises(ActiveSpaceError, match=msg):
            parse_partition(rec["id"], occ, ids(active), ids(frozen), ids(excluded))


def test_orbital_ids_from_another_scf_are_rejected(ethene):
    _, rec = ethene
    occ = [o["occupation"] for o in rec["orbitals"]]
    with pytest.raises(ActiveSpaceError, match="does not belong"):
        parse_partition(rec["id"], occ, ["scf-0000000000000000/mo6"], [], [])


def test_odd_electron_rhf_is_blocked(store):
    snap = library_snapshot("methane", charge=1)
    with pytest.raises(ApiError) as e:
        run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snap, "method": METHOD}, store)
    assert e.value.code == "INVALID_ELECTRON_STATE"
    triplet = library_snapshot("methane", multiplicity=3)
    with pytest.raises(ApiError):
        run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": triplet, "method": METHOD}, store)


def test_threshold_truncation_reports_l1(ethene):
    st, rec = ethene
    full = generate(ham_request(rec, [6, 7, 8, 9], range(6), range(10, 14), thr=0.0), st)
    cut = generate(ham_request(rec, [6, 7, 8, 9], range(6), range(10, 14), thr=1e-2), st)
    assert cut["pauli"]["termCount"] < full["pauli"]["termCount"]
    assert cut["pauli"]["droppedCoefficientL1"] > 0
    assert cut["pauli"]["droppedCoefficientL1"] <= cut["pauli"]["droppedCount"] * 1e-2 + 1e-15


def test_export_is_independently_reconstructable(ethene):
    st, rec = ethene
    ham = generate(ham_request(rec, [6, 7, 8, 9], range(6), range(10, 14)), st)
    exp = export_json(st, ham)
    r = reconstruct(exp)
    assert abs(r["groundMinusCasci"]) < TOL_E
    assert abs(r["referenceMinusRhf"]) < TOL_E
    assert r["hermiticityResidual"] < 1e-10
    # identity appears exactly once in each representation, E_core in the fermionic identity
    ferm_ids = [t for t in exp["fermionic"]["terms"] if not t["operators"]]
    pauli_ids = [t for t in exp["pauli"]["terms"] if not t["factors"]]
    assert len(ferm_ids) == 1 and len(pauli_ids) == 1
    assert ferm_ids[0]["coefficient"]["re"] == ham["constantEnergy"]
    csv_p = export_csv(st, ham, "pauli").splitlines()
    assert csv_p[0] == "representation,operator,coefficient_re,coefficient_im,unit"
    assert len(csv_p) == ham["pauli"]["termCount"] + 1
    assert any(line.startswith("pauli-jw,I,") for line in csv_p)
