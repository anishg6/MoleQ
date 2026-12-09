# Reference sources and dependency review

Consult the pinned version's documentation before implementation; this blueprint does not pin versions or verify actual installed dependencies. Record versions, license and redistributable data provenance in the repo.

- Anthropic, [Steering Claude Code: when to use CLAUDE.md, skills, hooks, and subagents](https://claude.com/resources/articles/steering-claude-code-skills-hooks-rules-subagents-and-more). Context organization and deterministic hooks.
- [Claude Code documentation](https://code.claude.com/docs/en/overview): verify current skill, agent, rule and hook configuration before installing.
- MolSSI, [QCSchema specification components](https://molssi-qc-schema.readthedocs.io/en/latest/spec_components.html) and [topology schema](https://molssi-qc-schema.readthedocs.io/en/latest/auto_topology.html): structured interchange, molecular state and provenance. [Schema repository](https://github.com/MolSSI/QCSchema). Choose a stable compatible version, not a development schema blindly.
- [The RDKit Book](https://www.rdkit.org/docs/RDKit_Book.html): sanitization, aromaticity, stereochemistry and conformer generation; chemistry warnings depend on selected model/algorithm.
- [PySCF documentation](https://pyscf.org/): RHF, AO/MO integral transformations and CASCI effective Hamiltonians; validate against actual installed API.
- [ASE documentation](https://ase-lib.org/): optional independent geometry oracle.

For every element/fragment/fixture, retain source identifier, citation or generation recipe, exact tool version, units, seed if applicable, license and validation record. Do not copy third-party molecule libraries, images, basis data or models into a commercial package without confirming redistribution rights. Source constants through a pinned vetted CODATA-based library. A dependency being freely accessible does not establish commercial redistribution rights.

## Data sources used in the MVP

- Element display colors: the MoleQ atom color standard set by the maintainer on 2026-12-07: H white, O red, Cl green, N blue, C grey, S yellow, P orange, other elements mostly dark red, pink or maroon. The hex values for H, C, N, O, P, S, Cl, Br and the unknown-element color are the Jmol default CPK colors, which match those names (`argbsCpk` in `src/org/jmol/c/PAL.java`, [Jmol-SwingJS](https://github.com/BobHanson/Jmol-SwingJS) commit `31d22450c621fbfe2bc3c7e447b8c8a0663d3485`, retrieved 2026-12-07). F (#FF69B4, pink) and I (#800000, maroon) use CSS named colors instead of Jmol's light green and purple, to follow the standard. Values and attribution are in `data/library/element-colors.json`. Jmol is LGPL-2.1-or-later; the values are a display convention, not physical data. Maintainer: confirm this attribution is sufficient before a commercial release.
- Localized bonding display (ADR 0002):
  - Method: G. Knizia, "Intrinsic Atomic Orbitals: An Unbiased Bridge between Quantum Theory and Chemical Concepts", *J. Chem. Theory Comput.* **9**, 4834–4843 (2013), doi:10.1021/ct400687b. IAO and IBO (exponent 4), with the MINAO reference basis.
  - Implementation: PySCF 2.15.1 `pyscf.lo.iao`, `pyscf.lo.ibo` and `pyscf.lo.orth.vec_lowdin` (Apache-2.0), [PySCF documentation](https://pyscf.org/).
  - Isosurfaces: scikit-image 0.26.0 `measure.marching_cubes` (BSD-3), which implements T. Lewiner, H. Lopes, A. W. Vieira and G. Tavares, "Efficient implementation of Marching Cubes' cases with topological guarantees", *J. Graphics Tools* **8**(2), 1–15 (2003).
  - The 90% enclosed-probability default follows the common textbook boundary-surface convention; it is a display choice, adjustable from 50% to 95%. Since ADR 0004 the UI no longer draws these surfaces; the operations remain.
- Orbital heatmap and main-group RHF (ADR 0004):
  - Localization for iodine uses its STO-3G set as the IAO reference, because PySCF 2.15.1's MINAO set for I is valence-only. Semi-canonical lone pairs and the core separation are rotations inside the occupied space, documented in `compute-contracts.md`.
  - Rendering: emission–absorption volume rendering along view rays (N. Max, "Optical models for direct volume rendering", *IEEE Trans. Vis. Comput. Graph.* **1**(2), 99–108 (1995), doi:10.1109/2945.468400), on three.js 0.187 3D textures (MIT). The transfer function and colors are display choices (ADR 0004).
  - Energy oracle: NIST CCCBDB, NIST Standard Reference Database 101, Release 22 (May 2022). It provides HF/STO-3G total energies (`energy2x.asp`) at the CCCBDB HF/STO-3G optimized geometries (`geom3x.asp?method=1&basis=20`) for H₂O, NH₃, HF, PH₃, H₂S, HCl, HBr, N₂ and CO, retrieved 2026-12-08. The values are test oracles in `services/api/tests/test_elements.py` and are not shipped as app data.
  - Basis oracle: Basis Set Exchange STO-3G data (version 1, revision "Data from Gaussian09", 2018-06-19), retrieved 2026-12-08 into the test fixture `services/api/tests/fixtures/bse-sto-3g.json`. It is cited as B. P. Pritchard, D. Altarawy, B. Didier, T. D. Gibson, T. L. Windus, *J. Chem. Inf. Model.* **59**, 4814–4820 (2019), doi:10.1021/acs.jcim.9b00725. The basis sets themselves, as the BSE lists them:
    - H–F: W. J. Hehre, R. F. Stewart, J. A. Pople, *J. Chem. Phys.* **51**, 2657–2664 (1969), doi:10.1063/1.1672392.
    - P–Cl: W. J. Hehre, R. Ditchfield, R. F. Stewart, J. A. Pople, *J. Chem. Phys.* **52**, 2769–2773 (1970), doi:10.1063/1.1673374.
    - Br: W. J. Pietro, B. A. Levi, W. J. Hehre, R. F. Stewart, *Inorg. Chem.* **19**, 2225–2229 (1980), doi:10.1021/ic50210a005.
    - I: W. J. Pietro, E. S. Blurock, R. F. Hout, W. J. Hehre, D. J. DeFrees, R. F. Stewart, *Inorg. Chem.* **20**, 3650–3654 (1981), doi:10.1021/ic50225a013.

    The calculations use PySCF's built-in STO-3G data, which the test checks against the BSE values (≤ 1e-6).
- Molecule catalog (ADR 0003):
  - Structures: isomeric SMILES curated in `scripts/catalog_molecules.py`; conformers from RDKit 2025.09.3 (BSD-3-Clause) with ETKDGv3, MMFF94 (UFF fallback), seed 20251207, one thread.
  - Identity: [PubChem PUG REST](https://pubchem.ncbi.nlm.nih.gov/docs/pug-rest) (NCBI), queried by InChIKey and by name on 2026-12-08. The CID, title and InChIKey of each match are recorded in `data/library/catalog/pubchem-identity.json`; no PubChem structures or coordinates are copied.
  - Experimental geometries for 39 small molecules: *NIST Computational Chemistry Comparison and Benchmark Database* (CCCBDB), NIST Standard Reference Database 101, Release 22 (May 2022), [cccbdb.nist.gov](https://cccbdb.nist.gov/), experimental geometry pages `exp2x.asp?casno=<CAS>&charge=0`, retrieved 2026-12-08. The values and CCCBDB's reference label for each molecule are in `scripts/catalog_reference_geometries.py`. For example, "1966Herzberg" is G. Herzberg, *Electronic Spectra and Electronic Structure of Polyatomic Molecules*, Van Nostrand, New York, 1966, as CCCBDB lists it. The maintainer approved redistributing these values with attribution (2026-12-08; ADR 0003).
- Valence diagnostic: RDKit 2025.09.3 `PeriodicTable.GetValenceList`, applied with the isoelectronic rule for formal charges −1, 0 and +1 (`scientific-conventions.md`).
