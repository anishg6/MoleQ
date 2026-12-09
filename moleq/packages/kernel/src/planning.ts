/**
 * Pure planners that turn user intent into a single atomic `editStructure` command plus
 * preview data. Planners never mutate documents; the editor shows the preview and commits.
 */
import type { Command, NewAtom, NewBond } from './commands.js';
import {
  add, applyMat3, axisAngle, centroid, cross, distance, dot, isProperRotation, mulMat3, normalize, norm, perpendicular,
  rotateAbout, rotationBetween, scale, sub, type Mat3,
} from './geometry.js';
import { mintIds, neighbors, type AtomId, type BondOrder, type MoleculeDocument, type Provenance, type Vec3 } from './model.js';

export interface PlanWarning { readonly code: string; readonly message: string; readonly atomIds?: readonly AtomId[] }
export type Plan =
  | { readonly ok: true; readonly command: Extract<Command, { type: 'editStructure' }>; readonly warnings: readonly PlanWarning[]; readonly newAtomIds: readonly AtomId[] }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Atoms closer than this (Å) to existing atoms in a preview are reported as collisions. */
export const COLLISION_DISTANCE = 0.9;

function collisions(doc: MoleculeDocument, added: readonly NewAtom[], ignore: ReadonlySet<AtomId>): PlanWarning[] {
  const out: PlanWarning[] = [];
  for (const n of added) {
    for (const a of doc.graph.atoms) {
      if (ignore.has(a.id)) continue;
      const p = doc.conformer.cartPosByAtomId[a.id];
      if (p && distance(p, n.position) < COLLISION_DISTANCE) {
        out.push({ code: 'COLLISION', message: `New atom ${n.id} is ${distance(p, n.position).toFixed(2)} Å from ${a.id}.`, atomIds: [a.id] });
      }
    }
  }
  return out;
}

/** Clone a template with fresh IDs, applying a rigid transform p -> origin + R (p - pivot). */
function cloneTemplate(
  doc: MoleculeDocument,
  template: MoleculeDocument,
  transform: (p: Vec3) => Vec3,
  exclude: ReadonlySet<AtomId>,
  provenance: Provenance,
): { atoms: NewAtom[]; bonds: NewBond[]; idMap: Map<AtomId, AtomId> } {
  const keep = template.graph.atoms.filter((a) => !exclude.has(a.id));
  const atomIds = mintIds(doc, 'a', keep.length);
  const idMap = new Map<AtomId, AtomId>(keep.map((a, i) => [a.id, atomIds[i]!]));
  const keptBonds = template.graph.bonds.filter((b) => idMap.has(b.atomA) && idMap.has(b.atomB));
  const bondIds = mintIds({ nextSerial: doc.nextSerial + keep.length }, 'b', keptBonds.length);
  const atoms: NewAtom[] = keep.map((a) => ({
    id: idMap.get(a.id)!,
    atomicNumber: a.atomicNumber,
    position: transform(template.conformer.cartPosByAtomId[a.id]!),
    ...(a.formalCharge ? { formalCharge: a.formalCharge } : {}),
    provenance,
  }));
  const bonds: NewBond[] = keptBonds.map((b, i) => ({
    id: bondIds[i]!, atomA: idMap.get(b.atomA)!, atomB: idMap.get(b.atomB)!, order: b.order, provenance,
  }));
  return { atoms, bonds, idMap };
}

/** Bounding-box placement point to the +x side of existing atoms (for disconnected inserts). */
export function suggestInsertCenter(doc: MoleculeDocument, template: MoleculeDocument, gap = 2.5): Vec3 {
  const cur = Object.values(doc.conformer.cartPosByAtomId);
  if (cur.length === 0) return [0, 0, 0];
  const maxX = Math.max(...cur.map((p) => p[0]));
  const tpl = Object.values(template.conformer.cartPosByAtomId);
  const c = centroid(tpl);
  const halfWidth = tpl.length ? Math.max(...tpl.map((p) => p[0] - c[0])) : 0;
  const cy = centroid(cur);
  return [maxX + gap + halfWidth, cy[1], cy[2]];
}

/** Insert a whole molecule as a new disconnected component with fresh IDs (rigid translation + optional rotation). */
export function planInsertMolecule(
  doc: MoleculeDocument,
  template: MoleculeDocument,
  center: Vec3,
  provenance: Provenance,
  rotationAboutZ = 0,
): Plan {
  if (template.graph.atoms.length === 0) return { ok: false, code: 'EMPTY_TEMPLATE', message: 'Template has no atoms.' };
  const c = centroid(Object.values(template.conformer.cartPosByAtomId));
  const R = axisAngle([0, 0, 1], rotationAboutZ);
  const { atoms, bonds } = cloneTemplate(doc, template, (p) => add(center, applyMat3(R, sub(p, c))), new Set(), provenance);
  return {
    ok: true,
    command: { type: 'editStructure', label: `Insert ${template.name}`, addAtoms: atoms, addBonds: bonds },
    warnings: collisions(doc, atoms, new Set()),
    newAtomIds: atoms.map((a) => a.id),
  };
}

export interface AttachmentRequest {
  readonly targetAnchorId: AtomId;
  readonly targetLeavingIds: readonly AtomId[];
  readonly fragment: MoleculeDocument;
  readonly fragmentAnchorId: AtomId;
  readonly fragmentLeavingIds: readonly AtomId[];
  readonly bondOrder: BondOrder;
  /** Å, anchor–anchor distance of the new bond. */
  readonly bondLength: number;
  /** Rotation about the new bond axis, radians. */
  readonly torsion: number;
  readonly provenance: Provenance;
}

/**
 * Attach a fragment: remove leaving atoms on both sides, place the fragment so its
 * leaving direction points back at the target anchor, create the new bond. One transaction.
 */
export function planAttachment(doc: MoleculeDocument, req: AttachmentRequest): Plan {
  const T = doc.conformer.cartPosByAtomId[req.targetAnchorId];
  if (!T) return { ok: false, code: 'UNKNOWN_ATOM', message: 'Target anchor atom does not exist.' };
  const targetNeighbors = new Set(neighbors(doc, req.targetAnchorId));
  for (const l of req.targetLeavingIds) {
    if (!targetNeighbors.has(l)) return { ok: false, code: 'INVALID_LEAVING_ATOM', message: `Leaving atom ${l} is not bonded to the target anchor.` };
    if (neighbors(doc, l).length !== 1) return { ok: false, code: 'INVALID_LEAVING_ATOM', message: `Leaving atom ${l} must be terminal.` };
  }
  if (req.targetLeavingIds.includes(req.targetAnchorId)) return { ok: false, code: 'INVALID_LEAVING_ATOM', message: 'Anchor cannot be a leaving atom.' };
  const frag = req.fragment;
  const F = frag.conformer.cartPosByAtomId[req.fragmentAnchorId];
  if (!F) return { ok: false, code: 'INVALID_FRAGMENT', message: 'Fragment anchor missing.' };
  if (req.fragmentLeavingIds.includes(req.fragmentAnchorId)) return { ok: false, code: 'INVALID_FRAGMENT', message: 'Fragment anchor cannot leave.' };
  if (!(req.bondLength > 0.4 && Number.isFinite(req.bondLength))) return { ok: false, code: 'INVALID_BOND_LENGTH', message: 'Bond length must be finite and > 0.4 Å.' };

  // Direction of the new bond from the target anchor.
  let u: Vec3 | null = null;
  if (req.targetLeavingIds.length > 0) {
    u = normalize(sub(centroid(req.targetLeavingIds.map((id) => doc.conformer.cartPosByAtomId[id]!)), T));
  } else {
    const ns = [...targetNeighbors].map((id) => normalize(sub(doc.conformer.cartPosByAtomId[id]!, T))).filter((x): x is Vec3 => !!x);
    u = ns.length ? normalize(scale(ns.reduce((s, v) => add(s, v), [0, 0, 0] as Vec3), -1)) ?? perpendicular(ns[0]!) : [1, 0, 0];
  }
  if (!u) return { ok: false, code: 'DEGENERATE_GEOMETRY', message: 'Cannot determine attachment direction.' };

  // Fragment outward direction (anchor -> leaving atoms).
  let v: Vec3 | null = null;
  if (req.fragmentLeavingIds.length > 0) {
    v = normalize(sub(centroid(req.fragmentLeavingIds.map((id) => frag.conformer.cartPosByAtomId[id]!)), F));
  } else {
    const ns = neighbors(frag, req.fragmentAnchorId).map((id) => normalize(sub(frag.conformer.cartPosByAtomId[id]!, F))).filter((x): x is Vec3 => !!x);
    v = ns.length ? normalize(scale(ns.reduce((s, w) => add(s, w), [0, 0, 0] as Vec3), -1)) : [1, 0, 0];
  }
  if (!v) return { ok: false, code: 'DEGENERATE_GEOMETRY', message: 'Cannot determine fragment direction.' };

  const R = mulMat3(axisAngle(u, req.torsion), rotationBetween(v, scale(u, -1)));
  const newAnchorPos = add(T, scale(u, req.bondLength));
  const { atoms, bonds, idMap } = cloneTemplate(
    doc, frag, (p) => add(newAnchorPos, applyMat3(R, sub(p, F))), new Set(req.fragmentLeavingIds), req.provenance,
  );
  const newAnchorId = idMap.get(req.fragmentAnchorId)!;
  const newBondId = mintIds({ nextSerial: doc.nextSerial + atoms.length + bonds.length }, 'b', 1)[0]!;
  const ignore = new Set<AtomId>([req.targetAnchorId, ...req.targetLeavingIds]);
  const warnings = collisions(doc, atoms, ignore);
  return {
    ok: true,
    command: {
      type: 'editStructure',
      label: `Attach ${frag.name}`,
      removeAtomIds: req.targetLeavingIds,
      addAtoms: atoms,
      addBonds: [...bonds, { id: newBondId, atomA: req.targetAnchorId, atomB: newAnchorId, order: req.bondOrder, provenance: { origin: 'user' } }],
    },
    warnings,
    newAtomIds: atoms.map((a) => a.id),
  };
}

/**
 * Proposed position for a new atom bonded to `anchorId`, pointing away from existing neighbors.
 * This is a placement proposal for preview, not an optimized geometry.
 */
export function proposeBondedPosition(doc: MoleculeDocument, anchorId: AtomId, bondLength: number): Vec3 | null {
  const A = doc.conformer.cartPosByAtomId[anchorId];
  if (!A) return null;
  const ns = neighbors(doc, anchorId).map((id) => normalize(sub(doc.conformer.cartPosByAtomId[id]!, A))).filter((x): x is Vec3 => !!x);
  let dir: Vec3;
  if (ns.length === 0) dir = [1, 0, 0];
  else if (ns.length === 1) {
    const n0 = ns[0]!;
    // Tetrahedral-like 109.47° from the existing bond, in a plane containing a second neighbor if any.
    const nb = neighbors(doc, neighbors(doc, anchorId)[0]!).filter((id) => id !== anchorId);
    let perp = perpendicular(n0);
    if (nb.length) {
      const ref = sub(doc.conformer.cartPosByAtomId[nb[0]!]!, A);
      const inPlane = normalize(sub(ref, scale(n0, dot(ref, n0))));
      if (inPlane) perp = scale(inPlane, -1);
    }
    const theta = (109.4712 * Math.PI) / 180;
    dir = normalize(add(scale(n0, Math.cos(theta)), scale(perp, Math.sin(theta)))) ?? perp;
  } else {
    const s = ns.reduce((acc, w) => add(acc, w), [0, 0, 0] as Vec3);
    if (norm(s) < 1e-6) dir = normalize(cross(ns[0]!, ns[1] ?? perpendicular(ns[0]!))) ?? perpendicular(ns[0]!);
    else dir = normalize(scale(s, -1))!;
  }
  return add(A, scale(dir, bondLength));
}

/** Atoms on `movingId`'s side of the a–b bond; `cyclic` if a and b stay connected without it. */
export function sideOfBond(doc: MoleculeDocument, fixedId: AtomId, movingId: AtomId): { atoms: AtomId[]; cyclic: boolean } {
  const seen = new Set<AtomId>([movingId]);
  const stack = [movingId];
  while (stack.length) {
    const x = stack.pop()!;
    for (const y of neighbors(doc, x)) {
      if (x === movingId && y === fixedId) continue; // cut the a–b edge only
      if (y === fixedId) return { atoms: [movingId], cyclic: true };
      if (!seen.has(y)) { seen.add(y); stack.push(y); }
    }
  }
  return { atoms: [...seen], cyclic: false };
}

/**
 * Set the a–b distance by translating b (and, if a–b is bonded and acyclic, everything on b's side).
 * Returns warnings for cyclic cases where only b moves.
 */
export function planSetDistance(doc: MoleculeDocument, fixedId: AtomId, movingId: AtomId, target: number): Plan {
  const a = doc.conformer.cartPosByAtomId[fixedId];
  const b = doc.conformer.cartPosByAtomId[movingId];
  if (!a || !b) return { ok: false, code: 'UNKNOWN_ATOM', message: 'Atoms not found.' };
  if (!(target > 0.4 && Number.isFinite(target))) return { ok: false, code: 'INVALID_DISTANCE', message: 'Distance must be finite and > 0.4 Å.' };
  const u = normalize(sub(b, a));
  if (!u) return { ok: false, code: 'DEGENERATE_GEOMETRY', message: 'Atoms coincide; direction undefined.' };
  const bonded = neighbors(doc, fixedId).includes(movingId);
  const side = bonded ? sideOfBond(doc, fixedId, movingId) : { atoms: [movingId], cyclic: false };
  const delta = scale(u, target - distance(a, b));
  const setPositions: Record<AtomId, Vec3> = {};
  for (const id of side.atoms) setPositions[id] = add(doc.conformer.cartPosByAtomId[id]!, delta);
  const warnings: PlanWarning[] = side.cyclic
    ? [{ code: 'CYCLIC_EDIT', message: 'The bond is in a ring; only the selected atom moves, which distorts neighboring bonds.' }]
    : [];
  return {
    ok: true,
    command: { type: 'editStructure', label: `Set distance ${fixedId}–${movingId} to ${target.toFixed(4)} Å`, setPositions },
    warnings,
    newAtomIds: [],
  };
}

/** Rigid translation of a set of atoms. */
export function planTranslate(doc: MoleculeDocument, atomIds: readonly AtomId[], delta: Vec3, label = 'Move atoms'): Plan {
  if (atomIds.length === 0) return { ok: false, code: 'EMPTY_SELECTION', message: 'Nothing selected.' };
  if (!delta.every(Number.isFinite)) return { ok: false, code: 'NONFINITE_POSITION', message: 'Non-finite displacement.' };
  const setPositions: Record<AtomId, Vec3> = {};
  for (const id of atomIds) {
    const p = doc.conformer.cartPosByAtomId[id];
    if (!p) return { ok: false, code: 'UNKNOWN_ATOM', message: `Unknown atom ${id}.` };
    setPositions[id] = add(p, delta);
  }
  return { ok: true, command: { type: 'editStructure', label, setPositions }, warnings: [], newAtomIds: [] };
}

/**
 * Rigidly rotate the listed atoms about `pivot` (Å) by the proper rotation `rotation`:
 * p → pivot + R (p − pivot). Only the listed atoms move, so interatomic distances within the set
 * are preserved; bonds to atoms outside the set stretch, as with a translation. One atomic command.
 */
export function planRotate(doc: MoleculeDocument, atomIds: readonly AtomId[], pivot: Vec3, rotation: Mat3, label = 'Rotate atoms'): Plan {
  if (atomIds.length === 0) return { ok: false, code: 'EMPTY_SELECTION', message: 'Nothing selected.' };
  if (!pivot.every(Number.isFinite) || !rotation.every(Number.isFinite)) return { ok: false, code: 'NONFINITE_POSITION', message: 'Non-finite rotation or pivot.' };
  if (!isProperRotation(rotation)) return { ok: false, code: 'NOT_A_ROTATION', message: 'The transform is not a proper rotation (orthonormal, determinant +1).' };
  const setPositions: Record<AtomId, Vec3> = {};
  for (const id of atomIds) {
    const p = doc.conformer.cartPosByAtomId[id];
    if (!p) return { ok: false, code: 'UNKNOWN_ATOM', message: `Unknown atom ${id}.` };
    setPositions[id] = rotateAbout(p, pivot, rotation);
  }
  return { ok: true, command: { type: 'editStructure', label, setPositions }, warnings: [], newAtomIds: [] };
}

/** Apply an edit command's added atoms / positions to produce preview positions without committing. */
export function previewPositions(doc: MoleculeDocument, cmd: Extract<Command, { type: 'editStructure' }>): Record<AtomId, Vec3> {
  const out: Record<AtomId, Vec3> = { ...doc.conformer.cartPosByAtomId, ...(cmd.setPositions ?? {}) };
  for (const id of cmd.removeAtomIds ?? []) delete out[id];
  for (const a of cmd.addAtoms ?? []) out[a.id] = a.position;
  return out;
}
