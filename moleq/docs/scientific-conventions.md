# Scientific conventions and Hamiltonian correctness

## Scope and units
Isolated nonrelativistic clamped-nuclei molecular Hamiltonian, real orbitals and RHF closed-shell singlet reference first. No relativistic/ECP/spin-orbit/periodic models in baseline; do not label orbital energies as exact excitation energies. Calculations accept H, C, N, O, F, P, S, Cl, Br and I (RHF/STO-3G with spherical d functions, validated against NIST CCCBDB HF/STO-3G energies and the Basis Set Exchange STO-3G data; ADR 0004). Results containing Br or I carry a warning: the nonrelativistic Hamiltonian misses relativistic effects that change their core orbital energies and total energies noticeably (valence orbitals less). Electronic energies and operator coefficients in Hartree; editor coordinates Å, backend converts when required; angles rad internally and deg for display; mass u. Source CODATA constants through a pinned library and expose a single versioned constants interface. For future forces specify Ha/Å at editor boundary and explicitly convert engine units. No bare unitless geometry across boundaries. Right-handed Cartesian frame; viewer transforms only rendering coordinates. Indexing zero-based except external adapters that require otherwise. No periodic (PBC) calculations in the MVP. Crystal lattices are design-only geometry (ADR 0005): cell vectors a₁, a₂, a₃ in Å in the molecular frame, and site positions as fractional coordinates, which exist only inside lattice entities. The atom of cell (i, j, k) and site s sits at origin + (i + f₁)a₁ + (j + f₂)a₂ + (k + f₃)a₃. Only the included cells are expanded: there are no periodic images, minimum-image distances or k-points. Sticks join expanded atoms closer than the lattice's stick cutoff (default 1.1 × the nearest-neighbor distance; 1.15 × the flat bond length for nanotubes and ribbons); they are a drawing aid, not chemical bonds or perceived connectivity. Measured structures (COD) are expanded with their CIF symmetry operators. Sites on special positions are placed exactly on them (mean over the site-symmetry group, because published values such as 0.3333 are truncated ⅓); the largest shift per material is recorded and is at most 2.45 × 10⁻⁴ Å. Free coordinates are kept as published. A later periodic electronic-structure feature needs its own ADR; general cells then need the minimum-image nearest lattice vector, not independent fractional rounding or an unqualified half-diagonal bound.

## Electron state
N = Σ Z_A − Q, with positive Q for removed electrons; multiplicity M = 2S+1. Require N ≥ 0, M ≥ 1, M−1 ≤ N, N−(M−1) even. For RHF require M=1 and even N, and supported nonempty active occupied/virtual selection as appropriate to task. A stretched bond may make RHF physically unreliable even if converged; surface method limits, do not promise accurate correlation. Open-shell references need separate conventions and validation; do not approximate by secretly using RHF.

## Structure diagnostics: valence
Valence is a diagnostic, never a correction. An atom's valence is the sum of its bond orders (aromatic counts 1.5), and it is compared with the allowed valences for its element and formal charge q.
- The allowed valences come from RDKit's `GetValenceList` (RDKit 2025.09.3, stored in `data/library/elements.json` as `allowedValences`), applied with the isoelectronic rule: an atom of atomic number Z and charge q uses the list of Z − q. For example, N⁺ uses C's valences (4), O⁻ uses F's (1), and C⁻ uses N's (3).
- Lists are tabulated for q = −1, 0 and +1 only. Any other charge gives an informational `UNCHECKED_VALENCE`, not a warning.
- Above the largest allowed valence: warning `HIGH_VALENCE`, citing the usual values. Below the smallest: informational `OPEN_VALENCE` (incomplete hydrogens are normal while building). Expanded valences such as S(VI) in sulfones or P(V) in phosphates are allowed when RDKit lists them.

## Orbital calculation
PySCF RHF produces MO coefficients C, occupations, energies, nuclear repulsion and total SCF energy. Record AO basis resolution, normalization and order, spherical/cartesian convention, charge, spin, tolerances, initial guess, convergence, versions. SCF total = electronic + nuclear repulsion. Orbitals are not uniquely defined across degeneracies; keep actual coefficient matrices. If rendering an isosurface, evaluate real ψ(r) from the same AO basis and coefficients in snapshot frame, with documented grid origin/spacing/axes/units and isovalue. The sign is phase-convention dependent. Validate values on test points against PySCF AO evaluations.

Displayed surfaces may be set by enclosed probability instead of a fixed isovalue: |ψ| = c, where c encloses a stated fraction (UI default 90%) of ∫|ψ|², computed on the evaluation grid normalized to 1. Report the fraction achieved and the grid; refine compact orbitals on a finer local grid.

Localized orbitals for the bonding display are intrinsic bond orbitals: a unitary rotation of the occupied canonical orbitals, so the density and energy are unchanged. Report the density, orthonormality and gradient residuals. They are display and analysis objects only; active spaces and Hamiltonians use canonical orbitals.

Orbital types are an analysis of IAO coefficients (`compute-contracts.md`), not separate calculations:
- **Core.** Core shells are the shells below the atom's period: 1s for C–F; 1s, 2s and 2p for P–Cl; up to 3d for Br; up to 4d for I. They are separated from the lone pairs inside the occupied space.
- **Lone pair (n).** The other single-center orbitals are semi-canonical: the Fock operator is diagonalized in each atom's block. Lone pairs are therefore σ- or π-type, not equivalent hybrids.
- **σ and π.** Two-center orbitals are π when their valence-p weight perpendicular to the bond exceeds their other valence weight, and σ otherwise.
- **Canonical orbitals.** A canonical orbital's type is its composition w_t = Σ_{i∈t} |⟨L_i|φ⟩|² over the localized orbitals of each type. Virtual orbitals use the localized virtual space (σ*, π*, empty), and only when the IAOs span it (minimal basis).

The 3D view of the Orbitals and Hamiltonian steps is a volume heatmap of |ψ|² in bohr⁻³ (ADR 0004):
- **Bonding view.** The view shows the localized occupied orbitals summed per type; twice the sum of all types is the electron density.
- **Canonical view.** One canonical orbital is shown, split by the sign of ψ.
- **Sampling.** Values are sampled at the points of a uniform grid, with no cell averaging, so cores narrower than the grid show sampled values rather than their peaks.
- **Cutoff.** The colored region is |ψ|² ≥ c for a stated cutoff c, and the UI reports the probability inside it. Its brightness follows log10 |ψ|² between c and 1 bohr⁻³.
- **Encoding.** Stored values are rounded to 2% of a decade.

Display signs are fixed so that pictures are reproducible:
- σ: positive at the bond midpoint;
- π: positive toward +z, else +y, else +x;
- core: positive coefficient on its core IAO;
- lone pair: a pure p lone pair is oriented like π, otherwise positive on its larger lobe.

|ψ|² does not depend on these signs; they matter for phase colors (canonical view: red ψ ≥ 0, blue ψ < 0) and for the surfaces of `orbitals.field` and `orbitals.localized`. See `compute-contracts.md` and ADRs 0002 and 0004. Use approximate population analyses only with their names and conventions.

## Hamiltonian v1
Use real spatial-orbital integrals h_pq and chemists' (pq|rs) = ∫ φ_p(1)φ_q(1) r12⁻¹ φ_r(2)φ_s(2) d1 d2. In an ordered active set A and frozen doubly occupied set F, define

```
h_eff[p,q] = h[p,q] + sum_i∈F {2(pq|ii) - (pi|iq)}
E_core = E_nuc + 2 sum_i∈F h[i,i]
         + sum_i,j∈F {2(ii|jj) - (ij|ji)}
H = E_core I + sum_pqσ h_eff[p,q] a†_(pσ) a_(qσ)
    + 1/2 sum_pqrsστ (pq|rs) a†_(pσ) a†_(rτ) a_(sτ) a_(qσ)
```
All active indices refer to the selected order, not original SCF indices. Mode 2p is alpha and 2p+1 beta. Frozen and excluded orbitals are not qubits. Excluded virtuals are projected out; no dynamic correlation from removed orbitals is implied. Use PySCF CASCI h1eff/core and h2eff as oracle, explicitly reorder MOs for arbitrary noncontiguous active selections and verify index base. CASCI reference energy means total energy in the selected active space, not exact molecular energy. No orbital optimization unless explicitly invoking a distinct method.

Canonical fermionic term convention: operators multiplied left-to-right as displayed; normal order creation before annihilation; use documented deterministic ascending creation indices and descending annihilation indices, with correct fermionic signs and contractions; identical terms aggregated, zero terms eliminated. Keep full effective integrals before term truncation. Identity is an empty operator list, E_core included once. Metadata constant is diagnostic, not a second offset to add. Validate against direct occupation-basis matrix.

## Jordan–Wigner v1
For mode j, a†_j = (X_j−iY_j)/2 ∏_{k<j} Z_k and a_j = (X_j+iY_j)/2 ∏_{k<j} Z_k. Occupation n_j=(I−Z_j)/2. Use sparse explicit qubit indices sorted ascending; if dense strings exported, define leftmost = highest qubit index (Qiskit-style) and declare it. For matrix comparisons use occupation integer bit j = mode j, computational basis |n_(m−1)...n_0>. No hidden tapering. Pauli identity includes mapped contributions in addition to E_core; do not add E_core twice. Combine all terms prior to thresholding; check imaginary residues and Hermiticity before export. For fermionic truncation retain adjoint pairs. Report threshold and dropped coefficient L1; for Pauli products, L1 upper bounds operator-norm error from those dropped terms. Do not apply independent intermediate truncations without recording them. Compare untruncated mappings in reference tests.

## Numerics
Use float64/complex128 for scientific data; no rounded display values as inputs unless entered by user. All geometry calculations explicitly nonperiodic; degeneracy (zero bond vector, undefined dihedral) returns typed error. Document tolerances separately by physical dimension and numerical task. Do not silently fix suspicious structures. A computed energy is only valid for its exact geometry, reference, basis and active space. Validate target particle and spin sector; number conservation alone does not establish physical correctness. Ground-state comparison must restrict to intended electron sector, including alpha/beta counts when appropriate.
