"""PySCF RHF adapter. Consumes an immutable snapshot (Å), never live editor state.

Engine objects never leave this module: results are plain JSON records plus content-addressed
NumPy artifacts (MO coefficients [AO, MO], overlap [AO, AO], MO energies [MO])."""
from __future__ import annotations

import datetime as _dt
import math
from typing import Any, Callable, Dict, Optional

import numpy as np
import pyscf
from pyscf import gto, scf

from ..artifacts.store import Store
from ..config import (ADAPTER_VERSION, APP_VERSION, MAX_ATOMS, MAX_BASIS_FUNCTIONS,
                      MIN_NUCLEAR_SEPARATION_ANGSTROM, RELATIVISTIC_WARNING_MIN_Z, SUPPORTED_ELEMENTS)
from ..errors import ApiError
from ..hashing import float64_hex, sha256_text, snapshot_hash

SMALL_GAP_HARTREE = 0.05


def precheck_snapshot(snap: Dict[str, Any]) -> None:
    """Cheap validation before any allocation. Never modifies the input."""
    nuclei = snap["nuclei"]
    if snapshot_hash(nuclei, snap["electronicState"]) != snap["inputHash"]:
        raise ApiError("INVALID_REQUEST", "Snapshot inputHash does not match its content (moleq-snapshot-v1).", field_path="snapshot/inputHash", recoverable=False)
    ids = [n["atomId"] for n in nuclei]
    if len(set(ids)) != len(ids):
        raise ApiError("INVALID_STRUCTURE", "Duplicate atom IDs in snapshot.", field_path="snapshot/nuclei")
    if len(nuclei) > MAX_ATOMS:
        raise ApiError("RESOURCE_LIMIT", f"{len(nuclei)} atoms exceeds the local limit of {MAX_ATOMS}.", 413)
    for i, n in enumerate(nuclei):
        if n["atomicNumber"] not in SUPPORTED_ELEMENTS:
            supported = ", ".join(SUPPORTED_ELEMENTS[z] for z in sorted(SUPPORTED_ELEMENTS))
            raise ApiError("UNSUPPORTED_ELEMENT", f"Element Z={n['atomicNumber']} is not supported by this build (supported: {supported}).", field_path=f"snapshot/nuclei/{i}")
        if not all(math.isfinite(c) for c in n["cartPos"]):
            raise ApiError("INVALID_STRUCTURE", f"Non-finite coordinate for atom {n['atomId']}.", field_path=f"snapshot/nuclei/{i}")
    pos = np.array([n["cartPos"] for n in nuclei], dtype=float)
    if len(pos) > 1:
        d = np.linalg.norm(pos[:, None, :] - pos[None, :, :], axis=-1) + np.eye(len(pos)) * 1e9
        i, j = np.unravel_index(np.argmin(d), d.shape)
        if d[i, j] < MIN_NUCLEAR_SEPARATION_ANGSTROM:
            raise ApiError("INVALID_STRUCTURE", f"Atoms {ids[i]} and {ids[j]} are {d[i, j]:.3f} Å apart (minimum {MIN_NUCLEAR_SEPARATION_ANGSTROM} Å).", field_path="snapshot/nuclei")
    z = sum(n["atomicNumber"] for n in nuclei)
    q, m = snap["electronicState"]["charge"], snap["electronicState"]["multiplicity"]
    ne = z - q
    if ne < 0 or m - 1 > ne or (ne - (m - 1)) % 2:
        raise ApiError("INVALID_ELECTRON_STATE", f"Charge {q} and multiplicity {m} are infeasible for {ne} electrons.", field_path="snapshot/electronicState")
    if m != 1 or ne % 2:
        raise ApiError("INVALID_ELECTRON_STATE", f"Closed-shell RHF requires an even electron count and multiplicity 1 (got {ne} electrons, multiplicity {m}). The structure and charge are not changed automatically.", field_path="snapshot/electronicState", suggestion="Change the charge or structure explicitly; open-shell methods are not available yet.")


def build_mol(snap: Dict[str, Any], basis: str, max_memory_mib: int = 1024) -> gto.Mole:
    """Fixed atom order, Å input, spherical basis, no symmetry/reorientation (frame preserved)."""
    mol = gto.Mole()
    mol.atom = [(SUPPORTED_ELEMENTS[n["atomicNumber"]], tuple(float(c) for c in n["cartPos"])) for n in snap["nuclei"]]
    mol.unit = "Angstrom"
    mol.basis = basis
    mol.charge = int(snap["electronicState"]["charge"])
    mol.spin = int(snap["electronicState"]["multiplicity"]) - 1
    mol.cart = False
    mol.symmetry = False
    mol.verbose = 0
    mol.max_memory = max_memory_mib
    mol.build()
    if mol.nao_nr() > MAX_BASIS_FUNCTIONS:
        raise ApiError("RESOURCE_LIMIT", f"{mol.nao_nr()} basis functions exceeds the local limit of {MAX_BASIS_FUNCTIONS}.", 413)
    return mol


def scf_input_hash(snap_hash: str, method: Dict[str, Any]) -> str:
    enc = "\n".join(["moleq-scf-input-v1", snap_hash, method["reference"], method["basis"], float64_hex(method["scfTolerance"]),
                     str(int(method["maxCycles"])), f"pyscf {pyscf.__version__}", ADAPTER_VERSION])
    return sha256_text(enc)


def scf_result_id(input_hash: str) -> str:
    return f"scf-{input_hash[:16]}"


def _ao_labels(mol: gto.Mole, snap: Dict[str, Any]) -> list[str]:
    out = []
    for atom_idx, sym, nl, mlab in mol.ao_labels(fmt=False):
        out.append(f"{sym}({snap['nuclei'][atom_idx]['atomId']}) {nl}{mlab}".strip())
    return out


def run_rhf(request: Dict[str, Any], store: Store, on_stage: Callable[[str], None] = lambda s: None) -> Dict[str, Any]:
    snap, method = request["snapshot"], request["method"]
    precheck_snapshot(snap)
    resources = request.get("resources") or {}
    ih = scf_input_hash(snap["inputHash"], method)
    rid = scf_result_id(ih)
    if store.has_result(rid):
        return store.get_result(rid)

    on_stage("building basis")
    mol = build_mol(snap, method["basis"], int(resources.get("memoryMiB", 1024)))
    mf = scf.RHF(mol)
    mf.conv_tol = float(method["scfTolerance"])
    mf.max_cycle = int(method["maxCycles"])
    cycles = {"n": 0}

    def _cb(_env: Dict[str, Any]) -> None:
        cycles["n"] += 1

    mf.callback = _cb
    on_stage("SCF iterations")
    e_tot = mf.kernel()
    if not mf.converged or not math.isfinite(e_tot):
        raise ApiError("SCF_NONCONVERGED", f"RHF did not converge in {method['maxCycles']} cycles (last energy {e_tot:.10f} Ha). No orbitals were published.",
                       suggestion="Check the geometry for stretched bonds or close contacts, or increase max cycles.")

    on_stage("analysing orbitals")
    C = np.asarray(mf.mo_coeff, dtype=np.float64)
    S = np.asarray(mol.intor("int1e_ovlp"), dtype=np.float64)
    eps = np.asarray(mf.mo_energy, dtype=np.float64)
    occ = np.asarray(mf.mo_occ)
    resid = float(np.abs(C.T @ S @ C - np.eye(C.shape[1])).max())
    if resid > 1e-8:
        raise ApiError("ENGINE_ERROR", f"MO orthonormality check failed (max |CᵀSC − I| = {resid:.2e}).", 500, recoverable=False)
    labels = _ao_labels(mol, snap)
    SC = S @ C
    orbitals = []
    for i in range(C.shape[1]):
        w = C[:, i] * SC[:, i]  # Mulliken gross AO populations of MO i (sum = 1)
        top = np.argsort(-np.abs(w))[:3]
        orbitals.append({
            "id": f"{rid}/mo{i}", "spatialIndex": i, "energy": float(eps[i]), "occupation": int(round(occ[i])),
            "character": [{"ao": labels[k], "weight": float(w[k])} for k in top if abs(w[k]) >= 0.05],
        })
    homo = int(np.max(np.nonzero(occ > 0)[0]))
    lumo = homo + 1 if homo + 1 < len(eps) else None
    warnings = []
    if lumo is not None and eps[lumo] - eps[homo] < SMALL_GAP_HARTREE:
        warnings.append(f"Small HOMO–LUMO gap ({eps[lumo] - eps[homo]:.4f} Ha): a single-determinant RHF reference may be unreliable.")
    heavy = sorted({SUPPORTED_ELEMENTS[n["atomicNumber"]] for n in snap["nuclei"] if n["atomicNumber"] >= RELATIVISTIC_WARNING_MIN_Z})
    if heavy:
        warnings.append(f"Contains {' and '.join(heavy)}: this nonrelativistic calculation omits relativistic effects, which shift core orbital "
                        "energies and the total energy noticeably for these elements (valence orbitals are affected less).")
    e_nuc = float(mol.energy_nuc())
    record = {
        "schemaVersion": 1,
        "kind": "scf",
        "id": rid,
        "snapshot": snap,
        "method": method,
        "inputHash": ih,
        "converged": True,
        "iterations": cycles["n"],
        "energies": {"unit": "hartree", "total": float(e_tot), "electronic": float(e_tot) - e_nuc, "nuclearRepulsion": e_nuc},
        "nElectrons": int(mol.nelectron),
        "nAO": int(mol.nao_nr()),
        "nMO": int(C.shape[1]),
        "basis": {"name": method["basis"], "cartesian": False, "aoLabels": labels},
        "orbitals": orbitals,
        "homoIndex": homo,
        "lumoIndex": lumo,
        "diagnostics": {"orthonormalityResidual": resid, "warnings": warnings},
        "artifacts": {
            "moCoefficients": store.put_array(C, axis_labels=["AO", "MO"]),
            "overlap": store.put_array(S, axis_labels=["AO", "AO"]),
            "moEnergies": store.put_array(eps, axis_labels=["MO"], unit="hartree"),
        },
        "provenance": {
            "engine": "pyscf", "engineVersion": pyscf.__version__, "appVersion": APP_VERSION, "adapterVersion": ADAPTER_VERSION,
            "optionsHash": sha256_text(f"conv_tol={float64_hex(method['scfTolerance'])};max_cycle={method['maxCycles']};init_guess=minao;cart=False;symmetry=False"),
            "createdAt": _dt.datetime.now(_dt.timezone.utc).isoformat(), "numpyVersion": np.__version__,
        },
    }
    store.put_result(record)
    return record


def load_scf(store: Store, rid: str) -> tuple[Dict[str, Any], gto.Mole, np.ndarray]:
    rec = store.get_result(rid)
    if rec.get("kind") != "scf":
        raise ApiError("NOT_FOUND", f"{rid} is not an SCF result.", 404)
    mol = build_mol(rec["snapshot"], rec["method"]["basis"])
    C = store.get_array(rec["artifacts"]["moCoefficients"])
    if C.shape != (mol.nao_nr(), rec["nMO"]):
        raise ApiError("ARTIFACT_CORRUPT", "MO coefficient artifact does not match the basis.", 500, recoverable=False)
    return rec, mol, C
