"""Independently reconstruct energies from a MoleQ Hamiltonian JSON export.

Uses only NumPy and the exported data (no MoleQ/PySCF code):
  1. Builds the dense 2^n Pauli matrix from the exported JW terms via explicit Kronecker products
     (qubit j = mode j; basis index bit j = occupation of mode j).
  2. Restricts it to the (N_alpha, N_beta) sector and diagonalizes.
  3. Recomputes the reference-determinant energy from the exported integrals.
Compares with the export's CASCI and RHF diagnostics.

Usage: python scripts/reconstruct_energy.py path/to/export.json [--max-qubits 14]
"""
from __future__ import annotations

import argparse
import json
import sys
from functools import reduce

import numpy as np

PAULI = {
    "I": np.eye(2, dtype=complex),
    "X": np.array([[0, 1], [1, 0]], dtype=complex),
    "Y": np.array([[0, -1j], [1j, 0]], dtype=complex),
    "Z": np.array([[1, 0], [0, -1]], dtype=complex),
}


def pauli_matrix(factors, n):
    ops = ["I"] * n
    for f in factors:
        ops[f["qubit"]] = f["pauli"]
    # Kronecker order: leftmost factor = highest qubit, so basis index bit j ↔ qubit j.
    return reduce(np.kron, [PAULI[ops[q]] for q in reversed(range(n))])


def reconstruct(export: dict, max_qubits: int = 14) -> dict:
    n = export["summary"]["nQubits"]
    if n > max_qubits:
        raise SystemExit(f"{n} qubits exceeds --max-qubits {max_qubits}; dense reconstruction skipped.")
    H = np.zeros((2 ** n, 2 ** n), dtype=complex)
    for t in export["pauli"]["terms"]:
        H += (t["coefficient"]["re"] + 1j * t["coefficient"]["im"]) * pauli_matrix(t["factors"], n)
    na = export["activeSpace"]["activeAlphaElectrons"]
    nb = export["activeSpace"]["activeBetaElectrons"]
    sector = [b for b in range(2 ** n)
              if sum((b >> m) & 1 for m in range(0, n, 2)) == na and sum((b >> m) & 1 for m in range(1, n, 2)) == nb]
    Hs = H[np.ix_(sector, sector)]
    e0 = float(np.linalg.eigvalsh(Hs).min())
    # Reference determinant from integrals: occupied active orbitals (occupation 2), in active order.
    occ_by_id = {o["id"]: o["occupation"] for o in export["scf"]["activeOrbitals"]}
    occ = [i for i, oid in enumerate(export["activeSpace"]["activeOrbitalIds"]) if occ_by_id[oid] == 2]
    h = np.array(export["integrals"]["h1Effective"])
    g = np.array(export["integrals"]["eriChemists"])
    e_ref = export["integrals"]["constantEnergy"] + 2 * sum(h[i, i] for i in occ) + sum(2 * g[i, i, j, j] - g[i, j, j, i] for i in occ for j in occ)
    return {
        "nQubits": n,
        "sectorDimension": len(sector),
        "sectorGroundEnergy": e0,
        "casciEnergy": export["diagnostics"]["casciEnergy"],
        "groundMinusCasci": e0 - export["diagnostics"]["casciEnergy"],
        "referenceEnergyFromIntegrals": float(e_ref),
        "rhfTotalEnergy": export["scf"]["energies"]["total"],
        "referenceMinusRhf": float(e_ref - export["scf"]["energies"]["total"]),
        "hermiticityResidual": float(np.abs(H - H.conj().T).max()),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("export")
    ap.add_argument("--max-qubits", type=int, default=14)
    args = ap.parse_args()
    with open(args.export) as f:
        export = json.load(f)
    r = reconstruct(export, args.max_qubits)
    for k, v in r.items():
        print(f"{k:30s} {v}")
    ok = abs(r["groundMinusCasci"]) < 1e-7 and abs(r["referenceMinusRhf"]) < 1e-7
    print("RESULT", "PASS" if ok else "FAIL", "(tolerance 1e-7 Ha)")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
