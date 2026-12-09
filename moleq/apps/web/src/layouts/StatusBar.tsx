import { documentLatticeAtomCount, electronSummary, hillFormula, latticesOf, rhfIssues, validateDocument } from '@moleq/kernel';
import { ELEMENT_TABLE } from '@moleq/chemistry-data';
import { useMemo } from 'react';
import { useStore, workflowStatus } from '../app/store';
import { computeElementsMessage, latticeComputeMessage } from '../app/computeSupport';

/** Automatic orbitals while building: calculating, current (with the orbital-type summary), blocked or failed. */
function OrbitalStatus() {
  const s = useStore();
  const wf = workflowStatus(s);
  const a = s.autoScf;
  const h = wf.scf && !wf.scfStale && s.heatmap?.scfId === wf.scf.id ? s.heatmap : null;
  let dot = '', text: string, title = a.message ?? '';
  if (s.scfJob?.auto && ['queued', 'running', 'cancelling'].includes(s.scfJob.job.status)) { dot = 'run'; text = 'calculating (RHF/STO-3G)…'; }
  else if (a.status === 'waiting') { dot = 'run'; text = 'calculating…'; }
  else if (wf.scf && !wf.scfStale) {
    dot = 'ok';
    const c = h?.data?.counts;
    text = h?.loading ? 'computing heatmap…' : c ? `${c.sigma} σ · ${c.pi} π${c['lone-pair'] ? ` · ${c['lone-pair']} n` : ''}` : 'current';
    title = 'Orbitals are current for this geometry (RHF/STO-3G).';
  } else if (a.status === 'blocked' || (a.status === 'idle' && a.message)) { dot = 'warn'; text = 'not calculated'; }
  else if (a.status === 'failed') { dot = 'err'; text = 'failed'; }
  else if (!s.autoOrbitals) { text = wf.scfStale ? 'stale · auto off' : 'auto off'; title = 'Automatic calculation is off (Orbitals step).'; }
  else return null;
  return <span className="item" title={title} data-testid="orbital-status">{dot && <span className={`dot ${dot}`} />}orbitals <span className="val">{text}</span></span>;
}

export function StatusBar() {
  const s = useStore();
  const doc = s.doc;
  const diags = useMemo(() => validateDocument(doc, ELEMENT_TABLE), [doc]);
  const es = electronSummary(doc);
  const rhf = [latticeComputeMessage(doc), computeElementsMessage(doc, s.caps), ...rhfIssues(doc).map((i) => i.message)].filter((m): m is string => !!m);
  const wf = workflowStatus(s);
  const lattices = latticesOf(doc);
  const warn = diags.filter((d) => d.severity !== 'info').length;
  const running = [s.scfJob, s.hamJob].find((j) => j && ['queued', 'running', 'cancelling'].includes(j.job.status));
  const next = s.workspace === 'build' ? 'orbitals' : s.workspace === 'orbitals' ? 'hamiltonian' : null;
  return (
    <footer className="statusbar" data-testid="statusbar">
      <span className="item"><span className="val" data-testid="status-formula">{doc.graph.atoms.length ? hillFormula(doc, ELEMENT_TABLE) : '—'}</span> · {doc.graph.atoms.length} atoms</span>
      {lattices.length > 0 && (
        <span className="item" title="Crystal lattices in the project (design only; atoms are generated from each cell and its included cells)" data-testid="status-lattices">
          <span className="val">{lattices.length}</span> lattice{lattices.length === 1 ? '' : 's'} · {documentLatticeAtomCount(doc).toLocaleString('en-US')} atoms
        </span>
      )}
      <span className="item">charge <span className="val">{doc.electronicState.charge}</span></span>
      <span className="item">mult. <span className="val">{doc.electronicState.multiplicity}</span></span>
      <span className="item">e⁻ <span className="val">{es.electrons}</span></span>
      <span className="item">units <span className="val">Å · Ha</span></span>
      <span className="item" title={diags.map((d) => d.message).join('\n')}><span className={`dot ${warn ? 'warn' : 'ok'}`} />{warn} warning{warn === 1 ? '' : 's'}</span>
      <span className="item" title={rhf.join('\n')}>RHF <span className="val">{rhf.length ? 'blocked' : 'ready'}</span></span>
      {wf.scfStale && <span className="item" style={{ color: 'var(--color-warning)' }} title={wf.lattices ? 'Calculations treat isolated molecules; results do not describe a project with lattices.' : undefined}><span className="dot warn" />results stale</span>}
      <span className="spacer" style={{ flex: 1 }} />
      <OrbitalStatus />
      {running && !running.auto && <span className="item"><span className="dot run" />{running.job.operation} · {running.job.status} · {running.job.stage}</span>}
      <span className="item" title={s.health ? `PySCF ${s.health.engines.pyscf}, RDKit ${s.health.engines.rdkit}` : 'Compute service status'} data-testid="api-status">
        <span className={`dot ${s.apiStatus === 'ok' ? 'ok' : s.apiStatus === 'down' ? 'err' : ''}`} />
        compute {s.apiStatus === 'ok' ? 'online' : s.apiStatus === 'down' ? 'offline' : '…'}
      </span>
      {next && <button className="btn sm primary" onClick={() => s.setWorkspace(next)} data-testid="next-step">Next: {next === 'orbitals' ? 'Orbitals' : 'Hamiltonian'} →</button>}
    </footer>
  );
}
