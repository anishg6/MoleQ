/**
 * Oracle tests for the lattice generators. Closed-form references: commensurate twist angles
 * cos θ = (n² + 4nm + m²)/(2(n² + nm + m²)) and 4(n² + nm + m²) atoms for twisted bilayer graphene (divided by 3 when
 * 3 | (m − n)); nanotube unit cells N = 2(n² + nm + m²)/d_R hexagons with period √3|C|/d_R; vertex coordination of the
 * Archimedean tilings; interplanar spacings of fcc (111)/(100)/(110); measured COD structures for the prototypes.
 */
import { readFileSync } from 'node:fs';
import { blockCells, displayBonds, expandLattice, latticeProblems, rotateLattice, axisAngle, type LatticeEntity, type Vec3 } from '@moleq/kernel';
import { describe, expect, it } from 'vitest';
import {
  FIRST_BLOCK_ATOMS, LatticeParamError, buildLatticeCatalog, checkMaterials, createLatticeEntity, findCoincidence, loadLatticeCatalog,
  nanotubeGeometry, parseBasis, regenerateLattice, type GeneratedLattice, type LatticeTemplate, type Params,
} from '../src/index.js';
import { PROTOTYPE_EXAMPLES } from '../src/prototypes.js';
import { TILINGS } from '../src/tilings.js';

const materials = checkMaterials(JSON.parse(readFileSync(new URL('../../../data/lattice/materials.json', import.meta.url), 'utf8')));
const catalog = buildLatticeCatalog(materials);
const template = (id: string): LatticeTemplate => {
  const t = catalog.get(id);
  if (!t) throw new Error(`no template ${id}`);
  return t;
};
const gen = (id: string, params: Params = {}): GeneratedLattice => template(id).generate(params);
const entity = (g: GeneratedLattice, cells?: readonly [number, number, number]): LatticeEntity =>
  createLatticeEntity({ id: 'l1', template: { id: 't', name: 'T' }, params: {}, generated: g, origin: [0, 0, 0], ...(cells ? { cells: blockCells([0, 0, 0], [cells[0] - 1, cells[1] - 1, cells[2] - 1]) } : {}) });
const graphite = materials.materials.find((m) => m.key === 'graphite')!;
const A_G = graphite.cell.a;

/** Neighbour counts (within cutoff) of the atoms in the central cell of a 3-cell-wide block along periodic axes. */
function coordination(g: GeneratedLattice, cutoff: number): { counts: number[]; distances: number[] } {
  const n = g.periodic.map((p) => (p ? 3 : 1)) as [number, number, number];
  const l = entity(g, n);
  const atoms = expandLattice(l);
  const centre = (i: number) => (g.periodic[i] ? 1 : 0);
  const { pairs } = displayBonds(atoms.positions, atoms.count, cutoff);
  const counts = new Map<number, number>();
  const distances: number[] = [];
  const inCentre = (a: number) => atoms.cells[3 * a] === centre(0) && atoms.cells[3 * a + 1] === centre(1) && atoms.cells[3 * a + 2] === centre(2);
  for (let k = 0; k < pairs.length; k += 2) {
    const a = pairs[k]!, b = pairs[k + 1]!;
    const d = Math.hypot(atoms.positions[3 * a]! - atoms.positions[3 * b]!, atoms.positions[3 * a + 1]! - atoms.positions[3 * b + 1]!, atoms.positions[3 * a + 2]! - atoms.positions[3 * b + 2]!);
    for (const x of [a, b]) if (inCentre(x)) { counts.set(x, (counts.get(x) ?? 0) + 1); distances.push(d); }
  }
  const central: number[] = [];
  for (let a = 0; a < atoms.count; a++) if (inCentre(a)) central.push(counts.get(a) ?? 0);
  return { counts: central, distances };
}

/** Sorted distances (Å) from every atom of the cell to all atoms within r (periodic images included). */
function pairDistances(cell: readonly Vec3[], sites: readonly { f: Vec3 }[], r: number): number[] {
  const along = (f: Vec3, k: 0 | 1 | 2) => f[0] * cell[0]![k] + f[1] * cell[1]![k] + f[2] * cell[2]![k];
  const cart = (f: Vec3): Vec3 => [along(f, 0), along(f, 1), along(f, 2)];
  const out: number[] = [];
  const reach = 3;
  for (const s of sites) {
    const p = cart(s.f);
    for (const t of sites) for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) for (let k = -reach; k <= reach; k++) {
      const q = cart([t.f[0] + i, t.f[1] + j, t.f[2] + k]);
      const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      if (d > 1e-6 && d < r) out.push(d);
    }
  }
  return out.sort((x, y) => x - y);
}

describe('catalog', () => {
  it('holds every family, with unique IDs', () => {
    const count = (c: string) => catalog.inCategory(c as never).length;
    expect(count('bravais-3d')).toBe(14);
    expect(count('bravais-2d')).toBe(5);
    expect(count('tilings')).toBe(11);
    expect(count('materials')).toBe(materials.materials.length);
    expect(count('prototypes')).toBe(23);
    expect(count('twisted')).toBe(5);
    expect(catalog.templates.length).toBeGreaterThan(130);
  });

  it('generates every template with its defaults as a valid lattice entity within the limits', () => {
    for (const t of catalog.templates) {
      const g = t.generate({});
      const l = entity(g);
      expect(latticeProblems(l), t.id).toEqual([]);
      expect(g.sites.every((s) => s.z >= 1 && s.z <= 103 && s.f.every(Number.isFinite)), t.id).toBe(true);
      expect(g.bondCutoff, t.id).toBeGreaterThan(0);
      expect(g.block.reduce((a, b) => a * b, 1) * g.sites.length, t.id).toBeLessThanOrEqual(Math.max(FIRST_BLOCK_ATOMS, g.sites.length));
      expect(g.values === 'design' || !!g.source, t.id).toBe(true);
    }
  }, 60_000);

  it('is deterministic', () => {
    for (const id of ['twisted-graphene', 'nanotube', 'slab-hkl', 'tiling-3.3.3.3.6', 'prototype-spinel']) expect(gen(id)).toEqual(gen(id));
  });

  it('searches names, keywords and formulas, ignoring case and subscripts', () => {
    const ids = (q: string) => catalog.search(q).map((t) => t.id);
    expect(ids('magic angle')).toContain('twisted-graphene');
    expect(ids('MoS2')).toContain('layer-mos2');
    expect(ids('mos2 twisted')).toEqual(expect.arrayContaining(['twisted-tmd', 'twisted-hetero']));
    expect(ids('mos2 twisted')).not.toContain('twisted-graphene');
    expect(ids('perovskite')).toEqual(expect.arrayContaining(['prototype-perovskite', 'material-srtio3', 'material-batio3']));
    expect(ids('COD 9008564')).toEqual(['material-diamond']);
    expect(ids('zzzz')).toEqual([]);
  });

  it('loads lazily through a dynamic import', async () => {
    const c = await loadLatticeCatalog();
    expect(c.templates.length).toBe(catalog.templates.length);
  });
});

describe('parameters', () => {
  it('are checked against their specs', () => {
    const err = (id: string, p: Params) => { try { gen(id, p); return null; } catch (e) { return e as LatticeParamError; } };
    expect(err('bravais-cF', { a: 0.1 })).toMatchObject({ key: 'a', name: 'LatticeParamError' });
    expect(err('bravais-cF', { element: 0 })?.key).toBe('element');
    expect(err('bravais-cF', { cell: 'weird' })?.key).toBe('cell');
    expect(err('nanotube', { n: 3.5 })?.message).toMatch(/whole number/);
    expect(err('bravais-cF', { colour: 1 })?.message).toMatch(/Unknown parameter "colour"/);
    expect(err('nanotube', { n: 4, m: 6 })?.key).toBe('m');
    expect(err('bravais-aP', { alpha: 30, beta: 30, gamma: 150 })?.key).toBe('alpha');
    expect(err('twisted-graphene', { angle: 1.05, tolerance: 0.0001, maxAtoms: 100 })?.key).toBe('tolerance');
  });

  it('parses custom bases strictly and never evaluates them', () => {
    expect(parseBasis('# rock salt\nNa 0 0 0\ncl 1/2 1/2 1/2 anion')).toEqual([{ z: 11, f: [0, 0, 0] }, { z: 17, f: [0.5, 0.5, 0.5], label: 'anion' }]);
    expect(() => parseBasis('Xx 0 0 0')).toThrow(/unknown element/);
    expect(() => parseBasis('C 0 0')).toThrow(/Element x y z/);
    expect(() => parseBasis('C 1/0 0 0')).toThrow(/not a number/);
    expect(() => parseBasis('C eval(1) 0 0')).toThrow(/not a number/);
    expect(() => parseBasis('')).toThrow(/at least one atom/);
    expect(() => parseBasis(Array.from({ length: 401 }, () => 'C 0 0 0').join('\n'))).toThrow(/At most 400/);
    expect(() => gen('custom', { basis: 'C 0 0 0\nC 0.01 0 0' })).toThrow(/apart/);
  });
});

describe('twisted and moiré stacks', () => {
  const formula = (n: number, m: number) => (Math.acos((n * n + 4 * n * m + m * m) / (2 * (n * n + n * m + m * m))) * 180) / Math.PI;
  const tbg = (target: number, tolerance = 0.01) => findCoincidence({ aBottom: A_G, aTop: A_G, atomsPerBottomCell: 2, atomsPerTopCell: 2, targetDeg: target, toleranceDeg: tolerance, maxStrain: 0, maxAtoms: 60000 })!;

  it('finds the commensurate angles and moiré cells of twisted bilayer graphene', () => {
    const cases: [number, number, number][] = [[31, 32, 11908], [1, 2, 28], [2, 3, 76], [5, 6, 364]];
    for (const [n, m, atoms] of cases) {
      const co = tbg(formula(n, m));
      expect(co.twist).toBeCloseTo(formula(n, m), 9);
      expect(co.atoms).toBe(atoms);
      expect(co.strain).toBe(0);
    }
    expect(formula(31, 32)).toBeCloseTo(1.0501, 4);
    // 3 | (m − n): the cell is three times smaller than n² + nm + m² cells.
    const co = tbg(formula(1, 4));
    expect(co.twist).toBeCloseTo(38.2132, 4);
    expect(co.atoms).toBe((4 * 21) / 3);
  });

  it('builds the 1.05° magic-angle cell: 11 908 atoms, moiré period a / (2 sin θ/2)', () => {
    const g = gen('twisted-graphene', { angle: 1.05 });
    expect(g.sites.length).toBe(11908);
    const L = Math.hypot(g.cell[0][0], g.cell[0][1]);
    const theta = (formula(31, 32) * Math.PI) / 180;
    expect(L).toBeCloseTo(A_G / (2 * Math.sin(theta / 2)), 6);
    expect(L).toBeCloseTo(A_G * Math.sqrt(2977), 9);
    expect(g.sites.filter((s) => s.label?.startsWith('L1 ')).length).toBe(5954);
    expect(g.bondCutoff).toBeCloseTo(1.1 * (A_G / Math.sqrt(3)), 3);
    expect(g.info.join(' ')).toMatch(/1\.0501°/);
  });

  it('names twisted stacks in sentence case and keeps formulas as written', () => {
    expect(gen('twisted-graphene', { angle: 1.05 }).name).toBe('Twisted bilayer graphene (1.050°)');
    expect(gen('twisted-graphene-multilayer', { layers: 3, angle: 1.05 }).name).toMatch(/^Twisted 3-layer graphene \(/);
    expect(gen('twisted-tmd', { material: 'mos2', angle: 3 }).name).toMatch(/^Twisted bilayer MoS₂ \(/);
  });

  it('keeps every carbon three-fold coordinated at a/√3 inside each twisted layer', () => {
    for (const angle of [21.787, 13.174]) {
      const g = gen('twisted-graphene', { angle, tolerance: 0.001, axis: 'atom' });
      const { counts, distances } = coordination(g, 1.6);
      expect(counts.every((c) => c === 3)).toBe(true);
      for (const d of distances) expect(d).toBeCloseTo(A_G / Math.sqrt(3), 6);
    }
  });

  it('stacks alternating layers in the same cell (twisted trilayer)', () => {
    const g = gen('twisted-graphene-multilayer', { layers: 3, angle: 1.05 });
    expect(g.sites.length).toBe(3 * 5954);
    const heights = new Set(g.sites.map((s) => s.f[2].toFixed(6)));
    expect(heights.size).toBe(3);
  });

  it('makes heterobilayers commensurate with a small isotropic strain of the top layer', () => {
    const hbn = materials.materials.find((m) => m.key === 'bn-hexagonal')!;
    const co = findCoincidence({ aBottom: A_G, aTop: hbn.cell.a, atomsPerBottomCell: 2, atomsPerTopCell: 2, targetDeg: 0, toleranceDeg: 0.05, maxStrain: 0.001, maxAtoms: 20000 })!;
    expect(Math.abs(co.strain)).toBeLessThanOrEqual(0.001);
    expect(A_G * Math.sqrt(co.cellsBottom)).toBeCloseTo(hbn.cell.a * (1 + co.strain) * Math.sqrt(co.cellsTop), 9);
    const g = gen('twisted-hetero');
    expect(g.sites.filter((s) => s.z === 6).length).toBe(2 * co.cellsBottom);
    expect(g.sites.filter((s) => s.z === 5).length).toBe(co.cellsTop);
    const { counts } = coordination(g, 1.6);
    expect(counts.every((c) => c === 3)).toBe(true);
  });

  it('turns h-BN antiparallel by a further 60° (B over N at zero twist)', () => {
    const g = gen('twisted-hbn', { angle: 0, alignment: 'antiparallel', tolerance: 0.001 });
    expect(g.sites.length).toBe(4);
    const top = g.sites.filter((s) => s.label?.startsWith('L2 '));
    const bottom = g.sites.filter((s) => s.label?.startsWith('L1 '));
    for (const t of top) {
      const below = bottom.find((b) => Math.abs(b.f[0] - t.f[0]) < 1e-6 && Math.abs(b.f[1] - t.f[1]) < 1e-6);
      expect(below && below.z !== t.z).toBe(true);
    }
  });
});

describe('nanotubes and ribbons', () => {
  it('reproduces the (n, m) unit cells', () => {
    const cases: [number, number, number, number][] = [[10, 10, 40, A_G], [10, 0, 40, Math.sqrt(3) * A_G], [6, 5, 364, Math.sqrt(3) * A_G * Math.sqrt(91)]];
    for (const [n, m, atoms, period] of cases) {
      const g = gen('nanotube', { n, m });
      expect(g.sites.length).toBe(atoms);
      expect(g.cell[2][2]).toBeCloseTo(period, 9);
      expect(nanotubeGeometry(n, m, A_G).atoms).toBe(atoms);
    }
    // d = a√(n² + nm + m²)/π: 13.585 Å with the graphite a = 2.464 Å (13.56 Å with the often-quoted a = 2.46 Å).
    expect(nanotubeGeometry(10, 10, A_G).diameter).toBeCloseTo((A_G * Math.sqrt(300)) / Math.PI, 9);
    expect(nanotubeGeometry(10, 10, 2.46).diameter).toBeCloseTo(13.56, 2);
  });

  it('puts every atom on the cylinder with three neighbours', () => {
    const g = gen('nanotube', { n: 8, m: 3 });
    const box = g.cell[0][0];
    const R = (A_G * Math.sqrt(64 + 24 + 9)) / (2 * Math.PI);
    for (const s of g.sites) expect(Math.hypot((s.f[0] - 0.5) * box, (s.f[1] - 0.5) * box)).toBeCloseTo(R, 9);
    expect(coordination(g, 1.6).counts.every((c) => c === 3)).toBe(true);
  });

  it('cuts 7-AGNR and 6-ZGNR with saturated edges', () => {
    const agnr = gen('nanoribbon', { edge: 'armchair', width: 7, hydrogen: true });
    expect(agnr.sites.filter((s) => s.z === 6).length).toBe(14);
    expect(agnr.sites.filter((s) => s.z === 1).length).toBe(4);
    expect(agnr.cell[0][0]).toBeCloseTo(Math.sqrt(3) * A_G, 9);
    const zgnr = gen('nanoribbon', { edge: 'zigzag', width: 6, hydrogen: true });
    expect(zgnr.sites.filter((s) => s.z === 6).length).toBe(12);
    expect(zgnr.sites.filter((s) => s.z === 1).length).toBe(2);
    expect(zgnr.cell[0][0]).toBeCloseTo(A_G, 9);
    for (const g of [agnr, zgnr]) {
      const l = entity(g, [3, 1, 1]);
      const atoms = expandLattice(l);
      const { pairs } = displayBonds(atoms.positions, atoms.count, 1.6);
      const deg = new Array<number>(atoms.count).fill(0);
      for (let k = 0; k < pairs.length; k += 2) { deg[pairs[k]!]!++; deg[pairs[k + 1]!]!++; }
      for (let a = 0; a < atoms.count; a++) {
        if (atoms.cells[3 * a] !== 1) continue;
        expect(deg[a]).toBe(atoms.atomicNumbers[a] === 6 ? 3 : 1);
      }
    }
  });
});

describe('tilings and model lattices', () => {
  const vertices: Record<string, number> = { '3.3.3.3.3.3': 1, '4.4.4.4': 1, '6.6.6': 2, '3.6.3.6': 3, '4.8.8': 4, '3.12.12': 6, '4.6.12': 12, '3.4.6.4': 6, '3.3.3.3.6': 6, '3.3.3.4.4': 2, '3.3.4.3.4': 4 };
  it.each(TILINGS.map((t) => [t.id, t.coordination] as const))('%s: every vertex has the right neighbours, all at d', (id, z) => {
    const d = 2.5;
    const g = gen(`tiling-${id}`, { d });
    expect(g.sites.length).toBe(vertices[id]);
    const { counts, distances } = coordination(g, d * 1.05);
    expect(counts.every((c) => c === z)).toBe(true);
    for (const x of distances) expect(x).toBeCloseTo(d, 9);
  });

  it('gives the model lattices their coordination', () => {
    const check = (id: string, expected: Record<string, number>) => {
      const g = gen(id, { d: 2 });
      const { counts } = coordination(g, 2.05);
      g.sites.forEach((s, i) => expect(counts[i], `${id} ${s.label}`).toBe(expected[s.label ?? '']));
    };
    check('model-lieb', { corner: 4, edge: 2 });
    check('model-lieb-3d', { corner: 6, edge: 2 });
    const pyro = gen('model-pyrochlore', { d: 2 });
    expect(pyro.sites.length).toBe(16);
    expect(coordination(pyro, 2.05).counts.every((c) => c === 6)).toBe(true);
  });
});

describe('Bravais lattices and prototypes', () => {
  it('have the right number of lattice points per conventional and primitive cell', () => {
    const points: Record<string, number> = { cP: 1, cI: 2, cF: 4, tP: 1, tI: 2, oP: 1, oC: 2, oI: 2, oF: 4, hP: 1, hR: 1, mP: 1, mC: 2, aP: 1 };
    for (const [id, n] of Object.entries(points)) {
      const conv = gen(`bravais-${id}`);
      expect(conv.sites.length, id).toBe(n);
      if (n > 1) {
        const prim = gen(`bravais-${id}`, { cell: 'primitive' });
        expect(prim.sites.length, id).toBe(1);
        const vol = (c: readonly Vec3[]) => Math.abs(c[0]![0] * (c[1]![1] * c[2]![2] - c[1]![2] * c[2]![1]) - c[0]![1] * (c[1]![0] * c[2]![2] - c[1]![2] * c[2]![0]) + c[0]![2] * (c[1]![0] * c[2]![1] - c[1]![1] * c[2]![0]));
        expect(vol(prim.cell) * n).toBeCloseTo(vol(conv.cell), 9);
      }
    }
  });

  it('reproduce their example materials (same pair distances out to 6 Å)', () => {
    for (const [id, key] of PROTOTYPE_EXAMPLES) {
      const g = gen(id);
      const m = materials.materials.find((x) => x.key === key)!;
      expect(g.values, id).toBe('material');
      expect(g.sites.length, id).toBe(m.sites.length);
      const c = m.cell, deg = Math.PI / 180;
      const cy = (Math.cos(c.alpha * deg) - Math.cos(c.beta * deg) * Math.cos(c.gamma * deg)) / Math.sin(c.gamma * deg);
      const cell: Vec3[] = [[c.a, 0, 0], [c.b * Math.cos(c.gamma * deg), c.b * Math.sin(c.gamma * deg), 0], [c.c * Math.cos(c.beta * deg), c.c * cy, c.c * Math.sqrt(1 - Math.cos(c.beta * deg) ** 2 - cy * cy)]];
      const ref = pairDistances(cell, m.sites, 6);
      const got = pairDistances(g.cell, g.sites, 6);
      expect(got.length, id).toBe(ref.length);
      const worst = Math.max(...got.map((d, i) => Math.abs(d - ref[i]!)));
      expect(worst, id).toBeLessThan(2e-3);
    }
  });

  it('reduce centred prototypes to primitive cells', () => {
    const sizes: Record<string, [number, number]> = { 'prototype-fcc': [4, 1], 'prototype-diamond': [8, 2], 'prototype-rocksalt': [8, 2], 'prototype-spinel': [56, 14], 'prototype-heusler': [16, 4], 'prototype-bcc': [2, 1] };
    for (const [id, [conv, prim]] of Object.entries(sizes)) {
      expect(gen(id).sites.length, id).toBe(conv);
      expect(gen(id, { cell: 'primitive' }).sites.length, id).toBe(prim);
    }
    const fcc = gen('prototype-fcc', { cell: 'primitive' });
    const a = materials.materials.find((m) => m.key === 'copper')!.cell.a;
    for (const v of fcc.cell) expect(Math.hypot(...v)).toBeCloseTo(a / Math.SQRT2, 9);
  });

  it('marks edited prototype parameters as design values', () => {
    expect(gen('prototype-fcc', { a: 3.7 }).values).toBe('design');
    expect(gen('prototype-heusler').values).toBe('design');
    expect(gen('prototype-heusler').info.join(' ')).toMatch(/design value/);
  });
});

describe('surface slabs', () => {
  const cu = materials.materials.find((m) => m.key === 'copper')!.cell.a;
  const period = (g: GeneratedLattice, layers: number) => g.cell[2][2] / layers;
  const side = (g: GeneratedLattice, i: 0 | 1) => Math.hypot(...g.cell[i]);
  it('cuts fcc copper along (111), (100) and (110)', () => {
    const s111 = gen('slab-hkl', { material: 'copper', h: 1, k: 1, l: 1, layers: 3 });
    expect(s111.sites.length).toBe(3);
    expect(period(s111, 3)).toBeCloseTo(cu / Math.sqrt(3), 9);
    expect(side(s111, 0)).toBeCloseTo(cu / Math.SQRT2, 9);
    expect(side(s111, 1)).toBeCloseTo(cu / Math.SQRT2, 9);
    const s100 = gen('slab-hkl', { material: 'copper', h: 1, k: 0, l: 0, layers: 4 });
    expect(s100.sites.length).toBe(4);
    expect(period(s100, 4)).toBeCloseTo(cu / 2, 9);
    expect(side(s100, 0) * side(s100, 1)).toBeCloseTo(cu * cu / 2, 9);
    const s110 = gen('slab-hkl', { material: 'copper', h: 1, k: 1, l: 0, layers: 2 });
    expect(period(s110, 2)).toBeCloseTo(cu / (2 * Math.SQRT2), 9);
    expect(side(s110, 0) * side(s110, 1)).toBeCloseTo((cu * cu) / Math.SQRT2, 9);
  });

  it('keeps the bulk composition per layer period', () => {
    const nacl = gen('slab-hkl', { material: 'nacl', h: 1, k: 0, l: 0, layers: 2 });
    expect(nacl.sites.filter((s) => s.z === 11).length).toBe(2);
    expect(nacl.sites.filter((s) => s.z === 17).length).toBe(2);
    const si = gen('slab-hkl', { material: 'silicon', h: 1, k: 1, l: 1, layers: 2, termination: 0.3 });
    expect(si.sites.length).toBe(4);
    const a = materials.materials.find((m) => m.key === 'silicon')!.cell.a;
    expect(period(si, 2)).toBeCloseTo(a / Math.sqrt(3), 9);
  });
});

describe('lattice entities', () => {
  it('keeps the orientation, origin and cells when regenerated with new parameters', () => {
    const t = template('prototype-fcc');
    const g1 = t.generate({});
    const l0 = createLatticeEntity({ id: 'l7', template: t, params: {}, generated: g1, origin: [1, 2, 3] });
    const turned = rotateLattice(l0, axisAngle([0, 0, 1], Math.PI / 6), [1, 2, 3]);
    const g2 = t.generate({ a: 4 });
    const l1 = regenerateLattice(turned, t, { a: 4 }, g2, g1, false);
    expect(l1.id).toBe('l7');
    expect(l1.origin).toEqual(turned.origin);
    expect(l1.cells).toEqual(turned.cells);
    expect(Math.atan2(l1.cell[0][1], l1.cell[0][0])).toBeCloseTo(Math.PI / 6, 9);
    expect(Math.hypot(...l1.cell[0])).toBeCloseTo(4, 9);
    expect(l1.template).toEqual({ id: 'prototype-fcc', generator: 'moleq-lattice/1', params: { a: 4 } });
    expect(latticeProblems(l1)).toEqual([]);
  });
});
