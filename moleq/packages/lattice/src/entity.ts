/** Turning generated lattices into kernel LatticeEntity values (the document's source of truth). */
import {
  blockCells, normalizeCells, pruneSiteEdits, type CellRun, type LatticeEntity, type LatticeId, type Vec3,
} from '@moleq/kernel';
import type { GeneratedLattice, LatticeTemplate, Params } from './types.js';
import { det, type Cell } from './vec.js';

/** Version of the generators: stored with every lattice so a parameter set can be traced and regenerated. */
export const GENERATOR_VERSION = 'moleq-lattice/1';

export function firstBlock(g: Pick<GeneratedLattice, 'block'>): CellRun[] {
  return blockCells([0, 0, 0], [g.block[0] - 1, g.block[1] - 1, g.block[2] - 1]);
}

export function createLatticeEntity(args: {
  readonly id: LatticeId;
  readonly template: Pick<LatticeTemplate, 'id' | 'name'>;
  readonly params: Params;
  readonly generated: GeneratedLattice;
  readonly origin: Vec3;
  readonly cells?: readonly CellRun[];
  readonly name?: string;
}): LatticeEntity {
  const g = args.generated;
  return {
    id: args.id,
    name: (args.name ?? g.name).slice(0, 200),
    cell: g.cell,
    periodic: g.periodic,
    origin: args.origin,
    sites: g.sites,
    cells: normalizeCells(args.cells ?? firstBlock(g)),
    vacancies: [],
    substitutions: {},
    bondCutoff: g.bondCutoff,
    template: { id: args.template.id, generator: GENERATOR_VERSION, params: { ...args.params } },
    provenance: {
      origin: 'generated',
      software: 'MoleQ lattice generator',
      sourceVersion: GENERATOR_VERSION,
      source: g.source ?? `${args.template.name} (design values)`,
      ...(g.license ? { license: g.license } : {}),
    },
  };
}

/** 3×3 rotation (row-major) that turns the cell `from` into `to`, or null when they differ by more than a rotation. */
export function rotationBetweenCells(from: Cell, to: Cell): [number, number, number, number, number, number, number, number, number] | null {
  // Solve R·from_i = to_i for the three cell vectors: R = T·F⁻¹ with F, T having the vectors as columns.
  const d = det(from);
  if (Math.abs(d) < 1e-12) return null;
  const [a, b, c] = from;
  // Rows of F⁻¹ are the reciprocal vectors (b×c, c×a, a×b)/det.
  const rc = (u: Vec3, v: Vec3): Vec3 => [(u[1] * v[2] - u[2] * v[1]) / d, (u[2] * v[0] - u[0] * v[2]) / d, (u[0] * v[1] - u[1] * v[0]) / d];
  const inv = [rc(b, c), rc(c, a), rc(a, b)];
  const R = [0, 0, 0, 0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number, number, number, number];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    R[3 * i + j] = to[0][i]! * inv[0]![j]! + to[1][i]! * inv[1]![j]! + to[2][i]! * inv[2]![j]!;
  }
  // Orthonormal with determinant +1?
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const dotRows = R[3 * i]! * R[3 * j]! + R[3 * i + 1]! * R[3 * j + 1]! + R[3 * i + 2]! * R[3 * j + 2]!;
    if (Math.abs(dotRows - (i === j ? 1 : 0)) > 1e-6) return null;
  }
  return R;
}

const apply = (R: readonly number[], v: Vec3): Vec3 => [R[0]! * v[0] + R[1]! * v[1] + R[2]! * v[2], R[3]! * v[0] + R[4]! * v[1] + R[5]! * v[2], R[6]! * v[0] + R[7]! * v[1] + R[8]! * v[2]];

/**
 * A lattice regenerated with new parameters: same ID, origin and orientation (the rotation that turned the old generated
 * cell into the current one is applied to the new cell), cells kept where the axes still repeat, site edits pruned.
 * `previous` is the old template output (unrotated), used to recover the orientation.
 */
export function regenerateLattice(l: LatticeEntity, template: Pick<LatticeTemplate, 'id' | 'name'>, params: Params, generated: GeneratedLattice, previous: GeneratedLattice | null, keepName: boolean): LatticeEntity {
  const R = previous ? rotationBetweenCells(previous.cell, l.cell) : null;
  const cell: Cell = R ? [apply(R, generated.cell[0]), apply(R, generated.cell[1]), apply(R, generated.cell[2])] : generated.cell;
  const p = generated.periodic;
  let cells = l.cells
    .filter((r) => (p[1] || r[2] === 0) && (p[2] || r[3] === 0))
    .map((r): CellRun => (p[0] ? r : [0, 1, r[2], r[3]]));
  cells = normalizeCells(cells);
  if (!cells.length) cells = firstBlock(generated);
  const next = createLatticeEntity({ id: l.id, template, params, generated: { ...generated, cell }, origin: l.origin, cells, ...(keepName ? { name: l.name } : {}) });
  return pruneSiteEdits({ ...next, vacancies: l.vacancies, substitutions: l.substitutions });
}
