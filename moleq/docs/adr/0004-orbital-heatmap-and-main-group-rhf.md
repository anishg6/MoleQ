# 0004 — Orbital heatmap display and RHF for common main-group elements

- **Status:** Accepted. Implemented at the maintainer's request (2026-12-08) and approved by the maintainer on 2026-12-09, including the public-schema, display-convention and element-support details below (with the CCCBDB and Basis Set Exchange reference data in the tests).
- **Date:** 2026-12-08
- **Approver:** maintainer (approved 2026-12-09)
- **Supersedes:** the user-interface parts of ADR 0002: decision 3 (enclosed-probability surfaces), the bonding-picture colors in decision 5, and decision 6 (drawing styles). ADR 0002's localization method (decision 1), automatic RHF while building (decision 7) and its backend operations remain. It also updates the H/C-only statements in ADR 0003 (decision 7 and its consequences).

## Context
On 2026-12-08 the maintainer asked for three changes:
1. **A heatmap in the Orbitals step.** It replaces the probability-distribution display. Its color changes with the orbital type, and it shows how the distribution varies with distance. The orbital table gets the matching colors and labels. Build no longer draws orbitals; they appear only in the Orbitals step.
2. **See-through orbitals.** The distribution must no longer be drawn over the atoms' spheres and sticks. The user must be able to see through the heatmap which orbitals the molecule has. Each nucleus is marked only by its element symbol, with clear colors.
3. **More elements.** The orbital display must cover the editor's other elements, not only C and H.

ADR 0002 drew each orbital as a boundary surface that encloses a fixed fraction of its probability. A surface shows where one probability level lies. It does not show how the probability falls off with distance, and solid surfaces cover the atoms. Calculations accepted H and C only.

## Decisions
1. **What is drawn: |ψ|² per orbital type.**
   - In the bonding view, the localized occupied orbitals (IBOs, ADR 0002 decision 1) are summed into four channels: σ, π, lone pair (n) and core. The unit is bohr⁻³. Twice the sum of the channels is the RHF electron density, and a test checks this against PySCF's density.
   - The canonical view shows |ψ|² of one canonical orbital in two channels: where ψ ≥ 0 and where ψ < 0.
   - Considered:
     - the electron density alone (it has no orbital types);
     - one surface per type (the ADR 0002 look, which shows only one level);
     - 2D slices (they lose the 3D structure).
2. **New operations `orbitals.heatmap` and `orbitals.density`** (`compute-contracts.md`).
   - **Grid.** A uniform grid padded 3 Å around the nuclei. The UI requests a spacing of 0.15 Å; the service accepts 0.1–0.4 Å. The service coarsens the spacing, up to 0.5 Å, until the grid has at most 1 M voxels, at most 256 points per axis and at most 64 M voxel × orbital values. Larger molecules get RESOURCE_LIMIT.
   - **Encoding.** Values are stored as log10 in 8 bits, from 10⁻⁴ to 10 bohr⁻³; one step is 2% of a decade. Each volume is cropped to its nonzero box and base64 encoded.
   - **Per-orbital volumes.** Each orbital's own volume is included, so that one orbital can be highlighted without another request.
   - **Probabilities.** Each orbital and channel reports the probability inside every drawing level (midpoint rule on the grid).
   - **Caching.** The service keeps the last 4 heatmaps per process.
3. **Drawing: a see-through volume (emission–absorption ray marching).**
   - **Renderer.** The ray marcher runs in WebGL2 (three.js `Data3DTexture` with trilinear filtering) and is lazy-loaded, together with a decoding Web Worker.
   - **Transfer function.** For each channel, s ∈ [0, 1] is the log value between the cutoff and 1 bohr⁻³. Emission is 3.2·(0.035 + 0.965·s³) per grid spacing of path, and absorption is half of that.
   - **Color.** Each channel's color comes from its own ramp. Channels are weighted by emission squared, so the dominant type sets the hue where types overlap.
   - **Cutoff.** The cutoff is the lowest |ψ|² drawn. The user picks it in eighth-decade steps from 10⁻⁴ to 10^−1.5 bohr⁻³; the default is 10⁻³. The panel states the probability that the colored region holds, so the picture stays quantitative.
   - **Highlight.** Pointing at an orbital in the list draws it at full strength and dims the rest to 22%.
   - **Responsiveness.** While the camera moves, the volume renders at a reduced, adaptive resolution with coarser steps. It returns to full resolution 140 ms after the camera stops, and it does not render while nothing changes.
4. **Colors.** Tokens are in `apps/web/src/styles/tokens.css`; the ramps are in `features/orbitals/heatmapData.ts`.
   - **Type colors.** σ is amber, π violet, lone pair teal and core slate. Cores are hidden by default and shown with a checkbox.
   - **Ramps.** Each type has a six-stop ramp from dark (low |ψ|²) to near-white (high |ψ|²).
   - **Phase colors** in the canonical view: red where ψ ≥ 0, blue where ψ < 0 (unchanged).
   - **Why π changed from red to violet.** Red is the phase color for ψ > 0. A magenta π also blended with amber σ into orange where the two overlap.
5. **Atoms in the Orbitals and Hamiltonian steps: element symbols only.**
   - Each nucleus is a chip with its element symbol, ringed in the element's color (the MoleQ atom color standard).
   - Spheres and bonds are not drawn, but stay pickable, so selection and hover still work.
   - Build draws atoms and bonds as before and no orbitals.
   - Automatic RHF while building (ADR 0002 decision 7) still runs. Build also prefetches the heatmap, so the Orbitals step opens with it ready. The status bar shows the counts, for example "5 σ · 1 π".
6. **Types in the orbital list and the orbital table.**
   - **Orbital list.** Localized orbitals are listed with type chips (σ, π, n, core) in the type colors, sorted σ, π, n, core.
   - **Type column.** The orbital table gains a Type column. For each canonical orbital it shows a stacked bar of its composition by localized type, w_t = Σ_{i∈t} |⟨L_i|φ⟩|², which sums to 1. Its label names the types with w ≥ 0.2, for example "n + σ".
   - **Virtual orbitals.** Virtual orbitals are typed σ*, π* or empty by localizing the virtual space with the same IBO functional. This uses a vectorized port of PySCF's sweep, checked against PySCF to 1e-8. It applies only when the IAOs span the virtual space, which is checked and holds in a minimal basis; otherwise the type is "?". Virtual types use hatched swatches.
7. **Elements: RHF/STO-3G for H, C, N, O, F, P, S, Cl, Br and I** (the editor's elements). Building and computing are still separate capabilities, and `/capabilities` reports the list.
   - **Energy oracle.** Total energies match NIST CCCBDB HF/STO-3G energies within 1e-6 Eh for H₂O, NH₃, HF, PH₃, H₂S, HCl, HBr, N₂ and CO, at the CCCBDB HF/STO-3G geometries. MoleQ uses spherical d functions; with them the HBr energy is reproduced (Cartesian d functions give an energy 0.87 Eh away).
   - **Basis oracle.** PySCF's STO-3G exponents and coefficients match the Basis Set Exchange for all ten elements (Br: Pietro et al. 1980; I: Pietro et al. 1981). CCCBDB has no HF/STO-3G entry for HI, so iodine relies on the basis check and the internal checks of the analysis.
   - **Relativity.** The Hamiltonian stays nonrelativistic (`scientific-conventions.md`). Results containing Br or I carry a warning.
   - **Changes to the analysis for heavier atoms.**
     - **Cores.** Core shells are the IAO shells below the atom's period: 1s for C–F; 1s, 2s and 2p for P–Cl; up to 3d for Br; up to 4d for I. An SVD separates them exactly from the lone pairs, and an orthogonal Procrustes step aligns each core orbital with one core IAO, which gives labels such as "core Cl 2p".
     - **Lone pairs.** Lone pairs are semi-canonical: the Fock operator is diagonalized in each atom's single-center block. Water then has one σ-type (sp) and one π-type (p) lone pair instead of two equivalent "rabbit ears". Degenerate sets are aligned with z, y and x, so the result is reproducible.
     - **Iodine's IAO reference.** PySCF's MINAO set for I is valence-only, so iodine's reference basis is its own STO-3G set.
     - **σ/π rule.** An orbital is π when its valence-p weight perpendicular to the bond exceeds the rest of its valence weight on the two centers (s and parallel p). Only valence-shell IAOs now count. Before, every non-p IAO, including core s shells, counted against π, and the core shells of P–I contain p and d functions that must not count as bonding p.
   - All of these are rotations inside the occupied space. The determinant, the density and the energy are unchanged, and the residuals are reported.
8. **Removed from the UI:** the lobe, cloud and hybrid views, the enclosed-probability slider, the molecular plane, the Build overlay, its toolbar toggle and the O shortcut.
   - Saved preferences migrate: the lobe, cloud, wavefunction and density views map to the canonical view, everything else to the bonding view, and "show cores" carries over.
   - The hybrid analysis remains in the orbital list, as each orbital's hybrid labels.
9. **Contract changes** (`compute-contracts.md`), approved by the maintainer on 2026-12-09:
   - request definitions `orbitalsHeatmap` and `orbitalsDensity` in `sync-ops.schema.json`;
   - responses `orbital-heatmap.schema.json` and `orbital-density.schema.json`;
   - the supported-element list;
   - the classification changes in decision 7.

   `orbitals.field`, `orbitals.samples` and `orbitals.localized` are kept and still tested, but the UI no longer calls them. Removing them is a separate decision.

## Consequences
- **Latency** (production build with `vite preview`, headless Chromium on the development Mac with software WebGL; medians; full numbers in the final report of this change):
  - **Start-up.** First canvas at 128 ms, against 136–137 ms before. Long tasks are unchanged within noise: 385–390 ms in total, longest 325–327 ms, against 391–397 ms and 320–324 ms before.
  - **Start-up JavaScript.** +8.5 kB decoded. None of these load at start-up:
    - the decoding worker (174 kB), which starts with the first heatmap request, after the first calculation;
    - the volume renderer (8 kB), which loads when a heatmap is first shown;
    - the orbital-response validators, which compile on first use.
  - **Opening the Orbitals step (benzene).** The heatmap is first drawn 762 ms after the click and finished at full resolution at 894 ms, against 1561 ms for the old surfaces. Rotating runs at 33 ms per frame, against 83 ms before, with no long tasks. Build frames went from 83 ms to 33 ms because Build no longer draws orbitals.
- **Grid resolution.** Core orbitals are narrower than the 0.15 Å grid. Their heatmap shows sampled values, not their peaks, and the response says so. Valence orbitals hold ∫|ψ|² = 1 ± 0.02 on the grid.
- **Heavy elements.** Calculations with Br or I omit relativistic effects, which change their core orbital energies and total energies noticeably. The result says so.
- **Larger catalog coverage.** 425 of the 432 catalog molecules now get the "RHF" badge. The other 7 have more than 60 atoms. The basis-size limit (300 functions) is still checked when the user calculates.
- **Browser support.** The heatmap needs WebGL2, which three.js requires anyway.
- **Load.** Build makes one heatmap request per SCF result, in the background. Results are cached in the browser (3 heatmaps, 8 canonical densities) and in the service.
  - Payload and service time at 0.15 Å on the development Mac:

    | Molecule | Payload | Service time |
    |---|---|---|
    | ethene | 0.40 MB | 0.08 s |
    | benzene | 1.05 MB | 0.44 s |
    | bromobenzene | 1.33 MB | 1.1 s |
    | iodobenzene | 1.51 MB | 1.5 s |
    | caffeine | 2.46 MB | 3.0 s |

  - A canonical density is 0.05–0.18 MB and takes 0.03–0.43 s.
  - The ADR 0002 surfaces were 1.5 MB for ethene and 4.5–8.6 MB for benzene.

## Testing
- **pytest:**
  - `services/api/tests/test_heatmap.py`:
    - the encoding round trip;
    - twice the channel sum against PySCF's RHF density on independently read voxels;
    - per-orbital volumes, boxes and normalization;
    - probability above each level against a float computation;
    - canonical compositions (ethene π/π*, water n/σ*);
    - the vectorized virtual IBO against PySCF;
    - the sign split of the canonical density;
    - the schemas, cache, routes and the shared response fixtures.
  - `services/api/tests/test_elements.py`:
    - CCCBDB energies and gradients;
    - Basis Set Exchange STO-3G data;
    - counts and labels of cores, σ, π and lone pairs for ten molecules, including HBr and HI;
    - the nonrelativistic warning;
    - water's σ- and π-type lone pairs.
  - `services/api/tests/test_localized.py`: updated for the new classification.
- **Vitest:**
  - `packages/compute-spec/test/contract.test.ts`: the response fixtures and cross-checks of the channel order;
  - `apps/web/src/features/orbitals/heatmapData.test.ts`: decoding, cutoff levels and ramps;
  - `apps/web/src/app/prefs.test.ts`: preference migration.
- **Playwright** (live API):
  - `e2e/orbitals.spec.ts`:
    - Build shows no orbitals but prefetches the heatmap;
    - heatmap colors and element-symbol labels;
    - type toggles, the cutoff and the highlight;
    - no rendering while idle;
    - canonical HOMO/LUMO with phase colors;
    - types in the table;
    - water and bromomethane;
    - preference migration.
  - `e2e/compute.spec.ts`, `e2e/display.spec.ts` and `e2e/catalog.spec.ts`: updated for the new display and RHF badges.
