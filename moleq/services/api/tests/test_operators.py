"""Operator algebra against independent dense-matrix oracles (explicit Kronecker products)."""
from functools import reduce
import itertools

import numpy as np
import pytest

from app.hamiltonian.operators import (ANNIHILATE, CREATE, adjoint_key, apply_fermionic, canonicalize, jordan_wigner,
                                       pauli_factors, pauli_mul, sector_matrix_fermionic, sector_matrix_pauli, sector_states)

P = {"I": np.eye(2), "X": np.array([[0, 1], [1, 0]], complex), "Y": np.array([[0, -1j], [1j, 0]]), "Z": np.diag([1.0, -1.0])}


def dense_pauli(x, z, n):
    labels = dict(pauli_factors(x, z, n))
    return reduce(np.kron, [P[labels.get(q, "I")] for q in reversed(range(n))])


def dense_ladder(mode, action, n):
    """Independent JW-free construction: act on occupation basis with explicit fermionic sign."""
    M = np.zeros((2 ** n, 2 ** n))
    for b in range(2 ** n):
        occ = (b >> mode) & 1
        if (action == CREATE) == bool(occ):
            continue
        sign = (-1) ** bin(b & ((1 << mode) - 1)).count("1")
        M[b ^ (1 << mode), b] = sign
    return M


def dense_from_pauli(terms, n):
    return sum(c * dense_pauli(x, z, n) for (x, z), c in terms.items())


def test_pauli_multiplication_table_against_matrices():
    n = 3
    for x1, z1, x2, z2 in itertools.product(range(8), repeat=4):
        e, x, z = pauli_mul(x1, z1, x2, z2)
        lhs = dense_pauli(x1, z1, n) @ dense_pauli(x2, z2, n)
        rhs = (1j ** e) * dense_pauli(x, z, n)
        assert np.allclose(lhs, rhs)


@pytest.mark.parametrize("mode", range(4))
@pytest.mark.parametrize("action", [CREATE, ANNIHILATE])
def test_jw_single_ladder_matches_fermionic_matrix(mode, action):
    n = 4
    jw = dense_from_pauli(jordan_wigner({((mode, action),): 1.0}), n)
    assert np.allclose(jw, dense_ladder(mode, action, n))


def test_jw_number_operator_and_anticommutation():
    n = 3
    num = jordan_wigner({((1, CREATE), (1, ANNIHILATE)): 1.0})
    assert set(num) == {(0, 0), (0, 2)}  # (I - Z1)/2
    assert np.isclose(num[(0, 0)], 0.5) and np.isclose(num[(0, 2)], -0.5)
    a = [dense_from_pauli(jordan_wigner({((j, ANNIHILATE),): 1.0}), n) for j in range(n)]
    for i in range(n):
        for j in range(n):
            anti = a[i] @ a[j].conj().T + a[j].conj().T @ a[i]
            assert np.allclose(anti, np.eye(2 ** n) * (i == j))


def test_canonicalization_signs_and_vanishing():
    s, k = canonicalize([(3, CREATE), (1, CREATE), (0, ANNIHILATE), (2, ANNIHILATE)])
    assert k == ((1, CREATE), (3, CREATE), (2, ANNIHILATE), (0, ANNIHILATE)) and s == 1
    s, k = canonicalize([(1, CREATE), (3, CREATE), (0, ANNIHILATE), (2, ANNIHILATE)])
    assert s == -1
    assert canonicalize([(1, CREATE), (1, CREATE), (0, ANNIHILATE), (2, ANNIHILATE)]) == (0, None)
    with pytest.raises(ValueError):
        canonicalize([(0, ANNIHILATE), (1, CREATE)])
    # canonical form equals the original operator as a matrix
    n = 4
    orig = dense_ladder(3, CREATE, n) @ dense_ladder(1, CREATE, n) @ dense_ladder(0, ANNIHILATE, n) @ dense_ladder(2, ANNIHILATE, n)
    s, k = canonicalize([(3, CREATE), (1, CREATE), (0, ANNIHILATE), (2, ANNIHILATE)])
    canon = s * reduce(np.matmul, [dense_ladder(m, a, n) for m, a in k])
    assert np.allclose(orig, canon)


def test_adjoint_key():
    s, k = adjoint_key(((0, CREATE), (3, CREATE), (2, ANNIHILATE), (1, ANNIHILATE)))
    assert k == ((1, CREATE), (2, CREATE), (3, ANNIHILATE), (0, ANNIHILATE))


def test_sector_action_matches_dense_matrices():
    rng = np.random.default_rng(7)
    n = 4
    terms = {}
    for _ in range(12):
        cre = sorted(rng.choice(n, 2, replace=False))
        ann = sorted(rng.choice(n, 2, replace=False), reverse=True)
        terms[tuple((int(m), CREATE) for m in cre) + tuple((int(m), ANNIHILATE) for m in ann)] = complex(rng.normal())
    states = sector_states(n, 1, 1)
    Hf, _ = sector_matrix_fermionic(terms, states)
    Hp, _ = sector_matrix_pauli(jordan_wigner(terms), states)
    dense = dense_from_pauli(jordan_wigner(terms), n)[np.ix_(states, states)]
    assert np.allclose(Hf, dense) and np.allclose(Hp, dense)
    assert apply_fermionic(((0, ANNIHILATE),), 0) == (0, 0)
