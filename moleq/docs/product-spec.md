# Product specification — molecular electronic structure

## Users and product promise
Quantum algorithm researchers, quantum chemists and computational physics groups need a visual and reproducible way to build a molecule, inspect its orbitals, choose an active space and export operators for a downstream solver. The broader electronic-structure audience also needs an approachable molecular editor and reliable mean-field results. Prioritize these workflows over a generic CAD platform.

## Scope ladder
| Stage | Features |
|---|---|
| First demonstrable slice | C/H editor, hydrogen, methane, ethene, ethane, acetylene, benzene; methyl, vinyl, ethynyl, phenyl fragments; explicit H; XYZ/native project; RHF/STO-3G; orbital table; active space; fermionic CSV/JSON and JW export |
| MVP hardening and expansion | Curated common main-group elements (proposed H, C, N, O, F, P, S, Cl, Br, I), common organic molecules/groups, SMILES and SDF/MOL import/export, deterministic conformer generation, manual constraints, optional geometry relaxation, orbital isosurfaces, additional validated basis sets, project history, search/filter and reproducibility bundle |
| Post-MVP | Open-shell references, DFT and correlated methods, localized orbitals in active spaces and orbital tracking, PES scans, automated active spaces, further mappings, solver plugins and benchmark dashboard |
| Later product lines | Ligand docking, proteins, materials calculations, periodic (PBC) electronic structure, MD, reactions, cloud, quantum execution and in-app agents |

Crystal lattice *design* moved into Build at the maintainer's request (2026-12-08; ADR 0005, approved 2026-12-09). Lattices are geometry only: calculations stay molecular and are blocked while a project holds a lattice.

Element availability is governed by validated data and editor support, not assumed engine support. Initial calculation mode is closed-shell RHF, real basis functions, isolated molecules. An editable radical or charged compound is not automatically computable with that mode. Show the exact reason and never change charge, geometry or multiplicity to force success. Expansion items are targets, not shipped features; implement and verify in order.

## Three core workspaces
**Build:** library with Atoms, Molecules, Groups, Bonds and Lattices; search by name/formula/tags, previews and provenance. Central 3D canvas with selection, gizmo, rotation, zoom, fit, labels, bond editing and geometry measurements. Inspector shows selection, Cartesian positions, distances/angles/dihedrals, formal charges and electronic-state settings. Save/open and import/export accessible from toolbar. User can assemble disconnected components; no automatic claim they form a bound complex.

**Orbitals:** show snapshot identity, charge, multiplicity, basis, reference method, SCF status and energy breakdown. MO rows display local orbital ID, energy (Ha or eV), occupation, symmetry only when calculated, and optional sourced orbital-character analysis. Visualize orbitals in the same viewport, computed by the compute service, never as decorative shapes.
- The default view is the bonding heatmap (ADR 0004): a see-through volume of |ψ|² of the localized orbitals (intrinsic bond orbitals), colored by type. σ is amber, π violet, lone pair (n) teal and core slate; cores are hidden by default. Brightness shows how |ψ|² falls off with distance. Each type can be hidden. A cutoff sets the lowest |ψ|² drawn, and the panel states the probability inside the colored region. Pointing at an orbital in the list draws it alone at full strength.
- One canonical orbital can be shown instead (Show in the orbital table, or the Canonical MO view): its |ψ|², red where ψ ≥ 0 and blue where ψ < 0, with ∫|ψ|² on the grid stated.
- In these steps each nucleus is shown only as its element symbol, ringed in the element color. Spheres and bonds are not drawn, so the heatmap is not hidden behind them.
- The orbital list and the orbital table show each orbital's type with its color: σ, π, n or core for localized orbitals. Canonical orbitals show their composition by type, for example "n + σ", and virtual orbitals are typed σ*, π* or empty.
- Build draws no orbitals. While building, orbitals are calculated automatically on the local service after each committed edit (the setting can be turned off), and the heatmap is prefetched, so the Orbitals step opens with it ready. Stale or blocked states are shown explicitly.
- Localization for display was moved into the MVP at the maintainer's request (2026-12-08; ADR 0002), and calculations were extended to the editor's ten elements (H, C, N, O, F, P, S, Cl, Br, I; ADR 0004). Active-space selection: active, frozen occupied, excluded virtual; show CAS(ne, no), qubits before reductions, occupied/frozen counts and selection diagnostics. User can select frontier presets and manually override. Preserve history; do not reuse selection across a new SCF without explicit validated mapping.

**Hamiltonian:** summary of active electrons, spin orbitals, mapping, units, constant term, threshold, discarded-term diagnostics, term counts and provenance. Search, sort, filter, paginate/virtualize. Export machine-readable terms, not only rendered LaTeX. Provide fermionic and JW representations from same scientific model. Show a warning if a full computation exceeds validated local resource limits.

## Molecular editor: interactions and acceptance
| Intent | Required behavior |
|---|---|
| Place atom | Drag or click-to-place; raycast to visible placement plane or chosen anchor; ghost preview; explicit depth/axis control and numerical coordinates |
| Add whole molecule | Insert a new disconnected component using fresh IDs; preserve internal geometry and bonds; transform all atoms rigidly; preview before commit |
| Attach fragment | Explicit target anchor and leaving atoms on both sides; preview bond order, orientation, distance and collision; optional rotate around attachment axis; commit as one transaction |
| Add/edit bonds | Select endpoints, choose single/double/triple/aromatic where supported; validate graph; no silent atom movement |
| Move atom/group | Axis/plane gizmo, numeric inputs, selection-aware move; preview only until commit; one undo restores exact previous state |
| Measure | 2 ordered atoms = distance, 3 = angle, 4 = signed dihedral; show undefined for degenerate geometry |
| Change distance/angle | Identify moving atom or fragment, fixed anchor and constraints; preview before commit; warn for ambiguous cyclic edits; no hidden optimization |
| Hydrogen completion | Explicit preview of added/removed H; commit one command; never add automatically on save or calculate |
| Conformer generation | Generate from validated graph with explicit method, version, seed; preserve stereochemistry; report failures; show generated vs experimental status |
| Delete/undo/redo | Remove dangling bond references atomically; restore IDs/positions; cancelled operations never enter history |
| Import | Show source, units, inferred connectivity, unsupported data/loss; accept or cancel; validate before adding to workspace |
| Place lattice | Lattice tool (K), or Place in the lattice designer: the lattice follows the pointer as a translucent first block labelled with its cells and atoms; a click places it, press-and-drag lays out cells along the in-plane axes like a wall; 0.1 Å snapping; Shift keeps the tool; Esc cancels; one command |
| Extend lattice | Face handles ±a₁, ±a₂, ±a₃ on the selected lattice: dragging adds or removes whole layers of cells, one per projected cell length, shows the count and stops at the atom limit; one command; Esc cancels |
| Paint cells | Paint tool (P): drag to add or erase single cells in the chosen layer; one command per stroke |
| Edit lattice | Pressing a lattice atom selects it and its lattice; dragging moves the lattice over its horizontal plane (Shift: view plane) in 0.1 Å steps; Delete leaves a vacancy, or removes the lattice when no atom is selected; the inspector substitutes the element at a site, rotates, regenerates with new parameters (keeping position, orientation and cells), sets the stick cutoff, duplicates and deletes |

Additional operations: box/multi-selection, duplicate, group translation/rotation, atom substitution, clear project with confirmation, snap toggle, camera fit and orientation cube, keyboard-only atom placement and numerical editing. Do not implement generic solid-CAD boolean tools. Bond perception is optional and distinct from explicit user connectivity.

## Library design
Start with reproducible RDKit-generated conformers or verified database structures (record exact ID, license and generation method). Whole molecules and attachable fragments are different library types. A substituent may have a dummy attachment marker in source data, but dummy atoms never enter a QC snapshot. Curated future groups: hydroxyl, carbonyl, amino, carboxyl, ether, amide, nitrile and others only after supported elements, attachment metadata and validation exist. Avoid hardcoded geometries presented as experimental truth. Distinguish stereoisomers, protonation states, conformers and tautomers; do not collapse them by name or formula.

The library has two tiers (ADR 0003). A few bundled whole molecules and the attachable groups load with the app. A larger molecule catalog (`data/library/catalog/`) must add no start-up cost: its index loads in idle time after first paint, or when the user searches, and each molecule's file loads on hover, focus, press, drag or insert. The Molecules tab groups the catalog by category; Essentials (the bundled molecules) is open by default. Search covers name, synonym, formula, tag and category, renders at most 50 results at a time and is deferred so typing stays responsive. Each row shows formula, atom count and a compute badge derived from the service's capabilities: "RHF", or "Build only" with the reason. Insert… shows a loading state while a molecule's file loads; Esc cancels it. Catalog entries record their PubChem identity check and whether their geometry is a force-field conformer or holds experimental bond lengths and angles (NIST CCCBDB), and the row tooltip says which.

The **Lattices** tab (ADR 0005) lists 136 lattice templates in 11 categories, with search: twisted and moiré stacks, 2D materials, nanotubes and ribbons, crystal prototypes, measured materials (Crystallography Open Database), surfaces ((hkl) slabs), Bravais lattices, Archimedean tilings, model lattices and a custom cell. Choosing one opens a designer with its parameters (elements, lattice constants, twist angle, layers and stacking, (n, m), (hkl) and so on), a live cell summary (sites, formula, atoms) and its source: "Measured structure" with the COD citation and terms, or "Design values". The tab's code and data load only when it opens or a project holds a lattice, so start-up is unchanged. Lattices are design only: the Orbitals step is blocked with the reason while a lattice exists, and XYZ export reports what it loses.

## Initial release acceptance
From an empty project, a user can construct or load ethene, edit geometry, save/reopen, compute converged orbitals, choose CAS(4,4) in STO-3G, generate both operator representations, export and independently reconstruct the active-space energy. Geometry and orbital changes visibly invalidate dependent results. A new user should be able to complete this path without reading source code; assess with 5–10 target researchers before adding large new domains. Proposed usability target: first successful preloaded ethene export in under five minutes excluding compute/installation time.
