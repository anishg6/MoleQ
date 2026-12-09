/**
 * Crystal-lattice design entities (docs/scientific-data-model.md, ADR 0005).
 *
 * A lattice is parametric: three cell vectors, a basis of sites in fractional coordinates, the set of included
 * cells, vacancies and substitutions. Its atoms are generated from these deterministically and are never stored
 * one by one. Lattices are a design aid: they are not part of calculation snapshots, and the app blocks RHF while
 * a document holds any (a finite patch of a crystal is not an isolated molecule).
 *
 * Units: Å. Cell vectors and the origin are in the molecular frame, so the cell vectors carry the orientation.
 * Atom (i, j, k, s) sits at origin + (i + f₁)·a₁ + (j + f₂)·a₂ + (k + f₃)·a₃ for site s with fractional f.
 */
import { applyMat3, cross, dot, norm, sub, type Mat3 } from './geometry.js';
import type { Provenance, Vec3 } from './model.js';

export type LatticeId = string;

export interface LatticeSite {
  /** Atomic number, 1–118. */
  readonly z: number;
  /** Fractional coordinates in units of the cell vectors (any finite value; templates use [0, 1)). */
  readonly f: Vec3;
  /** Optional label, e.g. a crystallographic site ("Ti1") or a layer ("top"); at most 32 characters. */
  readonly label?: string;
}

/** Cells (i, j, k) with i0 ≤ i < i1: one run of included cells along a₁. */
export type CellRun = readonly [i0: number, i1: number, j: number, k: number];

/** How a lattice was made: template, generator version and parameters (traceability; regeneration). */
export interface LatticeTemplateRef {
  readonly id: string;
  readonly generator: string;
  readonly params: Readonly<Record<string, number | string | boolean>>;
}

export interface LatticeEntity {
  readonly id: LatticeId;
  readonly name: string;
  /** Cell vectors a₁, a₂, a₃ (Å, molecular frame). */
  readonly cell: readonly [Vec3, Vec3, Vec3];
  /** Axes along which the pattern repeats and can be extended. Along a non-periodic axis only cell index 0 exists. */
  readonly periodic: readonly [boolean, boolean, boolean];
  /** Position (Å) of the corner of cell (0, 0, 0). */
  readonly origin: Vec3;
  readonly sites: readonly LatticeSite[];
  /** Included cells: canonical runs (sorted by k, j, i0; no overlapping or touching runs on a row). */
  readonly cells: readonly CellRun[];
  /** Removed atoms as sorted site keys "i,j,k:s" (see siteKey). */
  readonly vacancies: readonly string[];
  /** Atoms with another element: site key → atomic number. */
  readonly substitutions: Readonly<Record<string, number>>;
  /** Sticks are drawn between atoms closer than this (Å); 0 draws none. A drawing aid, never chemistry. */
  readonly bondCutoff: number;
  readonly template: LatticeTemplateRef;
  readonly provenance: Provenance;
}

export const MAX_LATTICES = 64;
/** Sites in one cell (a twisted-bilayer supercell near 0.5° has about 60 000). */
export const MAX_LATTICE_SITES = 60_000;
/** Generated atoms of all lattices in one document: a limit for drawing and memory, not a physical one. */
export const MAX_LATTICE_ATOMS = 150_000;
export const MAX_CELL_INDEX = 10_000;
export const MAX_CELL_RUNS = 100_000;
export const MAX_BOND_CUTOFF = 10;
/** Shortest and longest accepted cell vector (Å) and smallest cell volume (Å³). */
export const CELL_LENGTH_RANGE = [0.05, 20_000] as const;
export const MIN_CELL_VOLUME = 1e-3;
/** Pairs closer than this (Å) are coincident atoms, never drawn as a stick. */
export const COINCIDENT_DISTANCE = 0.1;

export function latticesOf(doc: { readonly lattices?: readonly LatticeEntity[] | undefined }): readonly LatticeEntity[] {
  return doc.lattices ?? [];
}

/* ------------------------------------------------------------------ cells */

const OFFSET = 16_384;
const BASE = 32_768;
/** Integer key of cell (i, j, k); keys sort by k, then j, then i. Requires |index| ≤ MAX_CELL_INDEX. */
export function cellKey(i: number, j: number, k: number): number {
  return ((k + OFFSET) * BASE + (j + OFFSET)) * BASE + (i + OFFSET);
}
export function cellOfKey(key: number): [number, number, number] {
  const i = (key % BASE) - OFFSET;
  const rest = Math.floor(key / BASE);
  return [i, (rest % BASE) - OFFSET, Math.floor(rest / BASE) - OFFSET];
}

export function cellCount(cells: readonly CellRun[]): number {
  let n = 0;
  for (const r of cells) n += r[1] - r[0];
  return n;
}

function cellKeys(cells: readonly CellRun[]): number[] {
  const out: number[] = [];
  for (const [i0, i1, j, k] of cells) for (let i = i0; i < i1; i++) out.push(cellKey(i, j, k));
  return out;
}

/** Canonical runs from cell keys (any order, duplicates allowed). */
export function runsFromKeys(keys: Iterable<number>): CellRun[] {
  const sorted = [...new Set(keys)].sort((a, b) => a - b);
  const out: [number, number, number, number][] = [];
  for (const key of sorted) {
    const [i, j, k] = cellOfKey(key);
    const last = out[out.length - 1];
    if (last && last[2] === j && last[3] === k && last[1] === i) last[1] = i + 1;
    else out.push([i, i + 1, j, k]);
  }
  return out;
}

/** Sort and merge runs into canonical form. */
export function normalizeCells(cells: readonly CellRun[]): CellRun[] {
  return runsFromKeys(cellKeys(cells));
}

/** All cells of the block min..max (inclusive bounds). */
export function blockCells(min: readonly [number, number, number], max: readonly [number, number, number]): CellRun[] {
  const out: CellRun[] = [];
  const [i0, j0, k0] = [Math.min(min[0], max[0]), Math.min(min[1], max[1]), Math.min(min[2], max[2])];
  const [i1, j1, k1] = [Math.max(min[0], max[0]), Math.max(min[1], max[1]), Math.max(min[2], max[2])];
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) out.push([i0, i1 + 1, j, k]);
  return out;
}

export interface CellBounds { readonly min: [number, number, number]; readonly max: [number, number, number] }
/** Inclusive index bounds of the included cells, or null when there are none. */
export function cellBounds(cells: readonly CellRun[]): CellBounds | null {
  if (cells.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const [i0, i1, j, k] of cells) {
    min[0] = Math.min(min[0], i0); max[0] = Math.max(max[0], i1 - 1);
    min[1] = Math.min(min[1], j); max[1] = Math.max(max[1], j);
    min[2] = Math.min(min[2], k); max[2] = Math.max(max[2], k);
  }
  return { min, max };
}

export function hasCell(cells: readonly CellRun[], i: number, j: number, k: number): boolean {
  return cells.some((r) => r[2] === j && r[3] === k && i >= r[0] && i < r[1]);
}

export function addCells(cells: readonly CellRun[], add: readonly (readonly [number, number, number])[]): CellRun[] {
  return runsFromKeys([...cellKeys(cells), ...add.map(([i, j, k]) => cellKey(i, j, k))]);
}

export function removeCells(cells: readonly CellRun[], remove: readonly (readonly [number, number, number])[]): CellRun[] {
  const drop = new Set(remove.map(([i, j, k]) => cellKey(i, j, k)));
  return runsFromKeys(cellKeys(cells).filter((key) => !drop.has(key)));
}

/**
 * Extend (n > 0) or shrink (n < 0) the cells along one axis at one side, like dragging a face: every line of cells
 * along that axis gains n cells beyond its outermost cell, or loses its |n| outermost cells. A block grows or
 * shrinks by |n| layers; a line that loses all its cells disappears.
 */
export function extendCells(cells: readonly CellRun[], axis: 0 | 1 | 2, side: 1 | -1, n: number): CellRun[] {
  if (!Number.isInteger(n) || n === 0) return normalizeCells(cells);
  const lines = new Map<string, number[]>();
  for (const key of cellKeys(cells)) {
    const c = cellOfKey(key);
    const lineId = axis === 0 ? `${c[1]},${c[2]}` : axis === 1 ? `${c[0]},${c[2]}` : `${c[0]},${c[1]}`;
    const list = lines.get(lineId);
    if (list) list.push(c[axis]); else lines.set(lineId, [c[axis]]);
  }
  const out: number[] = [];
  for (const [lineId, idx] of lines) {
    const [p, q] = lineId.split(',').map(Number) as [number, number];
    const at = (t: number) => (axis === 0 ? cellKey(t, p, q) : axis === 1 ? cellKey(p, t, q) : cellKey(p, q, t));
    let end = idx[0]!;
    for (const t of idx) if (side === 1 ? t > end : t < end) end = t;
    if (n > 0) {
      for (const t of idx) out.push(at(t));
      for (let s = 1; s <= n; s++) out.push(at(end + side * s));
    } else {
      // Keep cells more than |n| layers inside the outer end of this line.
      for (const t of idx) if (side === 1 ? t <= end + n : t >= end - n) out.push(at(t));
    }
  }
  return runsFromKeys(out);
}

/* -------------------------------------------------------------- site keys */

export function siteKey(i: number, j: number, k: number, s: number): string {
  return `${i},${j},${k}:${s}`;
}
const SITE_KEY = /^(-?\d{1,5}),(-?\d{1,5}),(-?\d{1,5}):(\d{1,6})$/;
export function parseSiteKey(key: string): { i: number; j: number; k: number; s: number } | null {
  const m = SITE_KEY.exec(key);
  return m ? { i: Number(m[1]), j: Number(m[2]), k: Number(m[3]), s: Number(m[4]) } : null;
}

/** Drop vacancy and substitution records whose cell is no longer included or whose site no longer exists. */
export function pruneSiteEdits(l: LatticeEntity): LatticeEntity {
  const included = new Set(cellKeys(l.cells));
  const live = (key: string) => {
    const p = parseSiteKey(key);
    return !!p && p.s < l.sites.length && included.has(cellKey(p.i, p.j, p.k));
  };
  const vacancies = l.vacancies.filter(live);
  const substitutions = Object.fromEntries(Object.entries(l.substitutions).filter(([key]) => live(key) && !vacancies.includes(key)));
  if (vacancies.length === l.vacancies.length && Object.keys(substitutions).length === Object.keys(l.substitutions).length) return l;
  return { ...l, vacancies, substitutions };
}

/* -------------------------------------------------------------- geometry */

export function cellVolume(cell: readonly [Vec3, Vec3, Vec3]): number {
  return dot(cell[0], cross(cell[1], cell[2]));
}

/** Molecular-frame position (Å) of fractional coordinates u (cell offset included) of a lattice. */
export function latticePoint(l: Pick<LatticeEntity, 'cell' | 'origin'>, u: Vec3): Vec3 {
  const [a, b, c] = l.cell;
  return [
    l.origin[0] + u[0] * a[0] + u[1] * b[0] + u[2] * c[0],
    l.origin[1] + u[0] * a[1] + u[1] * b[1] + u[2] * c[1],
    l.origin[2] + u[0] * a[2] + u[1] * b[2] + u[2] * c[2],
  ];
}

/** Fractional coordinates (cell offset included) of a molecular-frame point. */
export function fractionalOf(l: Pick<LatticeEntity, 'cell' | 'origin'>, p: Vec3): Vec3 {
  const [a, b, c] = l.cell;
  const v = sub(p, l.origin);
  const vol = cellVolume(l.cell);
  return [dot(v, cross(b, c)) / vol, dot(v, cross(c, a)) / vol, dot(v, cross(a, b)) / vol];
}

/** Center (Å) of the bounding block of the included cells (non-periodic axes: the cell's middle). */
export function latticeCenter(l: LatticeEntity): Vec3 {
  const b = cellBounds(l.cells);
  if (!b) return l.origin;
  return latticePoint(l, [(b.min[0] + b.max[0] + 1) / 2, (b.min[1] + b.max[1] + 1) / 2, (b.min[2] + b.max[2] + 1) / 2]);
}

export function translateLattice(l: LatticeEntity, d: Vec3): LatticeEntity {
  return { ...l, origin: [l.origin[0] + d[0], l.origin[1] + d[1], l.origin[2] + d[2]] };
}

/** Rotate the lattice rigidly about a pivot: cell vectors and origin turn together, fractional sites are kept. */
export function rotateLattice(l: LatticeEntity, m: Mat3, pivot: Vec3): LatticeEntity {
  const o = applyMat3(m, sub(l.origin, pivot));
  return {
    ...l,
    origin: [pivot[0] + o[0], pivot[1] + o[1], pivot[2] + o[2]],
    cell: [applyMat3(m, l.cell[0]), applyMat3(m, l.cell[1]), applyMat3(m, l.cell[2])],
  };
}

/* ------------------------------------------------------------- expansion */

export interface LatticeAtoms {
  readonly count: number;
  /** x, y, z per atom (Å, molecular frame). */
  readonly positions: Float64Array;
  readonly atomicNumbers: Uint16Array;
  /** i, j, k per atom. */
  readonly cells: Int32Array;
  readonly sites: Uint32Array;
}

/** Atoms of a lattice in a fixed order: runs in canonical order, cells along each run, sites in basis order. */
export function expandLattice(l: LatticeEntity): LatticeAtoms {
  const ns = l.sites.length;
  const vac = new Set(l.vacancies);
  const subs = new Map(Object.entries(l.substitutions));
  // Cells that carry a vacancy or substitution; other cells need no per-atom key lookups.
  const edited = new Set<string>();
  for (const key of [...vac, ...subs.keys()]) edited.add(key.slice(0, key.indexOf(':')));
  const capacity = cellCount(l.cells) * ns;
  const positions = new Float64Array(capacity * 3);
  const atomicNumbers = new Uint16Array(capacity);
  const cellIdx = new Int32Array(capacity * 3);
  const siteIdx = new Uint32Array(capacity);
  const [a, b, c] = l.cell;
  const off = new Float64Array(ns * 3);
  l.sites.forEach((s, n) => {
    const p = latticePoint({ cell: l.cell, origin: l.origin }, s.f);
    off[3 * n] = p[0]; off[3 * n + 1] = p[1]; off[3 * n + 2] = p[2];
  });
  let n = 0;
  for (const [i0, i1, j, k] of l.cells) {
    for (let i = i0; i < i1; i++) {
      const cx = i * a[0] + j * b[0] + k * c[0], cy = i * a[1] + j * b[1] + k * c[1], cz = i * a[2] + j * b[2] + k * c[2];
      const hasEdits = edited.size > 0 && edited.has(`${i},${j},${k}`);
      for (let s = 0; s < ns; s++) {
        let z = l.sites[s]!.z;
        if (hasEdits) {
          const key = siteKey(i, j, k, s);
          if (vac.has(key)) continue;
          z = subs.get(key) ?? z;
        }
        positions[3 * n] = cx + off[3 * s]!; positions[3 * n + 1] = cy + off[3 * s + 1]!; positions[3 * n + 2] = cz + off[3 * s + 2]!;
        atomicNumbers[n] = z;
        cellIdx[3 * n] = i; cellIdx[3 * n + 1] = j; cellIdx[3 * n + 2] = k;
        siteIdx[n] = s;
        n++;
      }
    }
  }
  return { count: n, positions: positions.subarray(0, 3 * n), atomicNumbers: atomicNumbers.subarray(0, n), cells: cellIdx.subarray(0, 3 * n), sites: siteIdx.subarray(0, n) };
}

/** Number of atoms a lattice generates (vacancies are kept pruned, so each one removes exactly one atom). */
export function latticeAtomCount(l: Pick<LatticeEntity, 'cells' | 'sites' | 'vacancies'>): number {
  return cellCount(l.cells) * l.sites.length - l.vacancies.length;
}

export function documentLatticeAtomCount(doc: { readonly lattices?: readonly LatticeEntity[] | undefined }): number {
  return latticesOf(doc).reduce((n, l) => n + latticeAtomCount(l), 0);
}

/**
 * Display sticks: pairs of atoms closer than `cutoff` (and farther apart than COINCIDENT_DISTANCE), found with a
 * uniform cell list in O(n). At most `maxPairs` pairs are returned; `truncated` says whether some were left out.
 */
export function displayBonds(positions: Float64Array, count: number, cutoff: number, maxPairs = 1_000_000): { pairs: Uint32Array; truncated: boolean } {
  if (!(cutoff > COINCIDENT_DISTANCE) || count < 2) return { pairs: new Uint32Array(0), truncated: false };
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let n = 0; n < count; n++) {
    const x = positions[3 * n]!, y = positions[3 * n + 1]!, z = positions[3 * n + 2]!;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  // Bins at least as large as the cutoff; larger when the extent would overflow exact integer keys.
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const bin = Math.max(cutoff, extent / 100_000);
  const nx = Math.floor((maxX - minX) / bin) + 1, ny = Math.floor((maxY - minY) / bin) + 1;
  const bins = new Map<number, number[]>();
  const bx = new Int32Array(count), by = new Int32Array(count), bz = new Int32Array(count);
  for (let n = 0; n < count; n++) {
    bx[n] = Math.floor((positions[3 * n]! - minX) / bin);
    by[n] = Math.floor((positions[3 * n + 1]! - minY) / bin);
    bz[n] = Math.floor((positions[3 * n + 2]! - minZ) / bin);
    const key = (bz[n]! * ny + by[n]!) * nx + bx[n]!;
    const list = bins.get(key);
    if (list) list.push(n); else bins.set(key, [n]);
  }
  const c2 = cutoff * cutoff, m2 = COINCIDENT_DISTANCE * COINCIDENT_DISTANCE;
  const out: number[] = [];
  let truncated = false;
  outer: for (let a = 0; a < count; a++) {
    const ax = positions[3 * a]!, ay = positions[3 * a + 1]!, az = positions[3 * a + 2]!;
    for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = bx[a]! + dx, y = by[a]! + dy;
      if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
      const list = bins.get(((bz[a]! + dz) * ny + y) * nx + x);
      if (!list) continue;
      for (const b of list) {
        if (b <= a) continue;
        const ex = positions[3 * b]! - ax, ey = positions[3 * b + 1]! - ay, ez = positions[3 * b + 2]! - az;
        const d2 = ex * ex + ey * ey + ez * ez;
        if (d2 < c2 && d2 > m2) {
          if (out.length >= 2 * maxPairs) { truncated = true; break outer; }
          out.push(a, b);
        }
      }
    }
  }
  return { pairs: Uint32Array.from(out), truncated };
}

/* ------------------------------------------------------------- validation */

const ID = /^[A-Za-z0-9_.-]{1,64}$/;
const finiteVec = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Problems that make a lattice entity invalid (empty when it is valid). Cells must already be canonical. */
export function latticeProblems(l: LatticeEntity): string[] {
  const out: string[] = [];
  const where = `Lattice ${l.id}`;
  if (!ID.test(l.id)) out.push(`Invalid lattice ID "${l.id}".`);
  if (typeof l.name !== 'string' || !l.name.trim() || l.name.length > 200) out.push(`${where}: name must be 1–200 characters.`);
  if (!Array.isArray(l.cell) || l.cell.length !== 3 || !l.cell.every(finiteVec)) out.push(`${where}: cell must be three finite vectors.`);
  else {
    for (const v of l.cell) {
      const len = norm(v);
      if (len < CELL_LENGTH_RANGE[0] || len > CELL_LENGTH_RANGE[1]) out.push(`${where}: cell vector length ${len.toFixed(4)} Å is outside ${CELL_LENGTH_RANGE[0]}–${CELL_LENGTH_RANGE[1]} Å.`);
    }
    if (Math.abs(cellVolume(l.cell)) < MIN_CELL_VOLUME) out.push(`${where}: cell vectors are (nearly) coplanar.`);
  }
  if (!Array.isArray(l.periodic) || l.periodic.length !== 3 || !l.periodic.every((p) => typeof p === 'boolean')) out.push(`${where}: periodic must be three booleans.`);
  if (!finiteVec(l.origin) || l.origin.some((x) => Math.abs(x) > 1e5)) out.push(`${where}: origin must be finite and within 100 000 Å.`);
  if (!Array.isArray(l.sites as unknown) || l.sites.length < 1 || l.sites.length > MAX_LATTICE_SITES) out.push(`${where}: 1–${MAX_LATTICE_SITES} sites required.`);
  else l.sites.forEach((s: LatticeSite, n: number) => {
    if (!Number.isInteger(s.z) || s.z < 1 || s.z > 118) out.push(`${where}: site ${n} has invalid atomic number ${s.z}.`);
    if (!finiteVec(s.f) || s.f.some((x) => Math.abs(x) > 1000)) out.push(`${where}: site ${n} has invalid fractional coordinates.`);
    if (s.label !== undefined && (typeof s.label !== 'string' || s.label.length > 32)) out.push(`${where}: site ${n} label is longer than 32 characters.`);
  });
  if (out.length) return out;
  if (!Array.isArray(l.cells as unknown) || l.cells.length < 1 || l.cells.length > MAX_CELL_RUNS) out.push(`${where}: 1–${MAX_CELL_RUNS} cell runs required.`);
  else {
    for (const r of l.cells) {
      if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isInteger) || r[0] >= r[1]) { out.push(`${where}: invalid cell run.`); break; }
      if ([r[0], r[1] - 1, r[2], r[3]].some((x) => Math.abs(x) > MAX_CELL_INDEX)) { out.push(`${where}: cell index beyond ±${MAX_CELL_INDEX}.`); break; }
      if ((!l.periodic[0] && (r[0] !== 0 || r[1] !== 1)) || (!l.periodic[1] && r[2] !== 0) || (!l.periodic[2] && r[3] !== 0)) {
        out.push(`${where}: cells repeat along a non-periodic axis.`); break;
      }
    }
    if (!out.length) {
      const canonical = normalizeCells(l.cells);
      if (canonical.length !== l.cells.length || canonical.some((r, n) => r.some((x, m) => x !== l.cells[n]![m]))) out.push(`${where}: cell runs are not canonical.`);
    }
  }
  if (!(typeof l.bondCutoff === 'number' && Number.isFinite(l.bondCutoff) && l.bondCutoff >= 0 && l.bondCutoff <= MAX_BOND_CUTOFF)) out.push(`${where}: stick cutoff must be 0–${MAX_BOND_CUTOFF} Å.`);
  if (out.length) return out;
  const included = new Set(cellKeys(l.cells));
  const liveKey = (key: string) => {
    const p = parseSiteKey(key);
    return !!p && p.s < l.sites.length && included.has(cellKey(p.i, p.j, p.k));
  };
  const seen = new Set<string>();
  for (const key of l.vacancies) {
    if (typeof key !== 'string' || !liveKey(key)) { out.push(`${where}: vacancy "${String(key)}" does not name an included atom.`); break; }
    if (seen.has(key)) { out.push(`${where}: duplicate vacancy ${key}.`); break; }
    seen.add(key);
  }
  for (const [key, z] of Object.entries(l.substitutions)) {
    if (!liveKey(key)) { out.push(`${where}: substitution "${key}" does not name an included atom.`); break; }
    if (seen.has(key)) { out.push(`${where}: atom ${key} is both removed and substituted.`); break; }
    if (!Number.isInteger(z) || z < 1 || z > 118) { out.push(`${where}: substitution ${key} has invalid atomic number ${z}.`); break; }
  }
  if (latticeAtomCount(l) > MAX_LATTICE_ATOMS) out.push(`${where}: ${latticeAtomCount(l)} atoms exceeds the limit of ${MAX_LATTICE_ATOMS}.`);
  return out;
}
