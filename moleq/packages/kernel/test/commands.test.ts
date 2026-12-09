import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  applyCommand, commit, emptyDocument, emptyHistory, planTranslate, redo, undo, distance, type EditorDocState,
} from '../src/index.js';
import { methane } from './fixtures.js';

const semantic = (s: EditorDocState) => ({ graph: s.doc.graph.atoms, bonds: s.doc.graph.bonds, pos: s.doc.conformer.cartPosByAtomId, st: s.doc.electronicState, name: s.doc.name });

describe('commands', () => {
  it('rejects duplicate IDs and dangling bonds atomically', () => {
    const d = methane();
    const r = applyCommand(d, { type: 'editStructure', label: 'bad', addAtoms: [{ id: 'a1', atomicNumber: 1, position: [3, 0, 0] }] });
    expect(r.ok).toBe(false);
    const r2 = applyCommand(d, { type: 'editStructure', label: 'bad', addBonds: [{ id: 'b99', atomA: 'a1', atomB: 'zz', order: 'single' }] });
    expect(r2.ok).toBe(false);
  });

  it('rejects non-finite positions', () => {
    const r = applyCommand(emptyDocument(), { type: 'editStructure', label: 'x', addAtoms: [{ id: 'a1', atomicNumber: 1, position: [NaN, 0, 0] }] });
    expect(r.ok).toBe(false);
  });

  it('deleting an atom removes its bonds in the same transaction', () => {
    const r = applyCommand(methane(), { type: 'editStructure', label: 'del', removeAtomIds: ['a1'] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.doc.graph.bonds).toHaveLength(0);
      expect(r.doc.graph.atoms).toHaveLength(4);
      expect(r.doc.conformer.cartPosByAtomId['a1']).toBeUndefined();
    }
  });

  it('ID serial never goes backwards and IDs are never reused after undo', () => {
    let s: EditorDocState = { doc: methane(), history: emptyHistory };
    const before = s.doc.nextSerial;
    const c = commit(s, { type: 'editStructure', label: 'add', addAtoms: [{ id: `a${before}`, atomicNumber: 1, position: [5, 0, 0] }] });
    if (!c.ok) throw new Error();
    s = undo(c.state)!;
    expect(s.doc.nextSerial).toBe(before + 1);
    expect(s.doc.graph.atoms.find((a) => a.id === `a${before}`)).toBeUndefined();
  });

  it('one drag commit = one undo step restoring exact previous positions', () => {
    const s0: EditorDocState = { doc: methane(), history: emptyHistory };
    const plan = planTranslate(s0.doc, ['a2', 'a3'], [0.1, 0.2, 0.3]);
    if (!plan.ok) throw new Error();
    const c = commit(s0, plan.command);
    if (!c.ok) throw new Error();
    expect(c.state.history.past).toHaveLength(1);
    const u = undo(c.state)!;
    expect(u.doc.conformer.cartPosByAtomId).toEqual(s0.doc.conformer.cartPosByAtomId);
    expect(u.doc.revision).toBeGreaterThan(c.state.doc.revision); // revision monotonic
    const r = redo(u)!;
    expect(r.doc.conformer.cartPosByAtomId).toEqual(c.state.doc.conformer.cartPosByAtomId);
  });

  it('undo after random command sequences restores semantic state (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 3 }), fc.double({ min: -2, max: 2, noNaN: true })), { minLength: 1, maxLength: 12 }), (ops) => {
        let s: EditorDocState = { doc: methane(), history: emptyHistory };
        const states = [semantic(s)];
        for (const [kind, x] of ops) {
          const doc = s.doc;
          const ids = doc.graph.atoms.map((a) => a.id);
          let cmd;
          if (kind === 0) cmd = { type: 'editStructure' as const, label: 'add', addAtoms: [{ id: `a${doc.nextSerial}`, atomicNumber: 1, position: [x * 3 + 10, x, 0] as const }] };
          else if (kind === 1 && ids.length > 1) cmd = { type: 'editStructure' as const, label: 'del', removeAtomIds: [ids[ids.length - 1]!] };
          else if (kind === 2) cmd = { type: 'setElectronicState' as const, state: { charge: Math.round(x), multiplicity: 1 } };
          else { const p = planTranslate(doc, ids.slice(0, 2), [x, -x, 0.5]); if (!p.ok) continue; cmd = p.command; }
          const c = commit(s, cmd);
          if (!c.ok) continue;
          s = c.state;
          states.push(semantic(s));
        }
        for (let i = states.length - 2; i >= 0; i--) {
          s = undo(s)!;
          expect(semantic(s)).toEqual(states[i]);
        }
        expect(undo(s)).toBeNull();
      }),
      { numRuns: 60 },
    );
  });

  it('rigid translation preserves all interatomic distances', () => {
    const d = methane();
    const ids = d.graph.atoms.map((a) => a.id);
    const p = planTranslate(d, ids, [1.5, -2, 3]);
    if (!p.ok) throw new Error();
    const r = applyCommand(d, p.command);
    if (!r.ok) throw new Error();
    for (const a of ids) for (const b of ids)
      expect(distance(r.doc.conformer.cartPosByAtomId[a]!, r.doc.conformer.cartPosByAtomId[b]!)).toBeCloseTo(distance(d.conformer.cartPosByAtomId[a]!, d.conformer.cartPosByAtomId[b]!), 12);
  });

  it('setting a position to its current value is rejected as a no-op (no phantom undo steps)', () => {
    const d = methane();
    const r = applyCommand(d, { type: 'editStructure', label: 'same', setPositions: { a2: d.conformer.cartPosByAtomId['a2']! } });
    expect(r.ok).toBe(false);
  });

  it('setBondOrder adds, changes and removes bonds', () => {
    let d = methane();
    const add = applyCommand(d, { type: 'setBondOrder', atomA: 'a2', atomB: 'a3', order: 'single' });
    expect(add.ok).toBe(true);
    if (!add.ok) return;
    d = add.doc;
    const ch = applyCommand(d, { type: 'setBondOrder', atomA: 'a1', atomB: 'a2', order: 'double' });
    expect(ch.ok && ch.doc.graph.bonds.find((b) => b.atomB === 'a2' && b.atomA === 'a1')?.order).toBe('double');
    const rm = applyCommand(d, { type: 'setBondOrder', atomA: 'a1', atomB: 'a2', order: null });
    expect(rm.ok && rm.doc.graph.bonds.length).toBe(4);
  });
});
