import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  IDENTITY3, axisAngle, centroid, commit, distance, emptyHistory, isProperRotation, mulMat3, planRotate, rotateAbout,
  rotationAngle, undo, type Mat3, type Vec3,
} from '../src/index.js';
import { methane } from './fixtures.js';

const DEG = Math.PI / 180;
const close = (a: Vec3, b: Vec3, tol = 1e-12) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(tol)));

describe('rotation helpers', () => {
  it('rotates +90° about +z by the right-hand rule: x → y', () => {
    close(rotateAbout([1, 0, 0], [0, 0, 0], axisAngle([0, 0, 1], 90 * DEG)), [0, 1, 0]);
    close(rotateAbout([2, 1, 5], [1, 1, 5], axisAngle([0, 0, 1], 90 * DEG)), [1, 2, 5]); // about a shifted pivot
    close(rotateAbout([0, 1, 0], [0, 0, 0], axisAngle([1, 0, 0], 90 * DEG)), [0, 0, 1]); // y → z about x
    close(rotateAbout([0, 0, 1], [0, 0, 0], axisAngle([0, 1, 0], 90 * DEG)), [1, 0, 0]); // z → x about y
  });

  it('accepts proper rotations and rejects reflections, scaling and non-finite matrices', () => {
    expect(isProperRotation(IDENTITY3)).toBe(true);
    expect(isProperRotation(mulMat3(axisAngle([1, 2, 3], 1.1), axisAngle([-2, 0, 1], -2.5)))).toBe(true);
    expect(isProperRotation([-1, 0, 0, 0, 1, 0, 0, 0, 1])).toBe(false); // mirror, det −1
    expect(isProperRotation([2, 0, 0, 0, 2, 0, 0, 0, 2])).toBe(false);
    expect(isProperRotation([1, 0, 0, 0, 1, 0, 0, 0, NaN] as unknown as Mat3)).toBe(false);
  });

  it('recovers the angle from the trace', () => {
    for (const t of [0, 0.3, 1, 2, Math.PI]) expect(rotationAngle(axisAngle([0.3, -1, 0.2], t))).toBeCloseTo(t, 7);
  });
});

describe('planRotate', () => {
  it('moves only the listed atoms, as one undoable command', () => {
    const doc = methane();
    const ids = ['a2', 'a3'];
    const pivot = centroid(ids.map((id) => doc.conformer.cartPosByAtomId[id]!));
    const plan = planRotate(doc, ids, pivot, axisAngle([0, 0, 1], 35 * DEG), 'Rotate 2 atoms about Z by 35.0°');
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(Object.keys(plan.command.setPositions!)).toEqual(ids);
    const c = commit({ doc, history: emptyHistory }, plan.command);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    for (const id of ['a1', 'a4', 'a5']) expect(c.state.doc.conformer.cartPosByAtomId[id]).toEqual(doc.conformer.cartPosByAtomId[id]);
    expect(c.state.history.past.at(-1)?.label).toBe('Rotate 2 atoms about Z by 35.0°');
    expect(undo(c.state)!.doc.conformer.cartPosByAtomId).toEqual(doc.conformer.cartPosByAtomId);
  });

  it('preserves every distance within the rotated set and the pivot (property)', () => {
    const v = fc.double({ min: -1, max: 1, noNaN: true });
    fc.assert(fc.property(fc.tuple(v, v, v), fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), fc.tuple(v, v, v), (axis, theta, pivot) => {
      if (Math.hypot(...axis) < 1e-3) return;
      const doc = methane();
      const ids = ['a1', 'a2', 'a3', 'a4', 'a5'];
      const plan = planRotate(doc, ids, pivot as Vec3, axisAngle(axis as Vec3, theta));
      if (!plan.ok) throw new Error(plan.message);
      const after = plan.command.setPositions!;
      for (const i of ids) {
        expect(distance(after[i]!, pivot as Vec3)).toBeCloseTo(distance(doc.conformer.cartPosByAtomId[i]!, pivot as Vec3), 10);
        for (const j of ids) expect(distance(after[i]!, after[j]!)).toBeCloseTo(distance(doc.conformer.cartPosByAtomId[i]!, doc.conformer.cartPosByAtomId[j]!), 10);
      }
    }), { numRuns: 200 });
  });

  it('θ followed by −θ about the same axis and pivot is the identity', () => {
    const doc = methane();
    const ids = ['a1', 'a2', 'a3', 'a4', 'a5'];
    const p1 = planRotate(doc, ids, [0.2, -0.1, 0.4], axisAngle([1, 1, 0], 1.234));
    if (!p1.ok) throw new Error(p1.message);
    const s1 = commit({ doc, history: emptyHistory }, p1.command);
    if (!s1.ok) throw new Error();
    const p2 = planRotate(s1.state.doc, ids, [0.2, -0.1, 0.4], axisAngle([1, 1, 0], -1.234));
    if (!p2.ok) throw new Error(p2.message);
    for (const id of ids) close(p2.command.setPositions![id]!, doc.conformer.cartPosByAtomId[id]!, 1e-12);
  });

  it('returns typed errors for empty, unknown, non-rotation and non-finite input', () => {
    const doc = methane();
    const R = axisAngle([0, 0, 1], 0.5);
    expect(planRotate(doc, [], [0, 0, 0], R)).toMatchObject({ ok: false, code: 'EMPTY_SELECTION' });
    expect(planRotate(doc, ['a1', 'zz'], [0, 0, 0], R)).toMatchObject({ ok: false, code: 'UNKNOWN_ATOM' });
    expect(planRotate(doc, ['a1'], [0, 0, 0], [-1, 0, 0, 0, 1, 0, 0, 0, 1])).toMatchObject({ ok: false, code: 'NOT_A_ROTATION' });
    expect(planRotate(doc, ['a1'], [NaN, 0, 0], R)).toMatchObject({ ok: false, code: 'NONFINITE_POSITION' });
  });
});
