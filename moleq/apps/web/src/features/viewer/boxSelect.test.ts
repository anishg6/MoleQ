import { describe, expect, it } from 'vitest';
import { boxSelect, normalizeRect } from './boxSelect';

// Projected (screen-space, px) atoms of a 2-atom molecule with one bond, plus a lone atom.
const atoms = [
  { id: 'a1', x: 100, y: 100 },
  { id: 'a2', x: 200, y: 100 },
  { id: 'a3', x: 400, y: 300 },
];
const bonds = [{ id: 'b4', atomA: 'a1', atomB: 'a2', x: 150, y: 100 }];

describe('boxSelect', () => {
  it('normalizes a rectangle dragged in any direction', () => {
    expect(normalizeRect({ x0: 50, y0: 80, x1: 10, y1: 20 })).toEqual({ left: 10, top: 20, right: 50, bottom: 80 });
  });

  it('selects atoms whose centers are inside, and bonds whose both atoms are inside', () => {
    const r = boxSelect(atoms, bonds, { x0: 90, y0: 90, x1: 210, y1: 110 });
    expect(r).toEqual({ atomIds: ['a1', 'a2'], bondIds: ['b4'] });
  });

  it('a box around only the middle of a bond selects just that bond', () => {
    expect(boxSelect(atoms, bonds, { x0: 140, y0: 95, x1: 160, y1: 105 })).toEqual({ atomIds: [], bondIds: ['b4'] });
  });

  it('a box covering one atom selects it without the bond to an outside atom', () => {
    expect(boxSelect(atoms, bonds, { x0: 90, y0: 90, x1: 120, y1: 110 })).toEqual({ atomIds: ['a1'], bondIds: [] });
  });

  it('is independent of drag direction and keeps document order', () => {
    const a = boxSelect(atoms, bonds, { x0: 0, y0: 0, x1: 500, y1: 500 });
    const b = boxSelect(atoms, bonds, { x0: 500, y0: 500, x1: 0, y1: 0 });
    expect(a).toEqual(b);
    expect(a.atomIds).toEqual(['a1', 'a2', 'a3']);
  });

  it('an empty area selects nothing', () => {
    expect(boxSelect(atoms, bonds, { x0: 600, y0: 600, x1: 700, y1: 700 })).toEqual({ atomIds: [], bondIds: [] });
  });
});
