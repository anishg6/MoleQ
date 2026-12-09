/**
 * The 11 Archimedean (uniform) tilings of the plane and common model lattices (Lieb, pyrochlore, stacked kagome,
 * stacked honeycomb, 3D Lieb). Atoms sit on the vertices; every edge has length d. Vertex positions follow from the
 * tilings' geometry (Grünbaum & Shephard, Tilings and Patterns, 1987, §2.1); parameters are design values.
 */
import type { Vec3 } from '@moleq/kernel';
import {
  CENTRING, checkSeparation, defaultCutoff, defineTemplate, elementParam, lengthParam, nearestDistance, num,
  withCentring, wrapSite, type Resolved, type Site,
} from './build.js';
import { FLAT_LAYER_HEIGHT } from './bravais.js';
import { elementSymbol } from './elements.js';
import type { LatticeTemplate, ParamSpec } from './types.js';
import { toFrac, type Cell } from './vec.js';

const R3 = Math.sqrt(3);
const hexCell = (a: number, height = FLAT_LAYER_HEIGHT): Cell => [[a, 0, 0], [-a / 2, (a * R3) / 2, 0], [0, 0, height]];
const squareCell = (a: number): Cell => [[a, 0, 0], [0, a, 0], [0, 0, FLAT_LAYER_HEIGHT]];
const polar = (r: number, deg: number): Vec3 => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180), 0];
const at = (cell: Cell, points: readonly Vec3[], z: number, label?: string): Site[] =>
  points.map((p) => wrapSite({ z, f: toFrac(cell, p), ...(label ? { label } : {}) }, [true, true, false]));

interface Tiling {
  readonly id: string;
  readonly name: string;
  readonly symbol: string;
  readonly keywords: readonly string[];
  /** Vertex neighbours (all at distance d). */
  readonly coordination: number;
  readonly build: (d: number, z: number) => { cell: Cell; sites: Site[] };
}

/** Centres of the two honeycomb sublattices of a hexagonal cell with side a, as Cartesian points. */
const honeycombCentres = (a: number): [Vec3, Vec3] => [[0, a / R3, 0], [a / 2, a / (2 * R3), 0]];

export const TILINGS: readonly Tiling[] = [
  { id: '3.3.3.3.3.3', name: 'Triangular', symbol: '3⁶', keywords: ['hexagonal', 'triangular lattice'], coordination: 6,
    build: (d, z) => { const cell = hexCell(d); return { cell, sites: [{ z, f: [0, 0, 0] }] }; } },
  { id: '4.4.4.4', name: 'Square', symbol: '4⁴', keywords: ['square lattice'], coordination: 4,
    build: (d, z) => { const cell = squareCell(d); return { cell, sites: [{ z, f: [0, 0, 0] }] }; } },
  { id: '6.6.6', name: 'Honeycomb', symbol: '6³', keywords: ['hexagonal', 'graphene-like'], coordination: 3,
    build: (d, z) => { const cell = hexCell(d * R3); return { cell, sites: [{ z, f: [1 / 3, 2 / 3, 0] }, { z, f: [2 / 3, 1 / 3, 0] }] }; } },
  { id: '3.6.3.6', name: 'Kagome (trihexagonal)', symbol: '3.6.3.6', keywords: ['kagome', 'trihexagonal'], coordination: 4,
    build: (d, z) => { const cell = hexCell(2 * d); return { cell, sites: [{ z, f: [0.5, 0, 0] }, { z, f: [0, 0.5, 0] }, { z, f: [0.5, 0.5, 0] }] }; } },
  { id: '4.8.8', name: 'Truncated square', symbol: '4.8²', keywords: ['octagon-square', 'square-octagon'], coordination: 3,
    build: (d, z) => {
      const a = d * (1 + Math.SQRT2);
      const cell = squareCell(a);
      const c: Vec3 = [a / 2, a / 2, 0], r = d / Math.SQRT2;
      return { cell, sites: at(cell, [0, 90, 180, 270].map((t) => { const p = polar(r, t); return [c[0] + p[0], c[1] + p[1], 0] as Vec3; }), z) };
    } },
  { id: '3.12.12', name: 'Truncated hexagonal', symbol: '3.12²', keywords: ['dodecagon'], coordination: 3,
    build: (d, z) => {
      const a = d * (2 + R3);
      const cell = hexCell(a);
      const [A, B] = honeycombCentres(a), r = d / R3;
      const pts = [...[-30, 90, 210].map((t) => [A, t] as const), ...[30, 150, 270].map((t) => [B, t] as const)]
        .map(([c, t]) => { const p = polar(r, t); return [c[0] + p[0], c[1] + p[1], 0] as Vec3; });
      return { cell, sites: at(cell, pts, z) };
    } },
  { id: '4.6.12', name: 'Truncated trihexagonal', symbol: '4.6.12', keywords: ['great rhombitrihexagonal'], coordination: 3,
    build: (d, z) => {
      const a = d * (3 + R3);
      const cell = hexCell(a);
      const pts = honeycombCentres(a).flatMap((c) => [0, 60, 120, 180, 240, 300].map((t) => { const p = polar(d, t); return [c[0] + p[0], c[1] + p[1], 0] as Vec3; }));
      return { cell, sites: at(cell, pts, z) };
    } },
  { id: '3.4.6.4', name: 'Rhombitrihexagonal', symbol: '3.4.6.4', keywords: ['small rhombitrihexagonal'], coordination: 4,
    build: (d, z) => {
      const cell = hexCell(d * (1 + R3));
      return { cell, sites: at(cell, [30, 90, 150, 210, 270, 330].map((t) => polar(d, t)), z) };
    } },
  { id: '3.3.3.3.6', name: 'Snub hexagonal', symbol: '3⁴.6', keywords: ['snub trihexagonal', 'chiral'], coordination: 5,
    build: (d, z) => {
      // Triangular lattice (spacing d) without the √7 × √7 superlattice of hexagon centres.
      const b1: Vec3 = [d, 0, 0], b2: Vec3 = [d / 2, (d * R3) / 2, 0];
      const lin = (i: number, j: number): Vec3 => [i * b1[0] + j * b2[0], i * b1[1] + j * b2[1], 0];
      const cell: Cell = [lin(2, 1), lin(-1, 3), [0, 0, FLAT_LAYER_HEIGHT]];
      const sites: Site[] = [];
      for (let i = -3; i <= 3; i++) for (let j = -1; j <= 5; j++) {
        const f = toFrac(cell, lin(i, j));
        if (f[0] < -1e-9 || f[0] >= 1 - 1e-9 || f[1] < -1e-9 || f[1] >= 1 - 1e-9) continue;
        if (i === 0 && j === 0) continue;
        sites.push(wrapSite({ z, f }, [true, true, false]));
      }
      return { cell, sites };
    } },
  { id: '3.3.3.4.4', name: 'Elongated triangular', symbol: '3³.4²', keywords: [], coordination: 5,
    build: (d, z) => {
      const cell: Cell = [[d, 0, 0], [d / 2, d * (1 + R3 / 2), 0], [0, 0, FLAT_LAYER_HEIGHT]];
      return { cell, sites: at(cell, [[0, 0, 0], [0, d, 0]], z) };
    } },
  { id: '3.3.4.3.4', name: 'Snub square', symbol: '3².4.3.4', keywords: ['snub quadrille'], coordination: 5,
    build: (d, z) => {
      // Squares centred on the corners, turned by 15°, share vertices with squares at the cell centre turned by −15°.
      const cell = squareCell(d * Math.sqrt(2 + R3));
      return { cell, sites: at(cell, [60, 150, 240, 330].map((t) => polar(d / Math.SQRT2, t)), z) };
    } },
];

const dParam = lengthParam('d', 'Edge length d', 0.5, 20, 'Distance between neighbouring vertices (atoms).');

function tilingTemplate(t: Tiling): LatticeTemplate {
  return defineTemplate({
    id: `tiling-${t.id}`,
    name: `${t.name} tiling`,
    category: 'tilings',
    summary: `Archimedean tiling ${t.symbol} · ${t.coordination} neighbours per vertex`,
    keywords: ['Archimedean', 'uniform tiling', t.symbol, t.id, ...t.keywords],
    params: [elementParam('element', 'Element'), dParam],
    defaults: { element: 6, d: 2.5 },
    dimensions: 2,
    build(p) {
      const d = num(p, 'd'), z = num(p, 'element');
      const { cell, sites } = t.build(d, z);
      const nn = nearestDistance(cell, [true, true, false], sites);
      checkSeparation(nn);
      return {
        name: `${t.name} tiling (${elementSymbol(z)})`, cell, periodic: [true, true, false], sites, bondCutoff: defaultCutoff(nn), block: [6, 6, 1],
        info: [`Vertex configuration ${t.symbol}: ${t.coordination} neighbours at ${d} Å; ${sites.length} vertices per cell.`],
        values: 'design',
      };
    },
  });
}

interface Model {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly keywords: readonly string[];
  readonly dimensions: 2 | 3;
  readonly extra: readonly ParamSpec[];
  readonly extraDefaults: Readonly<Record<string, number>>;
  readonly build: (p: Resolved, z: number) => { cell: Cell; sites: Site[] };
}

const cParam = lengthParam('c', 'Layer spacing c', 0.5, 40, 'Distance between stacked layers.');

const MODELS: readonly Model[] = [
  { id: 'lieb', name: 'Lieb lattice', summary: 'Square lattice with edge-centre sites · flat band model', keywords: ['CuO2 plane', 'line-centred square'], dimensions: 2, extra: [], extraDefaults: {},
    build: (p, z) => { const cell = squareCell(2 * num(p, 'd')); return { cell, sites: [{ z, f: [0, 0, 0], label: 'corner' }, { z, f: [0.5, 0, 0], label: 'edge' }, { z, f: [0, 0.5, 0], label: 'edge' }] }; } },
  // Not included: the dice (T₃) lattice. Its hub and rim sites together form a triangular lattice of spacing d, so
  // bonds drawn by distance would show the triangular net, not the dice graph (rims are not bonded to each other).
  { id: 'pyrochlore', name: 'Pyrochlore lattice', summary: 'Corner-sharing tetrahedra (16 sites per cubic cell)', keywords: ['spin ice', 'tetrahedra', 'Fd-3m 16d'], dimensions: 3, extra: [], extraDefaults: {},
    build: (p, z) => {
      const a = 2 * Math.SQRT2 * num(p, 'd');
      const cell: Cell = [[a, 0, 0], [0, a, 0], [0, 0, a]];
      const base: Vec3[] = [[1 / 2, 1 / 2, 1 / 2], [1 / 4, 3 / 4, 0], [3 / 4, 0, 1 / 4], [0, 1 / 4, 3 / 4]];
      return { cell, sites: withCentring(base.map((f) => ({ z, f })), CENTRING.F) };
    } },
  { id: 'kagome-stack', name: 'Stacked kagome (AA)', summary: 'Kagome layers stacked directly on top of each other', keywords: ['kagome', '3D', 'layered'], dimensions: 3, extra: [cParam], extraDefaults: { c: 4 },
    build: (p, z) => { const cell = hexCell(2 * num(p, 'd'), num(p, 'c')); return { cell, sites: [{ z, f: [0.5, 0, 0] }, { z, f: [0, 0.5, 0] }, { z, f: [0.5, 0.5, 0] }] }; } },
  { id: 'honeycomb-stack', name: 'Stacked honeycomb (AA)', summary: 'Honeycomb layers stacked directly on top of each other', keywords: ['AA graphite', '3D', 'layered'], dimensions: 3, extra: [cParam], extraDefaults: { c: 3.5 },
    build: (p, z) => { const cell = hexCell(num(p, 'd') * R3, num(p, 'c')); return { cell, sites: [{ z, f: [1 / 3, 2 / 3, 0] }, { z, f: [2 / 3, 1 / 3, 0] }] }; } },
  { id: 'lieb-3d', name: 'Lieb lattice (3D)', summary: 'Cubic lattice with edge-centre sites (ReO₃ network)', keywords: ['edge-centred cubic', 'ReO3', 'perovskite network'], dimensions: 3, extra: [], extraDefaults: {},
    build: (p, z) => { const a = 2 * num(p, 'd'); return { cell: [[a, 0, 0], [0, a, 0], [0, 0, a]], sites: [{ z, f: [0, 0, 0], label: 'corner' }, { z, f: [0.5, 0, 0], label: 'edge' }, { z, f: [0, 0.5, 0], label: 'edge' }, { z, f: [0, 0, 0.5], label: 'edge' }] }; } },
];

function modelTemplate(m: Model): LatticeTemplate {
  return defineTemplate({
    id: `model-${m.id}`,
    name: m.name,
    category: 'models',
    summary: m.summary,
    keywords: ['model', ...m.keywords],
    params: [elementParam('element', 'Element'), lengthParam('d', 'Neighbour distance d', 0.5, 20), ...m.extra],
    defaults: { element: 6, d: 2.5, ...m.extraDefaults },
    dimensions: m.dimensions,
    build(p) {
      const z = num(p, 'element');
      const { cell, sites } = m.build(p, z);
      const periodic: [boolean, boolean, boolean] = [true, true, m.dimensions === 3];
      const nn = nearestDistance(cell, periodic, sites);
      checkSeparation(nn);
      return {
        name: `${m.name} (${elementSymbol(z)})`, cell, periodic, sites, bondCutoff: defaultCutoff(nn), block: m.dimensions === 3 ? [3, 3, 3] : [6, 6, 1],
        info: [`${sites.length} sites per cell; nearest neighbours ${nn.toFixed(4)} Å apart.`], values: 'design',
      };
    },
  });
}

export function tilingTemplates(): LatticeTemplate[] {
  return [...TILINGS.map(tilingTemplate), ...MODELS.map(modelTemplate)];
}

