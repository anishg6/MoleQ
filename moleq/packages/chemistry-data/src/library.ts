import type { BondOrder, MoleculeDocument, Provenance } from '@moleq/kernel';
import libraryJson from '../../../data/library/library.json';

/** The bundled library: six whole molecules and four attachable fragments, available synchronously. */
export interface AttachmentSite {
  readonly id: string;
  readonly anchorAtomId: string;
  readonly leavingAtomIds: readonly string[];
  readonly allowedBondOrders: readonly BondOrder[];
}

export interface LibraryEntry {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly kind: 'wholeMolecule' | 'attachableFragment';
  readonly template: MoleculeDocument;
  readonly attachmentSites: readonly AttachmentSite[];
  readonly provenance: Provenance;
  readonly tags: readonly string[];
}

/** Library entries are deep-frozen: editing an inserted instance never mutates the template. */
export function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object') {
    Object.freeze(x);
    for (const v of Object.values(x as Record<string, unknown>)) deepFreeze(v);
  }
  return x;
}
export const LIBRARY: readonly LibraryEntry[] = deepFreeze(libraryJson.entries as unknown as LibraryEntry[]);
export const LIBRARY_VERSION = libraryJson.libraryVersion;

export function searchLibrary(query: string, kind?: LibraryEntry['kind']): LibraryEntry[] {
  const q = query.trim().toLowerCase();
  return LIBRARY.filter((e) => (!kind || e.kind === kind) && (!q || e.name.toLowerCase().includes(q) || e.id.includes(q) || e.tags.some((t) => t.toLowerCase().includes(q))));
}

