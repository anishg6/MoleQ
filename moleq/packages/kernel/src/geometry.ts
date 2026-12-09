/** Nonperiodic Cartesian geometry in Å. Degenerate cases return typed errors, never NaN. */
import type { Vec3 } from './model.js';

export type GeometryResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly code: 'DEGENERATE_GEOMETRY'; readonly message: string };

/** Vector norm below this (Å) is treated as a zero-length bond vector. */
export const LENGTH_EPS = 1e-10;
/** |sin| below this treats three points as collinear for a dihedral. */
export const COLLINEAR_EPS = 1e-8;

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

export function normalize(a: Vec3): Vec3 | null {
  const n = norm(a);
  return n < LENGTH_EPS ? null : scale(a, 1 / n);
}

export function distance(a: Vec3, b: Vec3): number {
  return norm(sub(a, b));
}

/** Angle a-b-c in radians (b is the vertex). */
export function angle(a: Vec3, b: Vec3, c: Vec3): GeometryResult {
  const u = sub(a, b);
  const v = sub(c, b);
  const nu = norm(u);
  const nv = norm(v);
  if (nu < LENGTH_EPS || nv < LENGTH_EPS) {
    return { ok: false, code: 'DEGENERATE_GEOMETRY', message: 'Angle undefined: coincident atoms.' };
  }
  // atan2 form is accurate near 0 and π.
  return { ok: true, value: Math.atan2(norm(cross(u, v)), dot(u, v)) };
}

/**
 * Signed dihedral a-b-c-d in radians, range (-π, π]. IUPAC sign convention (same as RDKit
 * GetDihedralRad): projection of b→a and c→d onto the plane normal to b→c.
 */
export function dihedral(a: Vec3, b: Vec3, c: Vec3, d: Vec3): GeometryResult {
  const b0 = sub(a, b);
  const b2 = sub(d, c);
  const b1 = normalize(sub(c, b));
  if (!b1) {
    return { ok: false, code: 'DEGENERATE_GEOMETRY', message: 'Dihedral undefined: central atoms coincide.' };
  }
  const v = sub(b0, scale(b1, dot(b0, b1)));
  const w = sub(b2, scale(b1, dot(b2, b1)));
  const nb0 = norm(b0);
  const nb2 = norm(b2);
  if (nb0 < LENGTH_EPS || nb2 < LENGTH_EPS || norm(v) / nb0 < COLLINEAR_EPS || norm(w) / nb2 < COLLINEAR_EPS) {
    return { ok: false, code: 'DEGENERATE_GEOMETRY', message: 'Dihedral undefined: three consecutive atoms are collinear.' };
  }
  const x = dot(v, w);
  const y = dot(cross(b1, v), w);
  return { ok: true, value: Math.atan2(y, x) };
}

/** 3x3 row-major rotation matrix. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export const IDENTITY3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function applyMat3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function mulMat3(a: Mat3, b: Mat3): Mat3 {
  const r: number[] = [];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      r.push(a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!);
  return r as unknown as Mat3;
}

export function transposeMat3(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function detMat3(m: Mat3): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

/** Largest |(RᵀR − I)ᵢⱼ| and |det R − 1| accepted for a proper rotation (composition round-off is ~1e-15). */
export const ROTATION_TOLERANCE = 1e-9;

/** True for a proper rotation: finite, orthonormal and det +1 (no reflection, no scaling). */
export function isProperRotation(m: Mat3, tol = ROTATION_TOLERANCE): boolean {
  if (m.length !== 9 || !m.every(Number.isFinite)) return false;
  const g = mulMat3(transposeMat3(m), m);
  for (let i = 0; i < 9; i++) if (Math.abs(g[i]! - IDENTITY3[i]!) > tol) return false;
  return Math.abs(detMat3(m) - 1) <= tol;
}

/** Rotation angle in radians, in [0, π], of a proper rotation (from its trace). */
export function rotationAngle(m: Mat3): number {
  return Math.acos(Math.max(-1, Math.min(1, (m[0] + m[4] + m[8] - 1) / 2)));
}

/** p → pivot + R (p − pivot). */
export function rotateAbout(p: Vec3, pivot: Vec3, m: Mat3): Vec3 {
  return add(pivot, applyMat3(m, sub(p, pivot)));
}

/** Rodrigues rotation about a unit axis by `theta` radians (right-hand rule). */
export function axisAngle(axis: Vec3, theta: number): Mat3 {
  const u = normalize(axis) ?? [0, 0, 1];
  const [x, y, z] = u;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

/** Rotation taking unit vector `from` onto unit vector `to` (handles antiparallel). */
export function rotationBetween(from: Vec3, to: Vec3): Mat3 {
  const f = normalize(from);
  const t = normalize(to);
  if (!f || !t) return IDENTITY3;
  const c = dot(f, t);
  if (c > 1 - 1e-12) return IDENTITY3;
  if (c < -1 + 1e-12) {
    // pick any axis orthogonal to f
    const helper: Vec3 = Math.abs(f[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    return axisAngle(cross(f, helper), Math.PI);
  }
  return axisAngle(cross(f, t), Math.acos(Math.max(-1, Math.min(1, c))));
}

export function centroid(points: readonly Vec3[]): Vec3 {
  if (points.length === 0) return [0, 0, 0];
  let x = 0, y = 0, z = 0;
  for (const p of points) { x += p[0]; y += p[1]; z += p[2]; }
  return [x / points.length, y / points.length, z / points.length];
}

/** Any unit vector perpendicular to `v`. */
export function perpendicular(v: Vec3): Vec3 {
  const helper: Vec3 = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return normalize(cross(v, helper)) ?? [0, 0, 1];
}

export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;
