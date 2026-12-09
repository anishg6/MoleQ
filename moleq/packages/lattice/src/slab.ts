/**
 * Surface slabs: a crystal cut parallel to the (hkl) planes of its conventional cell, periodic in the plane.
 *
 * The bulk is reduced to its primitive cell; the Miller indices are carried into that basis (h′ = P·h), and the plane
 * lattice is spanned by the two shortest integer vectors u, v with h′·u = h′·v = 0 and u × v = ±h′ (a primitive 2D
 * basis); a third vector w with h′·w = 1 completes a cell of the same volume (det = 1). The slab stacks L copies along
 * w, re-expressed with the third axis along the surface normal. Bulk-terminated and unrelaxed.
 */
import type { Vec3 } from '@moleq/kernel';
import { checkSeparation, countParam, defaultCutoff, defineTemplate, fractionParam, nearestDistance, num, primitiveCell, str, wrapSite, type Site } from './build.js';
import { materialCell, materialCitation, materialLicense, materialSites, type MaterialsFile } from './materials.js';
import { LatticeParamError, type LatticeTemplate } from './types.js';
import { combine, cross, dot, gcd, norm, round, toCart, toFrac, unit, wrap, type Cell } from './vec.js';

type Int3 = [number, number, number];

const icross = (a: Int3, b: Int3): Int3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const idot = (a: Int3, b: Int3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const same = (a: Int3, b: Int3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export interface SlabResult {
  readonly cell: Cell;
  readonly sites: Site[];
  /** Repeat distance of the layers along the normal (Å). */
  readonly layerPeriod: number;
  /** Miller indices in the primitive basis and the integer vectors used. */
  readonly primitiveHkl: Int3;
  readonly atomsPerLayer: number;
}

export function buildSlab(cell: Cell, bulkSites: readonly Site[], hkl: Int3, layers: number, shift: number): SlabResult {
  if (hkl.every((x) => x === 0)) throw new LatticeParamError('h', 'Miller indices (0 0 0) do not define a plane.');
  const prim = primitiveCell(cell, bulkSites);
  // h′_i = Σ_j P_ij h_j, scaled to integers (centring vectors have denominators 2 or 3).
  const raw = prim.vectors.map((v) => 6 * (v[0] * hkl[0] + v[1] * hkl[1] + v[2] * hkl[2]));
  if (raw.some((x) => Math.abs(x - Math.round(x)) > 1e-6)) throw new Error('slab: non-integral Miller indices in the primitive basis');
  let hp = raw.map(Math.round) as Int3;
  const g = gcd(gcd(hp[0], hp[1]), hp[2]);
  hp = hp.map((x) => x / g) as Int3;
  const K = Math.min(12, Math.max(...hp.map(Math.abs)) + 2);
  const inPlane: { u: Int3; len: number }[] = [];
  const third: { u: Int3; len: number }[] = [];
  for (let i = -K; i <= K; i++) for (let j = -K; j <= K; j++) for (let k = -K; k <= K; k++) {
    const u: Int3 = [i, j, k];
    const d = idot(hp, u);
    if (d !== 0 && d !== 1) continue;
    if (i === 0 && j === 0 && k === 0) continue;
    const len = norm(toCart(prim.cell, u));
    (d === 0 ? inPlane : third).push({ u, len });
  }
  const order = (a: { u: Int3; len: number }, b: { u: Int3; len: number }) => a.len - b.len || a.u[0] - b.u[0] || a.u[1] - b.u[1] || a.u[2] - b.u[2];
  inPlane.sort(order); third.sort(order);
  let c1 = inPlane[0]?.u;
  const neg = (v: Int3): Int3 => [-v[0], -v[1], -v[2]];
  let c2 = c1 && inPlane.find((x) => same(icross(c1!, x.u), hp) || same(icross(c1!, x.u), neg(hp)))?.u;
  const w = third[0]?.u;
  if (!c1 || !c2 || !w) throw new LatticeParamError('h', 'These Miller indices are too large for this cell; use smaller indices.');
  if (!same(icross(c1, c2), hp)) [c1, c2] = [c2, c1];
  const A1 = toCart(prim.cell, c1), A2 = toCart(prim.cell, c2), W = toCart(prim.cell, w);
  const newCell = combine([c1, c2, w], prim.cell);
  const n = unit(cross(A1, A2));
  const wn = dot(W, n);
  // W = α·A1 + β·A2 + wn·n
  const g11 = dot(A1, A1), g12 = dot(A1, A2), g22 = dot(A2, A2), r1 = dot(W, A1), r2 = dot(W, A2), dg = g11 * g22 - g12 * g12;
  const alpha = (r1 * g22 - r2 * g12) / dg, beta = (g11 * r2 - g12 * r1) / dg;
  const base = prim.sites.map((s) => {
    const f = toFrac(newCell, toCart(prim.cell, s.f));
    return { s, f: [wrap(f[0]), wrap(f[1]), wrap(wrap(f[2]) + shift)] as Vec3 };
  });
  const e1 = unit(A1), e2 = cross(n, e1);
  const out: Cell = [[norm(A1), 0, 0], [round(dot(A2, e1)), round(dot(A2, e2)), 0], [0, 0, layers * wn]];
  const sites: Site[] = [];
  for (let t = 0; t < layers; t++) {
    for (const { s, f } of base) {
      const h = f[2] + t;
      sites.push(wrapSite({ ...s, f: [f[0] + h * alpha, f[1] + h * beta, h / layers] }, [true, true, false]));
    }
  }
  return { cell: out, sites, layerPeriod: wn, primitiveHkl: hp, atomsPerLayer: prim.sites.length };
}

export function slabTemplates(file: MaterialsFile): LatticeTemplate[] {
  if (!file.materials.length) return [];
  const options = file.materials.map((m) => ({ value: m.key, label: m.name }));
  const fallback = file.materials.some((m) => m.key === 'copper') ? 'copper' : options[0]!.value;
  const miller = (key: string, label: string) => ({ kind: 'number' as const, key, label, unit: '' as const, min: -9, max: 9, step: 1, integer: true });
  return [defineTemplate({
    id: 'slab-hkl', name: 'Surface slab (hkl)', category: 'surfaces',
    summary: 'Any library crystal cut along (hkl); periodic in the surface plane',
    keywords: ['surface', 'slab', 'Miller', 'facet', '(111)', '(100)', '(110)', 'termination'],
    params: [
      { kind: 'choice', key: 'material', label: 'Crystal', options },
      miller('h', 'h'), miller('k', 'k'), miller('l', 'l'),
      countParam('layers', 'Layers', 1, 40, 'Repeats of the bulk layer period along the surface normal.'),
      fractionParam('termination', 'Termination offset', 'Shifts where the bulk is cut, as a fraction of the layer period.'),
    ],
    defaults: { material: fallback, h: 1, k: 1, l: 1, layers: 4, termination: 0 },
    dimensions: 2,
    build(p) {
      const m = file.materials.find((x) => x.key === str(p, 'material'))!;
      const hkl: Int3 = [num(p, 'h'), num(p, 'k'), num(p, 'l')];
      const bulkCell = materialCell(m), bulk = materialSites(m);
      const slab = buildSlab(bulkCell, bulk, hkl, num(p, 'layers'), num(p, 'termination'));
      const bulkNearest = nearestDistance(bulkCell, [true, true, true], bulk);
      const nn = nearestDistance(slab.cell, [true, true, false], slab.sites, slab.sites.length > 400 ? bulkNearest : undefined);
      checkSeparation(nn);
      const [a1, a2] = slab.cell;
      const gamma = (Math.acos(dot(a1, a2) / (norm(a1) * norm(a2))) * 180) / Math.PI;
      return {
        name: `${m.name.replace(/ \(.*\)$/, '')} (${hkl.join(' ')}) slab`, cell: slab.cell, periodic: [true, true, false], sites: slab.sites,
        bondCutoff: defaultCutoff(bulkNearest), block: [4, 4, 1],
        info: [
          `(${hkl.join(' ')}) surface of ${m.name}: in-plane cell ${norm(a1).toFixed(4)} Å × ${norm(a2).toFixed(4)} Å at ${gamma.toFixed(2)}°.`,
          `${num(p, 'layers')} × ${slab.layerPeriod.toFixed(4)} Å layer period; ${slab.atomsPerLayer} atoms per period, ${slab.sites.length} in the slab cell.`,
          'Bulk-terminated and unrelaxed (no reconstruction).',
        ],
        values: 'material', source: materialCitation(m), license: materialLicense(m),
      };
    },
  })];
}
