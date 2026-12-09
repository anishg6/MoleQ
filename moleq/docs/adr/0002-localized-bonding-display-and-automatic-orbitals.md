# 0002 — Localized bonding display and automatic orbitals while building

- **Status:** Proposed. Implemented at the maintainer's request (2026-12-08); the public-schema and convention details below await approval.
- **Date:** 2026-12-08
- **Approver:** maintainer (pending)
- **Superseded in part** by ADR 0004 (2026-12-08): the 3D view now shows a |ψ|² heatmap instead of surfaces. Decision 3 (surfaces), the bonding-picture colors in decision 5, and decision 6 (drawing styles) no longer describe the UI. Decisions 1, 2, 4 and 7 and the backend operations remain.

## Context
The maintainer asked for the orbital display to look like the textbook figure of ethene: sp² hybrids and σ bonds in one color, the unhybridized p orbitals and the π bond as lobes above and below a translucent molecular plane. The request had three parts:
- the picture must be the real probability distribution, computed scientifically;
- orbitals and their distribution are calculated in the backend while the user builds;
- they are shown appropriately.

Canonical RHF orbitals are delocalized, so they do not give one lobe per bond. Orbital localization was listed as post-MVP in `product-spec.md`; this request moves localization *for display* into the MVP. The Hamiltonian workflow still uses canonical orbitals.

## Decisions
1. **Localization method: intrinsic bond orbitals.** IBO (exponent 4) uses intrinsic atomic orbitals (IAOs) from the MINAO reference basis, through `pyscf.lo.iao` / `pyscf.lo.ibo` (PySCF 2.15.1). The method is a unitary rotation of the occupied space, so the density and the energy are unchanged; the residuals are reported.
   - Considered: Boys, which turns a C=C double bond into two bent "banana" bonds instead of σ + π; Pipek–Mezey with Mulliken populations, which keeps σ/π apart but depends on the basis set through those populations; NBO (not open source).
   - IBO gives σ/π separation for double bonds and a chemically meaningful hybrid analysis from the same IAOs.
2. **Classification and labels** from IAO populations:
   - one center with population ≥ 0.9: core (Z > 2 and more than half 1s), otherwise lone pair;
   - otherwise σ or π, by the s plus parallel-p weight against the perpendicular-p weight on the two largest centers;
   - hybrids spⁿ with n = p/s from the IAO weights.
   - Thresholds are documented in `compute-contracts.md` and tested on all library molecules.
3. **Surface level: enclosed probability.** Each lobe is the surface |ψ| = c that encloses a chosen fraction of the orbital's |ψ|²; the default is 90%, the textbook boundary-surface convention, and the slider allows 50–95%.
   - A fixed isovalue would make lobes of different orbitals incomparable.
   - The fraction is computed on the uniform grid. A fine local grid is used for compact core orbitals.
   - Becke quadrature was tried and rejected: up to 13.6% error from radial-shell quantization.
4. **Sign conventions for display:**
   - σ: positive at the bond midpoint;
   - π: positive on the +z side (else +y, else +x);
   - core: positive at the nucleus;
   - lone pair: positive on the larger lobe.

   A canonical orbital keeps the sign of its stored coefficients.
5. **Colors:**
   - Phase of ψ, everywhere: red ψ > 0, blue ψ < 0 (was blue/orange).
   - Bonding picture, ψ > 0 part by type: σ amber, π red, lone pair teal, core grey; s-type hybrids (H 1s) sky blue in the hybrid view.
   - Molecular plane: light blue at 20% opacity for planar structures (best-fit plane, nuclei within 0.1 Å).
6. **Two drawing styles:**
   - *Build:* a see-through overlay drawn before the atoms, with the depth buffer cleared after it, so atoms and bonds always draw on top with their exact colors.
   - *Orbitals and Hamiltonian steps:* the solid textbook look (opacity 0.8, atoms inside the lobes), σ/π labels and the molecular plane.
   - Surfaces are hidden while atoms move (drag, rotation, previews) and whenever the result is stale.
7. **Automatic RHF while building, on by default** (checkbox in the Orbitals step; saved as a preference).
   - **When it runs.** About 450 ms after the last committed edit, RHF/STO-3G runs on the local service (never transient previews).
   - **Reuse.** An existing result with the same snapshot hash is reused, for example after undo.
   - **Superseding.** A newer geometry cancels an older automatic job, and automatic runs never pre-empt a calculation the user started.
   - **Blocked structures.** When the structure is blocked (unsupported element, electron parity, limits), the reason is shown and nothing runs.
   - **User cancel.** A user's cancel suppresses automatic runs for that geometry until it changes.
   - **Quiet.** Automatic runs do not toast; the status bar shows their state.
8. **Public contract changes:**
   - New `orbitals.localized` operation and `localized-orbitals.schema.json`.
   - `orbitals.field` accepts `enclosedFraction` as an alternative to `isovalue` (`oneOf`), and returns how the isovalue was chosen.

## Consequences
- **Load.** Every committed edit of a supported structure starts a local calculation; each job spawns a process (about 1–3 s). Localization and surfaces took about 0.2 s for ethene and 0.6 s (bonds), 1.0 s (hybrids) and 2.1 s (with cores) for benzene on the development machine.
- **Payload.** Mesh payloads at 0.12 Å were about 1.5 MB for ethene and 4.5 MB (bonds) to 8.6 MB (with cores) for benzene; the service coarsens the grid for large molecules.
- **Privacy.** All of it runs on the loopback service; nothing leaves the machine.
- **IBO limits.** Delocalized systems get localized Kekulé-like π bonds (benzene: three π IBOs), which is the IBO answer, not resonance. Canonical orbitals remain available as lobes and clouds.

## Testing
- **pytest** (`services/api/tests/test_localized.py`): unitary rotation, counts, symmetry, signs, hybrids, analytic isovalues, an independent enclosure check, closed outward meshes and typed errors.
- **Vitest:** the response contract, the plane fit and the lobe colors.
- **Playwright** (`e2e/orbitals.spec.ts`, `e2e/compute.spec.ts`):
  - automatic calculation, the overlay and exact atom colors;
  - recalculation after an edit, and reuse after undo;
  - the textbook view, hybrids, highlight, the enclosed-probability slider and cores;
  - migration of saved preferences;
  - blocked states and cancellation.
