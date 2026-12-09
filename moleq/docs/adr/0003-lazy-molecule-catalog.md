# 0003 — Lazily loaded molecule catalog with identity and geometry checks

- **Status:** Accepted. Implemented at the maintainer's request and approved by the maintainer on 2026-12-08.
- **Date:** 2026-12-08
- **Approver:** maintainer (approved 2026-12-08)

## Context
The maintainer asked for many more insertable molecules, including larger and popular organic compounds, without adding latency anywhere in the app. The bundled library (`data/library/library.json`) is imported synchronously, so every molecule added there would add to the start-up bundle, parse time and memory. Two scientific requirements constrain the content: chemical data must be sourced and traceable, and no output may be fabricated.

## Decisions
1. **A separate catalog, loaded lazily.** `data/library/catalog/` holds:
   - a small index (names, synonyms, formulas, categories, atom counts, elements; no geometry);
   - one compact file per molecule.

   `packages/chemistry-data/src/catalog.ts` loads the index once, in idle time after first paint, or at once when the user searches. Each molecule file is loaded only when its row is hovered (100 ms dwell), focused, pressed, dragged or inserted.
   - The loaders live in `catalog-files.ts`, which is itself imported dynamically: Vite turns the per-molecule dynamic import into a 426-entry map (47 kB) that must not be in the start-up chunk.
   - The six bundled molecules stay synchronous, so Insert is immediate for them and the panel lists them before the index arrives.
   - Considered: adding the molecules to `library.json` (rejected: start-up cost grows with the catalog); fetching from a public service at run time (rejected: offline use and privacy).
2. **Structures from curated SMILES, identity checked against PubChem.** `scripts/catalog_molecules.py` lists 426 molecules as isomeric SMILES, with every stereocentre and stereogenic double bond specified. Names state the tautomer or protonation state where it matters (for example neutral amino acids, the diketo form of curcumin).
   - `scripts/verify_catalog_pubchem.py` (online, optional) looks up each SMILES' InChIKey and the display name in PubChem and records the CID and relation in `pubchem-identity.json`. Every entry is accepted; the generator refuses entries without an accepted record.
   - The PubChem check found and corrected wrong stereo or anomers for (R)/(S)-carvone, β-D-fructose and β-lactose. Porphine and indigo were left out because their identity could not be settled to one structure.
3. **Geometry: a reproducible RDKit recipe, with experimental values where force fields fail.** `scripts/generate_catalog.py`:
   - builds conformers with ETKDGv3 (seed 20251207, one thread), `min(60, 10 + 5·rotatable bonds)` of them;
   - optimizes each with MMFF94, or UFF where MMFF94 has no parameters, and keeps the lowest-energy conformer;
   - writes principal axes (a proper rotation) and coordinates rounded to 1e-4 Å, with Kekulé bonds and formal charges;
   - requires that the InChIKey perceived from the stored 3D structure equal the SMILES' InChIKey. The one exception is cage stereo that the SMILES leaves open and only one geometry can realize (norbornane, cubane, …), recorded as `inchiKey3D`.

   MMFF94 and UFF give poor bond lengths for several small inorganic and cumulated molecules; for example, C=O in CO₂ came out at 1.22 Å against 1.162 Å measured. For 39 small molecules, `scripts/catalog_reference_geometries.py` cites the NIST CCCBDB experimental internal coordinates. The force-field conformer is re-optimized with those bond lengths and angles held fixed, then every cited coordinate is checked: bonds within ±0.002 Å, angles within ±0.2°. Symmetry-distinct values that SMARTS cannot assign, as in HNO₃, are checked within ±0.05 Å / ±5°. The index marks fully experimental entries (`geometry: "experimental"`).
   - Left out instead of shipped with a wrong geometry: SF₆ (no force-field parameters) and allyl isothiocyanate (MMFF94 gives C=S 1.80 Å, with no reference available to correct it).
   - Considered: a QM geometry optimization (rejected for now: it needs a new optimizer dependency such as geomeTRIC or pyberny and a method choice, which is a maintainer decision).
4. **Formal charges are part of the data.** Charge-separated groups (nitro, CO, N₂O, O₃, HNO₃) carry RDKit's formal charges. `NewAtom.formalCharge` was added to the kernel's `editStructure` command, and library cloning keeps the charges. Atom labels show them as superscripts and the inspector shows them as numbers.
5. **Valence diagnostic aware of formal charge and expanded valence.** Built from RDKit's `GetValenceList` with the isoelectronic rule (Z − q), for formal charges −1, 0 and +1. Other charges give an informational "unchecked" diagnostic instead of a false warning. See `scientific-conventions.md`.
6. **Latency budget, measured before and after** (vite preview build, headless Chromium on the development Mac, medians):
   - Start-up: first canvas 143–146 ms (before: 143–144 ms); long-task total 419–422 ms (before: 422–427 ms); unchanged within noise.
   - Start-up chunk: +14.6 kB raw, +5.0 kB gzip (new panel, search and validation code). Catalog chunks after first paint: index 71 kB (13.5 kB gzip), loader 47 kB (7.6 kB gzip).
   - Insert of a bundled molecule: unchanged.
   - Catalog insert, from click to the painted preview: +13 to +32 ms on the first insert of a molecule (file load and validation), and the same as a bundled insert once the file is loaded or prefetched.
   - Search: 2–9 ms to results, with no long tasks while typing.
   - Lists render at most one expanded category (≤ 35 rows) or 50 search results at a time ("Show 50 more"). No virtualization is needed at that size.
7. **Compute badges** on each row: "RHF" when the molecule's elements and atom count are within what the running service reports in `/capabilities`, "Build only" with the reason otherwise. The basis-size limit is still checked when the user calculates. 82 of 432 catalog molecules are RHF-ready in this build (H/C only, ≤ 60 atoms). *Update (ADR 0004, 2026-12-08):* RHF now accepts H, C, N, O, F, P, S, Cl, Br and I, so 425 of 432 are RHF-ready; the other 7 have more than 60 atoms.

## Consequences
- The app offers 432 whole molecules in 20 categories, searchable by name, synonym, formula, tag or category. Start-up time is unchanged.
- Most catalog molecules contain N, O, S, P or halogens, so they can be built, edited, saved and exported but not yet calculated (RHF is validated for H and C only). *Update (ADR 0004):* calculations now accept the editor's ten elements.
- Catalog geometries, other than the 39 small molecules with experimental values, are force-field conformers: reasonable starting structures, not experimental or QM-optimized ones. The UI says so in each row's tooltip.
- Regenerating the catalog is offline (`services/api/.venv/bin/python scripts/generate_catalog.py`, about 3.5 minutes) and byte-for-byte reproducible with the pinned RDKit. `services/api/tests/test_catalog.py` regenerates a sample and compares.

## Approvals (maintainer, 2026-12-08)
The maintainer approved all four open items:
1. **Public data format:** the catalog index and molecule file format 1 (`scientific-data-model.md`), and `NewAtom.formalCharge` in the kernel command.
2. **Scientific convention:** the valence diagnostic rule (decision 5).
3. **Experimental reference geometries and licensing:** the use of NIST CCCBDB experimental internal coordinates (decision 3), and redistributing those numerical values with attribution (`licensed_packages.txt`, section 6).
4. **QM geometry optimizer:** adding an optimizer dependency (geomeTRIC or pyberny) for QM-optimized catalog geometries. This is approved for a later change; it is not implemented here. That change still needs the choice between the two packages, their license review, a method choice and reference tests.

## Testing
- `packages/chemistry-data/test/catalog.test.ts` (Vitest):
  - lazy loading, and no catalog data in the start-up bundle;
  - index integrity;
  - every molecule expands and validates with zero diagnostics;
  - file-size budgets;
  - search ranking;
  - malformed files rejected.
- `services/api/tests/test_catalog.py` (pytest), recomputed independently from the stored files:
  - InChIKey from 3D for all 426 molecules;
  - CIP labels against the names (17 molecules);
  - double-bond and ring geometry against the names (9 molecules);
  - all 39 reference geometries;
  - byte-for-byte regeneration of 6 molecules.
- `packages/kernel/test/valence.test.ts`: charged and expanded valences, and formal charges through commands, insert and undo/redo.
- `apps/web/e2e/catalog.spec.ts` (Playwright, live API):
  - no molecule files fetched at start-up;
  - search, insert, undo and redo;
  - category badges and the RHF-ready filter;
  - drag-insert;
  - a slow load shows Loading… and Esc cancels it;
  - a failed index load shows Retry and recovers;
  - formal-charge labels.
