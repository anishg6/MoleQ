"""Generate the curated element table and molecule/fragment library with RDKit.

Reproducible recipe (recorded in each entry's provenance):
  SMILES -> Chem.AddHs -> ETKDGv3 embedding (fixed seed) -> MMFF94 optimization (max 2000 iters).
Geometries are force-field conformers, NOT experimental structures. Units: Å.

Run from the repository root with the API virtualenv:
  services/api/.venv/bin/python scripts/generate_library.py
"""
from __future__ import annotations

import json
from pathlib import Path

import rdkit
from rdkit import Chem
from rdkit.Chem import AllChem

SEED = 20251207
ROOT = Path(__file__).resolve().parents[1]
OUT_ELEMENTS = ROOT / "data" / "library" / "elements.json"
OUT_LIBRARY = ROOT / "data" / "library" / "library.json"

# Elements the editor can build and display: the main-group set proposed in docs/product-spec.md
# (H, C, N, O, F, P, S, Cl, Br, I). Which elements a calculation accepts is a separate capability,
# set by the compute service (services/api/app/config.py SUPPORTED_ELEMENTS).
EDITOR_ELEMENTS = [1, 6, 7, 8, 9, 15, 16, 17, 35, 53]

MOLECULES = [
    # id, name, smiles, tags
    ("hydrogen", "Hydrogen", "[H][H]", ["diatomic", "H2"]),
    ("methane", "Methane", "C", ["alkane", "CH4"]),
    ("ethane", "Ethane", "CC", ["alkane", "C2H6"]),
    ("ethene", "Ethene", "C=C", ["alkene", "ethylene", "C2H4"]),
    ("acetylene", "Acetylene", "C#C", ["alkyne", "ethyne", "C2H2"]),
    ("benzene", "Benzene", "c1ccccc1", ["aromatic", "arene", "C6H6"]),
]
# Fragments are whole-molecule templates with an explicit anchor and leaving hydrogen.
FRAGMENTS = [
    ("methyl", "Methyl", "C", 0, "single", ["alkyl", "CH3", "-CH3"]),
    ("vinyl", "Vinyl", "C=C", 0, "single", ["alkenyl", "ethenyl", "-CH=CH2"]),
    ("ethynyl", "Ethynyl", "C#C", 0, "single", ["alkynyl", "-C≡CH"]),
    ("phenyl", "Phenyl", "c1ccccc1", 0, "single", ["aryl", "-C6H5"]),
]

BOND_ORDER = {
    Chem.BondType.SINGLE: "single",
    Chem.BondType.DOUBLE: "double",
    Chem.BondType.TRIPLE: "triple",
    Chem.BondType.AROMATIC: "aromatic",
}


def embed(smiles: str) -> tuple[Chem.Mol, str]:
    mol = Chem.AddHs(Chem.MolFromSmiles(smiles))
    params = AllChem.ETKDGv3()
    params.randomSeed = SEED
    if AllChem.EmbedMolecule(mol, params) != 0:
        raise RuntimeError(f"Embedding failed for {smiles}")
    method = "ETKDGv3"
    if AllChem.MMFFHasAllMoleculeParams(mol):
        if AllChem.MMFFOptimizeMolecule(mol, mmffVariant="MMFF94", maxIters=2000) != 0:
            raise RuntimeError(f"MMFF did not converge for {smiles}")
        method += "+MMFF94"
    else:
        AllChem.UFFOptimizeMolecule(mol, maxIters=2000)
        method += "+UFF"
    return mol, method


def to_document(mol: Chem.Mol, doc_id: str, name: str, provenance: dict) -> dict:
    conf = mol.GetConformer()
    atoms, pos, bonds = [], {}, []
    for a in mol.GetAtoms():
        aid = f"a{a.GetIdx() + 1}"
        atoms.append({"id": aid, "atomicNumber": a.GetAtomicNum(), "provenance": {"origin": "generated"}})
        p = conf.GetAtomPosition(a.GetIdx())
        pos[aid] = [p.x, p.y, p.z]
    n = mol.GetNumAtoms()
    for b in mol.GetBonds():
        bonds.append({
            "id": f"b{n + b.GetIdx() + 1}",
            "atomA": f"a{b.GetBeginAtomIdx() + 1}",
            "atomB": f"a{b.GetEndAtomIdx() + 1}",
            "order": BOND_ORDER[b.GetBondType()],
            "provenance": {"origin": "generated"},
        })
    return {
        "schemaVersion": 1,
        "id": doc_id,
        "revision": 0,
        "nextSerial": n + mol.GetNumBonds() + 1,
        "name": name,
        "graph": {"revision": 0, "atoms": atoms, "bonds": bonds},
        "conformer": {
            "id": "conf-1", "graphRevision": 0, "geometryRevision": 0, "unit": "angstrom",
            "cartPosByAtomId": pos, "provenance": provenance,
        },
        "electronicState": {"charge": 0, "multiplicity": 1},
    }


def provenance(smiles: str, method: str) -> dict:
    return {
        "origin": "generated",
        "source": f"SMILES {smiles}; {method}; AddHs",
        "software": "RDKit",
        "sourceVersion": rdkit.__version__,
        "seed": SEED,
        "license": "Generated data (RDKit BSD-3-Clause tool output)",
    }


# Formal charges for which allowed valences are tabulated. The isoelectronic rule stops being chemistry beyond
# |q| = 1 for these elements (F2- would borrow Na's list), so other charges are reported as unchecked instead.
TABULATED_CHARGES = (-1, 0, 1)


def allowed_valences(pt: Chem.PeriodicTable, z: int) -> dict[str, list[int]]:
    """Bond-order sums accepted without a valence warning, by formal charge.

    A neutral atom uses RDKit's valence list for its element (GetValenceList: S 2/4/6, P 3/5, ...). An atom with
    formal charge q uses the list of the isoelectronic element Z - q (N+ like C: 4; O- like F: 1; S+ like P: 3/5),
    the rule RDKit's valence model is built on. Z - q = 0 (a bare proton) has valence 0.
    """
    out: dict[str, list[int]] = {}
    for q in TABULATED_CHARGES:
        iso = z - q
        out[str(q)] = [0] if iso == 0 else sorted(v for v in pt.GetValenceList(iso) if v >= 0)
    return out


def main() -> None:
    pt = Chem.GetPeriodicTable()
    elements = [{
        "atomicNumber": z,
        "symbol": pt.GetElementSymbol(z),
        "name": pt.GetElementName(z),
        "covalentRadius": pt.GetRcovalent(z),
        "vdwRadius": pt.GetRvdw(z),
        "atomicWeight": pt.GetAtomicWeight(z),
        "typicalValence": pt.GetDefaultValence(z),
        "allowedValences": allowed_valences(pt, z),
    } for z in EDITOR_ELEMENTS]
    OUT_ELEMENTS.write_text(json.dumps({
        "provenance": {"source": "RDKit periodic table (GetRcovalent, GetRvdw, GetAtomicWeight, GetDefaultValence, GetValenceList); "
                                 "allowedValences for formal charge q are the valence list of the isoelectronic element Z - q",
                       "software": "RDKit", "sourceVersion": rdkit.__version__},
        "units": {"covalentRadius": "angstrom", "vdwRadius": "angstrom", "atomicWeight": "u"},
        "elements": elements,
    }, indent=2) + "\n")

    entries = []
    for mid, name, smi, tags in MOLECULES:
        mol, method = embed(smi)
        prov = provenance(smi, method)
        entries.append({
            "id": mid, "version": 1, "name": name, "kind": "wholeMolecule",
            "template": to_document(mol, f"lib-{mid}", name, prov),
            "attachmentSites": [], "provenance": prov, "tags": tags,
        })
    for fid, name, smi, anchor_idx, order, tags in FRAGMENTS:
        mol, method = embed(smi)
        anchor = mol.GetAtomWithIdx(anchor_idx)
        leaving = sorted(nb.GetIdx() for nb in anchor.GetNeighbors() if nb.GetAtomicNum() == 1)[0]
        prov = provenance(smi, method)
        entries.append({
            "id": fid, "version": 1, "name": name, "kind": "attachableFragment",
            "template": to_document(mol, f"lib-{fid}", name, prov),
            "attachmentSites": [{
                "id": "site-1",
                "anchorAtomId": f"a{anchor_idx + 1}",
                "leavingAtomIds": [f"a{leaving + 1}"],
                "allowedBondOrders": [order],
            }],
            "provenance": prov, "tags": tags,
        })
    OUT_LIBRARY.write_text(json.dumps({"libraryVersion": 1, "entries": entries}, indent=2) + "\n")
    print(f"Wrote {len(elements)} elements and {len(entries)} library entries.")


if __name__ == "__main__":
    main()
