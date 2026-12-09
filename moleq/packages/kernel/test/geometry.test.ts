import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { angle, applyMat3, axisAngle, dihedral, distance, rotationBetween, type Vec3 } from '../src/index.js';

describe('geometry', () => {
  it('distance is Euclidean', () => {
    expect(distance([0, 0, 0], [1, 2, 2])).toBeCloseTo(3, 12);
  });

  it('angle of a right angle and degenerate case', () => {
    const r = angle([1, 0, 0], [0, 0, 0], [0, 1, 0]);
    expect(r.ok && r.value).toBeCloseTo(Math.PI / 2, 12);
    expect(angle([0, 0, 0], [0, 0, 0], [1, 0, 0]).ok).toBe(false);
  });

  it('signed dihedral matches RDKit GetDihedralRad reference (+60°)', () => {
    // Reference: RDKit 2025.09.3 rdMolTransforms.GetDihedralRad on these points returned 59.99999999999999°.
    const phi = Math.PI / 3;
    const r = dihedral([1, 0, 0], [0, 0, 0], [0, 0, 1], [Math.cos(phi), Math.sin(phi), 1]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toBeCloseTo(phi, 10);
    const m = dihedral([1, 0, 0], [0, 0, 0], [0, 0, 1], [Math.cos(-phi), Math.sin(-phi), 1]);
    if (m.ok) expect(m.value).toBeCloseTo(-phi, 10);
  });

  it('dihedral is undefined for collinear atoms (acetylene-like)', () => {
    const r = dihedral([-2, 0, 0], [-1, 0, 0], [0, 0, 0], [1, 0.5, 0]);
    expect(r.ok).toBe(false);
  });

  const vec = fc.tuple(fc.double({ min: -10, max: 10, noNaN: true }), fc.double({ min: -10, max: 10, noNaN: true }), fc.double({ min: -10, max: 10, noNaN: true })) as fc.Arbitrary<Vec3>;

  it('rotations preserve distances and angles (property)', () => {
    fc.assert(
      fc.property(vec, vec, vec, vec, fc.double({ min: -6, max: 6, noNaN: true }), (a, b, c, axis, th) => {
        fc.pre(Math.hypot(...axis) > 1e-3);
        const R = axisAngle(axis, th);
        const [ra, rb, rc] = [a, b, c].map((p) => applyMat3(R, p)) as [Vec3, Vec3, Vec3];
        expect(distance(ra, rb)).toBeCloseTo(distance(a, b), 8);
        const x = angle(a, b, c), y = angle(ra, rb, rc);
        if (x.ok && y.ok && distance(a, b) > 1e-2 && distance(c, b) > 1e-2) expect(y.value).toBeCloseTo(x.value, 6);
      }),
    );
  });

  it('rotationBetween maps one direction onto another, including antiparallel', () => {
    fc.assert(
      fc.property(vec, vec, (u, v) => {
        fc.pre(Math.hypot(...u) > 1e-2 && Math.hypot(...v) > 1e-2);
        const R = rotationBetween(u, v);
        const ru = applyMat3(R, u);
        const nu = Math.hypot(...u), nv = Math.hypot(...v);
        for (let i = 0; i < 3; i++) expect(ru[i]! / nu).toBeCloseTo(v[i]! / nv, 6);
      }),
    );
    const R = rotationBetween([1, 0, 0], [-1, 0, 0]);
    const r = applyMat3(R, [1, 0, 0]);
    expect(r[0]).toBeCloseTo(-1, 12);
  });
});
