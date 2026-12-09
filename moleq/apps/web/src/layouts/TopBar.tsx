import { useRef } from 'react';
import { latticesOf } from '@moleq/kernel';
import { useStore, workflowStatus, type Workspace } from '../app/store';
import { download } from '../ui/controls';
import { IconExport, IconHelp, IconImport, IconNew, IconOpen, IconPanel, IconRedo, IconSave, IconUndo, Logo } from '../ui/icons';

const STEPS: { id: Workspace; label: string }[] = [
  { id: 'build', label: 'Build' },
  { id: 'orbitals', label: 'Orbitals' },
  { id: 'hamiltonian', label: 'Hamiltonian' },
];

export function TopBar() {
  const s = useStore();
  const wf = workflowStatus(s);
  const openRef = useRef<HTMLInputElement>(null);
  const xyzRef = useRef<HTMLInputElement>(null);
  const fileBase = s.doc.name.replace(/[^A-Za-z0-9_-]+/g, '_') || 'molecule';
  const lattices = latticesOf(s.doc).length;
  const hasContent = s.doc.graph.atoms.length > 0 || lattices > 0;
  const exportXyz = async () => {
    // Lattice materials can hold elements outside the editor's table: their symbols come with the lattice code.
    let symbolOf: ((z: number) => string | undefined) | undefined;
    if (lattices) {
      try {
        const m = await import('@moleq/lattice');
        symbolOf = (z) => m.latticeElement(z)?.symbol;
      } catch (e) {
        s.toast('error', `Could not load element symbols for the lattices: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
    }
    const x = useStore.getState().exportXyzText(symbolOf);
    download(`${fileBase}.xyz`, x.text, 'chemical/x-xyz');
    s.toast('warning', `XYZ exported. Not preserved: ${x.losses.join(' ')}`);
  };

  const stepState = (id: Workspace): string => {
    if (id === 'build') return hasContent ? 'ok' : '';
    if (id === 'orbitals') return s.scfJob && ['queued', 'running', 'cancelling'].includes(s.scfJob.job.status) ? 'run' : wf.scf ? (wf.scfStale ? 'stale' : 'ok') : '';
    return s.hamJob && ['queued', 'running', 'cancelling'].includes(s.hamJob.job.status) ? 'run' : wf.ham ? (wf.hamStale ? 'stale' : 'ok') : '';
  };

  return (
    <header className="topbar">
      <div className="brand"><Logo /> MoleQ</div>
      <span className="doc-name" title={s.doc.name} data-testid="doc-name">{s.doc.name}</span>
      <div className="divider-v" />
      <div className="topbar-group" role="toolbar" aria-label="File">
        <button className="icon-btn" title="New project" aria-label="New project" onClick={() => {
          if (!hasContent || window.confirm('Clear the current project? Unsaved changes and results in this session will be lost.')) s.newProject();
        }}><IconNew /></button>
        <button className="icon-btn" title="Open project (.moleq.json)" aria-label="Open project" onClick={() => openRef.current?.click()}><IconOpen /></button>
        <button className="icon-btn" title="Save project (Ctrl+S)" aria-label="Save project" data-testid="save-project"
          onClick={() => download(`${fileBase}.moleq.json`, s.saveProjectText())}><IconSave /></button>
        <button className="icon-btn" title="Import XYZ" aria-label="Import XYZ" onClick={() => xyzRef.current?.click()}><IconImport /></button>
        <button className="icon-btn" title={lattices ? 'Export XYZ (lattices are written as plain atoms)' : 'Export XYZ'} aria-label="Export XYZ" disabled={!hasContent} onClick={() => void exportXyz()} data-testid="export-xyz"><IconExport /></button>
        <input ref={openRef} type="file" accept=".json,.moleq.json,application/json" hidden data-testid="open-input" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (f) s.openProjectText(await f.text());
        }} />
        <input ref={xyzRef} type="file" accept=".xyz,text/plain" hidden data-testid="xyz-input" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (f) s.beginImportXyz(f.name, await f.text(), true);
        }} />
      </div>
      <div className="divider-v" />
      <div className="topbar-group" role="toolbar" aria-label="Edit">
        <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!s.history.past.length} onClick={s.undo} data-testid="undo"><IconUndo /></button>
        <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!s.history.future.length} onClick={s.redo} data-testid="redo"><IconRedo /></button>
      </div>
      <div className="spacer" />
      <nav className="stepper" aria-label="Workflow">
        {STEPS.map((st, i) => (
          <span key={st.id} style={{ display: 'contents' }}>
            {i > 0 && <span className="step-arrow" aria-hidden="true">→</span>}
            <button className="step" aria-current={s.workspace === st.id ? 'page' : undefined} onClick={() => s.setWorkspace(st.id)} data-testid={`step-${st.id}`}>
              <span className={`step-dot ${stepState(st.id)}`} aria-hidden="true" />
              {st.label}
              {stepState(st.id) === 'stale' && <span className="sr-only">(stale)</span>}
            </button>
          </span>
        ))}
      </nav>
      <div className="spacer" />
      <button className="icon-btn" title="Toggle side panel" aria-label="Toggle side panel" aria-pressed={s.sidebarOpen} onClick={() => s.setDrawer({ sidebarOpen: !s.sidebarOpen })}><IconPanel /></button>
      <button className="icon-btn" title="Keyboard shortcuts and help (?)" aria-label="Help" onClick={() => s.setHelp(true)}><IconHelp /></button>
    </header>
  );
}
