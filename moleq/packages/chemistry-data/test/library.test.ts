import { describe, expect, it } from 'vitest';
import { electronSummary, hillFormula, neighbors, validateDocument } from '@moleq/kernel';
import { ELEMENT_TABLE, LIBRARY, searchLibrary } from '../src/index.js';

describe('curated library', () => {
  it('every entry validates, has explicit H, provenance and expected formula', () => {
    const formulas: Record<string, string> = { hydrogen: 'H2', methane: 'CH4', ethane: 'C2H6', ethene: 'C2H4', acetylene: 'C2H2', benzene: 'C6H6', methyl: 'CH4', vinyl: 'C2H4', ethynyl: 'C2H2', phenyl: 'C6H6' };
    for (const e of LIBRARY) {
      const diags = validateDocument(e.template, ELEMENT_TABLE);
      expect(diags.filter((d) => d.severity !== 'info'), e.id).toEqual([]);
      expect(diags, e.id).toEqual([]); // no open valence: all hydrogens explicit
      expect(hillFormula(e.template, ELEMENT_TABLE)).toBe(formulas[e.id]);
      expect(e.provenance.software).toBe('RDKit');
      expect(e.provenance.seed).toBeTypeOf('number');
      expect(electronSummary(e.template).electrons % 2).toBe(0);
    }
  });
  it('fragments have valid terminal leaving atoms bonded to the anchor', () => {
    for (const e of LIBRARY.filter((x) => x.kind === 'attachableFragment')) {
      expect(e.attachmentSites.length).toBeGreaterThan(0);
      for (const s of e.attachmentSites) {
        const nb = neighbors(e.template, s.anchorAtomId);
        for (const l of s.leavingAtomIds) {
          expect(nb).toContain(l);
          expect(neighbors(e.template, l)).toEqual([s.anchorAtomId]);
        }
      }
    }
  });
  it('templates are frozen', () => {
    expect(Object.isFrozen(LIBRARY[0]!.template.conformer.cartPosByAtomId)).toBe(true);
  });
  it('search by name, formula tag and kind', () => {
    expect(searchLibrary('ethylene').map((e) => e.id)).toEqual(['ethene']);
    expect(searchLibrary('C6H6', 'wholeMolecule').map((e) => e.id)).toEqual(['benzene']);
    expect(searchLibrary('', 'attachableFragment')).toHaveLength(4);
  });
});
