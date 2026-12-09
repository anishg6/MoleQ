/** Derived geometric measurements over the chemical graph (pure; Å and radians). */
import { angle } from './geometry.js';
import type { AtomId, MoleculeDocument, Vec3 } from './model.js';

export interface BondAngle {
  /** Atom shared by both bonds (the angle's vertex). */
  readonly vertex: AtomId;
  readonly a: AtomId;
  readonly c: AtomId;
  /** Angle a–vertex–c in radians, in [0, π]. */
  readonly radians: number;
}

/**
 * Every angle between two bonds that share an atom. Connectivity comes from the explicit graph,
 * never from interatomic distance. Order is deterministic: vertices in document atom order, then
 * neighbor pairs in bond order. Undefined angles (coincident atoms) are omitted, never NaN.
 * `positions` defaults to the committed conformer; pass display positions for live previews.
 */
export function bondAngles(
  doc: MoleculeDocument,
  positions: Readonly<Record<AtomId, Vec3>> = doc.conformer.cartPosByAtomId,
): BondAngle[] {
  const adjacency = new Map<AtomId, AtomId[]>();
  const link = (from: AtomId, to: AtomId) => {
    const list = adjacency.get(from);
    if (list) list.push(to); else adjacency.set(from, [to]);
  };
  for (const b of doc.graph.bonds) { link(b.atomA, b.atomB); link(b.atomB, b.atomA); }

  const out: BondAngle[] = [];
  for (const atom of doc.graph.atoms) {
    const ligands = adjacency.get(atom.id);
    const pv = positions[atom.id];
    if (!ligands || ligands.length < 2 || !pv) continue;
    for (let i = 0; i < ligands.length; i++) {
      for (let j = i + 1; j < ligands.length; j++) {
        const a = ligands[i]!, c = ligands[j]!;
        const pa = positions[a], pc = positions[c];
        if (!pa || !pc) continue;
        const r = angle(pa, pv, pc);
        if (r.ok) out.push({ vertex: atom.id, a, c, radians: r.value });
      }
    }
  }
  return out;
}
