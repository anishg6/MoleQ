/**
 * Custom lattice: any cell (a, b, c, α, β, γ), any repeating axes and a basis typed as lines "Element x y z [label]"
 * with fractional coordinates (decimals or fractions such as 1/3). The text is parsed strictly; nothing is evaluated.
 */
import type { Vec3 } from '@moleq/kernel';
import {
  angleParam, checkSeparation, defaultCutoff, defineTemplate, flag, lengthParam, nearestDistance, num, str, wrapSite, type Site,
} from './build.js';
import { elementFromSymbol } from './elements.js';
import { LatticeParamError, type LatticeTemplate } from './types.js';
import { cellFromParameters } from './vec.js';

export const MAX_CUSTOM_SITES = 400;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/;
const FRACTION = /^([+-]?\d{1,6})\/(\d{1,6})$/;
const LABEL = /^[A-Za-z0-9_.'+-]{1,32}$/;

function coordinate(token: string, line: number): number {
  if (DECIMAL.test(token)) return Number(token);
  const f = FRACTION.exec(token);
  if (f && Number(f[2]) !== 0) return Number(f[1]) / Number(f[2]);
  throw new LatticeParamError('basis', `Line ${line}: "${token.slice(0, 20)}" is not a number or fraction.`);
}

/** Parse basis text into sites; throws LatticeParamError naming the line. */
export function parseBasis(text: string): Site[] {
  const sites: Site[] = [];
  text.split(/\r?\n/).forEach((raw, n) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const tokens = line.split(/[\s,]+/);
    if (tokens.length !== 4 && tokens.length !== 5) throw new LatticeParamError('basis', `Line ${n + 1}: write "Element x y z" (an optional label may follow).`);
    const el = elementFromSymbol(tokens[0]!);
    if (!el) throw new LatticeParamError('basis', `Line ${n + 1}: unknown element "${tokens[0]!.slice(0, 8)}".`);
    const f = [coordinate(tokens[1]!, n + 1), coordinate(tokens[2]!, n + 1), coordinate(tokens[3]!, n + 1)] as Vec3;
    if (f.some((x) => Math.abs(x) > 100)) throw new LatticeParamError('basis', `Line ${n + 1}: fractional coordinates must be within ±100.`);
    const label = tokens[4];
    if (label !== undefined && !LABEL.test(label)) throw new LatticeParamError('basis', `Line ${n + 1}: labels use letters, digits and _ . ' + - (up to 32).`);
    if (sites.length >= MAX_CUSTOM_SITES) throw new LatticeParamError('basis', `At most ${MAX_CUSTOM_SITES} atoms per cell.`);
    sites.push({ z: el.z, f, ...(label ? { label } : {}) });
  });
  if (!sites.length) throw new LatticeParamError('basis', 'Add at least one atom, e.g. "C 0 0 0".');
  return sites;
}

export function customTemplates(): LatticeTemplate[] {
  return [defineTemplate({
    id: 'custom', name: 'Custom lattice', category: 'custom',
    summary: 'Your own cell, repeating axes and atoms in fractional coordinates',
    keywords: ['custom', 'user-defined', 'basis', 'unit cell', 'fractional coordinates'],
    params: [
      lengthParam('a', 'a', 0.5, 100), lengthParam('b', 'b', 0.5, 100), lengthParam('c', 'c', 0.5, 100),
      angleParam('alpha', 'α', 10, 170), angleParam('beta', 'β', 10, 170), angleParam('gamma', 'γ', 10, 170),
      { kind: 'boolean', key: 'periodicA', label: 'Repeat along a' },
      { kind: 'boolean', key: 'periodicB', label: 'Repeat along b' },
      { kind: 'boolean', key: 'periodicC', label: 'Repeat along c' },
      { kind: 'text', key: 'basis', label: 'Atoms (Element x y z)', maxLength: 20000, rows: 6, help: 'One atom per line in fractional coordinates, e.g. "Na 0 0 0" and "Cl 1/2 1/2 1/2". Lines starting with # are ignored.' },
    ],
    defaults: { a: 3, b: 3, c: 3, alpha: 90, beta: 90, gamma: 90, periodicA: true, periodicB: true, periodicC: true, basis: 'C 0 0 0' },
    dimensions: 3,
    build(p) {
      const cell = cellFromParameters(num(p, 'a'), num(p, 'b'), num(p, 'c'), num(p, 'alpha'), num(p, 'beta'), num(p, 'gamma'));
      const periodic: [boolean, boolean, boolean] = [flag(p, 'periodicA'), flag(p, 'periodicB'), flag(p, 'periodicC')];
      const sites = parseBasis(str(p, 'basis')).map((s) => wrapSite(s, periodic));
      const nn = sites.length === 1 && !periodic.some(Boolean) ? Infinity : nearestDistance(cell, periodic, sites);
      checkSeparation(nn);
      const repeats = periodic.filter(Boolean).length;
      return {
        name: 'Custom lattice', cell, periodic, sites, bondCutoff: Number.isFinite(nn) ? defaultCutoff(nn) : 0,
        block: [periodic[0] ? 4 : 1, periodic[1] ? 4 : 1, periodic[2] ? 4 : 1],
        info: [`${sites.length} atom${sites.length > 1 ? 's' : ''} per cell; repeats along ${repeats ? ['a', 'b', 'c'].filter((_, i) => periodic[i]).join(', ') : 'no axis'}.`, ...(Number.isFinite(nn) ? [`Shortest distance ${nn.toFixed(4)} Å.`] : [])],
        values: 'design',
      };
    },
  })];
}
