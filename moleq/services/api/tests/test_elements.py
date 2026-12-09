"""RHF/STO-3G and the localized-orbital analysis for the editor's elements: H, C, N, O, F, P, S, Cl, Br, I.

Oracles and tolerances
- Total energies: NIST Computational Chemistry Comparison and Benchmark Database (CCCBDB), NIST Standard Reference
  Database 101, Release 22 (May 2022), HF/STO-3G energies (energy2x.asp) at the CCCBDB HF/STO-3G optimized
  geometries (geom3x.asp?method=1&basis=20), retrieved 2026-12-08. |E(MoleQ) − E(CCCBDB)| ≤ 1e-6 Eh: CCCBDB lists
  six decimals and its geometries four, which changes E by far less than that at a minimum. The geometries are
  HF/STO-3G minima, so the RHF nuclear gradient there is ≤ 5e-4 Eh/bohr (it is not exactly zero because of the rounding).
  CCCBDB's HBr energy is reproduced with spherical (5D) d functions, as MoleQ uses (Cartesian 6D differs by 0.87 Eh).
- Iodine: CCCBDB has no HF/STO-3G entry for HI. The STO-3G exponents and contraction coefficients PySCF uses are
  checked for all ten elements against the Basis Set Exchange (fixtures/bse-sto-3g.json; Br: Pietro et al. 1980,
  I: Pietro et al. 1981): relative exponent difference ≤ 1e-6, absolute coefficient difference ≤ 1e-6. HI is then
  covered by the internal checks below.
- Localized orbitals: a unitary rotation of the occupied space (density and orthonormality residuals < 1e-10),
  localization gradient < 1e-6, and textbook counts: one core orbital per shell below the valence shell (C–F: 1s;
  P–Cl: 1s 2s 2p; Br: up to 3d; I: up to 4d), σ/π bonds and lone pairs by valence electron count.
- Br and I results carry the nonrelativistic-Hamiltonian warning.
"""
import json
from collections import Counter
from pathlib import Path

import numpy as np
import pytest
from pyscf import gto, scf

from conftest import METHOD
from app.electronic_structure.localized import localize, classify
from app.electronic_structure.rhf import load_scf, run_rhf
from app.hashing import snapshot_hash

SYM_Z = {"H": 1, "C": 6, "N": 7, "O": 8, "F": 9, "P": 15, "S": 16, "Cl": 17, "Br": 35, "I": 53}

# CCCBDB Release 22: HF/STO-3G optimized geometry (Å) and HF/STO-3G total energy (Eh).
CCCBDB_HF_STO3G = {
    "H2O": ([("O", 0, 0, 0.1272), ("H", 0, 0.7581, -0.5086), ("H", 0, -0.7581, -0.5086)], -74.965901),
    "NH3": ([("N", 0, 0, 0.1278), ("H", 0, 0.9406, -0.2982), ("H", 0.8145, -0.4703, -0.2982), ("H", -0.8145, -0.4703, -0.2982)], -55.455420),
    "HF": ([("F", 0, 0, 0.0955), ("H", 0, 0, -0.8599)], -98.572847),
    "PH3": ([("P", 0, 0, 0.124), ("H", 0, 1.162, -0.6201), ("H", 1.0063, -0.581, -0.6201), ("H", -1.0063, -0.581, -0.6201)], -338.636417),
    "H2S": ([("S", 0, 0, 0.1021), ("H", 0, 0.96, -0.8165), ("H", 0, -0.96, -0.8165)], -394.311630),
    "HCl": ([("Cl", 0, 0, 0.073), ("H", 0, 0, -1.2404)], -455.136012),
    "HBr": ([("H", 0, 0, -1.3724), ("Br", 0, 0, 0.0392)], -2545.228198),
    "N2": ([("N", 0, 0, 0.5669), ("N", 0, 0, -0.5669)], -107.500654),
    "CO": ([("C", 0, 0, -0.6546), ("O", 0, 0, 0.4909)], -111.225450),
}
# Test geometry for HI (bond length near the experimental 1.609 Å); not an energy oracle.
HI = [("I", 0, 0, 0), ("H", 0, 0, 1.6092)]


def snapshot(atoms):
    nuclei = [{"atomId": f"a{i + 1}", "atomicNumber": SYM_Z[s], "cartPos": [float(x), float(y), float(z)]} for i, (s, x, y, z) in enumerate(atoms)]
    state = {"charge": 0, "multiplicity": 1}
    return {"moleculeId": "mol-el", "moleculeRevision": 1, "conformerId": "conf-1", "geometryUnit": "angstrom",
            "nuclei": nuclei, "electronicState": state, "inputHash": snapshot_hash(nuclei, state)}


def rhf(store, atoms):
    return run_rhf({"schemaVersion": 1, "operation": "orbitals.generate", "snapshot": snapshot(atoms), "method": METHOD}, store)


@pytest.mark.parametrize("name", sorted(CCCBDB_HF_STO3G))
def test_energy_matches_cccbdb_hf_sto3g(store, name):
    atoms, e_ref = CCCBDB_HF_STO3G[name]
    rec = rhf(store, atoms)
    assert rec["converged"]
    assert abs(rec["energies"]["total"] - e_ref) <= 1e-6, (name, rec["energies"]["total"], e_ref)
    _, mol, _ = load_scf(store, rec["id"])
    mf = scf.RHF(mol)
    mf.conv_tol = 1e-11
    mf.kernel()
    assert abs(mf.e_tot - rec["energies"]["total"]) < 1e-8
    grad = mf.nuc_grad_method().kernel()
    assert np.abs(grad).max() <= 5e-4, (name, np.abs(grad).max())


def test_sto3g_basis_matches_the_basis_set_exchange():
    bse = json.loads((Path(__file__).parent / "fixtures" / "bse-sto-3g.json").read_text())
    for z, el in bse["elements"].items():
        sym = next(s for s, n in SYM_Z.items() if n == int(z))
        ref = []
        for sh in el["electron_shells"]:
            ex = [float(x) for x in sh["exponents"]]
            ls = sh["angular_momentum"] if len(sh["angular_momentum"]) > 1 else sh["angular_momentum"] * len(sh["coefficients"])
            ref += [(l, ex, [float(c) for c in col]) for l, col in zip(ls, sh["coefficients"])]
        mine = []
        for sh in gto.basis.load("sto-3g", sym):
            prims = np.array(sh[1:], dtype=float)
            mine += [(sh[0], list(prims[:, 0]), list(prims[:, k])) for k in range(1, prims.shape[1])]
        key = lambda s: (s[0], -max(s[1]))
        ref.sort(key=key)
        mine.sort(key=key)
        assert [(s[0], len(s[1])) for s in ref] == [(s[0], len(s[1])) for s in mine], sym
        for a, b in zip(ref, mine):
            assert max(abs(x - y) / abs(x) for x, y in zip(a[1], b[1])) <= 1e-6, sym
            assert max(abs(x - y) for x, y in zip(a[2], b[2])) <= 1e-6, sym


@pytest.mark.parametrize("name,counts,labels", [
    ("H2O", (1, 2, 0, 2), {"σ O–H": 2}),
    ("NH3", (1, 3, 0, 1), {"σ N–H": 3}),
    ("HF", (1, 1, 0, 3), {"σ F–H": 1}),
    ("PH3", (5, 3, 0, 1), {"σ P–H": 3, "core P 2p": 3}),
    ("H2S", (5, 2, 0, 2), {"σ S–H": 2}),
    ("HCl", (5, 1, 0, 3), {"σ Cl–H": 1, "core Cl 1s": 1, "core Cl 2s": 1, "core Cl 2p": 3}),
    ("HBr", (14, 1, 0, 3), {"σ Br–H": 1, "core Br 3d": 5, "core Br 3p": 3}),
    ("HI", (23, 1, 0, 3), {"σ I–H": 1, "core I 4d": 5, "core I 4p": 3, "core I 4s": 1}),
    ("N2", (2, 1, 2, 2), {"σ N–N": 1, "π N–N": 2}),
    ("CO", (2, 1, 2, 2), {"σ C–O": 1, "π C–O": 2, "core C 1s": 1, "core O 1s": 1}),
])
def test_localized_types_follow_shell_structure(store, name, counts, labels):
    atoms = HI if name == "HI" else CCCBDB_HF_STO3G[name][0]
    rec = rhf(store, atoms)
    _, mol, C = load_scf(store, rec["id"])
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    loc = localize(mol, C, occ, eps)
    info = classify(mol, loc, [n["atomId"] for n in rec["snapshot"]["nuclei"]])
    assert loc.density_residual < 1e-10 and loc.orthonormality_residual < 1e-10 and loc.span_residual < 1e-10
    assert loc.gradient < 1e-6 and loc.core_separation > 0.95 and loc.warnings == []
    got = Counter(o["type"] for o in info)
    assert (got["core"], got["sigma"], got["pi"], got["lone-pair"]) == counts, [o["label"] for o in info]
    have = Counter(o["label"] for o in info)
    for label, n in labels.items():
        assert have[label] == n, (label, sorted(have.items()))
    # Display order: core, σ, π, lone pair.
    order = ["core", "sigma", "pi", "lone-pair"]
    assert [order.index(o["type"]) for o in info] == sorted(order.index(o["type"]) for o in info)
    # Cores carry their whole population on one atom and have a positive coefficient on their core IAO.
    for col, row in loc.core_iao.items():
        assert info[col]["type"] == "core" and loc.c[row, col] > 0.9


@pytest.mark.parametrize("atoms,heavy", [(CCCBDB_HF_STO3G["HBr"][0], "Br"), (HI, "I"), (CCCBDB_HF_STO3G["HCl"][0], None)])
def test_heavy_elements_carry_the_nonrelativistic_warning(store, atoms, heavy):
    rec = rhf(store, atoms)
    warned = [w for w in rec["diagnostics"]["warnings"] if "nonrelativistic" in w]
    assert bool(warned) == (heavy is not None)
    if heavy:
        assert heavy in warned[0]


def test_water_lone_pairs_are_sigma_and_pi_type(store):
    """Semi-canonical lone pairs of water: one in-plane sp hybrid and one pure p perpendicular to the molecular plane."""
    rec = rhf(store, CCCBDB_HF_STO3G["H2O"][0])
    _, mol, C = load_scf(store, rec["id"])
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    loc = localize(mol, C, occ, eps)
    info = classify(mol, loc, [n["atomId"] for n in rec["snapshot"]["nuclei"]])
    lps = [o for o in info if o["type"] == "lone-pair"]
    kinds = sorted(o["hybrids"][0]["label"] for o in lps)
    assert len(kinds) == 2 and kinds[0] == "p" and kinds[1].startswith("sp"), kinds
    p_lp = next(o for o in lps if o["hybrids"][0]["label"] == "p")
    # The molecule lies in the yz plane, so the p lone pair points along x (centroid on the O atom, no y/z shift).
    assert abs(p_lp["centroid"][1]) < 1e-6 and abs(p_lp["centroid"][2] - 0.1272) < 0.05
    sp_lp = next(o for o in lps if o["hybrids"][0]["label"] != "p")
    assert sp_lp["centroid"][2] > 0.1272  # pointing away from the hydrogens
