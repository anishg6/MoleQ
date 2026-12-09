/**
 * Geometry for drawing and editing lattices in the 3D view: block corners and edges, the cell range a placement
 * drag lays out, how far a face handle may be dragged, the cell under the brush, and ray picking of atoms.
 * Pure functions on kernel lattice entities (no lattice generators, no three.js), so the main bundle can use them.
 * Positions are in Å in the molecular frame; cell indices follow the kernel (atom (i, j, k, s) sits at
 * origin + (i + f₁)a₁ + (j + f₂)a₂ + (k + f₃)a₃).
 */
import {
  MAX_CELL_INDEX, addCells, blockCells, cellBounds, cellCount, extendCells, fractionalOf, latticePoint, pruneSiteEdits, removeCells,
  translateLattice, type CellRun, type LatticeEntity, type Vec3,
} from '@moleq/kernel';
import type { CellRange, LatticeGesture } from '../../app/store';

type Int3 = [number, number, number];
type Cell = readonly [Vec3, Vec3, Vec3];

/** Corners (Å) of the bounding block of the included cells. */
export function latticeCorners(l: Pick<LatticeEntity, 'cell' | 'origin' | 'cells'>): Vec3[] {
  const b = cellBounds(l.cells);
  if (!b) return [l.origin];
  const out: Vec3[] = [];
  for (const u of [b.min[0], b.max[0] + 1]) for (const v of [b.min[1], b.max[1] + 1]) for (const w of [b.min[2], b.max[2] + 1]) out.push(latticePoint(l, [u, v, w]));
  return out;
}

/** Cells of the bounding block along each axis. */
export function blockExtent(cells: readonly CellRun[]): Int3 {
  const b = cellBounds(cells);
  return b ? [b.max[0] - b.min[0] + 1, b.max[1] - b.min[1] + 1, b.max[2] - b.min[2] + 1] : [0, 0, 0];
}

/** Lines of cells along an axis (each grows by one cell per step of a face drag). */
export function linesAlong(cells: readonly CellRun[], axis: 0 | 1 | 2): number {
  if (axis === 0) return new Set(cells.map((r) => `${r[2]},${r[3]}`)).size;
  const lines = new Set<string>();
  for (const [i0, i1, j, k] of cells) for (let i = i0; i < i1; i++) lines.add(axis === 1 ? `${i},${k}` : `${i},${j}`);
  return lines.size;
}

/**
 * Range of a face drag in cells: at least one layer stays (−(extent − 1)), and the lattice may grow only while all
 * lattices together stay within `atomBudget` atoms (`otherAtoms`: atoms of the other lattices).
 */
export function extendLimits(l: LatticeEntity, axis: 0 | 1 | 2, side: 1 | -1, atomBudget: number, otherAtoms: number): { lo: number; hi: number } {
  const b = cellBounds(l.cells);
  if (!b) return { lo: 0, hi: 0 };
  const extent = b.max[axis] - b.min[axis] + 1;
  const room = Math.floor((atomBudget - otherAtoms + l.vacancies.length) / l.sites.length) - cellCount(l.cells);
  const perStep = Math.max(1, linesAlong(l.cells, axis));
  const toIndexLimit = side === 1 ? MAX_CELL_INDEX - b.max[axis] : MAX_CELL_INDEX + b.min[axis];
  return { lo: -(extent - 1), hi: Math.max(0, Math.min(Math.floor(room / perStep), toIndexLimit)) };
}

/**
 * Periodic axes that a drag on the horizontal (xy) placement plane lays out: axes whose cell vector has a clear
 * in-plane component, at most two, not parallel in the plane.
 */
export function dragAxes(cell: Cell, periodic: readonly [boolean, boolean, boolean]): (0 | 1 | 2)[] {
  const flat = ([0, 1, 2] as const).filter((i) => periodic[i] && Math.hypot(cell[i][0], cell[i][1]) > 0.2 * Math.hypot(...cell[i]));
  if (flat.length < 2) return [...flat];
  for (let m = 0; m < flat.length; m++) for (let n = m + 1; n < flat.length; n++) {
    const a = cell[flat[m]!], b = cell[flat[n]!];
    if (Math.abs(a[0] * b[1] - a[1] * b[0]) > 1e-3 * Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1])) return [flat[m]!, flat[n]!];
  }
  return [flat[0]!];
}

/**
 * Cells a placement drag covers. The press point is the corner of cell (0, 0, 0); the drag vector `d` (Å, in the
 * placement plane) is written in the in-plane cell vectors, and every cell between the press point and the pointer
 * is included (the pointer's cell too). Other axes keep the template's first block.
 */
export function placementRange(cell: Cell, periodic: readonly [boolean, boolean, boolean], block: readonly [number, number, number], d: Vec3): CellRange {
  const min: Int3 = [0, 0, 0];
  const max: Int3 = [block[0] - 1, block[1] - 1, block[2] - 1];
  const axes = dragAxes(cell, periodic);
  const set = (i: 0 | 1 | 2, u: number) => {
    const lo = Math.max(-MAX_CELL_INDEX, Math.min(0, Math.floor(u)));
    const hi = Math.min(MAX_CELL_INDEX, Math.max(0, Math.ceil(u) - 1));
    min[i] = lo; max[i] = hi;
  };
  if (axes.length === 2) {
    const a = cell[axes[0]!], b = cell[axes[1]!];
    const det = a[0] * b[1] - b[0] * a[1];
    set(axes[0]!, (d[0] * b[1] - b[0] * d[1]) / det);
    set(axes[1]!, (a[0] * d[1] - d[0] * a[1]) / det);
  } else if (axes.length === 1) {
    const a = cell[axes[0]!];
    set(axes[0]!, (d[0] * a[0] + d[1] * a[1]) / (a[0] * a[0] + a[1] * a[1]));
  }
  return { min, max };
}

export const rangeCells = (r: CellRange): CellRun[] => blockCells(r.min, r.max);
export const rangeCount = (r: CellRange): number => (r.max[0] - r.min[0] + 1) * (r.max[1] - r.min[1] + 1) * (r.max[2] - r.min[2] + 1);

/** The lattice as a gesture in progress would leave it (the document itself is unchanged until pointer-up). */
export function gestureLattice(l: LatticeEntity, g: LatticeGesture | null): LatticeEntity {
  if (!g || g.kind === 'place' || g.latticeId !== l.id) return l;
  if (g.kind === 'move') return translateLattice(l, g.delta);
  if (g.kind === 'extend') return g.n ? pruneSiteEdits({ ...l, cells: extendCells(l.cells, g.axis, g.side, g.n) }) : l;
  if (!g.cells.length) return l;
  const cells = g.mode === 'add' ? addCells(l.cells, g.cells) : removeCells(l.cells, g.cells);
  return pruneSiteEdits({ ...l, cells });
}

/** Centre (Å) of a face of the bounding block, on the side `side` of axis `axis`. */
export function faceCentre(l: Pick<LatticeEntity, 'cell' | 'origin' | 'cells'>, axis: 0 | 1 | 2, side: 1 | -1): Vec3 {
  const b = cellBounds(l.cells);
  if (!b) return l.origin;
  const u: [number, number, number] = [(b.min[0] + b.max[0] + 1) / 2, (b.min[1] + b.max[1] + 1) / 2, (b.min[2] + b.max[2] + 1) / 2];
  u[axis] = side === 1 ? b.max[axis] + 1 : b.min[axis];
  return latticePoint(l, u);
}

/** Where the drag handle of a face sits: just outside the face centre, along the axis. */
export function handlePosition(l: Pick<LatticeEntity, 'cell' | 'origin' | 'cells'>, axis: 0 | 1 | 2, side: 1 | -1): Vec3 {
  const c = faceCentre(l, axis, side);
  const a = l.cell[axis];
  const len = Math.hypot(...a);
  const gap = Math.min(1.2, 0.35 * len) / len;
  return [c[0] + side * gap * a[0], c[1] + side * gap * a[1], c[2] + side * gap * a[2]];
}

/* ------------------------------------------------------------------ edges */

/** One axis that is drawn flat (2D lattices: the cell outline lies in the mid-plane of the layer). */
function flatAxis(periodic: readonly [boolean, boolean, boolean]): 0 | 1 | 2 | null {
  const open = ([0, 1, 2] as const).filter((i) => !periodic[i]);
  return open.length === 1 ? open[0]! : null;
}

function pushBox(out: number[], cell: Cell, lo: readonly [number, number, number], hi: readonly [number, number, number], flat: 0 | 1 | 2 | null): void {
  const p = (u: number, v: number, w: number): Vec3 => [
    u * cell[0][0] + v * cell[1][0] + w * cell[2][0], u * cell[0][1] + v * cell[1][1] + w * cell[2][1], u * cell[0][2] + v * cell[1][2] + w * cell[2][2],
  ];
  const seg = (a: Vec3, b: Vec3) => out.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  const corner = (bits: number): Vec3 => {
    const u = [0, 1, 2].map((ax) => (ax === flat ? (lo[ax]! + hi[ax]!) / 2 : bits & (1 << ax) ? hi[ax]! : lo[ax]!)) as [number, number, number];
    return p(u[0], u[1], u[2]);
  };
  for (let bits = 0; bits < 8; bits++) for (let ax = 0; ax < 3; ax++) {
    if (bits & (1 << ax) || ax === flat) continue;
    if (flat !== null && bits & (1 << flat)) continue;
    seg(corner(bits), corner(bits | (1 << ax)));
  }
}

/** Edges of the bounding block (segment end points, xyz, relative to the lattice origin). */
export function blockEdges(l: Pick<LatticeEntity, 'cell' | 'cells' | 'periodic'>): Float32Array {
  const b = cellBounds(l.cells);
  if (!b) return new Float32Array(0);
  const out: number[] = [];
  pushBox(out, l.cell, b.min, [b.max[0] + 1, b.max[1] + 1, b.max[2] + 1], flatAxis(l.periodic));
  return new Float32Array(out);
}

/** Edges of every included cell (relative to the lattice origin), or null when there are more than `maxCells`. */
export function cellEdges(l: Pick<LatticeEntity, 'cell' | 'cells' | 'periodic'>, maxCells: number): Float32Array | null {
  if (cellCount(l.cells) > maxCells) return null;
  const out: number[] = [];
  const flat = flatAxis(l.periodic);
  for (const [i0, i1, j, k] of l.cells) for (let i = i0; i < i1; i++) pushBox(out, l.cell, [i, j, k], [i + 1, j + 1, k + 1], flat);
  return new Float32Array(out);
}

/** Edges of one cell (relative to the lattice origin; flat for 2D lattices): the brush cursor. */
export function cellBoxEdges(l: Pick<LatticeEntity, 'cell' | 'periodic'>, c: readonly [number, number, number]): Float32Array {
  const out: number[] = [];
  pushBox(out, l.cell, c, [c[0] + 1, c[1] + 1, c[2] + 1], flatAxis(l.periodic));
  return new Float32Array(out);
}

/* ---------------------------------------------------------------- picking */

export interface Ray { readonly origin: Vec3; readonly dir: Vec3 }

/**
 * Nearest atom whose sphere (radius `radiusOf(n)`, Å) the ray enters: its index and distance along the ray.
 * Positions are xyz triples relative to `offset`. O(n): one pass per click, never per pointer move.
 */
export function pickAtom(ray: Ray, positions: Float64Array, count: number, radiusOf: (n: number) => number, offset: Vec3): { index: number; t: number } | null {
  const [ox, oy, oz] = ray.origin, [dx, dy, dz] = ray.dir;
  let best: { index: number; t: number } | null = null;
  for (let n = 0; n < count; n++) {
    const px = positions[3 * n]! + offset[0] - ox, py = positions[3 * n + 1]! + offset[1] - oy, pz = positions[3 * n + 2]! + offset[2] - oz;
    const t = px * dx + py * dy + pz * dz;
    if (t < 0) continue;
    const d2 = px * px + py * py + pz * pz - t * t;
    const r = radiusOf(n);
    if (d2 > r * r) continue;
    const enter = t - Math.sqrt(r * r - d2);
    if (!best || enter < best.t) best = { index: n, t: enter };
  }
  return best;
}

/* ------------------------------------------------------------------ brush */

/**
 * Plane the brush paints on: spanned by the first two periodic axes, through the middle of layer `layer` along the
 * third axis (3D lattices) or of the cell (2D lattices). A lattice with one periodic axis is painted on the plane
 * that contains that axis and faces the camera (`viewDir`).
 */
export function paintPlane(l: Pick<LatticeEntity, 'cell' | 'origin' | 'periodic' | 'cells'>, layer: number, viewDir: Vec3): { point: Vec3; normal: Vec3 } | null {
  const per = ([0, 1, 2] as const).filter((i) => l.periodic[i]);
  const b = cellBounds(l.cells);
  if (!per.length || !b) return null;
  const mid: [number, number, number] = [(b.min[0] + b.max[0] + 1) / 2, (b.min[1] + b.max[1] + 1) / 2, (b.min[2] + b.max[2] + 1) / 2];
  if (per.length >= 2) {
    const [i, j] = per as [0 | 1 | 2, 0 | 1 | 2];
    const k = (3 - i - j) as 0 | 1 | 2;
    const a = l.cell[i], c = l.cell[j];
    const n: Vec3 = [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
    const len = Math.hypot(...n);
    mid[k] = (l.periodic[k] ? layer : 0) + 0.5;
    return { point: latticePoint(l, mid), normal: [n[0] / len, n[1] / len, n[2] / len] };
  }
  const a = l.cell[per[0]!];
  const al = Math.hypot(...a);
  const u: Vec3 = [a[0] / al, a[1] / al, a[2] / al];
  const dot = viewDir[0] * u[0] + viewDir[1] * u[1] + viewDir[2] * u[2];
  const n: Vec3 = [viewDir[0] - dot * u[0], viewDir[1] - dot * u[1], viewDir[2] - dot * u[2]];
  const nl = Math.hypot(...n);
  if (nl < 1e-6) return null; // looking straight along the axis
  return { point: latticePoint(l, mid), normal: [n[0] / nl, n[1] / nl, n[2] / nl] };
}

/** Intersection of a ray with a plane, or null when parallel or behind the camera. */
export function rayPlane(ray: Ray, plane: { point: Vec3; normal: Vec3 }): Vec3 | null {
  const [nx, ny, nz] = plane.normal;
  const den = ray.dir[0] * nx + ray.dir[1] * ny + ray.dir[2] * nz;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((plane.point[0] - ray.origin[0]) * nx + (plane.point[1] - ray.origin[1]) * ny + (plane.point[2] - ray.origin[2]) * nz) / den;
  if (t < 0) return null;
  return [ray.origin[0] + t * ray.dir[0], ray.origin[1] + t * ray.dir[1], ray.origin[2] + t * ray.dir[2]];
}

/** Cell (i, j, k) that contains a point; index 0 along non-periodic axes, `layer` along a painted 3D lattice's third axis. */
export function cellAtPoint(l: Pick<LatticeEntity, 'cell' | 'origin' | 'periodic'>, p: Vec3, layer: number): Int3 {
  const f = fractionalOf(l, p);
  const per = ([0, 1, 2] as const).filter((i) => l.periodic[i]);
  const out = [0, 1, 2].map((i) => (l.periodic[i] ? Math.floor(f[i]!) : 0)) as Int3;
  if (per.length === 3) out[2] = layer;
  return out.map((x) => Math.max(-MAX_CELL_INDEX, Math.min(MAX_CELL_INDEX, x))) as Int3;
}

/** Cells on the straight path from cell a to cell b (both included), so a fast brush stroke leaves no gaps. */
export function cellsBetween(a: readonly [number, number, number], b: readonly [number, number, number]): Int3[] {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const steps = Math.max(Math.abs(d[0]!), Math.abs(d[1]!), Math.abs(d[2]!));
  const out: Int3[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = steps ? s / steps : 0;
    const c: Int3 = [Math.round(a[0] + d[0]! * t), Math.round(a[1] + d[1]! * t), Math.round(a[2] + d[2]! * t)];
    const last = out[out.length - 1];
    if (!last || last[0] !== c[0] || last[1] !== c[1] || last[2] !== c[2]) out.push(c);
  }
  return out;
}

/** Subscript digits for axis labels (a₁, a₂, a₃). */
export const AXIS_NAME = ['a₁', 'a₂', 'a₃'] as const;
