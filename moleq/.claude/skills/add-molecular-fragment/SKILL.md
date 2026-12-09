---
name: add-molecular-fragment
description: Add a curated molecule (bundled library or lazily loaded catalog) or an attachable molecular fragment with provenance, without adding UI latency.
---

# Add Molecular Fragment

Read product-spec ("Library design"), scientific-data-model (fragment model and molecule catalog format) and ADR 0003.
- Identify a licensed source or a reproducible RDKit generation recipe; record version, seed and units.
- Distinguish a whole molecule from an attachable fragment. For fragments, validate anchors, leaving atoms, orientation and bond orders.
- Check explicit hydrogens, stereo, geometry and the attachment product.
- Add library and atomic undo/redo fixtures. Never silently repair user input.

## Where a new whole molecule goes
- **Bundled library**, for attachable groups and the six Essentials only: `scripts/generate_library.py` → `data/library/library.json`. Everything in it is start-up cost, so keep it small.
- **Lazy catalog**, for every other whole molecule: add an `m(...)` line to `scripts/catalog_molecules.py`. Then:
  1. **Write the entry.** Use an isomeric SMILES with every stereocentre and stereogenic double bond specified, plus name, synonyms and tags. Add a `note` when the tautomer, protonation state or stereo is not the only reasonable reading. Molecules must be neutral, closed-shell, and use editor elements only.
  2. **Verify identity.** Run `scripts/verify_catalog_pubchem.py` (online; generic User-Agent; no user data) and require an accepted identity record. Fix the SMILES when PubChem disagrees; leave the molecule out when its identity cannot be settled to one structure.
  3. **Check geometry where force fields fail.** Small inorganic and cumulated molecules (diatomics, X=C=Y, S/P oxides and halides) get poor MMFF94/UFF geometries. Add cited experimental internal coordinates (NIST CCCBDB) to `scripts/catalog_reference_geometries.py`, or leave the molecule out. Never ship a geometry known to be wrong.
  4. **Regenerate offline.** Run `services/api/.venv/bin/python scripts/generate_catalog.py`. It fails on any identity, stereo, element, charge or reference-geometry mismatch.
  5. **Test.** Run `npx vitest run packages/chemistry-data`, `python -m pytest services/api/tests/test_catalog.py` and the Playwright `catalog.spec.ts`. Add CIP or E/Z oracle cases for new stereo molecules.

## Latency rules (maintainer, 2026-12-08: more molecules must not add latency anywhere in the app)
- **Start-up chunk:** no catalog data and no per-molecule import map in it. Data loaders live only in `catalog-files.ts`, which is imported dynamically. The vitest source check enforces this; also check the `vite build` chunk sizes.
- **Loading:** the index loads in idle time. Molecule files load on hover (100 ms dwell), focus, press, drag or insert. Insert… shows Loading…, and Esc cancels it.
- **Rendering:** render bounded lists, at most one category or 50 search results at a time. Use narrow store selectors and memoized rows.
- **Measuring:** compare a `vite preview` build before and after: first-canvas time, long tasks, bundle sizes, and insert and search latency. Report the numbers. A regression needs a fix or the maintainer's approval.

Return changed files, checks actually run, results and remaining blockers.
