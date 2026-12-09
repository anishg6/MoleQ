/**
 * Twisted and moiré stacks of hexagonal 2D crystals: commensurate supercells of rigidly rotated layers.
 *
 * Coincidence search: lattice vectors of a hexagonal layer are p·e₁ + q·e₂ (e₁, e₂ at 60°), with squared length
 * a²(p² + pq + q²). A bottom vector (p, q) and a top vector (r, s) of nearly equal length define a commensurate cell
 * when the top layer is turned by the angle between them, and stretched isotropically by the remaining length
 * mismatch (zero for two layers of the same crystal). The supercell is (T, R₆₀T) with T the bottom vector; the
 * smallest cell within the angle tolerance and strain limit is chosen. For equal layers this reproduces the
 * commensurate twist angles cos θ = (n² + 4nm + m²) / (2(n² + nm + m²)) (Lopes dos Santos, Peres & Castro Neto,
 * Phys. Rev. B 86, 155449 (2012); Shallcross et al., Phys. Rev. B 81, 165105 (2010)), e.g. (31, 32) → 1.0501°.
 */
import type { Vec3 } from '@moleq/kernel';
import {
  checkSeparation, countParam, defaultCutoff, defineTemplate, lengthParam, nearestDistance, num, str, wrapSite, type Site,
} from './build.js';
import { hexLayers, rotationCentre, type HexLayer } from './layers.js';
import { materialCitation, materialLicense, type MaterialsFile } from './materials.js';
import { LatticeParamError, type GeneratedLattice, type LatticeTemplate, type ParamSpec } from './types.js';
import type { Cell } from './vec.js';

const R3 = Math.sqrt(3);
const RAD = Math.PI / 180;

export interface Coincidence {
  /** Bottom supercell vector p·e₁ + q·e₂ and the top-layer vector (r, s) that lands on it. */
  readonly p: number; readonly q: number; readonly r: number; readonly s: number;
  /** Rotation of the top layer relative to the bottom layer, degrees in [0, 60). */
  readonly twist: number;
  /** Isotropic strain of the top layer (fraction; 0 for equal layers). */
  readonly strain: number;
  /** Cells of each layer in the supercell. */
  readonly cellsBottom: number;
  readonly cellsTop: number;
  readonly atoms: number;
}

const norm2 = (i: number, j: number) => i * i + i * j + j * j;
/** Direction (degrees) of i·e₁ + j·e₂. */
const direction = (i: number, j: number) => Math.atan2((j * R3) / 2, i + j / 2) / RAD;

export interface CoincidenceQuery {
  readonly aBottom: number;
  readonly aTop: number;
  /** Atoms contributed per bottom cell and per top cell (sites × number of such layers). */
  readonly atomsPerBottomCell: number;
  readonly atomsPerTopCell: number;
  readonly targetDeg: number;
  readonly toleranceDeg: number;
  readonly maxStrain: number;
  readonly maxAtoms: number;
}

/** Smallest commensurate supercell (fewest atoms; then closest angle; then least strain), or null. */
export function findCoincidence(q: CoincidenceQuery): Coincidence | null {
  const target = ((q.targetDeg % 60) + 60) % 60;
  let best: (Coincidence & { err: number }) | null = null;
  const maxBottom = Math.floor(q.maxAtoms / q.atomsPerBottomCell);
  for (let p = 1; p * p <= maxBottom; p++) {
    for (let qq = 0; norm2(p, qq) <= maxBottom; qq++) {
      const nb = norm2(p, qq);
      if (best && nb * q.atomsPerBottomCell >= best.atoms) break;
      const length = q.aBottom * Math.sqrt(nb);
      const lo = (length / (q.aTop * (1 + q.maxStrain))) ** 2 - 1e-9;
      const hi = (length / (q.aTop * (1 - q.maxStrain))) ** 2 + 1e-9;
      for (let r = 1; r * r <= hi; r++) {
        const sFor = (n: number) => (-r + Math.sqrt(Math.max(0, 4 * n - 3 * r * r))) / 2;
        const s0 = Math.max(0, Math.ceil(sFor(lo) - 1e-9)), s1 = Math.floor(sFor(hi) + 1e-9);
        for (let s = s0; s <= s1; s++) {
          const nt = norm2(r, s);
          if (nt < lo || nt > hi) continue;
          const atoms = nb * q.atomsPerBottomCell + nt * q.atomsPerTopCell;
          if (atoms > q.maxAtoms) continue;
          const twist = (((direction(p, qq) - direction(r, s)) % 60) + 60) % 60;
          const d = Math.abs(twist - target), err = Math.min(d, 60 - d);
          if (err > q.toleranceDeg) continue;
          const strain = length / (q.aTop * Math.sqrt(nt)) - 1;
          const better = !best || atoms < best.atoms || (atoms === best.atoms && (err < best.err - 1e-12 || (Math.abs(err - best.err) <= 1e-12 && Math.abs(strain) < Math.abs(best.strain) - 1e-15)));
          if (better) best = { p, q: qq, r, s, twist, strain, cellsBottom: nb, cellsTop: nt, atoms, err };
        }
      }
    }
  }
  if (!best) return null;
  const { err: _err, ...out } = best;
  return out;
}

interface StackLayer {
  readonly layer: HexLayer;
  /** 'bottom' layers keep the bottom orientation, 'top' layers carry the twist (and strain). */
  readonly role: 'bottom' | 'top';
  /** Extra rotation of 60° (antiparallel alignment of layers without six-fold symmetry). */
  readonly flip: boolean;
}

/** Atoms of rigid layers in the commensurate supercell. */
export function buildTwisted(stack: readonly StackLayer[], co: Coincidence, spacing: number, axis: 'atom' | 'hexagon'): { cell: Cell; sites: Site[]; length: number } {
  const bottom = stack.find((l) => l.role === 'bottom')!.layer;
  const ab = bottom.a;
  const t1raw: [number, number] = [ab * (co.p + co.q / 2), (ab * co.q * R3) / 2];
  const length = Math.hypot(t1raw[0], t1raw[1]);
  const psi = -Math.atan2(t1raw[1], t1raw[0]);
  const T1: [number, number] = [length, 0], T2: [number, number] = [length / 2, (length * R3) / 2];
  const detT = T1[0] * T2[1] - T1[1] * T2[0];
  const height = stack.length * spacing;
  const cell: Cell = [[T1[0], T1[1], 0], [T2[0], T2[1], 0], [0, 0, height]];
  const sites: Site[] = [];
  stack.forEach(({ layer, role, flip }, l) => {
    const a = layer.a;
    const scale = role === 'top' ? 1 + co.strain : 1;
    const theta = psi + (role === 'top' ? co.twist * RAD : 0) + (flip ? 60 * RAD : 0);
    const c = Math.cos(theta) * scale, s = Math.sin(theta) * scale;
    const M = (x: number, y: number): [number, number] => [c * x - s * y, s * x + c * y];
    const E1 = M(a, 0), E2 = M(a / 2, (a * R3) / 2);
    // Range of lattice indices covering the supercell.
    const detE = E1[0] * E2[1] - E1[1] * E2[0];
    const idx = (x: number, y: number): [number, number] => [(x * E2[1] - y * E2[0]) / detE, (E1[0] * y - E1[1] * x) / detE];
    const corners = [idx(0, 0), idx(T1[0], T1[1]), idx(T2[0], T2[1]), idx(T1[0] + T2[0], T1[1] + T2[1])];
    const i0 = Math.floor(Math.min(...corners.map((v) => v[0]))) - 2, i1 = Math.ceil(Math.max(...corners.map((v) => v[0]))) + 2;
    const j0 = Math.floor(Math.min(...corners.map((v) => v[1]))) - 2, j1 = Math.ceil(Math.max(...corners.map((v) => v[1]))) + 2;
    const [u0, v0] = rotationCentre(layer, axis);
    // Site offsets (γ = 120° basis A₁ = a(1, 0), A₂ = a(−½, √3/2)) relative to the rotation centre, before rotation.
    const offsets = layer.sites.map((st) => {
      const du = st.u - u0, dv = st.v - v0;
      return { st, o: M(a * (du - dv / 2), (a * R3 * dv) / 2) };
    });
    const centre = (l + 0.5) * spacing;
    let count = 0;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const bx = i * E1[0] + j * E2[0], by = i * E1[1] + j * E2[1];
      for (const { st, o } of offsets) {
        const x = bx + o[0], y = by + o[1];
        const f0 = (x * T2[1] - y * T2[0]) / detT + 1e-9, f1 = (T1[0] * y - T1[1] * x) / detT + 1e-9;
        if (f0 < 0 || f0 >= 1 || f1 < 0 || f1 >= 1) continue;
        sites.push(wrapSite({ z: st.z, f: [f0 - 1e-9, f1 - 1e-9, (centre + st.h) / height] as Vec3, label: `L${l + 1} ${st.label}`.slice(0, 32) }, [true, true, false]));
        count++;
      }
    }
    const expected = layer.sites.length * (role === 'top' ? co.cellsTop : co.cellsBottom);
    if (count !== expected) throw new Error(`twisted stack: layer ${l + 1} has ${count} atoms in the supercell, expected ${expected}`);
  });
  return { cell, sites, length };
}

/** Shortest distance within one rigid layer (Å), scaled for a strained layer. */
function layerNearest(l: HexLayer, scale: number): number {
  const a = l.a;
  const cell: Cell = [[a, 0, 0], [-a / 2, (a * R3) / 2, 0], [0, 0, 20]];
  return scale * nearestDistance(cell, [true, true, false], l.sites.map((s) => ({ z: s.z, f: [s.u, s.v, 0.5 + s.h / 20] as Vec3 })));
}

const angleParam = (def: number): ParamSpec => ({ kind: 'number', key: 'angle', label: 'Twist angle', unit: '°', min: 0, max: 59.999, step: 0.001, help: `The closest commensurate angle within the tolerance is used (default ${def}°).` });
const toleranceParam: ParamSpec = { kind: 'number', key: 'tolerance', label: 'Angle tolerance', unit: '°', min: 0.0001, max: 5, step: 0.0001, help: 'How far the commensurate angle may be from the requested one; a smaller tolerance can need a much larger cell.' };
const maxAtomsParam: ParamSpec = { kind: 'number', key: 'maxAtoms', label: 'Atom limit', unit: '', min: 10, max: 60000, step: 1, integer: true, help: 'Largest moiré cell (atoms) to consider.' };
const axisParam: ParamSpec = { kind: 'choice', key: 'axis', label: 'Rotation axis', options: [{ value: 'hexagon', label: 'Hexagon centre' }, { value: 'atom', label: 'Atom' }], help: 'Point the layers turn about, starting from aligned (AA) layers.' };
const alignParam: ParamSpec = { kind: 'choice', key: 'alignment', label: 'Alignment', options: [{ value: 'parallel', label: 'Parallel (from AA)' }, { value: 'antiparallel', label: "Antiparallel (from AA′)" }], help: 'Antiparallel turns the upper layer by a further 60°, as in bulk h-BN or 2H stacking.' };

function describe(co: Coincidence, length: number, target: number, layers: number): string[] {
  return [
    `Twist ${co.twist.toFixed(4)}° (requested ${target}°); commensurate cell from lattice vectors (${co.p}, ${co.q}) and (${co.r}, ${co.s}).`,
    `Moiré cell side ${length.toFixed(2)} Å (${(length / 10).toFixed(2)} nm); ${co.atoms.toLocaleString('en-US')} atoms in ${layers} layers.`,
  ];
}

function finish(name: string, built: { cell: Cell; sites: Site[] }, nn: number, info: string[], sources: readonly HexLayer[]): GeneratedLattice {
  const nearest = nearestDistance(built.cell, [true, true, false], built.sites, nn);
  checkSeparation(nearest);
  const mats = [...new Map(sources.map((l) => [l.material.key, l.material])).values()];
  return {
    name, cell: built.cell, periodic: [true, true, false], sites: built.sites, bondCutoff: defaultCutoff(nn), block: [1, 1, 1], info,
    values: 'design', source: mats.map(materialCitation).join(' '), license: mats.map(materialLicense).join(' '),
  };
}

/** A layer name inside a sentence: "Graphene" → "graphene"; formulas ("MoS₂ (1H)" → "MoS₂") keep their case. */
function inSentence(name: string): string {
  const base = name.replace(/ \(1[HT]\)$/, '');
  return /^[A-Z][a-z]+( [a-z]+)*$/.test(base) ? base[0]!.toLowerCase() + base.slice(1) : base;
}

function twistedHomo(id: string, name: string, layers: readonly HexLayer[], opts: { multilayer: boolean; alignment: boolean; keywords: string[] }): LatticeTemplate {
  const first = layers[0]!;
  const defaultAngle = first.id === 'graphene' ? 1.05 : 3.0;
  const params: ParamSpec[] = [];
  if (layers.length > 1) params.push({ kind: 'choice', key: 'material', label: 'Material', options: layers.map((l) => ({ value: l.id, label: l.name })) });
  if (opts.multilayer) params.push(countParam('layers', 'Layers', 3, 6, 'Layers alternate between the two orientations.'));
  params.push(angleParam(defaultAngle), toleranceParam, maxAtomsParam, lengthParam('spacing', 'Interlayer distance', 1, 20, 'Distance between the layers’ mid-planes (default: bulk value).'), axisParam);
  if (opts.alignment) params.push(alignParam);
  return defineTemplate({
    id, name, category: 'twisted',
    summary: `Commensurate moiré cell of rigid ${opts.multilayer ? 'alternately twisted layers' : 'twisted layers'}`,
    keywords: ['moiré', 'moire', 'twist', 'twistronics', 'magic angle', 'commensurate', ...opts.keywords],
    params,
    defaults: {
      ...(layers.length > 1 ? { material: first.id } : {}), ...(opts.multilayer ? { layers: 3 } : {}),
      angle: defaultAngle, tolerance: 0.01, maxAtoms: 30000, spacing: Number(first.spacing.toFixed(4)), axis: 'hexagon',
      ...(opts.alignment ? { alignment: 'parallel' } : {}),
    },
    dimensions: 2,
    build(p) {
      const layer = layers.length > 1 ? layers.find((l) => l.id === str(p, 'material'))! : first;
      const n = opts.multilayer ? num(p, 'layers') : 2;
      const flip = opts.alignment && str(p, 'alignment') === 'antiparallel';
      const roles = Array.from({ length: n }, (_, l) => (l % 2 === 0 ? 'bottom' : 'top') as 'bottom' | 'top');
      const nb = roles.filter((r) => r === 'bottom').length, nt = n - nb;
      const co = findCoincidence({
        aBottom: layer.a, aTop: layer.a, atomsPerBottomCell: nb * layer.sites.length, atomsPerTopCell: nt * layer.sites.length,
        targetDeg: num(p, 'angle'), toleranceDeg: num(p, 'tolerance'), maxStrain: 0, maxAtoms: num(p, 'maxAtoms'),
      });
      if (!co) throw new LatticeParamError('tolerance', 'No commensurate cell within the angle tolerance and atom limit: widen the tolerance or raise the limit.');
      const built = buildTwisted(roles.map((role) => ({ layer, role, flip: flip && role === 'top' })), co, num(p, 'spacing'), str(p, 'axis') as 'atom' | 'hexagon');
      const label = `${co.twist.toFixed(3)}°`;
      const title = n === 2 ? `Twisted bilayer ${inSentence(layer.name)} (${label})` : `Twisted ${n}-layer ${inSentence(layer.name)} (${label})`;
      return finish(title, built, layerNearest(layer, 1), [
        ...describe(co, built.length, num(p, 'angle'), n),
        `Rigid, unrelaxed layers turned about ${str(p, 'axis') === 'atom' ? 'an atom' : 'a hexagon centre'}${flip ? ', antiparallel' : ''}; interlayer distance ${num(p, 'spacing')} Å.`,
        `Lattice constant a = ${layer.a} Å from bulk ${layer.material.name}.`,
      ], [layer]);
    },
  });
}

function heterobilayer(layers: readonly HexLayer[]): LatticeTemplate {
  const ids = layers.map((l) => l.id);
  const bottom0 = ids.includes('graphene') ? 'graphene' : ids[0]!, top0 = ids.includes('hbn') ? 'hbn' : ids[1] ?? ids[0]!;
  const options = layers.map((l) => ({ value: l.id, label: l.name }));
  return defineTemplate({
    id: 'twisted-hetero', name: 'Moiré heterobilayer', category: 'twisted',
    summary: 'Two different hexagonal 2D crystals with a commensurate moiré cell (small strain)',
    keywords: ['moiré', 'moire', 'heterostructure', 'van der Waals', 'graphene/hBN', 'MoS2/WSe2', 'lattice mismatch'],
    params: [
      { kind: 'choice', key: 'bottom', label: 'Bottom layer', options },
      { kind: 'choice', key: 'top', label: 'Top layer', options },
      angleParam(0), toleranceParam,
      { kind: 'number', key: 'maxStrain', label: 'Strain limit', unit: '%', min: 0, max: 5, step: 0.001, help: 'Largest isotropic strain of the top layer that makes the cell commensurate.' },
      maxAtomsParam,
      lengthParam('spacing', 'Interlayer distance', 1, 20, 'Default: mean of the two bulk interlayer distances (a design value, not a measured one).'),
      axisParam,
    ],
    defaults: { bottom: bottom0, top: top0, angle: 0, tolerance: 0.05, maxStrain: 0.1, maxAtoms: 20000, spacing: Number(((layers.find((l) => l.id === bottom0)!.spacing + layers.find((l) => l.id === top0)!.spacing) / 2).toFixed(4)), axis: 'hexagon' },
    dimensions: 2,
    build(p) {
      const b = layers.find((l) => l.id === str(p, 'bottom'))!, t = layers.find((l) => l.id === str(p, 'top'))!;
      const co = findCoincidence({
        aBottom: b.a, aTop: t.a, atomsPerBottomCell: b.sites.length, atomsPerTopCell: t.sites.length,
        targetDeg: num(p, 'angle'), toleranceDeg: num(p, 'tolerance'), maxStrain: num(p, 'maxStrain') / 100, maxAtoms: num(p, 'maxAtoms'),
      });
      if (!co) throw new LatticeParamError('maxStrain', 'No commensurate cell within these limits: allow more strain, a wider angle tolerance or more atoms.');
      const built = buildTwisted([{ layer: b, role: 'bottom', flip: false }, { layer: t, role: 'top', flip: false }], co, num(p, 'spacing'), str(p, 'axis') as 'atom' | 'hexagon');
      const short = (l: HexLayer) => l.name.replace(/ \(1[HT]\)$/, '');
      return finish(`${short(t)} on ${short(b)} (${co.twist.toFixed(3)}°)`, built, Math.min(layerNearest(b, 1), layerNearest(t, 1 + co.strain)), [
        ...describe(co, built.length, num(p, 'angle'), 2),
        `Top layer (${t.name}) strained by ${(co.strain * 100).toFixed(4)} % (isotropic) so the cell is commensurate; ${co.cellsBottom} bottom and ${co.cellsTop} top cells.`,
        `Rigid, unrelaxed layers; interlayer distance ${num(p, 'spacing')} Å. Lattice constants from bulk ${b.material.name} (${b.a} Å) and ${t.material.name} (${t.a} Å).`,
      ], [b, t]);
    },
  });
}

export function twistedTemplates(file: MaterialsFile): LatticeTemplate[] {
  const hex = hexLayers(file);
  const by = (id: string) => hex.find((l) => l.id === id);
  const graphene = by('graphene'), hbn = by('hbn');
  const tmds = hex.filter((l) => ['mos2', 'ws2', 'mose2', 'wse2'].includes(l.id));
  const out: LatticeTemplate[] = [];
  if (graphene) {
    out.push(twistedHomo('twisted-graphene', 'Twisted bilayer graphene', [graphene], { multilayer: false, alignment: false, keywords: ['TBG', 'magic-angle graphene', 'MATBG'] }));
    out.push(twistedHomo('twisted-graphene-multilayer', 'Twisted multilayer graphene', [graphene], { multilayer: true, alignment: false, keywords: ['TTG', 'twisted trilayer', 'alternating twist', 'ATMG'] }));
  }
  if (hbn) out.push(twistedHomo('twisted-hbn', 'Twisted bilayer h-BN', [hbn], { multilayer: false, alignment: true, keywords: ['hBN', 'ferroelectric', 'sliding'] }));
  if (tmds.length) out.push(twistedHomo('twisted-tmd', 'Twisted bilayer TMD', tmds, { multilayer: false, alignment: true, keywords: ['TMD', 'MoS2', 'WSe2', 'transition metal dichalcogenide'] }));
  if (hex.length >= 2) out.push(heterobilayer(hex));
  return out;
}
