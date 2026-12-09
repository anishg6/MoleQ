"""Active-space projection with frozen-core effective integrals (moleq-hamiltonian-v1).

h_eff[p,q] = h[p,q] + Σ_{i∈F} {2(pq|ii) − (pi|iq)}
E_core     = E_nuc + 2 Σ_{i∈F} h[i,i] + Σ_{i,j∈F} {2(ii|jj) − (ij|ji)}
Active indices follow the user's selected order; frozen and excluded orbitals are not qubits.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List, Sequence

import numpy as np
from pyscf import ao2mo, gto, scf


class ActiveSpaceError(ValueError):
    def __init__(self, message: str, field_path: str = "activeSpace") -> None:
        super().__init__(message)
        self.field_path = field_path


@dataclass(frozen=True)
class Partition:
    active: List[int]
    frozen: List[int]
    excluded: List[int]
    n_alpha: int
    n_beta: int


def parse_partition(scf_id: str, occupations: Sequence[float], active_ids: Sequence[str], frozen_ids: Sequence[str], excluded_ids: Sequence[str]) -> Partition:
    """Validate the orbital partition: IDs belong to this SCF result, disjoint and exhaustive,
    frozen ⊂ doubly occupied, excluded ⊂ empty, nonempty active. Electron count derived, never trusted."""
    n = len(occupations)
    prefix = f"{scf_id}/mo"

    def idx(oid: str, path: str) -> int:
        if not oid.startswith(prefix):
            raise ActiveSpaceError(f"Orbital {oid} does not belong to SCF result {scf_id}. Orbital selections cannot be reused across calculations.", path)
        tail = oid[len(prefix):]
        if not tail.isdigit() or int(tail) >= n or str(int(tail)) != tail:
            raise ActiveSpaceError(f"Unknown orbital ID {oid}.", path)
        return int(tail)

    active = [idx(o, "activeSpace.activeOrbitalIds") for o in active_ids]
    frozen = [idx(o, "activeSpace.frozenOccupiedIds") for o in frozen_ids]
    excluded = [idx(o, "activeSpace.excludedVirtualIds") for o in excluded_ids]
    if not active:
        raise ActiveSpaceError("Select at least one active orbital.", "activeSpace.activeOrbitalIds")
    allsel = active + frozen + excluded
    if len(set(allsel)) != len(allsel):
        raise ActiveSpaceError("An orbital appears in more than one set; sets must be disjoint.")
    if sorted(allsel) != list(range(n)):
        missing = sorted(set(range(n)) - set(allsel))
        raise ActiveSpaceError(f"Every orbital must be classified (active, frozen or excluded); unclassified: {missing}.")
    for i in frozen:
        if occupations[i] != 2:
            raise ActiveSpaceError(f"MO {i} is not doubly occupied and cannot be frozen.", "activeSpace.frozenOccupiedIds")
    for i in excluded:
        if occupations[i] != 0:
            raise ActiveSpaceError(f"MO {i} is occupied and cannot be excluded.", "activeSpace.excludedVirtualIds")
    n_elec = int(round(sum(occupations[i] for i in active)))
    if n_elec == 0 or n_elec == 2 * len(active):
        raise ActiveSpaceError(f"Active space CAS({n_elec},{len(active)}) has no possible excitations; include both occupied and virtual orbitals.")
    return Partition(active, frozen, excluded, n_elec // 2, n_elec // 2)


def active_space_integrals(mol: gto.Mole, mo_coeff: np.ndarray, part: Partition) -> tuple[float, np.ndarray, np.ndarray]:
    """Return (E_core, h_eff[n,n], eri[n,n,n,n] chemists') in the ordered active basis."""
    hcore = scf.hf.get_hcore(mol)
    ca = mo_coeff[:, part.active]
    e_core = mol.energy_nuc()
    if part.frozen:
        cf = mo_coeff[:, part.frozen]
        dm_core = 2.0 * cf @ cf.T
        vj, vk = scf.hf.get_jk(mol, dm_core)
        veff = vj - 0.5 * vk
        e_core += float(np.einsum("ij,ji->", dm_core, hcore + 0.5 * veff))
    else:
        veff = np.zeros_like(hcore)
    h_eff = ca.T @ (hcore + veff) @ ca
    n = len(part.active)
    eri = ao2mo.restore(1, ao2mo.full(mol, ca, compact=True), n)
    return float(e_core), np.asarray(h_eff, dtype=np.float64), np.asarray(eri, dtype=np.float64)
