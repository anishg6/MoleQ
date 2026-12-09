# Development roadmap — small vertical slices

Do not implement all packages upfront. Every milestone must result in a demonstrable local workflow; acceptance gates determine readiness, not estimated calendar dates.

| Milestone | Deliverable | Acceptance |
|---|---|---|
| M0 | Local web shell, design tokens, Vite/FastAPI skeleton, scripts and test infrastructure | Fresh documented local launch; health check; actual browser render; basic CI |
| M1 | Kernel + viewer + editor | Load methane; select and move atoms; numerical coordinates and distance; one undo per drag; save/reopen native project |
| M2 | C/H molecular library and attachment | Build ethene from atoms, insert a whole molecule, attach methyl with preview/leaving-atom handling; cancel and undo; XYZ import/export loss warnings |
| M3 | RHF/STO-3G via PySCF | Live H2 and ethene SCF with convergence diagnostics, immutable snapshot, orbital table and reference energy tests; invalid spin blocked |
| M4 | Active-space and Hamiltonian | Ethene CAS(4,4), frozen core, fermionic and JW export; correct active sector and CASCI energy; stale result protection |
| M5 | MVP polish | Orbital isosurfaces tied to real coefficients, search and virtualized term table, portable project, cancel/recover, usability tests, performance profiling, install/release checks |
| M6 | Broader electronic-structure editor | Add common organic elements, curated groups and molecules in small batches, SDF/SMILES, conformer generation and optional geometry optimization, additional validated basis sets; validate each capability separately |
| M7 | Post-MVP electronic structure | Open-shell methods, DFT/correlation, localization and tracking, PES, custom solver/mapping plugins only with approved scientific spec |

Initial research MVP acceptance is M0–M5; M6 is the proposed expansion of the electronic-structure product, not a prerequisite for the first local demo. Scope and timing subject to maintainer decisions. No materials calculations, periodic electronic structure or ligand-specific workflows until the electronic-structure product is validated with users. Crystal lattice design (geometry only, no calculations) was added to Build at the maintainer's request on 2026-12-08 (ADR 0005, approved 2026-12-09).

## Product validation
Interview target researchers who currently construct molecular Hamiltonians in scripts. Observe a preloaded ethene workflow, a custom geometry/fragment workflow, an arbitrary active-space task and export into their quantum toolkit. Measure time to first Hamiltonian, successful exports, error recovery, reproducibility and whether they would adopt it. Record friction and prioritize fixes over new method families. Avoid claims of competitive advantage without evidence.
