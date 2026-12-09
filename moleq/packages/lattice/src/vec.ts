/** Small vector and cell helpers for the generators (Å, degrees at the boundary, radians inside). */
import type { Vec3 } from '@moleq/kernel';
import { LatticeParamError } from './types.js';

/** Cell vectors as rows: a point with fractional coordinates f is f₀·a₁ + f₁·a₂ + f₂·a₃. */
export type Cell = readonly [Vec3, Vec3, Vec3];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => scale(a, 1 / norm(a));
export const DEG = Math.PI / 180;

export function det(c: Cell): number {
  return dot(c[0], cross(c[1], c[2]));
}

export function toCart(c: Cell, f: Vec3): Vec3 {
  return [
    f[0] * c[0][0] + f[1] * c[1][0] + f[2] * c[2][0],
    f[0] * c[0][1] + f[1] * c[1][1] + f[2] * c[2][1],
    f[0] * c[0][2] + f[1] * c[1][2] + f[2] * c[2][2],
  ];
}

/** Fractional coordinates of a Cartesian point (reciprocal vectors b_i = a_j × a_k / V). */
export function toFrac(c: Cell, r: Vec3): Vec3 {
  const v = det(c);
  return [dot(r, cross(c[1], c[2])) / v, dot(r, cross(c[2], c[0])) / v, dot(r, cross(c[0], c[1])) / v];
}

/** Product of a 3×3 matrix with rows m and a cell: rows Σ m_ij a_j. */
export function combine(m: readonly (readonly [number, number, number])[], c: Cell): Cell {
  const row = (r: readonly [number, number, number]): Vec3 => add(add(scale(c[0], r[0]), scale(c[1], r[1])), scale(c[2], r[2]));
  return [row(m[0]!), row(m[1]!), row(m[2]!)];
}

/** x mod 1 in [0, 1); values within 1e-9 of 1 become 0 so a point on a face belongs to one cell only. */
export function wrap(x: number): number {
  const y = x - Math.floor(x);
  return y > 1 - 1e-9 ? 0 : y;
}

export function gcd(a: number, b: number): number {
  a = Math.abs(a); b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Rotation about z by theta (radians). */
export function rotZ(v: Vec3, theta: number): Vec3 {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}

/**
 * Cell vectors from lattice parameters in the standard crystallographic orientation: a₁ along x, a₂ in the xy-plane
 * (International Tables convention, as scripts/generate_lattice_data.py). Lengths in Å, angles in degrees.
 */
export function cellFromParameters(a: number, b: number, c: number, alpha: number, beta: number, gamma: number): Cell {
  const ca = Math.cos(alpha * DEG), cb = Math.cos(beta * DEG), cg = Math.cos(gamma * DEG), sg = Math.sin(gamma * DEG);
  const cy = (ca - cb * cg) / sg;
  const cz2 = 1 - cb * cb - cy * cy;
  if (!(cz2 > 1e-8)) throw new LatticeParamError('alpha', 'These cell angles do not form a cell: each angle must be smaller than the sum of the other two, and their sum under 360°.');
  return [[a, 0, 0], [b * cg, b * sg, 0], [c * cb, c * cy, c * Math.sqrt(cz2)]];
}

/** Lattice parameters (Å, degrees) of a cell. */
export function parametersOf(c: Cell): { a: number; b: number; c: number; alpha: number; beta: number; gamma: number } {
  const [x, y, z] = c;
  const angle = (u: Vec3, v: Vec3) => Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (norm(u) * norm(v))))) / DEG;
  return { a: norm(x), b: norm(y), c: norm(z), alpha: angle(y, z), beta: angle(x, z), gamma: angle(x, y) };
}

/** Rotation matrix (rows) that maps unit vectors x̂' = e1 and ẑ' = e3 (orthonormal) to x and z. */
export function frameRows(e1: Vec3, e3: Vec3): Cell {
  const e2 = cross(e3, e1);
  return [e1, e2, e3];
}

/** Apply the rotation whose rows are the new axes: coordinates of v in that frame. */
export function inFrame(rows: Cell, v: Vec3): Vec3 {
  return [dot(rows[0], v), dot(rows[1], v), dot(rows[2], v)];
}

/** Round to a fixed number of decimals (stable output for stored sites; 1e-12 of a 100 Å cell is 1e-10 Å). */
export function round(x: number, decimals = 12): number {
  const p = 10 ** decimals;
  const y = Math.round(x * p) / p;
  return Object.is(y, -0) ? 0 : y;
}
