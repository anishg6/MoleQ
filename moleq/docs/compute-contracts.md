# Compute boundary and result contracts

Use versioned JSON Schemas in packages/compute-spec/schemas; runtime validation on both ends. Generate TS types and check Python models in CI. Discriminated operations, typed failure codes, explicit capability constraints. Examples here are conceptual, not live endpoints.

## Operations
| Operation | Input | Output |
|---|---|---|
| capabilities | none | Supported elements, basis, method, limits, versions |
| chemistry.validate | graph/conformer | Diagnostics only; no silent edits |
| chemistry.completeHydrogens | graph/conformer | Proposed structure diff for explicit commit |
| chemistry.generateConformer | graph, seed, options | Proposed conformers and provenance |
| orbitals.generate | immutable snapshot, RHF options | SCF result or typed failure |
| orbitals.field | SCF result ID, orbital ID, grid spacing, and exactly one of isovalue (bohr⁻³ᐟ²) or enclosed fraction (0.5–0.95) | ± isosurface meshes of ψ, the isovalue used and how it was chosen, the fraction of \|ψ\|² enclosed, grid metadata |
| orbitals.localized | SCF result ID, representation (bonds or hybrids), enclosed fraction (0.5–0.95), grid spacing (0.08–0.3 Å), include core | Intrinsic bond orbitals of the occupied space with type (σ, π, lone pair, core), atom centers, populations, hybrids and ± lobe meshes; rotation diagnostics, method and provenance |
| orbitals.samples | SCF result ID, orbital ID, point count (100–100000), seed, grid spacing (0.05–0.5 Å) | Points sampled from \|ψ\|² with the sign of ψ at each point, grid used, ∫\|ψ\|² on the grid, method and provenance |
| orbitals.heatmap | SCF result ID, grid spacing (0.1–0.4 Å) | \|ψ\|² of the localized occupied orbitals summed per type (σ, π, lone pair, core) as a 4-channel volume, each orbital's own volume, the type composition of every canonical orbital, probabilities above each drawing level, diagnostics, method and provenance |
| orbitals.density | SCF result ID, orbital ID, grid spacing (0.1–0.4 Å) | \|ψ\|² of one canonical orbital as a 2-channel volume (ψ ≥ 0, ψ < 0), ∫\|ψ\|² on the grid and probabilities above each drawing level |
| hamiltonian.generate | SCF result ID/hash, active-space selection, threshold, mapping | Integral and operator artifacts |
| jobs.status / cancel | job ID | Actual status; cancellation request/confirmation distinguished |
| artifacts.read | authorized local artifact ID | Validated data, no arbitrary filesystem path |

Example SCF request:
```json
{
  "schemaVersion": 1,
  "operation": "orbitals.generate",
  "snapshot": {
    "geometryUnit": "angstrom",
    "nuclei": [
      {"atomId":"h1","atomicNumber":1,"cartPos":[0,0,0]},
      {"atomId":"h2","atomicNumber":1,"cartPos":[0,0,0.74]}
    ],
    "electronicState":{"charge":0,"multiplicity":1}
  },
  "method":{"reference":"RHF","basis":"sto-3g","scfTolerance":1e-9,"maxCycles":100},
  "resources":{"threads":2,"memoryMiB":1024}
}
```
Geometry here is an illustrative H2 test coordinate, not an experimentally validated equilibrium value. Full schema adds snapshot/document identifiers and versioned hash. Server validates or computes the authoritative content hash; do not trust a client-provided hash alone.

Example active-space request (illustrative MO IDs for ethene/STO-3G, 16 total electrons, 14 spatial orbitals, 8 initially occupied):
```json
{
  "schemaVersion":1,
  "operation":"hamiltonian.generate",
  "scfResultId":"scf-ethene-example",
  "activeSpace":{
    "activeOrbitalIds":["mo6","mo7","mo8","mo9"],
    "frozenOccupiedIds":["mo0","mo1","mo2","mo3","mo4","mo5"],
    "excludedVirtualIds":["mo10","mo11","mo12","mo13"]
  },
  "conventionVersion":"moleq-hamiltonian-v1",
  "mapping":"jordan-wigner",
  "coefficientThreshold":1e-12
}
```
Actual IDs returned by the SCF calculation are required. This is CAS(4,4), 8 spin orbitals prior to reductions. Active electrons derived on server; reject a conflicting client count. Store orbital ordering and exact MO artifact. No arbitrary freezing of singly occupied orbitals in RHF v1.

`orbitals.heatmap` (`POST /api/v1/orbitals/heatmap`; request def `orbitalsHeatmap` in `sync-ops.schema.json`, response `orbital-heatmap.schema.json`) and `orbitals.density` (`POST /api/v1/orbitals/density`; request def `orbitalsDensity`, response `orbital-density.schema.json`) feed the 3D view of the Orbitals and Hamiltonian steps (ADR 0004). Example responses for H₂: `packages/compute-spec/examples/responses/orbital-heatmap-h2.json` and `orbital-density-h2.json`; a pytest test regenerates them from the service.
- **Quantity.** |ψ|² in bohr⁻³ at grid points (no cell averaging); positions in Å in the snapshot frame. The heatmap's channels sum the localized orbitals (`orbitals.localized`, below) of one type; twice the sum of the four channels is the RHF electron density. The density volume splits one canonical orbital's |ψ|² by the sign of ψ (a phase convention).
- **Grid.** Uniform, padded 3 Å around the nuclei. The requested spacing is coarsened (up to 0.5 Å) until the grid has ≤ 1,000,000 voxels, ≤ 256 points per axis and ≤ 64M voxel × orbital values; `grid` reports the requested and the actual spacing. Larger molecules get RESOURCE_LIMIT (413).
- **Encoding** (`encoding.kind: "log10-uint8"`). Byte 0: below 10^log10Min; b = 1…255: log10 |ψ|² = log10Min + (b − 1)/254 · (log10Max − log10Min), with log10Min = −4 and log10Max = 1, so one step is 2% of a decade; larger values are stored as 255. Volumes are x-fastest (index i + nx·(j + ny·k)), cropped to the smallest box holding their nonzero voxels (`offset`, `shape` in grid points), channel-interleaved and base64 encoded. `volume.channels` names the channel order (heatmap: sigma, pi, lone-pair, core; density: psi-positive, psi-negative), and each orbital's `channel` indexes it.
- **Probabilities.** `levels` lists the drawing levels (log10, −4 to −1.5 in steps of 1/8). For each orbital, channel (per orbital of that type) and canonical density, `probabilityAbove[k]` is the probability where the decoded |ψ|² ≥ 10^levels[k], by the midpoint rule Σ|ψ|²·h³. `probabilityInBox` is the same sum over the whole grid; valence orbitals are within 0.02 of 1. Warnings name other orbitals that are not, and note when cores are narrower than the grid (their sampled values miss the nuclear peak).
- **Canonical types.** `canonical[j].composition` is w_t = Σ_{i∈t} |⟨L_i|φ_j⟩|² over the localized orbitals of each type (Σ_t w_t = 1; `diagnostics.compositionResidual` reports the largest deviation), and `label` names the types with w ≥ 0.2 ("π", "n + σ"). Virtual orbitals use the IBOs of the virtual space, typed σ*, π* (two centers, same σ/π rule) or empty (one center). They are computed only when the IAOs span the virtual space (true in a minimal basis; checked to 1e-6, else `virtualTypes.available` is false and the type is unknown). The virtual IBO sweep is a vectorized port of PySCF's `lo.ibo.ibo` and is tested against it to 1e-8.
- **Caching and cost.** The service caches the last 4 heatmaps (keyed by SCF result and spacing); the density volume is computed per request.

`orbitals.samples` (`POST /api/v1/orbitals/samples`; request def `orbitalsSamples` in `sync-ops.schema.json`, response `orbital-samples.schema.json`) draws points for the probability-cloud view. It evaluates ψ at the centers of cubic cells on a grid padded 3.5 Å around the nuclei. It samples cells by inverse CDF of |ψ|² with numpy PCG64 and the given seed, so a request is deterministic, then places each point uniformly inside its cell. If the grid would exceed the field-point cap, the spacing coarsens, and the response reports both the requested and the actual spacing. It returns RESOURCE_LIMIT only if no allowed spacing fits. `probabilityInBox` = Σ|ψ|²·(cell volume) is a diagnostic, and the UI warns outside [0.98, 1.02]. Oracle tests (`services/api/tests/test_sampling.py`) compare sample moments with analytic one-electron integrals, with tolerances of 5 standard errors plus the discretization allowance.

`orbitals.field` (`POST /api/v1/orbitals/field`, request def `orbitalsField`) takes either a fixed `isovalue` or an `enclosedFraction` (`oneOf`; giving both is INVALID_REQUEST). With `enclosedFraction` f, the isovalue c is the value of |ψ| whose surface encloses the fraction f of ∫|ψ|², the textbook "boundary surface" (90% by default in the UI). c is found on the uniform grid (midpoint rule, normalized to 1, not to the box sum) from a 4096-bin log histogram and an exact sort inside the crossing bin. When ∫|ψ|² on the display grid differs from 1 by more than 0.01 (compact core orbitals), the region |ψ| ≥ 0.1·c is re-evaluated on a finer local grid (≥ 0.02 Å, ≤ 1.5M points) and `refined` is true. The response adds `isovalueMethod`, `enclosedFraction`, `enclosedFractionAchieved`, `refined` and `meshSpacing`. Meshes come from scikit-image marching cubes on the cropped region padded by one cell, so every surface is closed, and the face winding is flipped so that normals point outward.

`orbitals.field`, `orbitals.samples` and the surfaces of `orbitals.localized` are kept and tested, but the UI no longer calls them (ADR 0004); the localization below is shared with `orbitals.heatmap`.

`orbitals.localized` (`POST /api/v1/orbitals/localized`; request def `orbitalsLocalized` in `sync-ops.schema.json`, response `localized-orbitals.schema.json`) returns the bonding picture as surfaces.
- **Orbitals.** Intrinsic bond orbitals (Knizia 2013): IAOs from the occupied RHF orbitals with the MINAO reference basis (`pyscf.lo.iao`, Löwdin-orthogonalized; for iodine its own STO-3G set, because PySCF's MINAO set for I is valence-only), then `pyscf.lo.ibo.ibo` with exponent 4 (gradient tolerance 1e-10, at most 500 iterations). This is a unitary rotation of the occupied orbitals, so the density and the RHF energy are unchanged. The response reports max |ΔP| (density residual), orthonormality, the IAO span residual and the localization gradient, computed independently: PySCF does not report convergence. A warning is added above 1e-6.
- **Cores.** Core shells are the IAO shells whose principal quantum number is below the atom's period: 1s for C–F; 1s, 2s and 2p for P–Cl; up to 3d for Br; up to 4d for I. On each atom, an SVD of the core-shell IAO rows over its single-center orbitals (q ≥ 0.9) separates the core space from the lone pairs exactly; the polar factor of the core block (orthogonal Procrustes) then aligns each core orbital with one core IAO. `diagnostics.coreSeparation` is the smallest singular value (1: core shells fully occupied); below 0.9 a warning says core and lone-pair types are approximate.
- **Lone pairs.** The remaining single-center orbitals of each atom are semi-canonical: the Fock operator is diagonalized in that block, giving σ-type and π-type lone pairs (water: one sp, one p) instead of equivalent ones. Sets degenerate within 1e-5 Eh are aligned with z, then y, then x, so the result is reproducible. Both rotations stay inside the occupied space.
- **Classification** uses IAO populations q_A (atoms with q ≥ 0.1 are the centers):
  - q ≥ 0.9 on one atom: core (from the core separation above), otherwise lone pair;
  - otherwise the two largest centers define a bond axis. The orbital is π if its valence-p weight perpendicular to that axis exceeds its other valence weight on the two centers (s and parallel p), otherwise σ. Core-shell IAOs do not count.
  - Labels name the elements, for example "σ C–H", "π C–C", "σ C–Br", "lone pair O (p)" or "core Cl 2p". Two-center labels put carbon first and hydrogen last, otherwise the atom with the smaller population first. An orbital with more than two centers adds "(+n more)".
- **Signs** (ψ and −ψ are the same orbital; this fixes a reproducible display):
  - σ: positive at the bond midpoint;
  - π: positive at the midpoint + 0.7 Å along the p direction, which is oriented toward +z, else +y, else +x;
  - core: positive coefficient on its core IAO;
  - lone pair: a pure p lone pair (s character < 0.05) is oriented like π; otherwise positive on its larger lobe.
- **Hybrids.** For each center A, h_A = Σ_{μ∈A} c_μ·IAO_μ / √q_A. The s and p characters are its IAO weights, and the label is "s", "p" or spⁿ with n = p/s to two decimals. `representation: "hybrids"` draws each normalized hybrid instead of the whole orbital.
- **Surfaces.** Every drawn surface encloses `enclosedFraction` of that orbital's (or hybrid's) |ψ|², with the same method and refinement as `orbitals.field`. All surfaces share one grid padded 3 Å around the nuclei. The spacing is coarsened if the grid exceeds the field-point cap or the total field values across surfaces exceed 24M; RESOURCE_LIMIT is returned above 0.3 Å. Cores are drawn only when `includeCore` is true.
- **Tests.** Oracle tests (`services/api/tests/test_localized.py`) check:
  - the unitary rotation (residuals < 1e-10, no virtual admixture);
  - textbook counts for every library molecule (ethene 5 σ + 1 π + 2 core);
  - reflection symmetry of the π lobes;
  - the sign conventions;
  - hybrid exponents (spⁿ with n in 2.0–3.2 for the carbon side of C–H and 1.3–2.2 for C–C; H "s"; π "p");
  - isovalues for stretched H₂ (8 Å) against a radial quadrature of the STO-3G 1s contraction, within 1% for f = 0.5 and 0.9;
  - enclosure checked on an independent shifted grid (0.9 ± 0.01);
  - closed meshes with > 95% outward normals;
  - typed errors.
- **Elements** (`services/api/tests/test_elements.py`): RHF/STO-3G total energies within 1e-6 Eh of NIST CCCBDB HF/STO-3G values for H₂O, NH₃, HF, PH₃, H₂S, HCl, HBr, N₂ and CO at the CCCBDB geometries; STO-3G exponents and coefficients against the Basis Set Exchange for all ten elements; core, σ, π and lone-pair counts and labels for ten molecules including HBr and HI; the nonrelativistic warning for Br and I.

## Lifecycle
Job envelope is discriminated: queued, running, succeeded, failed, nonconverged, cancelling, cancelled. Include IDs, operation, immutable input hash, timestamp, stage and diagnostics. Only succeeded jobs expose usable scientific artifacts for downstream operations; partial diagnostic data may exist but clearly marked. Progress is indeterminate if no quantitative measure exists. Cancel with cooperative termination or managed worker process; never publish partial success. Use a bounded local queue/worker with memory/time/thread and tensor size caps. Server returns limit errors before expensive allocations where possible. A stale calculation can succeed for its own snapshot but not replace current selection or results silently.

## Errors and compatibility
Typed codes e.g. INVALID_STRUCTURE, UNSUPPORTED_METHOD, INVALID_ELECTRON_STATE, SCF_NONCONVERGED, INVALID_ACTIVE_SPACE, RESOURCE_LIMIT, STALE_REFERENCE, ARTIFACT_CORRUPT, CANCELLED, ENGINE_ERROR. Include field path, human explanation, recoverable flag and suggested next action where applicable. Trace/log IDs separate from scientific metadata. No raw traceback in UI; local detailed log accessible. Pin supported engine versions and test actual basis support. Report dependencies missing, no fabricated response.

## Artifacts and exports
Fermionic sparse terms: ordered ladder operators with mode/action and complex coefficient. Pauli sparse terms: sorted qubit/Pauli factors and coefficient. Use identity [] and explicit convention. CSV columns representation/operator/coefficient_re/coefficient_im/unit; companion metadata file or native bundle required for reproduction. JSON contains version, conventions, counts, snapshot, active-space/MO provenance, energy offset semantics, full precision, threshold and diagnostics. Large tensors and tables separate content-addressed artifacts. Reject oversized imports and unsafe path references. No embedded executable code. QCSchema adapter exports compatible fields with unit conversion; custom active-space metadata uses namespaced extensions.
