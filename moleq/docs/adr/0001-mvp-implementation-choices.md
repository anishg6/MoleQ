# 0001 — MVP implementation choices (M0–M5 vertical slice)

- **Status:** Proposed. Implemented in the MVP, awaiting maintainer approval.
- **Date:** 2026-12-07
- **Approver:** maintainer (pending)

## Context
The blueprint asks for a first slice from H/C editing to validated fermionic and Jordan–Wigner exports. These choices fill gaps the specs leave open. Each is reversible.

## Decisions

1. **Canonical snapshot hash `moleq-snapshot-v1`.**
   - Content: SHA-256 over a line-based encoding with the unit, the charge, the multiplicity, then one line per nucleus: `atomId|Z|x|y|z`.
   - Coordinates are written as big-endian IEEE-754 float64 hex, with −0 normalized to +0. This is exact and unambiguous across languages, with no decimal formatting.
   - The server recomputes the hash and rejects a mismatch.
   - Fixture: `packages/compute-spec/examples/snapshot-hash.json`, checked by both Vitest and pytest.
2. **Result IDs are content-addressed:**
   - SCF: `scf-<16 hex>` of the SCF input hash, which covers the snapshot, method, PySCF version and adapter version.
   - Hamiltonian: `ham-<16 hex>`.
   - Identical inputs reuse the stored result, which is reported in the job diagnostics.
3. **Orbital IDs are scoped to their SCF result** (`<scfId>/mo<i>`). The server rejects foreign IDs, so a selection cannot be reused across calculations by energy rank.
4. **Each job runs in its own spawned process**, with at most 2 concurrent jobs.
   - Cancellation terminates the process and never publishes a result.
   - Process spawn plus the PySCF import costs about 1–3 s per job. This was accepted for true cancellation; revisit with a warm pool if profiling justifies it.
5. **The fermionic operator and JW mapping are implemented in-house** (`services/api/app/hamiltonian/operators.py`) rather than adding OpenFermion or Qiskit Nature.
   - Validated against explicit Kronecker-product matrices, PySCF FCI/CASCI, and a literal MO-basis frozen-core formula.
   - This avoids a major dependency and licensing review for the MVP.
6. **Validation is part of generation.** Every Hamiltonian is checked before it is published:
   - CASCI energy vs. the lowest eigenvalue of the exported JW operator in the (Nα,Nβ) sector.
   - Reference-determinant energy vs. the RHF total.
   - Fermionic vs. Pauli matrices.
   - Hermiticity and sector leakage.

   Results are marked "partial" when the sector exceeds 5000 states.
7. **Imaginary residues below 1e-12 Ha are zeroed** in Pauli coefficients after verification; the maximum residual is reported. A residual above 1e-10 fails generation.
8. **Active orbitals are ordered by ascending MO index** from the UI. The API accepts any order, and the order defines the qubit assignment.
9. **Isosurfaces are computed on the server** with PySCF `eval_gto` on a 0.15 Å grid with 3 Å padding, then scikit-image marching cubes. The box-normalization integral ∫|ψ|² is reported as a diagnostic.
10. **Physical constants shown in the UI** (Hartree→eV) come from `scipy.constants` (CODATA) via `/capabilities`. They are never hardcoded in the frontend.
11. **The editor/viewer code lives in `apps/web`** (`features/viewer`, `app/store.ts`), not in separate packages yet. The kernel, chemistry-data, io, compute-spec and api-client are separate packages with lint-enforced boundaries. Extract editor/viewer packages when a second consumer appears.

## Consequences
- Changing the hash encoding or orbital ID scheme is a public-contract change and needs a version bump.
- Adding methods, bases or elements requires capability updates, new oracle tests and fixtures.

## Testing
- Vitest: kernel, IO, contracts.
- pytest: science and the live API.
- Playwright: the live end-to-end path, including independent reconstruction with `scripts/reconstruct_energy.py`.
