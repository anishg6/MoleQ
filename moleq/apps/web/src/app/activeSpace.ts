/** Client-side active-space bookkeeping. The server re-validates everything (authoritative). */
import type { ScfResult } from '@moleq/compute-spec';

export type Role = 'active' | 'frozen' | 'excluded';
export type Roles = Readonly<Record<string, Role>>;

export interface ActiveSpaceSummary {
  readonly nActive: number;
  readonly nActiveElectrons: number;
  readonly nFrozen: number;
  readonly nExcluded: number;
  readonly nQubits: number;
  readonly label: string;
  readonly issues: readonly string[];
  readonly activeIds: readonly string[];
  readonly frozenIds: readonly string[];
  readonly excludedIds: readonly string[];
}

/** Frontier CAS(n,n) preset: the n/2 highest occupied and n/2 lowest virtual orbitals are active. */
export function frontierPreset(scf: ScfResult, n: number): Roles | null {
  const occ = scf.orbitals.filter((o) => o.occupation === 2);
  const virt = scf.orbitals.filter((o) => o.occupation === 0);
  const k = n / 2;
  if (!Number.isInteger(k) || k < 1 || k > occ.length || k > virt.length) return null;
  const roles: Record<string, Role> = {};
  occ.forEach((o, i) => (roles[o.id] = i >= occ.length - k ? 'active' : 'frozen'));
  virt.forEach((o, i) => (roles[o.id] = i < k ? 'active' : 'excluded'));
  return roles;
}

export function fullSpace(scf: ScfResult): Roles {
  return Object.fromEntries(scf.orbitals.map((o) => [o.id, 'active' as const]));
}

export function summarize(scf: ScfResult, roles: Roles): ActiveSpaceSummary {
  const activeIds: string[] = [], frozenIds: string[] = [], excludedIds: string[] = [];
  const issues: string[] = [];
  let ne = 0;
  for (const o of scf.orbitals) {
    const r = roles[o.id];
    if (r === 'active') { activeIds.push(o.id); ne += o.occupation; }
    else if (r === 'frozen') {
      frozenIds.push(o.id);
      if (o.occupation !== 2) issues.push(`MO ${o.spatialIndex} is empty and cannot be frozen.`);
    } else if (r === 'excluded') {
      excludedIds.push(o.id);
      if (o.occupation !== 0) issues.push(`MO ${o.spatialIndex} is occupied and cannot be excluded.`);
    } else issues.push(`MO ${o.spatialIndex} is not classified.`);
  }
  if (activeIds.length === 0) issues.push('Select at least one active orbital.');
  else if (ne === 0 || ne === 2 * activeIds.length) issues.push('The active space needs both occupied and virtual orbitals (no excitations possible otherwise).');
  return {
    nActive: activeIds.length, nActiveElectrons: ne, nFrozen: frozenIds.length, nExcluded: excludedIds.length,
    nQubits: 2 * activeIds.length, label: `CAS(${ne},${activeIds.length})`, issues, activeIds, frozenIds, excludedIds,
  };
}
