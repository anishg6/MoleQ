# Scientific conventions and Hamiltonian correctness

## Scope and units
Isolated nonrelativistic clamped-nuclei molecular Hamiltonian, real orbitals and RHF closed-shell singlet reference first. No relativistic/ECP/spin-orbit/periodic models in baseline; do not label orbital energies as exact excitation energies. Electronic energies and operator coefficients in Hartree; editor coordinates Å, backend converts when required; angles rad internally and deg for display; mass u. Source CODATA constants through a pinned library and expose a single versioned constants interface. For future forces specify Ha/Å at editor boundary and explicitly convert engine units. No bare unitless geometry across boundaries. Right-handed Cartesian frame; viewer transforms only rendering coordinates. Indexing zero-based except external adapters that require otherwise. No PBC algorithms in MVP; later general cells need minimum-image nearest lattice vector, not independent fractional rounding or an unqualified half-diagonal bound.

## Electron state
N = Σ Z_A − Q, with positive Q for removed electrons; multiplicity M = 2S+1. Require N ≥ 0, M ≥ 1, M−1 ≤ N, N−(M−1) even. For RHF require M=1 and even N, and supported nonempty active occupied/virtual selection as appropriate to task. A stretched bond may make RHF physically unreliable even if converged; surface method limits, do not promise accurate correlation. Open-shell references need separate conventions and validation; do not approximate by secretly using RHF.

## Orbital calculation
PySCF RHF produces MO coefficients C, occupations, energies, nuclear repulsion and total SCF energy. Record AO basis resolution, normalization and order, spherical/cartesian convention, charge, spin, tolerances, initial guess, convergence, versions. SCF total = electronic + nuclear repulsion. Orbitals are not uniquely defined across degeneracies; keep actual coefficient matrices. If rendering an isosurface, evaluate real ψ(r) from the same AO basis and coefficients in snapshot frame, with documented grid origin/spacing/axes/units and isovalue. The sign is phase-convention dependent. Validate values on test points against PySCF AO evaluations. Use approximate population analyses only with their names and conventions.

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
