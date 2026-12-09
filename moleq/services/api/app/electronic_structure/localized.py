"""Localized bonding picture of an RHF result: intrinsic bond orbitals (IBOs) classified as σ bonds, π bonds,
lone pairs and cores, optionally split into their atomic hybrids, each drawn as the isosurface that encloses a
chosen fraction of its |ψ|² (the textbook boundary surface). The same analysis types the canonical orbitals
(heatmap.py).

Method
- IAOs: PySCF `lo.iao.iao`, symmetrically orthonormalized. Reference basis MINAO, except iodine: PySCF's MINAO set
  for I is a 13-function valence set, so iodine's reference is its own STO-3G minimal basis (27 functions, the
  count PySCF's IBO code expects for I). Every element then has a full minimal reference (core and valence shells).
- IBOs: PySCF `lo.ibo.ibo` (G. Knizia, J. Chem. Theory Comput. 9, 4834 (2013)), exponent 4. The reported
  localization gradient is that of these orbitals.
- Two rotations inside each atom's single-center orbitals (IAO population q_A ≥ 0.9). They stay inside the
  occupied space, so the Slater determinant, total density and RHF energy are unchanged (the response reports
  max |D_localized − D_canonical| and the orthonormality residual):
  1. Cores. Core shells are the IAO shells whose principal quantum number is below the atom's period (1s for
     C–F; 1s 2s 2p for P–Cl; up to 3d for Br and 4d for I). An SVD of the core-IAO rows splits the core space
     from the lone pairs exactly; the polar factor of that block (orthogonal Procrustes) then aligns each core
     orbital with one core IAO, which gives labels such as "core Cl 2p".
  2. Lone pairs. The remaining single-center orbitals diagonalize the Fock operator within the atom's block
     (semi-canonical lone pairs: σ-type and π-type rather than equivalent "rabbit ears"). Degenerate sets
     (|Δε| < 1e-5 Eh) are aligned with the z, y and x axes in turn, so the result is reproducible.
- Classification (a display analysis of the IAO coefficients, not a separate calculation). Atomic populations
  q_A = Σ_{ρ∈A} c_ρ². Cores come from step 1; other single-center orbitals are lone pairs. Otherwise the two
  largest populations define a bond axis: π if the valence-p weight perpendicular to the axis exceeds the
  valence s, d and parallel-p weight, otherwise σ.
- Hybrids: the part of an IBO on atom A, Σ_{ρ∈A} c_ρ ρ, normalized. Its s and p characters come from its IAO
  weights.
- Signs (display convention; a global sign of an orbital has no physical meaning):
  - σ: positive at the bond midpoint.
  - π: positive on the +n side, with n the p-orbital direction oriented toward +z (else +y, else +x).
  - core: positive coefficient on its core IAO.
  - lone pair: pure p (s character < 0.05) oriented like π; otherwise positive on its larger lobe.
  - Hybrids keep the sign of their orbital.
- Virtual space (MO type labels only). In a minimal basis the IAOs span the whole AO space, so the virtual
  orbitals are localized the same way and classified as σ* or π* (two centers) or empty (one center). When the
  IAOs do not span the virtual space (checked), virtual types are reported as unknown.
- Labels: two-center orbitals name hydrogen last and carbon first, otherwise the atom with the smaller population
  first ("σ C–H", "σ O–H", "σ C–Br", "π S–O"). Orbitals are listed core, σ, π, lone pair, each ordered by atom.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence

import numpy as np
import pyscf
import skimage
from pyscf import lo
from pyscf.data.nist import BOHR

from ..artifacts.store import Store
from ..config import ADAPTER_VERSION, MAX_FIELD_POINTS
from ..errors import ApiError
from .field import (MAX_ENCLOSED_FRACTION, MIN_ENCLOSED_FRACTION, PADDING_ANGSTROM, box_grid, evaluate_vectors,
                    isosurfaces_for_fraction)
from .rhf import load_scf

# PySCF's MINAO set for iodine is a 13-function valence set; iodine's own STO-3G functions are a full minimal basis.
IAO_REFERENCE: Dict[str, str] = {"default": "minao", "I": "sto-3g"}
METHOD = {
    "name": "IBO",
    "exponent": 4,
    "iaoReferenceBasis": "minao (sto-3g for I, whose MINAO set in PySCF is valence-only)",
    "implementation": "pyscf.lo.ibo.ibo",
    "reference": "G. Knizia, J. Chem. Theory Comput. 9, 4834 (2013)",
    "classification": ("IAO populations: single-center orbitals (q ≥ 0.9) are split into cores (an SVD of the core-shell "
                       "IAO rows, each core aligned with one core IAO) and semi-canonical lone pairs (Fock operator "
                       "diagonalized in each atom's block); otherwise π if the valence-p weight perpendicular to the axis "
                       "of the two largest centers exceeds the valence s, d and parallel-p weight, else σ"),
}
SINGLE_CENTER_POPULATION = 0.9
MIN_CENTER_POPULATION = 0.1
DEGENERATE_HARTREE = 1e-5
PURE_P_LONE_PAIR = 0.05  # s character below which a lone pair counts as a p orbital for its sign convention
MIN_SPACING, MAX_SPACING = 0.08, 0.3
# Grid points × displayed surfaces evaluated at once (float32 storage), before the spacing is coarsened.
MAX_FIELD_VALUES = 24_000_000
NOTE = ("Intrinsic bond orbitals are a unitary rotation of the occupied RHF orbitals: the determinant, total density and "
        "energy are unchanged. Types (σ, π, core, lone pair) and hybrids are an analysis of IAO coefficients. Each surface "
        "encloses the stated fraction of its orbital's |ψ|²; colors show type and the sign of ψ, whose overall sign is a "
        "display convention.")
OCCUPIED_TYPES = ("core", "sigma", "pi", "lone-pair")
VIRTUAL_TYPES = ("sigma-star", "pi-star", "empty")
TYPE_SYMBOL = {"core": "core", "sigma": "σ", "pi": "π", "lone-pair": "n", "sigma-star": "σ*", "pi-star": "π*",
               "empty": "empty", "unknown": "?"}
_PERIOD_END = (2, 10, 18, 36, 54, 86, 118)


def period(z: int) -> int:
    for p, last in enumerate(_PERIOD_END, start=1):
        if z <= last:
            return p
    raise ValueError(f"Z={z}")


def _n(shell: str) -> int:
    """Principal quantum number of an AO shell label such as '2p' or '3d'."""
    return int(shell[:-1])


@dataclass
class Localization:
    L: np.ndarray        # [AO, nOcc] localized orbitals, AO coefficients
    iao: np.ndarray      # [AO, nIAO] orthonormal IAOs
    c: np.ndarray        # [nIAO, nOcc] the same orbitals in the IAO basis
    atom_of: np.ndarray  # [nIAO] atom index of each IAO
    shell: List[str]     # '1s', '2s', '2p', '3d', …
    axis: List[str]      # '', 'x', 'y', 'z', or a d label
    density_residual: float
    orthonormality_residual: float
    span_residual: float
    gradient: float
    core_iao: Dict[int, int] = field(default_factory=dict)  # column → its core IAO row
    core_separation: float = 1.0  # smallest singular value of a core-IAO block (1: the core shells are fully occupied)
    warnings: List[str] = field(default_factory=list)


@dataclass
class VirtualLocalization:
    L: np.ndarray         # [AO, nVirt]
    types: List[str]      # 'sigma-star', 'pi-star' or 'empty' per column
    span_residual: float
    gradient: float


def iao_labels(mol) -> tuple[np.ndarray, List[str], List[str]]:
    labels = lo.iao.reference_mol(mol, minao=IAO_REFERENCE).ao_labels(fmt=False)
    return np.array([lab[0] for lab in labels]), [lab[2] for lab in labels], [lab[3] for lab in labels]


def localize(mol, C: np.ndarray, occ: np.ndarray, eps: np.ndarray) -> Localization:
    sel = occ > 0
    c_occ = C[:, sel]
    S = mol.intor_symmetric("int1e_ovlp")
    iao = lo.vec_lowdin(lo.iao.iao(mol, c_occ, minao=IAO_REFERENCE), S)
    L = lo.ibo.ibo(mol, c_occ, iaos=iao, exponent=4, grad_tol=1e-10, max_iter=500, minao=IAO_REFERENCE, verbose=0)
    atom_of, shell, axis = iao_labels(mol)
    if len(atom_of) != iao.shape[1]:
        raise ApiError("ENGINE_ERROR", "IAO labels do not match the IAO basis.", 500, recoverable=False)
    c = iao.T @ S @ L
    slices = [np.nonzero(atom_of == a)[0] for a in range(mol.natm)]
    gradient = _ibo_gradient(c, slices)
    warnings: List[str] = []
    c, L, core_iao, separation = _separate_cores(mol, c, L, atom_of, shell, warnings)
    U = c_occ.T @ S @ L  # localized orbitals in the canonical occupied basis
    fock = (U.T * np.asarray(eps, dtype=float)[sel]) @ U
    c, L = _semicanonical_lone_pairs(mol, c, L, fock, atom_of, shell, axis, core_iao)
    return Localization(
        L=L, iao=iao, c=c, atom_of=atom_of, shell=shell, axis=axis,
        density_residual=float(np.abs(c_occ @ c_occ.T - L @ L.T).max()),
        orthonormality_residual=float(np.abs(L.T @ S @ L - np.eye(L.shape[1])).max()),
        span_residual=float(np.abs(iao @ c - L).max()),
        gradient=gradient, core_iao=core_iao, core_separation=separation, warnings=warnings,
    )


def _single_center(c: np.ndarray, on_a: np.ndarray, skip: Sequence[int] = ()) -> List[int]:
    pops = np.sum(c[on_a] ** 2, axis=0)
    return [i for i in range(c.shape[1]) if pops[i] >= SINGLE_CENTER_POPULATION and i not in skip]


def _separate_cores(mol, c: np.ndarray, L: np.ndarray, atom_of: np.ndarray, shell: List[str], warnings: List[str]):
    """Rotate each atom's single-center orbitals so that its core shells are separated from its lone pairs (SVD of the
    core-IAO rows) and each core orbital is aligned with one core IAO (polar factor of the core block)."""
    c, L = c.copy(), L.copy()
    core_iao: Dict[int, int] = {}
    separation = 1.0
    for a in range(mol.natm):
        z = int(mol.atom_charge(a))
        rows = [int(k) for k in np.nonzero(atom_of == a)[0] if _n(shell[k]) < period(z)]
        if not rows:
            continue
        idx = _single_center(c, atom_of == a)
        if len(idx) < len(rows):
            warnings.append(f"Core orbitals of {mol.atom_pure_symbol(a)} (atom {a + 1}) could not be separated: fewer "
                            "single-center orbitals than core shells; they are listed as lone pairs.")
            continue
        M = c[np.ix_(rows, idx)]
        Uc, s, Vt = np.linalg.svd(M)
        R = Vt.T.copy()
        R[:, :len(rows)] = R[:, :len(rows)] @ Uc.T
        c[:, idx] = c[:, idx] @ R
        L[:, idx] = L[:, idx] @ R
        for j, k in enumerate(rows):
            core_iao[idx[j]] = k
        separation = min(separation, float(s.min()))
    return c, L, core_iao, separation


def _semicanonical_lone_pairs(mol, c: np.ndarray, L: np.ndarray, fock: np.ndarray, atom_of: np.ndarray,
                              shell: List[str], axis: List[str], core_iao: Dict[int, int]):
    c, L = c.copy(), L.copy()
    for a in range(mol.natm):
        cols = _single_center(c, atom_of == a, skip=tuple(core_iao))
        if len(cols) < 2:
            continue
        w, W = np.linalg.eigh(fock[np.ix_(cols, cols)])
        prow = _valence_p_rows(atom_of, shell, axis, a, int(mol.atom_charge(a)))
        W = _align_degenerate(w, W, c[:, cols], prow)
        c[:, cols] = c[:, cols] @ W
        L[:, cols] = L[:, cols] @ W
    return c, L


def _align_degenerate(w: np.ndarray, W: np.ndarray, c_block: np.ndarray, prow: Dict[str, int]) -> np.ndarray:
    """Within each set of (near-)degenerate eigenvectors, pick the combinations whose valence p parts point along
    z, then y, then x (Gram–Schmidt), so that degenerate lone pairs are reproducible."""
    W = W.copy()
    start = 0
    while start < len(w):
        end = start + 1
        while end < len(w) and w[end] - w[start] < DEGENERATE_HARTREE:
            end += 1
        m = end - start
        if m > 1:
            Q = W[:, start:end]
            block = c_block @ Q  # [nIAO, m]
            picked: List[np.ndarray] = []
            for ax in ("z", "y", "x"):
                if ax not in prow or len(picked) == m:
                    continue
                v = block[prow[ax]].copy()
                for u in picked:
                    v -= (u @ v) * u
                nv = float(np.linalg.norm(v))
                if nv > 1e-3:
                    picked.append(v / nv)
            B = np.array(picked).T if picked else np.zeros((m, 0))
            if B.shape[1] < m:
                q, _ = np.linalg.qr(np.hstack([B, np.eye(m)]))
                q[:, :B.shape[1]] = B
                B = q[:, :m]
            W[:, start:end] = Q @ B
        start = end
    return W


def ibo_sweeps(c: np.ndarray, starts: np.ndarray, grad_tol: float = 1e-8, max_iter: int = 300) -> np.ndarray:
    """IBO localization (exponent 4) of orthonormal orbitals given by their coefficients c [nIAO, n] in an orthonormal
    IAO basis whose rows are grouped by atom (`starts`: first row of each atom). The same 2×2 Jacobi sweeps, rotation
    angles, convergence test and final Löwdin step as PySCF's `lo.ibo.ibo_loc` (pair order, Knizia's Aij/Bij), with the
    sum over atoms vectorized; tests/test_heatmap.py checks it against PySCF. Used for the virtual space, whose types
    only label canonical orbitals."""
    c = np.array(c, dtype=float, copy=True)
    n = c.shape[1]
    for _ in range(max_iter):
        grad2 = 0.0
        for i in range(n):
            for j in range(i):
                ci, cj = c[:, i], c[:, j]
                qii = np.add.reduceat(ci * ci, starts)
                qjj = np.add.reduceat(cj * cj, starts)
                qij = np.add.reduceat(ci * cj, starts)
                b = float(np.sum(4.0 * qij * (qii ** 3 - qjj ** 3)))
                a = float(np.sum(-qii ** 4 - qjj ** 4 + 6.0 * (qii ** 2 + qjj ** 2) * qij ** 2 + qii ** 3 * qjj + qii * qjj ** 3))
                phi = 0.25 * np.arctan2(b, -a)
                grad2 += b * b
                cs, sn = np.cos(phi), np.sin(phi)
                ci_old = ci.copy()
                c[:, i] = cs * ci_old + sn * cj
                c[:, j] = -sn * ci_old + cs * cj
        if grad2 ** 0.5 < grad_tol:
            break
    return lo.vec_lowdin(c)


def _ibo_gradient(c: np.ndarray, slices: List[np.ndarray]) -> float:
    """Norm of the 2×2-rotation gradient of the IBO functional Σ_A Σ_i (q_A^i)^4 (Knizia 2013, exponent 4)."""
    B = np.zeros((c.shape[1], c.shape[1]))
    for sl in slices:
        g = c[sl].T @ c[sl]
        d3 = np.diag(g) ** 3
        B += 4.0 * g * (d3[:, None] - d3[None, :])
    return float(np.sqrt(np.sum(np.tril(B, -1) ** 2)))


def _psi_at(mol, vec: np.ndarray, point_angstrom: np.ndarray) -> float:
    return float((mol.eval_gto("GTOval_sph", np.asarray(point_angstrom, dtype=float)[None, :] / BOHR) @ vec)[0])


def _orient(n: np.ndarray) -> np.ndarray:
    for k in (2, 1, 0):
        if abs(n[k]) > 1e-6:
            return n if n[k] > 0 else -n
    return n


def _valence_p_rows(atom_of: np.ndarray, shell: List[str], axis: List[str], atom: int, z: int) -> Dict[str, int]:
    return {axis[k]: int(k) for k in np.nonzero(atom_of == atom)[0]
            if shell[k].endswith("p") and _n(shell[k]) == period(z) and axis[k] in ("x", "y", "z")}


def _p_vector(c_col: np.ndarray, prow: Dict[str, int]) -> np.ndarray:
    return np.array([c_col[prow[a]] if a in prow else 0.0 for a in "xyz"])


class _Atoms:
    """Per-atom IAO bookkeeping shared by the occupied and virtual classifications."""

    def __init__(self, mol, atom_of: np.ndarray, shell: List[str], axis: List[str]):
        self.n = mol.natm
        self.z = [int(mol.atom_charge(a)) for a in range(mol.natm)]
        self.sym = [mol.atom_pure_symbol(a) for a in range(mol.natm)]
        self.pos = mol.atom_coords() * BOHR
        self.atom_of, self.shell = atom_of, shell
        self.prow = [_valence_p_rows(atom_of, shell, axis, a, self.z[a]) for a in range(mol.natm)]
        self.other_valence = [[int(k) for k in np.nonzero(atom_of == a)[0]
                               if _n(shell[k]) == period(self.z[a]) and int(k) not in self.prow[a].values()]
                              for a in range(mol.natm)]

    def populations(self, c_col: np.ndarray) -> np.ndarray:
        return np.array([float(np.sum(c_col[self.atom_of == a] ** 2)) for a in range(self.n)])

    def bond_kind(self, c_col: np.ndarray, A: int, B: int):
        """('sigma' | 'pi', perpendicular-p fraction, summed perpendicular p vector) for the A–B pair."""
        u = self.pos[B] - self.pos[A]
        u = u / np.linalg.norm(u)
        s_w = par = perp = 0.0
        perp_vec = np.zeros(3)
        for X in (A, B):
            s_w += float(sum(c_col[k] ** 2 for k in self.other_valence[X]))
            pv = _p_vector(c_col, self.prow[X])
            par += float(pv @ u) ** 2
            pp = pv - (pv @ u) * u
            perp += float(pp @ pp)
            perp_vec += pp
        frac = perp / max(s_w + par + perp, 1e-300)
        return ("pi" if perp > s_w + par else "sigma"), frac, perp_vec

    def pair_name(self, A: int, B: int, pops: np.ndarray) -> str:
        """Hydrogen last, carbon first (organic convention: C–H, O–H, C–O, C–Br); otherwise the atom with the
        smaller population, the electropositive partner in this calculation, first (N–O, S–O, P–O)."""
        za, zb = self.z[A], self.z[B]
        if za == zb:
            pass
        elif za == 1 or zb == 6:
            A, B = B, A
        elif zb != 1 and za != 6 and pops[B] < pops[A]:
            A, B = B, A
        return f"{self.sym[A]}–{self.sym[B]}"


def classify(mol, loc: Localization, atom_ids: List[str]) -> List[Dict[str, Any]]:
    """Type, centers, populations, hybrids, sign convention and label position for every localized orbital.
    Fixes the sign of each column of loc.L and loc.c and puts the columns in display order (core, σ, π, lone
    pair; by atom), in place."""
    at = _Atoms(mol, loc.atom_of, loc.shell, loc.axis)
    pos = at.pos
    with mol.with_common_origin((0.0, 0.0, 0.0)):
        r_ints = mol.intor_symmetric("int1e_r")
    out = []
    for i in range(loc.c.shape[1]):
        col = loc.c[:, i]
        pops = at.populations(col)
        order = np.argsort(-pops, kind="stable")
        centers = [int(a) for a in order if pops[a] >= MIN_CENTER_POPULATION] or [int(order[0])]
        A = int(order[0])
        perp_fraction = None
        normal = None
        core_row = loc.core_iao.get(i)
        flip = False
        if core_row is not None:
            kind, A = "core", int(loc.atom_of[core_row])
            centers = [A]
            flip = col[core_row] < 0
        elif pops[A] >= SINGLE_CENTER_POPULATION:
            kind = "lone-pair"
            centers = [A]
            d = _p_vector(col, at.prow[A])
            s_val = float(sum(col[k] ** 2 for k in at.other_valence[A]))
            p_val = float(d @ d)
            if np.linalg.norm(d) > 0.1:
                d = d / np.linalg.norm(d)
                if s_val < PURE_P_LONE_PAIR * (s_val + p_val):
                    flip = float(_p_vector(col, at.prow[A]) @ _orient(d)) < 0
                else:
                    plus = _psi_at(mol, loc.L[:, i], pos[A] + 0.5 * d)
                    minus = _psi_at(mol, loc.L[:, i], pos[A] - 0.5 * d)
                    flip = (plus if abs(plus) >= abs(minus) else minus) < 0
            else:
                srow = next((k for k in at.other_valence[A] if loc.shell[k].endswith("s")), None)
                flip = srow is not None and col[srow] < 0
        else:
            B = int(order[1])
            if len(centers) < 2:  # a polarized bond whose second center holds < 0.1: still a two-center orbital
                centers = [A, B]
            kind, perp_fraction, perp_vec = at.bond_kind(col, A, B)
            mid = (pos[A] + pos[B]) / 2
            if kind == "pi":
                normal = _orient(perp_vec / max(np.linalg.norm(perp_vec), 1e-300))
                flip = _psi_at(mol, loc.L[:, i], mid + 0.7 * normal) < 0
            else:
                flip = _psi_at(mol, loc.L[:, i], mid) < 0
        if flip:
            loc.L[:, i] *= -1
            loc.c[:, i] *= -1
        centroid = np.array([loc.L[:, i] @ r_ints[k] @ loc.L[:, i] for k in range(3)]) * BOHR
        if kind == "pi":
            label_at = (pos[centers[0]] + pos[centers[1]]) / 2 + 1.1 * normal
        elif kind == "core":
            label_at = pos[A]
        else:
            label_at = centroid
        hybrids = []
        for X in centers:
            sel = np.nonzero(loc.atom_of == X)[0]
            q = float(np.sum(loc.c[sel, i] ** 2))
            s_char = float(sum(loc.c[k, i] ** 2 for k in sel if loc.shell[k].endswith("s"))) / q
            p_char = float(sum(loc.c[k, i] ** 2 for k in sel if loc.shell[k].endswith("p"))) / q
            hybrids.append({"atomId": atom_ids[X], "weight": q, "sCharacter": s_char, "pCharacter": p_char,
                            "label": _hybrid_label(s_char, p_char)})
        if kind == "core":
            label = f"core {at.sym[A]} {loc.shell[core_row]}"
        elif kind == "lone-pair":
            label = f"lone pair {at.sym[A]} ({hybrids[0]['label']})"
        else:
            label = f"{TYPE_SYMBOL[kind]} {at.pair_name(centers[0], centers[1], pops)}"
            if len(centers) > 2:
                label += f" (+{len(centers) - 2} more)"
        out.append({
            "type": kind, "label": label, "centers": [atom_ids[x] for x in centers],
            "populations": [{"atomId": atom_ids[a], "population": float(pops[a])} for a in order if pops[a] >= 0.01],
            "twoCenterFraction": float(pops[order[0]] + (pops[order[1]] if mol.natm > 1 else 0.0)),
            "perpendicularPFraction": perp_fraction,
            "planeNormal": normal.tolist() if normal is not None else None,
            "centroid": centroid.tolist(), "labelPosition": np.asarray(label_at, dtype=float).tolist(),
            "hybrids": hybrids, "_centers": centers,
        })
    perm = sorted(range(len(out)), key=lambda i: (OCCUPIED_TYPES.index(out[i]["type"]), sorted(out[i]["_centers"])))
    loc.L = loc.L[:, perm]
    loc.c = loc.c[:, perm]
    where = {old: new for new, old in enumerate(perm)}
    loc.core_iao = {where[col]: row for col, row in loc.core_iao.items()}
    return [out[i] for i in perm]


def _hybrid_label(s: float, p: float) -> str:
    if p < 0.02:
        return "s"
    if s < 0.02:
        return "p"
    return f"sp{p / s:.2f}"


def localize_virtual(mol, C: np.ndarray, occ: np.ndarray, loc: Localization) -> Optional[VirtualLocalization]:
    """IBOs of the virtual space, classified σ*, π* or empty; None when the IAOs do not span the virtual space
    (larger than minimal basis sets), so that virtual types are not guessed."""
    c_vir = C[:, occ == 0]
    if c_vir.shape[1] == 0:
        return VirtualLocalization(L=c_vir, types=[], span_residual=0.0, gradient=0.0)
    S = mol.intor_symmetric("int1e_ovlp")
    span = float(np.abs(loc.iao @ (loc.iao.T @ S @ c_vir) - c_vir).max())
    if span > 1e-6:
        return None
    starts = np.array([int(np.nonzero(loc.atom_of == a)[0][0]) for a in range(mol.natm)])
    cv = ibo_sweeps(loc.iao.T @ S @ c_vir, starts)
    Lv = loc.iao @ cv
    at = _Atoms(mol, loc.atom_of, loc.shell, loc.axis)
    types = []
    for i in range(cv.shape[1]):
        pops = at.populations(cv[:, i])
        order = np.argsort(-pops, kind="stable")
        if pops[order[0]] >= SINGLE_CENTER_POPULATION or mol.natm == 1:
            types.append("empty")
        else:
            kind, _, _ = at.bond_kind(cv[:, i], int(order[0]), int(order[1]))
            types.append(f"{kind}-star")
    slices = [np.nonzero(loc.atom_of == a)[0] for a in range(mol.natm)]
    return VirtualLocalization(L=Lv, types=types, span_residual=span, gradient=_ibo_gradient(cv, slices))


def canonical_composition(mol, C: np.ndarray, occ: np.ndarray, loc: Localization, info: List[Dict[str, Any]],
                          virt: Optional[VirtualLocalization]) -> tuple[List[Dict[str, Any]], float]:
    """Weight of each localized type in every canonical MO, w_t = Σ_{i∈t} |⟨L_i|φ⟩|² (Σ_t w_t = 1), and a label
    naming the types with w ≥ 0.2. Returns the list and max |Σ_t w_t − 1|."""
    S = mol.intor_symmetric("int1e_ovlp")
    occ_idx = np.nonzero(occ > 0)[0]
    vir_idx = np.nonzero(occ == 0)[0]
    blocks = [(occ_idx, (loc.L.T @ S @ C[:, occ_idx]) ** 2, [o["type"] for o in info])]
    if virt is not None and len(vir_idx):
        blocks.append((vir_idx, (virt.L.T @ S @ C[:, vir_idx]) ** 2, virt.types))
    out: Dict[int, Dict[str, Any]] = {}
    residual = 0.0
    for idx, W, types in blocks:
        for col, j in enumerate(idx):
            acc: Dict[str, float] = defaultdict(float)
            for t, w in zip(types, W[:, col]):
                acc[t] += float(w)
            residual = max(residual, abs(sum(acc.values()) - 1.0))
            items = sorted(((t, w) for t, w in acc.items() if w >= 0.01), key=lambda tw: -tw[1])
            main = [t for t, w in items if w >= 0.2] or [items[0][0]]
            out[int(j)] = {"composition": [{"type": t, "weight": w} for t, w in items],
                           "label": " + ".join(TYPE_SYMBOL[t] for t in main)}
    for j in vir_idx:
        out.setdefault(int(j), {"composition": [{"type": "unknown", "weight": 1.0}], "label": TYPE_SYMBOL["unknown"]})
    return [out[j] for j in range(C.shape[1])], residual


def localized_orbitals(store: Store, scf_id: str, representation: str, enclosed_fraction: float, spacing: float,
                       include_core: bool) -> Dict[str, Any]:
    if representation not in ("bonds", "hybrids"):
        raise ApiError("INVALID_REQUEST", "representation must be 'bonds' or 'hybrids'.", field_path="representation")
    if not (MIN_ENCLOSED_FRACTION <= enclosed_fraction <= MAX_ENCLOSED_FRACTION):
        raise ApiError("INVALID_REQUEST", f"Enclosed fraction must be between {MIN_ENCLOSED_FRACTION} and {MAX_ENCLOSED_FRACTION}.", field_path="enclosedFraction")
    if not (MIN_SPACING <= spacing <= MAX_SPACING):
        raise ApiError("INVALID_REQUEST", f"Grid spacing must be between {MIN_SPACING} and {MAX_SPACING} Å.", field_path="spacing")
    rec, mol, C = load_scf(store, scf_id)
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    atom_ids = [n["atomId"] for n in rec["snapshot"]["nuclei"]]
    loc = localize(mol, C, occ, eps)
    info = classify(mol, loc, atom_ids)

    # Surfaces to draw: whole orbitals, or each orbital's atomic hybrids (cores only when asked for).
    jobs: List[tuple[int, str | None, np.ndarray]] = []
    for i, it in enumerate(info):
        if it["type"] == "core" and not include_core:
            continue
        if representation == "bonds":
            jobs.append((i, None, loc.L[:, i]))
            continue
        for X in it["_centers"]:
            sel = np.nonzero(loc.atom_of == X)[0]
            h = loc.iao[:, sel] @ loc.c[sel, i]
            jobs.append((i, atom_ids[X], h / np.sqrt(float(np.sum(loc.c[sel, i] ** 2)))))

    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]], dtype=float)
    h = spacing
    while True:
        lo_, shape = box_grid(nuclei, PADDING_ANGSTROM, h)
        n_pts = int(np.prod(shape))
        if n_pts <= MAX_FIELD_POINTS and n_pts * max(len(jobs), 1) <= MAX_FIELD_VALUES:
            break
        h *= max(n_pts / MAX_FIELD_POINTS, n_pts * len(jobs) / MAX_FIELD_VALUES) ** (1 / 3) * 1.01
        if h > MAX_SPACING:
            raise ApiError("RESOURCE_LIMIT", "The molecule is too large for this display grid; show fewer surfaces (hide hybrids or cores).", 413)

    surfaces: Dict[int, List[Dict[str, Any]]] = {i: [] for i in range(len(info))}
    if jobs:
        vecs = np.stack([v for _, _, v in jobs], axis=1)
        fields = np.empty((len(jobs), *[int(n) for n in shape]), dtype=np.float32)
        step = max(1, int(8_000_000 // n_pts))
        for s in range(0, len(jobs), step):
            fields[s:s + step] = evaluate_vectors(mol, vecs[:, s:s + step], lo_, shape, h)
        for k, (i, atom_id, vec) in enumerate(jobs):
            surf = isosurfaces_for_fraction(mol, vec, fields[k].astype(np.float64), lo_, h, enclosed_fraction)
            surfaces[i].append({"atomId": atom_id, **surf})

    orbitals = []
    for i, it in enumerate(info):
        it = {k: v for k, v in it.items() if not k.startswith("_")}
        orbitals.append({"id": f"{scf_id}/ibo{i}", "index": i, **it, "surfaces": surfaces[i]})
    warnings = list(loc.warnings)
    if loc.gradient > 1e-6:
        warnings.append(f"Localization gradient {loc.gradient:.1e} is above 1e-6: orbitals are close to, but not exactly at, the IBO optimum.")
    shown = [s for ss in surfaces.values() for s in ss]
    if any(abs(s["enclosedFraction"] - enclosed_fraction) > 0.01 for s in shown):
        warnings.append("Some surfaces enclose a fraction that differs from the request by more than 0.01 (grid resolution).")
    if any(not s["refined"] and s["probabilityInBox"] < 0.98 for s in shown):
        warnings.append("Some orbitals extend beyond the display box (∫|ψ|² < 0.98 on the grid).")
    return {
        "schemaVersion": 1, "kind": "localized-orbitals", "scfResultId": scf_id,
        "representation": representation, "enclosedFraction": enclosed_fraction, "includeCore": include_core,
        "geometryUnit": "angstrom", "isovalueUnit": "bohr^-3/2",
        "method": METHOD,
        "grid": {"origin": lo_.tolist(), "spacing": h, "requestedSpacing": spacing, "shape": [int(n) for n in shape],
                 "padding": PADDING_ANGSTROM, "unit": "angstrom"},
        "nOccupied": int(loc.L.shape[1]),
        "counts": {t: sum(1 for o in info if o["type"] == t) for t in OCCUPIED_TYPES},
        "orbitals": orbitals,
        "diagnostics": {"densityResidual": loc.density_residual, "orthonormalityResidual": loc.orthonormality_residual,
                        "iaoSpanResidual": loc.span_residual, "localizationGradient": loc.gradient, "warnings": warnings},
        "provenance": {"engine": "pyscf", "engineVersion": pyscf.__version__, "numpy": np.__version__,
                       "skimage": skimage.__version__, "adapterVersion": ADAPTER_VERSION},
        "note": NOTE,
    }
