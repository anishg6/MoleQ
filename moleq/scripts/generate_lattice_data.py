"""Generate MoleQ lattice data: material unit cells from the Crystallography Open Database (COD) and element facts.

Sources
  - COD (https://www.crystallography.net/cod/; official mirror https://qiserver.ugr.es/cod/): experimental crystal
    structures. The comment header of each COD CIF states its terms of use, in one of two forms:
      public domain:  "All data on this site have been placed in the public domain by the contributors."
      attribution:    "The file may be used within the scientific community so long as proper attribution is given
                       to the journal article from which the data were obtained." (entries COD received from AMCSD,
                       IUCr Journals or CrystalEye)
    The script refuses a CIF with neither statement, records the statement for every material, and with
    --public-domain-only drops the attribution entries. Redistributing attribution entries is a maintainer decision
    (docs/adr/0005-crystal-lattices.md); the app shows the journal citation of every material. Each material records
    the COD ID, the SVN revision and SHA-256 of the CIF it was made from, and the original publication.
  - RDKit periodic table: element symbols, names, van der Waals and covalent radii, atomic weights.

Pipeline (deterministic, no network unless --download is given):
  1. --download DIR: fetch the curated COD IDs (CURATED) into DIR, which must be a new empty directory.
  2. Parse each CIF with a small reader (no code is executed; symmetry operators are parsed as affine expressions).
  3. Place every asymmetric-unit site exactly on its special position: the mean of its images under the operators
     that map it onto itself within MERGE_TOLERANCE (its site-symmetry group), each brought back by a lattice
     translation. Published values such as 0.3333 for 1/3 are truncations of the exact special position; free
     coordinates are unchanged. The largest shift of each material is recorded (specialPositionShiftAngstrom).
  4. Expand the asymmetric unit with the listed symmetry operators into the conventional cell, merging images
     closer than MERGE_TOLERANCE (periodic). Checks: operators form a group, every image count equals the CIF's
     site multiplicity, occupancy 1 (no disorder), composition = Z x formula, no two atoms closer than 0.5 A.
     Fractional coordinates are stored to COORD_DECIMALS decimals.
  5. Write data/lattice/materials.json, data/lattice/elements.json and data/lattice/element-colors.json.

Run from the repository root with the API virtualenv (downloaded files are untrusted: run with -I):
  services/api/.venv/bin/python -I scripts/generate_lattice_data.py --download "$(mktemp -d)"
  services/api/.venv/bin/python -I scripts/generate_lattice_data.py --cif-dir DIR [--cif-dir DIR2 ...] [--public-domain-only]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
import time
import urllib.request
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "data" / "lattice"
USER_AGENT = "molecule-catalog-curation/1.0"
COD_CIF_URL = "https://qiserver.ugr.es/cod/{id}.cif"
COD_PAGE_URL = "https://www.crystallography.net/cod/{id}.html"
LICENSE_STATEMENTS = {  # COD header statement -> terms recorded for the material
    "public-domain": "All data on this site have been placed in the public domain by the contributors.",
    "attribution": "The file may be used within the scientific community so long as proper attribution is given to the journal "
                   "article from which the data were obtained.",
}
MERGE_TOLERANCE = 0.05  # A: symmetry images closer than this are the same atom (CIF coordinates carry ~1e-4 rounding)
MIN_DISTANCE = 0.5  # A: closer atoms mean a broken or disordered model
COORD_DECIMALS = 12  # stored fractional coordinates (special positions such as 1/3 are kept to this precision)
MAX_CIF_BYTES = 2_000_000

# Curated materials: (key, COD ID, display name, structure type, category, expected Hill formula, space-group number).
# Selection (recorded in docs/references.md): among COD entries with the expected formula and space group, coordinates,
# no error or duplicate flag and ambient pressure, an entry measured near room temperature from a structure study of
# the pure compound, reviewed by hand (automatic ranking picked polytypes, high-pressure series and unrelated papers).
# Left out: MgAl2O4 spinel (every COD entry refines Mg/Al inversion, i.e. partial occupancy; magnetite represents the
# spinel type), CrI3 (no COD entry), LiF (no entry passed review), TiNiSn (the two COD entries, 1523922 and 1540336,
# put Sn or Ti on the tetrahedral 4c site; the accepted half-Heusler structure has Ni there), Co2MnSi (the only entry,
# 1539797, is from a band-structure paper with a = 5.62 A, unlike the usual experimental value).
CURATED: list[tuple[str, str, str, str, str, str, int]] = [
    # Elements: R. W. G. Wyckoff, Crystal Structures, 2nd ed. (1963), via AMCSD; graphite and black phosphorus from dedicated studies.
    ("diamond", "9008564", "Diamond", "diamond", "element", "C", 227),
    ("graphite", "9011577", "Graphite", "graphite (AB)", "layered", "C", 194),
    ("silicon", "9008565", "Silicon", "diamond", "element", "Si", 227),
    ("germanium", "9008567", "Germanium", "diamond", "element", "Ge", 227),
    ("copper", "9008468", "Copper", "fcc", "element", "Cu", 225),
    ("aluminium", "9008460", "Aluminium", "fcc", "element", "Al", 225),
    ("silver", "9008459", "Silver", "fcc", "element", "Ag", 225),
    ("gold", "9008463", "Gold", "fcc", "element", "Au", 225),
    ("nickel", "9008476", "Nickel", "fcc", "element", "Ni", 225),
    ("platinum", "9008480", "Platinum", "fcc", "element", "Pt", 225),
    ("lead", "9008477", "Lead", "fcc", "element", "Pb", 225),
    ("iron", "9008536", "Iron (alpha)", "bcc", "element", "Fe", 229),
    ("tungsten", "9008558", "Tungsten", "bcc", "element", "W", 229),
    ("molybdenum", "9008543", "Molybdenum", "bcc", "element", "Mo", 229),
    ("chromium", "9008531", "Chromium", "bcc", "element", "Cr", 229),
    ("sodium", "9008545", "Sodium", "bcc", "element", "Na", 229),
    ("magnesium", "9008506", "Magnesium", "hcp", "element", "Mg", 194),
    ("titanium", "9008517", "Titanium (alpha)", "hcp", "element", "Ti", 194),
    ("zinc", "9008522", "Zinc", "hcp", "element", "Zn", 194),
    ("cobalt", "9008492", "Cobalt (alpha)", "hcp", "element", "Co", 194),
    ("black-phosphorus", "4307698", "Black phosphorus", "puckered layers", "layered", "P", 64),
    # Compounds.
    ("nacl", "9003308", "Sodium chloride (halite)", "rock salt", "compound", "Cl Na", 225),
    ("kcl", "9008651", "Potassium chloride (sylvite)", "rock salt", "compound", "Cl K", 225),
    ("mgo", "9000490", "Magnesium oxide (periclase)", "rock salt", "compound", "Mg O", 225),
    ("cscl", "9008789", "Caesium chloride", "CsCl", "compound", "Cl Cs", 221),
    ("caf2", "9007060", "Calcium fluoride (fluorite)", "fluorite", "compound", "Ca F2", 225),
    ("ceo2", "9009008", "Cerium dioxide (ceria)", "fluorite", "compound", "Ce O2", 225),
    ("gaas", "9008845", "Gallium arsenide", "zinc blende", "compound", "As Ga", 216),
    ("zns", "9000107", "Zinc sulfide (sphalerite)", "zinc blende", "compound", "S Zn", 216),
    ("inp", "9008852", "Indium phosphide", "zinc blende", "compound", "In P", 216),
    ("cdte", "9008840", "Cadmium telluride", "zinc blende", "compound", "Cd Te", 216),
    ("sic-3c", "9008856", "Silicon carbide (3C)", "zinc blende", "compound", "C Si", 216),
    ("bn-cubic", "9008834", "Boron nitride (cubic)", "zinc blende", "compound", "B N", 216),
    ("zno", "9004178", "Zinc oxide (zincite)", "wurtzite", "compound", "O Zn", 186),
    ("gan", "9008868", "Gallium nitride", "wurtzite", "compound", "Ga N", 186),
    ("aln", "9008860", "Aluminium nitride", "wurtzite", "compound", "Al N", 186),
    ("bn-hexagonal", "9008997", "Boron nitride (hexagonal)", "h-BN (AA')", "layered", "B N", 194),
    ("mos2", "9007660", "Molybdenum disulfide (2H)", "2H-MoS2", "layered", "Mo S2", 194),
    ("ws2", "9012191", "Tungsten disulfide (2H)", "2H-MoS2", "layered", "S2 W", 194),
    ("mose2", "2310945", "Molybdenum diselenide (2H)", "2H-MoS2", "layered", "Mo Se2", 194),
    ("wse2", "9012193", "Tungsten diselenide (2H)", "2H-MoS2", "layered", "Se2 W", 194),
    ("rutile", "9015662", "Titanium dioxide (rutile)", "rutile", "compound", "O2 Ti", 136),
    ("anatase", "9008213", "Titanium dioxide (anatase)", "anatase", "compound", "O2 Ti", 141),
    ("srtio3", "9006864", "Strontium titanate", "perovskite (cubic)", "compound", "O3 Sr Ti", 221),
    ("batio3", "1513252", "Barium titanate (tetragonal)", "perovskite (tetragonal)", "compound", "Ba O3 Ti", 99),
    ("corundum", "9008081", "Aluminium oxide (corundum)", "corundum", "compound", "Al2 O3", 167),
    ("hematite", "9000139", "Iron(III) oxide (hematite)", "corundum", "compound", "Fe2 O3", 167),
    ("quartz", "9013321", "Silicon dioxide (alpha-quartz)", "alpha-quartz", "compound", "O2 Si", 154),
    ("magnetite", "9007644", "Iron(II,III) oxide (magnetite)", "inverse spinel", "compound", "Fe3 O4", 227),
    ("calcite", "9000965", "Calcium carbonate (calcite)", "calcite", "compound", "C Ca O3", 167),
    ("pyrite", "7700358", "Iron disulfide (pyrite)", "pyrite", "compound", "Fe S2", 205),
    ("cuprite", "9007497", "Copper(I) oxide (cuprite)", "cuprite", "compound", "Cu2 O", 224),
    ("licoo2", "4505482", "Lithium cobalt oxide", "alpha-NaFeO2", "layered", "Co Li O2", 166),
    ("bi2se3", "9011965", "Bismuth selenide", "tetradymite", "layered", "Bi2 Se3", 166),
    ("cu3au", "9013496", "Copper-gold (Cu3Au)", "L1_2", "compound", "Au Cu3", 221),
    ("nial", "9008802", "Nickel aluminide (NiAl)", "B2 (CsCl)", "compound", "Al Ni", 221),
    # Examples for the A15, C15, half-Heusler, NiAs, L1_0 and CdI2 prototypes (entries before 1947 were not used: their
    # lattice constants may be in kX units).
    ("nb3sn", "1538679", "Niobium-tin (Nb3Sn)", "A15 (Cr3Si)", "compound", "Nb3 Sn", 223),
    ("mgcu2", "1563768", "Magnesium-copper (MgCu2)", "C15 Laves", "compound", "Cu2 Mg", 227),
    ("nisb", "1540367", "Nickel antimonide (NiSb)", "NiAs (B8_1)", "compound", "Ni Sb", 194),
    ("cuau", "9004223", "Copper-gold (CuAu, tetraauricupride)", "L1_0", "compound", "Au Cu", 123),
    ("cdi2", "1539851", "Cadmium iodide (CdI2)", "CdI2 (C6)", "layered", "Cd I2", 164),
]

FORMULA_TOKEN = re.compile(r"([A-Z][a-z]?)(\d*\.?\d*)")
NUMBER = re.compile(r"^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?:\(\d+\))?$")


class CifError(ValueError):
    pass


# ------------------------------------------------------------------------------------------------- CIF reading

def tokenize(text: str):
    """CIF 1.1 tokens: ('tag', name), ('loop', ''), ('data', name), ('value', text). Comments are dropped."""
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith(";"):
            buf = [line[1:]]
            i += 1
            while i < len(lines) and not lines[i].startswith(";"):
                buf.append(lines[i])
                i += 1
            if i >= len(lines):
                raise CifError("unterminated text field")
            i += 1
            yield ("value", "\n".join(buf).strip())
            continue
        j, n = 0, len(line)
        while j < n:
            c = line[j]
            if c.isspace():
                j += 1
                continue
            if c == "#":
                break
            if c in "'\"":
                k = j + 1
                while k < n and not (line[k] == c and (k + 1 == n or line[k + 1].isspace())):
                    k += 1
                yield ("value", line[j + 1:k])
                j = k + 1
                continue
            k = j
            while k < n and not line[k].isspace():
                k += 1
            tok = line[j:k]
            low = tok.lower()
            if tok.startswith("_"):
                yield ("tag", low)
            elif low == "loop_":
                yield ("loop", "")
            elif low.startswith("data_"):
                yield ("data", tok[5:])
            else:
                yield ("value", tok)
            j = k
        i += 1


def parse_cif(text: str) -> tuple[dict[str, str], list[tuple[list[str], list[list[str]]]]]:
    """Single-valued items and loops of the first data block."""
    items: dict[str, str] = {}
    loops: list[tuple[list[str], list[list[str]]]] = []
    toks = list(tokenize(text))
    blocks = 0
    i = 0
    while i < len(toks):
        kind, v = toks[i]
        if kind == "data":
            blocks += 1
            if blocks > 1:
                break
            i += 1
        elif kind == "loop":
            tags: list[str] = []
            i += 1
            while i < len(toks) and toks[i][0] == "tag":
                tags.append(toks[i][1])
                i += 1
            vals: list[str] = []
            while i < len(toks) and toks[i][0] == "value":
                vals.append(toks[i][1])
                i += 1
            if not tags or len(vals) % len(tags):
                raise CifError(f"loop {tags[:1]} has {len(vals)} values for {len(tags)} tags")
            loops.append((tags, [vals[k:k + len(tags)] for k in range(0, len(vals), len(tags))]))
        elif kind == "tag":
            if i + 1 >= len(toks) or toks[i + 1][0] != "value":
                raise CifError(f"tag {v} has no value")
            items[v] = toks[i + 1][1]
            i += 2
        else:
            i += 1
    return items, loops


def number(s: str | None) -> float | None:
    if s is None or s in ("?", "."):
        return None
    m = NUMBER.match(s.strip())
    if not m:
        raise CifError(f"not a number: {s!r}")
    return float(m.group(1))


def loop_with(loops, tag: str):
    for tags, rows in loops:
        if tag in tags:
            return [dict(zip(tags, r)) for r in rows]
    return None


SYMOP_TERM = re.compile(r"([+-]?)([^+-]+)")


def parse_symop(s: str) -> tuple[tuple[tuple[int, int, int], ...], tuple[Fraction, Fraction, Fraction]]:
    """'x+1/2,-y,z' -> rotation rows and translation, as exact integers and fractions. Nothing is evaluated."""
    parts = s.replace(" ", "").lower().split(",")
    if len(parts) != 3:
        raise CifError(f"symmetry operator {s!r} does not have three components")
    rows, trans = [], []
    for p in parts:
        row, t, consumed = [0, 0, 0], Fraction(0), ""
        for m in SYMOP_TERM.finditer(p):
            consumed += m.group(0)
            sign = -1 if m.group(1) == "-" else 1
            term = m.group(2)
            if term in ("x", "y", "z"):
                row["xyz".index(term)] += sign
            elif re.fullmatch(r"\d+/\d+", term):
                a, b = term.split("/")
                t += sign * Fraction(int(a), int(b))
            elif re.fullmatch(r"\d*\.\d+|\d+", term):
                t += sign * Fraction(term)
            else:
                raise CifError(f"unsupported symmetry term {term!r} in {s!r}")
        if consumed != p or not any(row):
            raise CifError(f"cannot read symmetry operator component {p!r}")
        if any(abs(x) > 1 for x in row):
            raise CifError(f"symmetry operator {s!r} is not a crystallographic operation")
        rows.append(tuple(row))
        trans.append(t % 1)
    return tuple(rows), tuple(trans)


def compose(a, b):
    """Operator a after b, translations mod 1."""
    ra, ta = a
    rb, tb = b
    r = tuple(tuple(sum(ra[i][k] * rb[k][j] for k in range(3)) for j in range(3)) for i in range(3))
    t = tuple((sum(ra[i][k] * tb[k] for k in range(3)) + ta[i]) % 1 for i in range(3))
    return r, t


def check_group(ops) -> None:
    keys = set(ops)
    if len(keys) != len(ops):
        raise CifError("duplicate symmetry operators")
    identity = (((1, 0, 0), (0, 1, 0), (0, 0, 1)), (Fraction(0), Fraction(0), Fraction(0)))
    if identity not in keys:
        raise CifError("symmetry operators do not include the identity")
    for a in ops:
        for b in ops:
            if compose(a, b) not in keys:
                raise CifError("symmetry operators are not closed under composition (incomplete list?)")


def cell_matrix(a, b, c, alpha, beta, gamma):
    """Standard crystallographic orientation: a along x, b in the xy-plane. Rows are the cell vectors (A)."""
    ca, cb, cg = (math.cos(math.radians(x)) for x in (alpha, beta, gamma))
    sg = math.sin(math.radians(gamma))
    cy = (ca - cb * cg) / sg
    cz = math.sqrt(max(0.0, 1 - cb * cb - cy * cy))
    return [[a, 0.0, 0.0], [b * cg, b * sg, 0.0], [c * cb, c * cy, c * cz]]


def frac_distance(m, f, g) -> float:
    d = [x - y - round(x - y) for x, y in zip(f, g)]
    v = [sum(d[k] * m[k][i] for k in range(3)) for i in range(3)]
    return math.sqrt(sum(x * x for x in v))


def on_special_position(f, ops, m) -> tuple[list[float], float]:
    """Site moved exactly onto its special position, and the shift (A).

    The operators g with g(f) = f + n (n a lattice vector) within MERGE_TOLERANCE form the site-symmetry group; once
    each is followed by its translation -n they form a finite group of affine maps, so the mean of the images of f is
    fixed by every one of them. For a general position the group is the identity alone and f is returned unchanged.
    """
    acc, count = [0.0, 0.0, 0.0], 0
    for rot, t in ops:
        g = [sum(rot[i][k] * f[k] for k in range(3)) + float(t[i]) for i in range(3)]
        if frac_distance(m, g, f) > MERGE_TOLERANCE:
            continue
        for i in range(3):
            acc[i] += g[i] - round(g[i] - f[i])
        count += 1
    if count == 0:  # the identity is always among the operators (check_group)
        raise CifError("site is not fixed by the identity operator")
    out = [x / count for x in acc]
    return out, frac_distance(m, out, f)


def stored(x: float) -> float:
    """Fractional coordinate wrapped into [0, 1) and rounded to COORD_DECIMALS decimals (never -0.0 or 1.0)."""
    y = round(x % 1.0, COORD_DECIMALS)
    return 0.0 if y >= 1.0 or y == 0.0 else y


def element_of(type_symbol: str | None, label: str, symbols: set[str]) -> str:
    raw = type_symbol if type_symbol not in (None, "?", ".") else label
    m = re.match(r"([A-Za-z]{1,2})", raw)
    if not m:
        raise CifError(f"cannot read element of site {label!r}")
    sym = m.group(1)
    sym = sym[0].upper() + sym[1:].lower()
    if sym not in symbols and sym[0] in symbols:
        sym = sym[0]
    if sym not in symbols:
        raise CifError(f"unknown element in site {label!r}")
    return sym


def hill_counts(formula: str) -> dict[str, float]:
    out: dict[str, float] = {}
    for sym, n in FORMULA_TOKEN.findall(formula.replace(" ", "")):
        out[sym] = out.get(sym, 0) + (float(n) if n else 1.0)
    return out


def license_terms(text: str) -> str:
    """Terms of use from the CIF's comment header (the '#' lines before the first data block), line wrapping undone."""
    header: list[str] = []
    for line in text.splitlines():
        if not line.startswith("#"):
            break
        header.append(line.lstrip("#").strip())
    flat = " ".join(" ".join(header).split())
    found = [k for k, statement in LICENSE_STATEMENTS.items() if statement in flat]
    if len(found) != 1:
        raise CifError("the CIF header does not state COD terms of use (public domain or attribution)")
    return found[0]


def read_material(text: str, symbols: set[str]) -> dict:
    terms = license_terms(text)
    items, loops = parse_cif(text)
    cod_id = items.get("_cod_database_code")
    if not cod_id or not re.fullmatch(r"\d{7}", cod_id):
        raise CifError("missing COD database code")
    rev = re.search(r"\$Revision:\s*(\d+)\s*\$", text)
    cell = {k: number(items.get(f"_cell_{t}")) for k, t in
            (("a", "length_a"), ("b", "length_b"), ("c", "length_c"), ("alpha", "angle_alpha"), ("beta", "angle_beta"), ("gamma", "angle_gamma"))}
    if any(v is None for v in cell.values()):
        raise CifError("incomplete cell parameters")
    m = cell_matrix(cell["a"], cell["b"], cell["c"], cell["alpha"], cell["beta"], cell["gamma"])
    sg_number = items.get("_space_group_it_number") or items.get("_symmetry_int_tables_number")
    sg_hm = items.get("_space_group_name_h-m_alt") or items.get("_symmetry_space_group_name_h-m")
    ops_rows = loop_with(loops, "_symmetry_equiv_pos_as_xyz") or loop_with(loops, "_space_group_symop_operation_xyz")
    if not ops_rows:
        raise CifError("no symmetry operator loop")
    ops = [parse_symop(r.get("_symmetry_equiv_pos_as_xyz") or r["_space_group_symop_operation_xyz"]) for r in ops_rows]
    check_group(ops)
    atom_rows = loop_with(loops, "_atom_site_fract_x")
    if not atom_rows:
        raise CifError("no atom-site loop")
    sites, max_shift = [], 0.0
    for r in atom_rows:
        label = r.get("_atom_site_label", "?")
        if (r.get("_atom_site_calc_flag") or "").lower() == "dum":
            raise CifError(f"dummy site {label}")
        occ = number(r.get("_atom_site_occupancy"))
        if occ is not None and abs(occ - 1) > 1e-3:
            raise CifError(f"site {label} has occupancy {occ} (disorder is not supported)")
        if r.get("_atom_site_disorder_assembly", ".") not in (".", "?") or r.get("_atom_site_disorder_group", ".") not in (".", "?"):
            raise CifError(f"site {label} is disordered")
        f = [number(r.get(f"_atom_site_fract_{t}")) for t in "xyz"]
        if any(v is None for v in f):
            raise CifError(f"site {label} lacks coordinates")
        sym = element_of(r.get("_atom_site_type_symbol"), label, symbols)
        f, shift = on_special_position(f, ops, m)
        max_shift = max(max_shift, shift)
        images: list[list[float]] = []
        for rot, t in ops:
            g = [(sum(rot[i][k] * f[k] for k in range(3)) + float(t[i])) % 1.0 for i in range(3)]
            g = [0.0 if x > 1 - 1e-9 else x for x in g]
            if all(frac_distance(m, g, h) > MERGE_TOLERANCE for h in images):
                images.append(g)
        # The CIF multiplicity is the Wyckoff multiplicity m; SHELXL-97 writes the site-symmetry order |G|/m instead
        # (e.g. 8 for Ba on 1a of P4mm). Either is accepted; the composition check below decides.
        mult = r.get("_atom_site_symmetry_multiplicity")
        if mult not in (None, "?", ".") and int(mult) not in (len(images), len(ops) // len(images)):
            raise CifError(f"site {label}: {len(images)} symmetry images, CIF multiplicity {mult}")
        sites += [{"element": sym, "f": [stored(x) for x in g], "label": label[:32]} for g in images]
    # Composition = Z x formula.
    z_units = number(items.get("_cell_formula_units_z"))
    formula = items.get("_chemical_formula_sum", "")
    counts: dict[str, int] = {}
    for s in sites:
        counts[s["element"]] = counts.get(s["element"], 0) + 1
    want = hill_counts(formula)
    if not z_units or set(want) != set(counts) or any(abs(counts[e] - want[e] * z_units) > 1e-6 for e in want):
        raise CifError(f"composition {counts} does not match Z={z_units} x {formula!r}")
    for i, a in enumerate(sites):
        for b in sites[i + 1:]:
            if frac_distance(m, a["f"], b["f"]) < MIN_DISTANCE:
                raise CifError(f"atoms {a['label']} and {b['label']} closer than {MIN_DISTANCE} A")
    temp = number(items.get("_cell_measurement_temperature")) or number(items.get("_diffrn_ambient_temperature"))
    authors = [r["_publ_author_name"] for r in (loop_with(loops, "_publ_author_name") or [])]
    if not authors and items.get("_publ_author_name"):
        authors = [items["_publ_author_name"]]
    pages = "-".join(p for p in (items.get("_journal_page_first"), items.get("_journal_page_last")) if p and p not in ("?", "."))
    return {
        "codId": cod_id,
        "terms": terms,
        "revision": int(rev.group(1)) if rev else None,
        "spaceGroup": {"hm": re.sub(r"\s+", " ", sg_hm or "?").strip(), "number": int(sg_number) if sg_number and sg_number.isdigit() else None},
        "cell": {k: v for k, v in cell.items()},
        "Z": int(z_units),
        "formula": formula.strip(),
        "temperatureK": temp,
        "sites": sites,
        "specialPositionShiftAngstrom": float(f"{max_shift:.3g}"),
        "citation": {
            "authors": authors,
            "title": re.sub(r"\s+", " ", items.get("_publ_section_title", "")).strip(),
            "journal": items.get("_journal_name_full", "").strip(),
            "year": int(items["_journal_year"]) if items.get("_journal_year", "").isdigit() else None,
            "volume": items.get("_journal_volume", "").strip(),
            "pages": pages,
            "doi": items.get("_journal_paper_doi", "").strip() or None,
        },
    }


# ------------------------------------------------------------------------------------------------ element data

# Elements outside the named colors (H, C, N, O, P, S, Cl) are drawn in the dark red / pink / maroon family
# (maintainer standard, data/library/element-colors.json). F, Br and I keep their editor colors. Others take a
# CSS named color (CSS Color Module Level 4) from this family, chosen so the elements of each material differ.
FAMILY = [
    ("crimson", "#DC143C"), ("mediumvioletred", "#C71585"), ("palevioletred", "#DB7093"), ("indianred", "#CD5C5C"),
    ("firebrick", "#B22222"), ("lightcoral", "#F08080"), ("pink", "#FFC0CB"), ("darkred", "#8B0000"),
]
FAMILY_NAMES = {"crimson": "crimson", "mediumvioletred": "violet red", "palevioletred": "pale violet red", "indianred": "indian red",
                "firebrick": "brick red", "lightcoral": "light coral", "pink": "pink", "darkred": "dark red"}


def rgb(h: str) -> tuple[int, int, int]:
    return int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)


def color_distance(a: str, b: str) -> float:
    return math.dist(rgb(a), rgb(b))


def element_colors(materials: list[dict], pt) -> dict:
    editor = json.loads((ROOT / "data" / "library" / "element-colors.json").read_text())
    colors = {int(z): c for z, c in editor["colors"].items()}
    names = {int(z): n for z, n in editor["names"].items()}
    groups = [sorted({pt.GetAtomicNumber(s["element"]) for s in m["sites"]}) for m in materials]
    order = sorted({z for g in groups for z in g if z not in colors})
    for z in order:  # greedy, deterministic: the family color farthest from the elements sharing a material
        others = [colors[o] for g in groups if z in g for o in g if o in colors]
        best = max(FAMILY, key=lambda c: (min((color_distance(c[1], o) for o in others), default=1e9), -FAMILY.index(c)))
        colors[z], names[z] = best[1], FAMILY_NAMES[best[0]]
    for z in range(1, 104):  # every other element: by atomic number
        if z not in colors:
            c = FAMILY[z % len(FAMILY)]
            colors[z], names[z] = c[1], FAMILY_NAMES[c[0]]
    return {
        "provenance": {
            "standard": editor["provenance"]["standard"],
            "rule": "Editor elements keep data/library/element-colors.json. Every other element takes a CSS named color from the dark red / "
                    "pink / maroon family: elements of the lattice materials greedily (the family color farthest from the other elements of the "
                    "same material), the rest by atomic number.",
            "source": "CSS Color Module Level 4 named colors (W3C); Jmol CPK values for the editor elements (see data/library/element-colors.json).",
            "note": "Display convention, not a physical property. Hex sRGB.",
        },
        "colors": {str(z): colors[z] for z in sorted(colors)},
        "names": {str(z): names[z] for z in sorted(names)},
    }


def element_table(pt) -> dict:
    import rdkit
    return {
        "provenance": {"source": "RDKit periodic table (GetElementSymbol, GetElementName, GetRvdw, GetRcovalent, GetAtomicWeight)",
                       "software": "RDKit", "sourceVersion": rdkit.__version__},
        "units": {"covalentRadius": "angstrom", "vdwRadius": "angstrom", "atomicWeight": "u"},
        "elements": [{"z": z, "symbol": pt.GetElementSymbol(z), "name": pt.GetElementName(z), "vdwRadius": pt.GetRvdw(z),
                      "covalentRadius": pt.GetRcovalent(z), "atomicWeight": pt.GetAtomicWeight(z)} for z in range(1, 104)],
    }


# --------------------------------------------------------------------------------------------------------- main

def download(directory: Path) -> None:
    if not directory.is_dir() or any(directory.iterdir()):
        sys.exit(f"{directory} must be an existing empty directory")
    for key, cod_id, *_ in CURATED:
        req = urllib.request.Request(COD_CIF_URL.format(id=cod_id), headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=90) as r:
            body = r.read(MAX_CIF_BYTES + 1)
        if len(body) > MAX_CIF_BYTES:
            sys.exit(f"{cod_id}: CIF larger than {MAX_CIF_BYTES} bytes")
        (directory / f"{cod_id}.cif").write_bytes(body)
        print(f"downloaded {key} ({cod_id})")
        time.sleep(0.4)


def main() -> None:
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--download", type=Path, help="new empty directory for the CIFs (then generates from it)")
    g.add_argument("--cif-dir", type=Path, action="append", help="directory with <COD ID>.cif files (repeatable)")
    ap.add_argument("--public-domain-only", action="store_true", help="drop materials whose COD terms require attribution")
    args = ap.parse_args()
    cif_dirs = [args.download] if args.download else args.cif_dir
    if args.download:
        download(args.download)
    from rdkit import Chem
    pt = Chem.GetPeriodicTable()
    symbols = {pt.GetElementSymbol(z) for z in range(1, 104)}
    materials, failures = [], []
    for key, cod_id, name, structure, category, formula, sg in CURATED:
        try:
            path = next((d / f"{cod_id}.cif" for d in cif_dirs if (d / f"{cod_id}.cif").is_file()), None)
            if path is None:
                raise CifError("CIF not found in the given directories")
            raw = path.read_bytes()
            if len(raw) > MAX_CIF_BYTES:
                raise CifError("CIF too large")
            m = read_material(raw.decode("utf-8", errors="strict"), symbols)
            if m["codId"] != cod_id:
                raise CifError(f"file {cod_id}.cif holds COD {m['codId']}")
            if m["spaceGroup"]["number"] != sg:
                raise CifError(f"space group {m['spaceGroup']} is not {sg}")
            if hill_counts(m["formula"]) != hill_counts(formula):
                raise CifError(f"formula {m['formula']!r} is not {formula!r}")
        except (CifError, OSError, UnicodeDecodeError) as e:
            failures.append(f"{key} (COD {cod_id}): {e}")
            continue
        if args.public_domain_only and m["terms"] != "public-domain":
            print(f"{key:18s} COD {cod_id}  skipped: attribution terms")
            continue
        for s in m["sites"]:
            s["z"] = pt.GetAtomicNumber(s["element"])
        materials.append({
            "key": key, "name": name, "structureType": structure, "category": category, **m,
            "cod": {"id": cod_id, "url": COD_PAGE_URL.format(id=cod_id), "revision": m["revision"], "sha256": hashlib.sha256(raw).hexdigest(),
                    "terms": m["terms"], "statement": LICENSE_STATEMENTS[m["terms"]]},
        })
        del materials[-1]["codId"], materials[-1]["revision"], materials[-1]["terms"]
        print(f"{key:18s} COD {cod_id}  {m['spaceGroup']['hm']:12s} a={m['cell']['a']:.4f}  {len(m['sites'])} atoms/cell  {m['terms']}")
    if failures:
        sys.exit("failed:\n  " + "\n  ".join(failures))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "materials.json").write_text(json.dumps({
        "provenance": {
            "source": "Crystallography Open Database (COD), via the mirror https://qiserver.ugr.es/cod/",
            "citation": "Grazulis S. et al. (2012) Crystallography Open Database (COD): an open-access collection of crystal structures and platform "
                        "for world-wide collaboration. Nucleic Acids Research 40, D420-D427. doi:10.1093/nar/gkr900",
            "license": "Per material (cod.terms, cod.statement): the terms stated in the header of its COD CIF. 'public-domain' entries "
                       "were placed in the public domain by the contributors; 'attribution' entries may be used within the scientific "
                       "community with attribution to the journal article (citation). Shown with every material in the app.",
            "generator": "scripts/generate_lattice_data.py",
            "units": {"cell lengths": "angstrom", "cell angles": "degree", "temperature": "kelvin"},
            "note": "Conventional cells expanded from each CIF's asymmetric unit with its symmetry operators. Experimental structures. "
                    "Sites on special positions are placed exactly on them (mean over the site-symmetry group; published values such "
                    "as 0.3333 are truncated 1/3); free coordinates as published. specialPositionShiftAngstrom is each material's "
                    f"largest such shift. Fractional coordinates to {COORD_DECIMALS} decimals.",
        },
        "materials": materials,
    }, indent=1, ensure_ascii=False) + "\n")
    (OUT_DIR / "elements.json").write_text(json.dumps(element_table(pt), indent=1) + "\n")
    (OUT_DIR / "element-colors.json").write_text(json.dumps(element_colors(materials, pt), indent=1) + "\n")
    print(f"wrote {len(materials)} materials")


if __name__ == "__main__":
    main()
