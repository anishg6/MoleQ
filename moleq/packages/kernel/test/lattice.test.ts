import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MAX_LATTICE_ATOMS, addCells, applyCommand, axisAngle, blockCells, cellBounds, cellCount, cellKey, cellOfKey, commit, displayBonds,
  emptyDocument, emptyHistory, expandLattice, extendCells, fractionalOf, hasCell, latticeAtomCount, latticeCenter, latticePoint,
  latticeProblems, normalizeCells, parseSiteKey, pruneSiteEdits, redo, removeCells, rotateLattice, siteKey, translateLattice, undo,
  type CellRun, type EditorDocState, type LatticeEntity,
} from '../src/index.js';

/** Analytic test lattice: graphene-like honeycomb, a = 2.46 Å (d = a/√3), plane z = 0. */
function honeycomb(id = 'l1', cells: CellRun[] = blockCells([0, 0, 0], [2, 2, 0])): LatticeEntity {
  const a = 2.46;
  return {
    id, name: 'Honeycomb test', cell: [[a, 0, 0], [a / 2, (a * Math.sqrt(3)) / 2, 0], [0, 0, 10]], periodic: [true, true, false],
    origin: [0, 0, 0], sites: [{ z: 6, f: [1 / 3, 1 / 3, 0] }, { z: 6, f: [2 / 3, 2 / 3, 0] }], cells,
    vacancies: [], substitutions: {}, bondCutoff: 1.6, template: { id: 'test', generator: 'test', params: {} }, provenance: { origin: 'user' },
  };
}

const cellsOf = (runs: readonly CellRun[]) => {
  const out: string[] = [];
  for (const [i0, i1, j, k] of runs) for (let i = i0; i < i1; i++) out.push(`${i},${j},${k}`);
  return out.sort();
};

describe('lattice cells', () => {
  it('packs cell keys in k, j, i order and round-trips them', () => {
    expect(cellOfKey(cellKey(-7, 3, 9999))).toEqual([-7, 3, 9999]);
    expect(cellKey(5, 0, 0)).toBeLessThan(cellKey(0, 1, 0));
    expect(cellKey(9, 9, 0)).toBeLessThan(cellKey(0, 0, 1));
  });

  it('builds blocks, bounds and counts', () => {
    const b = blockCells([0, 0, 0], [3, 1, 0]);
    expect(cellCount(b)).toBe(8);
    expect(cellBounds(b)).toEqual({ min: [0, 0, 0], max: [3, 1, 0] });
    expect(hasCell(b, 3, 1, 0)).toBe(true);
    expect(hasCell(b, 4, 1, 0)).toBe(false);
    expect(blockCells([2, 2, 0], [0, 0, 0])).toEqual(blockCells([0, 0, 0], [2, 2, 0]));
  });

  it('merges adjacent runs and removes duplicates', () => {
    expect(normalizeCells([[2, 4, 0, 0], [0, 2, 0, 0], [1, 3, 0, 0], [0, 1, 1, 0]])).toEqual([[0, 4, 0, 0], [0, 1, 1, 0]]);
  });

  it('extends and shrinks a block face by whole layers', () => {
    const b = blockCells([0, 0, 0], [1, 1, 0]);
    expect(extendCells(b, 0, 1, 2)).toEqual(blockCells([0, 0, 0], [3, 1, 0]));
    expect(extendCells(b, 0, -1, 1)).toEqual(blockCells([-1, 0, 0], [1, 1, 0]));
    expect(extendCells(b, 1, 1, 3)).toEqual(blockCells([0, 0, 0], [1, 4, 0]));
    expect(extendCells(blockCells([0, 0, 0], [4, 4, 0]), 1, -1, -2)).toEqual(blockCells([0, 2, 0], [4, 4, 0]));
    expect(extendCells(b, 2, 1, 1)).toEqual(blockCells([0, 0, 0], [1, 1, 1]));
    expect(extendCells(b, 0, 1, -5)).toEqual([]);
  });

  it('extends each line of an irregular shape at its own end (L-shape)', () => {
    const l = addCells(blockCells([0, 0, 0], [2, 0, 0]), [[0, 1, 0]]);
    expect(cellsOf(extendCells(l, 0, 1, 1))).toEqual(['0,0,0', '0,1,0', '1,0,0', '1,1,0', '2,0,0', '3,0,0'].sort());
  });

  it('paints and erases single cells (wall-style)', () => {
    let c = blockCells([0, 0, 0], [0, 0, 0]);
    c = addCells(c, [[1, 0, 0], [2, 0, 0], [2, 1, 0], [2, 2, 0]]);
    expect(cellCount(c)).toBe(5);
    c = removeCells(c, [[1, 0, 0]]);
    expect(cellsOf(c)).toEqual(['0,0,0', '2,0,0', '2,1,0', '2,2,0']);
  });

  it('keeps canonical runs canonical under random edits (property)', () => {
    const cell = fc.tuple(fc.integer({ min: -6, max: 6 }), fc.integer({ min: -6, max: 6 }), fc.integer({ min: -2, max: 2 }));
    fc.assert(fc.property(fc.array(cell, { maxLength: 40 }), fc.array(cell, { maxLength: 20 }), (adds, removes) => {
      const runs = removeCells(addCells([], adds), removes);
      const expected = new Set(adds.map((c) => c.join(',')));
      for (const r of removes) expected.delete(r.join(','));
      expect(cellsOf(runs)).toEqual([...expected].sort());
      expect(normalizeCells(runs)).toEqual(runs);
    }));
  });
});

describe('lattice geometry and expansion', () => {
  it('places every atom at origin + (n + f)·A and in canonical order', () => {
    const l = honeycomb();
    const atoms = expandLattice(l);
    expect(atoms.count).toBe(18);
    expect(latticeAtomCount(l)).toBe(18);
    // Atom 3 is cell (1, 0, 0), site 1.
    expect([...atoms.cells.subarray(9, 12)]).toEqual([1, 0, 0]);
    expect(atoms.sites[3]).toBe(1);
    const p = latticePoint(l, [1 + 2 / 3, 2 / 3, 0]);
    expect(atoms.positions[9]).toBeCloseTo(p[0], 12);
    expect(atoms.positions[10]).toBeCloseTo(p[1], 12);
  });

  it('inverts fractional coordinates', () => {
    const l = translateLattice(honeycomb(), [1, -2, 0.5]);
    const u: [number, number, number] = [1.25, -3.5, 0.1];
    const back = fractionalOf(l, latticePoint(l, u));
    back.forEach((x, n) => expect(x).toBeCloseTo(u[n]!, 12));
  });

  it('applies vacancies and substitutions by site key', () => {
    const l = { ...honeycomb(), vacancies: [siteKey(0, 0, 0, 0)], substitutions: { [siteKey(1, 1, 0, 1)]: 7 } };
    expect(latticeProblems(l)).toEqual([]);
    const atoms = expandLattice(l);
    expect(atoms.count).toBe(17);
    expect([...atoms.atomicNumbers].filter((z) => z === 7)).toHaveLength(1);
    expect(parseSiteKey('1,-2,3:4')).toEqual({ i: 1, j: -2, k: 3, s: 4 });
    expect(parseSiteKey('1,2:4')).toBeNull();
  });

  it('prunes site edits of removed cells', () => {
    const l = { ...honeycomb(), vacancies: [siteKey(2, 2, 0, 0)], substitutions: { [siteKey(0, 0, 0, 1)]: 5 } };
    const shrunk = pruneSiteEdits({ ...l, cells: extendCells(l.cells, 0, 1, -1) });
    expect(shrunk.vacancies).toEqual([]);
    expect(shrunk.substitutions).toEqual({ [siteKey(0, 0, 0, 1)]: 5 });
  });

  it('rotates rigidly about a pivot and keeps fractional sites', () => {
    const l = honeycomb();
    const c = latticeCenter(l);
    const r = rotateLattice(l, axisAngle([0, 0, 1], Math.PI / 6), c);
    const before = expandLattice(l), after = expandLattice(r);
    const d = (p: Float64Array, a: number, b: number) => Math.hypot(p[3 * a]! - p[3 * b]!, p[3 * a + 1]! - p[3 * b + 1]!, p[3 * a + 2]! - p[3 * b + 2]!);
    for (const [a, b] of [[0, 1], [0, 17], [5, 11]] as const) expect(d(after.positions, a, b)).toBeCloseTo(d(before.positions, a, b), 10);
    latticeCenter(r).forEach((x, n) => expect(x).toBeCloseTo(c[n]!, 10));
  });

  it('finds display bonds with a cell list: honeycomb atoms have 3 neighbors at a/√3', () => {
    const l = honeycomb('l1', blockCells([0, 0, 0], [5, 5, 0]));
    const atoms = expandLattice(l);
    const { pairs, truncated } = displayBonds(atoms.positions, atoms.count, l.bondCutoff);
    expect(truncated).toBe(false);
    const degree = new Array<number>(atoms.count).fill(0);
    for (let n = 0; n < pairs.length; n += 2) {
      const a = pairs[n]!, b = pairs[n + 1]!;
      expect(a).toBeLessThan(b);
      const d = Math.hypot(atoms.positions[3 * a]! - atoms.positions[3 * b]!, atoms.positions[3 * a + 1]! - atoms.positions[3 * b + 1]!, atoms.positions[3 * a + 2]! - atoms.positions[3 * b + 2]!);
      expect(d).toBeCloseTo(2.46 / Math.sqrt(3), 10);
      degree[a]!++; degree[b]!++;
    }
    expect(Math.max(...degree)).toBe(3);
    // An L×L patch: L² bonds inside cells plus L(L − 1) between neighbouring cells along a₁ and along a₂.
    expect(pairs.length / 2).toBe(6 * 6 + 2 * 6 * 5);
  });

  it('agrees with brute force on random points (property)', () => {
    const pt = fc.tuple(fc.double({ min: -5, max: 5, noNaN: true }), fc.double({ min: -5, max: 5, noNaN: true }), fc.double({ min: -5, max: 5, noNaN: true }));
    fc.assert(fc.property(fc.array(pt, { minLength: 2, maxLength: 60 }), fc.double({ min: 0.5, max: 3, noNaN: true }), (pts, cutoff) => {
      const pos = Float64Array.from(pts.flat());
      const got = displayBonds(pos, pts.length, cutoff).pairs;
      const want: number[] = [];
      for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
        const dx = pts[b]![0] - pts[a]![0], dy = pts[b]![1] - pts[a]![1], dz = pts[b]![2] - pts[a]![2];
        const d2 = dx * dx + dy * dy + dz * dz; // same comparison as the implementation (no rounding disagreement at the cutoff)
        if (d2 < cutoff * cutoff && d2 > 0.01) want.push(a, b);
      }
      const key = (p: ArrayLike<number>) => { const o: string[] = []; for (let n = 0; n < p.length; n += 2) o.push(`${p[n]}-${p[n + 1]}`); return o.sort(); };
      expect(key(got)).toEqual(key(want));
    }), { numRuns: 60 });
  });
});

describe('lattice validation', () => {
  it('accepts a valid lattice and reports specific problems', () => {
    expect(latticeProblems(honeycomb())).toEqual([]);
    expect(latticeProblems({ ...honeycomb(), cell: [[1, 0, 0], [2, 0, 0], [0, 0, 1]] })[0]).toMatch(/coplanar/);
    expect(latticeProblems({ ...honeycomb(), sites: [{ z: 0, f: [0, 0, 0] }] })[0]).toMatch(/atomic number/);
    expect(latticeProblems({ ...honeycomb(), cells: [[0, 1, 0, 1]] })[0]).toMatch(/non-periodic/);
    expect(latticeProblems({ ...honeycomb(), cells: [[1, 2, 0, 0], [0, 1, 0, 0]] })[0]).toMatch(/canonical/);
    expect(latticeProblems({ ...honeycomb(), vacancies: ['9,9,0:0'] })[0]).toMatch(/vacancy/);
    expect(latticeProblems({ ...honeycomb(), bondCutoff: -1 })[0]).toMatch(/cutoff/);
    expect(latticeProblems({ ...honeycomb(), origin: [NaN, 0, 0] })[0]).toMatch(/origin/);
  });

  it('rejects lattices beyond the atom limit', () => {
    const big = honeycomb('l1', blockCells([0, 0, 0], [400, 400, 0]));
    expect(latticeAtomCount(big)).toBeGreaterThan(MAX_LATTICE_ATOMS);
    expect(latticeProblems(big).join(' ')).toMatch(/exceeds the limit/);
  });
});

describe('editLattices command', () => {
  const base = (): EditorDocState => ({ doc: emptyDocument(), history: emptyHistory });

  it('adds, updates and removes lattices as single undoable steps', () => {
    let s = base();
    const add = commit(s, { type: 'editLattices', label: 'Place honeycomb', add: [honeycomb('l1')] });
    if (!add.ok) throw new Error(add.error.message);
    s = add.state;
    expect(s.doc.lattices).toHaveLength(1);
    expect(s.doc.nextSerial).toBe(2);
    expect(s.doc.graph.revision).toBe(0); // lattices do not touch the molecular graph

    const grown = { ...s.doc.lattices![0]!, cells: extendCells(s.doc.lattices![0]!.cells, 0, 1, 3) };
    const up = commit(s, { type: 'editLattices', label: 'Extend', update: [grown] });
    if (!up.ok) throw new Error(up.error.message);
    s = up.state;
    expect(latticeAtomCount(s.doc.lattices![0]!)).toBe(2 * 6 * 3);

    const del = commit(s, { type: 'editLattices', label: 'Delete', remove: ['l1'] });
    if (!del.ok) throw new Error(del.error.message);
    s = del.state;
    expect(s.doc.lattices).toBeUndefined();

    s = undo(s)!;
    expect(latticeAtomCount(s.doc.lattices![0]!)).toBe(36);
    s = undo(s)!;
    expect(latticeAtomCount(s.doc.lattices![0]!)).toBe(18);
    s = undo(s)!;
    expect(s.doc.lattices).toBeUndefined();
    s = redo(redo(s)!)!;
    expect(latticeAtomCount(s.doc.lattices![0]!)).toBe(36);
    expect(s.doc.nextSerial).toBe(2);
  });

  it('is atomic: an invalid entity, unknown ID or duplicate ID changes nothing', () => {
    const d = applyCommand(emptyDocument(), { type: 'editLattices', label: 'add', add: [honeycomb('l1')] });
    if (!d.ok) throw new Error();
    expect(applyCommand(d.doc, { type: 'editLattices', label: 'dup', add: [honeycomb('l1')] })).toMatchObject({ ok: false, error: { code: 'DUPLICATE_ID' } });
    expect(applyCommand(d.doc, { type: 'editLattices', label: 'x', remove: ['l9'] })).toMatchObject({ ok: false, error: { code: 'UNKNOWN_LATTICE' } });
    expect(applyCommand(d.doc, { type: 'editLattices', label: 'x', update: [{ ...honeycomb('l1'), bondCutoff: Infinity }] })).toMatchObject({ ok: false, error: { code: 'INVALID_LATTICE' } });
    expect(applyCommand(d.doc, { type: 'editLattices', label: 'x', update: [d.doc.lattices![0]!] })).toMatchObject({ ok: false, error: { code: 'INVALID_COMMAND' } });
    const many = applyCommand(d.doc, { type: 'editLattices', label: 'x', add: [honeycomb('l2', blockCells([0, 0, 0], [300, 300, 0]))] });
    expect(many).toMatchObject({ ok: false, error: { code: 'INVALID_LATTICE' } });
  });

  it('keeps lattices through structure edits', () => {
    const d = applyCommand(emptyDocument(), { type: 'editLattices', label: 'add', add: [honeycomb('l1')] });
    if (!d.ok) throw new Error();
    const e = applyCommand(d.doc, { type: 'editStructure', label: 'atom', addAtoms: [{ id: 'a2', atomicNumber: 1, position: [0, 0, 5] }] });
    if (!e.ok) throw new Error();
    expect(e.doc.lattices).toBe(d.doc.lattices);
    expect(e.doc.nextSerial).toBe(3);
  });
});
