"""Generate the lazily loaded molecule catalog (data/library/catalog/) from scripts/catalog_molecules.py.

Recipe, recorded in every molecule file's provenance:
  curated isomeric SMILES -> RDKit sanitization and checks (editor elements only, net charge 0, no radicals,
  PubChem identity record accepted) -> AddHs -> ETKDGv3 conformers (fixed seed, one thread) -> MMFF94
  optimization of every conformer (UFF when MMFF94 lacks parameters) -> lowest-energy conformer ->
  centroid at the origin and principal axes along x, y, z (a proper rotation, so chirality is kept) ->
  coordinates rounded to 1e-4 Å -> Kekulé bond orders -> InChIKey recomputed from the stored 3D structure
  (stereo perceived from coordinates) must equal the curated SMILES' InChIKey.
Geometries are force-field conformers, NOT experimental structures, except for the small molecules listed in
scripts/catalog_reference_geometries.py: there the force-field conformer is re-optimized with the experimental
bond lengths and angles (NIST CCCBDB) held fixed, or, for impose=False, only checked against them. Units: Å.

Output (read by packages/chemistry-data/src/catalog.ts):
  data/library/catalog/index.json          small index for listing and search (no geometry)
  data/library/catalog/molecules/<id>.json one file per molecule, loaded only when it is previewed or inserted

Run from the repository root with the API virtualenv (offline; the PubChem check is a separate step):
  services/api/.venv/bin/python scripts/generate_catalog.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import rdkit
from rdkit import Chem, RDLogger
from rdkit.Chem import AllChem, rdMolDescriptors, rdMolTransforms
from rdkit.Chem.EnumerateStereoisomers import EnumerateStereoisomers, StereoEnumerationOptions

sys.path.insert(0, str(Path(__file__).resolve().parent))
from catalog_molecules import BUNDLED, CATEGORIES, M, Molecule  # noqa: E402
from catalog_reference_geometries import (  # noqa: E402
    FORCE_FIELD_ANGLE_TOL, FORCE_FIELD_BOND_TOL, IMPOSED_ANGLE_TOL, IMPOSED_BOND_TOL, LINEAR, REFERENCES,
    SOURCE as REFERENCE_SOURCE, Coord, Reference)
from generate_library import EDITOR_ELEMENTS, SEED  # noqa: E402

RDLogger.DisableLog("rdApp.*")
ROOT = Path(__file__).resolve().parents[1]
LIBRARY = ROOT / "data" / "library" / "library.json"
CATALOG = ROOT / "data" / "library" / "catalog"
IDENTITY = CATALOG / "pubchem-identity.json"
MOLECULES = CATALOG / "molecules"
CATALOG_VERSION = 1
FORMAT_VERSION = 1
ENTRY_VERSION = 1
ORDER = {Chem.BondType.SINGLE: 1, Chem.BondType.DOUBLE: 2, Chem.BondType.TRIPLE: 3}
RESTRAINT_FORCE_CONSTANT = 1.0e8  # kcal/mol per Å² or per degree²: stiff enough to beat the force-field terms
LICENSE = "Generated data (RDKit BSD-3-Clause tool output); structure identity checked against PubChem (public domain NCBI service)"


class CatalogError(RuntimeError):
    pass


def hill_formula(zs: list[int]) -> str:
    """Same rules as the kernel's hillFormula: C, H, then the rest alphabetically; alphabetical when there is no C."""
    pt = Chem.GetPeriodicTable()
    counts: dict[str, int] = {}
    for z in zs:
        s = pt.GetElementSymbol(z)
        counts[s] = counts.get(s, 0) + 1
    fmt = lambda s: f"{s}{counts[s] if counts[s] > 1 else ''}"  # noqa: E731
    parts: list[str] = []
    has_c = "C" in counts
    if has_c:
        parts.append(fmt("C"))
        if "H" in counts:
            parts.append(fmt("H"))
    parts += [fmt(s) for s in sorted(counts) if not (has_c and s in ("C", "H"))]
    return "".join(parts)


def conformer_count(mol: Chem.Mol) -> int:
    return int(min(60, 10 + 5 * rdMolDescriptors.CalcNumRotatableBonds(mol)))


def lowest_conformer(mol: Chem.Mol) -> tuple[Chem.Mol, str, int]:
    """Embed conformers, optimize each, return a copy holding only the lowest-energy one."""
    n = conformer_count(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = SEED
    params.numThreads = 1
    cids = list(AllChem.EmbedMultipleConfs(mol, numConfs=n, params=params))
    if not cids:
        params.useRandomCoords = True
        cids = list(AllChem.EmbedMultipleConfs(mol, numConfs=n, params=params))
    if not cids:
        raise CatalogError("embedding failed")
    if AllChem.MMFFHasAllMoleculeParams(mol):
        results = AllChem.MMFFOptimizeMoleculeConfs(mol, numThreads=1, maxIters=10000, mmffVariant="MMFF94")
        ff = "MMFF94"
    elif AllChem.UFFHasAllMoleculeParams(mol):
        results = AllChem.UFFOptimizeMoleculeConfs(mol, numThreads=1, maxIters=10000)
        ff = "UFF"
    else:
        raise CatalogError("no force-field parameters (MMFF94 or UFF)")
    converged = [(energy, cid) for cid, (not_converged, energy) in zip(cids, results) if not_converged == 0]
    if not converged:
        raise CatalogError(f"{ff} did not converge for any of {len(cids)} conformers")
    best = min(converged)[1]
    out = Chem.Mol(mol, confId=best)
    return out, ff, len(cids)


def principal_frame(xyz: np.ndarray) -> np.ndarray:
    """Centre at the centroid and rotate onto principal axes (largest extent on x). det(R) = +1 (no mirroring)."""
    c = xyz - xyz.mean(axis=0)
    w, v = np.linalg.eigh(c.T @ c)
    axes = v[:, np.argsort(w)[::-1]].T  # rows: x, y, z axes
    for k in (0, 1):
        proj = c @ axes[k]
        skew = float(np.sum(proj ** 3))
        if abs(skew) < 1e-6:
            idx = int(np.argmax(np.abs(proj) > 1e-3)) if np.any(np.abs(proj) > 1e-3) else 0
            skew = float(proj[idx])
        if skew < 0:
            axes[k] = -axes[k]
    axes[2] = np.cross(axes[0], axes[1])
    return c @ axes.T


def stored_molecule(zs: list[int], charges: dict[int, int], bonds: list[list[int]], xyz: list[list[float]]) -> Chem.Mol:
    """RDKit molecule rebuilt from the stored data only (atoms, charges, Kekulé bonds, coordinates)."""
    rw = Chem.RWMol()
    for i, z in enumerate(zs):
        a = Chem.Atom(z)
        a.SetFormalCharge(charges.get(i, 0))
        a.SetNoImplicit(True)
        rw.AddAtom(a)
    for i, j, o in bonds:
        rw.AddBond(i, j, {1: Chem.BondType.SINGLE, 2: Chem.BondType.DOUBLE, 3: Chem.BondType.TRIPLE}[o])
    mol = rw.GetMol()
    Chem.SanitizeMol(mol)
    conf = Chem.Conformer(len(zs))
    for i, p in enumerate(xyz):
        conf.SetAtomPosition(i, p)
    mol.AddConformer(conf, assignId=True)
    return mol


def stored_inchikey(mol: Chem.Mol) -> str:
    """InChIKey of a stored_molecule with stereo perceived from the coordinates only."""
    mol = Chem.Mol(mol)
    Chem.AssignStereochemistryFrom3D(mol)
    return Chem.MolToInchiKey(mol)


def coordinate_atoms(mol: Chem.Mol, c: Coord) -> list[tuple[int, ...]]:
    """Distinct atom tuples a reference coordinate matches; a tuple and its reverse are the same coordinate."""
    patt = Chem.MolFromSmarts(c.smarts)
    if patt is None:
        raise CatalogError(f"reference SMARTS does not parse: {c.smarts}")
    found = {min(t, t[::-1]) for t in (tuple(m[k] for k in c.pattern_atoms)
                                         for m in mol.GetSubstructMatches(patt, uniquify=False, maxMatches=100000))}
    if not found:
        raise CatalogError(f"reference coordinate {c.kind} {c.smarts} matches no atoms")
    return sorted(found)


def measure(mol: Chem.Mol, c: Coord, atoms: tuple[int, ...]) -> float:
    conf = mol.GetConformer()
    if c.kind == "r":
        return rdMolTransforms.GetBondLength(conf, *atoms)
    if c.kind == "a":
        return rdMolTransforms.GetAngleDeg(conf, *atoms)
    return abs(rdMolTransforms.GetDihedralDeg(conf, *atoms))


def held(ref: Reference, c: Coord) -> bool:
    """Coordinates held at the experimental value during re-optimization (single-valued, not a 180° angle)."""
    return ref.impose and len(c.values) == 1 and not (c.kind == "a" and c.values[0] >= LINEAR)


def tolerance(ref: Reference, c: Coord) -> float:
    exact = ref.impose and len(c.values) == 1  # held, or a 180° angle the force field keeps linear
    if c.kind == "r":
        return IMPOSED_BOND_TOL if exact else FORCE_FIELD_BOND_TOL
    return IMPOSED_ANGLE_TOL if exact else FORCE_FIELD_ANGLE_TOL


def fully_experimental(ref: Reference | None) -> bool:
    return bool(ref and ref.impose and all(len(c.values) == 1 for c in ref.coords))


def impose_reference(mol: Chem.Mol, ff_name: str, ref: Reference) -> None:
    """Re-optimize the (single) conformer in place with the reference coordinates held at their values."""
    cid = mol.GetConformer().GetId()
    if ff_name == "MMFF94":
        ff = AllChem.MMFFGetMoleculeForceField(mol, AllChem.MMFFGetMoleculeProperties(mol, mmffVariant="MMFF94"), confId=cid)
        add = {"r": ff.MMFFAddDistanceConstraint, "a": ff.MMFFAddAngleConstraint, "d": ff.MMFFAddTorsionConstraint}
    else:
        ff = AllChem.UFFGetMoleculeForceField(mol, confId=cid)
        add = {"r": ff.UFFAddDistanceConstraint, "a": ff.UFFAddAngleConstraint, "d": ff.UFFAddTorsionConstraint}
    for c in ref.coords:
        if not held(ref, c):
            continue
        for atoms in coordinate_atoms(mol, c):
            v = c.values[0]
            if c.kind == "d":  # keep the handedness the force field chose (the sign is not part of the reference)
                v = v if rdMolTransforms.GetDihedralDeg(mol.GetConformer(cid), *atoms) >= 0 else -v
            add[c.kind](*atoms, False, v, v, RESTRAINT_FORCE_CONSTANT)
    ff.Initialize()
    if ff.Minimize(maxIts=100000) != 0:
        raise CatalogError(f"{ff_name} re-optimization with experimental coordinates did not converge")


def check_reference(mol: Chem.Mol, ref: Reference) -> None:
    """Every reference coordinate must agree with the stored geometry (tolerances in catalog_reference_geometries)."""
    problems = []
    for c in ref.coords:
        tol = tolerance(ref, c)
        got = sorted(measure(mol, c, t) for t in coordinate_atoms(mol, c))
        want = list(c.values) * len(got) if len(c.values) == 1 else sorted(c.values)
        if len(got) != len(want) or any(abs(g - w) > tol for g, w in zip(got, want)):
            problems.append(f"{c.kind} {c.smarts}: {[round(g, 4) for g in got]} vs {list(c.values)} (±{tol})")
    if problems:
        raise CatalogError(f"geometry differs from the experimental reference ({ref.ref}): " + "; ".join(problems))


def forced_stereo_key(mol: Chem.Mol) -> str | None:
    """InChIKey of the only stereoisomer that can be embedded in 3D, or None when there are several.

    Ring systems such as norbornane, adamantane or cubane have bridgehead configurations that InChI records
    (relative stereo) but that only one geometry can realise; a SMILES without stereo then still names exactly
    one 3D structure. RDKit enumerates the unassigned stereo elements and drops those that cannot be embedded.
    """
    opts = StereoEnumerationOptions(onlyUnassigned=True, tryEmbedding=True, unique=True, maxIsomers=256)
    keys = {Chem.MolToInchiKey(x) for x in EnumerateStereoisomers(Chem.Mol(mol), options=opts)}
    return keys.pop() if len(keys) == 1 else None


def build(entry: Molecule, identity: dict, retrieved: str) -> tuple[dict, dict]:
    mol = Chem.MolFromSmiles(entry.smiles)
    if mol is None:
        raise CatalogError("SMILES does not parse")
    key = Chem.MolToInchiKey(mol)
    rec = identity.get(entry.id)
    if not rec or not rec.get("accepted"):
        raise CatalogError("no accepted PubChem identity record (run scripts/verify_catalog_pubchem.py)")
    if rec["inchiKey"] != key:
        raise CatalogError(f"identity record is for {rec['inchiKey']}, SMILES gives {key}")
    bad = sorted({a.GetAtomicNum() for a in mol.GetAtoms()} - set(EDITOR_ELEMENTS))
    if bad:
        raise CatalogError(f"elements outside the editor set: {bad}")
    if sum(a.GetFormalCharge() for a in mol.GetAtoms()) != 0:
        raise CatalogError("net charge is not zero")
    if any(a.GetNumRadicalElectrons() for a in mol.GetAtoms()):
        raise CatalogError("radical electrons")
    if entry.category not in {c for c, _ in CATEGORIES} or entry.category == "essentials":
        raise CatalogError(f"bad category {entry.category}")

    molh = Chem.AddHs(mol)
    best, ff, n_conf = lowest_conformer(molh)
    ref = REFERENCES.get(entry.id)
    if ref and ref.impose:
        impose_reference(best, ff, ref)
    xyz = principal_frame(best.GetConformer().GetPositions())
    xyz = [[round(float(v), 4) + 0.0 for v in p] for p in xyz]  # + 0.0 turns -0.0 into 0.0
    Chem.Kekulize(best, clearAromaticFlags=True)
    zs = [a.GetAtomicNum() for a in best.GetAtoms()]
    charges = {a.GetIdx(): a.GetFormalCharge() for a in best.GetAtoms() if a.GetFormalCharge()}
    bonds = [[b.GetBeginAtomIdx(), b.GetEndAtomIdx(), ORDER[b.GetBondType()]] for b in best.GetBonds()]
    if (zs_e := sum(zs) - sum(charges.values())) % 2:
        raise CatalogError(f"odd electron count {zs_e}")
    stored = stored_molecule(zs, charges, bonds, xyz)
    key3d = stored_inchikey(stored)
    forced = False
    if key3d != key:
        # Accept only stereo that the SMILES leaves open and geometry forces; specified stereo must be reproduced.
        if any(c in entry.smiles for c in "@/\\") or forced_stereo_key(mol) != key3d:
            raise CatalogError(f"3D structure gives InChIKey {key3d}, SMILES gives {key} (stereo not reproduced)")
        forced = True
    if ref:
        check_reference(stored, ref)

    cid = rec["cid"] if rec["status"] != "stereo-parent-match" else rec["nameCid"]
    relation = {"match": "same InChIKey and name", "synonym-match": "same InChIKey; name listed as synonym",
                "stereo-parent-match": "stereo-unspecified parent; stereo from the name"}[rec["status"]]
    provenance = {
        "origin": "generated",
        "source": (f"SMILES {entry.smiles}; PubChem CID {cid} ({relation}, retrieved {retrieved}); "
                   f"ETKDGv3 {n_conf} conformers, {ff} lowest energy; AddHs; Kekulé bonds"
                   + ("; ring-forced stereo (the only embeddable stereoisomer)" if forced else "")
                   + (reference_note(ref) if ref else "")),
        "software": "RDKit",
        "sourceVersion": rdkit.__version__,
        "seed": SEED,
        "license": LICENSE,
    }
    molecule = {
        "formatVersion": FORMAT_VERSION,
        "id": entry.id,
        "version": ENTRY_VERSION,
        "name": entry.name,
        "geometryUnit": "angstrom",
        "atoms": zs,
        **({"formalCharges": {str(i): q for i, q in sorted(charges.items())}} if charges else {}),
        "xyz": xyz,
        "bonds": bonds,
        "inchiKey": key,
        **({"inchiKey3D": key3d} if forced else {}),
        "provenance": provenance,
    }
    index_entry = {
        "id": entry.id,
        "name": entry.name,
        "category": entry.category,
        "formula": hill_formula(zs),
        "atomCount": len(zs),
        "elements": sorted(set(zs)),
        **({"synonyms": list(entry.synonyms)} if entry.synonyms else {}),
        **({"tags": list(entry.tags)} if entry.tags else {}),
        **({"note": entry.note} if entry.note else {}),
        "pubchemCid": cid,
        **({"pubchemMatch": rec["status"]} if rec["status"] != "match" else {}),
        **({"geometry": "experimental"} if fully_experimental(ref) else {}),
    }
    return molecule, index_entry


def reference_note(ref: Reference) -> str:
    where = f"{REFERENCE_SOURCE}, CAS {ref.cas}, {ref.ref}, {ref.url}"
    loose = f"within ±{FORCE_FIELD_BOND_TOL} Å / ±{FORCE_FIELD_ANGLE_TOL}°"
    if not ref.impose:
        return f"; checked against the experimental geometry ({where}) {loose}"
    fixed = ", ".join(f"{c.kind} {c.smarts} {c.values[0]}" for c in ref.coords if held(ref, c))
    note = f"; re-optimized with experimental values held fixed ({where}): {fixed}"
    if checked := ", ".join(f"{c.kind} {c.smarts} {'/'.join(map(str, c.values))}" for c in ref.coords
                            if len(c.values) > 1):
        note += f"; checked {loose} (symmetry-distinct values SMARTS cannot assign): {checked}"
    return note + "; other coordinates from the force field"


def bundled_entries() -> list[dict]:
    lib = {e["id"]: e for e in json.loads(LIBRARY.read_text())["entries"]}
    out = []
    for mid, category, synonyms in BUNDLED:
        e = lib[mid]
        if e["kind"] != "wholeMolecule":
            raise CatalogError(f"bundled entry {mid} is not a whole molecule")
        zs = [a["atomicNumber"] for a in e["template"]["graph"]["atoms"]]
        out.append({"id": mid, "name": e["name"], "category": category, "formula": hill_formula(zs), "atomCount": len(zs),
                    "elements": sorted(set(zs)), "synonyms": synonyms, "bundled": True})
    return out


def main() -> None:
    ident = json.loads(IDENTITY.read_text())
    identity, retrieved = ident["entries"], ident["retrieved"]
    ids = [m.id for m in M]
    clash = (set(ids) & {b[0] for b in BUNDLED}) | {i for i in ids if ids.count(i) > 1}
    if clash:
        raise CatalogError(f"duplicate or bundled ids in the curated list: {sorted(clash)}")
    orphans = sorted(set(REFERENCES) - set(ids))
    if orphans:
        raise CatalogError(f"reference geometries for molecules not in the curated list: {orphans}")
    MOLECULES.mkdir(parents=True, exist_ok=True)
    index_entries = bundled_entries()
    failures = []
    for entry in M:
        try:
            molecule, idx = build(entry, identity, retrieved)
        except CatalogError as e:
            failures.append((entry.id, str(e)))
            print(f"FAIL {entry.id}: {e}", flush=True)
            continue
        (MOLECULES / f"{entry.id}.json").write_text(json.dumps(molecule, separators=(",", ":"), ensure_ascii=False) + "\n")
        index_entries.append(idx)
    keep = {f"{e['id']}.json" for e in index_entries if not e.get("bundled")}
    for stale in MOLECULES.glob("*.json"):
        if stale.name not in keep:
            stale.unlink()
    order = {c: i for i, (c, _) in enumerate(CATEGORIES)}
    index_entries.sort(key=lambda e: order[e["category"]])  # stable: curated order within a category
    (CATALOG / "index.json").write_text(json.dumps({
        "catalogVersion": CATALOG_VERSION,
        "formatVersion": FORMAT_VERSION,
        "generator": {"software": "RDKit", "sourceVersion": rdkit.__version__, "seed": SEED,
                      "recipe": "ETKDGv3 conformers, MMFF94 (UFF fallback) lowest energy, principal axes, Kekulé bonds"},
        "identity": {"service": ident["service"], "retrieved": retrieved},
        "categories": [{"id": c, "name": n} for c, n in CATEGORIES],
        "entries": index_entries,
    }, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"Wrote {len(index_entries)} index entries ({len(keep)} molecule files); {len(failures)} failures.")
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    main()
