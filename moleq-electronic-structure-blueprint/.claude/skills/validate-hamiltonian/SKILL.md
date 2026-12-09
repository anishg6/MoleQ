---
name: validate-hamiltonian
description: Generate or independently verify active-space fermionic and qubit Hamiltonians.
---

# Validate Hamiltonian

Read scientific-conventions and compute-contracts. Verify SCF identity, orbital partition, active electron sector and spin ordering. Compare effective integrals and core shift with PySCF CASCI; use independent occupation matrices for small systems, JW equivalence, Hermiticity, conservation, sector energies and identity exactly once. Check truncation and export round-trip. Avoid dense large-qubit matrices. Report conventions, tolerance and actual tests.

Return changed files, checks actually run, results and remaining blockers.
