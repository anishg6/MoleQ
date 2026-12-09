/**
 * Two-dimensional crystals cut from layered bulk materials (graphite, h-BN, 2H transition-metal dichalcogenides, CdI₂,
 * black phosphorus) and stacks of them. A layer keeps the bulk geometry: in-plane cell, atom heights and interlayer
 * distance as measured for the bulk crystal (no relaxation of an isolated layer).
 */
import type { Vec3 } from '@moleq/kernel';
import { checkSeparation, countParam, defaultCutoff, defineTemplate, nearestDistance, num, str, wrapSite, type Site } from './build.js';
import { materialCell, materialCitation, materialLicense, type Material, type MaterialsFile } from './materials.js';
import type { LatticeTemplate, ParamSpec } from './types.js';
import { cross, dot, norm, round, unit, wrap, type Cell } from './vec.js';

export interface LayerSite {
  readonly z: number;
  /** Fractional coordinates along the two in-plane cell vectors. */
  readonly u: number;
  readonly v: number;
  /** Height (Å) above the layer's mid-plane. */
  readonly h: number;
  readonly label: string;
}

export interface Layer {
  readonly material: Material;
  /** In-plane cell vectors in the layer frame (xy-plane, Å). */
  readonly v1: Vec3;
  readonly v2: Vec3;
  readonly sites: readonly LayerSite[];
  /** Distance between neighbouring layers in the bulk (Å). */
  readonly spacing: number;
}

interface LayerSource {
  readonly id: string;
  readonly name: string;
  readonly material: string;
  /** Stacking axis of the bulk cell and the fractional centres of its layers along it. */
  readonly axis: 0 | 1 | 2;
  readonly centres: readonly number[];
  readonly keywords: readonly string[];
  readonly stackings: readonly { readonly value: string; readonly label: string }[];
}

const HEX_STACKINGS = (bulk: string) => [
  { value: 'bulk', label: bulk }, { value: 'AA', label: 'AA (eclipsed)' }, { value: 'AB', label: 'AB (shifted)' }, { value: 'ABC', label: 'ABC (rhombohedral)' },
];

export const LAYER_SOURCES: readonly LayerSource[] = [
  { id: 'graphene', name: 'Graphene', material: 'graphite', axis: 2, centres: [0.25, 0.75], keywords: ['carbon', 'honeycomb', 'bilayer graphene', 'Bernal', 'rhombohedral'], stackings: HEX_STACKINGS('AB (Bernal, as graphite)') },
  { id: 'hbn', name: 'Hexagonal boron nitride', material: 'bn-hexagonal', axis: 2, centres: [0.25, 0.75], keywords: ['h-BN', 'hBN', 'white graphene'], stackings: HEX_STACKINGS("AA′ (as bulk h-BN)") },
  { id: 'mos2', name: 'MoS₂ (1H)', material: 'mos2', axis: 2, centres: [0.25, 0.75], keywords: ['TMD', 'molybdenum disulfide', 'MoS2', '2H'], stackings: HEX_STACKINGS('2H (as bulk)') },
  { id: 'ws2', name: 'WS₂ (1H)', material: 'ws2', axis: 2, centres: [0.25, 0.75], keywords: ['TMD', 'tungsten disulfide', 'WS2', '2H'], stackings: HEX_STACKINGS('2H (as bulk)') },
  { id: 'mose2', name: 'MoSe₂ (1H)', material: 'mose2', axis: 2, centres: [0.25, 0.75], keywords: ['TMD', 'molybdenum diselenide', 'MoSe2', '2H'], stackings: HEX_STACKINGS('2H (as bulk)') },
  { id: 'wse2', name: 'WSe₂ (1H)', material: 'wse2', axis: 2, centres: [0.25, 0.75], keywords: ['TMD', 'tungsten diselenide', 'WSe2', '2H'], stackings: HEX_STACKINGS('2H (as bulk)') },
  { id: 'cdi2', name: 'CdI₂ (1T)', material: 'cdi2', axis: 2, centres: [0], keywords: ['1T', 'octahedral', 'CdI2'], stackings: [{ value: 'bulk', label: 'AA (as bulk 1T)' }] },
  { id: 'phosphorene', name: 'Phosphorene', material: 'black-phosphorus', axis: 1, centres: [0, 0.5], keywords: ['black phosphorus', 'puckered'], stackings: [{ value: 'bulk', label: 'AB (as bulk)' }, { value: 'AA', label: 'AA (eclipsed)' }] },
];

/** The layers of one bulk cell, in stacking order, in a frame where the layer lies in the xy-plane. */
export function bulkLayers(m: Material, cell: Cell, axis: 0 | 1 | 2, centres: readonly number[]): Layer[] {
  const inPlane = ([0, 1, 2] as const).filter((i) => i !== axis) as [0 | 1 | 2, 0 | 1 | 2];
  const a1 = cell[inPlane[0]], a2 = cell[inPlane[1]], stack = cell[axis];
  const e1 = unit(a1), e3 = unit(cross(a1, a2)), e2 = cross(e3, e1);
  if (Math.abs(dot(unit(stack), e3)) < 1 - 1e-6) throw new Error(`${m.key}: the stacking axis is not perpendicular to the layers`);
  const sign = Math.sign(dot(stack, e3));
  const frame = (r: Vec3): Vec3 => [round(dot(r, e1)), round(dot(r, e2)), round(dot(r, e3))];
  const half = 0.5 / centres.length;
  return centres.map((c) => {
    const sites: LayerSite[] = [];
    for (const s of m.sites) {
      let df = s.f[axis] - c;
      df -= Math.round(df);
      if (df < -half - 1e-9 || df >= half - 1e-9) continue;
      sites.push({ z: s.z, u: wrap(s.f[inPlane[0]]), v: wrap(s.f[inPlane[1]]), h: round(sign * df * norm(stack), 10), label: s.label.slice(0, 24) });
    }
    return { material: m, v1: frame(a1), v2: frame(a2), sites, spacing: norm(stack) / centres.length };
  });
}

/** In-plane shift (fractions of the hexagonal cell) that turns A stacking into B: a third of the long diagonal. */
const HEX_SHIFT: readonly [number, number] = [1 / 3, 2 / 3];

/** Stack layers along z; layer ℓ is centred at (ℓ + ½)·spacing. Returns the cell and sites (third axis not periodic). */
export function stackLayers(layers: readonly { layer: Layer; du: number; dv: number }[], spacing: number): { cell: Cell; sites: Site[] } {
  const first = layers[0]!.layer;
  const height = layers.length * spacing;
  const cell: Cell = [first.v1, first.v2, [0, 0, height]];
  const sites: Site[] = [];
  layers.forEach(({ layer, du, dv }, l) => {
    const centre = (l + 0.5) * spacing;
    for (const s of layer.sites) {
      sites.push(wrapSite({ z: s.z, f: [s.u + du, s.v + dv, (centre + s.h) / height], label: layers.length > 1 ? `L${l + 1} ${s.label}` : s.label }, [true, true, false]));
    }
  });
  return { cell, sites };
}

/** Stacking sequence for n layers. */
export function stackingSequence(bulk: readonly Layer[], stacking: string, n: number): { layer: Layer; du: number; dv: number }[] {
  const out: { layer: Layer; du: number; dv: number }[] = [];
  for (let l = 0; l < n; l++) {
    if (stacking === 'bulk') out.push({ layer: bulk[l % bulk.length]!, du: 0, dv: 0 });
    else {
      const k = stacking === 'AA' ? 0 : stacking === 'AB' ? l % 2 : l % 3;
      out.push({ layer: bulk[0]!, du: k * HEX_SHIFT[0], dv: k * HEX_SHIFT[1] });
    }
  }
  return out;
}

const LAYER_COUNTS: Readonly<Record<number, string>> = { 1: 'Monolayer', 2: 'Bilayer', 3: 'Trilayer', 4: 'Tetralayer' };

function layerTemplate(src: LayerSource, m: Material): LatticeTemplate {
  const bulk = bulkLayers(m, materialCell(m), src.axis, src.centres);
  const params: ParamSpec[] = [countParam('layers', 'Layers', 1, 40, 'Number of stacked layers.')];
  if (src.stackings.length > 1) params.push({ kind: 'choice', key: 'stacking', label: 'Stacking', options: src.stackings });
  return defineTemplate({
    id: `layer-${src.id}`,
    name: src.name,
    category: 'layers',
    summary: `2D crystal from ${m.name} (COD ${m.cod.id}) · 1–40 layers`,
    keywords: ['2D', 'monolayer', 'multilayer', 'van der Waals', m.formula, ...src.keywords],
    params,
    defaults: { layers: 1, ...(src.stackings.length > 1 ? { stacking: 'bulk' } : {}) },
    dimensions: 2,
    build(p) {
      const n = num(p, 'layers');
      const stacking = src.stackings.length > 1 ? str(p, 'stacking') : 'bulk';
      const spacing = bulk[0]!.spacing;
      const { cell: c, sites } = stackLayers(stackingSequence(bulk, stacking, n), spacing);
      const nn = nearestDistance(c, [true, true, false], sites);
      checkSeparation(nn);
      const stackLabel = src.stackings.find((s) => s.value === stacking)?.label ?? stacking;
      const name = n === 1 ? src.name : `${LAYER_COUNTS[n] ?? `${n}-layer`} ${src.name.replace(/ \(1[HT]\)$/, '')}${src.stackings.length > 1 ? ` (${stackLabel.split(' ')[0]})` : ''}`;
      return {
        name, cell: c, periodic: [true, true, false], sites, bondCutoff: defaultCutoff(nn), block: [8, 8, 1],
        info: [
          `${n} layer${n > 1 ? 's' : ''}${n > 1 ? `, ${stackLabel} stacking` : ''}; ${sites.length} atoms per cell.`,
          `In-plane cell, atom heights and interlayer distance (${spacing.toFixed(4)} Å) as in bulk ${m.name}; the layers are not relaxed.`,
        ],
        values: 'material', source: materialCitation(m), license: materialLicense(m),
      };
    },
  });
}

export function layerTemplates(file: MaterialsFile): LatticeTemplate[] {
  const byKey = new Map(file.materials.map((m) => [m.key, m]));
  return LAYER_SOURCES.flatMap((s) => { const m = byKey.get(s.material); return m ? [layerTemplate(s, m)] : []; });
}

/* ------------------------------------------------------- hexagonal layers */

/** A hexagonal layer (γ = 120° cell) for twisted and hetero stacks, with its rotation centres. */
export interface HexLayer {
  readonly id: string;
  readonly name: string;
  readonly a: number;
  readonly sites: readonly LayerSite[];
  readonly spacing: number;
  readonly material: Material;
}

export function hexLayers(file: MaterialsFile): HexLayer[] {
  const byKey = new Map(file.materials.map((m) => [m.key, m]));
  const out: HexLayer[] = [];
  for (const src of LAYER_SOURCES) {
    const m = byKey.get(src.material);
    if (!m || src.axis !== 2 || Math.abs(m.cell.gamma - 120) > 1e-6 || Math.abs(m.cell.a - m.cell.b) > 1e-9) continue;
    const layer = bulkLayers(m, materialCell(m), 2, src.centres)[0]!;
    out.push({ id: src.id, name: src.name, a: m.cell.a, sites: layer.sites, spacing: layer.spacing, material: m });
  }
  return out;
}

const HIGH_SYMMETRY: readonly (readonly [number, number])[] = [[0, 0], [1 / 3, 2 / 3], [2 / 3, 1 / 3]];
const occupied = (l: HexLayer, pt: readonly [number, number]) => l.sites.some((s) => {
  const du = s.u - pt[0], dv = s.v - pt[1];
  return Math.abs(du - Math.round(du)) < 1e-3 && Math.abs(dv - Math.round(dv)) < 1e-3;
});

/** In-plane point (fractional) that becomes the rotation centre: an atom of the layer's mid-plane or a hexagon centre. */
export function rotationCentre(l: HexLayer, axis: 'atom' | 'hexagon'): [number, number] {
  if (axis === 'atom') {
    const s = l.sites.find((x) => Math.abs(x.h) < 1e-6) ?? l.sites[0]!;
    return [s.u, s.v];
  }
  const empty = HIGH_SYMMETRY.find((pt) => !occupied(l, pt));
  if (!empty) throw new Error(`${l.id}: no empty high-symmetry point`);
  return [empty[0], empty[1]];
}
