import { latticesOf, rhfIssues, validateDocument, type MoleculeDocument } from '@moleq/kernel';
import { ELEMENT_TABLE, symbolOf } from '@moleq/chemistry-data';
import type { Capabilities } from '@moleq/api-client';

/**
 * Building and computing are separate capabilities: the editor builds every curated element, while the
 * compute service reports (GET /capabilities) the elements its validated method accepts.
 */
export function unsupportedComputeElements(doc: MoleculeDocument, caps: Capabilities | null): number[] {
  if (!caps) return [];
  const ok = new Set(caps.elements);
  return [...new Set(doc.graph.atoms.map((a) => a.atomicNumber))].filter((z) => !ok.has(z)).sort((a, b) => a - b);
}

const listJoin = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Why the structure cannot be calculated by the running service, or null when every element is accepted. */
export function computeElementsMessage(doc: MoleculeDocument, caps: Capabilities | null): string | null {
  const bad = unsupportedComputeElements(doc, caps);
  if (!caps || bad.length === 0) return null;
  return `RHF/STO-3G in this build is validated for ${listJoin(caps.elements.map(symbolOf))} only; this structure contains ${listJoin(bad.map(symbolOf))}. You can still build, edit, save and export it.`;
}

/**
 * Lattices are a design aid (ADR 0005): a finite patch of a crystal is not an isolated molecule, and calculation
 * snapshots never include lattice atoms. So nothing is calculated while the project holds a lattice.
 */
export function latticeComputeMessage(doc: MoleculeDocument): string | null {
  const n = latticesOf(doc).length;
  if (!n) return null;
  return `This project holds ${n === 1 ? 'a crystal lattice, which is' : `${n} crystal lattices, which are`} for design only: calculations treat isolated molecules. Delete the lattice${n === 1 ? '' : 's'} (or undo) to calculate orbitals.`;
}

/**
 * Why RHF cannot run for this structure in this build (unsupported element, electron state, structure error or the
 * service's atom limit), or null when it can. Used for the Calculate button and for automatic calculation.
 */
export function rhfBlockReason(doc: MoleculeDocument, caps: Capabilities | null): string | null {
  const lattices = latticeComputeMessage(doc);
  if (lattices) return lattices;
  if (doc.graph.atoms.length === 0) return 'Add atoms to calculate orbitals.';
  const elements = computeElementsMessage(doc, caps);
  if (elements) return elements;
  const issue = rhfIssues(doc)[0];
  if (issue) return issue.message;
  const err = validateDocument(doc, ELEMENT_TABLE).find((d) => d.severity === 'error');
  if (err) return err.message;
  if (caps && doc.graph.atoms.length > caps.limits.maxAtoms) return `${doc.graph.atoms.length} atoms exceeds the local limit of ${caps.limits.maxAtoms}.`;
  return null;
}
