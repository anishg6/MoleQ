"""Experimental gas-phase geometries for small catalog molecules, used to check or replace force-field values.

Source: NIST Computational Chemistry Comparison and Benchmark DataBase (CCCBDB), NIST Standard Reference
Database 101, Release 22 (May 2022), experimental internal coordinates at
https://cccbdb.nist.gov/exp2x.asp?casno=<CAS>&charge=0 (retrieved 2026-12-08). `ref` is the reference label
CCCBDB gives for the coordinates, copied as shown (for example 1966Herzberg, 1979HUB/HER, NISTdiatomic, webbook,
Gurvich). Units: Å for bond lengths (r), degrees for angles (a) and dihedrals (d).

A coordinate is a SMARTS pattern matched on the explicit-hydrogen Kekulé molecule; `atoms` picks the pattern
atoms that define it (default: the first 2, 3 or 4). Every match must agree with the value. Coordinates with
several values (symmetry-distinct copies that SMARTS cannot tell apart) are compared as sorted lists and can
only be checked, not imposed.

`impose=True`: generate_catalog.py re-optimizes the force-field conformer with these bond lengths, angles and
dihedrals held at the experimental values (180° angles are left to the force field and checked), so the stored
structure reproduces the experimental geometry; every coordinate is then checked to IMPOSED_* tolerances.
`impose=False`: the force-field conformer is only checked, to FORCE_FIELD_* tolerances.
Why: MMFF94 and UFF give poor bond lengths for several small inorganic and cumulated molecules (for example
C=O 1.22 Å in CO2 against 1.162 Å measured), so a force-field conformer alone would misrepresent them.
"""
from __future__ import annotations

from dataclasses import dataclass

SOURCE = "NIST CCCBDB (SRD 101, Release 22) experimental geometry"
RETRIEVED = "2026-12-08"
FORCE_FIELD_BOND_TOL = 0.05  # Å
FORCE_FIELD_ANGLE_TOL = 5.0  # degrees, angles and dihedrals
IMPOSED_BOND_TOL = 0.002  # Å (coordinates are stored to 1e-4 Å)
IMPOSED_ANGLE_TOL = 0.2  # degrees
LINEAR = 179.9  # angles at or above this are not imposed (an angle restraint at 180° has no defined gradient)


@dataclass(frozen=True)
class Coord:
    kind: str  # "r" bond length, "a" angle, "d" dihedral (compared as absolute value)
    smarts: str
    values: tuple[float, ...]
    atoms: tuple[int, ...] | None = None

    @property
    def pattern_atoms(self) -> tuple[int, ...]:
        return self.atoms if self.atoms is not None else tuple(range({"r": 2, "a": 3, "d": 4}[self.kind]))


@dataclass(frozen=True)
class Reference:
    id: str
    cas: str
    ref: str
    coords: tuple[Coord, ...]
    impose: bool = True

    @property
    def url(self) -> str:
        return f"https://cccbdb.nist.gov/exp2x.asp?casno={self.cas}&charge=0"


def r(smarts: str, *values: float, atoms: tuple[int, ...] | None = None) -> Coord:
    return Coord("r", smarts, values, atoms)


def a(smarts: str, *values: float, atoms: tuple[int, ...] | None = None) -> Coord:
    return Coord("a", smarts, values, atoms)


def d(smarts: str, *values: float, atoms: tuple[int, ...] | None = None) -> Coord:
    return Coord("d", smarts, values, atoms)


_REFS = (
    Reference("water", "7732185", "1979Hoy/Bun:1", (r("[#8]-[#1]", 0.958), a("[#1]-[#8]-[#1]", 104.4776))),
    Reference("ammonia", "7664417", "1966Herzberg", (r("[#7]-[#1]", 1.012), a("[#1]-[#7]-[#1]", 106.67))),
    Reference("hydrogen-peroxide", "7722841", "1962Red/Ols:1311", (
        r("[#8]-[#1]", 0.950), r("[#8]-[#8]", 1.475), a("[#1]-[#8]-[#8]", 94.8), d("[#1]-[#8]-[#8]-[#1]", 119.8))),
    Reference("hydrazine", "302012", "1974Tsu/Ove:256", (
        r("[#7]-[#7]", 1.446), r("[#7]-[#1]", 1.016), a("[#1]-[#7]-[#1]", 106.0), a("[#1]-[#7]-[#7]", 108.85))),
    Reference("hydroxylamine", "7803498", "1972Tsu:167-174", (
        r("[#8]-[#1]", 0.962), r("[#7]-[#1]", 1.016), r("[#7]-[#8]", 1.453),
        a("[#1]-[#8]-[#7]", 101.37), a("[#1]-[#7]-[#8]", 107.01), a("[#1]-[#7]-[#1]", 103.25))),
    Reference("hydrogen-fluoride", "7664393", "NISTdiatomic", (r("[#1]-[#9]", 0.917),)),
    Reference("hydrogen-chloride", "7647010", "NISTdiatomic", (r("[#1]-[#17]", 1.275),)),
    Reference("hydrogen-bromide", "10035106", "NISTdiatomic", (r("[#1]-[#35]", 1.414),)),
    Reference("hydrogen-iodide", "10034852", "NISTdiatomic", (r("[#1]-[#53]", 1.609),)),
    Reference("hydrogen-sulfide", "7783064", "1975Coo/DeL:237", (r("[#16]-[#1]", 1.336), a("[#1]-[#16]-[#1]", 92.11))),
    Reference("phosphine", "7803512", "1966Herzberg", (r("[#15]-[#1]", 1.421), a("[#1]-[#15]-[#1]", 93.3))),
    Reference("hydrogen-cyanide", "74908", "1966Herzberg", (
        r("[#6]-[#1]", 1.064), r("[#6]#[#7]", 1.156), a("[#1]-[#6]#[#7]", 180.0))),
    Reference("carbon-monoxide", "630080", "NISTdiatomic", (r("[#6]#[#8]", 1.128),)),
    Reference("carbon-dioxide", "124389", "1966Herzberg", (r("[#6]=[#8]", 1.162), a("[#8]=[#6]=[#8]", 180.0))),
    Reference("carbonyl-sulfide", "463581", "1966Herzberg", (
        r("[#6]=[#8]", 1.16), r("[#6]=[#16]", 1.56), a("[#8]=[#6]=[#16]", 180.0))),
    Reference("carbon-disulfide", "75150", "1966Herzberg", (r("[#6]=[#16]", 1.554), a("[#16]=[#6]=[#16]", 180.0))),
    Reference("nitrogen", "7727379", "1979HUB/HER", (r("[#7]#[#7]", 1.098),)),
    Reference("nitrous-oxide", "10024972", "1966Herzberg", (
        r("[#7]#[#7]", 1.128), r("[#7]-[#8]", 1.184), a("[#7]#[#7]-[#8]", 180.0))),
    Reference("ozone", "10028156", "1966Herzberg", (r("[#8]~[#8]", 1.278), a("[#8]~[#8]~[#8]", 116.8))),
    # HNO3: the two terminal N-O bonds (1.211 Å cis to H, 1.199 Å trans) and the three O-N-O angles differ by
    # conformation, which SMARTS cannot express: those are checked as sorted lists, the rest are held. (CCCBDB's
    # 130.267° O-N-O does not match its own Cartesians, 131.07°; only the loose check is applied to it.)
    Reference("nitric-acid", "7697372", "1965Cox/Riv:3106", (
        r("[#8]-[#1]", 0.964), r("[#1]-[#8]-[#7]", 1.406, atoms=(1, 2)), r("[#7]~[#8;X1]", 1.199, 1.211),
        a("[#1]-[#8]-[#7]", 102.15), a("[#8]~[#7]~[#8]", 113.85, 115.0883, 130.267))),
    Reference("fluorine", "7782414", "1979HUB/HER", (r("[#9]-[#9]", 1.412),)),
    Reference("chlorine", "7782505", "1979HUB/HER", (r("[#17]-[#17]", 1.988),)),
    Reference("bromine", "7726956", "webbook", (r("[#35]-[#35]", 2.281),)),
    Reference("iodine", "7553562", "Gurvich", (r("[#53]-[#53]", 2.665),)),
    Reference("sulfur-dioxide", "7446095", "1966Herzberg", (r("[#16]=[#8]", 1.432), a("[#8]=[#16]=[#8]", 119.5))),
    Reference("sulfur-trioxide", "7446119", "1991Mey/Sut:710", (r("[#16]=[#8]", 1.418), a("[#8]=[#16]=[#8]", 120.0))),
    Reference("sulfuric-acid", "7664939", "1981Kuc/Sue:2561", (
        r("[#8]-[#1]", 0.970), r("[#1]-[#8]-[#16]", 1.574, atoms=(1, 2)), r("[#16]=[#8]", 1.422),
        a("[#1]-[#8]-[#16]", 108.5), a("[#1]-[#8]-[#16]-[#8]-[#1]", 101.3, atoms=(1, 2, 3)),
        a("[#8]=[#16]=[#8]", 123.3))),
    Reference("hypochlorous-acid", "7790923", "1986Dar/Ger117-130", (
        r("[#8]-[#1]", 0.973), r("[#8]-[#17]", 1.697), a("[#1]-[#8]-[#17]", 102.45))),
    Reference("cyanogen", "460195", "1966Herzberg", (
        r("[#6]-[#6]", 1.389), r("[#6]#[#7]", 1.154), a("[#7]#[#6]-[#6]", 180.0))),
    Reference("phosphorus-trichloride", "7719122", "1976Hellwege(II/7)", (
        r("[#15]-[#17]", 2.043), a("[#17]-[#15]-[#17]", 100.1))),
    Reference("phosphoryl-chloride", "10025873", "1976Hellwege(II/7)", (
        r("[#15]=[#8]", 1.455), r("[#15]-[#17]", 1.989), a("[#17]-[#15]-[#17]", 103.7), a("[#8]=[#15]-[#17]", 114.76))),
    Reference("thionyl-chloride", "7719097", "1976Hellwege(II/7)", (
        r("[#16]=[#8]", 1.443), r("[#16]-[#17]", 2.076), a("[#17]-[#16]-[#17]", 96.1), a("[#8]=[#16]-[#17]", 106.3))),
    Reference("formaldehyde", "50000", "Gurvich", (
        r("[#6]-[#1]", 1.111), r("[#6]=[#8]", 1.205), a("[#1]-[#6]-[#1]", 116.133), a("[#1]-[#6]=[#8]", 121.9))),
    Reference("methanol", "67561", "1955Ven/Gor:1200", (
        r("[#8]-[#1]", 0.956), r("[#6]-[#8]", 1.427), r("[#6]-[#1]", 1.096),
        a("[#1]-[#6]-[#1]", 109.03), a("[#6]-[#8]-[#1]", 108.87))),
    Reference("formic-acid", "64186", "1966Herzberg", (
        r("[#6]=[#8]", 1.202), r("[#6]-[#8]", 1.343), r("[#6]-[#1]", 1.097), r("[#8]-[#1]", 0.972),
        a("[#8]=[#6]-[#8]", 124.9), a("[#1]-[#6]=[#8]", 124.1), a("[#6]-[#8]-[#1]", 106.3))),
    Reference("ketene", "463514", "1998Kuc", (
        r("[#6]=[#8]", 1.162), r("[#6]=[#6]", 1.314), r("[#6]-[#1]", 1.083),
        a("[#1]-[#6]-[#1]", 122.56), a("[#1]-[#6]=[#6]", 118.72))),
    Reference("allene", "463490", "1966Herzberg", (
        r("[#6]=[#6]", 1.308), r("[#6]-[#1]", 1.087), a("[#1]-[#6]-[#1]", 118.2), a("[#1]-[#6]=[#6]", 120.9))),
    Reference("tetrafluoromethane", "75730", "1998Kuc", (r("[#6]-[#9]", 1.315),)),
    Reference("carbon-tetrachloride", "56235", "1998Kuc", (r("[#6]-[#17]", 1.767),)),
)

REFERENCES: dict[str, Reference] = {x.id: x for x in _REFS}
assert len(REFERENCES) == len(_REFS), "duplicate reference id"
