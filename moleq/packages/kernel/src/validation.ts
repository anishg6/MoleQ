/** Structure diagnostics. Errors block computation; warnings never auto-correct the structure. */
import { distance } from './geometry.js';
import { bondOrderValue, type AtomId, type MoleculeDocument } from './model.js';

/** Element facts the kernel needs, injected by the caller (chemistry-data package). */
export interface ElementFacts {
  readonly atomicNumber: number;
  readonly symbol: string;
  /** Å, single-bond covalent radius. */
  readonly covalentRadius: number;
  /** Typical neutral valence used only for warnings. */
  readonly typicalValence: number;
  /**
   * Bond-order sums that raise no valence diagnostic, keyed by formal charge ("-1", "0", "1"); supplied by the
   * caller from a vetted source (chemistry-data: RDKit valence lists, isoelectronic rule for charged atoms).
   * Without it, a neutral atom is compared with typicalValence and a charged atom is not checked.
   */
  readonly allowedValences?: Readonly<Record<string, readonly number[]>>;
}
export type ElementTable = ReadonlyMap<number, ElementFacts>;

export type Severity = 'error' | 'warning' | 'info';
export interface Diagnostic {
  readonly severity: Severity;
  readonly code: string;
  readonly message: string;
  readonly atomIds?: readonly AtomId[];
}

/** Below this inter-nuclear distance (Å) a structure is not computable. */
export const MIN_NUCLEAR_SEPARATION = 0.4;
/** Close-contact warning as a fraction of summed covalent radii for non-bonded pairs. */
export const CLOSE_CONTACT_FRACTION = 0.75;
/** Stretched-bond warning as a multiple of summed covalent radii. */
export const STRETCHED_BOND_FACTOR = 1.5;

export function validateDocument(doc: MoleculeDocument, elements: ElementTable): Diagnostic[] {
  const out: Diagnostic[] = [];
  const atomIds = new Set<string>();
  for (const a of doc.graph.atoms) {
    if (atomIds.has(a.id)) out.push({ severity: 'error', code: 'DUPLICATE_ATOM_ID', message: `Duplicate atom ID ${a.id}.`, atomIds: [a.id] });
    atomIds.add(a.id);
    if (!elements.has(a.atomicNumber))
      out.push({ severity: 'error', code: 'UNSUPPORTED_ELEMENT', message: `Atomic number ${a.atomicNumber} is not supported in this build.`, atomIds: [a.id] });
    const p = doc.conformer.cartPosByAtomId[a.id];
    if (!p) out.push({ severity: 'error', code: 'MISSING_POSITION', message: `Atom ${a.id} has no position.`, atomIds: [a.id] });
    else if (!p.every(Number.isFinite)) out.push({ severity: 'error', code: 'NONFINITE_POSITION', message: `Atom ${a.id} has a non-finite coordinate.`, atomIds: [a.id] });
  }
  for (const id of Object.keys(doc.conformer.cartPosByAtomId))
    if (!atomIds.has(id)) out.push({ severity: 'error', code: 'ORPHAN_POSITION', message: `Position for unknown atom ${id}.` });

  const bondIds = new Set<string>();
  const pairs = new Set<string>();
  const valence = new Map<string, number>();
  for (const b of doc.graph.bonds) {
    if (bondIds.has(b.id)) out.push({ severity: 'error', code: 'DUPLICATE_BOND_ID', message: `Duplicate bond ID ${b.id}.` });
    bondIds.add(b.id);
    if (!atomIds.has(b.atomA) || !atomIds.has(b.atomB)) {
      out.push({ severity: 'error', code: 'DANGLING_BOND', message: `Bond ${b.id} references a missing atom.` });
      continue;
    }
    if (b.atomA === b.atomB) {
      out.push({ severity: 'error', code: 'SELF_BOND', message: `Bond ${b.id} connects an atom to itself.`, atomIds: [b.atomA] });
      continue;
    }
    const key = b.atomA < b.atomB ? `${b.atomA}|${b.atomB}` : `${b.atomB}|${b.atomA}`;
    if (pairs.has(key)) out.push({ severity: 'error', code: 'DUPLICATE_BOND', message: `More than one bond between ${b.atomA} and ${b.atomB}.`, atomIds: [b.atomA, b.atomB] });
    pairs.add(key);
    const v = bondOrderValue(b.order);
    valence.set(b.atomA, (valence.get(b.atomA) ?? 0) + v);
    valence.set(b.atomB, (valence.get(b.atomB) ?? 0) + v);
  }
  if (out.some((d) => d.severity === 'error')) return out;

  // Geometry diagnostics (O(n²), fine for MVP sizes; profile before optimizing).
  const atoms = doc.graph.atoms;
  for (let i = 0; i < atoms.length; i++) {
    for (let j = i + 1; j < atoms.length; j++) {
      const ai = atoms[i]!, aj = atoms[j]!;
      const d = distance(doc.conformer.cartPosByAtomId[ai.id]!, doc.conformer.cartPosByAtomId[aj.id]!);
      const rsum = (elements.get(ai.atomicNumber)?.covalentRadius ?? 0.7) + (elements.get(aj.atomicNumber)?.covalentRadius ?? 0.7);
      const key = ai.id < aj.id ? `${ai.id}|${aj.id}` : `${aj.id}|${ai.id}`;
      if (d < MIN_NUCLEAR_SEPARATION) {
        out.push({ severity: 'error', code: 'OVERLAPPING_NUCLEI', message: `Atoms ${ai.id} and ${aj.id} are ${d.toFixed(3)} Å apart (minimum ${MIN_NUCLEAR_SEPARATION} Å).`, atomIds: [ai.id, aj.id] });
      } else if (pairs.has(key)) {
        if (d > STRETCHED_BOND_FACTOR * rsum)
          out.push({ severity: 'warning', code: 'STRETCHED_BOND', message: `Bond ${ai.id}–${aj.id} is ${d.toFixed(3)} Å, much longer than typical. RHF may be unreliable for stretched bonds.`, atomIds: [ai.id, aj.id] });
      } else if (d < CLOSE_CONTACT_FRACTION * rsum) {
        out.push({ severity: 'warning', code: 'CLOSE_CONTACT', message: `Non-bonded atoms ${ai.id} and ${aj.id} are only ${d.toFixed(3)} Å apart.`, atomIds: [ai.id, aj.id] });
      }
    }
  }
  for (const a of atoms) {
    const facts = elements.get(a.atomicNumber);
    if (!facts) continue;
    const q = a.formalCharge ?? 0;
    const v = valence.get(a.id) ?? 0;
    const allowed = allowedValences(facts, q);
    const who = `${facts.symbol} ${a.id}${q ? ` (formal charge ${formatCharge(q)})` : ''}`;
    if (!allowed) {
      out.push({ severity: 'info', code: 'UNCHECKED_VALENCE', message: `${who}: no valence data for this formal charge; its bond-order sum ${v} is not checked.`, atomIds: [a.id] });
      continue;
    }
    if (allowed.some((x) => Math.abs(x - v) < 1e-9)) continue;
    const list = allowed.join(', ');
    if (v > Math.max(...allowed) + 1e-9)
      out.push({ severity: 'warning', code: 'HIGH_VALENCE', message: `${who} has bond-order sum ${v} (usual ${list}).`, atomIds: [a.id] });
    else
      out.push({ severity: 'info', code: 'OPEN_VALENCE', message: `${who} has bond-order sum ${v} (usual ${list}); hydrogens may be missing.`, atomIds: [a.id] });
  }
  return out;
}

/** Usual bond-order sums for an element at a formal charge, or null when the element facts do not cover that charge. */
export function allowedValences(facts: ElementFacts, formalCharge: number): readonly number[] | null {
  if (facts.allowedValences) {
    const list = facts.allowedValences[String(formalCharge)];
    return list && list.length ? list : null;
  }
  return formalCharge === 0 ? [facts.typicalValence] : null;
}

/** "+1" / "−2" style formal charge text (U+2212 minus). */
export function formatCharge(q: number): string {
  return q > 0 ? `+${q}` : q < 0 ? `−${-q}` : '0';
}

/** Connected components derived from the graph (never stored). */
export function connectedComponents(doc: MoleculeDocument): AtomId[][] {
  const adj = new Map<string, string[]>();
  for (const a of doc.graph.atoms) adj.set(a.id, []);
  for (const b of doc.graph.bonds) {
    adj.get(b.atomA)?.push(b.atomB);
    adj.get(b.atomB)?.push(b.atomA);
  }
  const seen = new Set<string>();
  const comps: AtomId[][] = [];
  for (const a of doc.graph.atoms) {
    if (seen.has(a.id)) continue;
    const comp: string[] = [];
    const stack = [a.id];
    seen.add(a.id);
    while (stack.length) {
      const x = stack.pop()!;
      comp.push(x);
      for (const y of adj.get(x) ?? []) if (!seen.has(y)) { seen.add(y); stack.push(y); }
    }
    comps.push(comp);
  }
  return comps;
}

/** Hill-order formula (C, H first, then alphabetical). */
export function hillFormula(doc: MoleculeDocument, elements: ElementTable): string {
  const counts = new Map<string, number>();
  for (const a of doc.graph.atoms) {
    const sym = elements.get(a.atomicNumber)?.symbol ?? `Z${a.atomicNumber}`;
    counts.set(sym, (counts.get(sym) ?? 0) + 1);
  }
  const fmt = (s: string) => `${s}${counts.get(s)! > 1 ? counts.get(s) : ''}`;
  const parts: string[] = [];
  const hasC = counts.has('C');
  if (hasC) { parts.push(fmt('C')); if (counts.has('H')) parts.push(fmt('H')); }
  const rest = [...counts.keys()].filter((s) => !(hasC && (s === 'C' || s === 'H'))).sort();
  for (const s of rest) parts.push(fmt(s));
  return parts.join('');
}
