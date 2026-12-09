/**
 * Immutable calculation snapshot: fixed nuclear order (graph atom order), explicit units,
 * electronic state and a versioned canonical hash shared with the Python service.
 */
import type { AtomId, ElectronicState, MoleculeDocument, Vec3 } from './model.js';
import { float64Hex, sha256Hex } from './sha256.js';

export const SNAPSHOT_ENCODING_VERSION = 'moleq-snapshot-v1';

export interface NuclearSite {
  readonly atomId: AtomId;
  readonly atomicNumber: number;
  readonly cartPos: Vec3;
}
export interface CalculationSnapshot {
  readonly moleculeId: string;
  readonly moleculeRevision: number;
  readonly conformerId: string;
  readonly geometryUnit: 'angstrom';
  readonly nuclei: readonly NuclearSite[];
  readonly electronicState: ElectronicState;
  readonly inputHash: string;
}

/**
 * Canonical encoding v1 (must match services/api/app/electronic_structure/snapshot.py):
 *   line 1: "moleq-snapshot-v1"
 *   line 2: "unit:angstrom"
 *   line 3: "charge:<int>"   line 4: "multiplicity:<int>"
 *   then one line per nucleus, in snapshot order: "<atomId>|<Z>|<x hex>|<y hex>|<z hex>"
 * where hex is the big-endian IEEE-754 float64 bytes (-0 normalized to +0). Lines joined by "\n".
 */
export function canonicalSnapshotEncoding(nuclei: readonly NuclearSite[], state: ElectronicState): string {
  const lines = [SNAPSHOT_ENCODING_VERSION, 'unit:angstrom', `charge:${state.charge}`, `multiplicity:${state.multiplicity}`];
  for (const n of nuclei) {
    lines.push(`${n.atomId}|${n.atomicNumber}|${float64Hex(n.cartPos[0])}|${float64Hex(n.cartPos[1])}|${float64Hex(n.cartPos[2])}`);
  }
  return lines.join('\n');
}

export function snapshotHash(nuclei: readonly NuclearSite[], state: ElectronicState): string {
  return sha256Hex(canonicalSnapshotEncoding(nuclei, state));
}

export function createSnapshot(doc: MoleculeDocument): CalculationSnapshot {
  const nuclei: NuclearSite[] = doc.graph.atoms.map((a) => {
    const p = doc.conformer.cartPosByAtomId[a.id];
    if (!p) throw new Error(`Atom ${a.id} has no position; validate before snapshotting.`);
    return { atomId: a.id, atomicNumber: a.atomicNumber, cartPos: [p[0], p[1], p[2]] as const };
  });
  const electronicState = { ...doc.electronicState };
  return Object.freeze({
    moleculeId: doc.id,
    moleculeRevision: doc.revision,
    conformerId: doc.conformer.id,
    geometryUnit: 'angstrom' as const,
    nuclei: Object.freeze(nuclei),
    electronicState: Object.freeze(electronicState),
    inputHash: snapshotHash(nuclei, electronicState),
  });
}
