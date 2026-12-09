import { lazy, Suspense, useMemo, useState } from 'react';
import {
  angle, connectedComponents, dihedral, distance, electronSummary, formatCharge, hillFormula, neighbors, rhfIssues, validateDocument,
  type Vec3,
} from '@moleq/kernel';
import { ELEMENTS, ELEMENT_TABLE, symbolOf } from '@moleq/chemistry-data';
import { selectedBondSet, useStore } from '../../app/store';
import { computeElementsMessage, latticeComputeMessage } from '../../app/computeSupport';
import { deg } from '../../app/format';
import { NumberField, Section, Segmented } from '../../ui/controls';

/** The selected lattice's inspector loads with the lattice code (only when a lattice is selected). */
const LatticeInspector = lazy(() => import('../lattice/LatticeInspector'));

export function Inspector() {
  const lattice = useStore((s) => s.latticeSelection !== null);
  return (
    <div data-testid="inspector">
      {lattice
        ? <Suspense fallback={<p className="muted section" role="status">Loading lattice…</p>}><LatticeInspector /></Suspense>
        : <SelectionSection />}
      <StateSection />
      <DiagnosticsSection />
    </div>
  );
}

function StateSection() {
  const s = useStore();
  const doc = s.doc;
  const es = electronSummary(doc);
  const rhf = [latticeComputeMessage(doc), computeElementsMessage(doc, s.caps), ...rhfIssues(doc).map((i) => i.message)].filter((m): m is string => !!m);
  const formalSum = doc.graph.atoms.reduce((a, x) => a + (x.formalCharge ?? 0), 0);
  return (
    <Section title="Molecule & electronic state">
      <div className="stack">
        <label className="field">Name
          <input className="input" defaultValue={doc.name} key={doc.name} aria-label="Molecule name" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} onBlur={(e) => s.setRename(e.target.value)} />
        </label>
        <dl className="kv">
          <dt>Formula</dt><dd>{doc.graph.atoms.length ? hillFormula(doc, ELEMENT_TABLE) : '—'}</dd>
          <dt>Components</dt><dd>{connectedComponents(doc).length}</dd>
          <dt>Electrons (Σ Z − Q)</dt><dd data-testid="electron-count">{es.electrons}</dd>
          <dt>α / β</dt><dd>{es.alpha ?? '—'} / {es.beta ?? '—'}</dd>
        </dl>
        <div className="row">
          <NumberField label="Total charge" value={doc.electronicState.charge} integer min={-20} max={20} onCommit={(v) => s.setElectronicState(v, doc.electronicState.multiplicity)} testId="charge" />
          <NumberField label="Multiplicity 2S+1" value={doc.electronicState.multiplicity} integer min={1} max={20} onCommit={(v) => s.setElectronicState(doc.electronicState.charge, v)} testId="multiplicity" />
        </div>
        {formalSum !== 0 && formalSum !== doc.electronicState.charge && <div className="callout info">Sum of atom formal charges ({formalSum}) differs from the total charge. The total charge is what is computed.</div>}
        {rhf.length ? (
          <div className="callout warning" data-testid="rhf-blocked"><div><strong>RHF not available:</strong> {rhf.join(' ')}</div></div>
        ) : doc.graph.atoms.length > 0 && <div className="callout success">Closed-shell singlet: ready for RHF.</div>}
      </div>
    </Section>
  );
}

function SelectionSection() {
  const s = useStore();
  const doc = s.doc;
  const sel = s.selection;
  const pos = (id: string) => doc.conformer.cartPosByAtomId[id]!;
  const [delta, setDelta] = useState<Vec3>([0, 0, 0]);
  const bondCount = selectedBondSet(s).size;
  const zOf = (id: string) => doc.graph.atoms.find((a) => a.id === id)?.atomicNumber ?? 0;
  const deleteButton = (what: string) => (
    <button className="btn danger" onClick={s.deleteSelection} data-testid="delete-selection">Delete {what} <kbd>Del</kbd></button>
  );
  if (sel.length === 0 && s.selectedBonds.length > 0) {
    const n = s.selectedBonds.length;
    return (
      <Section title={`Selection · ${n} bond${n === 1 ? '' : 's'}`} testId="bond-inspector">
        <div className="stack">
          <ul className="diag-list">
            {s.selectedBonds.slice(0, 8).map((id) => {
              const b = doc.graph.bonds.find((x) => x.id === id);
              return b ? <li key={id}><span className="mono">{symbolOf(zOf(b.atomA))}–{symbolOf(zOf(b.atomB))}</span> {b.order} <span className="muted mono">{b.id} ({b.atomA}–{b.atomB})</span></li> : null;
            })}
            {n > 8 && <li className="muted">… and {n - 8} more</li>}
          </ul>
          {deleteButton(n === 1 ? 'bond' : `${n} bonds`)}
          <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>Deleting a bond keeps both atoms. The electronic calculation depends on nuclei, not drawn bonds.</p>
        </div>
      </Section>
    );
  }
  if (sel.length === 0) {
    return (
      <Section title="Selection">
        <p className="muted" style={{ margin: 0 }}>{doc.graph.atoms.length ? 'Click an atom to inspect it. Shift-click to build an ordered selection for measurements; drag on empty space to box-select.' : 'Empty structure. Insert or drag a molecule from the library, or place atoms with the Place tool (A).'}</p>
      </Section>
    );
  }
  if (sel.length === 1) {
    const id = sel[0]!;
    const atom = doc.graph.atoms.find((a) => a.id === id);
    if (!atom) return null;
    const p = pos(id);
    return (
      <Section title={`Atom ${symbolOf(atom.atomicNumber)} · ${id}`} testId="atom-inspector">
        <div className="stack">
          <div className="grid3">
            {(['x', 'y', 'z'] as const).map((k, i) => (
              <NumberField key={k} label={k} unit="Å" value={p[i]!} onCommit={(v) => { const n = [...p] as [number, number, number]; n[i] = v; s.setAtomPosition(id, n); }} testId={`coord-${k}`} />
            ))}
          </div>
          <label className="field">Element
            <select className="select" value={atom.atomicNumber} onChange={(e) => s.setElement(id, Number(e.target.value))} aria-label="Element">
              {ELEMENTS.map((e) => <option key={e.atomicNumber} value={e.atomicNumber}>{e.symbol} — {e.name}</option>)}
            </select>
          </label>
          <dl className="kv">
            <dt>Formal charge</dt><dd data-testid="atom-formal-charge">{formatCharge(atom.formalCharge ?? 0)}</dd>
            <dt>Neighbors</dt><dd>{neighbors(doc, id).map((n) => `${symbolOf(doc.graph.atoms.find((a) => a.id === n)!.atomicNumber)}·${n}`).join(', ') || 'none'}</dd>
            <dt>Origin</dt><dd>{atom.provenance.origin}{atom.provenance.software ? ` (${atom.provenance.software})` : ''}</dd>
          </dl>
        </div>
      </Section>
    );
  }
  const measurement = (() => {
    if (sel.length === 2) return { label: 'Distance', value: `${distance(pos(sel[0]!), pos(sel[1]!)).toFixed(4)} Å` };
    if (sel.length === 3) { const r = angle(pos(sel[0]!), pos(sel[1]!), pos(sel[2]!)); return { label: `Angle ∠${sel.join('–')}`, value: r.ok ? `${deg(r.value).toFixed(3)}°` : 'undefined (coincident atoms)' }; }
    if (sel.length === 4) { const r = dihedral(pos(sel[0]!), pos(sel[1]!), pos(sel[2]!), pos(sel[3]!)); return { label: 'Dihedral (signed)', value: r.ok ? `${deg(r.value).toFixed(3)}°` : 'undefined (collinear atoms)' }; }
    return null;
  })();
  return (
    <Section title={`Selection · ${sel.length} atoms${bondCount ? ` · ${bondCount} bond${bondCount === 1 ? '' : 's'}` : ''}`} testId="multi-inspector">
      <div className="stack">
        <div className="muted mono" style={{ fontSize: 'var(--text-xs)' }}>Order: {sel.join(' → ')}</div>
        {measurement && <dl className="kv" data-testid="measurement"><dt>{measurement.label}</dt><dd>{measurement.value}</dd></dl>}
        {sel.length === 2 && <SetDistance a={sel[0]!} b={sel[1]!} current={distance(pos(sel[0]!), pos(sel[1]!))} />}
        <h3>Translate selection</h3>
        <div className="grid3">
          {(['Δx', 'Δy', 'Δz'] as const).map((k, i) => (
            <NumberField key={k} label={k} unit="Å" value={delta[i]!} onCommit={(v) => setDelta((d) => { const n = [...d] as [number, number, number]; n[i] = v; return n; })} />
          ))}
        </div>
        <button className="btn" disabled={delta.every((x) => x === 0)} onClick={() => s.translateSelection(delta)}>Apply translation</button>
        <RotateSelection />
        {deleteButton('selection')}
      </div>
    </Section>
  );
}

/** Rotate the selection rigidly about its centroid by an exact angle (the viewport rings do the same by dragging). */
function RotateSelection() {
  const rotate = useStore((st) => st.rotateSelection);
  const [axis, setAxis] = useState<'x' | 'y' | 'z'>('z');
  const [deg, setDeg] = useState(90);
  return (
    <div className="stack" data-testid="rotate-selection">
      <h3>Rotate selection</h3>
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <div className="field">Axis
          <Segmented<'x' | 'y' | 'z'> label="Rotation axis" value={axis} onChange={setAxis} options={[{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }]} />
        </div>
        <NumberField label="Angle" unit="°" value={deg} min={-360} max={360} onCommit={setDeg} testId="rotate-degrees" />
      </div>
      <button className="btn" disabled={deg === 0} onClick={() => rotate(axis, deg)} data-testid="apply-rotation">Rotate about {axis.toUpperCase()} by {deg}°</button>
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-xs)' }}>About the selection centroid, right-hand rule. In the 3D view, drag the X, Y or Z ring (Shift: 15° steps) or the center point for free rotation.</p>
    </div>
  );
}

function SetDistance({ a, b, current }: { a: string; b: string; current: number }) {
  const s = useStore();
  return (
    <div className="stack">
      <NumberField label={`Set distance (moves ${b} side, ${a} fixed)`} unit="Å" value={Number(current.toFixed(6))} min={0.41} onCommit={(v) => s.previewSetDistance(a, b, v)} testId="set-distance" />
    </div>
  );
}

function DiagnosticsSection() {
  const doc = useStore((s) => s.doc);
  const select = useStore((s) => s.setSelection);
  const diags = useMemo(() => validateDocument(doc, ELEMENT_TABLE), [doc]);
  if (!doc.graph.atoms.length) return null;
  return (
    <Section title="Structure diagnostics" aside={<span className={`badge ${diags.some((d) => d.severity === 'error') ? 'error' : diags.some((d) => d.severity === 'warning') ? 'warning' : 'success'}`}>{diags.filter((d) => d.severity !== 'info').length || 'OK'}</span>}>
      {diags.length === 0 ? <p className="muted" style={{ margin: 0 }}>No issues found.</p> : (
        <ul className="diag-list">
          {diags.slice(0, 30).map((d, i) => (
            <li key={i}>
              <span className={`badge ${d.severity === 'error' ? 'error' : d.severity === 'warning' ? 'warning' : 'info'}`}>{d.severity}</span>
              <button className="btn ghost sm" style={{ height: 'auto', whiteSpace: 'normal', textAlign: 'left', padding: '2px 4px' }} onClick={() => d.atomIds && select([...d.atomIds])}>{d.message}</button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
