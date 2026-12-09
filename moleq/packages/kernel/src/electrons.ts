/** Electron-count and spin feasibility (docs/scientific-conventions.md §Electron state). */
import type { ElectronicState, MoleculeDocument } from './model.js';

export interface ElectronSummary {
  readonly nuclearCharge: number;
  readonly electrons: number;
  readonly alpha: number | null;
  readonly beta: number | null;
}

export type ElectronIssueCode =
  | 'NONINTEGER_CHARGE'
  | 'INVALID_MULTIPLICITY'
  | 'NEGATIVE_ELECTRONS'
  | 'MULTIPLICITY_EXCEEDS_ELECTRONS'
  | 'PARITY_MISMATCH'
  | 'RHF_REQUIRES_SINGLET'
  | 'RHF_REQUIRES_EVEN_ELECTRONS'
  | 'NO_ATOMS';

export interface ElectronIssue {
  readonly code: ElectronIssueCode;
  readonly message: string;
}

export function electronSummary(doc: MoleculeDocument): ElectronSummary {
  const z = doc.graph.atoms.reduce((s, a) => s + a.atomicNumber, 0);
  const n = z - doc.electronicState.charge;
  const m = doc.electronicState.multiplicity;
  const twoS = m - 1;
  const feasible = Number.isInteger(n) && n >= 0 && twoS <= n && (n - twoS) % 2 === 0;
  return {
    nuclearCharge: z,
    electrons: n,
    alpha: feasible ? (n + twoS) / 2 : null,
    beta: feasible ? (n - twoS) / 2 : null,
  };
}

/** General feasibility of (charge, multiplicity) for the given nuclei. */
export function electronStateIssues(nuclearCharge: number, state: ElectronicState): ElectronIssue[] {
  const issues: ElectronIssue[] = [];
  if (!Number.isInteger(state.charge)) {
    issues.push({ code: 'NONINTEGER_CHARGE', message: 'Total charge must be an integer.' });
    return issues;
  }
  if (!Number.isInteger(state.multiplicity) || state.multiplicity < 1) {
    issues.push({ code: 'INVALID_MULTIPLICITY', message: 'Multiplicity (2S+1) must be a positive integer.' });
    return issues;
  }
  const n = nuclearCharge - state.charge;
  if (n < 0) issues.push({ code: 'NEGATIVE_ELECTRONS', message: `Charge ${state.charge} leaves ${n} electrons.` });
  else if (state.multiplicity - 1 > n)
    issues.push({ code: 'MULTIPLICITY_EXCEEDS_ELECTRONS', message: `Multiplicity ${state.multiplicity} needs at least ${state.multiplicity - 1} unpaired electrons; only ${n} present.` });
  else if ((n - (state.multiplicity - 1)) % 2 !== 0)
    issues.push({ code: 'PARITY_MISMATCH', message: `${n} electrons cannot have multiplicity ${state.multiplicity} (parity mismatch).` });
  return issues;
}

/** Issues preventing a closed-shell RHF calculation. Never "fixes" the state. */
export function rhfIssues(doc: MoleculeDocument): ElectronIssue[] {
  if (doc.graph.atoms.length === 0) return [{ code: 'NO_ATOMS', message: 'Add atoms before calculating.' }];
  const { nuclearCharge, electrons } = electronSummary(doc);
  const issues = electronStateIssues(nuclearCharge, doc.electronicState);
  if (issues.length > 0) return issues;
  if (doc.electronicState.multiplicity !== 1)
    issues.push({ code: 'RHF_REQUIRES_SINGLET', message: 'Closed-shell RHF requires multiplicity 1. Open-shell methods are not supported yet.' });
  if (electrons % 2 !== 0)
    issues.push({ code: 'RHF_REQUIRES_EVEN_ELECTRONS', message: `RHF requires an even electron count; this state has ${electrons}. The charge or structure is not changed automatically.` });
  return issues;
}
