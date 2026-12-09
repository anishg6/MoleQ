"""Curated source list for the MoleQ molecule catalog (data/library/catalog/).

Each entry is a structure written as an isomeric SMILES string by the MoleQ maintainers' tooling and
checked against PubChem by InChIKey (scripts/verify_catalog_pubchem.py records the CID and the date).
Geometries are generated from these strings by scripts/generate_catalog.py; nothing here is a 3D
structure or an experimental value (small molecules with experimental geometries are listed in
scripts/catalog_reference_geometries.py).

Rules (docs/product-spec.md "Library design", .claude/skills/add-molecular-fragment):
- Neutral, closed-shell molecules only, built from the editor elements H C N O F P S Cl Br I.
  Open-shell ground states (O2, NO, NO2, ...) are left out: the editor would default them to a
  singlet, which is wrong.
- Every stereocentre and stereogenic double bond is specified, so a name means one stereoisomer.
- The protonation state, tautomer or conformer family is part of the name or note when it is not the
  only reasonable reading (for example neutral, non-zwitterionic amino acids; 9H-adenine).
- Charge-separated groups (nitro, N-oxide-like, CO, O3) carry formal charges as RDKit writes them.
- Left out because no trustworthy geometry can be generated for them here: molecules without MMFF94/UFF
  parameters (SF6), and molecules whose force-field geometry is clearly wrong where no experimental
  reference geometry is available to replace it (allyl isothiocyanate: MMFF94 gives 1.80 Å for the
  cumulated C=S of N=C=S; the cumulated C=S in CS2 and COS is 1.554-1.56 Å experimentally, NIST CCCBDB).
  Porphine and indigo were left out
  because PubChem identity could not be settled to a single structure.
"""
from __future__ import annotations

from dataclasses import dataclass, field

# Display order. "essentials" holds the six molecules bundled with the app (data/library/library.json).
CATEGORIES: list[tuple[str, str]] = [
    ("essentials", "Essentials"),
    ("alkanes", "Alkanes & cycloalkanes"),
    ("unsaturated", "Alkenes, dienes & alkynes"),
    ("aromatics", "Aromatic hydrocarbons"),
    ("oxygen", "Alcohols, phenols & ethers"),
    ("carbonyls", "Aldehydes & ketones"),
    ("acids", "Carboxylic acids & derivatives"),
    ("nitrogen", "Amines, amides, nitriles & nitro compounds"),
    ("heterocycles", "Heterocycles"),
    ("halogen", "Halogen compounds"),
    ("sulfur-phosphorus", "Sulfur & phosphorus compounds"),
    ("inorganic", "Small inorganic molecules"),
    ("amino-acids", "Amino acids"),
    ("nucleic", "Nucleobases & nucleotides"),
    ("carbohydrates", "Carbohydrates"),
    ("lipids-steroids", "Lipids & steroids"),
    ("vitamins", "Vitamins"),
    ("signaling", "Neurotransmitters & hormones"),
    ("medicines", "Medicines"),
    ("natural", "Natural products, flavors & fragrances"),
]

# Bundled core entries (ids in data/library/library.json) and where they appear in the catalog.
BUNDLED: list[tuple[str, str, list[str]]] = [
    ("hydrogen", "essentials", ["dihydrogen", "H2"]),
    ("methane", "essentials", ["CH4", "natural gas"]),
    ("ethane", "essentials", ["C2H6"]),
    ("ethene", "essentials", ["ethylene", "C2H4"]),
    ("acetylene", "essentials", ["ethyne", "C2H2"]),
    ("benzene", "essentials", ["C6H6"]),
]


@dataclass(frozen=True)
class Molecule:
    id: str
    name: str
    smiles: str
    category: str
    synonyms: tuple[str, ...] = ()
    note: str | None = None
    tags: tuple[str, ...] = ()
    # Name to look up in PubChem when the display name is not a PubChem synonym.
    lookup: str | None = None


M: list[Molecule] = []


def m(id: str, name: str, smiles: str, category: str, synonyms: tuple[str, ...] | list[str] = (), note: str | None = None,
      tags: tuple[str, ...] | list[str] = (), lookup: str | None = None) -> None:
    M.append(Molecule(id, name, smiles, category, tuple(synonyms), note, tuple(tags), lookup))


NEUTRAL_AA = "Neutral (non-zwitterionic) form, as in the gas phase."

# --- Alkanes & cycloalkanes ---------------------------------------------------------------
m("propane", "Propane", "CCC", "alkanes", tags=["fuel"])
m("butane", "Butane", "CCCC", "alkanes", ["n-butane"], tags=["fuel"])
m("isobutane", "Isobutane", "CC(C)C", "alkanes", ["2-methylpropane"])
m("pentane", "Pentane", "CCCCC", "alkanes", ["n-pentane"], tags=["solvent"])
m("isopentane", "Isopentane", "CCC(C)C", "alkanes", ["2-methylbutane"])
m("neopentane", "Neopentane", "CC(C)(C)C", "alkanes", ["2,2-dimethylpropane"])
m("hexane", "Hexane", "CCCCCC", "alkanes", ["n-hexane"], tags=["solvent"])
m("heptane", "Heptane", "CCCCCCC", "alkanes", ["n-heptane"], tags=["solvent"])
m("octane", "Octane", "CCCCCCCC", "alkanes", ["n-octane"], tags=["fuel"])
m("isooctane", "Isooctane", "CC(C)CC(C)(C)C", "alkanes", ["2,2,4-trimethylpentane"], tags=["fuel"])
m("decane", "Decane", "CCCCCCCCCC", "alkanes", ["n-decane"])
m("dodecane", "Dodecane", "CCCCCCCCCCCC", "alkanes", ["n-dodecane"])
m("hexadecane", "Hexadecane", "CCCCCCCCCCCCCCCC", "alkanes", ["cetane", "n-hexadecane"], tags=["fuel"])
m("cyclopropane", "Cyclopropane", "C1CC1", "alkanes")
m("cyclobutane", "Cyclobutane", "C1CCC1", "alkanes")
m("cyclopentane", "Cyclopentane", "C1CCCC1", "alkanes")
m("cyclohexane", "Cyclohexane", "C1CCCCC1", "alkanes", tags=["solvent"])
m("methylcyclohexane", "Methylcyclohexane", "CC1CCCCC1", "alkanes")
m("cycloheptane", "Cycloheptane", "C1CCCCCC1", "alkanes")
m("cyclooctane", "Cyclooctane", "C1CCCCCCC1", "alkanes")
m("trans-decalin", "trans-Decalin", "C1CC[C@@H]2CCCC[C@H]2C1", "alkanes", ["trans-decahydronaphthalene"])
m("norbornane", "Norbornane", "C1CC2CCC1C2", "alkanes", ["bicyclo[2.2.1]heptane"])
m("adamantane", "Adamantane", "C1C2CC3CC1CC(C2)C3", "alkanes", tags=["diamondoid", "cage"])
m("cubane", "Cubane", "C12C3C4C1C5C2C3C45", "alkanes", tags=["cage"])

# --- Alkenes, dienes & alkynes --------------------------------------------------------------
m("propene", "Propene", "CC=C", "unsaturated", ["propylene"], tags=["monomer"])
m("1-butene", "1-Butene", "CCC=C", "unsaturated", ["but-1-ene"])
m("e-2-butene", "(E)-2-Butene", "C/C=C/C", "unsaturated", ["trans-2-butene"], lookup="trans-2-butene")
m("z-2-butene", "(Z)-2-Butene", "C/C=C\\C", "unsaturated", ["cis-2-butene"], lookup="cis-2-butene")
m("isobutylene", "Isobutylene", "CC(C)=C", "unsaturated", ["2-methylpropene", "isobutene"])
m("butadiene", "1,3-Butadiene", "C=CC=C", "unsaturated", ["butadiene"], tags=["monomer"])
m("isoprene", "Isoprene", "CC(=C)C=C", "unsaturated", ["2-methyl-1,3-butadiene"], tags=["monomer"])
m("e-hexatriene", "(E)-1,3,5-Hexatriene", "C=C/C=C/C=C", "unsaturated", ["trans-1,3,5-hexatriene"], lookup="trans-1,3,5-hexatriene")
m("allene", "Allene", "C=C=C", "unsaturated", ["propadiene"])
m("propyne", "Propyne", "CC#C", "unsaturated", ["methylacetylene"])
m("2-butyne", "2-Butyne", "CC#CC", "unsaturated", ["dimethylacetylene"])
m("butadiyne", "1,3-Butadiyne", "C#CC#C", "unsaturated", ["diacetylene"])
m("cyclopentene", "Cyclopentene", "C1CC=CC1", "unsaturated")
m("cyclopentadiene", "Cyclopentadiene", "C1C=CC=C1", "unsaturated", ["1,3-cyclopentadiene"])
m("cyclohexene", "Cyclohexene", "C1CCC=CC1", "unsaturated")
m("1-3-cyclohexadiene", "1,3-Cyclohexadiene", "C1CC=CC=C1", "unsaturated")
m("1-4-cyclohexadiene", "1,4-Cyclohexadiene", "C1C=CCC=C1", "unsaturated")
m("cyclooctatetraene", "Cyclooctatetraene", "C1=CC=CC=CC=C1", "unsaturated", ["COT", "cycloocta-1,3,5,7-tetraene"], note="All-cis tub; the only geometrically possible stereoisomer.", lookup="1,3,5,7-cyclooctatetraene")
m("norbornene", "Norbornene", "C1C[C@H]2C[C@@H]1C=C2", "unsaturated", ["bicyclo[2.2.1]hept-2-ene"])
m("norbornadiene", "Norbornadiene", "C1C2C=CC1C=C2", "unsaturated", ["bicyclo[2.2.1]hepta-2,5-diene"])

# --- Aromatic hydrocarbons ------------------------------------------------------------------
m("toluene", "Toluene", "Cc1ccccc1", "aromatics", ["methylbenzene"], tags=["solvent"])
m("ethylbenzene", "Ethylbenzene", "CCc1ccccc1", "aromatics")
m("o-xylene", "o-Xylene", "Cc1ccccc1C", "aromatics", ["1,2-dimethylbenzene"])
m("m-xylene", "m-Xylene", "Cc1cccc(C)c1", "aromatics", ["1,3-dimethylbenzene"])
m("p-xylene", "p-Xylene", "Cc1ccc(C)cc1", "aromatics", ["1,4-dimethylbenzene"])
m("mesitylene", "Mesitylene", "Cc1cc(C)cc(C)c1", "aromatics", ["1,3,5-trimethylbenzene"])
m("hexamethylbenzene", "Hexamethylbenzene", "Cc1c(C)c(C)c(C)c(C)c1C", "aromatics")
m("cumene", "Cumene", "CC(C)c1ccccc1", "aromatics", ["isopropylbenzene"])
m("styrene", "Styrene", "C=Cc1ccccc1", "aromatics", ["vinylbenzene", "ethenylbenzene"], tags=["monomer"])
m("phenylacetylene", "Phenylacetylene", "C#Cc1ccccc1", "aromatics", ["ethynylbenzene"])
m("biphenyl", "Biphenyl", "c1ccc(cc1)-c1ccccc1", "aromatics")
m("diphenylmethane", "Diphenylmethane", "C(c1ccccc1)c1ccccc1", "aromatics")
m("triphenylmethane", "Triphenylmethane", "C(c1ccccc1)(c1ccccc1)c1ccccc1", "aromatics")
m("e-stilbene", "(E)-Stilbene", "c1ccc(cc1)/C=C/c1ccccc1", "aromatics", ["trans-stilbene"], lookup="trans-stilbene")
m("indene", "Indene", "C1C=Cc2ccccc12", "aromatics")
m("indane", "Indane", "C1Cc2ccccc2C1", "aromatics", ["indan"])
m("tetralin", "Tetralin", "C1CCc2ccccc2C1", "aromatics", ["1,2,3,4-tetrahydronaphthalene"])
m("fluorene", "Fluorene", "C1c2ccccc2-c2ccccc12", "aromatics")
m("naphthalene", "Naphthalene", "c1ccc2ccccc2c1", "aromatics", tags=["PAH"])
m("azulene", "Azulene", "c1ccc2cccc2cc1", "aromatics")
m("acenaphthylene", "Acenaphthylene", "C1=Cc2cccc3cccc1c23", "aromatics", tags=["PAH"])
m("anthracene", "Anthracene", "c1ccc2cc3ccccc3cc2c1", "aromatics", tags=["PAH"])
m("phenanthrene", "Phenanthrene", "c1ccc2c(c1)ccc1ccccc12", "aromatics", tags=["PAH"])
m("pyrene", "Pyrene", "c1cc2ccc3cccc4ccc(c1)c2c34", "aromatics", tags=["PAH"])
m("triphenylene", "Triphenylene", "c1ccc2c(c1)c1ccccc1c1ccccc21", "aromatics", tags=["PAH"])
m("tetracene", "Tetracene", "c1ccc2cc3cc4ccccc4cc3cc2c1", "aromatics", ["naphthacene"], tags=["PAH"])
m("chrysene", "Chrysene", "c1ccc2c(c1)ccc1c2ccc2ccccc21", "aromatics", tags=["PAH"])
m("perylene", "Perylene", "c1cc2cccc3c4cccc5cccc(c(c1)c23)c54", "aromatics", tags=["PAH"])
m("coronene", "Coronene", "c1cc2ccc3ccc4ccc5ccc6ccc1c7c2c3c4c5c67", "aromatics", tags=["PAH"])

# --- Alcohols, phenols & ethers -------------------------------------------------------------
m("methanol", "Methanol", "CO", "oxygen", ["methyl alcohol"], tags=["solvent"])
m("ethanol", "Ethanol", "CCO", "oxygen", ["ethyl alcohol"], tags=["solvent"])
m("1-propanol", "1-Propanol", "CCCO", "oxygen", ["n-propanol", "propan-1-ol"])
m("isopropanol", "Isopropanol", "CC(C)O", "oxygen", ["2-propanol", "isopropyl alcohol"], tags=["solvent"])
m("1-butanol", "1-Butanol", "CCCCO", "oxygen", ["n-butanol", "butan-1-ol"])
m("tert-butanol", "tert-Butanol", "CC(C)(C)O", "oxygen", ["2-methyl-2-propanol", "tert-butyl alcohol"])
m("allyl-alcohol", "Allyl alcohol", "C=CCO", "oxygen", ["prop-2-en-1-ol"])
m("ethylene-glycol", "Ethylene glycol", "OCCO", "oxygen", ["ethane-1,2-diol"])
m("glycerol", "Glycerol", "OCC(O)CO", "oxygen", ["glycerin", "propane-1,2,3-triol"])
m("pentaerythritol", "Pentaerythritol", "OCC(CO)(CO)CO", "oxygen")
m("cyclohexanol", "Cyclohexanol", "OC1CCCCC1", "oxygen")
m("benzyl-alcohol", "Benzyl alcohol", "OCc1ccccc1", "oxygen", ["phenylmethanol"])
m("phenol", "Phenol", "Oc1ccccc1", "oxygen", ["carbolic acid", "hydroxybenzene"])
m("p-cresol", "p-Cresol", "Cc1ccc(O)cc1", "oxygen", ["4-methylphenol"])
m("catechol", "Catechol", "Oc1ccccc1O", "oxygen", ["1,2-dihydroxybenzene", "pyrocatechol"])
m("resorcinol", "Resorcinol", "Oc1cccc(O)c1", "oxygen", ["1,3-dihydroxybenzene"])
m("hydroquinone", "Hydroquinone", "Oc1ccc(O)cc1", "oxygen", ["1,4-dihydroxybenzene"])
m("bisphenol-a", "Bisphenol A", "CC(C)(c1ccc(O)cc1)c1ccc(O)cc1", "oxygen", ["BPA"], tags=["monomer"])
m("dimethyl-ether", "Dimethyl ether", "COC", "oxygen", ["methoxymethane"])
m("diethyl-ether", "Diethyl ether", "CCOCC", "oxygen", ["ether", "ethoxyethane"], tags=["solvent"])
m("mtbe", "Methyl tert-butyl ether", "COC(C)(C)C", "oxygen", ["MTBE"], tags=["fuel"])
m("dimethoxyethane", "1,2-Dimethoxyethane", "COCCOC", "oxygen", ["DME", "glyme"], tags=["solvent"])
m("anisole", "Anisole", "COc1ccccc1", "oxygen", ["methoxybenzene"])
m("diphenyl-ether", "Diphenyl ether", "c1ccc(cc1)Oc1ccccc1", "oxygen", ["phenoxybenzene"])
m("ethylene-oxide", "Ethylene oxide", "C1CO1", "oxygen", ["oxirane"])
m("18-crown-6", "18-Crown-6", "C1COCCOCCOCCOCCOCCO1", "oxygen", tags=["crown ether", "macrocycle"])

# --- Aldehydes & ketones ----------------------------------------------------------------------
m("formaldehyde", "Formaldehyde", "C=O", "carbonyls", ["methanal"])
m("acetaldehyde", "Acetaldehyde", "CC=O", "carbonyls", ["ethanal"])
m("propanal", "Propanal", "CCC=O", "carbonyls", ["propionaldehyde"])
m("acetone", "Acetone", "CC(C)=O", "carbonyls", ["propanone", "dimethyl ketone"], tags=["solvent"])
m("butanone", "Butanone", "CCC(C)=O", "carbonyls", ["methyl ethyl ketone", "MEK"], tags=["solvent"])
m("cyclopentanone", "Cyclopentanone", "O=C1CCCC1", "carbonyls")
m("cyclohexanone", "Cyclohexanone", "O=C1CCCCC1", "carbonyls")
m("acrolein", "Acrolein", "C=CC=O", "carbonyls", ["propenal"])
m("e-crotonaldehyde", "(E)-Crotonaldehyde", "C/C=C/C=O", "carbonyls", ["(E)-but-2-enal"], lookup="(E)-crotonaldehyde")
m("methyl-vinyl-ketone", "Methyl vinyl ketone", "CC(=O)C=C", "carbonyls", ["but-3-en-2-one", "MVK"])
m("benzaldehyde", "Benzaldehyde", "O=Cc1ccccc1", "carbonyls")
m("acetophenone", "Acetophenone", "CC(=O)c1ccccc1", "carbonyls")
m("benzophenone", "Benzophenone", "O=C(c1ccccc1)c1ccccc1", "carbonyls")
m("glyoxal", "Glyoxal", "O=CC=O", "carbonyls", ["ethanedial"])
m("diacetyl", "Diacetyl", "CC(=O)C(C)=O", "carbonyls", ["2,3-butanedione"])
m("acetylacetone", "Acetylacetone (diketo form)", "CC(=O)CC(C)=O", "carbonyls", ["2,4-pentanedione", "acac"],
  note="Diketo tautomer; the enol tautomer is a different structure.", lookup="acetylacetone")
m("ketene", "Ketene", "C=C=O", "carbonyls", ["ethenone"])
m("p-benzoquinone", "1,4-Benzoquinone", "O=C1C=CC(=O)C=C1", "carbonyls", ["p-benzoquinone", "quinone"])
m("anthraquinone", "Anthraquinone", "O=C1c2ccccc2C(=O)c2ccccc12", "carbonyls", ["9,10-anthraquinone"])
m("fluorenone", "9-Fluorenone", "O=C1c2ccccc2-c2ccccc12", "carbonyls", ["fluoren-9-one"])

# --- Carboxylic acids & derivatives -----------------------------------------------------------
m("formic-acid", "Formic acid", "OC=O", "acids", ["methanoic acid"])
m("acetic-acid", "Acetic acid", "CC(=O)O", "acids", ["ethanoic acid"])
m("propionic-acid", "Propionic acid", "CCC(=O)O", "acids", ["propanoic acid"])
m("butyric-acid", "Butyric acid", "CCCC(=O)O", "acids", ["butanoic acid"])
m("acrylic-acid", "Acrylic acid", "C=CC(=O)O", "acids", ["prop-2-enoic acid"], tags=["monomer"])
m("glycolic-acid", "Glycolic acid", "OCC(=O)O", "acids", ["hydroxyacetic acid"])
m("l-lactic-acid", "L-Lactic acid", "C[C@H](O)C(=O)O", "acids", ["(S)-lactic acid", "(S)-2-hydroxypropanoic acid"])
m("pyruvic-acid", "Pyruvic acid", "CC(=O)C(=O)O", "acids", ["2-oxopropanoic acid"])
m("oxalic-acid", "Oxalic acid", "OC(=O)C(=O)O", "acids", ["ethanedioic acid"])
m("malonic-acid", "Malonic acid", "OC(=O)CC(=O)O", "acids", ["propanedioic acid"])
m("succinic-acid", "Succinic acid", "OC(=O)CCC(=O)O", "acids", ["butanedioic acid"])
m("adipic-acid", "Adipic acid", "OC(=O)CCCCC(=O)O", "acids", ["hexanedioic acid"], tags=["monomer"])
m("maleic-acid", "Maleic acid", "OC(=O)/C=C\\C(=O)O", "acids", ["(Z)-butenedioic acid"])
m("fumaric-acid", "Fumaric acid", "OC(=O)/C=C/C(=O)O", "acids", ["(E)-butenedioic acid"])
m("l-malic-acid", "L-Malic acid", "O[C@@H](CC(=O)O)C(=O)O", "acids", ["(S)-malic acid"])
m("l-tartaric-acid", "L-(+)-Tartaric acid", "O[C@H]([C@@H](O)C(=O)O)C(=O)O", "acids", ["(2R,3R)-tartaric acid"], lookup="L-tartaric acid")
m("citric-acid", "Citric acid", "OC(=O)CC(O)(CC(=O)O)C(=O)O", "acids")
m("benzoic-acid", "Benzoic acid", "OC(=O)c1ccccc1", "acids")
m("salicylic-acid", "Salicylic acid", "OC(=O)c1ccccc1O", "acids", ["2-hydroxybenzoic acid"])
m("phthalic-acid", "Phthalic acid", "OC(=O)c1ccccc1C(=O)O", "acids", ["benzene-1,2-dicarboxylic acid"])
m("terephthalic-acid", "Terephthalic acid", "OC(=O)c1ccc(cc1)C(=O)O", "acids", ["benzene-1,4-dicarboxylic acid"], tags=["monomer"])
m("e-cinnamic-acid", "(E)-Cinnamic acid", "OC(=O)/C=C/c1ccccc1", "acids", ["trans-cinnamic acid"], lookup="trans-cinnamic acid")
m("trifluoroacetic-acid", "Trifluoroacetic acid", "OC(=O)C(F)(F)F", "acids", ["TFA"])
m("methyl-formate", "Methyl formate", "COC=O", "acids")
m("methyl-acetate", "Methyl acetate", "COC(C)=O", "acids")
m("ethyl-acetate", "Ethyl acetate", "CCOC(C)=O", "acids", ["ethyl ethanoate"], tags=["solvent"])
m("vinyl-acetate", "Vinyl acetate", "CC(=O)OC=C", "acids", tags=["monomer"])
m("methyl-methacrylate", "Methyl methacrylate", "COC(=O)C(C)=C", "acids", ["MMA"], tags=["monomer"])
m("methyl-benzoate", "Methyl benzoate", "COC(=O)c1ccccc1", "acids")
m("dimethyl-carbonate", "Dimethyl carbonate", "COC(=O)OC", "acids", tags=["solvent"])
m("ethylene-carbonate", "Ethylene carbonate", "O=C1OCCO1", "acids", ["1,3-dioxolan-2-one"], tags=["solvent"])
m("maleic-anhydride", "Maleic anhydride", "O=C1C=CC(=O)O1", "acids")
m("phthalic-anhydride", "Phthalic anhydride", "O=C1OC(=O)c2ccccc12", "acids")
m("acetyl-chloride", "Acetyl chloride", "CC(=O)Cl", "acids", ["ethanoyl chloride"])
m("benzoyl-chloride", "Benzoyl chloride", "O=C(Cl)c1ccccc1", "acids")

# --- Amines, amides, nitriles & nitro compounds -----------------------------------------------
m("methylamine", "Methylamine", "CN", "nitrogen", ["methanamine"])
m("dimethylamine", "Dimethylamine", "CNC", "nitrogen")
m("trimethylamine", "Trimethylamine", "CN(C)C", "nitrogen")
m("ethylamine", "Ethylamine", "CCN", "nitrogen", ["ethanamine"])
m("diethylamine", "Diethylamine", "CCNCC", "nitrogen")
m("triethylamine", "Triethylamine", "CCN(CC)CC", "nitrogen", ["Et3N", "TEA"])
m("ethylenediamine", "Ethylenediamine", "NCCN", "nitrogen", ["ethane-1,2-diamine"], tags=["ligand"])
m("hexamethylenediamine", "Hexamethylenediamine", "NCCCCCCN", "nitrogen", ["hexane-1,6-diamine"], tags=["monomer"])
m("cyclohexylamine", "Cyclohexylamine", "NC1CCCCC1", "nitrogen")
m("aniline", "Aniline", "Nc1ccccc1", "nitrogen", ["aminobenzene", "phenylamine"])
m("n-n-dimethylaniline", "N,N-Dimethylaniline", "CN(C)c1ccccc1", "nitrogen")
m("benzylamine", "Benzylamine", "NCc1ccccc1", "nitrogen")
m("diphenylamine", "Diphenylamine", "c1ccc(cc1)Nc1ccccc1", "nitrogen")
m("formamide", "Formamide", "NC=O", "nitrogen", ["methanamide"])
m("acetamide", "Acetamide", "CC(N)=O", "nitrogen", ["ethanamide"])
m("n-methylacetamide", "N-Methylacetamide", "CNC(C)=O", "nitrogen", ["NMA"], note="Peptide-bond model.")
m("dmf", "N,N-Dimethylformamide", "CN(C)C=O", "nitrogen", ["DMF"], tags=["solvent"])
m("dmac", "N,N-Dimethylacetamide", "CN(C)C(C)=O", "nitrogen", ["DMAc"], tags=["solvent"])
m("urea", "Urea", "NC(N)=O", "nitrogen", ["carbamide"])
m("acrylamide", "Acrylamide", "C=CC(N)=O", "nitrogen", ["prop-2-enamide"], tags=["monomer"])
m("caprolactam", "Caprolactam", "O=C1CCCCCN1", "nitrogen", ["ε-caprolactam", "epsilon-caprolactam"], tags=["monomer"])
m("acetanilide", "Acetanilide", "CC(=O)Nc1ccccc1", "nitrogen", ["N-phenylacetamide"])
m("benzamide", "Benzamide", "NC(=O)c1ccccc1", "nitrogen")
m("guanidine", "Guanidine", "NC(N)=N", "nitrogen")
m("acetonitrile", "Acetonitrile", "CC#N", "nitrogen", ["methyl cyanide", "MeCN"], tags=["solvent"])
m("acrylonitrile", "Acrylonitrile", "C=CC#N", "nitrogen", ["prop-2-enenitrile"], tags=["monomer"])
m("benzonitrile", "Benzonitrile", "N#Cc1ccccc1", "nitrogen")
m("malononitrile", "Malononitrile", "N#CCC#N", "nitrogen", ["propanedinitrile"])
m("tetracyanoethylene", "Tetracyanoethylene", "N#CC(C#N)=C(C#N)C#N", "nitrogen", ["TCNE"])
m("nitromethane", "Nitromethane", "C[N+](=O)[O-]", "nitrogen", tags=["solvent"])
m("nitrobenzene", "Nitrobenzene", "[O-][N+](=O)c1ccccc1", "nitrogen")
m("e-azobenzene", "(E)-Azobenzene", "c1ccc(cc1)/N=N/c1ccccc1", "nitrogen", ["trans-azobenzene"], tags=["dye", "photoswitch"], lookup="trans-azobenzene")
m("methenamine", "Methenamine", "C1N2CN3CN1CN(C2)C3", "nitrogen", ["hexamethylenetetramine", "urotropine"], tags=["cage"])
m("dabco", "DABCO", "C1CN2CCN1CC2", "nitrogen", ["1,4-diazabicyclo[2.2.2]octane", "triethylenediamine"], tags=["cage"], lookup="1,4-diazabicyclo[2.2.2]octane")

# --- Heterocycles -----------------------------------------------------------------------------
m("pyridine", "Pyridine", "c1ccncc1", "heterocycles", tags=["solvent"])
m("pyrrole", "Pyrrole", "c1cc[nH]c1", "heterocycles")
m("furan", "Furan", "c1ccoc1", "heterocycles")
m("thiophene", "Thiophene", "c1ccsc1", "heterocycles")
m("imidazole", "Imidazole", "c1cnc[nH]1", "heterocycles", ["1H-imidazole"])
m("pyrazole", "Pyrazole", "c1cn[nH]c1", "heterocycles", ["1H-pyrazole"])
m("oxazole", "Oxazole", "c1cocn1", "heterocycles")
m("thiazole", "Thiazole", "c1cscn1", "heterocycles")
m("pyrimidine", "Pyrimidine", "c1cncnc1", "heterocycles")
m("pyrazine", "Pyrazine", "c1cnccn1", "heterocycles")
m("pyridazine", "Pyridazine", "c1ccnnc1", "heterocycles")
m("s-triazine", "1,3,5-Triazine", "c1ncncn1", "heterocycles", ["s-triazine"])
m("indole", "Indole", "c1ccc2[nH]ccc2c1", "heterocycles")
m("benzimidazole", "Benzimidazole", "c1ccc2[nH]cnc2c1", "heterocycles", ["1H-benzimidazole"])
m("quinoline", "Quinoline", "c1ccc2ncccc2c1", "heterocycles")
m("isoquinoline", "Isoquinoline", "c1ccc2cnccc2c1", "heterocycles")
m("purine", "9H-Purine", "c1ncc2nc[nH]c2n1", "heterocycles", ["purine"], note="9H tautomer.", lookup="purine")
m("benzofuran", "Benzofuran", "c1ccc2occc2c1", "heterocycles")
m("benzothiophene", "Benzothiophene", "c1ccc2sccc2c1", "heterocycles", ["1-benzothiophene", "thianaphthene"])
m("benzothiazole", "Benzothiazole", "c1ccc2scnc2c1", "heterocycles")
m("carbazole", "Carbazole", "c1ccc2c(c1)[nH]c1ccccc12", "heterocycles", ["9H-carbazole"])
m("acridine", "Acridine", "c1ccc2nc3ccccc3cc2c1", "heterocycles")
m("phenanthroline", "1,10-Phenanthroline", "c1cnc2c(c1)ccc1cccnc12", "heterocycles", ["phen", "o-phenanthroline"], tags=["ligand"])
m("bipyridine", "2,2′-Bipyridine", "c1ccc(nc1)-c1ccccn1", "heterocycles", ["2,2'-bipyridine", "bipy", "bpy"], tags=["ligand"], lookup="2,2'-bipyridine")
m("pyrrolidine", "Pyrrolidine", "C1CCNC1", "heterocycles")
m("piperidine", "Piperidine", "C1CCNCC1", "heterocycles")
m("piperazine", "Piperazine", "C1CNCCN1", "heterocycles")
m("morpholine", "Morpholine", "C1COCCN1", "heterocycles")
m("thf", "Tetrahydrofuran", "C1CCOC1", "heterocycles", ["THF", "oxolane"], tags=["solvent"])
m("tetrahydropyran", "Tetrahydropyran", "C1CCOCC1", "heterocycles", ["THP", "oxane"])
m("dioxane", "1,4-Dioxane", "C1COCCO1", "heterocycles", ["dioxane"], tags=["solvent"])
m("tetrahydrothiophene", "Tetrahydrothiophene", "C1CCSC1", "heterocycles", ["thiolane"])
m("2-pyrrolidone", "2-Pyrrolidone", "O=C1CCCN1", "heterocycles", ["γ-butyrolactam", "pyrrolidin-2-one"])
m("nmp", "N-Methyl-2-pyrrolidone", "CN1CCCC1=O", "heterocycles", ["NMP"], tags=["solvent"])
m("furfural", "Furfural", "O=Cc1ccco1", "heterocycles", ["furan-2-carbaldehyde"])

# --- Halogen compounds ------------------------------------------------------------------------
m("chloromethane", "Chloromethane", "CCl", "halogen", ["methyl chloride"])
m("dichloromethane", "Dichloromethane", "ClCCl", "halogen", ["DCM", "methylene chloride"], tags=["solvent"])
m("chloroform", "Chloroform", "ClC(Cl)Cl", "halogen", ["trichloromethane"], tags=["solvent"])
m("carbon-tetrachloride", "Carbon tetrachloride", "ClC(Cl)(Cl)Cl", "halogen", ["tetrachloromethane"])
m("bromomethane", "Bromomethane", "CBr", "halogen", ["methyl bromide"])
m("iodomethane", "Iodomethane", "CI", "halogen", ["methyl iodide"])
m("bromoform", "Bromoform", "BrC(Br)Br", "halogen", ["tribromomethane"])
m("tetrafluoromethane", "Tetrafluoromethane", "FC(F)(F)F", "halogen", ["carbon tetrafluoride", "CF4"])
m("cfc-12", "Dichlorodifluoromethane", "FC(F)(Cl)Cl", "halogen", ["CFC-12", "R-12", "Freon-12"], tags=["refrigerant"])
m("cfc-11", "Trichlorofluoromethane", "FC(Cl)(Cl)Cl", "halogen", ["CFC-11", "R-11", "Freon-11"], tags=["refrigerant"])
m("hfc-134a", "1,1,1,2-Tetrafluoroethane", "FCC(F)(F)F", "halogen", ["HFC-134a", "R-134a"], tags=["refrigerant"])
m("chloroethane", "Chloroethane", "CCCl", "halogen", ["ethyl chloride"])
m("1-2-dichloroethane", "1,2-Dichloroethane", "ClCCCl", "halogen", ["ethylene dichloride"])
m("vinyl-chloride", "Vinyl chloride", "C=CCl", "halogen", ["chloroethene"], tags=["monomer"])
m("tetrafluoroethylene", "Tetrafluoroethylene", "FC(F)=C(F)F", "halogen", ["TFE", "perfluoroethylene"], tags=["monomer"])
m("trichloroethylene", "Trichloroethylene", "ClC=C(Cl)Cl", "halogen", ["TCE"], tags=["solvent"])
m("tetrachloroethylene", "Tetrachloroethylene", "ClC(Cl)=C(Cl)Cl", "halogen", ["perchloroethylene", "PCE"], tags=["solvent"])
m("fluorobenzene", "Fluorobenzene", "Fc1ccccc1", "halogen")
m("chlorobenzene", "Chlorobenzene", "Clc1ccccc1", "halogen")
m("bromobenzene", "Bromobenzene", "Brc1ccccc1", "halogen")
m("iodobenzene", "Iodobenzene", "Ic1ccccc1", "halogen")
m("p-dichlorobenzene", "1,4-Dichlorobenzene", "Clc1ccc(Cl)cc1", "halogen", ["p-dichlorobenzene"])
m("hexafluorobenzene", "Hexafluorobenzene", "Fc1c(F)c(F)c(F)c(F)c1F", "halogen", ["perfluorobenzene"])
m("benzyl-chloride", "Benzyl chloride", "ClCc1ccccc1", "halogen", ["(chloromethyl)benzene"])
m("trifluoroethanol", "2,2,2-Trifluoroethanol", "OCC(F)(F)F", "halogen", ["TFE alcohol"], tags=["solvent"])

# --- Sulfur & phosphorus compounds ------------------------------------------------------------
m("methanethiol", "Methanethiol", "CS", "sulfur-phosphorus", ["methyl mercaptan"])
m("ethanethiol", "Ethanethiol", "CCS", "sulfur-phosphorus", ["ethyl mercaptan"])
m("dimethyl-sulfide", "Dimethyl sulfide", "CSC", "sulfur-phosphorus", ["DMS", "methylthiomethane"])
m("dimethyl-disulfide", "Dimethyl disulfide", "CSSC", "sulfur-phosphorus", ["DMDS"])
m("thiophenol", "Thiophenol", "Sc1ccccc1", "sulfur-phosphorus", ["benzenethiol"])
m("dmso", "Dimethyl sulfoxide", "CS(C)=O", "sulfur-phosphorus", ["DMSO"], tags=["solvent"])
m("dimethyl-sulfone", "Dimethyl sulfone", "CS(C)(=O)=O", "sulfur-phosphorus", ["methylsulfonylmethane", "MSM"])
m("sulfolane", "Sulfolane", "O=S1(=O)CCCC1", "sulfur-phosphorus", ["tetramethylene sulfone"], tags=["solvent"])
m("methanesulfonic-acid", "Methanesulfonic acid", "CS(=O)(=O)O", "sulfur-phosphorus", ["MsOH"])
m("p-toluenesulfonic-acid", "p-Toluenesulfonic acid", "Cc1ccc(cc1)S(=O)(=O)O", "sulfur-phosphorus", ["tosic acid", "TsOH"])
m("thiourea", "Thiourea", "NC(N)=S", "sulfur-phosphorus")
m("thionyl-chloride", "Thionyl chloride", "ClS(Cl)=O", "sulfur-phosphorus")
m("trimethylphosphine", "Trimethylphosphine", "CP(C)C", "sulfur-phosphorus", ["PMe3"], tags=["ligand"])
m("triphenylphosphine", "Triphenylphosphine", "c1ccc(cc1)P(c1ccccc1)c1ccccc1", "sulfur-phosphorus", ["PPh3"], tags=["ligand"])
m("triphenylphosphine-oxide", "Triphenylphosphine oxide", "O=P(c1ccccc1)(c1ccccc1)c1ccccc1", "sulfur-phosphorus", ["TPPO"])
m("trimethyl-phosphate", "Trimethyl phosphate", "COP(=O)(OC)OC", "sulfur-phosphorus", ["TMP"])
m("phosphorus-trichloride", "Phosphorus trichloride", "ClP(Cl)Cl", "sulfur-phosphorus", ["PCl3"])
m("phosphoryl-chloride", "Phosphoryl chloride", "ClP(Cl)(Cl)=O", "sulfur-phosphorus", ["phosphorus oxychloride", "POCl3"])

# --- Small inorganic molecules (closed-shell ground states only) ------------------------------
m("water", "Water", "O", "inorganic", ["H2O"])
m("ammonia", "Ammonia", "N", "inorganic", ["NH3"])
m("hydrogen-peroxide", "Hydrogen peroxide", "OO", "inorganic", ["H2O2"])
m("hydrazine", "Hydrazine", "NN", "inorganic", ["N2H4"])
m("hydroxylamine", "Hydroxylamine", "NO", "inorganic", ["NH2OH"])
m("hydrogen-fluoride", "Hydrogen fluoride", "F", "inorganic", ["HF"])
m("hydrogen-chloride", "Hydrogen chloride", "Cl", "inorganic", ["HCl"])
m("hydrogen-bromide", "Hydrogen bromide", "Br", "inorganic", ["HBr"])
m("hydrogen-iodide", "Hydrogen iodide", "I", "inorganic", ["HI"])
m("hydrogen-sulfide", "Hydrogen sulfide", "S", "inorganic", ["H2S"])
m("phosphine", "Phosphine", "P", "inorganic", ["PH3"])
m("hydrogen-cyanide", "Hydrogen cyanide", "C#N", "inorganic", ["HCN", "prussic acid"])
m("carbon-monoxide", "Carbon monoxide", "[C-]#[O+]", "inorganic", ["CO"], note="Drawn C≡O with formal charges C⁻ and O⁺.")
m("carbon-dioxide", "Carbon dioxide", "O=C=O", "inorganic", ["CO2"])
m("carbonyl-sulfide", "Carbonyl sulfide", "O=C=S", "inorganic", ["COS"])
m("carbon-disulfide", "Carbon disulfide", "S=C=S", "inorganic", ["CS2"], tags=["solvent"])
m("nitrogen", "Nitrogen", "N#N", "inorganic", ["N2", "dinitrogen"])
m("nitrous-oxide", "Nitrous oxide", "N#[N+][O-]", "inorganic", ["N2O", "dinitrogen monoxide"], note="Drawn N≡N⁺–O⁻.")
m("ozone", "Ozone", "O=[O+][O-]", "inorganic", ["O3", "trioxygen"],
  note="Closed-shell singlet ground state with strong multireference character; drawn O=O⁺–O⁻.")
m("nitric-acid", "Nitric acid", "O[N+](=O)[O-]", "inorganic", ["HNO3"])
m("fluorine", "Fluorine", "FF", "inorganic", ["F2", "difluorine"])
m("chlorine", "Chlorine", "ClCl", "inorganic", ["Cl2", "dichlorine"])
m("bromine", "Bromine", "BrBr", "inorganic", ["Br2", "dibromine"])
m("iodine", "Iodine", "II", "inorganic", ["I2", "diiodine"])
m("sulfur-dioxide", "Sulfur dioxide", "O=S=O", "inorganic", ["SO2"])
m("sulfur-trioxide", "Sulfur trioxide", "O=S(=O)=O", "inorganic", ["SO3"])
m("sulfuric-acid", "Sulfuric acid", "OS(=O)(=O)O", "inorganic", ["H2SO4"])
m("phosphoric-acid", "Phosphoric acid", "OP(=O)(O)O", "inorganic", ["orthophosphoric acid", "H3PO4"])
m("hypochlorous-acid", "Hypochlorous acid", "OCl", "inorganic", ["HOCl"])
m("cyanogen", "Cyanogen", "N#CC#N", "inorganic", ["ethanedinitrile", "(CN)2"])

# --- Amino acids (L, neutral) -----------------------------------------------------------------
m("glycine", "Glycine", "NCC(=O)O", "amino-acids", ["Gly", "G"], note=NEUTRAL_AA)
m("l-alanine", "L-Alanine", "C[C@@H](C(=O)O)N", "amino-acids", ["Ala", "A", "alanine"], note=NEUTRAL_AA)
m("l-valine", "L-Valine", "CC(C)[C@@H](C(=O)O)N", "amino-acids", ["Val", "V", "valine"], note=NEUTRAL_AA)
m("l-leucine", "L-Leucine", "CC(C)C[C@@H](C(=O)O)N", "amino-acids", ["Leu", "L", "leucine"], note=NEUTRAL_AA)
m("l-isoleucine", "L-Isoleucine", "CC[C@H](C)[C@@H](C(=O)O)N", "amino-acids", ["Ile", "I", "isoleucine"], note=NEUTRAL_AA)
m("l-proline", "L-Proline", "OC(=O)[C@@H]1CCCN1", "amino-acids", ["Pro", "P", "proline"], note=NEUTRAL_AA)
m("l-phenylalanine", "L-Phenylalanine", "N[C@@H](Cc1ccccc1)C(=O)O", "amino-acids", ["Phe", "F", "phenylalanine"], note=NEUTRAL_AA)
m("l-tyrosine", "L-Tyrosine", "N[C@@H](Cc1ccc(O)cc1)C(=O)O", "amino-acids", ["Tyr", "Y", "tyrosine"], note=NEUTRAL_AA)
m("l-tryptophan", "L-Tryptophan", "N[C@@H](Cc1c[nH]c2ccccc12)C(=O)O", "amino-acids", ["Trp", "W", "tryptophan"], note=NEUTRAL_AA)
m("l-serine", "L-Serine", "N[C@@H](CO)C(=O)O", "amino-acids", ["Ser", "S", "serine"], note=NEUTRAL_AA)
m("l-threonine", "L-Threonine", "C[C@@H](O)[C@H](N)C(=O)O", "amino-acids", ["Thr", "T", "threonine"], note=NEUTRAL_AA)
m("l-cysteine", "L-Cysteine", "N[C@@H](CS)C(=O)O", "amino-acids", ["Cys", "C", "cysteine"], note=NEUTRAL_AA)
m("l-methionine", "L-Methionine", "CSCC[C@H](N)C(=O)O", "amino-acids", ["Met", "M", "methionine"], note=NEUTRAL_AA)
m("l-aspartic-acid", "L-Aspartic acid", "N[C@@H](CC(=O)O)C(=O)O", "amino-acids", ["Asp", "D", "aspartic acid"], note=NEUTRAL_AA)
m("l-glutamic-acid", "L-Glutamic acid", "N[C@@H](CCC(=O)O)C(=O)O", "amino-acids", ["Glu", "E", "glutamic acid"], note=NEUTRAL_AA)
m("l-asparagine", "L-Asparagine", "N[C@@H](CC(N)=O)C(=O)O", "amino-acids", ["Asn", "N", "asparagine"], note=NEUTRAL_AA)
m("l-glutamine", "L-Glutamine", "N[C@@H](CCC(N)=O)C(=O)O", "amino-acids", ["Gln", "Q", "glutamine"], note=NEUTRAL_AA)
m("l-lysine", "L-Lysine", "NCCCC[C@H](N)C(=O)O", "amino-acids", ["Lys", "K", "lysine"], note=NEUTRAL_AA)
m("l-arginine", "L-Arginine", "N[C@@H](CCCN=C(N)N)C(=O)O", "amino-acids", ["Arg", "R", "arginine"],
  note=NEUTRAL_AA + " Neutral guanidine tautomer as drawn (C=N to Nδ).")
m("l-histidine", "L-Histidine", "N[C@@H](Cc1c[nH]cn1)C(=O)O", "amino-acids", ["His", "H", "histidine"],
  note=NEUTRAL_AA + " Imidazole Nτ–H (Nε2–H) tautomer.")

# --- Nucleobases & nucleotides ----------------------------------------------------------------
m("adenine", "Adenine (9H)", "Nc1ncnc2[nH]cnc12", "nucleic", ["9H-adenine", "6-aminopurine"], note="Amino, 9H tautomer.", lookup="adenine")
m("guanine", "Guanine (9H, keto)", "Nc1nc2[nH]cnc2c(=O)[nH]1", "nucleic", ["9H-guanine"], note="Keto-amino 1H,9H tautomer.", lookup="guanine")
m("cytosine", "Cytosine (1H, amino-oxo)", "Nc1cc[nH]c(=O)n1", "nucleic", ["4-amino-2-oxopyrimidine"], note="Amino-oxo 1H tautomer.", lookup="cytosine")
m("thymine", "Thymine", "Cc1c[nH]c(=O)[nH]c1=O", "nucleic", ["5-methyluracil"], note="Dioxo tautomer.")
m("uracil", "Uracil", "O=c1cc[nH]c(=O)[nH]1", "nucleic", note="Dioxo tautomer.")
m("adenosine", "Adenosine", "Nc1ncnc2c1ncn2[C@@H]1O[C@H](CO)[C@@H](O)[C@H]1O", "nucleic", ["9-β-D-ribofuranosyladenine"])
m("thymidine", "Thymidine", "Cc1cn([C@H]2C[C@H](O)[C@@H](CO)O2)c(=O)[nH]c1=O", "nucleic", ["2′-deoxythymidine", "deoxythymidine"])
m("atp", "ATP (neutral acid form)", "Nc1ncnc2c1ncn2[C@@H]1O[C@H](COP(=O)(O)OP(=O)(O)OP(=O)(O)O)[C@@H](O)[C@H]1O", "nucleic",
  ["adenosine triphosphate", "adenosine 5′-triphosphate"], note="Fully protonated neutral form; in water ATP is a polyanion.", lookup="adenosine triphosphate")

# --- Carbohydrates ----------------------------------------------------------------------------
m("beta-d-glucose", "β-D-Glucopyranose", "OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@@H]1O", "carbohydrates", ["beta-D-glucose", "β-D-glucose", "glucose"], lookup="beta-D-glucopyranose")
m("alpha-d-glucose", "α-D-Glucopyranose", "OC[C@H]1O[C@H](O)[C@H](O)[C@@H](O)[C@@H]1O", "carbohydrates", ["alpha-D-glucose", "α-D-glucose"], lookup="alpha-D-glucopyranose")
m("d-glucose-open", "D-Glucose (open chain)", "O=C[C@H](O)[C@@H](O)[C@H](O)[C@H](O)CO", "carbohydrates", ["aldehydo-D-glucose"], lookup="aldehydo-D-glucose")
m("beta-d-galactose", "β-D-Galactopyranose", "OC[C@H]1O[C@@H](O)[C@H](O)[C@@H](O)[C@H]1O", "carbohydrates", ["beta-D-galactose", "β-D-galactose", "galactose"], lookup="beta-D-galactopyranose")
m("beta-d-fructose", "β-D-Fructofuranose", "OC[C@H]1O[C@](O)(CO)[C@@H](O)[C@@H]1O", "carbohydrates", ["beta-D-fructofuranose", "fructose"], lookup="beta-D-fructofuranose")
m("beta-d-ribose", "β-D-Ribofuranose", "OC[C@H]1O[C@@H](O)[C@H](O)[C@@H]1O", "carbohydrates", ["beta-D-ribose", "ribose"], lookup="beta-D-ribofuranose")
m("d-glyceraldehyde", "D-Glyceraldehyde", "OC[C@@H](O)C=O", "carbohydrates", ["(R)-glyceraldehyde"])
m("dihydroxyacetone", "Dihydroxyacetone", "OCC(=O)CO", "carbohydrates", ["DHA", "1,3-dihydroxypropan-2-one"])
m("sucrose", "Sucrose", "OC[C@H]1O[C@@](CO)(O[C@H]2O[C@H](CO)[C@@H](O)[C@H](O)[C@H]2O)[C@@H](O)[C@@H]1O", "carbohydrates", ["table sugar", "saccharose"])
m("beta-lactose", "β-Lactose", "OC[C@H]1O[C@@H](O[C@H]2[C@H](O)[C@@H](O)[C@H](O)O[C@@H]2CO)[C@H](O)[C@@H](O)[C@H]1O", "carbohydrates", ["lactose", "milk sugar"], lookup="beta-lactose")

# --- Lipids & steroids ------------------------------------------------------------------------
m("palmitic-acid", "Palmitic acid", "CCCCCCCCCCCCCCCC(=O)O", "lipids-steroids", ["hexadecanoic acid"], tags=["fatty acid"])
m("stearic-acid", "Stearic acid", "CCCCCCCCCCCCCCCCCC(=O)O", "lipids-steroids", ["octadecanoic acid"], tags=["fatty acid"])
m("oleic-acid", "Oleic acid", "CCCCCCCC/C=C\\CCCCCCCC(=O)O", "lipids-steroids", ["(Z)-octadec-9-enoic acid"], tags=["fatty acid"])
m("linoleic-acid", "Linoleic acid", "CCCCC/C=C\\C/C=C\\CCCCCCCC(=O)O", "lipids-steroids", ["(9Z,12Z)-octadecadienoic acid"], tags=["fatty acid"])
m("squalene", "Squalene", "CC(C)=CCC/C(C)=C/CC/C(C)=C/CC/C=C(C)/CC/C=C(C)/CCC=C(C)C", "lipids-steroids", tags=["terpene"])
m("cholesterol", "Cholesterol", "CC(C)CCC[C@@H](C)[C@H]1CC[C@H]2[C@@H]3CC=C4C[C@@H](O)CC[C@]4(C)[C@H]3CC[C@]12C", "lipids-steroids", tags=["steroid", "sterol"])
m("testosterone", "Testosterone", "C[C@]12CC[C@H]3[C@@H](CCC4=CC(=O)CC[C@]34C)[C@@H]1CC[C@@H]2O", "lipids-steroids", tags=["steroid", "hormone"])
m("estradiol", "Estradiol", "C[C@]12CC[C@H]3[C@@H](CCc4cc(O)ccc34)[C@@H]1CC[C@@H]2O", "lipids-steroids", ["17β-estradiol", "oestradiol"], tags=["steroid", "hormone"])
m("progesterone", "Progesterone", "CC(=O)[C@H]1CC[C@H]2[C@@H]3CCC4=CC(=O)CC[C@]4(C)[C@H]3CC[C@]12C", "lipids-steroids", tags=["steroid", "hormone"])
m("cortisol", "Cortisol", "C[C@]12CCC(=O)C=C1CC[C@@H]1[C@@H]2[C@@H](O)C[C@@]2(C)[C@H]1CC[C@]2(O)C(=O)CO", "lipids-steroids", ["hydrocortisone"], tags=["steroid", "hormone"])

# --- Vitamins ---------------------------------------------------------------------------------
m("retinol", "Retinol (vitamin A)", "CC1=C(/C=C/C(C)=C/C=C/C(C)=C/CO)C(C)(C)CCC1", "vitamins", ["vitamin A", "all-trans-retinol"], lookup="retinol")
m("beta-carotene", "β-Carotene", "CC1=C(/C=C/C(C)=C/C=C/C(C)=C/C=C/C=C(C)/C=C/C=C(C)/C=C/C2=C(C)CCCC2(C)C)C(C)(C)CCC1", "vitamins",
  ["beta-carotene", "provitamin A"], tags=["terpene", "pigment"], lookup="beta-carotene")
m("nicotinic-acid", "Nicotinic acid (vitamin B3)", "OC(=O)c1cccnc1", "vitamins", ["niacin", "vitamin B3"], lookup="nicotinic acid")
m("nicotinamide", "Nicotinamide", "NC(=O)c1cccnc1", "vitamins", ["niacinamide"])
m("pyridoxine", "Pyridoxine (vitamin B6)", "Cc1ncc(CO)c(CO)c1O", "vitamins", ["vitamin B6"], lookup="pyridoxine")
m("riboflavin", "Riboflavin (vitamin B2)", "Cc1cc2nc3c(=O)[nH]c(=O)nc-3n(C[C@H](O)[C@H](O)[C@H](O)CO)c2cc1C", "vitamins", ["vitamin B2"], lookup="riboflavin")
m("pantothenic-acid", "Pantothenic acid (vitamin B5)", "CC(C)(CO)[C@@H](O)C(=O)NCCC(=O)O", "vitamins", ["vitamin B5", "(R)-pantothenic acid"], lookup="pantothenic acid")
m("biotin", "Biotin (vitamin B7)", "OC(=O)CCCC[C@@H]1SC[C@@H]2NC(=O)N[C@H]12", "vitamins", ["vitamin B7", "vitamin H"], lookup="biotin")
m("ascorbic-acid", "L-Ascorbic acid (vitamin C)", "OC[C@H](O)[C@H]1OC(=O)C(O)=C1O", "vitamins", ["vitamin C", "ascorbic acid"], lookup="ascorbic acid")
m("cholecalciferol", "Cholecalciferol (vitamin D3)", "C=C1CC[C@H](O)C/C1=C/C=C1\\CCC[C@]2(C)[C@@H]([C@H](C)CCCC(C)C)CC[C@@H]12", "vitamins", ["vitamin D3"], lookup="cholecalciferol")
m("alpha-tocopherol", "α-Tocopherol (vitamin E)", "Cc1c(C)c2c(c(C)c1O)CC[C@@](C)(CCC[C@H](C)CCC[C@H](C)CCCC(C)C)O2", "vitamins",
  ["vitamin E", "(R,R,R)-alpha-tocopherol", "RRR-α-tocopherol"], lookup="alpha-tocopherol")

# --- Neurotransmitters & hormones -------------------------------------------------------------
m("dopamine", "Dopamine", "NCCc1ccc(O)c(O)c1", "signaling")
m("serotonin", "Serotonin", "NCCc1c[nH]c2ccc(O)cc12", "signaling", ["5-hydroxytryptamine", "5-HT"])
m("adrenaline", "(R)-Adrenaline", "CNC[C@H](O)c1ccc(O)c(O)c1", "signaling", ["epinephrine", "(R)-epinephrine"], lookup="epinephrine")
m("noradrenaline", "(R)-Noradrenaline", "NC[C@H](O)c1ccc(O)c(O)c1", "signaling", ["norepinephrine", "(R)-norepinephrine"], lookup="norepinephrine")
m("histamine", "Histamine", "NCCc1c[nH]cn1", "signaling", note="Imidazole Nτ–H tautomer.")
m("gaba", "GABA", "NCCCC(=O)O", "signaling", ["γ-aminobutyric acid", "gamma-aminobutyric acid", "4-aminobutanoic acid"], note=NEUTRAL_AA, lookup="gamma-aminobutyric acid")
m("melatonin", "Melatonin", "COc1ccc2[nH]cc(CCNC(C)=O)c2c1", "signaling")
m("l-dopa", "L-DOPA", "N[C@@H](Cc1ccc(O)c(O)c1)C(=O)O", "signaling", ["levodopa"], note=NEUTRAL_AA, lookup="levodopa")
m("levothyroxine", "Levothyroxine (T4)", "N[C@@H](Cc1cc(I)c(Oc2cc(I)c(O)c(I)c2)c(I)c1)C(=O)O", "signaling", ["L-thyroxine", "thyroxine", "T4"], note=NEUTRAL_AA, lookup="levothyroxine")

# --- Medicines --------------------------------------------------------------------------------
m("aspirin", "Aspirin", "CC(=O)Oc1ccccc1C(=O)O", "medicines", ["acetylsalicylic acid", "ASA"], tags=["analgesic", "NSAID"])
m("paracetamol", "Paracetamol", "CC(=O)Nc1ccc(O)cc1", "medicines", ["acetaminophen", "APAP"], tags=["analgesic"], lookup="acetaminophen")
m("s-ibuprofen", "(S)-Ibuprofen", "CC(C)Cc1ccc(cc1)[C@H](C)C(=O)O", "medicines", ["dexibuprofen", "ibuprofen"], tags=["analgesic", "NSAID"],
  note="The pharmacologically active enantiomer; the common drug is the racemate.", lookup="dexibuprofen")
m("s-naproxen", "(S)-Naproxen", "COc1ccc2cc(ccc2c1)[C@H](C)C(=O)O", "medicines", ["naproxen"], tags=["analgesic", "NSAID"], lookup="naproxen")
m("caffeine", "Caffeine", "Cn1cnc2c1c(=O)n(C)c(=O)n2C", "medicines", ["1,3,7-trimethylxanthine", "guaranine"], tags=["stimulant", "alkaloid"])
m("theobromine", "Theobromine", "Cn1cnc2c1c(=O)[nH]c(=O)n2C", "medicines", ["3,7-dimethylxanthine"], tags=["alkaloid"])
m("theophylline", "Theophylline", "Cn1c2nc[nH]c2c(=O)n(C)c1=O", "medicines", ["1,3-dimethylxanthine"], note="7H tautomer.", tags=["alkaloid"])
m("s-nicotine", "(S)-Nicotine", "CN1CCC[C@H]1c1cccnc1", "medicines", ["nicotine"], tags=["alkaloid"], lookup="nicotine")
m("lidocaine", "Lidocaine", "CCN(CC)CC(=O)Nc1c(C)cccc1C", "medicines", ["lignocaine"], tags=["anesthetic"])
m("benzocaine", "Benzocaine", "CCOC(=O)c1ccc(N)cc1", "medicines", ["ethyl 4-aminobenzoate"], tags=["anesthetic"])
m("procaine", "Procaine", "CCN(CC)CCOC(=O)c1ccc(N)cc1", "medicines", ["novocaine"], tags=["anesthetic"])
m("sevoflurane", "Sevoflurane", "FCOC(C(F)(F)F)C(F)(F)F", "medicines", tags=["anesthetic"])
m("diphenhydramine", "Diphenhydramine", "CN(C)CCOC(c1ccccc1)c1ccccc1", "medicines", tags=["antihistamine"])
m("loratadine", "Loratadine", "CCOC(=O)N1CCC(=C2c3ccc(Cl)cc3CCc3cccnc23)CC1", "medicines", tags=["antihistamine"])
m("metformin", "Metformin", "CN(C)C(=N)N=C(N)N", "medicines", note="Biguanide tautomer as drawn.", tags=["antidiabetic"])
m("s-propranolol", "(S)-Propranolol", "CC(C)NC[C@H](O)COc1cccc2ccccc12", "medicines", ["propranolol", "levopropranolol"], tags=["beta blocker"], lookup="(S)-propranolol")
m("r-salbutamol", "(R)-Salbutamol", "CC(C)(C)NC[C@H](O)c1ccc(O)c(CO)c1", "medicines", ["levalbuterol", "albuterol", "salbutamol"], tags=["bronchodilator"], lookup="levalbuterol")
m("sertraline", "Sertraline", "CN[C@H]1CC[C@@H](c2ccc(Cl)c(Cl)c2)c2ccccc12", "medicines", tags=["antidepressant"])
m("atorvastatin", "Atorvastatin", "CC(C)c1c(C(=O)Nc2ccccc2)c(-c2ccccc2)c(-c2ccc(F)cc2)n1CC[C@@H](O)C[C@@H](O)CC(=O)O", "medicines", tags=["statin"])
m("captopril", "Captopril", "C[C@H](CS)C(=O)N1CCC[C@H]1C(=O)O", "medicines", tags=["ACE inhibitor"])
m("sildenafil", "Sildenafil", "CCCc1nn(C)c2c(=O)[nH]c(-c3cc(S(=O)(=O)N4CCN(C)CC4)ccc3OCC)nc12", "medicines", tags=["PDE5 inhibitor"])
m("celecoxib", "Celecoxib", "Cc1ccc(-c2cc(C(F)(F)F)nn2-c2ccc(S(N)(=O)=O)cc2)cc1", "medicines", tags=["NSAID"])
m("diclofenac", "Diclofenac", "OC(=O)Cc1ccccc1Nc1c(Cl)cccc1Cl", "medicines", tags=["NSAID"])
m("indomethacin", "Indomethacin", "COc1ccc2n(C(=O)c3ccc(Cl)cc3)c(C)c(CC(=O)O)c2c1", "medicines", ["indometacin"], tags=["NSAID"])
m("penicillin-g", "Penicillin G", "CC1(C)S[C@@H]2[C@H](NC(=O)Cc3ccccc3)C(=O)N2[C@H]1C(=O)O", "medicines", ["benzylpenicillin"], tags=["antibiotic"])
m("amoxicillin", "Amoxicillin", "CC1(C)S[C@@H]2[C@H](NC(=O)[C@H](N)c3ccc(O)cc3)C(=O)N2[C@H]1C(=O)O", "medicines", ["amoxycillin"], tags=["antibiotic"])
m("sulfanilamide", "Sulfanilamide", "Nc1ccc(cc1)S(N)(=O)=O", "medicines", ["4-aminobenzenesulfonamide"], tags=["antibiotic", "sulfa drug"])
m("sulfamethoxazole", "Sulfamethoxazole", "Cc1cc(NS(=O)(=O)c2ccc(N)cc2)no1", "medicines", tags=["antibiotic", "sulfa drug"])
m("ciprofloxacin", "Ciprofloxacin", "OC(=O)c1cn(C2CC2)c2cc(N3CCNCC3)c(F)cc2c1=O", "medicines", tags=["antibiotic"])
m("chloramphenicol", "Chloramphenicol", "OC[C@@H](NC(=O)C(Cl)Cl)[C@H](O)c1ccc(cc1)[N+](=O)[O-]", "medicines", tags=["antibiotic"])
m("metronidazole", "Metronidazole", "Cc1ncc([N+](=O)[O-])n1CCO", "medicines", tags=["antibiotic"])
m("fluconazole", "Fluconazole", "OC(Cn1cncn1)(Cn1cncn1)c1ccc(F)cc1F", "medicines", tags=["antifungal"])
m("acyclovir", "Aciclovir", "Nc1nc2n(COCCO)cnc2c(=O)[nH]1", "medicines", ["acyclovir"], note="Keto-amino 1H tautomer.", tags=["antiviral"], lookup="acyclovir")
m("oseltamivir", "Oseltamivir", "CCOC(=O)C1=C[C@@H](OC(CC)CC)[C@H](NC(C)=O)[C@@H](N)C1", "medicines", tags=["antiviral"])

# --- Natural products, flavors & fragrances ---------------------------------------------------
m("menthol", "(−)-Menthol", "CC(C)[C@@H]1CC[C@@H](C)C[C@H]1O", "natural", ["L-menthol", "(1R,2S,5R)-menthol", "menthol"], tags=["terpene", "flavor"], lookup="(-)-menthol")
m("camphor", "(+)-Camphor", "CC1(C)[C@@H]2CC[C@@]1(C)C(=O)C2", "natural", ["D-camphor", "(1R,4R)-camphor", "camphor"], tags=["terpene"], lookup="(+)-camphor")
m("r-limonene", "(R)-Limonene", "CC1=CC[C@@H](CC1)C(C)=C", "natural", ["D-limonene", "(+)-limonene", "limonene"], tags=["terpene", "fragrance"], lookup="D-limonene")
m("alpha-pinene", "(+)-α-Pinene", "CC1=CC[C@@H]2C[C@H]1C2(C)C", "natural", ["alpha-pinene", "(1R,5R)-α-pinene"], tags=["terpene"], lookup="(+)-alpha-pinene")
m("myrcene", "β-Myrcene", "CC(C)=CCCC(=C)C=C", "natural", ["myrcene", "beta-myrcene"], tags=["terpene"], lookup="myrcene")
m("eucalyptol", "Eucalyptol", "CC12CCC(CC1)C(C)(C)O2", "natural", ["1,8-cineole", "cineole"], tags=["terpene", "fragrance"])
m("geraniol", "Geraniol", "CC(C)=CCC/C(C)=C/CO", "natural", tags=["terpene", "fragrance"])
m("linalool", "(R)-Linalool", "CC(C)=CCC[C@@](C)(O)C=C", "natural", ["(−)-linalool", "licareol", "linalool"], tags=["terpene", "fragrance"], lookup="(R)-linalool")
m("geranial", "Geranial", "CC(C)=CCC/C(C)=C/C=O", "natural", ["citral A", "(E)-citral", "citral"], tags=["terpene", "flavor"])
m("r-carvone", "(R)-Carvone", "CC1=CC[C@H](CC1=O)C(C)=C", "natural", ["(−)-carvone", "L-carvone", "spearmint"], tags=["terpene", "flavor"], lookup="(R)-carvone")
m("s-carvone", "(S)-Carvone", "CC1=CC[C@@H](CC1=O)C(C)=C", "natural", ["(+)-carvone", "D-carvone", "caraway"], tags=["terpene", "flavor"], lookup="(S)-carvone")
m("vanillin", "Vanillin", "COc1cc(C=O)ccc1O", "natural", tags=["flavor"])
m("e-cinnamaldehyde", "(E)-Cinnamaldehyde", "O=C/C=C/c1ccccc1", "natural", ["trans-cinnamaldehyde", "cinnamaldehyde"], tags=["flavor"], lookup="trans-cinnamaldehyde")
m("eugenol", "Eugenol", "C=CCc1ccc(O)c(OC)c1", "natural", tags=["flavor"])
m("thymol", "Thymol", "Cc1ccc(C(C)C)c(O)c1", "natural", tags=["terpene", "flavor"])
m("e-anethole", "(E)-Anethole", "C/C=C/c1ccc(OC)cc1", "natural", ["trans-anethole", "anethole"], tags=["flavor"], lookup="trans-anethole")
m("methyl-salicylate", "Methyl salicylate", "COC(=O)c1ccccc1O", "natural", ["oil of wintergreen"], tags=["flavor"])
m("isoamyl-acetate", "Isoamyl acetate", "CC(C)CCOC(C)=O", "natural", ["isopentyl acetate", "banana oil"], tags=["flavor"])
m("ethyl-butyrate", "Ethyl butyrate", "CCCC(=O)OCC", "natural", ["ethyl butanoate"], tags=["flavor"])
m("coumarin", "Coumarin", "O=c1ccc2ccccc2o1", "natural", ["2H-chromen-2-one"], tags=["fragrance"])
m("zingerone", "Zingerone", "COc1cc(CCC(C)=O)ccc1O", "natural", ["vanillylacetone"], tags=["flavor"])
m("capsaicin", "Capsaicin", "COc1cc(CNC(=O)CCCC/C=C/C(C)C)ccc1O", "natural", tags=["alkaloid", "flavor"])
m("piperine", "Piperine", "O=C(/C=C/C=C/c1ccc2c(c1)OCO2)N1CCCCC1", "natural", tags=["alkaloid", "flavor"])
m("curcumin", "Curcumin (diketo form)", "COc1cc(/C=C/C(=O)CC(=O)/C=C/c2ccc(O)c(OC)c2)ccc1O", "natural", ["curcumin"],
  note="Diketo tautomer; the keto-enol tautomer is a different structure.", tags=["pigment"], lookup="curcumin")
m("resveratrol", "(E)-Resveratrol", "Oc1ccc(/C=C/c2cc(O)cc(O)c2)cc1", "natural", ["trans-resveratrol", "resveratrol"], tags=["polyphenol"], lookup="trans-resveratrol")
m("quercetin", "Quercetin", "O=c1c(O)c(-c2ccc(O)c(O)c2)oc2cc(O)cc(O)c12", "natural", tags=["flavonoid", "polyphenol"])
m("quinine", "Quinine", "COc1ccc2nccc([C@@H](O)[C@@H]3C[C@@H]4CCN3C[C@@H]4C=C)c2c1", "natural", tags=["alkaloid", "antimalarial"])
m("artemisinin", "Artemisinin", "C[C@@H]1CC[C@H]2[C@@H](C)C(=O)O[C@@H]3O[C@@]4(C)CC[C@@H]1[C@]32OO4", "natural", ["qinghaosu"], tags=["antimalarial", "terpene"])
