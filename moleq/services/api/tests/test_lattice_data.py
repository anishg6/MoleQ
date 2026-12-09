"""Tests for the lattice data (data/lattice/, scripts/generate_lattice_data.py).

The CIF reader is checked on small synthetic CIFs (no network). The shipped materials are checked independently of
the generator: nearest-neighbour distances against the closed-form values of their structure types (rock salt a/2,
CsCl a*sqrt(3)/2, diamond and zinc blende a*sqrt(3)/4, fcc a/sqrt(2), bcc a*sqrt(3)/2, hcp min(a, sqrt(a^2/3 + c^2/4)),
cubic perovskite a/2, fluorite a*sqrt(3)/4, graphite and h-BN layers a/sqrt(3)), textbook coordination numbers,
composition = Z x formula, licence statements and distinct display colours within each material.
"""
from __future__ import annotations

import itertools
import json
import math
from collections import Counter
from functools import cache
from pathlib import Path

import numpy as np
import pytest
from rdkit import Chem

import generate_lattice_data as gen

REPO = Path(__file__).resolve().parents[3]
DATA = REPO / "data" / "lattice"
MATERIALS = json.loads((DATA / "materials.json").read_text())["materials"]
BY_KEY = {m["key"]: m for m in MATERIALS}
PT = Chem.GetPeriodicTable()
SYMBOLS = {PT.GetElementSymbol(z) for z in range(1, 104)}

# Special positions are exact (the generator removes the truncation of values such as 0.3333); cell lengths carry
# <= 5 significant digits and free coordinates 4-5 decimals as published, so distances agree with the closed forms
# of their structure types to ~1e-4 A.
DISTANCE_TOL = 2e-4

PD_HEADER = """#------------------------------------------------------------------------------
#$Date: 2016-02-14 05:40:26 +0100 (Sun 14 de Feb de 2016) $
#$Revision: 176432 $
#$URL: svn://www.crystallography.net/cod/cif/4/30/76/4307698.cif $
#------------------------------------------------------------------------------
#
# This file is available in the Crystallography Open Database (COD),
# http://www.crystallography.net/
#
# All data on this site have been placed in the public domain by the
# contributors.
#
"""
ATTRIBUTION_HEADER = """#------------------------------------------------------------------------------
#$Revision: 291735 $
#------------------------------------------------------------------------------
#
# This file is available in the Crystallography Open Database (COD),
# http://www.crystallography.net/. The original data for this entry
# were provided the American Mineralogist Crystal Structure Database,
# http://rruff.geo.arizona.edu/AMS/amcsd.php
#
# The file may be used within the scientific community so long as
# proper attribution is given to the journal article from which the
# data were obtained.
#
"""
P_1BAR = ["x,y,z", "-x,-y,-z"]
P21C = ["x,y,z", "-x,y+1/2,-z+1/2", "-x,-y,-z", "x,-y+1/2,z+1/2"]
P6 = ["x,y,z", "-y,x-y,z", "-x+y,-x,z", "-x,-y,z", "y,-x+y,z", "x-y,x,z"]
ORTHO_CELL = ("4.0(1)", "5.0", "6.0", "90", "90", "90")


def cif(ops=P_1BAR, sites=None, header=PD_HEADER, formula="Cl Cs O2", z=1, extra="", cell=ORTHO_CELL) -> str:
    sites = sites if sites is not None else [
        ("Cs1", "Cs", "0", "0", "0", "1", "1"),
        ("Cl1", "Cl", "0.5", "0.5", "0.5", "1", "1"),
        ("O1", "O", "0.2", "0.3", "0.4", "1", "2"),
    ]
    ops_txt = "\n".join(f"'{o}'" for o in ops)
    site_txt = "\n".join(" ".join(s) for s in sites)
    return f"""{header}data_1000000
loop_
_publ_author_name
'O'Neill, H. St C.'
'Smith, A.'
_publ_section_title
;
 A synthetic test structure # not a comment inside a text field
;
_journal_name_full               'Test Journal'
_journal_volume                  12
_journal_year                    2001
_journal_page_first              1
_journal_page_last               9
_chemical_formula_sum            '{formula}'
_space_group_IT_number           2
_symmetry_space_group_name_H-M   'P -1'
_cell_length_a                   {cell[0]}
_cell_length_b                   {cell[1]}
_cell_length_c                   {cell[2]}
_cell_angle_alpha                {cell[3]}
_cell_angle_beta                 {cell[4]}
_cell_angle_gamma                {cell[5]}
_cell_formula_units_Z            {z}
_cell_measurement_temperature    293(2)
_cod_database_code               1000000
{extra}
loop_
_symmetry_equiv_pos_as_xyz
{ops_txt}
loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
_atom_site_symmetry_multiplicity
{site_txt}
"""


# ------------------------------------------------------------------------------------------------ CIF reading

def test_reads_a_synthetic_structure():
    m = gen.read_material(cif(), SYMBOLS)
    assert m["codId"] == "1000000" and m["terms"] == "public-domain" and m["revision"] == 176432
    assert m["cell"]["a"] == 4.0 and m["temperatureK"] == 293.0 and m["Z"] == 1
    assert Counter(s["element"] for s in m["sites"]) == {"Cs": 1, "Cl": 1, "O": 2}
    oxygens = sorted(s["f"] for s in m["sites"] if s["element"] == "O")
    assert oxygens == [[0.2, 0.3, 0.4], [0.8, 0.7, 0.6]]  # inversion image, wrapped into [0, 1)
    c = m["citation"]
    assert c["authors"] == ["O'Neill, H. St C.", "Smith, A."]  # a quote closes only before whitespace
    assert c["title"] == "A synthetic test structure # not a comment inside a text field"
    assert (c["journal"], c["year"], c["volume"], c["pages"]) == ("Test Journal", 2001, "12", "1-9")


def test_licence_terms_come_from_the_header_with_wrapping_undone():
    assert gen.read_material(cif(header=ATTRIBUTION_HEADER), SYMBOLS)["terms"] == "attribution"
    with pytest.raises(gen.CifError, match="terms of use"):
        gen.read_material(cif(header="# no statement\n"), SYMBOLS)
    # A statement inside the data, after the header, does not count.
    with pytest.raises(gen.CifError, match="terms of use"):
        gen.read_material(cif(header="#\n", extra="_note '" + gen.LICENSE_STATEMENTS["public-domain"] + "'"), SYMBOLS)


def test_symmetry_operators_are_parsed_never_evaluated():
    rot, t = gen.parse_symop("-x+1/2, y-0.25 ,Z")
    assert rot == ((-1, 0, 0), (0, 1, 0), (0, 0, 1))
    assert [float(v) for v in t] == [0.5, 0.75, 0.0]
    for bad in ("x,y", "x*2,y,z", "__import__('os'),y,z", "x+x,y,z", "1/2,y,z", "x,y,z+a"):
        with pytest.raises(gen.CifError):
            gen.parse_symop(bad)


def test_symmetry_operators_must_form_a_group():
    four = gen.read_material(cif(ops=P21C, sites=[("O1", "O", "0.1", "0.2", "0.3", "1", "4")], formula="O4"), SYMBOLS)
    assert len(four["sites"]) == 4
    with pytest.raises(gen.CifError, match="closed"):
        gen.read_material(cif(ops=P21C[:3]), SYMBOLS)
    with pytest.raises(gen.CifError, match="identity"):
        gen.read_material(cif(ops=["-x,-y,-z"]), SYMBOLS)


def test_multiplicity_accepts_wyckoff_or_shelxl_site_symmetry_order():
    # P-1 has |G| = 2: Cs on 1a has Wyckoff multiplicity 1, which SHELXL-97 writes as |G|/m = 2.
    shelx = [("Cs1", "Cs", "0", "0", "0", "1", "2"), ("Cl1", "Cl", "0.5", "0.5", "0.5", "1", "2"), ("O1", "O", "0.2", "0.3", "0.4", "1", "1")]
    assert len(gen.read_material(cif(sites=shelx), SYMBOLS)["sites"]) == 4
    with pytest.raises(gen.CifError, match="multiplicity 3"):
        gen.read_material(cif(sites=[("Cs1", "Cs", "0", "0", "0", "1", "3"), *shelx[1:]]), SYMBOLS)


def test_special_positions_are_made_exact_and_free_coordinates_kept():
    # P6: C on 2b (1/3, 2/3, z), published as 0.33333 / 0.66667; O on the general position 6d.
    sites = [("C1", "C", "0.33333", "0.66667", "0.1", "1", "2"), ("O1", "O", "0.3", "0.1", "0.3", "1", "6")]
    m = gen.read_material(cif(ops=P6, sites=sites, formula="C O3", z=2, cell=("3.0", "3.0", "5.0", "90", "90", "120")), SYMBOLS)
    carbon = sorted(tuple(s["f"]) for s in m["sites"] if s["element"] == "C")
    assert len(carbon) == 2
    for got, want in zip(carbon, [(1 / 3, 2 / 3, 0.1), (2 / 3, 1 / 3, 0.1)]):
        assert got == pytest.approx(want, abs=1e-12)
    oxygen = [s["f"] for s in m["sites"] if s["element"] == "O"]
    assert len(oxygen) == 6 and [0.3, 0.1, 0.3] in oxygen
    du, dv = 1 / 3 - 0.33333, 2 / 3 - 0.66667  # |du a1 + dv a2| with gamma = 120 deg
    assert m["specialPositionShiftAngstrom"] == pytest.approx(3.0 * math.sqrt(du * du + dv * dv - du * dv), rel=1e-2)
    assert gen.read_material(cif(), SYMBOLS)["specialPositionShiftAngstrom"] == 0.0


def test_disorder_composition_and_close_contacts_are_rejected():
    with pytest.raises(gen.CifError, match="occupancy"):
        gen.read_material(cif(sites=[("Cs1", "Cs", "0", "0", "0", "0.5", "1")], formula="Cs0.5"), SYMBOLS)
    with pytest.raises(gen.CifError, match="composition"):
        gen.read_material(cif(formula="Cl Cs O"), SYMBOLS)
    with pytest.raises(gen.CifError, match="closer than"):
        gen.read_material(cif(ops=["x,y,z"], sites=[("Cs1", "Cs", "0", "0", "0", "1", "1"), ("Cl1", "Cl", "0.05", "0", "0", "1", "1")],
                              formula="Cl Cs"), SYMBOLS)


# --------------------------------------------------------------------------------------------- shipped materials

def lattice(m: dict) -> np.ndarray:
    c = m["cell"]
    return np.array(gen.cell_matrix(c["a"], c["b"], c["c"], c["alpha"], c["beta"], c["gamma"]))


@cache
def distances(key: str) -> list[tuple[int, int, float]]:
    """(site i, site j, distance) for every pair within 4 A, periodic images included (translations -2..2)."""
    m = BY_KEY[key]
    cell = lattice(m)
    f = np.array([s["f"] for s in m["sites"]])
    cart = f @ cell
    shifts = np.array(list(itertools.product(range(-2, 3), repeat=3))) @ cell
    out = []
    for i in range(len(cart)):
        d = np.linalg.norm(cart[None, :, None, :] + shifts[None, None, :, :] - cart[i][None, None, None, :], axis=-1)[0]
        for j, k in zip(*np.nonzero((d > 1e-6) & (d < 4.0))):
            out.append((i, int(j), float(d[j, k])))
    return out


def nearest(key: str) -> float:
    return min(d for *_, d in distances(key))


ROOT3, ROOT2 = math.sqrt(3), math.sqrt(2)
CLOSED_FORM = {
    **dict.fromkeys(["nacl", "kcl", "mgo", "srtio3"], lambda c: c["a"] / 2),
    **dict.fromkeys(["cscl", "nial", "iron", "tungsten", "molybdenum", "chromium", "sodium"], lambda c: c["a"] * ROOT3 / 2),
    **dict.fromkeys(["diamond", "silicon", "germanium", "gaas", "zns", "inp", "cdte", "sic-3c", "bn-cubic", "caf2", "ceo2"],
                    lambda c: c["a"] * ROOT3 / 4),
    **dict.fromkeys(["copper", "aluminium", "silver", "gold", "nickel", "platinum", "lead", "cu3au"], lambda c: c["a"] / ROOT2),
    **dict.fromkeys(["magnesium", "titanium", "zinc", "cobalt"], lambda c: min(c["a"], math.sqrt(c["a"] ** 2 / 3 + c["c"] ** 2 / 4))),
    **dict.fromkeys(["graphite", "bn-hexagonal"], lambda c: c["a"] / ROOT3),
    "nb3sn": lambda c: c["a"] / 2,  # A15: Nb chains along the cube axes
    "mgcu2": lambda c: c["a"] * ROOT2 / 4,  # C15: Cu-Cu in the corner-sharing tetrahedra
    "nisb": lambda c: min(c["c"] / 2, math.sqrt(c["a"] ** 2 / 3 + c["c"] ** 2 / 16)),  # B8_1: Ni-Ni along c or Ni-Sb
    "cuau": lambda c: min(c["a"], math.sqrt(c["a"] ** 2 / 2 + c["c"] ** 2 / 4)),  # L1_0 (primitive tetragonal setting)
}


@pytest.mark.parametrize("key", sorted(CLOSED_FORM))
def test_nearest_neighbour_distance_matches_the_structure_type(key):
    assert nearest(key) == pytest.approx(CLOSED_FORM[key](BY_KEY[key]["cell"]), abs=DISTANCE_TOL)


# (material, centre element, neighbour element, cutoff in A, neighbours of every such centre). Cutoffs sit in the gap
# between the first coordination shell and the next.
COORDINATION = [
    ("diamond", "C", "C", 1.8, 4), ("graphite", "C", "C", 1.6, 3), ("black-phosphorus", "P", "P", 2.5, 3),
    ("nacl", "Na", "Cl", 3.2, 6), ("cscl", "Cs", "Cl", 3.8, 8), ("caf2", "Ca", "F", 2.6, 8), ("caf2", "F", "Ca", 2.6, 4),
    ("gaas", "Ga", "As", 2.7, 4), ("zno", "Zn", "O", 2.2, 4), ("gan", "Ga", "N", 2.2, 4), ("aln", "Al", "N", 2.1, 4),
    ("bn-hexagonal", "B", "N", 1.6, 3), ("mos2", "Mo", "S", 2.7, 6), ("mos2", "S", "Mo", 2.7, 3), ("ws2", "W", "S", 2.7, 6),
    ("mose2", "Mo", "Se", 2.8, 6), ("wse2", "W", "Se", 2.8, 6),
    ("rutile", "Ti", "O", 2.2, 6), ("anatase", "Ti", "O", 2.2, 6), ("srtio3", "Ti", "O", 2.2, 6), ("batio3", "Ti", "O", 2.3, 6),
    ("corundum", "Al", "O", 2.1, 6), ("hematite", "Fe", "O", 2.3, 6), ("quartz", "Si", "O", 1.8, 4), ("quartz", "O", "Si", 1.8, 2),
    ("calcite", "C", "O", 1.4, 3), ("calcite", "Ca", "O", 2.6, 6), ("pyrite", "Fe", "S", 2.5, 6), ("cuprite", "Cu", "O", 2.0, 2),
    ("cuprite", "O", "Cu", 2.0, 4), ("licoo2", "Co", "O", 2.0, 6), ("licoo2", "Li", "O", 2.3, 6), ("bi2se3", "Bi", "Se", 3.2, 6),
    ("cu3au", "Au", "Cu", 2.9, 12), ("nial", "Ni", "Al", 2.6, 8),
    ("nb3sn", "Sn", "Nb", 3.1, 12), ("nb3sn", "Nb", "Nb", 2.8, 2), ("mgcu2", "Cu", "Cu", 2.6, 6), ("mgcu2", "Mg", "Mg", 3.2, 4),
    ("nisb", "Ni", "Sb", 2.8, 6), ("cuau", "Au", "Cu", 2.75, 8),
    ("cdi2", "Cd", "I", 3.1, 6),
]


@pytest.mark.parametrize("key,centre,other,cutoff,count", COORDINATION)
def test_coordination_numbers(key, centre, other, cutoff, count):
    sites = BY_KEY[key]["sites"]
    found = Counter(i for i, j, d in distances(key) if sites[i]["element"] == centre and sites[j]["element"] == other and d < cutoff)
    centres = [i for i, s in enumerate(sites) if s["element"] == centre]
    assert centres and all(found[i] == count for i in centres), {i: found[i] for i in centres}


def test_magnetite_has_tetrahedral_and_octahedral_iron():
    sites = BY_KEY["magnetite"]["sites"]
    shells = Counter()
    for i, s in enumerate(sites):
        if s["element"] == "Fe":
            shells[sum(1 for a, b, d in distances("magnetite") if a == i and sites[b]["element"] == "O" and d < 2.3)] += 1
    assert shells == {4: 8, 6: 16}  # inverse spinel Fe3O4: 8 tetrahedral (8a) and 16 octahedral (16d) Fe per cell


@pytest.mark.parametrize("m", MATERIALS, ids=lambda m: m["key"])
def test_material_records(m):
    assert m["cod"]["id"] in m["cod"]["url"] and len(m["cod"]["sha256"]) == 64
    assert m["cod"]["statement"] == gen.LICENSE_STATEMENTS[m["cod"]["terms"]]
    c = m["citation"]
    assert c["authors"] and c["journal"] and c["year"]
    counts = Counter(s["element"] for s in m["sites"])
    assert counts == {e: round(n * m["Z"]) for e, n in gen.hill_counts(m["formula"]).items()}
    for s in m["sites"]:
        assert PT.GetElementSymbol(s["z"]) == s["element"]
        assert all(0 <= x < 1 for x in s["f"])
    assert nearest(m["key"]) > 1.0  # no H in this set: every contact is a real bond or longer
    assert m["category"] in ("element", "compound", "layered")


def test_curated_list_and_data_agree():
    assert [m["key"] for m in MATERIALS] == [c[0] for c in gen.CURATED]
    assert len({m["cod"]["id"] for m in MATERIALS}) == len(MATERIALS)


def test_element_table_and_display_colours():
    elements = json.loads((DATA / "elements.json").read_text())["elements"]
    assert [e["z"] for e in elements] == list(range(1, 104))
    assert len({e["symbol"] for e in elements}) == 103
    colours = json.loads((DATA / "element-colors.json").read_text())
    editor = json.loads((REPO / "data" / "library" / "element-colors.json").read_text())["colors"]
    assert all(colours["colors"][z] == c for z, c in editor.items())  # the editor colours are kept
    assert set(colours["colors"]) == {str(z) for z in range(1, 104)}
    family = {h for _, h in gen.FAMILY}
    assert all(c in family for z, c in colours["colors"].items() if z not in editor)
    for m in MATERIALS:
        zs = sorted({s["z"] for s in m["sites"]})
        assert len({colours["colors"][str(z)] for z in zs}) == len(zs), m["key"]
