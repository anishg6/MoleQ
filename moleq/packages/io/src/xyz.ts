/**
 * XYZ format: element symbols + Cartesian coordinates in Å only. Not lossless:
 * bonds, bond orders, atom IDs, charge, multiplicity and provenance are not part of XYZ.
 */
import { distance, emptyDocument, expandLattice, latticesOf, type Atom, type Bond, type ElementTable, type MoleculeDocument, type Vec3 } from '@moleq/kernel';

export const MAX_XYZ_BYTES = 2 * 1024 * 1024;
export const MAX_XYZ_ATOMS = 2000;
/** Bond perception: bonded if d < factor × (r_cov,A + r_cov,B). Heuristic, marked 'perceived'. */
export const PERCEPTION_FACTOR = 1.2;

export interface XyzExport { readonly text: string; readonly losses: readonly string[] }

/**
 * Molecule atoms first (document order), then the atoms each lattice generates (lattice order, then the kernel's
 * expansion order). `symbolOf` names elements beyond the editor's table (lattice materials); an element without a
 * symbol is written as its atomic number and reported as a loss.
 */
export function exportXyz(doc: MoleculeDocument, elements: ElementTable, opts: { symbolOf?: (z: number) => string | undefined } = {}): XyzExport {
  const lattices = latticesOf(doc);
  const expanded = lattices.map(expandLattice);
  const latticeAtoms = expanded.reduce((n, x) => n + x.count, 0);
  const total = doc.graph.atoms.length + latticeAtoms;
  const lines = [String(total), `${doc.name.replace(/[\r\n]/g, ' ')} | units=angstrom | MoleQ export (charge/multiplicity not stored in XYZ)${lattices.length ? ` | ${latticeAtoms} lattice atoms` : ''}`];
  const unnamed = new Set<number>();
  const symbol = (z: number) => {
    const sym = elements.get(z)?.symbol ?? opts.symbolOf?.(z);
    if (sym) return sym;
    unnamed.add(z);
    return String(z);
  };
  // String(x) is the shortest round-trip float64 representation.
  const line = (z: number, x: number, y: number, w: number) => `${symbol(z).padEnd(2)} ${String(x)} ${String(y)} ${String(w)}`;
  for (const a of doc.graph.atoms) {
    const p = doc.conformer.cartPosByAtomId[a.id]!;
    lines.push(line(a.atomicNumber, p[0], p[1], p[2]));
  }
  for (const x of expanded)
    for (let n = 0; n < x.count; n++) lines.push(line(x.atomicNumbers[n]!, x.positions[3 * n]!, x.positions[3 * n + 1]!, x.positions[3 * n + 2]!));
  const losses = ['Bonds and bond orders are not written.', 'Atom IDs are not preserved.', `Charge (${doc.electronicState.charge}) and multiplicity (${doc.electronicState.multiplicity}) are not stored.`, 'Provenance is not stored.'];
  if (lattices.length)
    losses.push(`${latticeAtoms} atoms of ${lattices.length} lattice${lattices.length === 1 ? '' : 's'} are written as plain atoms: cell vectors, periodic axes, included cells, vacancies, substitutions and template parameters are not stored (the project file keeps them).`);
  if (unnamed.size) losses.push(`No element symbol for atomic number ${[...unnamed].sort((a, b) => a - b).join(', ')}: written as numbers.`);
  return { text: lines.join('\n') + '\n', losses };
}

export interface XyzImportReport {
  readonly atomCount: number;
  readonly units: 'angstrom';
  readonly perceivedBondCount: number;
  readonly losses: readonly string[];
  readonly warnings: readonly string[];
  readonly comment: string;
}
export type XyzImportResult =
  | { readonly ok: true; readonly doc: MoleculeDocument; readonly report: XyzImportReport }
  | { readonly ok: false; readonly error: string; readonly line?: number };

export function importXyz(text: string, elements: ElementTable, opts: { perceiveBonds: boolean; name?: string; source?: string }): XyzImportResult {
  if (text.length > MAX_XYZ_BYTES) return { ok: false, error: `File larger than ${MAX_XYZ_BYTES} bytes.` };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const n = Number((lines[0] ?? '').trim());
  if (!Number.isInteger(n) || n < 1) return { ok: false, error: 'First line must be a positive atom count.', line: 1 };
  if (n > MAX_XYZ_ATOMS) return { ok: false, error: `More than ${MAX_XYZ_ATOMS} atoms.`, line: 1 };
  if (lines.length < n + 2) return { ok: false, error: `Expected ${n} atom lines, file is too short.` };
  const comment = (lines[1] ?? '').slice(0, 200);
  const bySymbol = new Map<string, number>();
  for (const e of elements.values()) bySymbol.set(e.symbol.toLowerCase(), e.atomicNumber);
  const atoms: Atom[] = [];
  const pos: Record<string, Vec3> = {};
  const source = opts.source ?? 'XYZ file';
  for (let i = 0; i < n; i++) {
    const parts = (lines[i + 2] ?? '').trim().split(/\s+/);
    if (parts.length < 4) return { ok: false, error: `Atom line must be "Symbol x y z".`, line: i + 3 };
    const tok = parts[0]!;
    const z = /^\d+$/.test(tok) ? Number(tok) : bySymbol.get(tok.toLowerCase());
    if (z === undefined || !elements.has(z)) return { ok: false, error: `Unsupported element "${tok}". Supported: ${[...elements.values()].map((e) => e.symbol).join(', ')}.`, line: i + 3 };
    const xyz = parts.slice(1, 4).map(Number);
    if (!xyz.every(Number.isFinite)) return { ok: false, error: 'Coordinates must be finite numbers.', line: i + 3 };
    const id = `a${i + 1}`;
    atoms.push({ id, atomicNumber: z, provenance: { origin: 'imported', source } });
    pos[id] = [xyz[0]!, xyz[1]!, xyz[2]!];
  }
  const warnings: string[] = [];
  const extra = lines.slice(n + 2).filter((l) => l.trim()).length;
  if (extra > 0) warnings.push('Only the first frame was imported; additional lines were ignored.');
  const bonds: Bond[] = [];
  let serial = n + 1;
  if (opts.perceiveBonds) {
    for (let i = 0; i < atoms.length; i++)
      for (let j = i + 1; j < atoms.length; j++) {
        const a = atoms[i]!, b = atoms[j]!;
        const r = (elements.get(a.atomicNumber)?.covalentRadius ?? 0.75) + (elements.get(b.atomicNumber)?.covalentRadius ?? 0.75);
        const d = distance(pos[a.id]!, pos[b.id]!);
        if (d > 0.4 && d < PERCEPTION_FACTOR * r)
          bonds.push({ id: `b${serial++}`, atomA: a.id, atomB: b.id, order: 'single', provenance: { origin: 'perceived', source: `distance < ${PERCEPTION_FACTOR}×covalent radii` } });
      }
  }
  const base = emptyDocument('mol-1', opts.name ?? (comment.split('|')[0]!.trim() || 'Imported XYZ'));
  const doc: MoleculeDocument = {
    ...base,
    nextSerial: serial,
    graph: { revision: 0, atoms, bonds },
    conformer: { ...base.conformer, cartPosByAtomId: pos, provenance: { origin: 'imported', source } },
  };
  const losses = [
    'XYZ has no bonds: ' + (opts.perceiveBonds ? `${bonds.length} bonds perceived from distances, all as single (orders unknown).` : 'no bonds created.'),
    'Charge and multiplicity are not in XYZ: defaulted to neutral singlet, please confirm.',
    'Atom IDs were assigned in file order.',
  ];
  return { ok: true, doc, report: { atomCount: n, units: 'angstrom', perceivedBondCount: bonds.length, losses, warnings, comment } };
}
