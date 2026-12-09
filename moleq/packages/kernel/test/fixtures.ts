/** Test-only structures. Analytic geometries, not experimental data. */
import { applyCommand, emptyDocument, type ElementTable, type MoleculeDocument, type Vec3 } from '../src/index.js';

export const ELEMENTS: ElementTable = new Map([
  [1, { atomicNumber: 1, symbol: 'H', covalentRadius: 0.31, typicalValence: 1 }],
  [6, { atomicNumber: 6, symbol: 'C', covalentRadius: 0.76, typicalValence: 4 }],
]);

/** Ideal tetrahedral CH4 with C–H = 1.09 Å (analytic test geometry). */
export function methane(): MoleculeDocument {
  const a = 1.09 / Math.sqrt(3);
  const hs: Vec3[] = [[a, a, a], [-a, -a, a], [-a, a, -a], [a, -a, -a]];
  const r = applyCommand(emptyDocument('mol-test', 'Methane'), {
    type: 'editStructure',
    label: 'Build methane',
    addAtoms: [
      { id: 'a1', atomicNumber: 6, position: [0, 0, 0] },
      ...hs.map((p, i) => ({ id: `a${i + 2}`, atomicNumber: 1, position: p })),
    ],
    addBonds: hs.map((_, i) => ({ id: `b${i + 6}`, atomA: 'a1', atomB: `a${i + 2}`, order: 'single' as const })),
  });
  if (!r.ok) throw new Error(r.error.message);
  return r.doc;
}
