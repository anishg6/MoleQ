import { describe, expect, it } from 'vitest';
import {
  applyCommand, createSnapshot, distance, electronSummary, emptyDocument, hillFormula, neighbors, planAttachment,
  planInsertMolecule, planSetDistance, rhfIssues, validateDocument, connectedComponents, canonicalSnapshotEncoding,
} from '../src/index.js';
import { ELEMENTS, methane } from './fixtures.js';

describe('electron state', () => {
  it('methane has 10 electrons and is RHF-computable as a neutral singlet', () => {
    const d = methane();
    expect(electronSummary(d)).toMatchObject({ electrons: 10, alpha: 5, beta: 5 });
    expect(rhfIssues(d)).toEqual([]);
  });
  it('odd electron counts and non-singlets are blocked without modifying the state', () => {
    const r = applyCommand(methane(), { type: 'setElectronicState', state: { charge: 1, multiplicity: 1 } });
    if (!r.ok) throw new Error();
    expect(rhfIssues(r.doc).map((i) => i.code)).toContain('PARITY_MISMATCH');
    const r2 = applyCommand(methane(), { type: 'setElectronicState', state: { charge: 0, multiplicity: 3 } });
    if (!r2.ok) throw new Error();
    expect(rhfIssues(r2.doc).map((i) => i.code)).toEqual(['RHF_REQUIRES_SINGLET']);
    expect(r2.doc.electronicState).toEqual({ charge: 0, multiplicity: 3 });
  });
  it('empty structures are not computable', () => {
    expect(rhfIssues(emptyDocument())[0]?.code).toBe('NO_ATOMS');
  });
});

describe('validation', () => {
  it('methane is clean; formula in Hill order', () => {
    const d = methane();
    expect(validateDocument(d, ELEMENTS).filter((x) => x.severity !== 'info')).toEqual([]);
    expect(hillFormula(d, ELEMENTS)).toBe('CH4');
  });
  it('overlapping nuclei are an error, unsupported elements are an error', () => {
    const r = applyCommand(methane(), { type: 'editStructure', label: 'x', addAtoms: [{ id: 'a50', atomicNumber: 1, position: [0.1, 0, 0] }, { id: 'a51', atomicNumber: 26, position: [9, 9, 9] }] });
    if (!r.ok) throw new Error();
    const codes = validateDocument(r.doc, ELEMENTS).map((x) => x.code);
    expect(codes).toContain('UNSUPPORTED_ELEMENT');
  });
  it('overlap detection', () => {
    const r = applyCommand(methane(), { type: 'editStructure', label: 'x', addAtoms: [{ id: 'a50', atomicNumber: 1, position: [0.1, 0, 0] }] });
    if (!r.ok) throw new Error();
    expect(validateDocument(r.doc, ELEMENTS).map((x) => x.code)).toContain('OVERLAPPING_NUCLEI');
  });
});

describe('attachment and insertion', () => {
  it('attaching methyl (methane template, one leaving H) to methane gives ethane in one command', () => {
    const target = methane();
    const fragment = methane();
    const plan = planAttachment(target, {
      targetAnchorId: 'a1', targetLeavingIds: ['a2'],
      fragment, fragmentAnchorId: 'a1', fragmentLeavingIds: ['a2'],
      bondOrder: 'single', bondLength: 1.52, torsion: 0, provenance: { origin: 'library', source: 'test' },
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.warnings).toEqual([]);
    const r = applyCommand(target, plan.command);
    if (!r.ok) throw new Error(r.error.message);
    const d = r.doc;
    expect(hillFormula(d, ELEMENTS)).toBe('C2H6');
    expect(d.graph.bonds).toHaveLength(7);
    expect(connectedComponents(d)).toHaveLength(1);
    const newC = d.graph.atoms.find((a) => a.atomicNumber === 6 && a.id !== 'a1')!;
    expect(distance(d.conformer.cartPosByAtomId['a1']!, d.conformer.cartPosByAtomId[newC.id]!)).toBeCloseTo(1.52, 10);
    // Fragment internal geometry preserved: C–H stays 1.09 Å.
    for (const h of neighbors(d, newC.id).filter((x) => x !== 'a1'))
      expect(distance(d.conformer.cartPosByAtomId[newC.id]!, d.conformer.cartPosByAtomId[h]!)).toBeCloseTo(1.09, 10);
    expect(validateDocument(d, ELEMENTS).filter((x) => x.severity === 'error' || x.code === 'CLOSE_CONTACT')).toEqual([]);
    expect(electronSummary(d).electrons).toBe(18);
  });

  it('rejects a leaving atom that is not bonded to the anchor', () => {
    const plan = planAttachment(methane(), {
      targetAnchorId: 'a2', targetLeavingIds: ['a3'], fragment: methane(), fragmentAnchorId: 'a1', fragmentLeavingIds: ['a2'],
      bondOrder: 'single', bondLength: 1.5, torsion: 0, provenance: { origin: 'library' },
    });
    expect(plan.ok).toBe(false);
  });

  it('inserting a whole molecule creates a disconnected component with fresh IDs', () => {
    const d = methane();
    const p = planInsertMolecule(d, methane(), [5, 0, 0], { origin: 'library' });
    if (!p.ok) throw new Error();
    const r = applyCommand(d, p.command);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.doc.graph.atoms).toHaveLength(10);
    expect(new Set(r.doc.graph.atoms.map((a) => a.id)).size).toBe(10);
    expect(connectedComponents(r.doc)).toHaveLength(2);
  });

  it('set distance moves the moving side of an acyclic bond', () => {
    const d = methane();
    const p = planSetDistance(d, 'a1', 'a2', 1.2);
    if (!p.ok) throw new Error();
    const r = applyCommand(d, p.command);
    if (!r.ok) throw new Error();
    expect(distance(r.doc.conformer.cartPosByAtomId['a1']!, r.doc.conformer.cartPosByAtomId['a2']!)).toBeCloseTo(1.2, 12);
    expect(r.doc.conformer.cartPosByAtomId['a3']).toEqual(d.conformer.cartPosByAtomId['a3']);
  });
});

describe('snapshot', () => {
  it('is immutable, ordered and hashed with the versioned canonical encoding', () => {
    const d = methane();
    const s = createSnapshot(d);
    expect(s.nuclei.map((n) => n.atomId)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(Object.isFrozen(s)).toBe(true);
    expect(s.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalSnapshotEncoding(s.nuclei, s.electronicState).split('\n')[0]).toBe('moleq-snapshot-v1');
    // Any geometry change changes the hash; undoing restores it.
    const r = applyCommand(d, { type: 'editStructure', label: 'm', setPositions: { a2: [1, 1, 1] } });
    if (!r.ok) throw new Error();
    expect(createSnapshot(r.doc).inputHash).not.toBe(s.inputHash);
    expect(createSnapshot({ ...r.doc, conformer: d.conformer }).inputHash).toBe(s.inputHash);
  });
});
