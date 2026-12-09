"""orbitals.samples: random points distributed as |ψ_i(r)|², for a point-cloud picture of a molecular orbital.

Algorithm (seeded and reproducible):
1. Cover the nuclei ± SAMPLING_PADDING_ANGSTROM with a uniform grid of cubic cells of edge h, centered on the
   nuclear bounding box, and evaluate ψ_i(r) = Σ_μ C_μi φ_μ(r) at every cell center.
2. Give each cell the probability p_c = ψ(c)² / Σ_c' ψ(c')² (midpoint rule) and draw `count` cells by
   inverse-CDF sampling with numpy.random.Generator(PCG64(seed)).
3. Place each point uniformly at random inside its cell, which removes grid artifacts from the picture, and
   evaluate ψ exactly at the point to report its phase (sign).

The points follow the per-cell piecewise-constant approximation of |ψ|² restricted to the box. The response
reports ∫_box |ψ|² dV ≈ Σ_c ψ(c)² h³ as a diagnostic: it is close to 1 when the box holds the orbital and h
resolves it. Sample moments reproduce the analytic ⟨r⟩ and ⟨r²⟩ (+ h²/4 from the in-cell jitter) within
sampling error; see tests/test_sampling.py. Positions in Å, ψ in bohr^-3/2.
"""
from __future__ import annotations

from typing import Any, Dict, Tuple

import numpy as np
import pyscf
from pyscf.data.nist import BOHR

from ..artifacts.store import Store
from ..config import ADAPTER_VERSION, MAX_FIELD_POINTS
from ..errors import ApiError
from .field import orbital_index
from .rhf import load_scf

SAMPLING_PADDING_ANGSTROM = 3.5
MIN_SAMPLES, MAX_SAMPLES = 100, 100_000
MIN_SPACING, MAX_SPACING = 0.05, 0.5
MAX_SEED = 2**31 - 1
METHOD = ("Inverse-CDF sampling of |psi|^2 over cubic grid cells (midpoint rule), then a uniformly random position "
          "inside each drawn cell; phase is the sign of psi evaluated at the sample point.")


def sampling_grid(nuclei_angstrom: np.ndarray, requested: float) -> Tuple[float, np.ndarray, np.ndarray]:
    """(spacing, shape, origin) of the cell grid: the smallest spacing ≥ `requested` that keeps the number of cells
    within MAX_FIELD_POINTS. `origin` is the corner of the first cell; the grid is centered on the nuclei."""
    lo = nuclei_angstrom.min(0) - SAMPLING_PADDING_ANGSTROM
    hi = nuclei_angstrom.max(0) + SAMPLING_PADDING_ANGSTROM
    h = float(requested)
    while True:
        shape = np.maximum(np.ceil((hi - lo) / h - 1e-9).astype(int), 1)
        n = int(np.prod(shape))
        if n <= MAX_FIELD_POINTS:
            break
        h *= (n / MAX_FIELD_POINTS) ** (1 / 3) * 1.001
        if h > MAX_SPACING:
            raise ApiError("RESOURCE_LIMIT", f"The molecule is too large to sample on a grid of at most {MAX_FIELD_POINTS} cells.", 413)
    origin = (lo + hi) / 2 - shape * h / 2
    return h, shape, origin


def _cell_centers(flat: np.ndarray, shape: np.ndarray, origin: np.ndarray, h: float) -> np.ndarray:
    return origin + h * (np.stack(np.unravel_index(flat, tuple(shape)), axis=1) + 0.5)


def _psi(mol, coeff: np.ndarray, pts_angstrom: np.ndarray) -> np.ndarray:
    return mol.eval_gto("GTOval_sph", pts_angstrom / BOHR) @ coeff


def orbital_samples(store: Store, scf_id: str, orbital_id: str, count: int, seed: int, spacing: float) -> Dict[str, Any]:
    rec, mol, C = load_scf(store, scf_id)
    idx = orbital_index(rec, scf_id, orbital_id)
    if not (MIN_SAMPLES <= count <= MAX_SAMPLES):
        raise ApiError("INVALID_REQUEST", f"count must be between {MIN_SAMPLES} and {MAX_SAMPLES}.", field_path="count")
    if not (0 <= seed <= MAX_SEED):
        raise ApiError("INVALID_REQUEST", f"seed must be between 0 and {MAX_SEED}.", field_path="seed")
    if not (MIN_SPACING <= spacing <= MAX_SPACING):
        raise ApiError("INVALID_REQUEST", f"Grid spacing must be between {MIN_SPACING} and {MAX_SPACING} Å.", field_path="spacing")
    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]], dtype=float)
    h, shape, origin = sampling_grid(nuclei, spacing)
    coeff = C[:, idx]
    n_cells = int(np.prod(shape))
    # AO values for one chunk stay below ~160 MB whatever the basis size.
    chunk = int(min(200_000, max(10_000, 20_000_000 // max(mol.nao_nr(), 1))))
    weight = np.empty(n_cells)
    for s in range(0, n_cells, chunk):
        flat = np.arange(s, min(s + chunk, n_cells))
        weight[flat] = _psi(mol, coeff, _cell_centers(flat, shape, origin, h)) ** 2
    total = float(weight.sum())
    if not np.isfinite(total) or total <= 0:
        raise ApiError("ENGINE_ERROR", "The orbital vanishes on the sampling grid.", 500)
    cdf = np.cumsum(weight)
    cdf /= cdf[-1]
    rng = np.random.Generator(np.random.PCG64(seed))
    cells = np.minimum(np.searchsorted(cdf, rng.random(count), side="right"), n_cells - 1)
    points = _cell_centers(cells, shape, origin, h) + h * (rng.random((count, 3)) - 0.5)
    phase = np.where(_psi(mol, coeff, points) >= 0, 1, -1)
    orb = rec["orbitals"][idx]
    return {
        "schemaVersion": 1, "kind": "orbital-samples",
        "scfResultId": scf_id, "orbitalId": orbital_id, "spatialIndex": idx, "energy": orb["energy"], "occupation": orb["occupation"],
        "count": count, "seed": seed, "geometryUnit": "angstrom",
        "points": np.round(points, 4).ravel().tolist(),
        "phase": phase.astype(int).tolist(),
        "grid": {"origin": origin.tolist(), "spacing": h, "requestedSpacing": spacing, "shape": shape.tolist(),
                 "padding": SAMPLING_PADDING_ANGSTROM, "unit": "angstrom"},
        "probabilityInBox": total * (h / BOHR) ** 3,
        "method": METHOD,
        "provenance": {"engine": "PySCF", "engineVersion": pyscf.__version__, "numpy": np.__version__,
                       "rng": "numpy.random.Generator(PCG64)", "adapterVersion": ADAPTER_VERSION},
        "note": "Each point is a random draw from |psi|^2, so the density of points shows where the electron is likely to be found. "
                "Orbital phase (sign) is arbitrary; colors distinguish psi > 0 and psi < 0 only.",
    }
