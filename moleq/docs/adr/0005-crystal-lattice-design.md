# 0005 — Crystal lattice design in the Build step

- **Status:** Accepted. Implemented at the maintainer's request (2026-12-08) and approved by the maintainer on 2026-12-09, including the scope wording in `CLAUDE.md`, the public-schema change (document schema 2), the COD data licensing (decision 5, option (a)) and the drawing and gesture conventions below.
- **Date:** 2026-12-08
- **Approver:** maintainer (approved 2026-12-09)
- **Changes:** the out-of-scope line "PBC/crystals, materials" in `CLAUDE.md` and "No PBC, lattice or fractional coordinates in MVP". Lattices become geometry-only design objects. Electronic-structure calculations stay molecular (isolated, non-periodic), and the rest of the MVP scope is unchanged.

## Context
On 2026-12-08 the maintainer asked for a fifth Library tab, **Lattices**, next to Atoms, Molecules, Groups and Bonds. The request had four parts:
- design many kinds of crystal lattices in the same 3D view, including advanced structures such as twisted bilayer graphene, with a lot of design flexibility;
- include many basic lattices, generated from lattice formulas;
- support "drag and extend, just like you do with walls in Clash of Clans";
- design only: "I don't need to calculate anything at the moment."

The project had no lattice model: `CLAUDE.md` excluded crystals, PBC and fractional coordinates from the MVP.

## Decisions
1. **Scope: design only.**
   - Lattices can be generated, laid out, extended, painted, edited atom by atom, moved, rotated, saved, reopened and exported as XYZ.
   - Nothing is computed for them. RHF is blocked while the project holds a lattice, with a stated reason ("This project holds a crystal lattice, which is for design only: calculations treat isolated molecules. Delete the lattice (or undo) to calculate orbitals."). Earlier results are marked stale, with a lattice-specific note.
   - Considered: computing the molecule and ignoring the lattices. Rejected, because a result shown beside a lattice would look like a result for the whole scene.
2. **Kernel entity `LatticeEntity`** (`packages/kernel/src/lattice.ts`). It is a separate entity, not a nullable lattice inside the molecular graph (`architecture.md`).
   - **Fields:**
     - cell vectors a₁, a₂, a₃ in Å, in the molecular frame;
     - which axes are periodic (a 2D sheet repeats along a₁ and a₂ only);
     - the origin of cell (0, 0, 0);
     - sites with atomic number, fractional coordinates and an optional label;
     - the included cells, stored as canonical runs `[i0, i1, j, k]` (cells i0 ≤ i < i1 of row j, layer k);
     - vacancies and substitutions keyed by `"i,j,k:s"`;
     - a stick cutoff;
     - the template reference (template ID, generator version `moleq-lattice/1`, parameters);
     - provenance.
   - **Derived, never stored:** atoms are expanded from the entity. Atom IDs are not minted, so a 100 000-atom sheet costs only a few runs.
   - **Limits:**
     - 64 lattices per project;
     - 60 000 sites per cell;
     - 150 000 lattice atoms per project;
     - cell indices within ±10 000, and at most 100 000 runs;
     - cell lengths 0.05–20 000 Å, cell volume at least 10⁻³ Å³;
     - stick cutoff 0–10 Å.

     The validator (`latticeProblems`) rejects invalid entities with a message.
   - **Command:** every change is one `editLattices` command (add, update or remove), so it is one undo step.
3. **Public schema: document `schemaVersion` 2** (`packages/io/src/native.ts`).
   - A document with lattices is written as schema 2, with a `lattices` array. A document without lattices is still schema 1, byte-compatible with earlier files.
   - Earlier builds refuse schema 2 with "unsupported document schema version" rather than dropping the lattices silently.
   - The project `formatVersion` stays 1.
   - Calculation snapshots never contain lattices, because calculations are blocked while lattices exist.
   - **Approved** by the maintainer on 2026-12-09, as a public schema change.
4. **Generators: package `@moleq/lattice`.**
   - It is pure TypeScript and depends only on `@moleq/kernel`. ESLint forbids other imports. It is lazy-loaded together with the materials file.
   - **136 templates in 11 categories:**

     | Category | Count | Templates |
     |---|---|---|
     | Twisted & moiré | 5 | twisted bilayer graphene; twisted multilayer graphene (alternating twist); twisted h-BN (parallel or antiparallel); twisted TMD; moiré heterobilayer (two different hexagonal crystals, isotropic strain of the top layer up to a chosen limit) |
     | 2D materials | 8 | graphene, h-BN, MoS₂, WS₂, MoSe₂, WSe₂, CdI₂, phosphorene; 1–40 layers with bulk stackings |
     | Nanotubes & ribbons | 2 | (n, m) nanotubes of graphene or h-BN; armchair or zigzag ribbons with optional edge hydrogens |
     | Crystal prototypes | 23 | fcc, bcc, hcp, diamond, graphite, rock salt, CsCl, zinc blende, wurtzite, fluorite, perovskite, L1₂, L1₀, NiAs, CdI₂, MoS₂, rutile, pyrite, spinel, A15, C15, Heusler, half-Heusler; elements and lattice constants editable |
     | Materials (COD) | 61 | measured structures (decision 5) |
     | Surfaces | 1 | slab of any library crystal cut along (hkl): 1–40 layer periods and a termination offset; bulk-terminated, unrelaxed |
     | Bravais lattices | 14 + 5 | the 14 space lattices and the 5 plane lattices |
     | Archimedean tilings | 11 | the 11 uniform tilings of the plane |
     | Model lattices | 5 | Lieb (2D and 3D), pyrochlore, stacked kagome, stacked honeycomb |
     | Custom | 1 | your own cell and atoms (`Element x y z` lines, fractions such as 1/2 allowed) |

   - **Formulas:**
     - Twisted cells use the commensurate coincidence-lattice construction. For twisted bilayer graphene, cos θ = (n² + 4nm + m²) / (2(n² + nm + m²)) (Lopes dos Santos, Peres & Castro Neto 2007/2012; Shallcross, Sharma, Kandelaki & Pankratov 2010).
     - The magic angle 1.0501° gives the (31, 32) cell with 11 908 atoms, period a / (2 sin θ/2).
     - A requested angle is matched within a tolerance and an atom limit, and the info line states the angle actually used.
     - Nanotube geometry: diameter a√(n² + nm + m²)/π, period √3·C/d_R (Saito, Dresselhaus & Dresselhaus 1998).
     - Tilings: Grünbaum & Shephard (1987).
     - Bravais lattices and prototypes: standard conventional cells (International Tables), with Strukturbericht designations.
   - **Checks:** each template is checked by oracle tests (`packages/lattice/test/generators.test.ts`) for coordination, distances, counts, periods, determinism and validity at its defaults.
   - **Excluded:** the dice (T₃) lattice. Its hub and rim sites form a triangular net, so sticks drawn by distance would show the wrong graph.
5. **Measured structures: the Crystallography Open Database.**
   - **Source:** COD (Gražulis et al. 2012), via the mirror `qiserver.ugr.es/cod`. 61 materials, from elements and binaries to oxides, TMDs and intermetallics.
   - **Generator:** `scripts/generate_lattice_data.py` turns the CIFs into `data/lattice/materials.json` (135 kB).
     - The CIFs are untrusted. They were downloaded into an empty directory and parsed with `python -I`; no CIF content is executed.
     - Each asymmetric unit is expanded with its CIF symmetry operators into the conventional cell.
     - Sites on special positions are placed exactly on them (mean over the site-symmetry group), because published values such as 0.3333 are truncated ⅓. The largest shift per material is recorded; it is at most 2.45 × 10⁻⁴ Å (CdI₂). Free coordinates are kept as published.
     - Coordinates are stored to 12 decimals.
   - **Shown with every material:** COD ID, journal citation and the COD terms from the CIF header.
   - **Licensing (approved 2026-12-09: option (a)).** 8 entries are public domain; 53 may be used "within the scientific community with attribution to the journal article". The maintainer chose between:
     - (a) keep the 53 attribution entries and their citations (chosen);
     - (b) regenerate with `--public-domain-only` (8 materials). Templates that need a missing material then fall back to design values or disappear.

     Under option (a) each citation stays with its data. `materials.json` stores it, and every lattice that uses a material's data carries the citation and the terms in its provenance. The inspector shows them and saved projects keep them. XYZ export carries no provenance, and its loss report says so.
   - **Measured or design.** Every generated lattice says which it is.
     - **Measured structure:** cell and positions from the cited CIF.
     - **Design values:** the user's or textbook choices, for example an edited lattice constant, a model lattice, the Heusler and half-Heusler prototype defaults (a = 6 Å) or the heterobilayer interlayer distance (default: mean of the two bulk spacings).
6. **Element data for lattices.** Crystals need elements outside the editor's ten.
   - `data/lattice/elements.json` holds Z 1–103 from RDKit 2025.09.3: symbol, name, van der Waals and covalent radii, atomic weight.
   - `data/lattice/element-colors.json` extends the MoleQ color standard. The editor elements keep their colors. Every other element takes a CSS named color from the dark red / pink / maroon family; within a material, elements get distinguishable colors.
   - Ribbon edge hydrogens sit at the sum of RDKit covalent radii, as a placement proposal (as in the editor). They are not a relaxed geometry.
7. **Drawing** (`features/lattice/LatticeLayer.tsx`, lazy). The compact molecule sizes apply (`viewport-display-rules`).
   - **Atoms:** 0.16 × van der Waals radius, as instanced spheres whose detail falls with atom count.
   - **Sticks:** 0.07 Å half-cylinders colored per atom. They join atoms closer than the lattice's stick cutoff (default 1.1 × the nearest-neighbor distance). Sticks are a drawing aid, not chemical bonds. Above 60 000 sticks they are drawn as lines.
   - **Outlines:** cell outlines are drawn for the selected lattice, up to 2 048 cells, and a bounding block otherwise.
   - **Selection:** a selected atom gets a 1.32× halo and a label (element, site label, cell).
   - **Clipping:** the camera's far plane now follows the content, so a fitted view of a 400 Å sheet is not clipped (it was fixed at 600 Å).
8. **Gestures.** Each gesture is transient until pointer-up, which commits one command; Esc cancels.
   - **Lattice tool (K):**
     - the chosen lattice follows the pointer as a translucent first block, with a label for its cells and atoms;
     - a click places it;
     - press and drag lays out cells along the in-plane axes, "like a wall";
     - Shift keeps the tool; placement snaps to 0.1 Å.
   - **Face handles:** a selected lattice shows ±a₁, ±a₂, ±a₃ handles. Dragging one adds or removes whole layers of cells, one per projected cell length, stopping at the atom limit.
   - **Paint cells (P):** drag to add or erase single cells in a chosen layer.
   - **Lattice atoms:**
     - pressing an atom selects it and its lattice;
     - dragging moves the lattice over its horizontal plane in 0.1 Å steps, or in the view plane with Shift;
     - Delete removes the selected atom (a vacancy), or the whole lattice when no atom is selected.
   - **Inspector:**
     - name, size in cells per axis, origin and rotation about x, y or z;
     - template parameters with Regenerate, which keeps position, orientation and cells;
     - stick cutoff;
     - element at the selected site (substitution), restore edits, duplicate and delete.
   - **Geometry drawer:** lists each lattice.
   - **XYZ export:** writes lattice atoms as plain atoms and reports what is lost (cell, periodicity, cells, edits, template).
9. **No added latency** (`moleq-no-added-latency`). The generators, the materials file, the tab, the inspector and the 3D layer are separate lazy chunks. They load when the Lattices tab opens or a lattice exists. The start-up bundle gains only kernel code and the tab and tool wiring (measured in the change report).

## Consequences
- Lattice designs can be saved and reopened, are undoable, and carry their provenance. Calculations remain molecular. A later periodic electronic-structure feature needs its own ADR (k-points, PBC integrals, a validated engine).
- The document schema has a second version. Both versions are validated on open, and old files open unchanged.
- Keeping the COD attribution entries (decision 5(a)) is a licensing commitment: their citations must stay with the data wherever MoleQ shows or saves it. Moving to public-domain data only is one regeneration with `--public-domain-only`.

## Testing
- **Generators:** `packages/lattice/test/generators.test.ts` (36 oracle tests).
- **Kernel and IO:** lattice operations, limits and validation (`packages/kernel/test/lattice.test.ts`, 22 tests) and the schema-2 project round trip (`packages/io/test/io.test.ts`).
- **View helpers:** `apps/web/src/features/lattice/latticeView.test.ts` (placement ranges, extend limits, picking, brush cells).
- **Data pipeline:** `services/api/tests/test_lattice_data.py` (CIF parsing, symmetry expansion, special positions, terms).
- **Browser:** `apps/web/e2e/lattices.spec.ts` covers lazy loading, the drag layout, handle extension with Esc, undo/redo, painting, atom edits, moving, save/reopen, a COD crystal, rotate and regenerate, and RHF blocking. Screenshots are `e2e/screenshots/30-*` to `37-*`.
