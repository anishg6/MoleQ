# MoleQ — molecular electronic-structure workbench (MVP)

A local, desktop-first web app that takes a scientist from a custom molecular geometry to a
validated, reproducible qubit Hamiltonian, without writing chemistry code:

**Build → Orbitals (RHF/STO-3G) → Active space → Hamiltonian (fermionic + Jordan–Wigner) → Export**

Everything runs on your machine. The compute service binds to `127.0.0.1` only. There is no telemetry
and no cloud.

## Quick start

Requirements: Node ≥ 20 (with corepack), Python ≥ 3.10.

```sh
corepack enable          # provides the pinned pnpm
pnpm install             # JS workspace
pnpm setup:api           # creates services/api/.venv with pinned PySCF/RDKit/FastAPI
pnpm dev                 # API on 127.0.0.1:8765 + app on http://127.0.0.1:5173
```

### A first Hamiltonian in under five minutes

1. Click **Insert ethene**, then **Apply**. The orbitals are calculated automatically in the background; the status bar shows "orbitals 5 σ · 1 π".
2. Click **Next: Orbitals**. A see-through heatmap of the orbitals appears: σ bonds in amber and the π bond in violet. Each nucleus is labelled with its element symbol, and the panel lists the orbitals by type.
3. Choose **CAS(4,4)** and click **Continue to Hamiltonian**.
4. Click **Generate Hamiltonian**, then **Hamiltonian JSON** to export.
5. Check the export independently:
   `services/api/.venv/bin/python scripts/reconstruct_energy.py ~/Downloads/<file>.json`

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | API + Vite dev server (one command) |
| `pnpm typecheck` | `tsc` in every workspace package |
| `pnpm lint` | ESLint, including package-boundary rules (pure kernel, no deep imports) |
| `pnpm test` | Vitest: kernel, chemistry data, IO, compute contracts (fast-check property tests) |
| `pnpm test:py` | pytest: science oracles + live API integration (real PySCF/RDKit, spawned workers) |
| `pnpm e2e` | Playwright against the live API and app (no mocks), on its own ports (5183/8775) so it can run while `pnpm dev` is open; writes screenshots to `apps/web/e2e/screenshots/` |
| `pnpm build` | Production frontend build (`apps/web/dist`). If present, the API serves it at `127.0.0.1:8765`. |

## What is in the MVP

- **Editor.** You can:
  - Place atoms of ten elements (H, C, N, O, F, P, S, Cl, Br, I; keys `1`, `6`, `7`, `8`, `9` pick H, C, N, O, F) by clicking the grid plane (ghost preview), by dragging an element or a whole molecule from the library into the view, or by entering numeric coordinates. Placement is one-shot: after one atom or molecule the tool returns to Select, so the cursor is free. Hold `Shift` to keep placing; `Esc` leaves the Place tool.
  - Add bonded atoms, and edit bonds as single, double, triple or aromatic.
  - Drag a selection in the view plane, with one undo step per drag; `Esc` cancels.
  - Box-select by dragging on empty space with the Select tool: atoms whose centers fall inside, and bonds whose midpoints fall inside (`Shift` adds). `Delete` removes the selected atoms and bonds in one undoable step.
  - Edit x/y/z numerically.
  - Measure distance, angle and signed dihedral. Degenerate geometry shows as "undefined". The bond-angle overlay (`N`) shows every angle between two bonds, in degrees, and follows drags live.
  - Set a distance, which moves the side of the bond with the selected atom and warns for rings.
  - Translate the selection, delete atoms, and undo/redo.
  - Rotate a selection of two or more atoms. Drag the X, Y or Z ring drawn around it, or drag its center point for free rotation. `Shift` snaps to 15°, `Esc` cancels, and each rotation is one undo step. A plain click on an atom under a ring still selects it. The inspector can also rotate by a typed angle about X, Y or Z, around the selection centroid.
  - Navigate: right-drag or `⌥`/`Alt`-drag rotates, middle-drag or `Shift`+right-drag pans, the wheel zooms, `F` fits the view. Scrollbars appear when the cursor nears the bottom or right edge of the view; dragging them pans left/right or up/down.
  - View: a large XY placement grid with 1 Å lines and a 0.1 Å subgrid (`G` / `Shift+G`), element-symbol labels (`L`; internal atom IDs appear only in tables and the inspector), and compact ball-and-stick atoms in the MoleQ color standard: H white, O red, Cl green, N blue, C grey, S yellow, P orange; other elements dark red, pink or maroon. Values and sources are in `data/library/element-colors.json`. The axis indicator in the corner has five styles (arrows, minimal, view cube, classic balls, hidden). Click an axis or a cube face to look along it.
- **Library.** 432 whole molecules in 20 categories, from H₂ and benzene to amino acids, sugars, steroids, vitamins, common medicines and natural products. Search by name, synonym, formula or tag. Each inserted molecule becomes a disconnected component with fresh IDs and a rotation preview.
  - Six molecules (H₂, methane, ethane, ethene, acetylene, benzene) are bundled with the app. The rest are a catalog that never slows start-up: its index loads in idle time after the first paint, and each molecule's file only when its row is hovered, focused, dragged or inserted (ADR 0003).
  - Each row says whether this build can calculate the molecule ("RHF") or only build it ("Build only"), with the reason. The "RHF-ready only" filter hides the rest.
  - Formal charges in charge-separated molecules (nitro groups, CO, N₂O, O₃, HNO₃) are kept and shown on atom labels (for example C⁻ and O⁺ in CO) and in the inspector.
- **Attachable groups.** Methyl, vinyl, ethynyl and phenyl attach with an explicit target anchor and leaving atom. The preview shows torsion and bond length, collisions are warned, and the attach is one atomic command.
- **Crystal lattices (design only; ADR 0005).** The Library's **Lattices** tab designs crystal lattices in the same 3D view.
  - 136 templates built from lattice formulas, in 11 categories: twisted and moiré stacks (twisted bilayer and multilayer graphene, twisted h-BN and TMDs, heterobilayers), 2D materials with 1–40 layers, (n, m) nanotubes and ribbons, 23 crystal prototypes, 61 measured materials from the Crystallography Open Database, (hkl) slabs, the 14 + 5 Bravais lattices, the 11 Archimedean tilings, model lattices (Lieb, pyrochlore, kagome, honeycomb) and a custom cell. Every lattice says whether it is a measured structure (with its COD citation) or design values.
  - Twisted bilayer graphene uses the commensurate cell for the requested angle; the magic angle 1.0501° gives 11 908 atoms. The info line states the angle actually used.
  - **Lay out like walls.** The lattice tool (`K`) shows the lattice as a translucent first block under the pointer: a click places one block, press-and-drag lays out cells. A selected lattice has ±a₁/±a₂/±a₃ face handles; drag one to add or remove layers of cells. **Paint cells** (`P`) adds or erases single cells. Each gesture is one undo step, and `Esc` cancels.
  - Press a lattice atom to select it, drag to move the lattice, and `Delete` to leave a vacancy. The inspector substitutes elements, rotates, regenerates with new parameters (keeping position, orientation and cells), sets the stick cutoff, duplicates and deletes.
  - Lattices are saved in the native file (document schema 2 when a project holds lattices) and exported to XYZ as plain atoms with a loss report. Nothing is calculated for them: RHF is blocked, with the reason, while a lattice exists. Their code and data load only when the tab opens or a lattice exists.
- **Library provenance.** Library geometries are generated reproducibly by RDKit (ETKDGv3, then MMFF94, with a fixed seed): see `scripts/generate_library.py` and `scripts/generate_catalog.py`. They are force-field conformers, not experimental structures, with one exception: 39 small molecules (water, CO₂, N₂, SO₂, HCN, …) whose bond lengths and angles are held at experimental values from NIST CCCBDB (`scripts/catalog_reference_geometries.py`).
  - Catalog structures are curated isomeric SMILES (`scripts/catalog_molecules.py`) whose identity was checked against PubChem by InChIKey and name (`scripts/verify_catalog_pubchem.py`, online, optional). The generator checks that every stored 3D structure gives the same InChIKey, stereo included.
  - Regenerate offline with `services/api/.venv/bin/python scripts/generate_catalog.py` (about 3.5 minutes; byte-for-byte reproducible with RDKit 2025.09.3).
- **Hydrogen completion** uses RDKit `AddHs(addCoords=True)` with RDKit's default valences, for all ten editor elements. It always shows a preview first and never runs automatically.
- **Files.**
  - **Native `.moleq.json`:** lossless save and reopen, including result records. Opening validates the file as untrusted input.
  - **XYZ import:** shows a loss report and perceived bonds before anything changes.
  - **XYZ export:** lists what XYZ cannot keep.
- **RHF/STO-3G via PySCF.**
  - Accepts the editor's ten elements: H, C, N, O, F, P, S, Cl, Br and I.
    - Validated against NIST CCCBDB HF/STO-3G total energies within 1e-6 Eh for H₂O, NH₃, HF, PH₃, H₂S, HCl, HBr, N₂ and CO.
    - The STO-3G data of all ten elements is checked against the Basis Set Exchange.
    - Results with Br or I carry a warning that relativistic effects are not included.
  - Runs on an immutable snapshot with a canonical SHA-256 hash; TS and Python agree, checked by a cross-language fixture.
  - Jobs run in a spawned worker process, so cancel is real.
  - Converged results only. Shows convergence diagnostics, CᵀSC−I, and the HOMO–LUMO gap with a warning when it is small.
  - Orbital table with Mulliken AO character and energies in Ha/eV (CODATA via SciPy).
  - **Automatic while building** (on by default; a checkbox in the Orbitals step turns it off).
    - About 0.45 s after each committed edit, RHF runs on the local service.
    - A result for the same geometry is reused (undo is instant).
    - A newer edit supersedes an older automatic run.
    - Structures that cannot be calculated show the reason instead.
    - The status bar shows the state, for example "orbitals 5 σ · 1 π".
  - **3D view in the Orbitals and Hamiltonian steps**: a see-through volume heatmap of |ψ|², computed by the service from the stored MO coefficients on a 0.15 Å grid. Build draws no orbitals.
    - Each nucleus is shown as its element symbol, ringed in the element color. No spheres or bonds are drawn over the heatmap.
    - **Bonding heatmap** (default):
      - It shows the intrinsic bond orbitals (IBO, Knizia 2013, via PySCF), an exact rotation of the occupied orbitals, summed by type: σ amber, π violet, lone pairs (n) teal and cores slate (cores are off by default).
      - Brightness follows log |ψ|², so the heatmap shows how the probability falls off with distance.
      - Each type can be switched off.
      - A cutoff slider sets the lowest |ψ|² drawn, and the panel says how much of the probability the colored region holds.
      - The orbital list shows each orbital's type chip, atoms and hybrids, for example "σ C–H" with C sp2.61 · H s. Pointing at a row draws that orbital alone.
    - **Canonical MO**: one canonical orbital's |ψ|², red where ψ ≥ 0 and blue where ψ < 0, with ∫|ψ|² on the grid. The HOMO is shown first; **Show** in the orbital table picks another.
    - **Orbital table types:** each canonical orbital has a type column with its composition by localized type, for example "π" or "n + σ". Virtual orbitals are typed σ*, π* or empty.
- **Active space.**
  - Presets: frontier CAS(n,n) or the full space. Each orbital's role can be overridden: frozen / active / excluded.
  - Orbital IDs are scoped to one SCF result, so selections cannot leak across calculations.
- **Hamiltonian.**
  - Frozen-core effective integrals, a canonical fermionic operator, and Jordan–Wigner Pauli terms.
  - Threshold with dropped-L1 reporting.
  - Searchable, sortable, virtualized term table.
  - Exports: authoritative JSON (conventions, snapshot, MO provenance, integrals, both operators, diagnostics) plus fermionic and Pauli CSV.
- **Validation on every generation.**
  - PySCF CASCI energy compared with the lowest eigenvalue of the exported JW operator in the (Nα,Nβ) sector.
  - Reference-determinant energy compared with the RHF total.
  - Fermionic and Pauli matrices compared.
  - Hermiticity and sector-leak checks.
  - Nothing is published if any check fails.
- **Stale-result protection.** Any geometry or state change marks dependent results stale in the UI. A late result for an old geometry is kept in history but never applied. Undo back to the same geometry makes the result current again, because the hash matches.

## Conventions

These summarize `docs/scientific-conventions.md`:

- **Units:** Å, Hartree, radians internally (degrees in the UI).
- **Spin orbitals:** mode `2p` = α, `2p+1` = β of the p-th selected active orbital, in ascending MO index.
- **Qubits:** qubit j = mode j. The basis index has bit j = occupation of mode j. In dense strings the leftmost character is the highest qubit.
- **Fermionic terms:** creation operators ascending, then annihilation operators descending; identity = `[]`.
- **Constant energy:** E_core is included once in the identity term. Do not add `constantEnergy` again.

## Repository layout

The structure follows `docs/directory-structure.md`; packages are created only where the slice needs them.

```
apps/web                  React + R3F + Zustand app, Playwright e2e
packages/kernel           pure TS: model, atomic commands, undo, geometry, validation, snapshot hash, planners
packages/chemistry-data   element facts + molecule/fragment library (generated, with provenance)
packages/io               native project + XYZ (loss reporting, untrusted-input parsing)
packages/lattice          pure TS lattice generators and 136 templates (depends only on kernel; lazy-loaded)
packages/compute-spec     JSON Schemas v1 (shared by TS ajv and Python jsonschema), examples, types
packages/api-client       typed client; every response validated against the contract
services/api              FastAPI + PySCF + RDKit; jobs, artifacts, Hamiltonian, tests
scripts/                  dev launch, library and lattice data generation, independent energy reconstruction
data/library              generated element table, bundled library and lazy molecule catalog (RDKit 2025.09.3, seed 20251207)
data/lattice              61 COD crystal structures, element data Z 1–103 (RDKit 2025.09.3), lattice element colors
docs/                     product, architecture and science specifications (the blueprint)
```

## Known limitations

These are deliberate MVP scope limits:

- Calculations cover ten elements (H, C, N, O, F, P, S, Cl, Br, I) with a nonrelativistic Hamiltonian. For Br and I this misses relativistic effects on core orbitals and total energies; the result says so.
- In the heatmap, core orbitals are narrower than the 0.15 Å grid, so their brightness shows sampled values, not their peaks; the panel says so.
- The method is closed-shell RHF/STO-3G only. Radicals and charged odd-electron states are blocked with the exact reason; nothing is changed automatically.
- There is no angle/dihedral *setting* (measurement only), and no geometry optimization or conformer generation.
- Catalog geometries are force-field conformers, except the 39 small molecules with experimental bond lengths and angles. 425 of 432 catalog molecules are RHF-ready in this build; the other 7 exceed the 60-atom limit.
- Active-orbital ordering follows MO index; there is no custom reordering UI. The API itself accepts any order.
- The bonding heatmap uses localized orbitals (IBO) for display only; the active space and Hamiltonian use canonical orbitals. IBOs localize delocalized π systems into Kekulé-like bonds (benzene: three π bonds), which is the localized description, not resonance.
- Dense validation runs for sector dimension ≤ 5000 (up to CAS(8,8)). Larger active spaces (≤ 10 orbitals) report the CASCI oracle with validation marked "partial".
- Job records are in memory; results and artifacts persist in `.moleq-data/`, which is gitignored. A project reopened on another machine keeps its result records, but term tables need the artifacts from the machine that computed them.
- Resource caps (60 atoms, 300 basis functions, 10 active orbitals, 900 s per job) are conservative defaults, not benchmarks.
- Crystal lattices are design only (ADR 0005). Nothing periodic is calculated, and RHF is blocked while a project holds a lattice. Export is XYZ only (no CIF or POSCAR), as plain atoms with a loss report. Sticks join atoms closer than a cutoff: a drawing aid, not bonds. Measured structures are as published (COD), slabs are bulk-terminated and unrelaxed, and twisted stacks are rigid layers.
- In the lattice view, an unselected lattice shows a bounding outline instead of its cell outlines, and the placement label can be clipped at the edge of the view. The lattice inspector sits below the library list, so a long list needs scrolling.
- No license has been selected yet; see `docs/decisions.md`. Dependency licenses: PySCF (Apache-2.0), RDKit (BSD-3), FastAPI (MIT), three.js (MIT), React (MIT).
