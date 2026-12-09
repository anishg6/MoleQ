/**
 * Crystal-structure prototypes: Wyckoff positions of common structure types (Strukturbericht designations; positions
 * as in the AFLOW Library of Crystallographic Prototypes, Mehl et al., Comput. Mater. Sci. 136, S1 (2017), and
 * International Tables Vol. A). Elements, lattice constants and free coordinates are parameters. Where the library
 * holds an example material of the type, its measured values (COD) are the defaults and are cited.
 */
import type { Vec3 } from '@moleq/kernel';
import {
  CELL_CHOICE, CENTRING, checkSeparation, defaultCutoff, defineTemplate, elementParam, fractionParam, lengthParam,
  nearestDistance, num, primitiveCell, str, withCentring, type Resolved, type Site,
} from './build.js';
import { elementFromSymbol, elementSymbol } from './elements.js';
import { materialCitation, materialLicense, type Material, type MaterialsFile } from './materials.js';
import type { LatticeTemplate, ParamSpec, ParamValue } from './types.js';
import { cellFromParameters, type Cell } from './vec.js';

type Lattice = 'cubic' | 'hexagonal' | 'tetragonal';

interface Prototype {
  readonly id: string;
  readonly name: string;
  readonly designation: string;
  readonly spaceGroup: string;
  readonly keywords: readonly string[];
  readonly lattice: Lattice;
  readonly centring: 'P' | 'I' | 'F';
  /** Element parameters: key and the site they occupy. */
  readonly roles: readonly { readonly key: string; readonly label: string }[];
  readonly internals?: readonly ParamSpec[];
  readonly positions: (p: Resolved) => readonly (readonly [role: string, f: Vec3])[];
  /** Example material (library key) whose measured values become the defaults, and how to read them. */
  readonly example?: { readonly key: string; readonly read: (m: Material) => Record<string, number> };
  /** Defaults when the library has no example: design values. */
  readonly design?: Readonly<Record<string, number>>;
}

const Z = (symbol: string): number => elementFromSymbol(symbol)!.z;
/** Free coordinate of the first site of an element whose other two coordinates are as given (tolerance 1e-3). */
function freeCoordinate(m: Material, element: string, fixed: readonly [number | null, number | null, number | null]): number {
  const s = m.sites.find((x) => x.element === element && fixed.every((v, i) => v === null || Math.abs(x.f[i]! - v) < 1e-3));
  if (!s) throw new Error(`prototype example ${m.key}: no ${element} site at ${JSON.stringify(fixed)}`);
  const free = fixed.findIndex((v) => v === null);
  return s.f[free]!;
}

const A = { key: 'elementA', label: 'A' };
const B = { key: 'elementB', label: 'B' };
const X = { key: 'elementX', label: 'X' };

/** Spinel-type 8a, 16d and 32e positions (Fd-3m, origin choice 2). */
const SPINEL_8A: Vec3[] = [[1 / 8, 1 / 8, 1 / 8], [7 / 8, 3 / 8, 3 / 8]];
const SPINEL_16D: Vec3[] = [[1 / 2, 1 / 2, 1 / 2], [1 / 4, 3 / 4, 0], [3 / 4, 0, 1 / 4], [0, 1 / 4, 3 / 4]];
const spinel32e = (x: number): Vec3[] => [
  [x, x, x], [-x + 3 / 4, -x + 1 / 4, x + 1 / 2], [-x + 1 / 4, x + 1 / 2, -x + 3 / 4], [x + 1 / 2, -x + 3 / 4, -x + 1 / 4],
  [-x, -x, -x], [x + 1 / 4, x + 3 / 4, -x + 1 / 2], [x + 3 / 4, -x + 1 / 2, x + 1 / 4], [-x + 1 / 2, x + 1 / 4, x + 3 / 4],
];

const PROTOTYPES: readonly Prototype[] = [
  { id: 'fcc', name: 'Face-centred cubic (fcc)', designation: 'A1 (Cu)', spaceGroup: 'Fm-3m', lattice: 'cubic', centring: 'F', keywords: ['A1', 'copper', 'ccp', 'cubic close packed'],
    roles: [{ key: 'elementA', label: 'Element' }], positions: () => [['elementA', [0, 0, 0]]],
    example: { key: 'copper', read: (m) => ({ a: m.cell.a, elementA: Z('Cu') }) } },
  { id: 'bcc', name: 'Body-centred cubic (bcc)', designation: 'A2 (W)', spaceGroup: 'Im-3m', lattice: 'cubic', centring: 'I', keywords: ['A2', 'tungsten', 'iron'],
    roles: [{ key: 'elementA', label: 'Element' }], positions: () => [['elementA', [0, 0, 0]]],
    example: { key: 'iron', read: (m) => ({ a: m.cell.a, elementA: Z('Fe') }) } },
  { id: 'hcp', name: 'Hexagonal close packed (hcp)', designation: 'A3 (Mg)', spaceGroup: 'P6₃/mmc', lattice: 'hexagonal', centring: 'P', keywords: ['A3', 'magnesium'],
    roles: [{ key: 'elementA', label: 'Element' }], positions: () => [['elementA', [1 / 3, 2 / 3, 1 / 4]], ['elementA', [2 / 3, 1 / 3, 3 / 4]]],
    example: { key: 'magnesium', read: (m) => ({ a: m.cell.a, c: m.cell.c, elementA: Z('Mg') }) } },
  { id: 'diamond', name: 'Diamond', designation: 'A4 (C)', spaceGroup: 'Fd-3m', lattice: 'cubic', centring: 'F', keywords: ['A4', 'silicon', 'germanium'],
    roles: [{ key: 'elementA', label: 'Element' }], positions: () => [['elementA', [0, 0, 0]], ['elementA', [1 / 4, 1 / 4, 1 / 4]]],
    example: { key: 'silicon', read: (m) => ({ a: m.cell.a, elementA: Z('Si') }) } },
  { id: 'graphite', name: 'Graphite (hexagonal, AB)', designation: 'A9 (C)', spaceGroup: 'P6₃/mmc', lattice: 'hexagonal', centring: 'P', keywords: ['A9', 'Bernal'],
    roles: [{ key: 'elementA', label: 'Element' }],
    positions: () => [['elementA', [0, 0, 1 / 4]], ['elementA', [0, 0, 3 / 4]], ['elementA', [1 / 3, 2 / 3, 1 / 4]], ['elementA', [2 / 3, 1 / 3, 3 / 4]]],
    example: { key: 'graphite', read: (m) => ({ a: m.cell.a, c: m.cell.c, elementA: Z('C') }) } },
  { id: 'rocksalt', name: 'Rock salt', designation: 'B1 (NaCl)', spaceGroup: 'Fm-3m', lattice: 'cubic', centring: 'F', keywords: ['B1', 'halite', 'NaCl'],
    roles: [{ ...A, label: 'Cation (4a)' }, { ...B, label: 'Anion (4b)' }], positions: () => [['elementA', [0, 0, 0]], ['elementB', [1 / 2, 1 / 2, 1 / 2]]],
    example: { key: 'nacl', read: (m) => ({ a: m.cell.a, elementA: Z('Na'), elementB: Z('Cl') }) } },
  { id: 'cscl', name: 'Caesium chloride', designation: 'B2 (CsCl)', spaceGroup: 'Pm-3m', lattice: 'cubic', centring: 'P', keywords: ['B2', 'CsCl', 'beta-brass'],
    roles: [{ ...A, label: 'Corner (1a)' }, { ...B, label: 'Centre (1b)' }], positions: () => [['elementA', [0, 0, 0]], ['elementB', [1 / 2, 1 / 2, 1 / 2]]],
    example: { key: 'cscl', read: (m) => ({ a: m.cell.a, elementA: Z('Cs'), elementB: Z('Cl') }) } },
  { id: 'zincblende', name: 'Zinc blende (sphalerite)', designation: 'B3 (ZnS)', spaceGroup: 'F-43m', lattice: 'cubic', centring: 'F', keywords: ['B3', 'sphalerite', 'GaAs'],
    roles: [{ ...A, label: 'Cation (4a)' }, { ...B, label: 'Anion (4c)' }], positions: () => [['elementA', [0, 0, 0]], ['elementB', [1 / 4, 1 / 4, 1 / 4]]],
    example: { key: 'gaas', read: (m) => ({ a: m.cell.a, elementA: Z('Ga'), elementB: Z('As') }) } },
  { id: 'wurtzite', name: 'Wurtzite', designation: 'B4 (ZnS)', spaceGroup: 'P6₃mc', lattice: 'hexagonal', centring: 'P', keywords: ['B4', 'ZnO', 'GaN'],
    roles: [{ ...A, label: 'Cation (2b)' }, { ...B, label: 'Anion (2b)' }], internals: [fractionParam('u', 'u', 'Anion height above the cation, in units of c (ideal 3/8).')],
    positions: (p) => [['elementA', [1 / 3, 2 / 3, 0]], ['elementA', [2 / 3, 1 / 3, 1 / 2]], ['elementB', [1 / 3, 2 / 3, num(p, 'u')]], ['elementB', [2 / 3, 1 / 3, 1 / 2 + num(p, 'u')]]],
    example: { key: 'zno', read: (m) => ({ a: m.cell.a, c: m.cell.c, u: freeCoordinate(m, 'O', [1 / 3, 2 / 3, null]) - freeCoordinate(m, 'Zn', [1 / 3, 2 / 3, null]), elementA: Z('Zn'), elementB: Z('O') }) } },
  { id: 'fluorite', name: 'Fluorite', designation: 'C1 (CaF₂)', spaceGroup: 'Fm-3m', lattice: 'cubic', centring: 'F', keywords: ['C1', 'CaF2', 'antifluorite'],
    roles: [{ ...A, label: 'Cation (4a)' }, { ...B, label: 'Anion (8c)' }], positions: () => [['elementA', [0, 0, 0]], ['elementB', [1 / 4, 1 / 4, 1 / 4]], ['elementB', [3 / 4, 3 / 4, 3 / 4]]],
    example: { key: 'caf2', read: (m) => ({ a: m.cell.a, elementA: Z('Ca'), elementB: Z('F') }) } },
  { id: 'perovskite', name: 'Perovskite (cubic)', designation: 'E2₁ (CaTiO₃)', spaceGroup: 'Pm-3m', lattice: 'cubic', centring: 'P', keywords: ['E21', 'ABX3', 'SrTiO3'],
    roles: [{ ...A, label: 'A site (1b)' }, { ...B, label: 'B site (1a)' }, { ...X, label: 'X site (3d)' }],
    positions: () => [['elementA', [1 / 2, 1 / 2, 1 / 2]], ['elementB', [0, 0, 0]], ['elementX', [1 / 2, 0, 0]], ['elementX', [0, 1 / 2, 0]], ['elementX', [0, 0, 1 / 2]]],
    example: { key: 'srtio3', read: (m) => ({ a: m.cell.a, elementA: Z('Sr'), elementB: Z('Ti'), elementX: Z('O') }) } },
  { id: 'l12', name: 'Cu₃Au type', designation: 'L1₂ (Cu₃Au)', spaceGroup: 'Pm-3m', lattice: 'cubic', centring: 'P', keywords: ['L12', 'Cu3Au', 'Ni3Al'],
    roles: [{ ...A, label: 'Corner (1a)' }, { ...B, label: 'Face centres (3c)' }], positions: () => [['elementA', [0, 0, 0]], ['elementB', [0, 1 / 2, 1 / 2]], ['elementB', [1 / 2, 0, 1 / 2]], ['elementB', [1 / 2, 1 / 2, 0]]],
    example: { key: 'cu3au', read: (m) => ({ a: m.cell.a, elementA: Z('Au'), elementB: Z('Cu') }) } },
  { id: 'l10', name: 'CuAu type', designation: 'L1₀ (CuAu)', spaceGroup: 'P4/mmm', lattice: 'tetragonal', centring: 'P', keywords: ['L10', 'CuAu', 'FePt'],
    roles: [{ ...A, label: 'Corner (1a)' }, { ...B, label: 'Centre (1d)' }], positions: () => [['elementA', [0, 0, 0]], ['elementB', [1 / 2, 1 / 2, 1 / 2]]],
    example: { key: 'cuau', read: (m) => ({ a: m.cell.a, c: m.cell.c, elementA: Z('Au'), elementB: Z('Cu') }) } },
  { id: 'nias', name: 'Nickel arsenide', designation: 'B8₁ (NiAs)', spaceGroup: 'P6₃/mmc', lattice: 'hexagonal', centring: 'P', keywords: ['B81', 'NiAs', 'NiSb'],
    roles: [{ ...A, label: 'Metal (2a)' }, { ...B, label: 'Anion (2c)' }], positions: () => [['elementA', [0, 0, 0]], ['elementA', [0, 0, 1 / 2]], ['elementB', [1 / 3, 2 / 3, 1 / 4]], ['elementB', [2 / 3, 1 / 3, 3 / 4]]],
    example: { key: 'nisb', read: (m) => ({ a: m.cell.a, c: m.cell.c, elementA: Z('Ni'), elementB: Z('Sb') }) } },
  { id: 'cdi2', name: 'Cadmium iodide (1T)', designation: 'C6 (CdI₂)', spaceGroup: 'P-3m1', lattice: 'hexagonal', centring: 'P', keywords: ['C6', '1T', 'CdI2', 'TiS2'],
    roles: [{ ...A, label: 'Metal (1a)' }, { ...B, label: 'Anion (2d)' }], internals: [fractionParam('z', 'z', 'Height of the anion layer in units of c (ideal 1/4).')],
    positions: (p) => [['elementA', [0, 0, 0]], ['elementB', [1 / 3, 2 / 3, num(p, 'z')]], ['elementB', [2 / 3, 1 / 3, -num(p, 'z')]]],
    example: { key: 'cdi2', read: (m) => ({ a: m.cell.a, c: m.cell.c, z: freeCoordinate(m, 'I', [1 / 3, 2 / 3, null]), elementA: Z('Cd'), elementB: Z('I') }) } },
  { id: 'mos2', name: 'Molybdenite (2H)', designation: 'C7 (MoS₂)', spaceGroup: 'P6₃/mmc', lattice: 'hexagonal', centring: 'P', keywords: ['C7', '2H', 'MoS2', 'TMD', 'trigonal prismatic'],
    roles: [{ ...A, label: 'Metal (2c)' }, { ...B, label: 'Chalcogen (4f)' }], internals: [fractionParam('z', 'z', 'Free coordinate of the chalcogen (4f), in units of c.')],
    positions: (p) => {
      const z = num(p, 'z');
      return [['elementA', [1 / 3, 2 / 3, 1 / 4]], ['elementA', [2 / 3, 1 / 3, 3 / 4]], ['elementB', [1 / 3, 2 / 3, z]], ['elementB', [2 / 3, 1 / 3, z + 1 / 2]], ['elementB', [2 / 3, 1 / 3, -z]], ['elementB', [1 / 3, 2 / 3, -z + 1 / 2]]];
    },
    example: { key: 'mos2', read: (m) => ({ a: m.cell.a, c: m.cell.c, z: freeCoordinate(m, 'S', [1 / 3, 2 / 3, null]) > 0.5 ? freeCoordinate(m, 'S', [1 / 3, 2 / 3, null]) : 1 - freeCoordinate(m, 'S', [1 / 3, 2 / 3, null]), elementA: Z('Mo'), elementB: Z('S') }) } },
  { id: 'rutile', name: 'Rutile', designation: 'C4 (TiO₂)', spaceGroup: 'P4₂/mnm', lattice: 'tetragonal', centring: 'P', keywords: ['C4', 'TiO2', 'SnO2'],
    roles: [{ ...A, label: 'Metal (2a)' }, { ...B, label: 'Anion (4f)' }], internals: [fractionParam('u', 'u', 'Anion coordinate (u, u, 0).')],
    positions: (p) => {
      const u = num(p, 'u');
      return [['elementA', [0, 0, 0]], ['elementA', [1 / 2, 1 / 2, 1 / 2]], ['elementB', [u, u, 0]], ['elementB', [-u, -u, 0]], ['elementB', [1 / 2 + u, 1 / 2 - u, 1 / 2]], ['elementB', [1 / 2 - u, 1 / 2 + u, 1 / 2]]];
    },
    example: { key: 'rutile', read: (m) => ({ a: m.cell.a, c: m.cell.c, u: freeCoordinate(m, 'O', [null, null, 0]), elementA: Z('Ti'), elementB: Z('O') }) } },
  { id: 'pyrite', name: 'Pyrite', designation: 'C2 (FeS₂)', spaceGroup: 'Pa-3', lattice: 'cubic', centring: 'P', keywords: ['C2', 'FeS2'],
    roles: [{ ...A, label: 'Metal (4a)' }, { ...B, label: 'Dimer anion (8c)' }], internals: [fractionParam('x', 'x', 'Anion coordinate (x, x, x).')],
    positions: (p) => {
      const x = num(p, 'x');
      const s: Vec3[] = [[x, x, x], [-x + 1 / 2, -x, x + 1 / 2], [-x, x + 1 / 2, -x + 1 / 2], [x + 1 / 2, -x + 1 / 2, -x], [-x, -x, -x], [x + 1 / 2, x, -x + 1 / 2], [x, -x + 1 / 2, x + 1 / 2], [-x + 1 / 2, x + 1 / 2, x]];
      return [['elementA', [0, 0, 0]], ['elementA', [1 / 2, 0, 1 / 2]], ['elementA', [0, 1 / 2, 1 / 2]], ['elementA', [1 / 2, 1 / 2, 0]], ...s.map((f) => ['elementB', f] as const)];
    },
    example: { key: 'pyrite', read: (m) => {
      const s = m.sites.find((t) => t.element === 'S' && Math.abs(t.f[0] - t.f[1]) < 1e-4 && Math.abs(t.f[1] - t.f[2]) < 1e-4)!;
      return { a: m.cell.a, x: s.f[0], elementA: Z('Fe'), elementB: Z('S') };
    } } },
  { id: 'spinel', name: 'Spinel', designation: 'H1₁ (MgAl₂O₄)', spaceGroup: 'Fd-3m', lattice: 'cubic', centring: 'F', keywords: ['H11', 'AB2O4', 'magnetite', 'ferrite'],
    roles: [{ ...A, label: 'Tetrahedral (8a)' }, { ...B, label: 'Octahedral (16d)' }, { ...X, label: 'Anion (32e)' }], internals: [fractionParam('x', 'x', 'Anion coordinate (x, x, x), origin choice 2 (ideal 1/4).')],
    positions: (p) => [...SPINEL_8A.map((f) => ['elementA', f] as const), ...SPINEL_16D.map((f) => ['elementB', f] as const), ...spinel32e(num(p, 'x')).map((f) => ['elementX', f] as const)],
    example: { key: 'magnetite', read: (m) => {
      const s = m.sites.find((t) => t.element === 'O' && Math.abs(t.f[0] - t.f[1]) < 1e-4 && Math.abs(t.f[1] - t.f[2]) < 1e-4 && t.f[0] < 0.5)!;
      return { a: m.cell.a, x: s.f[0], elementA: Z('Fe'), elementB: Z('Fe'), elementX: Z('O') };
    } } },
  { id: 'a15', name: 'A15 (β-tungsten type)', designation: 'A15 (Cr₃Si)', spaceGroup: 'Pm-3n', lattice: 'cubic', centring: 'P', keywords: ['A15', 'Cr3Si', 'Nb3Sn', 'beta-W'],
    roles: [{ ...A, label: 'Chain site (6c)' }, { ...B, label: 'bcc site (2a)' }],
    positions: () => [['elementB', [0, 0, 0]], ['elementB', [1 / 2, 1 / 2, 1 / 2]], ['elementA', [1 / 4, 0, 1 / 2]], ['elementA', [3 / 4, 0, 1 / 2]], ['elementA', [1 / 2, 1 / 4, 0]], ['elementA', [1 / 2, 3 / 4, 0]], ['elementA', [0, 1 / 2, 1 / 4]], ['elementA', [0, 1 / 2, 3 / 4]]],
    example: { key: 'nb3sn', read: (m) => ({ a: m.cell.a, elementA: Z('Nb'), elementB: Z('Sn') }) } },
  { id: 'c15', name: 'C15 Laves phase', designation: 'C15 (MgCu₂)', spaceGroup: 'Fd-3m', lattice: 'cubic', centring: 'F', keywords: ['C15', 'Laves', 'MgCu2'],
    roles: [{ ...A, label: 'Large atom (8a)' }, { ...B, label: 'Small atom (16d)' }],
    positions: () => [...SPINEL_8A.map((f) => ['elementA', f] as const), ...SPINEL_16D.map((f) => ['elementB', f] as const)],
    example: { key: 'mgcu2', read: (m) => ({ a: m.cell.a, elementA: Z('Mg'), elementB: Z('Cu') }) } },
  { id: 'heusler', name: 'Heusler (full)', designation: 'L2₁ (Cu₂MnAl)', spaceGroup: 'Fm-3m', lattice: 'cubic', centring: 'F', keywords: ['L21', 'Heusler', 'X2YZ', 'Cu2MnAl'],
    roles: [{ ...A, label: 'X (8c)' }, { ...B, label: 'Y (4b)' }, { ...X, label: 'Z (4a)' }],
    positions: () => [['elementA', [1 / 4, 1 / 4, 1 / 4]], ['elementA', [3 / 4, 3 / 4, 3 / 4]], ['elementB', [1 / 2, 1 / 2, 1 / 2]], ['elementX', [0, 0, 0]]],
    design: { a: 6, elementA: 29, elementB: 25, elementX: 13 } },
  { id: 'half-heusler', name: 'Half-Heusler', designation: 'C1b (MgAgAs)', spaceGroup: 'F-43m', lattice: 'cubic', centring: 'F', keywords: ['C1b', 'half-Heusler', 'XYZ', 'MgAgAs'],
    roles: [{ ...A, label: 'X (4c, tetrahedral)' }, { ...B, label: 'Y (4a)' }, { ...X, label: 'Z (4b)' }],
    positions: () => [['elementA', [1 / 4, 1 / 4, 1 / 4]], ['elementB', [0, 0, 0]], ['elementX', [1 / 2, 1 / 2, 1 / 2]]],
    design: { a: 6, elementA: 28, elementB: 22, elementX: 50 } },
];

function latticeParams(l: Lattice): ParamSpec[] {
  return l === 'cubic' ? [lengthParam('a', 'a', 1, 30)] : [lengthParam('a', 'a', 1, 30), lengthParam('c', 'c', 1, 60)];
}
function cellOf(l: Lattice, p: Resolved): Cell {
  const a = num(p, 'a');
  return l === 'cubic' ? cellFromParameters(a, a, a, 90, 90, 90)
    : l === 'tetragonal' ? cellFromParameters(a, a, num(p, 'c'), 90, 90, 90)
      : cellFromParameters(a, a, num(p, 'c'), 90, 90, 120);
}

function prototypeTemplate(t: Prototype, materials: ReadonlyMap<string, Material>): LatticeTemplate {
  const example = t.example ? materials.get(t.example.key) : undefined;
  const fromExample = example && t.example ? t.example.read(example) : undefined;
  const values: Record<string, ParamValue> = { ...(fromExample ?? t.design ?? {}) };
  const centred = t.centring !== 'P';
  if (centred) values.cell = 'conventional';
  const params: ParamSpec[] = [
    ...t.roles.map((r) => elementParam(r.key, r.label)),
    ...latticeParams(t.lattice),
    ...(t.internals ?? []),
    ...(centred ? [CELL_CHOICE] : []),
  ];
  const sameAsExample = (p: Resolved) => !!fromExample && Object.entries(fromExample).every(([k, v]) => p[k] === v);
  return defineTemplate({
    id: `prototype-${t.id}`,
    name: t.name,
    category: 'prototypes',
    summary: `${t.designation} · ${t.spaceGroup}${example ? ` · default ${example.name}` : ''}`,
    keywords: [t.designation, t.spaceGroup, ...t.keywords],
    params,
    defaults: values,
    dimensions: 3,
    build(p) {
      let cell = cellOf(t.lattice, p);
      const base: Site[] = t.positions(p).map(([role, f]) => ({ z: num(p, role), f, label: t.roles.find((r) => r.key === role)!.label.split(' ')[0] }));
      let sites = withCentring(base, CENTRING[t.centring]);
      const info = [`${t.designation} structure type, space group ${t.spaceGroup}; ${sites.length} atoms per conventional cell.`];
      if (centred && str(p, 'cell') === 'primitive') {
        const prim = primitiveCell(cell, sites);
        cell = prim.cell; sites = prim.sites;
        info.push(`Primitive cell: ${sites.length} atoms.`);
      }
      const nn = nearestDistance(cell, [true, true, true], sites);
      checkSeparation(nn);
      info.push(`Shortest interatomic distance ${nn.toFixed(4)} Å.`);
      const measured = sameAsExample(p);
      if (example && !measured) info.push(`Parameters differ from the example (${example.name}): design values.`);
      if (!example) info.push('No example material in the library: the lattice constant is a design value, not a measured one. Set it for your material.');
      const names = t.roles.map((r) => elementSymbol(num(p, r.key)));
      return {
        name: `${t.name.replace(/ \(.*\)$/, '')} (${[...new Set(names)].join(', ')})`,
        cell, periodic: [true, true, true], sites, bondCutoff: defaultCutoff(nn), block: [3, 3, 3], info,
        values: measured ? 'material' : 'design',
        ...(measured && example ? { source: materialCitation(example), license: materialLicense(example) } : {}),
      };
    },
  });
}

export function prototypeTemplates(file: MaterialsFile): LatticeTemplate[] {
  const byKey = new Map(file.materials.map((m) => [m.key, m]));
  return PROTOTYPES.map((t) => prototypeTemplate(t, byKey));
}

/** For tests: which example material each prototype reproduces with its defaults. */
export const PROTOTYPE_EXAMPLES: ReadonlyMap<string, string> = new Map(PROTOTYPES.filter((t) => t.example).map((t) => [`prototype-${t.id}`, t.example!.key]));
