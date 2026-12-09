# Proposed decisions and approval gates

These are recommended defaults, not claims of maintainer approval. The latest requested scope is molecular electronic structure first, with a high-quality drag-and-drop builder; other application domains are deferred.

| Decision | Proposed baseline | Revisit when |
|---|---|---|
| Product | Isolated molecules, electronic structure and quantum Hamiltonian compiler | Validated user demand for adjacent domains |
| Element coverage | C/H first slice; extend to common organic elements in batches | Each element/fragment/basis capability tested |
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

Routine implementation choices: proceed autonomously. Significant reversible architecture choices: document in ADR. Changes to approved public schemas, scientific conventions, scope, major dependencies, licensing, data exposure or irreversible migration: request maintainer approval. Do not stop for every CSS or private function choice.
