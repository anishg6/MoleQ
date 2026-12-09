/**
 * Typed atomic commands. Every committed scientific edit goes through `applyCommand`.
 * Commands are validated against preconditions and either fully apply or return an error.
 */
import type { Atom, AtomId, Bond, BondId, BondOrder, ElectronicState, MoleculeDocument, Provenance, Vec3 } from './model.js';
import { MAX_LATTICES, MAX_LATTICE_ATOMS, latticeAtomCount, latticeProblems, latticesOf, type LatticeEntity, type LatticeId } from './lattice.js';

export interface NewAtom {
  readonly id: AtomId;
  readonly atomicNumber: number;
  readonly position: Vec3;
  /** Integer formal charge (graph metadata, e.g. N+ and O- of a nitro group); omitted or 0 for none. */
  readonly formalCharge?: number;
  readonly provenance?: Provenance;
}
export interface NewBond {
  readonly id: BondId;
  readonly atomA: AtomId;
  readonly atomB: AtomId;
  readonly order: BondOrder;
  readonly provenance?: Provenance;
}

export type Command =
  | {
      readonly type: 'editStructure';
      readonly label: string;
      readonly removeAtomIds?: readonly AtomId[];
      readonly removeBondIds?: readonly BondId[];
      readonly addAtoms?: readonly NewAtom[];
      readonly addBonds?: readonly NewBond[];
      readonly setPositions?: Readonly<Record<AtomId, Vec3>>;
      readonly setElements?: Readonly<Record<AtomId, number>>;
    }
  | { readonly type: 'setBondOrder'; readonly label?: string; readonly atomA: AtomId; readonly atomB: AtomId; readonly order: BondOrder | null; readonly newBondId?: BondId }
  | { readonly type: 'setElectronicState'; readonly state: ElectronicState }
  | { readonly type: 'rename'; readonly name: string }
  | { readonly type: 'replaceDocument'; readonly label: string; readonly document: MoleculeDocument }
  /** Add, replace (by ID) and remove lattices in one step. Entities are validated whole; atoms are never stored. */
  | {
      readonly type: 'editLattices';
      readonly label: string;
      readonly add?: readonly LatticeEntity[];
      readonly update?: readonly LatticeEntity[];
      readonly remove?: readonly LatticeId[];
    };

export interface KernelError {
  readonly code: 'INVALID_COMMAND' | 'UNKNOWN_ATOM' | 'UNKNOWN_BOND' | 'UNKNOWN_LATTICE' | 'DUPLICATE_ID' | 'NONFINITE_POSITION' | 'INVALID_STATE' | 'INVALID_LATTICE';
  readonly message: string;
}
export type CommandResult = { readonly ok: true; readonly doc: MoleculeDocument } | { readonly ok: false; readonly error: KernelError };

const fail = (code: KernelError['code'], message: string): CommandResult => ({ ok: false, error: { code, message } });
const finite = (p: Vec3) => p.length === 3 && p.every((x) => typeof x === 'number' && Number.isFinite(x));

function serialOf(id: string): number {
  const m = /^[a-z](\d+)$/.exec(id);
  return m ? Number(m[1]) : 0;
}

export function commandLabel(cmd: Command): string {
  switch (cmd.type) {
    case 'editStructure': return cmd.label;
    case 'setBondOrder': return cmd.label ?? (cmd.order ? `Set bond ${cmd.order}` : 'Remove bond');
    case 'setElectronicState': return `Set charge ${cmd.state.charge}, multiplicity ${cmd.state.multiplicity}`;
    case 'rename': return `Rename to “${cmd.name}”`;
    case 'replaceDocument': return cmd.label;
    case 'editLattices': return cmd.label;
  }
}

export function applyCommand(doc: MoleculeDocument, cmd: Command): CommandResult {
  switch (cmd.type) {
    case 'rename': {
      const name = cmd.name.trim();
      if (!name) return fail('INVALID_COMMAND', 'Name cannot be empty.');
      return { ok: true, doc: { ...doc, name, revision: doc.revision + 1 } };
    }
    case 'setElectronicState': {
      const { charge, multiplicity } = cmd.state;
      if (!Number.isInteger(charge)) return fail('INVALID_STATE', 'Charge must be an integer.');
      if (!Number.isInteger(multiplicity) || multiplicity < 1) return fail('INVALID_STATE', 'Multiplicity must be a positive integer.');
      return { ok: true, doc: { ...doc, electronicState: { charge, multiplicity }, revision: doc.revision + 1 } };
    }
    case 'replaceDocument': {
      const d = cmd.document;
      return {
        ok: true,
        doc: { ...d, id: doc.id, revision: doc.revision + 1, nextSerial: Math.max(doc.nextSerial, d.nextSerial) },
      };
    }
    case 'setBondOrder': {
      const ids = new Set(doc.graph.atoms.map((a) => a.id));
      if (!ids.has(cmd.atomA) || !ids.has(cmd.atomB)) return fail('UNKNOWN_ATOM', 'Bond endpoints must exist.');
      if (cmd.atomA === cmd.atomB) return fail('INVALID_COMMAND', 'Cannot bond an atom to itself.');
      const existing = doc.graph.bonds.find(
        (b) => (b.atomA === cmd.atomA && b.atomB === cmd.atomB) || (b.atomA === cmd.atomB && b.atomB === cmd.atomA),
      );
      if (cmd.order === null) {
        if (!existing) return fail('UNKNOWN_BOND', 'No bond between these atoms.');
        return applyCommand(doc, { type: 'editStructure', label: 'Remove bond', removeBondIds: [existing.id] });
      }
      if (existing) {
        if (existing.order === cmd.order) return fail('INVALID_COMMAND', `Bond is already ${cmd.order}.`);
        const bonds = doc.graph.bonds.map((b) => (b.id === existing.id ? { ...b, order: cmd.order!, provenance: { origin: 'user' as const } } : b));
        return { ok: true, doc: { ...doc, revision: doc.revision + 1, graph: { ...doc.graph, bonds, revision: doc.graph.revision + 1 }, conformer: { ...doc.conformer, graphRevision: doc.graph.revision + 1 } } };
      }
      const id = cmd.newBondId ?? `b${doc.nextSerial}`;
      return applyCommand(doc, { type: 'editStructure', label: 'Add bond', addBonds: [{ id, atomA: cmd.atomA, atomB: cmd.atomB, order: cmd.order }] });
    }
    case 'editStructure':
      return applyEdit(doc, cmd);
    case 'editLattices':
      return applyLatticeEdit(doc, cmd);
  }
}

function applyLatticeEdit(doc: MoleculeDocument, cmd: Extract<Command, { type: 'editLattices' }>): CommandResult {
  const byId = new Map<string, LatticeEntity>(latticesOf(doc).map((l) => [l.id, l]));
  const order = latticesOf(doc).map((l) => l.id);
  let changed = false;
  let maxSerial = doc.nextSerial - 1;
  for (const id of cmd.remove ?? []) {
    if (!byId.delete(id)) return fail('UNKNOWN_LATTICE', `Unknown lattice ${id}.`);
    changed = true;
  }
  for (const l of cmd.update ?? []) {
    const old = byId.get(l.id);
    if (!old) return fail('UNKNOWN_LATTICE', `Unknown lattice ${l.id}.`);
    const problems = latticeProblems(l);
    if (problems.length) return fail('INVALID_LATTICE', problems[0]!);
    if (old !== l) { byId.set(l.id, l); changed = true; }
  }
  const removed = new Set(cmd.remove ?? []);
  for (const l of cmd.add ?? []) {
    if (byId.has(l.id) || removed.has(l.id)) return fail('DUPLICATE_ID', `Lattice ID ${l.id} already used.`);
    const problems = latticeProblems(l);
    if (problems.length) return fail('INVALID_LATTICE', problems[0]!);
    byId.set(l.id, l);
    order.push(l.id);
    maxSerial = Math.max(maxSerial, serialOf(l.id));
    changed = true;
  }
  if (!changed) return fail('INVALID_COMMAND', 'Command changes nothing.');
  const lattices = order.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
  if (lattices.length > MAX_LATTICES) return fail('INVALID_LATTICE', `At most ${MAX_LATTICES} lattices per project.`);
  const atoms = lattices.reduce((n, l) => n + latticeAtomCount(l), 0);
  if (atoms > MAX_LATTICE_ATOMS) return fail('INVALID_LATTICE', `Lattices would generate ${atoms.toLocaleString('en-US')} atoms; the limit is ${MAX_LATTICE_ATOMS.toLocaleString('en-US')}.`);
  const { lattices: _old, ...rest } = doc;
  return {
    ok: true,
    doc: { ...rest, schemaVersion: lattices.length ? 2 : 1, ...(lattices.length ? { lattices } : {}), revision: doc.revision + 1, nextSerial: Math.max(doc.nextSerial, maxSerial + 1) },
  };
}

function applyEdit(doc: MoleculeDocument, cmd: Extract<Command, { type: 'editStructure' }>): CommandResult {
  const atomMap = new Map<string, Atom>(doc.graph.atoms.map((a) => [a.id, a]));
  const bondMap = new Map<string, Bond>(doc.graph.bonds.map((b) => [b.id, b]));
  const positions: Record<string, Vec3> = { ...doc.conformer.cartPosByAtomId };
  let graphChanged = false;
  let geometryChanged = false;
  let maxSerial = doc.nextSerial - 1;

  for (const id of cmd.removeBondIds ?? []) {
    if (!bondMap.delete(id)) return fail('UNKNOWN_BOND', `Unknown bond ${id}.`);
    graphChanged = true;
  }
  for (const id of cmd.removeAtomIds ?? []) {
    if (!atomMap.delete(id)) return fail('UNKNOWN_ATOM', `Unknown atom ${id}.`);
    delete positions[id];
    graphChanged = true;
  }
  // Remove bonds left dangling by atom removal (same transaction).
  for (const [id, b] of bondMap) if (!atomMap.has(b.atomA) || !atomMap.has(b.atomB)) bondMap.delete(id);

  const removedAtoms = new Set(cmd.removeAtomIds ?? []);
  for (const a of cmd.addAtoms ?? []) {
    if (atomMap.has(a.id) || removedAtoms.has(a.id)) return fail('DUPLICATE_ID', `Atom ID ${a.id} already used.`);
    if (!Number.isInteger(a.atomicNumber) || a.atomicNumber < 1) return fail('INVALID_COMMAND', `Invalid atomic number ${a.atomicNumber}.`);
    if (!finite(a.position)) return fail('NONFINITE_POSITION', `Non-finite position for ${a.id}.`);
    if (a.formalCharge !== undefined && !Number.isInteger(a.formalCharge)) return fail('INVALID_COMMAND', `Formal charge of ${a.id} must be an integer.`);
    atomMap.set(a.id, { id: a.id, atomicNumber: a.atomicNumber, ...(a.formalCharge ? { formalCharge: a.formalCharge } : {}), provenance: a.provenance ?? { origin: 'user' } });
    positions[a.id] = [a.position[0], a.position[1], a.position[2]];
    maxSerial = Math.max(maxSerial, serialOf(a.id));
    graphChanged = true;
  }
  for (const b of cmd.addBonds ?? []) {
    if (bondMap.has(b.id) || doc.graph.bonds.some((x) => x.id === b.id)) return fail('DUPLICATE_ID', `Bond ID ${b.id} already used.`);
    if (!atomMap.has(b.atomA) || !atomMap.has(b.atomB)) return fail('UNKNOWN_ATOM', `Bond ${b.id} references a missing atom.`);
    if (b.atomA === b.atomB) return fail('INVALID_COMMAND', 'Cannot bond an atom to itself.');
    for (const x of bondMap.values())
      if ((x.atomA === b.atomA && x.atomB === b.atomB) || (x.atomA === b.atomB && x.atomB === b.atomA))
        return fail('INVALID_COMMAND', `Atoms ${b.atomA} and ${b.atomB} are already bonded.`);
    bondMap.set(b.id, { id: b.id, atomA: b.atomA, atomB: b.atomB, order: b.order, provenance: b.provenance ?? { origin: 'user' } });
    maxSerial = Math.max(maxSerial, serialOf(b.id));
    graphChanged = true;
  }
  for (const [id, z] of Object.entries(cmd.setElements ?? {})) {
    const a = atomMap.get(id);
    if (!a) return fail('UNKNOWN_ATOM', `Unknown atom ${id}.`);
    if (!Number.isInteger(z) || z < 1) return fail('INVALID_COMMAND', `Invalid atomic number ${z}.`);
    if (a.atomicNumber !== z) { atomMap.set(id, { ...a, atomicNumber: z, provenance: { origin: 'user' } }); graphChanged = true; }
  }
  for (const [id, p] of Object.entries(cmd.setPositions ?? {})) {
    if (!atomMap.has(id)) return fail('UNKNOWN_ATOM', `Unknown atom ${id}.`);
    if (!finite(p)) return fail('NONFINITE_POSITION', `Non-finite position for ${id}.`);
    const old = positions[id];
    if (old && old[0] === p[0] && old[1] === p[1] && old[2] === p[2]) continue; // no-op, not an edit
    positions[id] = [p[0], p[1], p[2]];
    geometryChanged = true;
  }
  if (!graphChanged && !geometryChanged) return fail('INVALID_COMMAND', 'Command changes nothing.');

  // Preserve existing atom order; new atoms are appended in command order.
  const atoms = [...doc.graph.atoms.filter((a) => atomMap.has(a.id)).map((a) => atomMap.get(a.id)!), ...(cmd.addAtoms ?? []).map((a) => atomMap.get(a.id)!)];
  const bonds = [...doc.graph.bonds.filter((b) => bondMap.has(b.id)).map((b) => bondMap.get(b.id)!), ...(cmd.addBonds ?? []).map((b) => bondMap.get(b.id)!)];
  const graphRevision = graphChanged ? doc.graph.revision + 1 : doc.graph.revision;
  return {
    ok: true,
    doc: {
      ...doc,
      revision: doc.revision + 1,
      nextSerial: Math.max(doc.nextSerial, maxSerial + 1),
      graph: { revision: graphRevision, atoms, bonds },
      conformer: {
        ...doc.conformer,
        graphRevision,
        geometryRevision: doc.conformer.geometryRevision + 1,
        cartPosByAtomId: positions,
      },
    },
  };
}
