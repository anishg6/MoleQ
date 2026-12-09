# Proposed decisions and approval gates

These are recommended defaults. A row claims maintainer approval only where it says so, with the date. The latest requested scope is molecular electronic structure first, with a high-quality drag-and-drop builder; other application domains are deferred.

| Decision | Proposed baseline | Revisit when |
|---|---|---|
| Product | Isolated molecules, electronic structure and quantum Hamiltonian compiler; crystal lattices as design-only geometry (ADR 0005, **approved by the maintainer 2026-12-09**) | Validated user demand for adjacent domains |
| Element coverage | C/H first slice, then the editor's ten elements for RHF/STO-3G (H, C, N, O, F, P, S, Cl, Br, I; ADR 0004, **approved by the maintainer 2026-12-09**): CCCBDB HF/STO-3G energy oracles and Basis Set Exchange basis checks; nonrelativistic, with a warning for Br and I | Each further element/fragment/basis capability tested; relativistic treatment if heavier elements are needed |
| Electronic reference | RHF closed-shell singlet, STO-3G first | Open-shell/DFT requirements approved |
| Data source | RDKit periodic table for appropriate element fields; cited alternatives for missing data; generated and cited fragments | Additional physical properties or redistribution needs |
| Geometry/energy units | Å, Hartree, radians internal, degrees display | Public convention changes require migration/approval |
| Model | Graph + conformers + electronic state + immutable snapshots/results | Review schemas before implementation |
| Mapping | Interleaved alpha/beta, zero-based, JW, explicit little-endian bit convention | Additional mappings validated independently |
| Persistence | Native JSON manifest + safe content-addressed artifacts | Multi-project indexing justifies SQLite |
| Frontend | TS/React/Vite/R3F/Zustand; no Rust/WASM initially | Profiling demonstrates need |
| Backend | FastAPI/PySCF/RDKit; QCElemental adapter; ASE optional oracle | Engine support/licensing review |
| IO | Native and XYZ first; SDF/MOL and SMILES next | CIF/POSCAR/PDB when corresponding domains approved |
| Hosting | Localhost first, no cloud/network services | Explicit enterprise deployment decision |
| License | Audit code, dependencies, generated/curated datasets before distribution | Maintainer selects project license and release strategy |
| AI/MCP | Development agents now; in-app AI/MCP later | Stable public commands and permission model |
| Resource limits | Conservative bounded jobs; set actual caps from measurements | Benchmarks on reference hardware |
| Orbital display | See-through |ψ|² volume heatmap in the Orbitals and Hamiltonian steps, colored by localized-orbital type (σ amber, π violet, n teal, core slate) or by phase for one canonical orbital (red ψ ≥ 0, blue ψ < 0); element-symbol labels instead of spheres there; no orbitals in Build (ADR 0004, **approved by the maintainer 2026-12-09**, including the `orbitals.heatmap` and `orbitals.density` operations, their schemas and the display conventions; supersedes the display parts of ADR 0002) | Removing the unused surface operations (`orbitals.field`, `orbitals.samples`, the surfaces of `orbitals.localized`) is a separate decision |
| Molecule catalog | 6 bundled molecules plus a lazily loaded catalog (426 molecules): curated SMILES, PubChem identity check, seeded RDKit force-field conformers, NIST CCCBDB experimental geometry for 39 small molecules; no added start-up cost (ADR 0003, **approved by the maintainer 2026-12-08**, including the catalog format, `formalCharge`, the valence rule and CCCBDB data use) | A QM geometry optimizer (geomeTRIC or pyberny) is approved for a later change; pick one, review its license and add reference tests when it is implemented |
| Crystal lattices | Library → Lattices designs lattices in the Build view (ADR 0005, **approved by the maintainer 2026-12-09**, including document schema 2, the drawing and gesture conventions and keeping all 61 COD structures with their citations; scope requested by the maintainer 2026-12-08): 136 templates generated from lattice formulas (twisted and moiré stacks such as twisted bilayer graphene, 2D materials, nanotubes and ribbons, crystal prototypes, (hkl) slabs, Bravais lattices, Archimedean tilings, model lattices, custom cells), 61 of them measured COD structures; lay out by dragging, extend with face handles, paint cells, substitute or remove atoms. `LatticeEntity` is separate from the molecular graph; document schema 2 is written only when a project holds lattices; calculations are blocked while a lattice exists | The COD terms change, or a redistribution needs public-domain data only (regenerate with `--public-domain-only`); periodic electronic structure needs its own ADR |

Routine implementation choices: proceed autonomously. Significant reversible architecture choices: document in ADR. Changes to approved public schemas, scientific conventions, scope, major dependencies, licensing, data exposure or irreversible migration: request maintainer approval. Do not stop for every CSS or private function choice.
