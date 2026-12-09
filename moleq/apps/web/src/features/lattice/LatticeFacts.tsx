/** Read-only facts about a lattice: cell parameters, atoms per cell, where the numbers come from. */
import { parametersOf, cellFormula } from '@moleq/lattice';
import type { LatticeSite, Vec3 } from '@moleq/kernel';

const AXES = ['a₁', 'a₂', 'a₃'] as const;
const f3 = (x: number) => x.toFixed(3);
const f2 = (x: number) => x.toFixed(2);

/** Lengths and angles of the cell along its periodic axes; a non-periodic axis is named as such. */
export function CellFacts({ cell, periodic, sites }: { cell: readonly [Vec3, Vec3, Vec3]; periodic: readonly [boolean, boolean, boolean]; sites: readonly LatticeSite[] }) {
  const p = parametersOf(cell);
  const len = [p.a, p.b, p.c];
  // Angle between axes i and j: γ (a₁,a₂), β (a₁,a₃), α (a₂,a₃).
  const angle = (i: number, j: number) => (i + j === 1 ? p.gamma : i + j === 2 ? p.beta : p.alpha);
  const axes = [0, 1, 2].filter((i) => periodic[i]);
  const pairs = axes.flatMap((i, n) => axes.slice(n + 1).map((j) => [i, j] as const));
  const dims = axes.length;
  return (
    <dl className="kv" data-testid="lattice-cell-facts">
      <dt>Atoms per cell</dt><dd data-testid="lattice-sites">{sites.length} · {cellFormula(sites)}</dd>
      <dt>Periodic in</dt><dd>{dims === 0 ? 'none' : `${dims}D (${axes.map((i) => AXES[i]).join(', ')})`}</dd>
      {axes.map((i) => <Fact key={i} k={`|${AXES[i]}|`} v={`${f3(len[i]!)} Å`} />)}
      {pairs.map(([i, j]) => <Fact key={`${i}${j}`} k={`∠(${AXES[i]}, ${AXES[j]})`} v={`${f2(angle(i, j))}°`} />)}
      {[0, 1, 2].filter((i) => !periodic[i]).map((i) => <Fact key={`n${i}`} k={`${AXES[i]} (not repeated)`} v={`${f3(len[i]!)} Å`} />)}
    </dl>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return <><dt>{k}</dt><dd>{v}</dd></>;
}

/** Measured data or free design choices, the source and its terms. */
export function SourceFacts({ values, source, license, testId }: { values: 'material' | 'design' | null; source: string | undefined; license: string | undefined; testId: string }) {
  return (
    <div className="stack" style={{ gap: 4 }} data-testid={testId}>
      {values && (
        <span>
          <span className={`badge ${values === 'material' ? 'success' : 'info'}`} data-testid={`${testId}-values`}>{values === 'material' ? 'Measured structure' : 'Design values'}</span>{' '}
          <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
            {values === 'material' ? 'Cell and atom positions from the cited crystal structure.' : 'Parameters are your choices (or textbook defaults), not data about a real material.'}
          </span>
        </span>
      )}
      {source && <span className="lattice-source"><strong>Source:</strong> {source}</span>}
      {license && <span className="lattice-source"><strong>Terms:</strong> {license}</span>}
    </div>
  );
}

export function InfoLines({ info, testId }: { info: readonly string[]; testId: string }) {
  if (!info.length) return null;
  return <ul className="lattice-info" data-testid={testId}>{info.map((x, n) => <li key={n}>{x}</li>)}</ul>;
}
