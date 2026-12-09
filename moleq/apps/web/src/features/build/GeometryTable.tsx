import { symbolOf } from '@moleq/chemistry-data';
import { cellCount, latticeAtomCount, latticesOf } from '@moleq/kernel';
import { useStore } from '../../app/store';

export function GeometryTable() {
  const doc = useStore((s) => s.doc);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const lattices = latticesOf(doc);
  if (!doc.graph.atoms.length) {
    return lattices.length
      ? <div className="table-wrap"><LatticeTable /><p className="muted" style={{ margin: 8, fontSize: 'var(--text-xs)' }}>No molecule atoms. Lattice atoms are generated from each lattice's cell, atoms and included cells; select a lattice to edit it.</p></div>
      : <div className="empty">No atoms yet. Insert <strong>Ethene</strong> from the library to start.</div>;
  }
  return (
    <div className="table-wrap">
      {lattices.length > 0 && <LatticeTable />}
      <table className="data" data-testid="geometry-table">
        <thead><tr><th>#</th><th>ID</th><th>Element</th><th className="num">x (Å)</th><th className="num">y (Å)</th><th className="num">z (Å)</th><th>Origin</th></tr></thead>
        <tbody>
          {doc.graph.atoms.map((a, i) => {
            const p = doc.conformer.cartPosByAtomId[a.id]!;
            return (
              <tr key={a.id} aria-selected={selection.includes(a.id)} onClick={(e) => select(a.id, e.shiftKey || e.metaKey)} style={{ cursor: 'pointer' }}>
                <td className="muted">{i}</td><td className="mono">{a.id}</td><td>{symbolOf(a.atomicNumber)}</td>
                {p.map((v, k) => <td key={k} className="num mono">{v.toFixed(6)}</td>)}
                <td className="muted">{a.provenance.origin}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One row per lattice: the source of truth is its cell, atoms and cells, so atoms are counted, not listed. */
function LatticeTable() {
  const doc = useStore((s) => s.doc);
  const sel = useStore((s) => s.latticeSelection);
  const selectLattice = useStore((s) => s.selectLattice);
  return (
    <table className="data" data-testid="lattice-table">
      <thead><tr><th>Lattice</th><th>Name</th><th className="num">Cells</th><th className="num">Atoms</th><th className="num">Origin x (Å)</th><th className="num">y (Å)</th><th className="num">z (Å)</th><th>Template</th></tr></thead>
      <tbody>
        {latticesOf(doc).map((l) => (
          <tr key={l.id} aria-selected={sel?.latticeId === l.id} onClick={() => selectLattice(l.id)} style={{ cursor: 'pointer' }}>
            <td className="mono">{l.id}</td><td>{l.name}</td>
            <td className="num mono">{cellCount(l.cells).toLocaleString('en-US')}</td><td className="num mono">{latticeAtomCount(l).toLocaleString('en-US')}</td>
            {l.origin.map((v, k) => <td key={k} className="num mono">{v.toFixed(6)}</td>)}
            <td className="muted">{l.template.id} · {l.template.generator}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function HistoryPanel() {
  const history = useStore((s) => s.history);
  const log = useStore((s) => s.log);
  return (
    <div className="table-wrap" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
      <div>
        <table className="data" data-testid="history-table">
          <thead><tr><th>Edit history (undoable)</th></tr></thead>
          <tbody>
            {history.past.length === 0 && <tr><td className="muted">No edits yet.</td></tr>}
            {history.past.map((e, i) => <tr key={i}><td>{i + 1}. {e.label}</td></tr>)}
            {history.future.map((e, i) => <tr key={`f${i}`}><td className="muted">↷ {e.label} (redo)</td></tr>)}
          </tbody>
        </table>
      </div>
      <div style={{ borderLeft: '1px solid var(--color-border-subtle)' }}>
        <table className="data">
          <thead><tr><th>Time</th><th>Event log</th></tr></thead>
          <tbody>
            {log.length === 0 && <tr><td className="muted" colSpan={2}>No events.</td></tr>}
            {[...log].reverse().map((l, i) => <tr key={i}><td className="muted mono">{l.t}</td><td style={{ whiteSpace: 'normal', color: l.level === 'error' ? 'var(--color-error)' : l.level === 'warning' ? 'var(--color-warning)' : undefined }}>{l.text}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
