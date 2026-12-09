import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { applyCommand, blockCells, emptyDocument, type LatticeEntity, type MoleculeDocument } from '@moleq/kernel';
import { ELEMENT_TABLE, LIBRARY } from '@moleq/chemistry-data';
import { exportXyz, importXyz, parseProject, serializeProject, ProjectParseError } from '../src/index.js';

const ethene = () => LIBRARY.find((e) => e.id === 'ethene')!.template as MoleculeDocument;

describe('native project', () => {
  it('round-trips the full document losslessly', () => {
    const doc = ethene();
    const text = serializeProject(doc, { scf: [{ id: 'x' }], hamiltonians: [] }, '0.1.0');
    const back = parseProject(text);
    expect(back.document).toEqual(doc);
    expect(back.results.scf).toEqual([{ id: 'x' }]);
  });

  it('round-trips arbitrary finite coordinates exactly (property)', () => {
    fc.assert(fc.property(fc.array(fc.tuple(fc.double({ noNaN: true, noDefaultInfinity: true }), fc.double({ noNaN: true, noDefaultInfinity: true }), fc.double({ noNaN: true, noDefaultInfinity: true })), { minLength: 1, maxLength: 20 }), (ps) => {
      const r = applyCommand(emptyDocument(), { type: 'editStructure', label: 'x', addAtoms: ps.map((p, i) => ({ id: `a${i + 1}`, atomicNumber: 1, position: p })) });
      if (!r.ok) return;
      const back = parseProject(serializeProject(r.doc, { scf: [], hamiltonians: [] }, '0')).document;
      for (const [id, p] of Object.entries(r.doc.conformer.cartPosByAtomId))
        expect(back.conformer.cartPosByAtomId[id]!.map((v) => (Object.is(v, -0) ? 0 : v))).toEqual(p.map((v) => (Object.is(v, -0) ? 0 : v)));
    }), { numRuns: 50 });
  });

  it('rejects corrupt, foreign and malicious files with a path', () => {
    expect(() => parseProject('{')).toThrow(ProjectParseError);
    expect(() => parseProject('{"format":"other"}')).toThrow(/not a MoleQ project/);
    const doc = JSON.parse(serializeProject(ethene(), { scf: [], hamiltonians: [] }, '0'));
    doc.document.graph.bonds[0].atomB = 'nope';
    expect(() => parseProject(JSON.stringify(doc))).toThrow(/missing atom/);
    const dup = JSON.parse(serializeProject(ethene(), { scf: [], hamiltonians: [] }, '0'));
    dup.document.graph.atoms[1].id = dup.document.graph.atoms[0].id;
    expect(() => parseProject(JSON.stringify(dup))).toThrow(/duplicate/);
    const bad = JSON.parse(serializeProject(ethene(), { scf: [], hamiltonians: [] }, '0'));
    bad.document.conformer.cartPosByAtomId.a1 = [0, 'x', 0];
    expect(() => parseProject(JSON.stringify(bad))).toThrow(/finite/);
    expect(() => parseProject(' '.repeat(21 * 1024 * 1024))).toThrow(/larger/);
  });
});

describe('xyz', () => {
  it('export → import preserves elements and exact coordinates and reports losses', () => {
    const doc = ethene();
    const ex = exportXyz(doc, ELEMENT_TABLE);
    expect(ex.losses.length).toBeGreaterThan(0);
    const im = importXyz(ex.text, ELEMENT_TABLE, { perceiveBonds: true });
    expect(im.ok).toBe(true);
    if (!im.ok) return;
    expect(im.doc.graph.atoms.map((a) => a.atomicNumber)).toEqual(doc.graph.atoms.map((a) => a.atomicNumber));
    doc.graph.atoms.forEach((a, i) => expect(im.doc.conformer.cartPosByAtomId[`a${i + 1}`]).toEqual(doc.conformer.cartPosByAtomId[a.id]));
    expect(im.report.perceivedBondCount).toBe(5);
    expect(im.doc.graph.bonds.every((b) => b.provenance.origin === 'perceived' && b.order === 'single')).toBe(true);
    expect(im.report.losses.join(' ')).toMatch(/Charge and multiplicity/);
  });

  it('rejects malformed, unsupported and oversized input', () => {
    expect(importXyz('x\n\nH 0 0 0', ELEMENT_TABLE, { perceiveBonds: false }).ok).toBe(false);
    expect(importXyz('2\n\nH 0 0 0', ELEMENT_TABLE, { perceiveBonds: false }).ok).toBe(false);
    const fe = importXyz('1\n\nFe 0 0 0', ELEMENT_TABLE, { perceiveBonds: false });
    expect(!fe.ok && fe.error).toMatch(/Unsupported element/);
    expect(importXyz('1\n\nH 0 nan 0', ELEMENT_TABLE, { perceiveBonds: false }).ok).toBe(false);
    expect(importXyz('1\n\n' + 'H 0 0 0\n'.repeat(400000), ELEMENT_TABLE, { perceiveBonds: false }).ok).toBe(false);
  });
});

describe('lattices in the native project (document schema 2)', () => {
  const a = 2.46;
  const lattice = (): LatticeEntity => ({
    id: 'l3', name: 'Honeycomb', cell: [[a, 0, 0], [a / 2, (a * Math.sqrt(3)) / 2, 0], [0, 0, 10]], periodic: [true, true, false], origin: [0.1, -0.2, 0],
    sites: [{ z: 6, f: [1 / 3, 1 / 3, 0], label: 'A' }, { z: 6, f: [2 / 3, 2 / 3, 0] }], cells: blockCells([0, 0, 0], [3, 2, 0]),
    vacancies: ['1,1,0:0'], substitutions: { '2,0,0:1': 7 }, bondCutoff: 1.6,
    template: { id: 'honeycomb', generator: 'test', params: { a, element: 'C', buckled: false } }, provenance: { origin: 'generated', source: 'test' },
  });
  const withLattice = (): MoleculeDocument => {
    const r = applyCommand(ethene(), { type: 'editLattices', label: 'add', add: [lattice()] });
    if (!r.ok) throw new Error(r.error.message);
    return r.doc;
  };

  it('round-trips lattices exactly and writes schema 2 only when lattices exist', () => {
    const doc = withLattice();
    const text = serializeProject(doc, { scf: [], hamiltonians: [] }, '0.1.0');
    expect(JSON.parse(text).document.schemaVersion).toBe(2);
    expect(parseProject(text).document).toEqual(doc);
    const plain = JSON.parse(serializeProject(ethene(), { scf: [], hamiltonians: [] }, '0.1.0'));
    expect(plain.document.schemaVersion).toBe(1);
    expect('lattices' in plain.document).toBe(false);
  });

  it('rejects inconsistent or malicious lattice data with a path', () => {
    const base = () => JSON.parse(serializeProject(withLattice(), { scf: [], hamiltonians: [] }, '0'));
    const v1 = base(); v1.document.schemaVersion = 1;
    expect(() => parseProject(JSON.stringify(v1))).toThrow(/schema version 2/);
    const overlap = base(); overlap.document.lattices[0].cells.push([0, 1, 0, 0]);
    expect(() => parseProject(JSON.stringify(overlap))).toThrow(/canonical/);
    const ghost = base(); ghost.document.lattices[0].vacancies = ['99,0,0:0'];
    expect(() => parseProject(JSON.stringify(ghost))).toThrow(/vacancy/);
    const bad = base(); bad.document.lattices[0].cell[1] = [a, 0, 0];
    expect(() => parseProject(JSON.stringify(bad))).toThrow(/coplanar/);
    const nan = base(); nan.document.lattices[0].sites[0].f = [0, 'x', 0];
    expect(() => parseProject(JSON.stringify(nan))).toThrow(/sites\[0\]\.f\[1\]/);
    const dup = base(); dup.document.lattices.push(dup.document.lattices[0]);
    expect(() => parseProject(JSON.stringify(dup))).toThrow(/duplicate lattice ID/);
    const huge = base(); huge.document.lattices[0].cells = [[0, 10000, 0, 0]];
    huge.document.lattices[0].sites = Array.from({ length: 20 }, (_, n) => ({ z: 6, f: [n / 20, 0, 0] }));
    huge.document.lattices[0].vacancies = []; huge.document.lattices[0].substitutions = {};
    expect(() => parseProject(JSON.stringify(huge))).toThrow(/exceeds the limit/);
    const proto = base(); proto.document.lattices[0].template.params = JSON.parse('{"__proto__": {"x": 1}}');
    expect(() => parseProject(JSON.stringify(proto))).toThrow(/invalid parameter name/);
    expect(Object.prototype).not.toHaveProperty('x');
  });

  it('exports lattice atoms to XYZ as plain atoms and says what is lost', () => {
    const doc = withLattice();
    const ex = exportXyz(doc, ELEMENT_TABLE);
    const lines = ex.text.trim().split('\n');
    expect(Number(lines[0])).toBe(6 + 4 * 3 * 2 - 1);
    expect(lines.filter((l) => l.startsWith('N ')).length).toBe(1);
    expect(ex.losses.join(' ')).toMatch(/23 atoms of 1 lattice are written as plain atoms/);
    const ti = applyCommand(ethene(), { type: 'editLattices', label: 'add', add: [{ ...lattice(), sites: [{ z: 22, f: [0, 0, 0] }], vacancies: [], substitutions: {} }] });
    if (!ti.ok) throw new Error();
    expect(exportXyz(ti.doc, ELEMENT_TABLE).losses.join(' ')).toMatch(/atomic number 22/);
    expect(exportXyz(ti.doc, ELEMENT_TABLE, { symbolOf: (z) => (z === 22 ? 'Ti' : undefined) }).text).toMatch(/\nTi /);
  });
});
