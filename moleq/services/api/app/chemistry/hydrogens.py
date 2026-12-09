"""chemistry.completeHydrogens via RDKit: returns a *proposal* (never applied automatically).
Existing heavy-atom and hydrogen coordinates are never moved."""
from __future__ import annotations

from typing import Any, Dict, List

import rdkit
from rdkit import Chem
from rdkit.Geometry import Point3D

from ..config import CHEMISTRY_ELEMENTS
from ..errors import ApiError

_ORDERS = {"single": Chem.BondType.SINGLE, "double": Chem.BondType.DOUBLE, "triple": Chem.BondType.TRIPLE, "aromatic": Chem.BondType.AROMATIC}


def complete_hydrogens(atoms: List[Dict[str, Any]], bonds: List[Dict[str, Any]], target_ids: List[str] | None) -> Dict[str, Any]:
    if len(atoms) > 500:
        raise ApiError("RESOURCE_LIMIT", "Too many atoms for hydrogen completion.", 413)
    rw = Chem.RWMol()
    index: Dict[str, int] = {}
    for a in atoms:
        if a["atomicNumber"] not in CHEMISTRY_ELEMENTS:
            raise ApiError("UNSUPPORTED_ELEMENT", f"Element Z={a['atomicNumber']} is not supported by hydrogen completion "
                           f"(supported: {', '.join(CHEMISTRY_ELEMENTS.values())}).")
        at = Chem.Atom(int(a["atomicNumber"]))
        at.SetFormalCharge(int(a.get("formalCharge", 0)))
        index[a["id"]] = rw.AddAtom(at)
    for b in bonds:
        if b["atomA"] not in index or b["atomB"] not in index:
            raise ApiError("INVALID_STRUCTURE", f"Bond {b.get('id')} references a missing atom.")
        rw.AddBond(index[b["atomA"]], index[b["atomB"]], _ORDERS[b["order"]])
        if b["order"] == "aromatic":
            rw.GetAtomWithIdx(index[b["atomA"]]).SetIsAromatic(True)
            rw.GetAtomWithIdx(index[b["atomB"]]).SetIsAromatic(True)
    conf = Chem.Conformer(rw.GetNumAtoms())
    for a in atoms:
        x, y, z = a["position"]
        conf.SetAtomPosition(index[a["id"]], Point3D(float(x), float(y), float(z)))
    mol = rw.GetMol()
    mol.AddConformer(conf, assignId=True)
    try:
        Chem.SanitizeMol(mol)
    except Exception as e:  # RDKit raises various sanitization exceptions
        raise ApiError("INVALID_STRUCTURE", f"RDKit could not interpret the bonding (e.g. over-valent atom or partial aromatic ring): {e}",
                       suggestion="Fix bond orders before completing hydrogens.") from e
    targets = None if target_ids is None else [index[t] for t in target_ids if t in index]
    n_before = mol.GetNumAtoms()
    molh = Chem.AddHs(mol, addCoords=True, onlyOnAtoms=tuple(targets) if targets is not None else None)
    rev = {v: k for k, v in index.items()}
    proposals = []
    hconf = molh.GetConformer()
    for at in molh.GetAtoms():
        if at.GetIdx() < n_before:
            continue
        nb = at.GetNeighbors()[0].GetIdx()
        p = hconf.GetAtomPosition(at.GetIdx())
        proposals.append({"atomicNumber": 1, "position": [p.x, p.y, p.z], "bondedTo": rev[nb]})
    return {"proposals": proposals, "provenance": {"software": "RDKit", "version": rdkit.__version__, "method": "Chem.AddHs(addCoords=True) after SanitizeMol; valence from RDKit default valence model"}}
