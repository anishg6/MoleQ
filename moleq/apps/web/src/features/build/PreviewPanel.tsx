import { symbolOf } from '@moleq/chemistry-data';
import { libraryEntry, useStore } from '../../app/store';
import { NumberField } from '../../ui/controls';

/** Floating confirm/cancel panel for every transient preview. Nothing is committed until Apply. */
export function PreviewPanel() {
  const s = useStore();
  const p = s.preview;
  if (!p) return null;
  const entry = s.attach ? libraryEntry(s.attach.entryId) : s.insert ? libraryEntry(s.insert.entryId) : undefined;
  const zOf = (id: string) => s.doc.graph.atoms.find((a) => a.id === id)?.atomicNumber ?? 0;
  return (
    <div className="overlay bottom-center float-panel" style={{ width: 380 }} role="dialog" aria-label="Preview" data-testid="preview-panel">
      <div className="stack">
        <div className="row"><span className="badge primary">Preview</span><strong>{p.label}</strong></div>
        {p.kind === 'insert' && s.insert && (
          <label className="field">Rotation about z: {s.insert.rotationDeg}°
            <input type="range" min={-180} max={180} step={5} value={s.insert.rotationDeg} onChange={(e) => s.updateInsert({ rotationDeg: Number(e.target.value) })} aria-label="Rotation about z (degrees)" />
          </label>
        )}
        {p.kind === 'attach' && s.attach && entry && (
          <>
            <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>
              Replaces the red {s.attach.targetLeavingIds.map((id) => symbolOf(zOf(id))).join(', ')} on {symbolOf(zOf(s.attach.targetAnchorId))} with {entry.name} · {s.attach.bondOrder} bond
            </div>
            <label className="field">Torsion about the new bond: {s.attach.torsionDeg}°
              <input type="range" min={-180} max={180} step={5} value={s.attach.torsionDeg} onChange={(e) => s.updateAttach({ torsionDeg: Number(e.target.value) })} aria-label="Torsion (degrees)" />
            </label>
            <NumberField label="New bond length (initial: sum of covalent radii)" unit="Å" value={s.attach.bondLength} min={0.5} max={3} onCommit={(v) => s.updateAttach({ bondLength: v })} />
          </>
        )}
        {p.kind === 'hydrogens' && <div className="muted" style={{ fontSize: 'var(--text-xs)' }}>Hydrogen positions proposed by RDKit (AddHs, addCoords). Existing atoms are not moved.</div>}
        {p.warnings.map((w, i) => <div key={i} className="callout warning">{w.message}</div>)}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={s.cancelTransient} data-testid="preview-cancel">Cancel <kbd>Esc</kbd></button>
          <button className="btn primary" onClick={s.confirmPreview} data-testid="preview-apply">Apply <kbd>Enter</kbd></button>
        </div>
      </div>
    </div>
  );
}
