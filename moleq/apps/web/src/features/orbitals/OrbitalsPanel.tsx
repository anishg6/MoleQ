import { useMemo } from 'react';
import { electronSummary, hillFormula, rhfIssues, validateDocument } from '@moleq/kernel';
import { ELEMENT_TABLE, symbolOf } from '@moleq/chemistry-data';
import type { CanonicalComposition, LocalizedOrbitalType } from '@moleq/compute-spec';
import { summarize } from '../../app/activeSpace';
import { computeElementsMessage, latticeComputeMessage } from '../../app/computeSupport';
import { fmt, fmtEnergy, fmtSci } from '../../app/format';
import { useStore, workflowStatus, type OrbitalMode } from '../../app/store';
import { Callout, NumberField, Section, Segmented } from '../../ui/controls';
import { CUTOFF_LEVELS, HEAT_CHANNELS, formatPower, probabilityAt, type HeatmapData } from './heatmapData';
import { CanonicalType, RampBar, TypeChip } from './OrbitalTypes';

export function OrbitalsPanel() {
  const s = useStore();
  const wf = workflowStatus(s);
  const doc = s.doc;
  const issues = rhfIssues(doc);
  const structErrors = validateDocument(doc, ELEMENT_TABLE).filter((d) => d.severity === 'error');
  const running = s.scfJob && ['queued', 'running', 'cancelling'].includes(s.scfJob.job.status);
  const reason = s.apiStatus !== 'ok' ? 'Compute service is offline. Start it with "pnpm dev".'
    : latticeComputeMessage(doc) ?? computeElementsMessage(doc, s.caps) ?? issues[0]?.message ?? structErrors[0]?.message ?? (running ? 'A calculation is already running.' : null);
  const scf = wf.scf;
  const ev = s.caps?.constants.hartreeToEv ?? null;
  return (
    <div data-testid="orbitals-panel">
      <Section title="Calculation">
        <div className="stack">
          <dl className="kv">
            <dt>Structure</dt><dd>{doc.graph.atoms.length ? hillFormula(doc, ELEMENT_TABLE) : '—'} · {doc.graph.atoms.length} nuclei</dd>
            <dt>Charge / multiplicity</dt><dd>{doc.electronicState.charge} / {doc.electronicState.multiplicity}</dd>
            <dt>Electrons</dt><dd>{electronSummary(doc).electrons}</dd>
            <dt>Reference</dt><dd>RHF (closed shell)</dd>
          </dl>
          <label className="field">Basis
            <select className="select" value="sto-3g" aria-label="Basis set" disabled><option value="sto-3g">STO-3G (validated)</option></select>
          </label>
          <div className="row">
            <NumberField label="SCF tolerance" unit="Ha" value={s.scfMethod.scfTolerance} min={1e-12} max={1e-5} onCommit={(v) => s.setScfMethod({ scfTolerance: v })} />
            <NumberField label="Max cycles" value={s.scfMethod.maxCycles} integer min={1} max={500} onCommit={(v) => s.setScfMethod({ maxCycles: v })} />
          </div>
          {running ? (
            <div className="stack" data-testid="scf-running">
              <Callout level="info"><span><span className="dot run" /> {s.scfJob!.auto ? 'Automatic calculation: ' : ''}{s.scfJob!.job.status} — {s.scfJob!.job.stage}. {s.scfJob!.auto
                ? 'A newer edit replaces it with a calculation for the new geometry.'
                : 'You can keep editing; a result for an older geometry will be marked stale.'}</span></Callout>
              <button className="btn danger" onClick={() => void s.cancelJob('scf')} disabled={s.scfJob!.job.status === 'cancelling'} data-testid="cancel-scf">{s.scfJob!.job.status === 'cancelling' ? 'Cancelling…' : 'Cancel calculation'}</button>
            </div>
          ) : (
            <>
              <button className="btn primary block" disabled={!!reason} onClick={() => void s.runScf()} data-testid="run-scf">Calculate orbitals</button>
              {reason && <span className="muted" style={{ fontSize: 'var(--text-xs)' }} data-testid="scf-disabled-reason">{reason}</span>}
            </>
          )}
          <label className="check" title="Run RHF/STO-3G on the local compute service after each edit, so the orbitals are ready when you open this step (they are drawn here, not while you build)">
            <input type="checkbox" checked={s.autoOrbitals} onChange={(e) => s.setAutoOrbitals(e.target.checked)} data-testid="auto-orbitals" /> Calculate orbitals automatically while building
          </label>
          {s.autoOrbitals && s.autoScf.message && s.autoScf.status !== 'running' && (
            <span className="muted" style={{ fontSize: 'var(--text-xs)' }} data-testid="auto-status">{s.autoScf.message}</span>
          )}
        </div>
      </Section>

      {scf ? (
        <Section title="SCF result" aside={wf.scfStale ? <span className="badge warning" data-testid="scf-stale">stale</span> : <span className="badge success">current · converged</span>} testId="scf-summary">
          <div className="stack">
            {wf.scfStale && <Callout level="warning" testId="stale-callout"><span><strong>Stale:</strong> {wf.lattices
              ? 'the project now holds crystal lattices, and calculations treat isolated molecules only. Values below describe the molecule as calculated, without the lattices.'
              : 'the structure or electronic state changed after this calculation. Values below describe the earlier snapshot. Recalculate to continue.'}</span></Callout>}
            <dl className="kv">
              <dt>E(RHF) total</dt><dd data-testid="scf-energy">{fmt(scf.energies.total, 10)} Ha</dd>
              <dt>Electronic</dt><dd>{fmt(scf.energies.electronic, 10)} Ha</dd>
              <dt>Nuclear repulsion</dt><dd>{fmt(scf.energies.nuclearRepulsion, 10)} Ha</dd>
              <dt>HOMO / LUMO</dt><dd>{fmtEnergy(scf.orbitals[scf.homoIndex]!.energy, s.energyUnit, ev, 5)} / {scf.lumoIndex !== null ? fmtEnergy(scf.orbitals[scf.lumoIndex]!.energy, s.energyUnit, ev, 5) : '—'} {s.energyUnit}</dd>
              <dt>Converged</dt><dd>yes · {scf.iterations ?? '?'} cycles · tol {fmtSci(scf.method.scfTolerance, 0)}</dd>
              <dt>Basis</dt><dd>{scf.basis.name} · {scf.nAO} AO (spherical) · {scf.nMO} MO</dd>
              <dt>max |CᵀSC − I|</dt><dd>{fmtSci(scf.diagnostics.orthonormalityResidual)}</dd>
              <dt>Engine</dt><dd>PySCF {scf.provenance.engineVersion}</dd>
              <dt>Snapshot</dt><dd title={scf.snapshot.inputHash}>{scf.snapshot.inputHash.slice(0, 12)}…</dd>
            </dl>
            {scf.diagnostics.warnings.map((w) => <Callout key={w} level="warning">{w}</Callout>)}
            <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>RHF is a mean-field energy, not the exact correlated ground-state energy. Orbital energies are not excitation energies.</p>
          </div>
        </Section>
      ) : (
        <Section title="SCF result"><p className="muted" style={{ margin: 0 }}>No orbitals yet. Calculate orbitals for the current structure.</p></Section>
      )}

      {scf && !wf.scfStale && <ActiveSpaceSection />}
      {scf && !wf.scfStale && <OrbitalDisplaySection />}
      <HistorySection />
    </div>
  );
}

function ActiveSpaceSection() {
  const s = useStore();
  const scf = workflowStatus(s).scf!;
  const sum = summarize(scf, s.roles);
  const nOcc = scf.orbitals.filter((o) => o.occupation === 2).length;
  const nVirt = scf.nMO - nOcc;
  const max = s.caps?.limits.maxActiveOrbitals ?? 10;
  return (
    <Section title="Active space" aside={<span className="badge primary" data-testid="cas-label">{sum.label}</span>} testId="active-space">
      <div className="stack">
        <div className="row wrap" role="group" aria-label="Active-space presets">
          {[2, 4, 6, 8].map((n) => (
            <button key={n} className="btn sm" disabled={n / 2 > nOcc || n / 2 > nVirt || n > max} onClick={() => s.applyPreset(n)} data-testid={`preset-${n}`}>CAS({n},{n})</button>
          ))}
          <button className="btn sm" disabled={scf.nMO > max} onClick={() => s.applyPreset('full')} title={scf.nMO > max ? `Full space exceeds ${max} active orbitals` : undefined}>Full</button>
        </div>
        <dl className="kv">
          <dt>Active electrons / orbitals</dt><dd>{sum.nActiveElectrons} / {sum.nActive}</dd>
          <dt>Qubits (JW, no reductions)</dt><dd data-testid="qubit-count">{sum.nQubits}</dd>
          <dt>Frozen occupied</dt><dd>{sum.nFrozen}</dd>
          <dt>Excluded virtual</dt><dd>{sum.nExcluded}</dd>
          <dt>Selection</dt><dd>{s.presetLabel ?? '—'}</dd>
        </dl>
        {sum.nActive > max && <Callout level="error">More than {max} active orbitals exceeds the validated local limit.</Callout>}
        {sum.issues.map((i) => <Callout key={i} level="error">{i}</Callout>)}
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>Assign roles per orbital in the table below. Active orbitals are ordered by MO index; mode 2p = α, 2p+1 = β.</p>
        <button className="btn primary block" disabled={sum.issues.length > 0 || sum.nActive > max} onClick={() => s.setWorkspace('hamiltonian')} data-testid="to-hamiltonian">Continue to Hamiltonian →</button>
      </div>
    </Section>
  );
}

/**
 * What the 3D view shows for the current result (Orbitals and Hamiltonian steps; Build draws no orbitals): a
 * see-through heatmap of |ψ|² of the localized orbitals in one color per type, or one canonical orbital's |ψ|²
 * colored by the sign of ψ. Atoms are drawn as element labels at the nuclei meanwhile.
 */
function OrbitalDisplaySection() {
  const s = useStore();
  const scf = workflowStatus(s).scf!;
  const bonding = s.orbitalMode === 'bonding';
  const orb = scf.orbitals.find((o) => o.id === s.shownOrbitalId);
  return (
    <Section title="Orbital display" testId="orbital-display"
      aside={!bonding && orb ? <button className="btn sm ghost" onClick={() => void s.showOrbital(null)} data-testid="hide-orbital">Hide</button> : undefined}>
      <div className="stack">
        <Segmented<OrbitalMode> label="3D view" value={s.orbitalMode} onChange={s.setOrbitalMode} options={[
          { value: 'bonding', label: 'Bonding heatmap', title: 'Localized orbitals (σ and π bonds, lone pairs, cores), one color per type' },
          { value: 'canonical', label: 'Canonical MO', title: 'One canonical RHF orbital; red where ψ ≥ 0, blue where ψ < 0' },
        ]} />
        <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }} data-testid="orbital-view-help">
          {bonding
            ? 'Where the electrons of each kind of orbital are found: the color tells the type, the brightness the probability density |ψ|² (log scale, summed over the orbitals of that type). The localized orbitals are an exact rotation of the occupied RHF orbitals (same density and energy): one per bond, lone pair or core shell.'
            : 'Probability density |ψ|² of one canonical RHF orbital (log scale); red where ψ ≥ 0, blue where ψ < 0. The overall sign is arbitrary.'}
        </p>
        <CutoffControl />
        {bonding ? <HeatmapDetails /> : <CanonicalDetails />}
      </div>
    </Section>
  );
}

/** Smallest |ψ|² drawn, on the service's probability levels (so the probability inside the drawn region is known). */
function CutoffControl() {
  const cutoff = useStore((s) => s.heatCutoff);
  const setCutoff = useStore((s) => s.setHeatCutoff);
  const i = Math.max(0, CUTOFF_LEVELS.findIndex((l) => Math.abs(l - cutoff) < 1e-6));
  return (
    <label className="field">Draw where |ψ|² ≥ {formatPower(cutoff)} bohr⁻³
      <input type="range" min={0} max={CUTOFF_LEVELS.length - 1} step={1} value={i} onChange={(e) => setCutoff(CUTOFF_LEVELS[Number(e.target.value)]!)}
        aria-label="Smallest |ψ|² drawn" aria-valuetext={`${formatPower(cutoff)} bohr⁻³`} data-testid="heat-cutoff" />
    </label>
  );
}

function ErrorRetry({ message, testId }: { message: string; testId: string }) {
  const retry = useStore((s) => s.retryOrbitalDisplay);
  return (
    <Callout level="error" testId={testId}>
      <span>{message} <button className="btn sm" onClick={retry} data-testid={`${testId}-retry`}>Retry</button></span>
    </Callout>
  );
}

function atomNamer(s: ReturnType<typeof useStore.getState>) {
  const index = new Map(s.doc.graph.atoms.map((a, i) => [a.id, { i, z: a.atomicNumber }]));
  return (id: string) => { const a = index.get(id); return a ? `${symbolOf(a.z)}${a.i}` : id; };
}

const pct = (p: number | null) => (p === null ? '—' : `${(p * 100).toFixed(1)}%`);

/** Bonding heatmap: legend with type toggles, the probability drawn, the localized orbitals (hover highlights one), method. */
function HeatmapDetails() {
  const s = useStore();
  const scf = workflowStatus(s).scf!;
  const h = s.heatmap?.scfId === scf.id ? s.heatmap : null;
  const data = h?.data ?? null;
  if (h?.error) return <ErrorRetry message={h.error} testId="heatmap-error" />;
  if (!data) return <span className="muted" data-testid="heatmap-loading">Localizing the orbitals and evaluating |ψ|² on a grid…</span>;
  return (
    <>
      <TypeLegend data={data} />
      <DrawnProbability data={data} />
      <OrbitalList data={data} name={atomNamer(s)} />
      <HighlightInfo data={data} />
      <MethodNote data={data} />
      {data.diagnostics.warnings.map((w) => <Callout key={w} level="warning">{w}</Callout>)}
    </>
  );
}

const TYPE_NAMES: Record<LocalizedOrbitalType, string> = { sigma: 'σ bonds', pi: 'π bonds', 'lone-pair': 'lone pairs', core: 'core shells' };

function TypeLegend({ data }: { data: HeatmapData }) {
  const types = useStore((s) => s.heatTypes);
  const setType = useStore((s) => s.setHeatType);
  const cutoff = useStore((s) => s.heatCutoff);
  return (
    <div className="heat-legend" data-testid="bonding-legend" role="group" aria-label="Orbital types drawn">
      {HEAT_CHANNELS.map((t) => {
        const n = data.counts[t];
        return (
          <label key={t} className={`heat-legend-row${n ? '' : ' none'}`} title={n ? `Draw the ${TYPE_NAMES[t]}` : `No ${TYPE_NAMES[t]} in this molecule`}>
            <input type="checkbox" checked={types[t] && n > 0} disabled={n === 0} onChange={(e) => setType(t, e.target.checked)} data-testid={`heat-type-${t}`} />
            <TypeChip type={t} />
            <span>{TYPE_NAMES[t]}</span>
            <span className="mono muted">{n}</span>
            <RampBar name={t} />
          </label>
        );
      })}
      <span className="heat-scale muted">Dark to light: |ψ|² from {formatPower(cutoff)} to ≥ 1 bohr⁻³ (log scale)</span>
    </div>
  );
}

/** Share of the drawn orbitals' probability inside the drawn region (from the service's per-level probabilities). */
function DrawnProbability({ data }: { data: HeatmapData }) {
  const types = useStore((s) => s.heatTypes);
  const cutoff = useStore((s) => s.heatCutoff);
  const shown = data.channels.filter((c) => types[c.type] && c.count > 0);
  const total = shown.reduce((a, c) => a + c.integral, 0);
  const above = shown.reduce((a, c) => a + c.integral * (probabilityAt(data.levels, c.probabilityAbove, cutoff) ?? Number.NaN), 0);
  return (
    <span className="muted" style={{ fontSize: 'var(--text-xs)' }} data-testid="heat-drawn-probability">
      {shown.length ? `The colored region holds ${pct(Number.isFinite(above) && total > 0 ? above / total : null)} of the probability of the orbitals drawn.` : 'No orbital type is drawn.'}
    </span>
  );
}

/** The highlighted orbital (below the list, so hovering never shifts the list under the pointer). */
function HighlightInfo({ data }: { data: HeatmapData }) {
  const cutoff = useStore((s) => s.heatCutoff);
  const highlight = useStore((s) => s.highlightLmo);
  const hl = highlight ? data.orbitals.find((o) => o.id === highlight) : undefined;
  return (
    <span className="muted lmo-highlight-info" style={{ fontSize: 'var(--text-xs)' }} data-testid="highlight-info">
      {hl ? `${hl.label}: ${pct(probabilityAt(data.levels, hl.probabilityAbove, cutoff))} of its probability lies where its |ψ|² ≥ ${formatPower(cutoff)} bohr⁻³.`
        : 'Point at an orbital to draw it alone at full strength.'}
    </span>
  );
}

const TYPE_ORDER: Record<LocalizedOrbitalType, number> = { sigma: 0, pi: 1, 'lone-pair': 2, core: 3 };

function OrbitalList({ data, name }: { data: HeatmapData; name: (id: string) => string }) {
  const types = useStore((s) => s.heatTypes);
  const highlight = useStore((s) => s.highlightLmo);
  const setHighlight = useStore((s) => s.setHighlightLmo);
  const rows = useMemo(() => [...data.orbitals].sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.index - b.index), [data]);
  const c = data.counts;
  const parts = [`${c.sigma} σ`, `${c.pi} π`, c['lone-pair'] ? `${c['lone-pair']} lone pair${c['lone-pair'] > 1 ? 's' : ''}` : '', c.core ? `${c.core} core` : ''].filter(Boolean);
  return (
    <>
      <span data-testid="bonding-summary">{parts.join(' · ')} = {data.nOccupied} occupied orbitals</span>
      <ul className="lmo-list" data-testid="lmo-list" onMouseLeave={() => setHighlight(null)}>
        {rows.map((o) => (
          <li key={o.id} data-testid={`lmo-${o.index}`} tabIndex={0} aria-current={highlight === o.id}
            onMouseEnter={() => setHighlight(o.id)} onFocus={() => setHighlight(o.id)} onBlur={() => setHighlight(null)}
            className={types[o.type] ? undefined : 'hidden-type'} title={types[o.type] ? 'Highlight in the 3D view' : 'Highlight in the 3D view (its type is not drawn)'}>
            <TypeChip type={o.type} symbol={o.symbol} />
            <span className="lmo-label">{o.label}</span>
            <span className="mono muted">{o.centers.map(name).join('–')}</span>
            <span className="mono muted lmo-hybrids">{o.hybrids.map((x) => `${name(x.atomId)} ${x.label}`).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function MethodNote({ data }: { data: HeatmapData }) {
  const m = data.method;
  const d = data.diagnostics;
  const g = data.grid;
  const check = data.channels.filter((c) => c.count > 0).map((c) => `${c.symbol} ${c.integral.toFixed(2)}/${c.count}`).join(' · ');
  return (
    <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }} data-testid="bonding-method">
      {m.name} (exponent {m.exponent}; IAO reference basis {m.iaoReferenceBasis}; {m.reference}) from the occupied RHF orbitals, {m.implementation}.
      Rotation check: density change {fmtSci(d.densityResidual)}, orthonormality {fmtSci(d.orthonormalityResidual)}, localization gradient {fmtSci(d.localizationGradient)}.
      |ψ|² on a {g.spacing.toFixed(3)} Å grid{g.spacing > g.requestedSpacing + 1e-9 ? ` (coarsened from ${g.requestedSpacing} Å for this molecule size)` : ''},
      stored on a log scale from {formatPower(data.encoding.log10Min)} to {formatPower(data.encoding.log10Max)} bohr⁻³. Grid check, ∫|ψ|² per type against the
      number of orbitals: {check} (compact core shells are under-resolved on this grid).
    </p>
  );
}

/** One canonical orbital's |ψ|², colored by the sign of ψ. */
function CanonicalDetails() {
  const s = useStore();
  const scf = workflowStatus(s).scf!;
  const orb = scf.orbitals.find((o) => o.id === s.shownOrbitalId);
  const d = s.density?.orbitalId === s.shownOrbitalId ? s.density : null;
  const heat = s.heatmap?.scfId === scf.id ? s.heatmap.data : null;
  const comp = heat?.canonical.find((c) => c.orbitalId === s.shownOrbitalId);
  const data = d?.data ?? null;
  return (
    <>
      <div className="legend" data-testid="phase-legend">
        <span className="legend-item"><RampBar name="positive" /> ψ ≥ 0</span>
        <span className="legend-item"><RampBar name="negative" /> ψ &lt; 0</span>
        <span className="muted">(the overall sign is arbitrary)</span>
      </div>
      <CurrentOrbital comp={comp} />
      {orb && d?.loading && <span className="muted" data-testid="density-loading">Evaluating |ψ|² on a grid…</span>}
      {orb && d?.error && <ErrorRetry message={d.error} testId="density-error" />}
      {orb && data && (
        <span className="muted" style={{ fontSize: 'var(--text-xs)' }} data-testid="density-info">
          {pct(probabilityAt(data.levels, data.probabilityAbove, s.heatCutoff))} of this orbital&apos;s probability lies where |ψ|² ≥ {formatPower(s.heatCutoff)} bohr⁻³;
          ∫|ψ|² on the {data.grid.spacing.toFixed(3)} Å grid = {data.probabilityInBox.toFixed(3)}. From the stored MO coefficients.
        </span>
      )}
      {orb && data?.diagnostics.warnings.map((w) => <Callout key={w} level="warning">{w}</Callout>)}
    </>
  );
}

function CurrentOrbital({ comp }: { comp: CanonicalComposition | undefined }) {
  const s = useStore();
  const scf = workflowStatus(s).scf!;
  const orb = scf.orbitals.find((o) => o.id === s.shownOrbitalId);
  if (!orb) return <span className="muted" data-testid="orbital-display-empty">Choose <strong>Show</strong> on an orbital in the Orbital table (drawer below) to display it in 3D.</span>;
  return (
    <span className="row wrap" style={{ gap: 8 }}>
      <span data-testid="orbital-display-current">MO {orb.spatialIndex}{orb.spatialIndex === scf.homoIndex ? ' (HOMO)' : orb.spatialIndex === scf.lumoIndex ? ' (LUMO)' : ''} · ε = {fmt(orb.energy, 5)} Ha · occ {orb.occupation}</span>
      {comp && <span data-testid="orbital-display-type" title="Share of each localized orbital type in this orbital"><CanonicalType comp={comp} /></span>}
    </span>
  );
}

function HistorySection() {
  const s = useStore();
  const hash = workflowStatus(s).hash;
  if (s.scfOrder.length === 0) return null;
  return (
    <Section title="SCF history">
      <ul className="diag-list">
        {[...s.scfOrder].reverse().map((id) => {
          const r = s.scfResults[id]!;
          const stale = r.snapshot.inputHash !== hash;
          return (
            <li key={id} style={{ justifyContent: 'space-between' }}>
              <button className="btn ghost sm" aria-current={id === s.currentScfId} onClick={() => s.selectScf(id)} style={{ fontWeight: id === s.currentScfId ? 650 : 400 }}>
                <span className="mono">{id.slice(4, 12)}</span> · {r.energies.total.toFixed(6)} Ha
              </button>
              <span className={`badge ${stale ? 'warning' : 'success'}`}>{stale ? 'stale' : 'current'}</span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
