"""Volume heatmaps of orbital densities for the Orbitals view.

orbitals.heatmap: |ψ_i|² of every localized occupied orbital (localized.py) on one grid, summed per type into four
channels (σ, π, lone pair, core), plus each orbital's own volume, the type composition of every canonical orbital and
probability diagnostics. orbitals.density: |ψ|² of one canonical orbital, split by the sign of ψ.

Quantity and units: |ψ|² in bohr⁻³ (each RHF orbital holds two electrons, so the electron density is twice the sum
of the four channels). Positions in Å in the snapshot frame. Values are sampled at grid points (no cell averaging),
so the nuclear cusps of compact core orbitals are not resolved at display spacings: their probabilities on the grid
are reported and flagged.

Encoding (log10-uint8): byte 0 means below 10^log10Min; b = 1…255 means
log10 |ψ|² = log10Min + (b − 1) / 254 · (log10Max − log10Min), rounded to the nearest step (2 % of a decade);
values above 10^log10Max are stored as 255. Volumes are x-fastest (index = i + nx·(j + ny·k)) and base64 encoded;
multi-channel volumes interleave their channels per voxel.

Probabilities: for each level in `levels`, the probability of |ψ|² ≥ level (decoded values, as drawn), from the
midpoint rule Σ|ψ|²·h³ over the grid.
"""
from __future__ import annotations

import base64
import threading
from collections import OrderedDict
from typing import Any, Dict, List, Tuple

import numpy as np
import pyscf
from pyscf.data.nist import BOHR

from ..artifacts.store import Store
from ..config import ADAPTER_VERSION
from ..errors import ApiError
from .field import PADDING_ANGSTROM, box_grid, orbital_index
from .localized import (METHOD, OCCUPIED_TYPES, TYPE_SYMBOL, VIRTUAL_TYPES, canonical_composition, classify, localize,
                        localize_virtual)
from .rhf import load_scf

HEATMAP_VERSION = "moleq-heatmap-1"
LOG10_MIN, LOG10_MAX = -4.0, 1.0
LEVELS = [round(LOG10_MIN + 0.125 * k, 3) for k in range(21)]  # 10^-4 … 10^-1.5 bohr^-3
CHANNELS = ("sigma", "pi", "lone-pair", "core")
MIN_SPACING, MAX_SPACING = 0.1, 0.4
MAX_COARSE_SPACING = 0.5
MAX_VOXELS = 1_000_000
MAX_AXIS = 256
MAX_VALUES = 64_000_000  # voxels × orbitals kept as bytes while the volumes are built
CHUNK = 16_384
NORM_TOLERANCE = 0.02
ENCODING = {
    "kind": "log10-uint8", "log10Min": LOG10_MIN, "log10Max": LOG10_MAX, "layout": "x-fastest", "transport": "base64",
    "description": "0: below 10^log10Min; b = 1…255: log10 |psi|^2 = log10Min + (b - 1)/254 * (log10Max - log10Min)",
}
NOTE = ("Each channel sums |ψ|² over the localized orbitals of one type (bohr⁻³); the electron density is twice the sum of "
        "all channels. Types come from an analysis of intrinsic bond orbitals, a unitary rotation of the occupied RHF "
        "orbitals. Values are sampled at grid points, so nuclear cusps are not resolved.")

_cache: "OrderedDict[Tuple[str, float], Dict[str, Any]]" = OrderedDict()
_cache_lock = threading.Lock()
CACHE_SIZE = 4


def encode(values: np.ndarray) -> np.ndarray:
    """log10-uint8 code of non-negative values (see the module docstring)."""
    out = np.zeros(values.shape, dtype=np.uint8)
    keep = values >= 10.0 ** LOG10_MIN
    t = (np.log10(values[keep]) - LOG10_MIN) / (LOG10_MAX - LOG10_MIN)
    out[keep] = 1 + np.clip(np.rint(254.0 * t), 0, 254).astype(np.uint8)
    return out


def decode(codes: np.ndarray) -> np.ndarray:
    codes = np.asarray(codes)
    out = np.zeros(codes.shape, dtype=float)
    keep = codes > 0
    out[keep] = 10.0 ** (LOG10_MIN + (codes[keep].astype(float) - 1.0) / 254.0 * (LOG10_MAX - LOG10_MIN))
    return out


def level_code(log10_level: float) -> int:
    """Smallest code whose decoded value is ≥ 10^log10_level."""
    return int(1 + np.ceil(254.0 * (log10_level - LOG10_MIN) / (LOG10_MAX - LOG10_MIN) - 1e-9))


_LEVEL_CODES = [level_code(x) for x in LEVELS]


def heatmap_grid(nuclei: np.ndarray, spacing: float, n_values: int) -> Tuple[np.ndarray, np.ndarray, float]:
    """Origin, shape (x, y, z) and spacing of the display grid: the requested spacing, coarsened until the grid has at
    most MAX_VOXELS points, MAX_AXIS points per axis and MAX_VALUES points × orbitals."""
    h = spacing
    for _ in range(60):
        lo, shape = box_grid(nuclei, PADDING_ANGSTROM, h)
        n = int(np.prod(shape))
        f = max((n / MAX_VOXELS) ** (1 / 3), float(shape.max()) / MAX_AXIS, (n * max(n_values, 1) / MAX_VALUES) ** (1 / 3))
        if f <= 1.0:
            return lo, shape.astype(int), h
        h *= f * 1.01
        if h > MAX_COARSE_SPACING:
            break
    raise ApiError("RESOURCE_LIMIT", f"The molecule is too large for a heatmap grid with spacing ≤ {MAX_COARSE_SPACING} Å.", 413)


def _points(lo: np.ndarray, shape: np.ndarray, h: float, start: int, stop: int) -> np.ndarray:
    """Grid points start…stop−1 in x-fastest order, in Å."""
    k = np.arange(start, stop)
    nx, ny = int(shape[0]), int(shape[1])
    ijk = np.stack([k % nx, (k // nx) % ny, k // (nx * ny)], axis=1)
    return lo + h * ijk


def _b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a).tobytes()).decode("ascii")


def _crop(vol: np.ndarray) -> Tuple[List[int], List[int], np.ndarray]:
    """Smallest box holding the nonzero voxels of a [nz, ny, nx(, c)] volume: offset and shape in (x, y, z) order."""
    nonzero = vol.any(axis=-1) if vol.ndim == 4 else vol > 0
    if not nonzero.any():
        return [0, 0, 0], [0, 0, 0], vol[:0, :0, :0]
    z = np.nonzero(nonzero.any(axis=(1, 2)))[0]
    y = np.nonzero(nonzero.any(axis=(0, 2)))[0]
    x = np.nonzero(nonzero.any(axis=(0, 1)))[0]
    sub = vol[z[0]:z[-1] + 1, y[0]:y[-1] + 1, x[0]:x[-1] + 1]
    return [int(x[0]), int(y[0]), int(z[0])], [int(x[-1] - x[0] + 1), int(y[-1] - y[0] + 1), int(z[-1] - z[0] + 1)], sub


def _above(hist: np.ndarray) -> List[float]:
    """Probability with code ≥ each level code, from a 256-bin histogram of probability by code."""
    tail = np.cumsum(hist[::-1])[::-1]
    return [float(tail[c]) for c in _LEVEL_CODES]


def _grid_json(lo: np.ndarray, shape: np.ndarray, h: float, requested: float) -> Dict[str, Any]:
    return {"origin": lo.tolist(), "spacing": h, "requestedSpacing": requested, "shape": [int(n) for n in shape],
            "padding": PADDING_ANGSTROM, "unit": "angstrom", "pointLayout": "x-fastest"}


def _check_spacing(spacing: float) -> None:
    if not (MIN_SPACING <= spacing <= MAX_SPACING):
        raise ApiError("INVALID_REQUEST", f"Grid spacing must be between {MIN_SPACING} and {MAX_SPACING} Å.", field_path="spacing")


def orbital_heatmap(store: Store, scf_id: str, spacing: float) -> Dict[str, Any]:
    _check_spacing(spacing)
    key = (scf_id, round(float(spacing), 4))
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    out = _build_heatmap(store, scf_id, spacing)
    with _cache_lock:
        _cache[key] = out
        while len(_cache) > CACHE_SIZE:
            _cache.popitem(last=False)
    return out


def _build_heatmap(store: Store, scf_id: str, spacing: float) -> Dict[str, Any]:
    rec, mol, C = load_scf(store, scf_id)
    occ = np.array([o["occupation"] for o in rec["orbitals"]], dtype=float)
    eps = np.array([o["energy"] for o in rec["orbitals"]], dtype=float)
    atom_ids = [n["atomId"] for n in rec["snapshot"]["nuclei"]]
    loc = localize(mol, C, occ, eps)
    info = classify(mol, loc, atom_ids)
    virt = localize_virtual(mol, C, occ, loc)
    canonical, comp_residual = canonical_composition(mol, C, occ, loc, info, virt)

    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]], dtype=float)
    n_orb = loc.L.shape[1]
    lo, shape, h = heatmap_grid(nuclei, spacing, n_orb)
    nx, ny, nz = (int(v) for v in shape)
    n_vox = nx * ny * nz
    dv = (h / BOHR) ** 3
    channel_cols = [[i for i, o in enumerate(info) if o["type"] == t] for t in CHANNELS]
    codes = np.empty((n_orb, n_vox), dtype=np.uint8)
    volume = np.empty((n_vox, len(CHANNELS)), dtype=np.uint8)
    hist_orb = np.zeros(n_orb * 256)
    hist_ch = np.zeros(len(CHANNELS) * 256)
    orb_base = (np.arange(n_orb) * 256)[None, :]
    ch_base = (np.arange(len(CHANNELS)) * 256)[None, :]
    for s in range(0, n_vox, CHUNK):
        e = min(s + CHUNK, n_vox)
        ao = mol.eval_gto("GTOval_sph", _points(lo, shape, h, s, e) / BOHR)
        dens = (ao @ loc.L) ** 2  # [points, orbitals] |ψ|², bohr^-3
        cd = encode(dens)
        codes[:, s:e] = cd.T
        hist_orb += np.bincount((orb_base + cd).ravel(), weights=(dens * dv).ravel(), minlength=n_orb * 256)
        ch = np.stack([dens[:, cols].sum(axis=1) if cols else np.zeros(e - s) for cols in channel_cols], axis=1)
        cc = encode(ch)
        volume[s:e] = cc
        hist_ch += np.bincount((ch_base + cc).ravel(), weights=(ch * dv).ravel(), minlength=len(CHANNELS) * 256)
    hist_orb = hist_orb.reshape(n_orb, 256)
    hist_ch = hist_ch.reshape(len(CHANNELS), 256)

    main_offset, main_shape, main = _crop(volume.reshape(nz, ny, nx, len(CHANNELS)))
    orbitals = []
    poorly_resolved = []
    truncated = []
    for i, it in enumerate(info):
        offset, sub_shape, sub = _crop(codes[i].reshape(nz, ny, nx))
        in_box = float(hist_orb[i].sum())
        if abs(in_box - 1.0) > NORM_TOLERANCE:
            (poorly_resolved if it["type"] == "core" else truncated).append(it["label"])
        orbitals.append({
            "id": f"{scf_id}/ibo{i}", "index": i, **{k: v for k, v in it.items() if not k.startswith("_")},
            "symbol": TYPE_SYMBOL[it["type"]], "channel": CHANNELS.index(it["type"]),
            "volume": {"offset": offset, "shape": sub_shape, "data": _b64(sub)},
            "probabilityInBox": in_box, "probabilityAbove": _above(hist_orb[i]),
        })
    channels = []
    for k, t in enumerate(CHANNELS):
        count = len(channel_cols[k])
        channels.append({"type": t, "symbol": TYPE_SYMBOL[t], "count": count, "integral": float(hist_ch[k].sum()),
                         "probabilityAbove": [p / count if count else 0.0 for p in _above(hist_ch[k])]})

    warnings = list(loc.warnings)
    if loc.gradient > 1e-6:
        warnings.append(f"Localization gradient {loc.gradient:.1e} is above 1e-6: orbitals are close to, but not exactly at, the IBO optimum.")
    if loc.core_separation < 0.9:
        warnings.append(f"Core shells are only partly occupied (smallest singular value {loc.core_separation:.2f}); core and lone-pair types are approximate.")
    if truncated:
        warnings.append(f"{len(truncated)} orbital(s) are not fully resolved on this grid (|∫|ψ|² − 1| > {NORM_TOLERANCE}): {', '.join(truncated[:4])}.")
    if poorly_resolved:
        warnings.append(f"Core orbitals are narrower than the {h:.2f} Å grid: their heatmap shows sampled values, not their full peak.")
    if virt is None:
        warnings.append("The IAOs do not span the virtual space, so virtual orbitals are not typed.")
    virt_counts = {t: (sum(1 for x in virt.types if x == t) if virt else 0) for t in VIRTUAL_TYPES}
    return {
        "schemaVersion": 1, "kind": "orbital-heatmap", "scfResultId": scf_id,
        "quantity": "|psi|^2", "densityUnit": "bohr^-3", "geometryUnit": "angstrom",
        "encoding": ENCODING, "levels": LEVELS,
        "grid": _grid_json(lo, shape, h, spacing),
        "channels": channels,
        "volume": {"channels": list(CHANNELS), "offset": main_offset, "shape": main_shape, "data": _b64(main)},
        "nOccupied": n_orb,
        "counts": {t: sum(1 for o in info if o["type"] == t) for t in OCCUPIED_TYPES},
        "orbitals": orbitals,
        "canonical": [{"orbitalId": o["id"], "spatialIndex": j, "occupation": o["occupation"], "energy": o["energy"],
                       **canonical[j]} for j, o in enumerate(rec["orbitals"])],
        "virtualTypes": {"available": virt is not None, "counts": virt_counts,
                         "spanResidual": None if virt is None else virt.span_residual,
                         "localizationGradient": None if virt is None else virt.gradient},
        "method": METHOD,
        "diagnostics": {"densityResidual": loc.density_residual, "orthonormalityResidual": loc.orthonormality_residual,
                        "iaoSpanResidual": loc.span_residual, "localizationGradient": loc.gradient,
                        "coreSeparation": loc.core_separation, "compositionResidual": comp_residual, "warnings": warnings},
        "provenance": {"engine": "pyscf", "engineVersion": pyscf.__version__, "numpy": np.__version__,
                       "adapterVersion": ADAPTER_VERSION, "heatmapVersion": HEATMAP_VERSION},
        "note": NOTE,
    }


def orbital_density(store: Store, scf_id: str, orbital_id: str, spacing: float) -> Dict[str, Any]:
    """|ψ|² of one canonical orbital as a two-channel volume: ψ ≥ 0 and ψ < 0."""
    _check_spacing(spacing)
    rec, mol, C = load_scf(store, scf_id)
    idx = orbital_index(rec, scf_id, orbital_id)
    nuclei = np.array([n["cartPos"] for n in rec["snapshot"]["nuclei"]], dtype=float)
    lo, shape, h = heatmap_grid(nuclei, spacing, 1)
    nx, ny, nz = (int(v) for v in shape)
    n_vox = nx * ny * nz
    dv = (h / BOHR) ** 3
    vol = np.zeros((n_vox, 2), dtype=np.uint8)
    hist = np.zeros(256)
    for s in range(0, n_vox, CHUNK):
        e = min(s + CHUNK, n_vox)
        psi = mol.eval_gto("GTOval_sph", _points(lo, shape, h, s, e) / BOHR) @ C[:, idx]
        d = psi * psi
        cd = encode(d)
        vol[s:e, 0] = np.where(psi >= 0, cd, 0)
        vol[s:e, 1] = np.where(psi < 0, cd, 0)
        hist += np.bincount(cd, weights=d * dv, minlength=256)
    offset, sub_shape, sub = _crop(vol.reshape(nz, ny, nx, 2))
    in_box = float(hist.sum())
    orb = rec["orbitals"][idx]
    warnings = []
    if abs(in_box - 1.0) > NORM_TOLERANCE:
        warnings.append(f"∫|ψ|² on this grid is {in_box:.3f}: the orbital is narrower than the grid (core) or extends beyond the box.")
    return {
        "schemaVersion": 1, "kind": "orbital-density", "scfResultId": scf_id, "orbitalId": orbital_id, "spatialIndex": idx,
        "energy": orb["energy"], "occupation": orb["occupation"],
        "quantity": "|psi|^2", "densityUnit": "bohr^-3", "geometryUnit": "angstrom",
        "encoding": ENCODING, "levels": LEVELS,
        "grid": _grid_json(lo, shape, h, spacing),
        "volume": {"channels": ["psi-positive", "psi-negative"], "offset": offset, "shape": sub_shape, "data": _b64(sub)},
        "probabilityInBox": in_box, "probabilityAbove": _above(hist),
        "diagnostics": {"warnings": warnings},
        "provenance": {"engine": "pyscf", "engineVersion": pyscf.__version__, "numpy": np.__version__,
                       "adapterVersion": ADAPTER_VERSION, "heatmapVersion": HEATMAP_VERSION},
        "note": "The sign of ψ is a phase convention; the two channels separate ψ ≥ 0 and ψ < 0 regions of |ψ|².",
    }


def decode_volume(data: str, shape: List[int], channels: int = 1) -> np.ndarray:
    """Inverse of the transport encoding: [nz, ny, nx(, channels)] codes (used by tests and fixtures)."""
    a = np.frombuffer(base64.b64decode(data), dtype=np.uint8)
    nx, ny, nz = shape
    return a.reshape((nz, ny, nx, channels)) if channels > 1 else a.reshape((nz, ny, nx))
