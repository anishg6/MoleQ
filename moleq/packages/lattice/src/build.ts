/** Shared building blocks: parameter checks, site lists, distances, primitive cells. */
import { displayBonds, MAX_BOND_CUTOFF, MAX_LATTICE_ATOMS, MAX_LATTICE_SITES, type LatticeSite, type Vec3 } from '@moleq/kernel';
import { MAX_LATTICE_ELEMENT, elementSymbol } from './elements.js';
import {
  LatticeParamError, type GeneratedLattice, type LatticeTemplate, type ParamSpec, type ParamValue, type Params,
} from './types.js';
import { combine, cross, det, norm, round, toCart, toFrac, wrap, type Cell } from './vec.js';

export type Site = LatticeSite;
export type Resolved = Readonly<Record<string, ParamValue>>;

/* ------------------------------------------------------------- parameters */

function describeRange(s: Extract<ParamSpec, { kind: 'number' }>): string {
  const u = s.unit === '' ? '' : s.unit === '°' || s.unit === '%' ? s.unit : ` ${s.unit}`;
  return `${s.min}${u} to ${s.max}${u}`;
}

/** Check parameters against their specs and fill in defaults. Unknown keys are refused. */
export function resolveParams(specs: readonly ParamSpec[], defaults: Params, input: Params): Resolved {
  const out: Record<string, ParamValue> = {};
  for (const key of Object.keys(input)) {
    if (!specs.some((s) => s.key === key)) throw new LatticeParamError(null, `Unknown parameter "${key}".`);
  }
  for (const s of specs) {
    const v = Object.prototype.hasOwnProperty.call(input, s.key) ? input[s.key] : defaults[s.key];
    switch (s.kind) {
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new LatticeParamError(s.key, `${s.label} must be a number.`);
        if (s.integer && !Number.isInteger(v)) throw new LatticeParamError(s.key, `${s.label} must be a whole number.`);
        if (v < s.min || v > s.max) throw new LatticeParamError(s.key, `${s.label} must be ${describeRange(s)}.`);
        break;
      case 'element':
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_LATTICE_ELEMENT) throw new LatticeParamError(s.key, `${s.label} must be an element (atomic number 1–${MAX_LATTICE_ELEMENT}).`);
        break;
      case 'choice':
        if (typeof v !== 'string' || !s.options.some((o) => o.value === v)) throw new LatticeParamError(s.key, `${s.label}: choose one of ${s.options.map((o) => o.label).join(', ')}.`);
        break;
      case 'boolean':
        if (typeof v !== 'boolean') throw new LatticeParamError(s.key, `${s.label} must be on or off.`);
        break;
      case 'text':
        if (typeof v !== 'string' || v.length > s.maxLength) throw new LatticeParamError(s.key, `${s.label} must be text of at most ${s.maxLength} characters.`);
        break;
    }
    out[s.key] = v;
  }
  return out;
}

export const num = (p: Resolved, k: string): number => p[k] as number;
export const str = (p: Resolved, k: string): string => p[k] as string;
export const flag = (p: Resolved, k: string): boolean => p[k] as boolean;

/** Spec helpers. */
export const lengthParam = (key: string, label: string, min = 0.5, max = 50, help?: string): ParamSpec =>
  ({ kind: 'number', key, label, unit: 'Å', min, max, step: 0.001, ...(help ? { help } : {}) });
export const angleParam = (key: string, label: string, min = 20, max = 160, help?: string): ParamSpec =>
  ({ kind: 'number', key, label, unit: '°', min, max, step: 0.01, ...(help ? { help } : {}) });
export const countParam = (key: string, label: string, min: number, max: number, help?: string): ParamSpec =>
  ({ kind: 'number', key, label, unit: '', min, max, step: 1, integer: true, ...(help ? { help } : {}) });
export const fractionParam = (key: string, label: string, help?: string): ParamSpec =>
  ({ kind: 'number', key, label, unit: '', min: 0, max: 1, step: 0.0001, ...(help ? { help } : {}) });
export const elementParam = (key: string, label: string): ParamSpec => ({ kind: 'element', key, label });
export const CELL_CHOICE: ParamSpec = {
  kind: 'choice', key: 'cell', label: 'Cell',
  options: [{ value: 'conventional', label: 'Conventional' }, { value: 'primitive', label: 'Primitive' }],
  help: 'Conventional: the crystallographic cell with centring atoms. Primitive: the smallest cell (same crystal, fewer atoms per cell, skewed axes).',
};

/** Atoms the first block may hold, so a new lattice stays quick to draw; the user extends it from there. */
export const FIRST_BLOCK_ATOMS = 4000;

/** A template whose generator receives checked parameters and whose result is checked before it is returned. */
export function defineTemplate(t: Omit<LatticeTemplate, 'generate'> & { build(p: Resolved): GeneratedLattice }): LatticeTemplate {
  const { build, ...rest } = t;
  return {
    ...rest,
    generate(params: Params): GeneratedLattice {
      const g = build(resolveParams(t.params, t.defaults, params));
      if (g.sites.length < 1) throw new LatticeParamError(null, 'These parameters give no atoms.');
      if (g.sites.length > MAX_LATTICE_SITES) throw new LatticeParamError(null, `This cell would hold ${g.sites.length.toLocaleString('en-US')} atoms; the limit is ${MAX_LATTICE_SITES.toLocaleString('en-US')}.`);
      return { ...g, block: fitBlock(g.block, g.periodic, g.sites.length) };
    },
  };
}

/** Shrink a first block along its periodic axes until it holds at most FIRST_BLOCK_ATOMS atoms (at least one cell). */
export function fitBlock(block: readonly [number, number, number], periodic: readonly [boolean, boolean, boolean], sites: number): [number, number, number] {
  const b: [number, number, number] = [periodic[0] ? block[0] : 1, periodic[1] ? block[1] : 1, periodic[2] ? block[2] : 1];
  const limit = Math.min(FIRST_BLOCK_ATOMS, MAX_LATTICE_ATOMS);
  while (b[0] * b[1] * b[2] * sites > limit && b.some((n) => n > 1)) {
    const axis = b.indexOf(Math.max(...b));
    b[axis] = Math.max(1, b[axis]! - 1);
  }
  return b;
}

/* ------------------------------------------------------------------ sites */

const FRAC_TOL = 1e-4;

/** Wrap fractional coordinates into [0, 1) along periodic axes. */
export function wrapSite(s: Site, periodic: readonly [boolean, boolean, boolean] = [true, true, true]): Site {
  const f: Vec3 = [periodic[0] ? wrap(s.f[0]) : s.f[0], periodic[1] ? wrap(s.f[1]) : s.f[1], periodic[2] ? wrap(s.f[2]) : s.f[2]];
  return { ...s, f: [round(f[0]), round(f[1]), round(f[2])] };
}

const sameFrac = (a: Vec3, b: Vec3, periodic: readonly [boolean, boolean, boolean]) => [0, 1, 2].every((i) => {
  const d = a[i]! - b[i]!;
  return Math.abs(periodic[i] ? d - Math.round(d) : d) < FRAC_TOL;
});

/** Drop sites that coincide with an earlier one (fractional tolerance 1e-4). O(n²): for small cells only. */
export function dedupe(sites: readonly Site[], periodic: readonly [boolean, boolean, boolean] = [true, true, true]): Site[] {
  const out: Site[] = [];
  for (const s of sites) if (!out.some((o) => sameFrac(o.f, s.f, periodic))) out.push(s);
  return out;
}

/** Sites plus their copies shifted by each centring translation, wrapped and without duplicates. */
export function withCentring(sites: readonly Site[], translations: readonly Vec3[]): Site[] {
  const all: Site[] = [];
  for (const t of translations) for (const s of sites) all.push(wrapSite({ ...s, f: [s.f[0] + t[0], s.f[1] + t[1], s.f[2] + t[2]] }));
  return dedupe(all);
}

export const CENTRING: Readonly<Record<'P' | 'I' | 'F' | 'C', readonly Vec3[]>> = {
  P: [[0, 0, 0]],
  I: [[0, 0, 0], [0.5, 0.5, 0.5]],
  F: [[0, 0, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.5, 0.5, 0]],
  C: [[0, 0, 0], [0.5, 0.5, 0]],
};

/** Chemical formula of a site list in Hill order with counts per cell, e.g. "C2", "Cl4 Na4". */
export function cellFormula(sites: readonly Site[]): string {
  const counts = new Map<number, number>();
  for (const s of sites) counts.set(s.z, (counts.get(s.z) ?? 0) + 1);
  const entries = [...counts].map(([z, n]) => [elementSymbol(z), n] as const);
  const hasC = counts.has(6);
  entries.sort(([a], [b]) => {
    if (hasC) {
      const rank = (s: string) => (s === 'C' ? 0 : s === 'H' ? 1 : 2);
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    return a.localeCompare(b);
  });
  return entries.map(([s, n]) => `${s}${n === 1 ? '' : n}`).join(' ');
}

/* -------------------------------------------------------------- distances */

/**
 * Shortest distance (Å) between an atom of the cell and any other atom of the cell or of its neighbouring cells along
 * periodic axes. Up to 400 sites: exact search. Larger cells need an upper bound on the answer (known from the
 * generator), and are searched with the kernel's cell list among pairs closer than that bound.
 */
export function nearestDistance(cell: Cell, periodic: readonly [boolean, boolean, boolean], sites: readonly Site[], upperBound?: number): number {
  const shifts: Vec3[] = [];
  for (const i of periodic[0] ? [-1, 0, 1] : [0]) for (const j of periodic[1] ? [-1, 0, 1] : [0]) for (const k of periodic[2] ? [-1, 0, 1] : [0]) shifts.push([i, j, k]);
  const home = sites.map((s) => toCart(cell, s.f));
  if (sites.length <= 400) {
    let best = Infinity;
    for (const sh of shifts) {
      const t = toCart(cell, sh);
      const self = sh[0] === 0 && sh[1] === 0 && sh[2] === 0;
      for (let a = 0; a < home.length; a++) {
        for (let b = self ? a + 1 : 0; b < home.length; b++) {
          const p = home[a]!, q = home[b]!;
          const d = Math.hypot(q[0] + t[0] - p[0], q[1] + t[1] - p[1], q[2] + t[2] - p[2]);
          if (d < best) best = d;
        }
      }
    }
    return best;
  }
  if (!(upperBound && upperBound > 0)) throw new Error('nearestDistance: large cells need an upper bound');
  const n = home.length;
  const pos = new Float64Array(n * shifts.length * 3);
  let w = 0;
  // Home cell first so a pair with an index below n involves a home atom.
  const ordered = [[0, 0, 0] as Vec3, ...shifts.filter((s) => s[0] || s[1] || s[2])];
  for (const sh of ordered) {
    const t = toCart(cell, sh);
    for (const p of home) { pos[w++] = p[0] + t[0]; pos[w++] = p[1] + t[1]; pos[w++] = p[2] + t[2]; }
  }
  const { pairs } = displayBonds(pos, n * ordered.length, upperBound * 1.0001, 10 * n);
  let best = upperBound;
  for (let m = 0; m < pairs.length; m += 2) {
    const a = pairs[m]!, b = pairs[m + 1]!;
    if (a >= n && b >= n) continue;
    const d = Math.hypot(pos[3 * b]! - pos[3 * a]!, pos[3 * b + 1]! - pos[3 * a + 1]!, pos[3 * b + 2]! - pos[3 * a + 2]!);
    if (d < best) best = d;
  }
  return best;
}

/** Atoms closer than this (Å) mean overlapping sites: refused rather than drawn. */
export const MIN_SITE_DISTANCE = 0.5;

/** Default stick cutoff: 10 % beyond the shortest distance (a drawing aid; editable in the inspector). */
export function defaultCutoff(nearest: number): number {
  return Math.min(MAX_BOND_CUTOFF, round(nearest * 1.1, 3));
}

export function checkSeparation(nearest: number): void {
  if (nearest < MIN_SITE_DISTANCE) throw new LatticeParamError(null, `Two atoms are only ${nearest.toFixed(3)} Å apart (minimum ${MIN_SITE_DISTANCE} Å): check the cell and positions.`);
}

/* --------------------------------------------------------- primitive cell */

/**
 * The primitive cell of a crystal given in a (possibly centred) cell: finds the translations that map the structure
 * onto itself, then the three shortest lattice vectors spanning the smaller cell. Returns the new cell (Cartesian
 * rows), its sites and the vectors in fractional units of the old cell. For cells with at most 200 sites.
 */
export function primitiveCell(cell: Cell, sites: readonly Site[]): { cell: Cell; sites: Site[]; vectors: [Vec3, Vec3, Vec3]; factor: number } {
  if (sites.length > 200) throw new LatticeParamError('cell', 'The primitive-cell search handles at most 200 sites per cell.');
  const wrapped = sites.map((s) => wrapSite(s));
  const counts = new Map<number, number>();
  for (const s of wrapped) counts.set(s.z, (counts.get(s.z) ?? 0) + 1);
  const rare = [...counts].sort((a, b) => a[1] - b[1])[0]![0];
  const ref = wrapped.find((s) => s.z === rare)!;
  const translations: Vec3[] = [[0, 0, 0]];
  for (const s of wrapped) {
    if (s.z !== rare || s === ref) continue;
    const t: Vec3 = [wrap(s.f[0] - ref.f[0]), wrap(s.f[1] - ref.f[1]), wrap(s.f[2] - ref.f[2])];
    if (translations.some((u) => sameFrac(u, t, [true, true, true]))) continue;
    const invariant = wrapped.every((a) => wrapped.some((b) => b.z === a.z && sameFrac([a.f[0] + t[0], a.f[1] + t[1], a.f[2] + t[2]], b.f, [true, true, true])));
    if (invariant) translations.push(t);
  }
  const factor = translations.length;
  if (factor === 1) return { cell, sites: wrapped, vectors: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], factor };
  const candidates: { v: Vec3; len: number }[] = [];
  for (const t of translations) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    const v: Vec3 = [t[0] + i, t[1] + j, t[2] + k];
    if (Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]) < 1e-9) continue;
    candidates.push({ v, len: norm(toCart(cell, v)) });
  }
  candidates.sort((a, b) => a.len - b.len || a.v[0] - b.v[0] || a.v[1] - b.v[1] || a.v[2] - b.v[2]);
  const v1 = candidates[0]!.v;
  const c1 = toCart(cell, v1);
  const v2 = candidates.find((c) => norm(cross(c1, toCart(cell, c.v))) > 1e-6 * c.len * norm(c1))!.v;
  const fdet = (a: Vec3, b: Vec3, c: Vec3) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  let v3 = candidates.find((c) => Math.abs(Math.abs(fdet(v1, v2, c.v)) - 1 / factor) < 1e-6)!.v;
  if (fdet(v1, v2, v3) < 0) v3 = [-v3[0], -v3[1], -v3[2]];
  const prim = combine([v1, v2, v3], cell);
  const out = dedupe(wrapped.map((s) => wrapSite({ ...s, f: toFrac(prim, toCart(cell, s.f)) })));
  if (out.length * factor !== wrapped.length || Math.abs(det(prim) * factor - det(cell)) > 1e-6 * Math.abs(det(cell))) {
    throw new Error('primitiveCell: inconsistent reduction');
  }
  return { cell: prim, sites: out, vectors: [v1, v2, v3], factor };
}
