import { readFileSync, readdirSync, statSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { electronSummary, hillFormula, rhfIssues, validateDocument } from '@moleq/kernel';
import {
  ELEMENT_TABLE, LIBRARY, SUPPORTED_ATOMIC_NUMBERS, catalogIndexIfLoaded, expandCatalogMolecule, libraryEntryIfLoaded,
  loadCatalogIndex, loadLibraryEntry, searchCatalog, type CatalogIndex,
} from '../src/index.js';

const DATA = new URL('../../../data/library/catalog/', import.meta.url);
const SRC = new URL('../src/', import.meta.url);
/** Size budgets that keep the catalog off the start-up path: the index is one small lazy chunk, molecules are tiny. */
const INDEX_BUDGET_BYTES = 100_000;
const MOLECULE_BUDGET_BYTES = 8_000;

describe('molecule catalog loading', () => {
  it('nothing is loaded at import time; the index loads on demand and is shared', async () => {
    expect(catalogIndexIfLoaded()).toBeNull();
    const [a, b] = await Promise.all([loadCatalogIndex(), loadCatalogIndex()]);
    expect(a).toBe(b);
    expect(catalogIndexIfLoaded()).toBe(a);
  });

  it('bundled entries resolve synchronously; catalog molecules only after loading, once', async () => {
    expect(libraryEntryIfLoaded('benzene')).toBe(LIBRARY.find((e) => e.id === 'benzene'));
    expect(libraryEntryIfLoaded('naphthalene')).toBeUndefined();
    const p1 = loadLibraryEntry('naphthalene');
    const p2 = loadLibraryEntry('naphthalene');
    const [e1, e2] = await Promise.all([p1, p2]);
    expect(e1).toBe(e2);
    expect(libraryEntryIfLoaded('naphthalene')).toBe(e1);
    await expect(loadLibraryEntry('no-such-molecule')).rejects.toThrow();
    await expect(loadLibraryEntry('../library')).rejects.toThrow('Unknown library molecule');
  });

  it('catalog data and the per-molecule loader map stay out of the start-up bundle', () => {
    for (const f of readdirSync(SRC)) {
      const text = readFileSync(new URL(f, SRC), 'utf8');
      expect(text, f).not.toMatch(/^\s*import\s[^;]*catalog\/(index|molecules)/m);
      // Only catalog-files.ts names the data files, and it is only ever imported dynamically.
      if (f !== 'catalog-files.ts') expect(text, f).not.toMatch(/catalog\/(index|molecules)/);
      expect(text, f).not.toMatch(/^\s*(import|export)\s[^;]*catalog-files/m);
    }
  });
});

describe('molecule catalog contents', () => {
  let index: CatalogIndex;
  let catalogOnly: CatalogIndex['entries'];
  beforeAll(async () => {
    index = await loadCatalogIndex();
    catalogOnly = index.entries.filter((e) => !e.bundled);
  });

  it('index is consistent: unique ids, declared non-empty categories, bundled entries match the bundled library', () => {
    const ids = index.entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(index.entries.length).toBeGreaterThan(400);
    const declared = index.categories.map((c) => c.id);
    for (const c of declared) expect(index.entries.some((e) => e.category === c), c).toBe(true);
    for (const e of index.entries) {
      expect(declared).toContain(e.category);
      expect(e.elements.every((z) => SUPPORTED_ATOMIC_NUMBERS.includes(z)), e.id).toBe(true);
      const core = LIBRARY.find((x) => x.id === e.id);
      if (e.bundled) {
        expect(core?.kind, e.id).toBe('wholeMolecule');
        expect(hillFormula(core!.template, ELEMENT_TABLE)).toBe(e.formula);
        expect(core!.template.graph.atoms).toHaveLength(e.atomCount);
      } else {
        expect(core, `${e.id} must not shadow a bundled entry`).toBeUndefined();
        expect(e.pubchemCid, e.id).toBeGreaterThan(0);
      }
    }
  });

  it('every catalog molecule loads, validates with no diagnostics and matches its index row', async () => {
    const entries = await Promise.all(catalogOnly.map((e) => loadLibraryEntry(e.id)));
    entries.forEach((entry, i) => {
      const row = catalogOnly[i]!;
      const doc = entry.template;
      expect(validateDocument(doc, ELEMENT_TABLE), row.id).toEqual([]);
      expect(hillFormula(doc, ELEMENT_TABLE), row.id).toBe(row.formula);
      expect(doc.graph.atoms, row.id).toHaveLength(row.atomCount);
      expect([...new Set(doc.graph.atoms.map((a) => a.atomicNumber))].sort((a, b) => a - b), row.id).toEqual(row.elements);
      expect(doc.graph.bonds.every((b) => b.order !== 'aromatic'), `${row.id} is stored with Kekulé bonds`).toBe(true);
      expect(doc.graph.atoms.reduce((s, a) => s + (a.formalCharge ?? 0), 0), `${row.id} is neutral`).toBe(0);
      expect(electronSummary(doc).electrons % 2, `${row.id} has an even electron count`).toBe(0);
      expect(rhfIssues(doc), row.id).toEqual([]);
      expect(entry.provenance.software).toBe('RDKit');
      expect(entry.provenance.seed).toBeTypeOf('number');
      expect(entry.provenance.source, row.id).toContain(`PubChem CID ${row.pubchemCid}`);
      expect(entry.name).toBe(row.name);
      expect(Object.isFrozen(doc.conformer.cartPosByAtomId), row.id).toBe(true);
    });
    // Charge-separated groups survive as formal charges (nitro N+ / O-).
    const nitro = entries.find((e) => e.id === 'nitrobenzene')!;
    expect(nitro.template.graph.atoms.map((a) => a.formalCharge ?? 0).filter(Boolean).sort()).toEqual([-1, 1]);
  });

  it('file sizes stay within the latency budgets and there are no stray files', () => {
    expect(statSync(new URL('index.json', DATA)).size).toBeLessThan(INDEX_BUDGET_BYTES);
    const files = readdirSync(new URL('molecules/', DATA)).filter((f) => f.endsWith('.json'));
    expect(files.sort()).toEqual(catalogOnly.map((e) => `${e.id}.json`).sort());
    for (const f of files) expect(statSync(new URL(`molecules/${f}`, DATA)).size, f).toBeLessThan(MOLECULE_BUDGET_BYTES);
  });

  it('search ranks exact names, formulas and synonyms first and folds case, accents and the minus sign', () => {
    const top = (q: string, c?: string) => searchCatalog(index, q, c)[0]?.id;
    expect(top('caffeine')).toBe('caffeine');
    expect(top('C8H10N4O2')).toBe('caffeine');
    expect(top('c8h10n4o2')).toBe('caffeine');
    expect(top('acetaminophen')).toBe('paracetamol');
    expect(top('ethylene')).toBe('ethene');
    expect(top('vitamin C')).toBe('ascorbic-acid');
    expect(top('beta-carotene')).toBe('beta-carotene');
    expect(top('(-)-menthol')).toBe('menthol');
    expect(searchCatalog(index, 'steroid').map((e) => e.id)).toContain('cholesterol');
    expect(searchCatalog(index, '')).toHaveLength(index.entries.length);
    expect(searchCatalog(index, '', 'amino-acids')).toHaveLength(20);
    expect(searchCatalog(index, 'zzzz-not-a-molecule')).toEqual([]);
  });
});

describe('catalog molecule files are validated, never repaired', () => {
  const good = {
    formatVersion: 1, id: 'test', version: 1, name: 'Test', geometryUnit: 'angstrom', atoms: [1, 1],
    xyz: [[0, 0, 0], [0, 0, 0.74]], bonds: [[0, 1, 1]],
    provenance: { origin: 'generated', source: 'test', software: 'RDKit', sourceVersion: 'x', seed: 1, license: 'test' },
  };
  it('a well-formed file expands to a frozen whole-molecule entry with a1/b3 ids', () => {
    const e = expandCatalogMolecule(good, 'test');
    expect(e.kind).toBe('wholeMolecule');
    expect(e.template.graph.atoms.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(e.template.graph.bonds[0]).toMatchObject({ id: 'b3', atomA: 'a1', atomB: 'a2', order: 'single' });
    expect(Object.isFrozen(e)).toBe(true);
  });
  it.each([
    ['another id', { id: 'other' }],
    ['an unknown format', { formatVersion: 2 }],
    ['a different unit', { geometryUnit: 'bohr' }],
    ['an unsupported element', { atoms: [1, 26] }],
    ['a missing coordinate', { xyz: [[0, 0, 0]] }],
    ['a non-finite coordinate', { xyz: [[0, 0, 0], [0, 0, null]] }],
    ['a bond to a missing atom', { bonds: [[0, 2, 1]] }],
    ['an aromatic or unknown bond order', { bonds: [[0, 1, 4]] }],
    ['a self bond', { bonds: [[1, 1, 1]] }],
    ['a duplicate bond', { bonds: [[0, 1, 1], [1, 0, 1]] }],
    ['a fractional formal charge', { formalCharges: { 0: 0.5 } }],
    ['incomplete provenance', { provenance: { origin: 'generated' } }],
  ])('rejects %s', (_why, patch) => {
    expect(() => expandCatalogMolecule({ ...good, ...patch }, 'test')).toThrow('is invalid');
  });
});
