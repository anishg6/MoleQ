/**
 * Canonical scientific document model (see docs/scientific-data-model.md).
 * Geometry is in Ångström; IDs are stable strings, never array indices.
 */
import type { LatticeEntity } from './lattice.js';

export type Brand<T, B extends string> = T & { readonly __brand: B };
export type AtomId = string;
export type BondId = string;
export type ConformerId = string;
export type MoleculeId = string;

export type Vec3 = readonly [number, number, number];
export type BondOrder = 'single' | 'double' | 'triple' | 'aromatic';
export type Origin = 'user' | 'imported' | 'perceived' | 'generated' | 'library';

export interface Provenance {
  readonly origin: Origin;
  readonly source?: string;
  readonly sourceVersion?: string;
  readonly license?: string;
  readonly software?: string;
  readonly seed?: number;
}

export interface Atom {
  readonly id: AtomId;
  readonly atomicNumber: number;
  readonly formalCharge?: number;
  readonly provenance: Provenance;
}

export interface Bond {
  readonly id: BondId;
  readonly atomA: AtomId;
  readonly atomB: AtomId;
  readonly order: BondOrder;
  readonly provenance: Provenance;
}

export interface ChemicalGraph {
  readonly revision: number;
  readonly atoms: readonly Atom[];
  readonly bonds: readonly Bond[];
}

export interface Conformer {
  readonly id: ConformerId;
  readonly graphRevision: number;
  readonly geometryRevision: number;
  readonly unit: 'angstrom';
  readonly cartPosByAtomId: Readonly<Record<AtomId, Vec3>>;
  readonly provenance: Provenance;
}

export interface ElectronicState {
  /** Signed integer; positive means electrons removed. */
  readonly charge: number;
  /** 2S+1, positive integer. */
  readonly multiplicity: number;
}

export interface MoleculeDocument {
  /** 1: molecule only; 2: the document also holds lattices (older readers reject it instead of dropping them). */
  readonly schemaVersion: 1 | 2;
  readonly id: MoleculeId;
  /** Advances monotonically on every committed change, including undo/redo. */
  readonly revision: number;
  /** Monotonic counter used to mint fresh atom/bond IDs; never reused. */
  readonly nextSerial: number;
  readonly name: string;
  readonly graph: ChemicalGraph;
  readonly conformer: Conformer;
  readonly electronicState: ElectronicState;
  /**
   * Crystal lattices designed in the same view (see lattice.ts). Absent or empty for a molecule-only document;
   * saved as document schema version 2 when present. Not part of calculation snapshots.
   */
  readonly lattices?: readonly LatticeEntity[];
}

export function emptyDocument(id: MoleculeId = 'mol-1', name = 'Untitled molecule'): MoleculeDocument {
  return {
    schemaVersion: 1,
    id,
    revision: 0,
    nextSerial: 1,
    name,
    graph: { revision: 0, atoms: [], bonds: [] },
    conformer: {
      id: 'conf-1',
      graphRevision: 0,
      geometryRevision: 0,
      unit: 'angstrom',
      cartPosByAtomId: {},
      provenance: { origin: 'user' },
    },
    electronicState: { charge: 0, multiplicity: 1 },
  };
}

/** Mint `count` fresh IDs with the given prefix (a atom, b bond, l lattice) starting from the document serial. */
export function mintIds(doc: Pick<MoleculeDocument, 'nextSerial'>, prefix: 'a' | 'b' | 'l', count: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) ids.push(`${prefix}${doc.nextSerial + i}`);
  return ids;
}

export function atomById(doc: MoleculeDocument, id: AtomId): Atom | undefined {
  return doc.graph.atoms.find((a) => a.id === id);
}

export function positionOf(doc: MoleculeDocument, id: AtomId): Vec3 | undefined {
  return doc.conformer.cartPosByAtomId[id];
}

export function bondBetween(doc: MoleculeDocument, a: AtomId, b: AtomId): Bond | undefined {
  return doc.graph.bonds.find((x) => (x.atomA === a && x.atomB === b) || (x.atomA === b && x.atomB === a));
}

export function neighbors(doc: MoleculeDocument, id: AtomId): AtomId[] {
  const out: AtomId[] = [];
  for (const b of doc.graph.bonds) {
    if (b.atomA === id) out.push(b.atomB);
    else if (b.atomB === id) out.push(b.atomA);
  }
  return out;
}

export function bondOrderValue(order: BondOrder): number {
  switch (order) {
    case 'single': return 1;
    case 'double': return 2;
    case 'triple': return 3;
    case 'aromatic': return 1.5;
  }
}
