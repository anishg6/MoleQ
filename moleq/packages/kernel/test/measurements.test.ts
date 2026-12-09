import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { applyCommand, bondAngles, emptyDocument, type MoleculeDocument, type Vec3 } from '../src/index.js';
import { methane } from './fixtures.js';

const TETRAHEDRAL = Math.acos(-1 / 3); // 109.4712206…°, ideal sp3 angle

/** Star graph: atom c0 bonded to n ligands at the given positions (analytic test geometry). */
function star(center: Vec3, ligands: readonly Vec3[]): MoleculeDocument {
  const r = applyCommand(emptyDocument('mol-test', 'Star'), {
    type: 'editStructure',
    label: 'Build star',
    addAtoms: [
      { id: 'a1', atomicNumber: 6, position: center },
      ...ligands.map((p, i) => ({ id: `a${i + 2}`, atomicNumber: 1, position: p })),
    ],
    addBonds: ligands.map((_, i) => ({ id: `b${ligands.length + 2 + i}`, atomA: 'a1', atomB: `a${i + 2}`, order: 'single' as const })),
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
}

describe('bondAngles', () => {
  it('ideal methane has exactly six H–C–H angles of acos(−1/3)', () => {
    const angles = bondAngles(methane());
    expect(angles).toHaveLength(6);
    for (const a of angles) {
      expect(a.vertex).toBe('a1');
      expect(a.radians).toBeCloseTo(TETRAHEDRAL, 12);
    }
  });

  it('enumerates each unordered neighbor pair once, in a deterministic order', () => {
    const angles = bondAngles(methane());
    expect(angles.map((a) => `${a.a}-${a.vertex}-${a.c}`)).toEqual([
      'a2-a1-a3', 'a2-a1-a4', 'a2-a1-a5', 'a3-a1-a4', 'a3-a1-a5', 'a4-a1-a5',
    ]);
    expect(bondAngles(methane())).toEqual(angles);
  });

  it('trigonal planar center: three angles of 2π/3 summing to 2π', () => {
    const l = 1.08;
    const doc = star([0, 0, 0], [0, 1, 2].map((k): Vec3 => [l * Math.cos((2 * Math.PI * k) / 3), l * Math.sin((2 * Math.PI * k) / 3), 0]));
    const angles = bondAngles(doc);
    expect(angles).toHaveLength(3);
    for (const a of angles) expect(a.radians).toBeCloseTo((2 * Math.PI) / 3, 12);
    expect(angles.reduce((s, a) => s + a.radians, 0)).toBeCloseTo(2 * Math.PI, 12);
  });

  it('a linear center is exactly π (atan2 form is accurate at 180°)', () => {
    const angles = bondAngles(star([0, 0, 0], [[1.06, 0, 0], [-1.2, 0, 0]]));
    expect(angles).toHaveLength(1);
    expect(angles[0]!.radians).toBeCloseTo(Math.PI, 14);
  });

  it('uses supplied display positions (drag/preview) instead of committed ones', () => {
    const doc = star([0, 0, 0], [[1, 0, 0], [0, 1, 0]]);
    expect(bondAngles(doc)[0]!.radians).toBeCloseTo(Math.PI / 2, 12);
    const moved = { ...doc.conformer.cartPosByAtomId, a3: [-1, 0, 0] as Vec3 };
    expect(bondAngles(doc, moved)[0]!.radians).toBeCloseTo(Math.PI, 12);
  });

  it('omits undefined angles (coincident atoms) instead of reporting NaN', () => {
    const doc = star([0, 0, 0], [[1, 0, 0], [0, 1, 0]]);
    const coincident = { ...doc.conformer.cartPosByAtomId, a2: [0, 0, 0] as Vec3 };
    expect(bondAngles(doc, coincident)).toEqual([]);
  });

  it('connectivity, not distance, decides which angles exist', () => {
    // Two unbonded atoms close to each other contribute no angle.
    const r = applyCommand(emptyDocument('m', 'pair'), { type: 'editStructure', label: 'x', addAtoms: [
      { id: 'a1', atomicNumber: 6, position: [0, 0, 0] }, { id: 'a2', atomicNumber: 1, position: [1, 0, 0] }, { id: 'a3', atomicNumber: 1, position: [0, 1, 0] },
    ] });
    if (!r.ok) throw new Error(r.error.message);
    expect(bondAngles(r.doc)).toEqual([]);
  });

  it('property: a center with n ligands yields n(n−1)/2 finite angles in [0, π]', () => {
    const coord = fc.double({ min: -3, max: 3, noNaN: true });
    const point = fc.tuple(coord, coord, coord).filter(([x, y, z]) => Math.hypot(x, y, z) > 0.2);
    fc.assert(fc.property(fc.array(point, { minLength: 0, maxLength: 6 }), (ligands) => {
      const angles = bondAngles(star([0, 0, 0], ligands as Vec3[]));
      expect(angles).toHaveLength((ligands.length * (ligands.length - 1)) / 2);
      for (const a of angles) {
        expect(Number.isFinite(a.radians)).toBe(true);
        expect(a.radians).toBeGreaterThanOrEqual(0);
        expect(a.radians).toBeLessThanOrEqual(Math.PI);
      }
    }), { numRuns: 200 });
  });
});
