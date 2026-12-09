# Product specification — molecular electronic structure

## Users and product promise
Quantum algorithm researchers, quantum chemists and computational physics groups need a visual and reproducible way to build a molecule, inspect its orbitals, choose an active space and export operators for a downstream solver. The broader electronic-structure audience also needs an approachable molecular editor and reliable mean-field results. Prioritize these workflows over a generic CAD platform.

## Scope ladder
| Stage | Features |
|---|---|
| First demonstrable slice | C/H editor, hydrogen, methane, ethene, ethane, acetylene, benzene; methyl, vinyl, ethynyl, phenyl fragments; explicit H; XYZ/native project; RHF/STO-3G; orbital table; active space; fermionic CSV/JSON and JW export |
| MVP hardening and expansion | Curated common main-group elements (proposed H, C, N, O, F, P, S, Cl, Br, I), common organic molecules/groups, SMILES and SDF/MOL import/export, deterministic conformer generation, manual constraints, optional geometry relaxation, orbital isosurfaces, additional validated basis sets, project history, search/filter and reproducibility bundle |
| Post-MVP | Open-shell references, DFT and correlated methods, orbital localization/tracking, PES scans, automated active spaces, further mappings, solver plugins and benchmark dashboard |
| Later product lines | Ligand docking, proteins, materials, crystals/PBC, MD, reactions, cloud, quantum execution and in-app agents |

Element availability is governed by validated data and editor support, not assumed engine support. Initial calculation mode is closed-shell RHF, real basis functions, isolated molecules. An editable radical or charged compound is not automatically computable with that mode. Show the exact reason and never change charge, geometry or multiplicity to force success. Expansion items are targets, not shipped features; implement and verify in order.

## Three core workspaces
**Build:** library with Atoms, Molecules, Groups and Bonds; search by name/formula/tags, previews and provenance. Central 3D canvas with selection, gizmo, rotation, zoom, fit, labels, bond editing and geometry measurements. Inspector shows selection, Cartesian positions, distances/angles/dihedrals, formal charges and electronic-state settings. Save/open and import/export accessible from toolbar. User can assemble disconnected components; no automatic claim they form a bound complex.

**Orbitals:** show snapshot identity, charge, multiplicity, basis, reference method, SCF status and energy breakdown. MO rows display local orbital ID, energy (Ha or eV), occupation, symmetry only when calculated, and optional sourced orbital-character analysis. Visualize isosurfaces in the same viewport when available; do not approximate an orbital by a decorative shape. Active-space selection: active, frozen occupied, excluded virtual; show CAS(ne, no), qubits before reductions, occupied/frozen counts and selection diagnostics. User can select frontier presets and manually override. Preserve history; do not reuse selection across a new SCF without explicit validated mapping.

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

Additional operations: box/multi-selection, duplicate, group translation/rotation, atom substitution, clear project with confirmation, snap toggle, camera fit and orientation cube, keyboard-only atom placement and numerical editing. Do not implement generic solid-CAD boolean tools. Bond perception is optional and distinct from explicit user connectivity.

## Library design
Start with reproducible RDKit-generated conformers or verified database structures (record exact ID, license and generation method). Whole molecules and attachable fragments are different library types. A substituent may have a dummy attachment marker in source data, but dummy atoms never enter a QC snapshot. Curated future groups: hydroxyl, carbonyl, amino, carboxyl, ether, amide, nitrile and others only after supported elements, attachment metadata and validation exist. Avoid hardcoded geometries presented as experimental truth. Distinguish stereoisomers, protonation states, conformers and tautomers; do not collapse them by name or formula.

## Initial release acceptance
From an empty project, a user can construct or load ethene, edit geometry, save/reopen, compute converged orbitals, choose CAS(4,4) in STO-3G, generate both operator representations, export and independently reconstruct the active-space energy. Geometry and orbital changes visibly invalidate dependent results. A new user should be able to complete this path without reading source code; assess with 5–10 target researchers before adding large new domains. Proposed usability target: first successful preloaded ethene export in under five minutes excluding compute/installation time.
