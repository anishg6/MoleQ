"""Fermionic second-quantized terms and the Jordan–Wigner mapping (moleq-hamiltonian-v1).

Conventions (docs/scientific-conventions.md):
* Spin-orbital mode m = 2p + σ, σ = 0 (alpha) / 1 (beta), p = index in the *ordered active set*.
* H = E_core + Σ_{pqσ} h[p,q] a†_{pσ} a_{qσ} + ½ Σ_{pqrsστ} (pq|rs) a†_{pσ} a†_{rτ} a_{sτ} a_{qσ}.
* Canonical fermionic term: creation operators first in ascending mode order, then annihilation
  operators in descending mode order, with the permutation sign applied. Identity = ().
* JW: a†_j = ½(X_j − iY_j) Π_{k<j} Z_k,  a_j = ½(X_j + iY_j) Π_{k<j} Z_k.
* Pauli strings are bitmasks (x, z) with Y ≡ (x=1, z=1) meaning the actual Pauli Y.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Dict, Iterable, List, Tuple

import numpy as np

CREATE, ANNIHILATE = 1, 0
FermionKey = Tuple[Tuple[int, int], ...]  # ((mode, action), ...)
PauliKey = Tuple[int, int]  # (x mask, z mask)


def canonicalize(ops: Iterable[Tuple[int, int]]) -> Tuple[int, FermionKey | None]:
    """Canonical form of a normal-ordered product (creations then annihilations).

    Returns (sign, key); key is None when the product vanishes (repeated mode in the same group).
    """
    ops = list(ops)
    cre = [m for m, a in ops if a == CREATE]
    ann = [m for m, a in ops if a == ANNIHILATE]
    # Input must already be normal-ordered: no creation after an annihilation.
    seen_ann = False
    for _, a in ops:
        if a == ANNIHILATE:
            seen_ann = True
        elif seen_ann:
            raise ValueError("canonicalize expects a normal-ordered product")
    if len(set(cre)) != len(cre) or len(set(ann)) != len(ann):
        return 0, None
    sign = _perm_sign(cre, reverse=False) * _perm_sign(ann, reverse=True)
    key = tuple((m, CREATE) for m in sorted(cre)) + tuple((m, ANNIHILATE) for m in sorted(ann, reverse=True))
    return sign, key


def _perm_sign(seq: List[int], reverse: bool) -> int:
    """Sign of the permutation that sorts `seq` (ascending, or descending if reverse)."""
    inv = 0
    for i in range(len(seq)):
        for j in range(i + 1, len(seq)):
            if (seq[i] > seq[j]) != reverse and seq[i] != seq[j]:
                inv += 1
    return -1 if inv % 2 else 1


def adjoint_key(key: FermionKey) -> Tuple[int, FermionKey | None]:
    """Canonical key (and sign) of the adjoint of a canonical term."""
    adj = [(m, CREATE if a == ANNIHILATE else ANNIHILATE) for m, a in reversed(key)]
    return canonicalize(adj)


def build_fermionic_terms(e_core: float, h1: np.ndarray, eri: np.ndarray) -> Dict[FermionKey, complex]:
    """Untruncated canonical fermionic operator. h1[p,q] and chemists' eri[p,q,r,s] in the active basis."""
    n = h1.shape[0]
    terms: Dict[FermionKey, complex] = defaultdict(complex)
    if e_core != 0.0:
        terms[()] += e_core
    for p in range(n):
        for q in range(n):
            c = float(h1[p, q])
            if c == 0.0:
                continue
            for s in (0, 1):
                terms[((2 * p + s, CREATE), (2 * q + s, ANNIHILATE))] += c
    for p in range(n):
        for q in range(n):
            for r in range(n):
                for s_ in range(n):
                    v = 0.5 * float(eri[p, q, r, s_])
                    if v == 0.0:
                        continue
                    for sig in (0, 1):
                        for tau in (0, 1):
                            ops = ((2 * p + sig, CREATE), (2 * r + tau, CREATE), (2 * s_ + tau, ANNIHILATE), (2 * q + sig, ANNIHILATE))
                            sign, key = canonicalize(ops)
                            if key is not None:
                                terms[key] += sign * v
    return {k: v for k, v in terms.items() if v != 0}


def truncate_fermionic(terms: Dict[FermionKey, complex], threshold: float) -> Tuple[Dict[FermionKey, complex], int, float]:
    """Drop terms with |c| <= threshold, deciding on adjoint pairs together (max of the pair)."""
    kept: Dict[FermionKey, complex] = {}
    dropped, l1 = 0, 0.0
    for k, c in terms.items():
        sgn, ak = adjoint_key(k)
        partner = abs(terms.get(ak, 0.0)) if ak is not None else 0.0
        if max(abs(c), partner) > threshold:
            kept[k] = c
        else:
            dropped += 1
            l1 += abs(c)
    return kept, dropped, l1


# ---------------- Pauli algebra ----------------

def pauli_mul(x1: int, z1: int, x2: int, z2: int) -> Tuple[int, int, int]:
    """Product P1·P2 = i^e P3 for bitmask Pauli strings. Returns (e mod 4, x3, z3)."""
    ymask, xmask, zmask = x1 & z1, x1 & ~z1, ~x1 & z1
    e = ((ymask & z2 & ~x2).bit_count() - (ymask & x2 & ~z2).bit_count()
         + (xmask & x2 & z2).bit_count() - (xmask & ~x2 & z2).bit_count()
         + (zmask & x2 & ~z2).bit_count() - (zmask & x2 & z2).bit_count())
    return e % 4, x1 ^ x2, z1 ^ z2


_I_POW = (1, 1j, -1, -1j)


def jw_ladder(mode: int, action: int) -> List[Tuple[complex, int, int]]:
    """JW image of a single ladder operator as [(coef, x, z), ...]."""
    below = (1 << mode) - 1
    bit = 1 << mode
    y_coef = -0.5j if action == CREATE else 0.5j
    return [(0.5, bit, below), (y_coef, bit, below | bit)]


def jordan_wigner(terms: Dict[FermionKey, complex]) -> Dict[PauliKey, complex]:
    """Map a fermionic operator to a combined (untruncated) Pauli sum."""
    out: Dict[PauliKey, complex] = defaultdict(complex)
    for key, coef in terms.items():
        acc: List[Tuple[complex, int, int]] = [(complex(coef), 0, 0)]
        for mode, action in key:
            nxt: List[Tuple[complex, int, int]] = []
            for c1, xa, za in acc:
                for c2, xb, zb in jw_ladder(mode, action):
                    e, x, z = pauli_mul(xa, za, xb, zb)
                    nxt.append((c1 * c2 * _I_POW[e], x, z))
            acc = nxt
        for c, x, z in acc:
            out[(x, z)] += c
    return dict(out)


def truncate_pauli(terms: Dict[PauliKey, complex], threshold: float) -> Tuple[Dict[PauliKey, complex], int, float]:
    kept: Dict[PauliKey, complex] = {}
    dropped, l1 = 0, 0.0
    for k, c in terms.items():
        if abs(c) > threshold:
            kept[k] = c
        else:
            dropped += 1
            l1 += abs(c)
    return kept, dropped, l1


def pauli_factors(x: int, z: int, n: int) -> List[Tuple[int, str]]:
    out = []
    for q in range(n):
        xb, zb = (x >> q) & 1, (z >> q) & 1
        if xb or zb:
            out.append((q, "Y" if xb and zb else ("X" if xb else "Z")))
    return out


# ---------------- Matrix representations (small systems, validation only) ----------------

def sector_states(n_modes: int, n_alpha: int, n_beta: int) -> List[int]:
    """Occupation integers (bit j = mode j) with the given alpha (even) / beta (odd) counts."""
    amask = sum(1 << m for m in range(0, n_modes, 2))
    bmask = sum(1 << m for m in range(1, n_modes, 2))
    return [b for b in range(1 << n_modes) if (b & amask).bit_count() == n_alpha and (b & bmask).bit_count() == n_beta]


def apply_fermionic(key: FermionKey, state: int) -> Tuple[int, int]:
    """Apply a product of ladder operators (rightmost first) to an occupation basis state.

    JW-consistent sign: (-1)^(number of occupied modes below j). Returns (sign, new_state); sign 0 if annihilated.
    """
    sign = 1
    for mode, action in reversed(key):
        bit = 1 << mode
        occ = bool(state & bit)
        if (action == CREATE) == occ:
            return 0, 0
        if (state & (bit - 1)).bit_count() % 2:
            sign = -sign
        state ^= bit
    return sign, state


def apply_pauli(x: int, z: int, state: int) -> Tuple[complex, int]:
    ny = (x & z).bit_count()
    s = -1 if (state & z).bit_count() % 2 else 1
    return _I_POW[ny % 4] * s, state ^ x


def sector_matrix_fermionic(terms: Dict[FermionKey, complex], states: List[int]) -> Tuple[np.ndarray, float]:
    """Dense sector matrix by direct ladder action. Second value: max amplitude leaking out of the sector."""
    index = {s: i for i, s in enumerate(states)}
    H = np.zeros((len(states), len(states)), dtype=complex)
    leak: Dict[Tuple[int, int], complex] = defaultdict(complex)
    for key, c in terms.items():
        for j, s in enumerate(states):
            sign, t = apply_fermionic(key, s)
            if sign == 0:
                continue
            i = index.get(t)
            if i is None:
                leak[(t, j)] += sign * c
            else:
                H[i, j] += sign * c
    return H, max((abs(v) for v in leak.values()), default=0.0)


def sector_matrix_pauli(terms: Dict[PauliKey, complex], states: List[int]) -> Tuple[np.ndarray, float]:
    index = {s: i for i, s in enumerate(states)}
    H = np.zeros((len(states), len(states)), dtype=complex)
    leak: Dict[Tuple[int, int], complex] = defaultdict(complex)
    for (x, z), c in terms.items():
        for j, s in enumerate(states):
            ph, t = apply_pauli(x, z, s)
            i = index.get(t)
            if i is None:
                leak[(t, j)] += ph * c
            else:
                H[i, j] += ph * c
    return H, max((abs(v) for v in leak.values()), default=0.0)
