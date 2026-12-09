/**
 * Native project format (`*.moleq.json`): lossless for the molecule document, versioned,
 * with result records referenced by ID/hash. Parsing treats input as untrusted.
 */
import {
  MAX_CELL_RUNS, MAX_LATTICES, MAX_LATTICE_ATOMS, MAX_LATTICE_SITES, latticeAtomCount, latticeProblems,
  type Atom, type Bond, type BondOrder, type CellRun, type LatticeEntity, type LatticeSite, type MoleculeDocument, type Origin, type Vec3,
} from '@moleq/kernel';

export const PROJECT_FORMAT = 'moleq-project';
export const PROJECT_FORMAT_VERSION = 1;
export const MAX_PROJECT_BYTES = 20 * 1024 * 1024;
export const MAX_ATOMS = 2000;

export interface ProjectFile {
  readonly format: typeof PROJECT_FORMAT;
  readonly formatVersion: typeof PROJECT_FORMAT_VERSION;
  readonly app: { readonly name: 'MoleQ'; readonly version: string };
  readonly savedAt: string;
  readonly document: MoleculeDocument;
  /** Calculation records (opaque here; validated by the app against compute-spec schemas). */
  readonly results: { readonly scf: readonly unknown[]; readonly hamiltonians: readonly unknown[] };
}

export class ProjectParseError extends Error {
  constructor(readonly path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'ProjectParseError';
  }
}

export function serializeProject(doc: MoleculeDocument, results: ProjectFile['results'], appVersion: string, now = new Date()): string {
  // Document schema 2 exactly when lattices are present; a molecule-only document stays readable by older versions.
  const { lattices, ...rest } = doc;
  const document: MoleculeDocument = lattices?.length ? { ...rest, schemaVersion: 2, lattices } : { ...rest, schemaVersion: 1 };
  const file: ProjectFile = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    app: { name: 'MoleQ', version: appVersion },
    savedAt: now.toISOString(),
    document,
    results,
  };
  // JSON.stringify emits shortest round-trip float64 representations: lossless for finite numbers.
  return JSON.stringify(file, null, 2);
}

const ORDERS: readonly BondOrder[] = ['single', 'double', 'triple', 'aromatic'];
const ORIGINS: readonly Origin[] = ['user', 'imported', 'perceived', 'generated', 'library'];

function obj(x: unknown, path: string): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new ProjectParseError(path, 'expected an object');
  return x as Record<string, unknown>;
}
function str(x: unknown, path: string, pattern?: RegExp): string {
  if (typeof x !== 'string' || x.length > 200) throw new ProjectParseError(path, 'expected a short string');
  if (pattern && !pattern.test(x)) throw new ProjectParseError(path, `invalid format "${x}"`);
  return x;
}
function int(x: unknown, path: string, min = -Infinity): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < min) throw new ProjectParseError(path, 'expected an integer');
  return x;
}
function finite(x: unknown, path: string): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new ProjectParseError(path, 'expected a finite number');
  return x;
}
function provenance(x: unknown, path: string) {
  const p = obj(x, path);
  const origin = str(p.origin, `${path}.origin`) as Origin;
  if (!ORIGINS.includes(origin)) throw new ProjectParseError(`${path}.origin`, 'unknown origin');
  const out: Record<string, unknown> = { origin };
  for (const k of ['source', 'sourceVersion', 'license', 'software'] as const) if (p[k] !== undefined) out[k] = String(p[k]).slice(0, 500);
  if (p.seed !== undefined) out.seed = int(p.seed, `${path}.seed`);
  return out as unknown as Atom['provenance'];
}

const ID = /^[A-Za-z0-9_.-]{1,64}$/;
const PARAM_NAME = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

function vec3(x: unknown, path: string): Vec3 {
  if (!Array.isArray(x) || x.length !== 3) throw new ProjectParseError(path, 'expected [x, y, z]');
  return [finite(x[0], `${path}[0]`), finite(x[1], `${path}[1]`), finite(x[2], `${path}[2]`)];
}
function bool(x: unknown, path: string): boolean {
  if (typeof x !== 'boolean') throw new ProjectParseError(path, 'expected true or false');
  return x;
}
function array(x: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(x)) throw new ProjectParseError(path, 'expected an array');
  if (x.length > max) throw new ProjectParseError(path, `more than ${max} entries`);
  return x;
}

/** One lattice: every field type-checked, then the kernel's lattice rules (canonical cells, live site keys, limits). */
export function parseLattice(x: unknown, path: string): LatticeEntity {
  const o = obj(x, path);
  const sites: LatticeSite[] = array(o.sites, `${path}.sites`, MAX_LATTICE_SITES).map((v, n) => {
    const s = obj(v, `${path}.sites[${n}]`);
    return {
      z: int(s.z, `${path}.sites[${n}].z`, 1),
      f: vec3(s.f, `${path}.sites[${n}].f`),
      ...(s.label !== undefined ? { label: str(s.label, `${path}.sites[${n}].label`) } : {}),
    };
  });
  const cells: CellRun[] = array(o.cells, `${path}.cells`, MAX_CELL_RUNS).map((v, n) => {
    const r = array(v, `${path}.cells[${n}]`, 4);
    if (r.length !== 4) throw new ProjectParseError(`${path}.cells[${n}]`, 'expected [i0, i1, j, k]');
    return [int(r[0], `${path}.cells[${n}][0]`), int(r[1], `${path}.cells[${n}][1]`), int(r[2], `${path}.cells[${n}][2]`), int(r[3], `${path}.cells[${n}][3]`)];
  });
  const cell = array(o.cell, `${path}.cell`, 3);
  const periodic = array(o.periodic, `${path}.periodic`, 3);
  if (cell.length !== 3 || periodic.length !== 3) throw new ProjectParseError(path, 'cell and periodic need three entries');
  const subs = obj(o.substitutions, `${path}.substitutions`);
  const t = obj(o.template, `${path}.template`);
  const params: Record<string, number | string | boolean> = {};
  const rawParams = obj(t.params, `${path}.template.params`);
  if (Object.keys(rawParams).length > 64) throw new ProjectParseError(`${path}.template.params`, 'more than 64 parameters');
  for (const [k, v] of Object.entries(rawParams)) {
    // Plain identifiers only (this also keeps "__proto__" and friends out of the object).
    if (!PARAM_NAME.test(k)) throw new ProjectParseError(`${path}.template.params`, `invalid parameter name "${k.slice(0, 40)}"`);
    params[k] = typeof v === 'boolean' ? v : typeof v === 'number' ? finite(v, `${path}.template.params.${k}`) : str(v, `${path}.template.params.${k}`);
  }
  const l: LatticeEntity = {
    id: str(o.id, `${path}.id`, ID),
    name: str(o.name, `${path}.name`),
    cell: [vec3(cell[0], `${path}.cell[0]`), vec3(cell[1], `${path}.cell[1]`), vec3(cell[2], `${path}.cell[2]`)],
    periodic: [bool(periodic[0], `${path}.periodic[0]`), bool(periodic[1], `${path}.periodic[1]`), bool(periodic[2], `${path}.periodic[2]`)],
    origin: vec3(o.origin, `${path}.origin`),
    sites,
    cells,
    vacancies: array(o.vacancies, `${path}.vacancies`, MAX_LATTICE_ATOMS).map((v, n) => str(v, `${path}.vacancies[${n}]`)),
    substitutions: Object.fromEntries(Object.entries(subs).map(([k, v]) => [str(k, `${path}.substitutions`), int(v, `${path}.substitutions.${k}`, 1)])),
    bondCutoff: finite(o.bondCutoff, `${path}.bondCutoff`),
    template: { id: str(t.id, `${path}.template.id`), generator: str(t.generator, `${path}.template.generator`), params },
    provenance: provenance(o.provenance, `${path}.provenance`),
  };
  const problem = latticeProblems(l)[0];
  if (problem) throw new ProjectParseError(path, problem);
  return l;
}

export function parseDocument(x: unknown, path = 'document'): MoleculeDocument {
  const d = obj(x, path);
  if (d.schemaVersion !== 1 && d.schemaVersion !== 2) throw new ProjectParseError(`${path}.schemaVersion`, `unsupported document schema version ${String(d.schemaVersion)}`);
  if (d.schemaVersion === 1 && d.lattices !== undefined) throw new ProjectParseError(`${path}.lattices`, 'lattices require document schema version 2');
  const lattices = d.schemaVersion === 2 ? array(d.lattices, `${path}.lattices`, MAX_LATTICES).map((l, n) => parseLattice(l, `${path}.lattices[${n}]`)) : [];
  const latticeIds = new Set<string>();
  for (const [n, l] of lattices.entries()) {
    if (latticeIds.has(l.id)) throw new ProjectParseError(`${path}.lattices[${n}].id`, `duplicate lattice ID ${l.id}`);
    latticeIds.add(l.id);
  }
  const latticeAtoms = lattices.reduce((n, l) => n + latticeAtomCount(l), 0);
  if (latticeAtoms > MAX_LATTICE_ATOMS) throw new ProjectParseError(`${path}.lattices`, `${latticeAtoms} lattice atoms exceeds the limit of ${MAX_LATTICE_ATOMS}`);
  const g = obj(d.graph, `${path}.graph`);
  const c = obj(d.conformer, `${path}.conformer`);
  const es = obj(d.electronicState, `${path}.electronicState`);
  if (!Array.isArray(g.atoms) || !Array.isArray(g.bonds)) throw new ProjectParseError(`${path}.graph`, 'atoms and bonds must be arrays');
  if (g.atoms.length > MAX_ATOMS) throw new ProjectParseError(`${path}.graph.atoms`, `more than ${MAX_ATOMS} atoms`);
  const atomIds = new Set<string>();
  const atoms: Atom[] = g.atoms.map((a, i) => {
    const o = obj(a, `${path}.graph.atoms[${i}]`);
    const id = str(o.id, `${path}.graph.atoms[${i}].id`, ID);
    if (atomIds.has(id)) throw new ProjectParseError(`${path}.graph.atoms[${i}].id`, `duplicate atom ID ${id}`);
    atomIds.add(id);
    const atom: Atom = {
      id,
      atomicNumber: int(o.atomicNumber, `${path}.graph.atoms[${i}].atomicNumber`, 1),
      provenance: provenance(o.provenance, `${path}.graph.atoms[${i}].provenance`),
      ...(o.formalCharge !== undefined ? { formalCharge: int(o.formalCharge, `${path}.graph.atoms[${i}].formalCharge`) } : {}),
    };
    return atom;
  });
  const bondIds = new Set<string>();
  const bonds: Bond[] = g.bonds.map((b, i) => {
    const o = obj(b, `${path}.graph.bonds[${i}]`);
    const id = str(o.id, `${path}.graph.bonds[${i}].id`, ID);
    if (bondIds.has(id)) throw new ProjectParseError(`${path}.graph.bonds[${i}].id`, `duplicate bond ID ${id}`);
    bondIds.add(id);
    const atomA = str(o.atomA, `${path}.graph.bonds[${i}].atomA`, ID);
    const atomB = str(o.atomB, `${path}.graph.bonds[${i}].atomB`, ID);
    if (!atomIds.has(atomA) || !atomIds.has(atomB)) throw new ProjectParseError(`${path}.graph.bonds[${i}]`, 'references a missing atom');
    if (atomA === atomB) throw new ProjectParseError(`${path}.graph.bonds[${i}]`, 'self-bond');
    const order = str(o.order, `${path}.graph.bonds[${i}].order`) as BondOrder;
    if (!ORDERS.includes(order)) throw new ProjectParseError(`${path}.graph.bonds[${i}].order`, 'unknown bond order');
    return { id, atomA, atomB, order, provenance: provenance(o.provenance, `${path}.graph.bonds[${i}].provenance`) };
  });
  if (c.unit !== 'angstrom') throw new ProjectParseError(`${path}.conformer.unit`, 'only angstrom is supported');
  const rawPos = obj(c.cartPosByAtomId, `${path}.conformer.cartPosByAtomId`);
  const pos: Record<string, Vec3> = {};
  for (const [id, p] of Object.entries(rawPos)) {
    if (!atomIds.has(id)) throw new ProjectParseError(`${path}.conformer.cartPosByAtomId.${id}`, 'position for unknown atom');
    if (!Array.isArray(p) || p.length !== 3) throw new ProjectParseError(`${path}.conformer.cartPosByAtomId.${id}`, 'expected [x, y, z]');
    pos[id] = [finite(p[0], `${path}.conformer.cartPosByAtomId.${id}[0]`), finite(p[1], `${path}.conformer.cartPosByAtomId.${id}[1]`), finite(p[2], `${path}.conformer.cartPosByAtomId.${id}[2]`)];
  }
  for (const id of atomIds) if (!pos[id]) throw new ProjectParseError(`${path}.conformer.cartPosByAtomId`, `missing position for ${id}`);
  const graphRevision = int(g.revision, `${path}.graph.revision`, 0);
  return {
    schemaVersion: lattices.length ? 2 : 1,
    id: str(d.id, `${path}.id`, ID),
    revision: int(d.revision, `${path}.revision`, 0),
    nextSerial: int(d.nextSerial, `${path}.nextSerial`, 1),
    name: str(d.name, `${path}.name`),
    graph: { revision: graphRevision, atoms, bonds },
    conformer: {
      id: str(c.id, `${path}.conformer.id`, ID),
      graphRevision: int(c.graphRevision, `${path}.conformer.graphRevision`, 0),
      geometryRevision: int(c.geometryRevision, `${path}.conformer.geometryRevision`, 0),
      unit: 'angstrom',
      cartPosByAtomId: pos,
      provenance: provenance(c.provenance, `${path}.conformer.provenance`),
    },
    electronicState: {
      charge: int(es.charge, `${path}.electronicState.charge`),
      multiplicity: int(es.multiplicity, `${path}.electronicState.multiplicity`, 1),
    },
    ...(lattices.length ? { lattices } : {}),
  };
}

export function parseProject(text: string): ProjectFile {
  if (text.length > MAX_PROJECT_BYTES) throw new ProjectParseError('file', `larger than ${MAX_PROJECT_BYTES} bytes`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectParseError('file', 'not valid JSON');
  }
  const f = obj(raw, 'file');
  if (f.format !== PROJECT_FORMAT) throw new ProjectParseError('format', 'not a MoleQ project');
  if (f.formatVersion !== PROJECT_FORMAT_VERSION) throw new ProjectParseError('formatVersion', `unsupported version ${String(f.formatVersion)}`);
  const results = f.results === undefined ? { scf: [], hamiltonians: [] } : obj(f.results, 'results');
  const scf = Array.isArray(results.scf) ? results.scf : [];
  const hamiltonians = Array.isArray(results.hamiltonians) ? results.hamiltonians : [];
  const app = obj(f.app, 'app');
  return {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_FORMAT_VERSION,
    app: { name: 'MoleQ', version: str(app.version, 'app.version') },
    savedAt: str(f.savedAt, 'savedAt'),
    document: parseDocument(f.document),
    results: { scf, hamiltonians },
  };
}
