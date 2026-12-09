/**
 * Nanotubes and nanoribbons rolled or cut from a honeycomb layer (graphene or h-BN, lattice constant from the bulk).
 *
 * Nanotube (n, m): chiral vector C = n·a₁ + m·a₂ (a₁, a₂ at 60°), translation vector T = t₁·a₁ + t₂·a₂ with
 * t₁ = (2m + n)/d_R, t₂ = −(2n + m)/d_R, d_R = gcd(2m + n, 2n + m); the unit cell holds N = 2(n² + nm + m²)/d_R
 * hexagons (2N atoms) and is rolled onto a cylinder of circumference |C| (Saito, Dresselhaus & Dresselhaus,
 * Physical Properties of Carbon Nanotubes, 1998, ch. 3).
 *
 * Nanoribbons: N zigzag chains (zigzag edges) or N dimer lines (armchair edges), periodic along the ribbon. Edge
 * hydrogens, when asked for, sit on the missing bond directions at the sum of RDKit covalent radii (the editor's
 * bond-length proposal rule), a placement proposal and not a relaxed geometry.
 */
import type { Vec3 } from '@moleq/kernel';
import { checkSeparation, countParam, defineTemplate, flag, nearestDistance, num, str, wrapSite, type Site } from './build.js';
import { covalentRadius } from './elements.js';
import { hexLayers, type HexLayer } from './layers.js';
import { materialCitation, materialLicense, type MaterialsFile } from './materials.js';
import { LatticeParamError, type LatticeTemplate } from './types.js';
import { gcd, round, type Cell } from './vec.js';

const R3 = Math.sqrt(3);

/** Honeycomb sublattice elements of a layer: [A, B] (graphene: C, C; h-BN: B, N). */
function sublattices(l: HexLayer): [number, number] {
  const flat = l.sites.filter((s) => Math.abs(s.h) < 1e-6);
  if (flat.length !== 2 || l.sites.length !== 2) throw new Error(`${l.id} is not a honeycomb layer`);
  return [flat[0]!.z, flat[1]!.z];
}

export interface TubeGeometry {
  readonly n: number; readonly m: number;
  readonly diameter: number;
  readonly period: number;
  readonly atoms: number;
  /** Chiral angle in degrees (0 zigzag, 30 armchair). */
  readonly chiralAngle: number;
}

export function nanotubeGeometry(n: number, m: number, a: number): TubeGeometry {
  const dR = gcd(2 * m + n, 2 * n + m);
  const nHex = (2 * (n * n + n * m + m * m)) / dR;
  const circumference = a * Math.sqrt(n * n + n * m + m * m);
  const period = (R3 * circumference) / dR;
  return { n, m, diameter: circumference / Math.PI, period, atoms: 2 * nHex, chiralAngle: (Math.atan2(R3 * m, 2 * n + m) * 180) / Math.PI };
}

export function buildNanotube(n: number, m: number, a: number, zA: number, zB: number): { cell: Cell; sites: Site[]; geometry: TubeGeometry } {
  if (n < 1 || m < 0 || m > n) throw new LatticeParamError('m', 'Use indices n ≥ 1 and 0 ≤ m ≤ n.');
  const g = nanotubeGeometry(n, m, a);
  const dR = gcd(2 * m + n, 2 * n + m);
  const t1 = (2 * m + n) / dR, t2 = -(2 * n + m) / dR;
  const a1: [number, number] = [(a * R3) / 2, a / 2], a2: [number, number] = [(a * R3) / 2, -a / 2];
  const vec = (i: number, j: number): [number, number] => [i * a1[0] + j * a2[0], i * a1[1] + j * a2[1]];
  const C = vec(n, m), T = vec(t1, t2);
  const lc = Math.hypot(C[0], C[1]), lt = Math.hypot(T[0], T[1]);
  const R = lc / (2 * Math.PI);
  const box = 2 * R + 3;
  const cell: Cell = [[box, 0, 0], [0, box, 0], [0, 0, lt]];
  const corners = [[0, 0], [n, m], [t1, t2], [n + t1, m + t2]];
  const i0 = Math.min(...corners.map((c) => c[0]!)) - 2, i1 = Math.max(...corners.map((c) => c[0]!)) + 2;
  const j0 = Math.min(...corners.map((c) => c[1]!)) - 2, j1 = Math.max(...corners.map((c) => c[1]!)) + 2;
  const offB: [number, number] = [(a1[0] + a2[0]) / 3, (a1[1] + a2[1]) / 3];
  const sites: Site[] = [];
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const base = vec(i, j);
    for (const [z, off, label] of [[zA, [0, 0], 'A'], [zB, offB, 'B']] as const) {
      const x = base[0] + off[0], y = base[1] + off[1];
      const u = (x * C[0] + y * C[1]) / (lc * lc) + 1e-9, v = (x * T[0] + y * T[1]) / (lt * lt) + 1e-9;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const phi = 2 * Math.PI * (u - 1e-9);
      sites.push(wrapSite({ z, f: [(box / 2 + R * Math.cos(phi)) / box, (box / 2 + R * Math.sin(phi)) / box, v - 1e-9] as Vec3, label }, [false, false, true]));
    }
  }
  if (sites.length !== g.atoms) throw new Error(`nanotube (${n}, ${m}): ${sites.length} atoms, expected ${g.atoms}`);
  return { cell, sites, geometry: g };
}

export type RibbonEdge = 'zigzag' | 'armchair';

/**
 * Ribbon atoms in the plane (x along the ribbon, period P), sublattice A/B, plus the ideal neighbour directions of each
 * atom in the infinite layer (for edge termination).
 */
export function ribbonAtoms(edge: RibbonEdge, width: number, a: number): { period: number; atoms: { x: number; y: number; sub: 0 | 1; dirs: [number, number][] }[] } {
  const b = a / R3;
  const atoms: { x: number; y: number; sub: 0 | 1; dirs: [number, number][] }[] = [];
  if (edge === 'zigzag') {
    const dirsA: [number, number][] = [[a / 2, b / 2], [-a / 2, b / 2], [0, -b]];
    const dirsB: [number, number][] = [[-a / 2, -b / 2], [a / 2, -b / 2], [0, b]];
    for (let j = 0; j < width; j++) {
      const x0 = ((j * a) / 2) % a, y0 = (3 * j * b) / 2;
      atoms.push({ x: x0, y: y0, sub: 0, dirs: dirsA }, { x: (x0 + a / 2) % a, y: y0 + b / 2, sub: 1, dirs: dirsB });
    }
    return { period: a, atoms };
  }
  const dirsA: [number, number][] = [[b, 0], [-b / 2, (R3 * b) / 2], [-b / 2, (-R3 * b) / 2]];
  const dirsB: [number, number][] = [[-b, 0], [b / 2, (R3 * b) / 2], [b / 2, (-R3 * b) / 2]];
  for (let j = 0; j < width; j++) {
    const y = (j * R3 * b) / 2;
    const [xa, xb] = j % 2 === 0 ? [0, b] : [1.5 * b, 2.5 * b];
    atoms.push({ x: xa, y, sub: 0, dirs: dirsA }, { x: xb, y, sub: 1, dirs: dirsB });
  }
  return { period: 3 * b, atoms };
}

export function buildRibbon(edge: RibbonEdge, width: number, a: number, zA: number, zB: number, hydrogen: boolean): { cell: Cell; sites: Site[]; edgeH: number } {
  const { period, atoms } = ribbonAtoms(edge, width, a);
  const wrapX = (x: number) => {
    const r = round(((x % period) + period) % period, 4);
    return r >= round(period, 4) - 1e-4 ? 0 : r;
  };
  const key = (x: number, y: number) => `${wrapX(x).toFixed(4)},${round(y, 4).toFixed(4)}`;
  const present = new Set(atoms.map((t) => key(t.x, t.y)));
  const points: { x: number; y: number; z: number; label: string }[] = atoms.map((t) => ({ x: t.x, y: t.y, z: t.sub === 0 ? zA : zB, label: t.sub === 0 ? 'A' : 'B' }));
  let edgeH = 0;
  if (hydrogen) {
    for (const t of atoms) {
      const z = t.sub === 0 ? zA : zB;
      const bond = covalentRadius(z) + covalentRadius(1);
      for (const [dx, dy] of t.dirs) {
        if (present.has(key(t.x + dx, t.y + dy))) continue;
        const l = Math.hypot(dx, dy);
        points.push({ x: t.x + (dx / l) * bond, y: t.y + (dy / l) * bond, z: 1, label: 'H' });
        edgeH++;
      }
    }
  }
  const ys = points.map((p) => p.y);
  const margin = 1.5, y0 = Math.min(...ys) - margin, w = Math.max(...ys) - Math.min(...ys) + 2 * margin;
  const cell: Cell = [[period, 0, 0], [0, w, 0], [0, 0, 1]];
  const sites = points.map((p) => wrapSite({ z: p.z, f: [p.x / period, (p.y - y0) / w, 0] as Vec3, label: p.label }, [true, false, false]));
  return { cell, sites, edgeH };
}

export function tubeTemplates(file: MaterialsFile): LatticeTemplate[] {
  const honeycomb = hexLayers(file).filter((l) => l.id === 'graphene' || l.id === 'hbn');
  if (!honeycomb.length) return [];
  const options = honeycomb.map((l) => ({ value: l.id, label: l.id === 'graphene' ? 'Carbon (graphene)' : 'Boron nitride (h-BN)' }));
  const layerOf = (id: string) => honeycomb.find((l) => l.id === id)!;
  const tube = defineTemplate({
    id: 'nanotube', name: 'Nanotube (n, m)', category: 'nanostructures',
    summary: 'Single-walled nanotube rolled from graphene or h-BN; periodic along the axis',
    keywords: ['CNT', 'SWCNT', 'carbon nanotube', 'BNNT', 'chiral', 'armchair', 'zigzag', 'chirality'],
    params: [
      { kind: 'choice', key: 'material', label: 'Material', options },
      countParam('n', 'n', 1, 60, 'Chiral index n (≥ m).'),
      countParam('m', 'm', 0, 60, 'Chiral index m: 0 zigzag, n armchair.'),
    ],
    defaults: { material: options[0]!.value, n: 10, m: 10 },
    dimensions: 1,
    build(p) {
      const l = layerOf(str(p, 'material'));
      const [zA, zB] = sublattices(l);
      const n = num(p, 'n'), m = num(p, 'm');
      if (m > n) throw new LatticeParamError('m', 'm must not exceed n (the tube (m, n) is the mirror image of (n, m)).');
      const { cell, sites, geometry: g } = buildNanotube(n, m, l.a, zA, zB);
      const flatBond = l.a / R3;
      const nn = nearestDistance(cell, [false, false, true], sites, flatBond);
      checkSeparation(nn);
      const kind = m === 0 ? 'zigzag' : m === n ? 'armchair' : 'chiral';
      return {
        name: `${l.id === 'graphene' ? 'Carbon' : 'BN'} nanotube (${n}, ${m})`, cell, periodic: [false, false, true], sites,
        bondCutoff: Math.min(10, round(flatBond * 1.15, 3)), block: [1, 1, 6],
        info: [
          `${kind[0]!.toUpperCase()}${kind.slice(1)} tube: diameter ${g.diameter.toFixed(3)} Å, chiral angle ${g.chiralAngle.toFixed(2)}°.`,
          `Period ${g.period.toFixed(4)} Å along the axis with ${g.atoms} atoms; rolled from a flat layer (a = ${l.a} Å from bulk ${l.material.name}), not relaxed.`,
        ],
        values: 'design', source: materialCitation(l.material), license: materialLicense(l.material),
      };
    },
  });
  const ribbon = defineTemplate({
    id: 'nanoribbon', name: 'Nanoribbon', category: 'nanostructures',
    summary: 'Graphene or h-BN strip with zigzag or armchair edges; periodic along the ribbon',
    keywords: ['GNR', 'graphene nanoribbon', 'AGNR', 'ZGNR', 'edge', 'BNNR'],
    params: [
      { kind: 'choice', key: 'material', label: 'Material', options },
      { kind: 'choice', key: 'edge', label: 'Edge', options: [{ value: 'zigzag', label: 'Zigzag' }, { value: 'armchair', label: 'Armchair' }] },
      countParam('width', 'Width', 2, 60, 'Zigzag: number of zigzag chains. Armchair: number of dimer lines.'),
      { kind: 'boolean', key: 'hydrogen', label: 'Hydrogen on the edges', help: 'One H per missing bond, at the sum of covalent radii (RDKit), as a placement proposal.' },
    ],
    defaults: { material: options[0]!.value, edge: 'armchair', width: 7, hydrogen: true },
    dimensions: 1,
    build(p) {
      const l = layerOf(str(p, 'material'));
      const [zA, zB] = sublattices(l);
      const edge = str(p, 'edge') as RibbonEdge, width = num(p, 'width');
      const { cell, sites, edgeH } = buildRibbon(edge, width, l.a, zA, zB, flag(p, 'hydrogen'));
      const flatBond = l.a / R3;
      const nn = nearestDistance(cell, [true, false, false], sites);
      checkSeparation(nn);
      const prefix = edge === 'zigzag' ? 'Z' : 'A';
      return {
        name: `${width}-${prefix}${l.id === 'graphene' ? 'GNR' : 'BNNR'}${flag(p, 'hydrogen') ? ' (H-terminated)' : ''}`,
        cell, periodic: [true, false, false], sites, bondCutoff: Math.min(10, round(flatBond * 1.15, 3)), block: [12, 1, 1],
        info: [
          `${edge === 'zigzag' ? `${width} zigzag chains` : `${width} dimer lines`}; period ${cell[0][0].toFixed(4)} Å; ${sites.length} atoms per period${edgeH ? ` (${edgeH} edge H)` : ''}.`,
          `Cut from a flat layer (a = ${l.a} Å from bulk ${l.material.name}); edges not relaxed.`,
        ],
        values: 'design', source: materialCitation(l.material), license: materialLicense(l.material),
      };
    },
  });
  return [tube, ribbon];
}
