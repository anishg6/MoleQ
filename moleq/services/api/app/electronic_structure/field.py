"""Real-space orbital evaluation ψ(r) = Σ_μ c_μ φ_μ(r) on Cartesian grids in the snapshot frame, isovalues that
enclose a chosen fraction of |ψ|², and isosurface extraction (marching cubes) at ±isovalue.

Grids are in Å; ψ is in bohr^(-3/2); cell volumes are converted to bohr³ for probabilities. The sign of ψ is
phase-convention dependent. Grid points are treated as cell midpoints (midpoint rule), so ∫|ψ|² over the box is
Σ ψ² h³. Compact (core) orbitals are under-resolved on display grids; `isovalue_for_fraction_refined` detects that
from the box integral and repeats the analysis on a fine local grid."""
from __future__ import annotations

from typing import Any, Dict, Optional, Tuple

import numpy as np
from pyscf.data.nist import BOHR
from skimage.measure import marching_cubes

from ..artifacts.store import Store
from ..config import MAX_FIELD_POINTS
from ..errors import ApiError
from .rhf import load_scf

PADDING_ANGSTROM = 3.0
MIN_ENCLOSED_FRACTION = 0.5
MAX_ENCLOSED_FRACTION = 0.95
# ∫|ψ|² on a grid further than this from 1 means the grid misses sharp (core) features, which can push the sum
# either way: refine before trusting an isovalue. (The 3 Å padding keeps box truncation far below this.)
NORM_TOLERANCE = 0.01
REFINED_MIN_SPACING = 0.02
REFINED_MAX_POINTS = 1_500_000
_CHUNK = 100_000


def evaluate_orbital(mol, C: np.ndarray, index: int, points_angstrom: np.ndarray) -> np.ndarray:
    ao = mol.eval_gto("GTOval_sph", points_angstrom / BOHR)
    return ao @ C[:, index]


def orbital_index(rec: Dict[str, Any], scf_id: str, orbital_id: str) -> int:
    """Spatial index of an orbital ID of the form '<scf id>/mo<i>' belonging to this SCF result."""
    prefix = f"{scf_id}/mo"
    if not orbital_id.startswith(prefix) or not orbital_id[len(prefix):].isdigit():
        raise ApiError("INVALID_REQUEST", f"Orbital {orbital_id} does not belong to {scf_id}.", field_path="orbitalId")
    idx = int(orbital_id[len(prefix):])
    if idx >= rec["nMO"]:
        raise ApiError("INVALID_REQUEST", f"Unknown orbital {orbital_id}.", field_path="orbitalId")
    return idx


def box_grid(points_angstrom: np.ndarray, padding: float, spacing: float) -> Tuple[np.ndarray, np.ndarray]:
    """(origin, shape) of a point grid covering the points ± padding (Å)."""
    lo = points_angstrom.min(0) - padding
    hi = points_angstrom.max(0) + padding
    shape = np.ceil((hi - lo) / spacing - 1e-9).astype(int) + 1
    return lo, shape


def grid_points(lo: np.ndarray, shape: np.ndarray, spacing: float) -> np.ndarray:
    axes = [lo[k] + spacing * np.arange(shape[k]) for k in range(3)]
    g = np.meshgrid(*axes, indexing="ij")
    return np.stack([a.ravel() for a in g], axis=1)


def evaluate_vectors(mol, vectors: np.ndarray, lo: np.ndarray, shape: np.ndarray, spacing: float) -> np.ndarray:
    """ψ_k on the grid for every column k of `vectors` (AO coefficients): array [k, nx, ny, nz] (float64)."""
    pts = grid_points(lo, shape, spacing)
    out = np.empty((vectors.shape[1], len(pts)))
    for s in range(0, len(pts), _CHUNK):
        out[:, s:s + _CHUNK] = (mol.eval_gto("GTOval_sph", pts[s:s + _CHUNK] / BOHR) @ vectors).T
    return out.reshape((vectors.shape[1], *[int(n) for n in shape]))


def isovalue_for_fraction(psi: np.ndarray, spacing: float, fraction: float) -> Tuple[float, float, float]:
    """Smallest c such that the region |ψ| ≥ c holds at least `fraction` of the (unit-normalized) probability.

    Returns (c, achieved fraction F(c) on this grid, ∫|ψ|² over the grid). The orbital is normalized to 1, so the
    target is absolute, not relative to the box integral; the box must hold at least `fraction`."""
    a = np.abs(psi).ravel()
    dv = (spacing / BOHR) ** 3
    w = a * a * dv
    total = float(w.sum())
    if not np.isfinite(total) or float(a.max()) <= 0.0:
        raise ApiError("ENGINE_ERROR", "The orbital evaluated to zero or non-finite values on the grid.", 500, recoverable=False)
    if total < fraction:
        raise ApiError("RESOURCE_LIMIT", f"The grid holds only {total:.3f} of the orbital's probability, less than the requested {fraction:.2f}.", 413)
    amax = float(a.max())
    floor = amax * 1e-7
    nb = 4096
    t = np.log(np.maximum(a, floor) / floor) / np.log(amax / floor)
    idx = np.minimum((t * nb).astype(np.int64), nb - 1)
    hist = np.bincount(idx, weights=w, minlength=nb)
    cum = np.cumsum(hist[::-1])  # probability in the top 1, 2, … bins
    j = min(int(np.searchsorted(cum, fraction)), nb - 1)
    b = nb - 1 - j  # bin in which F(c) crosses `fraction`
    above = float(cum[j - 1]) if j > 0 else 0.0
    vals = np.sort(a[idx == b])[::-1]
    k = int(np.searchsorted(above + np.cumsum(vals * vals * dv), fraction))
    c = float(vals[min(k, len(vals) - 1)])
    achieved = float(w[a >= c].sum())
    return c, achieved, total


def surface_mesh(field: np.ndarray, level: float, lo: np.ndarray, spacing: float) -> Dict[str, Any]:
    """Closed triangle mesh of {field ≥ level}: vertices (Å), outward unit normals, faces wound counter-clockwise
    seen from outside (front faces for WebGL). The region is cropped and padded so surfaces never stay open."""
    mask = field >= level
    if not mask.any():
        return {"vertices": [], "normals": [], "faces": []}
    nz = np.argwhere(mask)
    a0 = np.maximum(nz.min(0) - 1, 0)
    a1 = np.minimum(nz.max(0) + 2, np.array(field.shape))
    sub = field[a0[0]:a1[0], a0[1]:a1[1], a0[2]:a1[2]]
    sub = np.pad(sub, 1, constant_values=min(float(field.min()), level - 1.0))
    verts, faces, normals, _ = marching_cubes(sub, level=level, spacing=(spacing, spacing, spacing))
    verts = verts + lo + (a0 - 1) * spacing
    faces = faces[:, [0, 2, 1]]  # skimage winds inward; flip so the outside is the front face
    return {"vertices": np.round(verts, 3).ravel().tolist(), "normals": np.round(normals, 3).ravel().tolist(),
            "faces": faces.astype(int).ravel().tolist()}


def isosurfaces_for_fraction(mol, vector: np.ndarray, field: np.ndarray, lo: np.ndarray, spacing: float,
                             fraction: float) -> Dict[str, Any]:
    """± isosurfaces of one orbital at the isovalue enclosing `fraction` of |ψ|².

    The display grid is used when it resolves the orbital (|∫|ψ|² − 1| ≤ tolerance). Otherwise (compact core
    orbitals) the isovalue and mesh come from a fine grid around the region where |ψ| is large."""
    c, achieved, total = isovalue_for_fraction(field, spacing, fraction)
    out: Dict[str, Any] = {"spacing": spacing, "refined": False}
    if abs(total - 1.0) > NORM_TOLERANCE:
        # The region |ψ| ≥ c lies well inside {|ψ| ≥ 0.1 c} even when the coarse c is off by tens of percent.
        nz = np.argwhere(np.abs(field) >= 0.1 * c)
        f_lo = lo + (nz.min(0) - 2) * spacing
        f_hi = lo + (nz.max(0) + 2) * spacing
        vol = float(np.prod(f_hi - f_lo))
        h = max(REFINED_MIN_SPACING, (vol / REFINED_MAX_POINTS) ** (1 / 3))
        if h < spacing:
            shape = np.ceil((f_hi - f_lo) / h - 1e-9).astype(int) + 1
            fine = evaluate_vectors(mol, vector[:, None], f_lo, shape, h)[0]
            if float((fine ** 2).sum() * (h / BOHR) ** 3) >= fraction:
                c, achieved, total = isovalue_for_fraction(fine, h, fraction)
                field, lo, spacing = fine, f_lo, h
                out.update({"spacing": h, "refined": True})
    out.update({
        "isovalue": c, "enclosedFraction": achieved, "probabilityInBox": total,
        "positive": surface_mesh(field, c, lo, spacing), "negative": surface_mesh(-field, c, lo, spacing),
    })
    if out["refined"]:
        out["probabilityInBox"] = total  # of the fine box, which holds the region the surface encloses
    return out


def orbital_isosurface(store: Store, scf_id: str, orbital_id: str, isovalue: Optional[float], spacing: float,
                       enclosed_fraction: Optional[float] = None) -> Dict[str, Any]:
    rec, mol, C = load_scf(store, scf_id)
    idx = orbital_index(rec, scf_id, orbital_id)
    if (isovalue is None) == (enclosed_fraction is None):
        raise ApiError("INVALID_REQUEST", "Give either an isovalue or an enclosed fraction.", field_path="isovalue")
    if isovalue is not None and not (0.005 <= isovalue <= 0.5):
        raise ApiError("INVALID_REQUEST", "Isovalue must be between 0.005 and 0.5 bohr^-3/2.", field_path="isovalue")
    if enclosed_fraction is not None and not (MIN_ENCLOSED_FRACTION <= enclosed_fraction <= MAX_ENCLOSED_FRACTION):
        raise ApiError("INVALID_REQUEST", f"Enclosed fraction must be between {MIN_ENCLOSED_FRACTION} and {MAX_ENCLOSED_FRACTION}.", field_path="enclosedFraction")
    if not (0.08 <= spacing <= 0.5):
        raise ApiError("INVALID_REQUEST", "Grid spacing must be between 0.08 and 0.5 Å.", field_path="spacing")
    pos = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]], dtype=float)
    lo, shape = box_grid(pos, PADDING_ANGSTROM, spacing)
    if int(np.prod(shape)) > MAX_FIELD_POINTS:
        raise ApiError("RESOURCE_LIMIT", f"Grid of {int(np.prod(shape))} points exceeds {MAX_FIELD_POINTS}; increase the spacing.", 413)
    psi = evaluate_vectors(mol, C[:, [idx]], lo, shape, spacing)[0]
    # Normalization diagnostic: ∫|ψ|² dV over the box (should be close to 1).
    norm = float((psi ** 2).sum() * (spacing / BOHR) ** 3)
    orb = rec["orbitals"][idx]
    base = {
        "scfResultId": scf_id, "orbitalId": orbital_id, "spatialIndex": idx, "energy": orb["energy"], "occupation": orb["occupation"],
        "isovalueUnit": "bohr^-3/2", "geometryUnit": "angstrom",
        "grid": {"origin": lo.tolist(), "spacing": spacing, "shape": shape.tolist(), "unit": "angstrom"},
        "normInBox": norm,
        "note": "Orbital phase (sign) is arbitrary; colors distinguish ψ > 0 and ψ < 0 only.",
    }
    if enclosed_fraction is not None:
        s = isosurfaces_for_fraction(mol, C[:, idx], psi, lo, spacing, enclosed_fraction)
        return {**base, "isovalue": s["isovalue"], "isovalueMethod": "enclosed-fraction", "enclosedFraction": enclosed_fraction,
                "enclosedFractionAchieved": s["enclosedFraction"], "refined": s["refined"], "meshSpacing": s["spacing"],
                "positive": s["positive"], "negative": s["negative"]}
    a = np.abs(psi).ravel()
    achieved = float((a[a >= isovalue] ** 2).sum() * (spacing / BOHR) ** 3)
    return {**base, "isovalue": isovalue, "isovalueMethod": "fixed", "enclosedFraction": None, "enclosedFractionAchieved": achieved,
            "refined": False, "meshSpacing": spacing,
            "positive": surface_mesh(psi, isovalue, lo, spacing), "negative": surface_mesh(-psi, isovalue, lo, spacing)}
