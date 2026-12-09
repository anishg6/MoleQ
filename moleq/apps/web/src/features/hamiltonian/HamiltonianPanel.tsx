import { summarize } from '../../app/activeSpace';
import { fmt, fmtSci } from '../../app/format';
import { api, useStore, workflowStatus } from '../../app/store';
import { Callout, NumberField, Section } from '../../ui/controls';

export function HamiltonianPanel() {
  const s = useStore();
  const wf = workflowStatus(s);
  const scf = wf.scf;
  const ham = wf.ham;
  const running = s.hamJob && ['queued', 'running', 'cancelling'].includes(s.hamJob.job.status);
  const sum = scf ? summarize(scf, s.roles) : null;
  const reason = !scf ? 'Calculate orbitals first.' : wf.scfStale ? 'The SCF result is stale for the current structure; recalculate orbitals.'
    : s.apiStatus !== 'ok' ? 'Compute service is offline.' : sum!.issues[0] ?? (running ? 'Generation in progress.' : null);
  return (
    <div data-testid="hamiltonian-panel">
      <Section title="Generate">
        <div className="stack">
          <dl className="kv">
            <dt>SCF reference</dt><dd>{scf ? `${scf.id.slice(4, 12)} · RHF/STO-3G` : '—'}</dd>
            <dt>Active space</dt><dd>{sum ? `${sum.label} · ${sum.nQubits} qubits` : '—'}</dd>
            <dt>Mapping</dt><dd>Jordan–Wigner</dd>
            <dt>Convention</dt><dd>moleq-hamiltonian-v1</dd>
          </dl>
          <NumberField label="Coefficient threshold (|c| ≤ t dropped after combining)" unit="Ha" value={s.threshold} min={0} max={1e-3} onCommit={s.setThreshold} testId="threshold" />
          {running ? (
            <>
              <Callout level="info">{s.hamJob!.job.status} — {s.hamJob!.job.stage}</Callout>
              <button className="btn danger" onClick={() => void s.cancelJob('ham')}>Cancel</button>
            </>
          ) : (
            <>
              <button className="btn primary block" disabled={!!reason} onClick={() => void s.runHamiltonian()} data-testid="run-hamiltonian">Generate Hamiltonian</button>
              {reason && <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{reason}</span>}
            </>
          )}
        </div>
      </Section>

      {ham && (
        <Section title="Hamiltonian" aside={wf.hamStale ? <span className="badge warning" data-testid="ham-stale">stale</span> : <span className={`badge ${ham.diagnostics.validation === 'passed' ? 'success' : 'warning'}`} data-testid="ham-validation">validation {ham.diagnostics.validation}</span>} testId="ham-summary">
          <div className="stack">
            {wf.hamStale && <Callout level="warning"><span><strong>Stale:</strong> generated from an SCF result that no longer matches the current structure or selection.</span></Callout>}
            <dl className="kv">
              <dt>Active space</dt><dd>{ham.activeSpace.label} · Nα={ham.activeSpace.activeAlphaElectrons}, Nβ={ham.activeSpace.activeBetaElectrons}</dd>
              <dt>Spin orbitals / qubits</dt><dd>{ham.nSpinOrbitals} / {ham.nQubits}</dd>
              <dt>Ordering</dt><dd>interleaved α/β</dd>
              <dt>E_core (constant)</dt><dd>{fmt(ham.constantEnergy, 10)} Ha</dd>
              <dt>Fermionic terms</dt><dd data-testid="fermionic-count">{ham.fermionic.termCount}</dd>
              <dt>Pauli terms</dt><dd data-testid="pauli-count">{ham.pauli.termCount}</dd>
              <dt>Pauli identity coef.</dt><dd>{fmt(ham.pauli.identityCoefficient, 10)} Ha</dd>
              <dt>Threshold / dropped</dt><dd>{fmtSci(ham.coefficientThreshold, 0)} · {ham.pauli.droppedCount} (L1 {fmtSci(ham.pauli.droppedCoefficientL1)})</dd>
            </dl>
            <h3>Validation (independent checks)</h3>
            <dl className="kv" data-testid="ham-diagnostics">
              <dt>CASCI energy (PySCF)</dt><dd data-testid="casci-energy">{fmt(ham.diagnostics.casciEnergy, 10)} Ha</dd>
              <dt>Lowest eigenvalue, (Nα,Nβ) sector</dt><dd>{fmt(ham.diagnostics.sectorGroundEnergy, 10)} Ha</dd>
              <dt>Difference</dt><dd>{ham.diagnostics.sectorGroundEnergy !== null ? fmtSci(ham.diagnostics.sectorGroundEnergy - ham.diagnostics.casciEnergy) : '—'} Ha</dd>
              <dt>⟨Φ_RHF|H|Φ_RHF⟩ − E(RHF)</dt><dd>{fmtSci(ham.diagnostics.referenceDeterminantEnergy - ham.diagnostics.scfTotalEnergy)} Ha</dd>
              <dt>Fermionic vs JW matrix</dt><dd>{fmtSci(ham.diagnostics.fermionPauliMatrixResidual)}</dd>
              <dt>Hermiticity residual</dt><dd>{fmtSci(ham.diagnostics.hermiticityResidual)}</dd>
            </dl>
            {ham.diagnostics.notes.map((n) => <p key={n} className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>{n}</p>)}
            <h3>Export</h3>
            <div className="row wrap">
              <a className="btn primary" href={api.exportUrl(ham.id, 'json')} download data-testid="export-json">Hamiltonian JSON</a>
              <a className="btn" href={api.exportUrl(ham.id, 'fermionic-csv')} download data-testid="export-fermionic-csv">Fermionic CSV</a>
              <a className="btn" href={api.exportUrl(ham.id, 'pauli-csv')} download data-testid="export-pauli-csv">Pauli CSV</a>
            </div>
            <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>JSON is authoritative: conventions, snapshot, MO provenance, integrals, both operators and diagnostics. CSV files contain terms only. The constant is included once in the identity term; do not add it again. Reconstruct with <span className="mono">scripts/reconstruct_energy.py</span>.</p>
            <dl className="kv"><dt>Engine</dt><dd>{ham.provenance.engine} · PySCF {ham.provenance.engineVersion}</dd><dt>Input hash</dt><dd title={ham.inputHash}>{ham.inputHash.slice(0, 12)}…</dd></dl>
          </div>
        </Section>
      )}
      {s.hamOrder.length > 1 && (
        <Section title="Hamiltonian history">
          <ul className="diag-list">
            {[...s.hamOrder].reverse().map((id) => {
              const h = s.hamResults[id]!;
              return (
                <li key={id}><button className="btn ghost sm" onClick={() => s.selectHam(id)} style={{ fontWeight: id === s.currentHamId ? 650 : 400 }}>{h.activeSpace.label} · {h.nQubits} q · {h.pauli.termCount} terms</button>
                  {h.scfResultId !== s.currentScfId && <span className="badge warning">stale</span>}</li>
              );
            })}
          </ul>
        </Section>
      )}
    </div>
  );
}
