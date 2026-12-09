import { describe, expect, it } from 'vitest';
import {
  allowedValences, applyCommand, commit, emptyDocument, emptyHistory, planInsertMolecule, redo, undo, validateDocument,
  type ElementTable, type MoleculeDocument, type NewAtom, type NewBond, type Vec3,
} from '../src/index.js';

/**
 * Valence facts shaped like chemistry-data's (RDKit 2025.09.3 GetValenceList; formal charge q uses the list of
 * the isoelectronic element Z − q). Copied here so the kernel test does not depend on another package.
 */
const ELEMENTS: ElementTable = new Map([
  [1, { atomicNumber: 1, symbol: 'H', covalentRadius: 0.31, typicalValence: 1, allowedValences: { '-1': [0], '0': [1], '1': [0] } }],
  [6, { atomicNumber: 6, symbol: 'C', covalentRadius: 0.76, typicalValence: 4, allowedValences: { '-1': [3], '0': [4], '1': [3] } }],
  [7, { atomicNumber: 7, symbol: 'N', covalentRadius: 0.71, typicalValence: 3, allowedValences: { '-1': [2], '0': [3], '1': [4] } }],
  [8, { atomicNumber: 8, symbol: 'O', covalentRadius: 0.66, typicalValence: 2, allowedValences: { '-1': [1], '0': [2], '1': [3] } }],
  [16, { atomicNumber: 16, symbol: 'S', covalentRadius: 1.05, typicalValence: 2, allowedValences: { '-1': [1], '0': [2, 4, 6], '1': [3, 5] } }],
]);

/** Build a document from atoms placed 1.4 Å apart on a line (geometry irrelevant to valence; no close contacts). */
function build(atoms: { z: number; q?: number }[], bonds: [number, number, NewBond['order']][]): MoleculeDocument {
  const addAtoms: NewAtom[] = atoms.map((a, i) => ({
    id: `a${i + 1}`, atomicNumber: a.z, position: [i * 1.4, (i % 2) * 0.9, 0] as Vec3, ...(a.q ? { formalCharge: a.q } : {}),
  }));
  const addBonds: NewBond[] = bonds.map(([i, j, order], k) => ({ id: `b${atoms.length + k + 1}`, atomA: `a${i + 1}`, atomB: `a${j + 1}`, order }));
  const r = applyCommand(emptyDocument('mol-test', 'test'), { type: 'editStructure', label: 'build', addAtoms, addBonds });
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
}
const valenceCodes = (doc: MoleculeDocument) =>
  validateDocument(doc, ELEMENTS).filter((d) => /VALENCE/.test(d.code)).map((d) => `${d.code}:${d.atomIds?.join(',')}`);

describe('valence diagnostics with formal charges and expanded valences', () => {
  it('a charge-separated nitro group (N+ with 4, O- with 1) raises nothing; neutral pentavalent N is flagged', () => {
    // H3C–N(+)(=O)–O(−) with explicit hydrogens on C.
    const nitro = build(
      [{ z: 6 }, { z: 7, q: 1 }, { z: 8 }, { z: 8, q: -1 }, { z: 1 }, { z: 1 }, { z: 1 }],
      [[0, 1, 'single'], [1, 2, 'double'], [1, 3, 'single'], [0, 4, 'single'], [0, 5, 'single'], [0, 6, 'single']],
    );
    expect(valenceCodes(nitro)).toEqual([]);
    const uncharged = build(
      [{ z: 6 }, { z: 7 }, { z: 8 }, { z: 8 }, { z: 1 }, { z: 1 }, { z: 1 }],
      [[0, 1, 'single'], [1, 2, 'double'], [1, 3, 'double'], [0, 4, 'single'], [0, 5, 'single'], [0, 6, 'single']],
    );
    expect(valenceCodes(uncharged)).toEqual(['HIGH_VALENCE:a2']);
  });

  it('sulfur accepts 2, 4 and 6 (sulfide, sulfoxide, sulfone); 3 is open and 7 is high', () => {
    const s = (orders: NewBond['order'][]) =>
      build([{ z: 16 }, ...orders.map(() => ({ z: 8 }))], orders.map((o, i) => [0, i + 1, o] as [number, number, NewBond['order']]));
    const sOnly = (doc: MoleculeDocument) => valenceCodes(doc).filter((c) => c.endsWith(':a1'));
    expect(sOnly(s(['single', 'single']))).toEqual([]);
    expect(sOnly(s(['double', 'single', 'single']))).toEqual([]);
    expect(sOnly(s(['double', 'double', 'single', 'single']))).toEqual([]);
    expect(sOnly(s(['single', 'single', 'single']))).toEqual(['OPEN_VALENCE:a1']);
    expect(sOnly(s(['double', 'double', 'double', 'single']))).toEqual(['HIGH_VALENCE:a1']);
  });

  it('carbon monoxide drawn C≡O with C− and O+ is clean; neutral C≡O is open at C and high at O', () => {
    expect(valenceCodes(build([{ z: 6, q: -1 }, { z: 8, q: 1 }], [[0, 1, 'triple']]))).toEqual([]);
    expect(valenceCodes(build([{ z: 6 }, { z: 8 }], [[0, 1, 'triple']]))).toEqual(['OPEN_VALENCE:a1', 'HIGH_VALENCE:a2']);
  });

  it('charges without valence data are reported as unchecked, never guessed', () => {
    const d = validateDocument(build([{ z: 8, q: -2 }], []), ELEMENTS);
    expect(d.map((x) => x.code)).toEqual(['UNCHECKED_VALENCE']);
    expect(d[0]!.severity).toBe('info');
    expect(d[0]!.message).toContain('formal charge −2');
  });

  it('without allowedValences the old rule applies: neutral atoms use typicalValence, charged atoms are not checked', () => {
    const facts = { atomicNumber: 6, symbol: 'C', covalentRadius: 0.76, typicalValence: 4 };
    expect(allowedValences(facts, 0)).toEqual([4]);
    expect(allowedValences(facts, 1)).toBeNull();
  });
});

describe('formal charges through commands, templates and history', () => {
  it('editStructure stores integer formal charges, rejects non-integers and omits zero', () => {
    const doc = build([{ z: 7, q: 1 }, { z: 8, q: -1 }, { z: 6, q: 0 }], []);
    expect(doc.graph.atoms.map((a) => a.formalCharge)).toEqual([1, -1, undefined]);
    const bad = applyCommand(emptyDocument('m', 't'), { type: 'editStructure', label: 'x', addAtoms: [{ id: 'a1', atomicNumber: 7, position: [0, 0, 0], formalCharge: 0.5 }] });
    expect(bad.ok).toBe(false);
  });

  it('inserting a template keeps its formal charges on the new atoms; undo and redo restore them exactly', () => {
    const template = build(
      [{ z: 6 }, { z: 7, q: 1 }, { z: 8 }, { z: 8, q: -1 }, { z: 1 }, { z: 1 }, { z: 1 }],
      [[0, 1, 'single'], [1, 2, 'double'], [1, 3, 'single'], [0, 4, 'single'], [0, 5, 'single'], [0, 6, 'single']],
    );
    const base = build([{ z: 1 }, { z: 1 }], [[0, 1, 'single']]);
    const plan = planInsertMolecule(base, template, [10, 0, 0], { origin: 'library', source: 'test template' });
    if (!plan.ok) throw new Error(plan.message);
    const s0 = { doc: base, history: emptyHistory };
    const c = commit(s0, plan.command);
    if (!c.ok) throw new Error(c.error.message);
    const charges = (d: MoleculeDocument) => d.graph.atoms.filter((a) => plan.newAtomIds.includes(a.id)).map((a) => a.formalCharge ?? 0);
    expect(charges(c.state.doc)).toEqual([0, 1, 0, -1, 0, 0, 0]);
    expect(valenceCodes(c.state.doc)).toEqual([]);
    const u = undo(c.state)!;
    expect(u.doc.graph.atoms).toHaveLength(2);
    const r = redo(u)!;
    expect(charges(r.doc)).toEqual([0, 1, 0, -1, 0, 0, 0]);
  });
});
