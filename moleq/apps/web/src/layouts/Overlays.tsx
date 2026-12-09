import { useStore } from '../app/store';
import { Dialog } from '../ui/controls';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.level}`} role={t.level === 'error' ? 'alert' : 'status'} data-testid={`toast-${t.level}`}>
          <span style={{ flex: 1 }}>{t.text}</span>
          <button className="icon-btn" style={{ width: 20, height: 20 }} aria-label="Dismiss" onClick={() => dismiss(t.id)}>✕</button>
        </div>
      ))}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['V / A / B', 'Select / Place atom / Bond tool'], ['1 / 6 / 7 / 8 / 9', 'Place H / C / N / O / F (other elements: Library → Atoms)'],
  ['Place (click or drop)', 'Adds one atom, then returns to Select; hold Shift to keep placing'],
  ['Drag from library', 'Drop an element or molecule into the view (one undo step)'], ['H', 'Complete hydrogens (preview)'],
  ['Shift+click', 'Add to ordered selection (2 = distance, 3 = angle, 4 = dihedral)'], ['Drag atom', 'Move selection in the view plane (one undo step)'],
  ['Drag empty space', 'Box-select atoms and bonds (Select tool; Shift adds)'],
  ['Drag X / Y / Z ring', 'Rotate the selection (2+ atoms) about that axis through its centroid; Shift snaps to 15°; Esc cancels'],
  ['Drag center point', 'Rotate the selection freely (trackball)'], ['Right-drag / ⌥-drag', 'Rotate the view'],
  ['Middle-drag / Shift+right-drag', 'Pan the view'], ['Bottom / right edge', 'Scrollbars appear: drag to pan left-right or up-down'], ['Wheel', 'Zoom'],
  ['Axis indicator', 'Click an axis to look along it; the button in the corner changes its style'],
  ['K', 'Lattice tool: place the lattice chosen in Library → Lattices (click the grid for one block, drag to lay out cells; Shift keeps placing)'],
  ['Drag a lattice face handle', 'Add or remove whole layers of cells along that axis (Select tool, lattice selected; Esc cancels)'],
  ['P', 'Paint cells of the selected lattice: drag to add or erase cells (brush and layer in the inspector)'],
  ['Drag a lattice atom', 'Select the lattice and that atom; drag to move the lattice (one undo step)'],
  ['Delete / Backspace', 'Delete selected atoms and bonds; with a lattice atom selected, remove it (vacancy); with a lattice selected, delete it'], ['Ctrl+A', 'Select all'], ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / Redo'],
  ['Enter / Esc', 'Confirm / cancel preview or drag; Esc also leaves the Place, Lattice and Paint tools'],
  ['F / L / N', 'Fit view / element labels / bond angles'], ['G / Shift+G', 'Grid (1 Å) / 0.1 Å subgrid'], ['Ctrl+S', 'Save project'],
];

export function HelpDialog() {
  const open = useStore((s) => s.helpOpen);
  const setHelp = useStore((s) => s.setHelp);
  if (!open) return null;
  return (
    <Dialog title="MoleQ — help" onClose={() => setHelp(false)}>
      <p className="muted" style={{ margin: 0 }}>Build a molecule → compute RHF/STO-3G orbitals → choose an active space → generate and export fermionic and Jordan–Wigner Hamiltonians. Everything runs locally.</p>
      <table className="data"><tbody>{SHORTCUTS.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody></table>
      <p className="muted" style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
        Conventions: coordinates in Å, energies in Hartree, angles shown in degrees. Spin orbitals interleaved (2p = α, 2p+1 = β); qubit j = mode j.
        RHF energies are mean-field; CASCI energies are exact only within the chosen active space.
      </p>
    </Dialog>
  );
}

export function ImportDialog() {
  const imp = useStore((s) => s.importing);
  const s = useStore();
  if (!imp) return null;
  return (
    <Dialog title={`Import ${imp.fileName}`} onClose={s.cancelImport} testId="import-dialog"
      footer={<>
        <button className="btn" onClick={s.cancelImport}>Cancel</button>
        {s.doc.graph.atoms.length > 0 && <button className="btn" onClick={() => s.acceptImport('add')}>Add to structure</button>}
        <button className="btn primary" onClick={() => s.acceptImport('replace')} data-testid="import-accept">{s.doc.graph.atoms.length ? 'Replace structure' : 'Import'}</button>
      </>}>
      <dl className="kv">
        <dt>Source</dt><dd>{imp.fileName}</dd>
        <dt>Atoms</dt><dd>{imp.report.atomCount}</dd>
        <dt>Units</dt><dd>Å (XYZ convention)</dd>
        <dt>Perceived bonds</dt><dd>{imp.report.perceivedBondCount}</dd>
        {imp.report.comment && <><dt>Comment</dt><dd>{imp.report.comment}</dd></>}
      </dl>
      <div className="callout warning"><div><strong>Not preserved by XYZ</strong><ul className="diag-list" style={{ marginTop: 4 }}>{imp.report.losses.map((l) => <li key={l}>• {l}</li>)}</ul></div></div>
      {imp.report.warnings.map((w) => <div key={w} className="callout info">{w}</div>)}
    </Dialog>
  );
}
