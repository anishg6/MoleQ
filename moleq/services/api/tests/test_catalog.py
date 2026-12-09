"""Oracle tests for the generated molecule catalog (data/library/catalog/, scripts/generate_catalog.py).

The stored files are rebuilt here into RDKit molecules from their atoms, charges, Kekulé bonds and coordinates
only, and checked independently of the generator: InChIKey with stereo perceived from 3D, CIP labels and double
bond geometry against the names, experimental reference geometries (NIST CCCBDB, cited in
scripts/catalog_reference_geometries.py) and byte-for-byte regeneration with the pinned RDKit.
"""
from __future__ import annotations

import json
from collections import Counter
from functools import cache
from pathlib import Path

import numpy as np
import pytest
import rdkit
from rdkit import Chem
from rdkit.Chem import rdCIPLabeler

from catalog_reference_geometries import (
    FORCE_FIELD_ANGLE_TOL, FORCE_FIELD_BOND_TOL, IMPOSED_ANGLE_TOL, IMPOSED_BOND_TOL, REFERENCES)

REPO = Path(__file__).resolve().parents[3]
CATALOG = REPO / "data" / "library" / "catalog"
INDEX = json.loads((CATALOG / "index.json").read_text())
IDENTITY = json.loads((CATALOG / "pubchem-identity.json").read_text())
ENTRIES = [e for e in INDEX["entries"] if not e.get("bundled")]
IDS = [e["id"] for e in ENTRIES]
BOND = {1: Chem.BondType.SINGLE, 2: Chem.BondType.DOUBLE, 3: Chem.BondType.TRIPLE}


@cache
def raw(mid: str) -> dict:
    return json.loads((CATALOG / "molecules" / f"{mid}.json").read_text())


@cache
def mol3d(mid: str) -> Chem.Mol:
    """RDKit molecule from the stored data alone; stereo assigned from the coordinates."""
    data = raw(mid)
    rw = Chem.RWMol()
    charges = {int(k): v for k, v in data.get("formalCharges", {}).items()}
    for i, z in enumerate(data["atoms"]):
        atom = Chem.Atom(z)
        atom.SetFormalCharge(charges.get(i, 0))
        atom.SetNoImplicit(True)
        rw.AddAtom(atom)
    for i, j, order in data["bonds"]:
        rw.AddBond(i, j, BOND[order])
    mol = rw.GetMol()
    Chem.SanitizeMol(mol)
    conf = Chem.Conformer(mol.GetNumAtoms())
    for i, p in enumerate(data["xyz"]):
        conf.SetAtomPosition(i, p)
    mol.AddConformer(conf, assignId=True)
    Chem.AssignStereochemistryFrom3D(mol)
    return mol


def angle(p: np.ndarray, q: np.ndarray, r: np.ndarray) -> float:
    u, v = p - q, r - q
    return float(np.degrees(np.arccos(np.clip(u @ v / np.linalg.norm(u) / np.linalg.norm(v), -1.0, 1.0))))


def dihedral(p0: np.ndarray, p1: np.ndarray, p2: np.ndarray, p3: np.ndarray) -> float:
    b0, b1, b2 = p0 - p1, p2 - p1, p3 - p2
    b1 = b1 / np.linalg.norm(b1)
    v, w = b0 - (b0 @ b1) * b1, b2 - (b2 @ b1) * b1
    return float(np.degrees(np.arctan2(np.cross(b1, v) @ w, v @ w)))


def hill(zs: list[int]) -> str:
    pt = Chem.GetPeriodicTable()
    counts = Counter(pt.GetElementSymbol(z) for z in zs)
    order = (["C", "H"] if "C" in counts else []) + sorted(s for s in counts if "C" not in counts or s not in ("C", "H"))
    return "".join(f"{s}{counts[s] if counts[s] > 1 else ''}" for s in order if s in counts)


def test_index_and_files_agree():
    files = {p.stem for p in (CATALOG / "molecules").glob("*.json")}
    assert files == set(IDS) and len(IDS) == len(set(IDS))
    categories = {c["id"] for c in INDEX["categories"]}
    for e in ENTRIES:
        data = raw(e["id"])
        assert data["id"] == e["id"] and data["name"] == e["name"] and data["geometryUnit"] == "angstrom"
        assert e["category"] in categories
        assert e["formula"] == hill(data["atoms"])
        assert e["atomCount"] == len(data["atoms"]) == len(data["xyz"])
        assert e["elements"] == sorted(set(data["atoms"]))


@pytest.mark.parametrize("mid", IDS)
def test_stored_structure_reproduces_its_identity(mid):
    data = raw(mid)
    assert all(order in BOND for _, _, order in data["bonds"]), "aromatic or unknown bond order"
    pairs = [tuple(sorted((i, j))) for i, j, _ in data["bonds"]]
    assert len(pairs) == len(set(pairs)) and all(i != j for i, j in pairs)
    assert np.isfinite(np.asarray(data["xyz"], dtype=float)).all()
    rec = IDENTITY["entries"][mid]
    assert rec["accepted"] is True and rec["inchiKey"] == data["inchiKey"]
    assert Chem.MolToInchiKey(mol3d(mid)) == data.get("inchiKey3D", data["inchiKey"])
    electrons = sum(data["atoms"]) - sum(data.get("formalCharges", {}).values())
    assert electrons % 2 == 0, "closed-shell catalog molecules have an even electron count"


def test_ring_forced_stereo_is_only_used_when_the_smiles_leaves_it_open():
    forced = [mid for mid in IDS if "inchiKey3D" in raw(mid)]
    assert forced, "expected cage molecules such as cubane to use ring-forced stereo"
    for mid in forced:
        data = raw(mid)
        smiles = data["provenance"]["source"].split(";")[0].removeprefix("SMILES ")
        assert not any(c in smiles for c in "@/\\"), mid
        assert data["inchiKey3D"].split("-")[0] == data["inchiKey"].split("-")[0], "same connectivity"
        assert "ring-forced stereo" in data["provenance"]["source"]


@pytest.mark.parametrize("mid,expected", [
    ("l-alanine", "S"), ("l-cysteine", "R"), ("l-lactic-acid", "S"), ("d-glyceraldehyde", "R"),
    ("r-carvone", "R"), ("s-carvone", "S"), ("r-limonene", "R"), ("linalool", "R"),
    ("s-ibuprofen", "S"), ("s-naproxen", "S"), ("adrenaline", "R"), ("noradrenaline", "R"),
    ("s-nicotine", "S"), ("r-salbutamol", "R"), ("s-propranolol", "S"),
    ("menthol", "RRS"), ("camphor", "RR"),  # (1R,2S,5R)-menthol, (1R,4R)-camphor: labels as a sorted multiset
])
def test_cip_labels_perceived_from_3d_match_the_name(mid, expected):
    mol = Chem.Mol(mol3d(mid))
    rdCIPLabeler.AssignCIPLabels(mol)
    labels = "".join(sorted(a.GetProp("_CIPCode") for a in mol.GetAtoms() if a.HasProp("_CIPCode")))
    assert labels == expected


@pytest.mark.parametrize("mid,smarts,atoms,arrangement", [
    ("e-2-butene", "[CH3][CH]=[CH][CH3]", (0, 1, 2, 3), "trans"),
    ("z-2-butene", "[CH3][CH]=[CH][CH3]", (0, 1, 2, 3), "cis"),
    ("maleic-acid", "C(=O)[CH]=[CH]C(=O)", (0, 2, 3, 4), "cis"),
    ("fumaric-acid", "C(=O)[CH]=[CH]C(=O)", (0, 2, 3, 4), "trans"),
    ("oleic-acid", "[CH2][CH]=[CH][CH2]", (0, 1, 2, 3), "cis"),
    ("e-azobenzene", "cN=Nc", (0, 1, 2, 3), "trans"),
    ("e-cinnamic-acid", "C(=O)[CH]=[CH]c", (0, 2, 3, 4), "trans"),
    ("e-anethole", "[CH3][CH]=[CH]c", (0, 1, 2, 3), "trans"),
])
def test_double_bond_geometry_matches_the_name(mid, smarts, atoms, arrangement):
    heavy = Chem.RemoveHs(mol3d(mid))
    xyz = heavy.GetConformer().GetPositions()
    matches = heavy.GetSubstructMatches(Chem.MolFromSmarts(smarts))
    assert matches, f"{mid}: {smarts} matches nothing"
    for match in matches:
        d = abs(dihedral(*(xyz[match[k]] for k in atoms)))
        assert (d < 30.0) if arrangement == "cis" else (d > 150.0), f"{mid}: dihedral {d:.1f}"


def test_trans_decalin_bridgehead_hydrogens_are_anti():
    mol = mol3d("trans-decalin")
    xyz = mol.GetConformer().GetPositions()
    (h1, c1, c2, h2), = mol.GetSubstructMatches(Chem.MolFromSmarts("[#1]-[#6;R2]-[#6;R2]-[#1]"))
    assert abs(dihedral(xyz[h1], xyz[c1], xyz[c2], xyz[h2])) > 150.0


@pytest.mark.parametrize("mid", sorted(REFERENCES))
def test_small_molecules_reproduce_experimental_geometry(mid):
    """Measured on the stored coordinates; values and citations in scripts/catalog_reference_geometries.py."""
    ref = REFERENCES[mid]
    mol = mol3d(mid)
    kekule = Chem.Mol(mol)
    Chem.Kekulize(kekule, clearAromaticFlags=True)
    xyz = mol.GetConformer().GetPositions()
    for c in ref.coords:
        tuples = {min(t, t[::-1]) for t in (tuple(m[k] for k in c.pattern_atoms) for m in
                                             kekule.GetSubstructMatches(Chem.MolFromSmarts(c.smarts), uniquify=False))}
        assert tuples, f"{c.smarts} matches nothing"
        if c.kind == "r":
            got = [float(np.linalg.norm(xyz[i] - xyz[j])) for i, j in tuples]
        elif c.kind == "a":
            got = [angle(*(xyz[k] for k in t)) for t in tuples]
        else:
            got = [abs(dihedral(*(xyz[k] for k in t))) for t in tuples]
        exact = ref.impose and len(c.values) == 1
        tol = (IMPOSED_BOND_TOL if exact else FORCE_FIELD_BOND_TOL) if c.kind == "r" else (
            IMPOSED_ANGLE_TOL if exact else FORCE_FIELD_ANGLE_TOL)
        want = list(c.values) * len(got) if len(c.values) == 1 else sorted(c.values)
        assert len(got) == len(want), f"{c.smarts}: {len(got)} matches for {len(want)} values"
        for g, w in zip(sorted(got), want):
            assert abs(g - w) <= tol, f"{mid} {c.kind} {c.smarts}: {g:.4f} vs {w} (±{tol})"
    assert ref.cas in raw(mid)["provenance"]["source"], "provenance cites the CCCBDB page"


def test_experimental_flag_in_the_index_matches_the_reference_table():
    flagged = {e["id"] for e in ENTRIES if e.get("geometry") == "experimental"}
    expected = {k for k, ref in REFERENCES.items() if ref.impose and all(len(c.values) == 1 for c in ref.coords)}
    assert flagged == expected


@pytest.mark.parametrize("mid", ["carbon-dioxide", "ozone", "nitric-acid", "caffeine", "l-alanine", "cubane"])
def test_generation_is_reproducible(mid):
    """Regenerating an entry with the pinned toolchain gives the stored file and index entry exactly."""
    import generate_catalog as gen
    from catalog_molecules import M

    if rdkit.__version__ != INDEX["generator"]["sourceVersion"]:
        pytest.skip(f"RDKit {rdkit.__version__} is not the generator's {INDEX['generator']['sourceVersion']}")
    entry = next(m for m in M if m.id == mid)
    molecule, index_entry = gen.build(entry, IDENTITY["entries"], IDENTITY["retrieved"])
    assert json.loads(json.dumps(molecule, ensure_ascii=False)) == raw(mid)
    assert index_entry == next(e for e in ENTRIES if e["id"] == mid)
