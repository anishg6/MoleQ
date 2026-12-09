# Testing strategy and release gate

Scientific correctness requires evidence, not plausible-looking rendering. Pin reference library versions and fixtures; store fixture provenance, generation script, units, reference method and tolerances. Write failing tests first for kernel/numerical changes. Use independent reference implementations whenever possible rather than duplicating production formulas in tests.

| Layer | Required tests |
|---|---|
| Kernel | IDs/references, atomic commands, undo/redo incl. fragments, cancellation, immutable snapshots, graph/conformer consistency, distance/angle/dihedral degeneracy |
| Property tests | Rigid transforms preserve distances and angles; undo restores semantic state (history/revision may advance); native round-trip preserves supported full state; remapped IDs preserve graph topology; no dangling bonds |
| Geometry oracle | Compare nonperiodic distances/angles to ASE or independent analytic fixtures; explicit signed dihedral convention and tests |
| Chemistry | RDKit graph/stereo conversion, hydrogen completion, invalid valence handling, fragment attachment, seeded conformer generation; preserve user inputs on failures |
| IO | Native lossless round-trip, XYZ supported-field round-trip, SDF/SMILES semantics when added; import loss warnings, malicious/corrupt/oversized inputs |
| SCF | PySCF reference energies/occupations, convergence failures, charge and spin feasibility, C†SC≈I, dimensions, unit conversions, frame preservation |
| Active space | Disjoint/exhaustive classification, arbitrary noncontiguous selection, frozen core with CASCI reference h1eff/h2eff and constant; correct electron count |
| Hamiltonian | Analytic one-orbital model, antisymmetry and normal ordering signs, Hermiticity, particle conservation, alpha/beta conservation, correct identity convention, fermionic/JW matrix equivalence, CASCI energy in sector, permutation invariance |
| API | TS/Python schema agreement, hash consistency, bad request diagnostics, stale/late responses, cancel/timeout, resource caps, artifact hash/shape validation |
| UI | Playwright actual atom placement/drag, attach fragment, measurement, undo/redo, orbital selection, exports, no stale result mislabeling, keyboard use, responsive panels and screenshots |
| End-to-end | Fresh install, live browser → actual PySCF → exports → independent reconstruction; mocks not accepted as live integration |

## Initial reference fixture matrix
- H2 at declared test geometries: minimal analytic/FCI check and stretched bond warning.
- Methane: tetrahedral graph, conformer and RHF checks.
- Ethene: STO-3G 14 spatial orbitals, 16 electrons, full Hamiltonian dimensions and CAS(4,4) / 8 modes; use small CAS for dense comparisons, never dense 28-qubit matrices.
- Acetylene: triple-bond editing, linear angle/undefined dihedral behavior.
- Benzene: aromatic graph, equivalence and attachment behavior; test actual selected resource limits.
- Invalid fixtures: duplicate IDs, nonfinite coordinates, overlapped nuclei, odd-electron RHF, incompatible multiplicity, invalid active-space partition, unsupported format, stale orbital selection.
- Later: water, ammonia, ethanol and stereochemical examples when supported elements enter the milestone. Do not expand to crystal fixtures yet.

## Tolerance policy
Suggested starting tolerances for well-conditioned small float64 fixtures: geometry absolute 1e-8 Å; angle 1e-8 rad away from degeneracy; overlap identity max residual 1e-8; Hermiticity and integral comparison absolute 1e-10 Ha when using same underlying basis/coefficients; SCF/CASCI energies 1e-7 Ha for converged references with compatible settings; full small operator matrix max residual 1e-9 Ha. These are proposed defaults, not universal thresholds. State absolute/relative metric, numerical conditioning, truncation and fixture conditions; adjust with justification. Do not compare orbital coefficient signs directly for degenerate or phase-ambiguous orbitals. Use untruncated operators or account for error bounds. Run dense matrices only for explicitly small modes; sparse or sector-limited tests otherwise.

## Gate and automation
During edits: relevant tests and lint/typecheck. Milestone: full frontend suite, Python tests, live API integration, Playwright, fresh install, schema drift check, dependency boundary check, performance smoke and export validation. UI review captures before/after screenshots and real interaction outcomes; use stable fonts/viewport for visual regressions. Record passed, failed, skipped and unavailable commands distinctly. No claiming testing when unavailable. Set up CI and optional Claude hooks after real scripts exist; avoid running entire suites after every edit. Keep hook failures visible; do not grant broad tool permissions to bypass checks.

## Safety and reproducibility
Validate untrusted files before parse; cap bytes, atoms, basis functions, tensor and job resources; reject archive path traversal and unsafe binary/pickle loads; loopback only, restrict CORS, no external uploads or telemetry without explicit consent. Check local build dependencies/licenses and dataset/model redistribution terms. Reproduction bundles include source inputs, MO arrays, active-space selection, integrals, operator metadata, code/engine versions, thresholds and checksums. No secret paths or credentials in export or logs.
