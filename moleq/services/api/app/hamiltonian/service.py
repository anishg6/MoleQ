"""hamiltonian.generate: active-space projection, canonical fermionic operator, JW mapping,
independent validation and export (moleq-hamiltonian-v1)."""
from __future__ import annotations

import csv
import datetime as _dt
import io
from math import comb
from typing import Any, Callable, Dict, List

import numpy as np
import pyscf
from pyscf import mcscf, scf

from ..artifacts.store import Store
from ..config import ADAPTER_VERSION, APP_VERSION, MAX_ACTIVE_ORBITALS, MAX_VALIDATION_SECTOR_DIM
from ..electronic_structure.rhf import load_scf
from ..errors import ApiError
from ..hashing import float64_hex, sha256_text
from .active_space import ActiveSpaceError, Partition, active_space_integrals, parse_partition
from .operators import (CREATE, adjoint_key, apply_fermionic, build_fermionic_terms, jordan_wigner, pauli_factors,
                        sector_matrix_fermionic, sector_matrix_pauli, sector_states, truncate_fermionic, truncate_pauli)

CONVENTION = "moleq-hamiltonian-v1"
ENERGY_TOL = 1e-7  # Ha, CASCI vs sector ground state
MATRIX_TOL = 1e-9  # Ha, fermionic vs Pauli sector matrices
IMAG_TOL = 1e-12   # imaginary residues below this are zeroed after verification

CONVENTIONS_TEXT = {
    "units": "hartree",
    "integrals": "Real spatial MOs; chemists' notation (pq|rs). Frozen-core effective h_eff and E_core per docs/scientific-conventions.md.",
    "fermionicOperator": "H = E_core·I + Σ h_eff[p,q] a†_{pσ} a_{qσ} + ½ Σ (pq|rs) a†_{pσ} a†_{rτ} a_{sτ} a_{qσ}; terms canonicalized: creations ascending, then annihilations descending.",
    "spinOrbitalOrdering": "interleaved-alpha-beta: mode 2p = alpha, 2p+1 = beta of active orbital p (p = position in activeOrbitalIds).",
    "jordanWigner": "a†_j = (X_j − iY_j)/2 Π_{k<j} Z_k; a_j = (X_j + iY_j)/2 Π_{k<j} Z_k. Qubit j = mode j.",
    "pauliStrings": "Sparse factors sorted by ascending qubit index. In dense strings, the leftmost character is the highest qubit (Qiskit-style little-endian).",
    "basisStates": "Occupation integer bit j = mode j; computational basis |n_(m−1)…n_0⟩.",
    "identity": "Identity term = [] operators / [] factors. E_core is included exactly once in the fermionic identity; the Pauli identity also includes mapped one/two-body contributions. Do not add constantEnergy again.",
    "truncation": "Terms combined before thresholding; |c| ≤ threshold dropped (fermionic adjoint pairs kept or dropped together). Dropped L1 reported; for Pauli terms it bounds the operator-norm error.",
}


def _validate_request_partition(rec: Dict[str, Any], req: Dict[str, Any]) -> Partition:
    occ = [o["occupation"] for o in rec["orbitals"]]
    a = req["activeSpace"]
    try:
        part = parse_partition(rec["id"], occ, a["activeOrbitalIds"], a["frozenOccupiedIds"], a["excludedVirtualIds"])
    except ActiveSpaceError as e:
        raise ApiError("INVALID_ACTIVE_SPACE", str(e), field_path=e.field_path) from e
    if len(part.active) > MAX_ACTIVE_ORBITALS:
        raise ApiError("RESOURCE_LIMIT", f"{len(part.active)} active orbitals ({2 * len(part.active)} qubits) exceeds the local limit of {MAX_ACTIVE_ORBITALS}.", 413,
                       suggestion="Freeze more occupied orbitals or exclude more virtual orbitals.")
    return part


def hamiltonian_input_hash(rec: Dict[str, Any], req: Dict[str, Any]) -> str:
    a = req["activeSpace"]
    enc = "\n".join([
        "moleq-hamiltonian-input-v1", rec["inputHash"], rec["artifacts"]["moCoefficients"]["sha256"],
        "active:" + ",".join(a["activeOrbitalIds"]), "frozen:" + ",".join(a["frozenOccupiedIds"]),
        "excluded:" + ",".join(a["excludedVirtualIds"]), req["mapping"], req["conventionVersion"],
        float64_hex(req["coefficientThreshold"]), f"pyscf {pyscf.__version__}", ADAPTER_VERSION,
    ])
    return sha256_text(enc)


def precheck_hamiltonian(store: Store, req: Dict[str, Any]) -> str:
    rec = store.get_result(req["scfResultId"])
    if rec.get("kind") != "scf":
        raise ApiError("NOT_FOUND", "scfResultId does not refer to an SCF result.", 404, field_path="scfResultId")
    _validate_request_partition(rec, req)
    return hamiltonian_input_hash(rec, req)


def _fermion_json(key, c) -> Dict[str, Any]:
    return {"operators": [{"mode": m, "action": "create" if a == CREATE else "annihilate"} for m, a in key],
            "coefficient": {"re": float(np.real(c)), "im": float(np.imag(c))}}


def generate(req: Dict[str, Any], store: Store, on_stage: Callable[[str], None] = lambda s: None) -> Dict[str, Any]:
    rec, mol, C = load_scf(store, req["scfResultId"])
    part = _validate_request_partition(rec, req)
    ih = hamiltonian_input_hash(rec, req)
    rid = f"ham-{ih[:16]}"
    if store.has_result(rid):
        return store.get_result(rid)
    n = len(part.active)
    nq = 2 * n
    thr = float(req["coefficientThreshold"])

    on_stage("effective integrals")
    e_core, h1, eri = active_space_integrals(mol, C, part)
    if not (np.isfinite(h1).all() and np.isfinite(eri).all() and np.isfinite(e_core)):
        raise ApiError("ENGINE_ERROR", "Non-finite integrals.", 500, recoverable=False)
    sym_resid = max(float(np.abs(h1 - h1.T).max()), float(np.abs(eri - eri.transpose(1, 0, 2, 3)).max()), float(np.abs(eri - eri.transpose(2, 3, 0, 1)).max()))

    on_stage("fermionic operator")
    ferm_full = build_fermionic_terms(e_core, h1, eri)
    herm = 0.0
    for k, c in ferm_full.items():
        s, ak = adjoint_key(k)
        herm = max(herm, abs(np.conj(c) * s - ferm_full.get(ak, 0.0)) if ak is not None else abs(c))
    on_stage("Jordan–Wigner mapping")
    pauli_full = jordan_wigner(ferm_full)
    max_imag = max((abs(c.imag) for c in pauli_full.values()), default=0.0)
    notes: List[str] = []
    if max_imag > 1e-10:
        raise ApiError("VALIDATION_FAILED", f"Pauli coefficients have imaginary residue {max_imag:.2e}; the Hamiltonian is not Hermitian within tolerance.", 500, recoverable=False)
    pauli_full = {k: complex(c.real, 0.0 if abs(c.imag) < IMAG_TOL else c.imag) for k, c in pauli_full.items() if c != 0}
    ferm, f_drop, f_l1 = truncate_fermionic(ferm_full, thr)
    pauli, p_drop, p_l1 = truncate_pauli(pauli_full, thr)

    on_stage("independent validation")
    # Oracle 1: PySCF CASCI total energy for the same partition (FCI in the active space).
    mo_order = np.hstack([C[:, part.frozen], C[:, part.active], C[:, part.excluded]])
    mf = scf.RHF(mol)
    mf.mo_coeff, mf.mo_occ, mf.e_tot = C, np.array([o["occupation"] for o in rec["orbitals"]], dtype=float), rec["energies"]["total"]
    mf.converged = True
    mc = mcscf.CASCI(mf, n, (part.n_alpha, part.n_beta))
    mc.verbose = 0
    e_casci = float(mc.kernel(mo_order)[0])
    # Oracle 2: reference determinant energy (occupied active orbitals doubly occupied).
    ref_state = 0
    for p, mo in enumerate(part.active):
        if rec["orbitals"][mo]["occupation"] == 2:
            ref_state |= (1 << (2 * p)) | (1 << (2 * p + 1))
    sector_dim = comb(n, part.n_alpha) * comb(n, part.n_beta)
    sector_e = None
    fp_resid = None
    if sector_dim <= MAX_VALIDATION_SECTOR_DIM:
        states = sector_states(nq, part.n_alpha, part.n_beta)
        HF_, leak_f = sector_matrix_fermionic(ferm_full, states)
        HP_, leak_p = sector_matrix_pauli(pauli_full, states)
        fp_resid = float(np.abs(HF_ - HP_).max())
        herm = max(herm, float(np.abs(HP_ - HP_.conj().T).max()))
        if max(leak_f, leak_p) > MATRIX_TOL:
            raise ApiError("VALIDATION_FAILED", f"Operator leaks out of the (Nα, Nβ) sector by {max(leak_f, leak_p):.2e}.", 500, recoverable=False)
        sector_e = float(np.linalg.eigvalsh(HP_).min())
        i = states.index(ref_state)
        ref_e = float(HP_[i, i].real)
    else:
        notes.append(f"Sector dimension {sector_dim} exceeds the dense validation limit {MAX_VALIDATION_SECTOR_DIM}; matrix checks skipped (CASCI oracle still reported).")
        # Diagonal element computed directly from fermionic action (cheap).
        ref_e = 0.0
        for k, c in ferm_full.items():
            sign, out = apply_fermionic(k, ref_state)
            if sign and out == ref_state:
                ref_e += float(np.real(c)) * sign
    checks_ok = herm < 1e-10 and sym_resid < 1e-10
    if sector_e is not None:
        checks_ok = checks_ok and abs(sector_e - e_casci) < ENERGY_TOL and (fp_resid or 0.0) < MATRIX_TOL
    # Frozen ⊂ occupied and excluded ⊂ virtual, so the reference determinant is the RHF determinant:
    # its energy must reproduce the RHF total energy for any orbital ordering.
    if abs(ref_e - rec["energies"]["total"]) > 1e-7:
        checks_ok = False
        notes.append(f"Reference determinant energy differs from RHF total by {ref_e - rec['energies']['total']:.2e} Ha.")
    validation = "passed" if checks_ok and sector_e is not None else ("partial" if checks_ok else "failed")
    if validation == "failed":
        raise ApiError("VALIDATION_FAILED", "Hamiltonian failed internal consistency checks; nothing was published.", 500, recoverable=False)
    notes.append(f"CASCI energy is the exact (FCI) energy within CAS({part.n_alpha + part.n_beta},{n}) for this RHF orbital set, not the exact molecular energy.")
    if thr > 0 and (f_drop or p_drop):
        notes.append(f"Threshold {thr:g} Ha removed {f_drop} fermionic and {p_drop} Pauli terms (L1 {f_l1:.3e} / {p_l1:.3e} Ha).")

    on_stage("writing artifacts")
    ferm_sorted = sorted(ferm.items(), key=lambda kv: (len(kv[0]), kv[0]))
    pauli_sorted = sorted(pauli.items(), key=lambda kv: ((kv[0][0] | kv[0][1]).bit_count(), pauli_factors(*kv[0], nq)))
    ferm_json = [_fermion_json(k, c) for k, c in ferm_sorted]
    pauli_json = [{"factors": [{"qubit": q, "pauli": p} for q, p in pauli_factors(x, z, nq)], "coefficient": {"re": float(c.real), "im": float(c.imag)}}
                  for (x, z), c in pauli_sorted]
    label = f"CAS({part.n_alpha + part.n_beta},{n})"
    record = {
        "schemaVersion": 1, "kind": "hamiltonian", "id": rid,
        "scfResultId": rec["id"], "snapshotInputHash": rec["snapshot"]["inputHash"], "scfInputHash": rec["inputHash"], "inputHash": ih,
        "activeSpace": {**req["activeSpace"], "activeAlphaElectrons": part.n_alpha, "activeBetaElectrons": part.n_beta, "label": label},
        "conventionVersion": CONVENTION, "units": "hartree", "spinOrbitalOrdering": "interleaved-alpha-beta",
        "nSpinOrbitals": nq, "nQubits": nq, "mapping": "jordan-wigner",
        "constantEnergy": e_core, "coefficientThreshold": thr,
        "fermionic": {"termCount": len(ferm), "droppedCount": f_drop, "droppedCoefficientL1": f_l1, "identityCoefficient": float(np.real(ferm.get((), 0.0)))},
        "pauli": {"termCount": len(pauli), "droppedCount": p_drop, "droppedCoefficientL1": p_l1, "identityCoefficient": float(np.real(pauli.get((0, 0), 0.0))), "maxImaginaryResidual": max_imag},
        "diagnostics": {
            "hermiticityResidual": float(herm), "referenceDeterminantEnergy": ref_e, "scfTotalEnergy": rec["energies"]["total"],
            "casciEnergy": e_casci, "sectorGroundEnergy": sector_e, "fermionPauliMatrixResidual": fp_resid, "validation": validation, "notes": notes,
        },
        "artifacts": {
            "h1Effective": store.put_array(h1, axis_labels=["active MO p", "active MO q"], unit="hartree"),
            "eriChemists": store.put_array(eri, axis_labels=["p", "q", "r", "s"], unit="hartree"),
            "fermionicTerms": store.put_json(ferm_json),
            "pauliTerms": store.put_json(pauli_json),
        },
        "provenance": {
            "engine": "pyscf+moleq-jw", "engineVersion": pyscf.__version__, "appVersion": APP_VERSION, "adapterVersion": ADAPTER_VERSION,
            "optionsHash": sha256_text(f"threshold={float64_hex(thr)};mapping=jordan-wigner;convention={CONVENTION}"),
            "createdAt": _dt.datetime.now(_dt.timezone.utc).isoformat(), "numpyVersion": np.__version__,
        },
    }
    store.put_result(record)
    return record


# ---------------- Exports ----------------

def fermion_label(term: Dict[str, Any]) -> str:
    """OpenFermion-style ASCII label: '3^ 1' = a†_3 a_1; identity = ''."""
    return " ".join(f"{o['mode']}^" if o["action"] == "create" else str(o["mode"]) for o in term["operators"])


def pauli_label(term: Dict[str, Any]) -> str:
    return " ".join(f"{f['pauli']}{f['qubit']}" for f in term["factors"]) or "I"


def export_json(store: Store, ham: Dict[str, Any]) -> Dict[str, Any]:
    scf_rec = store.get_result(ham["scfResultId"])
    h1 = store.get_array(ham["artifacts"]["h1Effective"])
    eri = store.get_array(ham["artifacts"]["eriChemists"])
    sel = set(ham["activeSpace"]["activeOrbitalIds"])
    return {
        "format": "moleq-hamiltonian", "formatVersion": 1, "conventionVersion": ham["conventionVersion"],
        "conventions": CONVENTIONS_TEXT,
        "summary": {k: ham[k] for k in ("id", "units", "nQubits", "nSpinOrbitals", "mapping", "spinOrbitalOrdering", "constantEnergy", "coefficientThreshold", "inputHash")},
        "activeSpace": ham["activeSpace"],
        "molecule": {"snapshot": scf_rec["snapshot"], "geometryUnit": "angstrom"},
        "scf": {
            "id": scf_rec["id"], "method": scf_rec["method"], "energies": scf_rec["energies"], "inputHash": scf_rec["inputHash"],
            "activeOrbitals": [o for o in scf_rec["orbitals"] if o["id"] in sel],
            "moCoefficientsSha256": scf_rec["artifacts"]["moCoefficients"]["sha256"], "provenance": scf_rec["provenance"],
        },
        "integrals": {"h1Effective": h1.tolist(), "eriChemists": eri.tolist(), "constantEnergy": ham["constantEnergy"], "unit": "hartree"},
        "fermionic": {"stats": ham["fermionic"], "terms": store.get_json(ham["artifacts"]["fermionicTerms"])},
        "pauli": {"stats": ham["pauli"], "terms": store.get_json(ham["artifacts"]["pauliTerms"])},
        "diagnostics": ham["diagnostics"], "artifacts": ham["artifacts"], "provenance": ham["provenance"],
    }


def export_csv(store: Store, ham: Dict[str, Any], representation: str) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["representation", "operator", "coefficient_re", "coefficient_im", "unit"])
    if representation == "fermionic":
        for t in store.get_json(ham["artifacts"]["fermionicTerms"]):
            w.writerow(["fermionic", fermion_label(t) or "I", repr(t["coefficient"]["re"]), repr(t["coefficient"]["im"]), "hartree"])
    else:
        for t in store.get_json(ham["artifacts"]["pauliTerms"]):
            w.writerow(["pauli-jw", pauli_label(t), repr(t["coefficient"]["re"]), repr(t["coefficient"]["im"]), "hartree"])
    return buf.getvalue()
