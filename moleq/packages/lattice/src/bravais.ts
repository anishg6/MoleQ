/**
 * The 14 three-dimensional and 5 two-dimensional Bravais lattices, one atom per lattice point. Conventional cells in
 * the standard orientation (International Tables for Crystallography, Vol. A); centred cells optionally reduced to
 * their primitive cell. Parameters are design values.
 */
import type { Vec3 } from '@moleq/kernel';
import {
  CELL_CHOICE, CENTRING, angleParam, checkSeparation, defaultCutoff, defineTemplate, elementParam, lengthParam,
  nearestDistance, num, primitiveCell, str, withCentring, type Resolved, type Site,
} from './build.js';
import { elementSymbol } from './elements.js';
import type { LatticeTemplate, ParamSpec } from './types.js';
import { cellFromParameters, type Cell } from './vec.js';

const C = 6;
const element = elementParam('element', 'Element');

interface Bravais3D {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly system: string;
  readonly centring: 'P' | 'I' | 'F' | 'C';
  readonly params: readonly ParamSpec[];
  readonly defaults: Readonly<Record<string, number>>;
  readonly cell: (p: Resolved) => Cell;
  readonly keywords: readonly string[];
}

const a = lengthParam('a', 'a', 0.5, 50);
const b = lengthParam('b', 'b', 0.5, 50);
const c = lengthParam('c', 'c', 0.5, 50);
const alpha = angleParam('alpha', 'α');
const beta = angleParam('beta', 'β');
const gamma = angleParam('gamma', 'γ');
const cubic = (p: Resolved) => cellFromParameters(num(p, 'a'), num(p, 'a'), num(p, 'a'), 90, 90, 90);
const tetragonal = (p: Resolved) => cellFromParameters(num(p, 'a'), num(p, 'a'), num(p, 'c'), 90, 90, 90);
const orthorhombic = (p: Resolved) => cellFromParameters(num(p, 'a'), num(p, 'b'), num(p, 'c'), 90, 90, 90);
const monoclinic = (p: Resolved) => cellFromParameters(num(p, 'a'), num(p, 'b'), num(p, 'c'), 90, num(p, 'beta'), 90);

const BRAVAIS_3D: readonly Bravais3D[] = [
  { id: 'cP', symbol: 'cP', name: 'Simple cubic', system: 'cubic', centring: 'P', params: [a], defaults: { a: 3 }, cell: cubic, keywords: ['sc', 'primitive cubic'] },
  { id: 'cI', symbol: 'cI', name: 'Body-centred cubic', system: 'cubic', centring: 'I', params: [a], defaults: { a: 3 }, cell: cubic, keywords: ['bcc'] },
  { id: 'cF', symbol: 'cF', name: 'Face-centred cubic', system: 'cubic', centring: 'F', params: [a], defaults: { a: 4 }, cell: cubic, keywords: ['fcc', 'cubic close packed'] },
  { id: 'tP', symbol: 'tP', name: 'Primitive tetragonal', system: 'tetragonal', centring: 'P', params: [a, c], defaults: { a: 3, c: 4 }, cell: tetragonal, keywords: [] },
  { id: 'tI', symbol: 'tI', name: 'Body-centred tetragonal', system: 'tetragonal', centring: 'I', params: [a, c], defaults: { a: 3, c: 4.5 }, cell: tetragonal, keywords: ['bct'] },
  { id: 'oP', symbol: 'oP', name: 'Primitive orthorhombic', system: 'orthorhombic', centring: 'P', params: [a, b, c], defaults: { a: 3, b: 3.5, c: 4 }, cell: orthorhombic, keywords: [] },
  { id: 'oC', symbol: 'oC', name: 'Base-centred orthorhombic', system: 'orthorhombic', centring: 'C', params: [a, b, c], defaults: { a: 3, b: 4.5, c: 3.5 }, cell: orthorhombic, keywords: ['C-centred', 'one-face-centred'] },
  { id: 'oI', symbol: 'oI', name: 'Body-centred orthorhombic', system: 'orthorhombic', centring: 'I', params: [a, b, c], defaults: { a: 3, b: 3.5, c: 4 }, cell: orthorhombic, keywords: [] },
  { id: 'oF', symbol: 'oF', name: 'Face-centred orthorhombic', system: 'orthorhombic', centring: 'F', params: [a, b, c], defaults: { a: 4, b: 4.5, c: 5 }, cell: orthorhombic, keywords: [] },
  { id: 'hP', symbol: 'hP', name: 'Hexagonal', system: 'hexagonal', centring: 'P', params: [a, c], defaults: { a: 3, c: 4 }, cell: (p) => cellFromParameters(num(p, 'a'), num(p, 'a'), num(p, 'c'), 90, 90, 120), keywords: ['simple hexagonal'] },
  { id: 'hR', symbol: 'hR', name: 'Rhombohedral', system: 'trigonal', centring: 'P', params: [a, angleParam('alpha', 'α', 5, 115, 'Angle between the rhombohedral axes (below 120°).')], defaults: { a: 3, alpha: 70 }, cell: (p) => cellFromParameters(num(p, 'a'), num(p, 'a'), num(p, 'a'), num(p, 'alpha'), num(p, 'alpha'), num(p, 'alpha')), keywords: ['trigonal', 'primitive rhombohedral'] },
  { id: 'mP', symbol: 'mP', name: 'Primitive monoclinic', system: 'monoclinic', centring: 'P', params: [a, b, c, beta], defaults: { a: 3, b: 3.5, c: 4, beta: 105 }, cell: monoclinic, keywords: ['unique axis b'] },
  { id: 'mC', symbol: 'mC', name: 'Base-centred monoclinic', system: 'monoclinic', centring: 'C', params: [a, b, c, beta], defaults: { a: 4, b: 4.5, c: 3.5, beta: 105 }, cell: monoclinic, keywords: ['C-centred', 'unique axis b'] },
  { id: 'aP', symbol: 'aP', name: 'Triclinic', system: 'triclinic', centring: 'P', params: [a, b, c, alpha, beta, gamma], defaults: { a: 3, b: 3.5, c: 4, alpha: 80, beta: 85, gamma: 95 }, cell: (p) => cellFromParameters(num(p, 'a'), num(p, 'b'), num(p, 'c'), num(p, 'alpha'), num(p, 'beta'), num(p, 'gamma')), keywords: ['anorthic'] },
];

function bravais3dTemplate(d: Bravais3D): LatticeTemplate {
  const centred = d.centring !== 'P';
  return defineTemplate({
    id: `bravais-${d.id}`,
    name: d.name,
    category: 'bravais-3d',
    summary: `${d.symbol} · ${d.system} · ${CENTRING[d.centring].length} lattice point${CENTRING[d.centring].length > 1 ? 's' : ''} per conventional cell`,
    keywords: [d.symbol, d.system, 'Bravais', ...d.keywords],
    params: [element, ...d.params, ...(centred ? [CELL_CHOICE] : [])],
    defaults: { element: C, ...d.defaults, ...(centred ? { cell: 'conventional' } : {}) },
    dimensions: 3,
    build(p) {
      let cell = d.cell(p);
      const z = num(p, 'element');
      let sites: Site[] = withCentring([{ z, f: [0, 0, 0] }], CENTRING[d.centring]);
      const info = [`Bravais lattice ${d.symbol} (${d.system}); one ${elementSymbol(z)} atom per lattice point.`];
      if (centred && str(p, 'cell') === 'primitive') {
        const prim = primitiveCell(cell, sites);
        cell = prim.cell; sites = prim.sites;
        info.push('Primitive cell (one lattice point).');
      }
      const nn = nearestDistance(cell, [true, true, true], sites);
      checkSeparation(nn);
      info.push(`Nearest-neighbour distance ${nn.toFixed(4)} Å.`);
      return { name: d.name, cell, periodic: [true, true, true], sites, bondCutoff: defaultCutoff(nn), block: [4, 4, 4], info, values: 'design' };
    },
  });
}

interface Bravais2D {
  readonly id: string;
  readonly name: string;
  readonly params: readonly ParamSpec[];
  readonly defaults: Readonly<Record<string, number>>;
  readonly vectors: (p: Resolved) => [Vec3, Vec3];
  readonly centred: boolean;
  readonly keywords: readonly string[];
}

/** Flat 2D lattices get a 1 Å third cell vector (display only: the axis is not periodic and holds no atoms). */
export const FLAT_LAYER_HEIGHT = 1;

const BRAVAIS_2D: readonly Bravais2D[] = [
  { id: 'square', name: 'Square (2D)', params: [a], defaults: { a: 3 }, vectors: (p) => [[num(p, 'a'), 0, 0], [0, num(p, 'a'), 0]], centred: false, keywords: ['tetragonal', 'sq'] },
  { id: 'rectangular', name: 'Rectangular (2D)', params: [a, b], defaults: { a: 3, b: 4 }, vectors: (p) => [[num(p, 'a'), 0, 0], [0, num(p, 'b'), 0]], centred: false, keywords: ['primitive rectangular', 'orthorhombic'] },
  { id: 'centred-rectangular', name: 'Centred rectangular (2D)', params: [a, b], defaults: { a: 3, b: 5 }, vectors: (p) => [[num(p, 'a'), 0, 0], [0, num(p, 'b'), 0]], centred: true, keywords: ['rhombic', 'oc'] },
  { id: 'hexagonal', name: 'Hexagonal (2D)', params: [a], defaults: { a: 3 }, vectors: (p) => [[num(p, 'a'), 0, 0], [-num(p, 'a') / 2, (num(p, 'a') * Math.sqrt(3)) / 2, 0]], centred: false, keywords: ['triangular', 'hp'] },
  { id: 'oblique', name: 'Oblique (2D)', params: [a, b, angleParam('gamma', 'γ', 20, 160)], defaults: { a: 3, b: 3.5, gamma: 75 }, vectors: (p) => {
    const g = (num(p, 'gamma') * Math.PI) / 180;
    return [[num(p, 'a'), 0, 0], [num(p, 'b') * Math.cos(g), num(p, 'b') * Math.sin(g), 0]];
  }, centred: false, keywords: ['monoclinic', 'mp'] },
];

function bravais2dTemplate(d: Bravais2D): LatticeTemplate {
  return defineTemplate({
    id: `bravais2d-${d.id}`,
    name: d.name,
    category: 'bravais-2d',
    summary: `2D Bravais lattice${d.centred ? ' · 2 lattice points per cell' : ''}`,
    keywords: ['2D', 'Bravais', 'plane lattice', ...d.keywords],
    params: [element, ...d.params],
    defaults: { element: C, ...d.defaults },
    dimensions: 2,
    build(p) {
      const [v1, v2] = d.vectors(p);
      const cell: Cell = [v1, v2, [0, 0, FLAT_LAYER_HEIGHT]];
      const z = num(p, 'element');
      const sites: Site[] = d.centred ? [{ z, f: [0, 0, 0] }, { z, f: [0.5, 0.5, 0] }] : [{ z, f: [0, 0, 0] }];
      const nn = nearestDistance(cell, [true, true, false], sites);
      checkSeparation(nn);
      return {
        name: d.name, cell, periodic: [true, true, false], sites, bondCutoff: defaultCutoff(nn), block: [8, 8, 1],
        info: [`2D Bravais lattice; one ${elementSymbol(z)} atom per lattice point.`, `Nearest-neighbour distance ${nn.toFixed(4)} Å.`],
        values: 'design',
      };
    },
  });
}

export function bravaisTemplates(): LatticeTemplate[] {
  return [...BRAVAIS_3D.map(bravais3dTemplate), ...BRAVAIS_2D.map(bravais2dTemplate)];
}
