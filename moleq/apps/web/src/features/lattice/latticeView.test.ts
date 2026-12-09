import { blockCells, cellCount, type LatticeEntity, type Vec3 } from '@moleq/kernel';
import { describe, expect, it } from 'vitest';
import {
  blockEdges, cellAtPoint, cellEdges, cellsBetween, dragAxes, extendLimits, faceCentre, gestureLattice, latticeCorners, linesAlong,
  paintPlane, pickAtom, placementRange, rayPlane,
} from './latticeView';

const SQUARE: [Vec3, Vec3, Vec3] = [[2, 0, 0], [0, 3, 0], [0, 0, 5]];
const HEX: [Vec3, Vec3, Vec3] = [[1, 0, 0], [-0.5, Math.sqrt(3) / 2, 0], [0, 0, 4]];

function lattice(over: Partial<LatticeEntity> = {}): LatticeEntity {
  return {
    id: 'l1', name: 'Test', cell: SQUARE, periodic: [true, true, true], origin: [0, 0, 0],
    sites: [{ z: 6, f: [0, 0, 0] }, { z: 8, f: [0.5, 0.5, 0.5] }], cells: blockCells([0, 0, 0], [2, 1, 0]),
    vacancies: [], substitutions: {}, bondCutoff: 2, template: { id: 't', generator: 'g', params: {} },
    provenance: { origin: 'generated' }, ...over,
  };
}

describe('placement drag', () => {
  it('covers every cell from the press point to the pointer, along the in-plane axes', () => {
    expect(placementRange(SQUARE, [true, true, true], [2, 2, 2], [5, 4, 0])).toEqual({ min: [0, 0, 0], max: [2, 1, 1] });
    expect(placementRange(SQUARE, [true, true, true], [2, 2, 2], [-1, -0.1, 0])).toEqual({ min: [-1, -1, 0], max: [0, 0, 1] });
    // A click (no drag) lays out one cell in the plane; the third axis keeps the first block.
    expect(placementRange(SQUARE, [true, true, true], [4, 4, 3], [0, 0, 0])).toEqual({ min: [0, 0, 0], max: [0, 0, 2] });
    // Hexagonal axes at 120°: d = 2.5 a₁ + 1.5 a₂.
    const d: Vec3 = [2.5 * HEX[0][0] + 1.5 * HEX[1][0], 2.5 * HEX[0][1] + 1.5 * HEX[1][1], 0];
    expect(placementRange(HEX, [true, true, false], [1, 1, 1], d)).toEqual({ min: [0, 0, 0], max: [2, 1, 0] });
  });

  it('drags only periodic axes that lie in the placement plane', () => {
    expect(dragAxes(HEX, [true, true, false])).toEqual([0, 1]);
    expect(dragAxes([[10, 0, 0], [0, 10, 0], [0, 0, 2.46]], [false, false, true])).toEqual([]); // nanotube along z
    expect(dragAxes([[4.26, 0, 0], [0, 20, 0], [0, 0, 10]], [true, false, false])).toEqual([0]); // ribbon along x
  });
});

describe('face handles', () => {
  it('keep one layer and stay within the atom budget', () => {
    const l = lattice(); // 3 × 2 × 1 cells, 2 sites: 12 atoms
    expect(linesAlong(l.cells, 0)).toBe(2);
    expect(linesAlong(l.cells, 1)).toBe(3);
    expect(extendLimits(l, 0, 1, 1e6, 0).lo).toBe(-2);
    // 30 atoms allowed: 15 cells, 6 used, 2 lines along a₁ → at most 4 more cells per line.
    expect(extendLimits(l, 0, 1, 30, 0).hi).toBe(4);
    expect(extendLimits(l, 0, 1, 30, 20).hi).toBe(0);
  });

  it('extend, paint and move only in the transient view of the lattice', () => {
    const l = lattice();
    const grown = gestureLattice(l, { kind: 'extend', latticeId: 'l1', axis: 0, side: -1, n: 2 });
    expect(cellCount(grown.cells)).toBe(10);
    expect(grown.cells[0]![0]).toBe(-2);
    const shrunk = gestureLattice(l, { kind: 'extend', latticeId: 'l1', axis: 1, side: 1, n: -1 });
    expect(cellCount(shrunk.cells)).toBe(3);
    const painted = gestureLattice(l, { kind: 'paint', latticeId: 'l1', mode: 'add', cells: [[5, 0, 0], [5, 1, 0]] });
    expect(cellCount(painted.cells)).toBe(8);
    const erased = gestureLattice({ ...l, vacancies: ['0,0,0:1'] }, { kind: 'paint', latticeId: 'l1', mode: 'erase', cells: [[0, 0, 0]] });
    expect(cellCount(erased.cells)).toBe(5);
    expect(erased.vacancies).toEqual([]); // the vacancy's cell is gone, so is the record
    expect(gestureLattice(l, { kind: 'move', latticeId: 'l1', delta: [1, 2, 3] }).origin).toEqual([1, 2, 3]);
    expect(gestureLattice(l, { kind: 'move', latticeId: 'other', delta: [1, 2, 3] })).toBe(l);
  });

  it('sit at the face centres of the bounding block', () => {
    const l = lattice({ origin: [1, 1, 1] });
    expect(faceCentre(l, 0, 1)).toEqual([7, 4, 3.5]);
    expect(faceCentre(l, 0, -1)).toEqual([1, 4, 3.5]);
    expect(faceCentre(l, 1, -1)).toEqual([4, 1, 3.5]);
    expect(latticeCorners(l)).toHaveLength(8);
  });
});

describe('outlines', () => {
  it('draw 12 block edges, or 4 in the mid-plane of a 2D lattice', () => {
    expect(blockEdges(lattice()).length).toBe(12 * 6);
    const flat = blockEdges(lattice({ periodic: [true, true, false] }));
    expect(flat.length).toBe(4 * 6);
    for (let n = 2; n < flat.length; n += 3) expect(flat[n]).toBeCloseTo(2.5, 9); // z = c/2
    expect(cellEdges(lattice(), 5)).toBeNull();
    expect(cellEdges(lattice(), 6)!.length).toBe(6 * 12 * 6);
  });
});

describe('brush and picking', () => {
  it('paints the cell under the pointer on the layer plane', () => {
    const l = lattice();
    const plane = paintPlane(l, 0, [0, 0, -1])!;
    expect(plane.point[2]).toBeCloseTo(2.5, 9);
    const hit = rayPlane({ origin: [3.1, 4.4, 20], dir: [0, 0, -1] }, plane)!;
    expect(cellAtPoint(l, hit, 0)).toEqual([1, 1, 0]);
    expect(cellAtPoint(l, [-0.5, 0.5, 2.5], 3)).toEqual([-1, 0, 3]);
  });

  it('leaves no gaps along a fast stroke', () => {
    const path = cellsBetween([0, 0, 0], [5, -2, 0]);
    expect(path[0]).toEqual([0, 0, 0]);
    expect(path[path.length - 1]).toEqual([5, -2, 0]);
    for (let n = 1; n < path.length; n++) for (let ax = 0; ax < 3; ax++) expect(Math.abs(path[n]![ax]! - path[n - 1]![ax]!)).toBeLessThanOrEqual(1);
  });

  it('picks the nearest atom the ray enters', () => {
    const positions = new Float64Array([0, 0, 0, 0, 0, 5, 3, 0, 5]);
    const ray = { origin: [0, 0, 10] as Vec3, dir: [0, 0, -1] as Vec3 };
    const hit = pickAtom(ray, positions, 3, () => 0.3, [0, 0, 0])!;
    expect(hit.index).toBe(1);
    expect(hit.t).toBeCloseTo(4.7, 12);
    expect(pickAtom(ray, positions, 3, () => 0.3, [1, 0, 0])).toBeNull();
    expect(pickAtom(ray, positions, 3, () => 0.3, [-3, 0, 0])!.index).toBe(2);
  });
});
