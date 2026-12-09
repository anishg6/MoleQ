import { useEffect } from 'react';
import { symbolOf } from '@moleq/chemistry-data';
import { latticesOf, rotationAngle } from '@moleq/kernel';
import { activeLatticeGesture, useStore, type DrawerTab, type LatticeGesture } from './store';
import { TopBar } from '../layouts/TopBar';
import { Toolbar } from '../layouts/Toolbar';
import { StatusBar } from '../layouts/StatusBar';
import { HelpDialog, ImportDialog, Toasts } from '../layouts/Overlays';
import { Viewport } from '../features/viewer/Viewport';
import { LibraryPanel } from '../features/build/LibraryPanel';
import { Inspector } from '../features/build/Inspector';
import { PreviewPanel } from '../features/build/PreviewPanel';
import { GeometryTable, HistoryPanel } from '../features/build/GeometryTable';
import { OrbitalsPanel } from '../features/orbitals/OrbitalsPanel';
import { OrbitalTable } from '../features/orbitals/OrbitalTable';
import { HamiltonianPanel } from '../features/hamiltonian/HamiltonianPanel';
import { TermTable } from '../features/hamiltonian/TermTable';
import { download } from '../ui/controls';
import { IconChevron } from '../ui/icons';

const TABS: { id: DrawerTab; label: string }[] = [
  { id: 'geometry', label: 'Geometry' },
  { id: 'orbitals', label: 'Orbital table' },
  { id: 'hamiltonian', label: 'Hamiltonian terms' },
  { id: 'history', label: 'History / log' },
];

export function App() {
  const s = useStore();
  useKeyboard();
  useEffect(() => {
    void s.checkHealth();
    const t = setInterval(() => void useStore.getState().checkHealth(), 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const drawerH = s.workspace === 'hamiltonian' ? Math.max(s.drawerHeight, 360) : s.drawerHeight;
  return (
    <div className={`shell${s.libDrag ? ' lib-dragging' : ''}`}>
      <TopBar />
      <div className={`main${s.sidebarOpen ? '' : ' sidebar-collapsed'}`}>
        <Toolbar />
        <div className="center">
          <div className="viewport" aria-label="3D molecular viewport" role="region" data-tool={s.tool}>
            <Viewport />
            <ViewportHud />
            <PreviewPanel />
          </div>
          <Drawer height={drawerH} />
        </div>
        <aside className="sidebar" aria-label={`${s.workspace} panel`}>
          {s.sidebarOpen && (s.workspace === 'build' ? <><LibraryPanel /><Inspector /></> : s.workspace === 'orbitals' ? <OrbitalsPanel /> : <HamiltonianPanel />)}
        </aside>
      </div>
      <StatusBar />
      <Toasts />
      <HelpDialog />
      <ImportDialog />
    </div>
  );
}

const AXIS = ['a₁', 'a₂', 'a₃'];

/** Hint text for the lattice tools and gestures (null when none applies). */
function latticeHint(s: ReturnType<typeof useStore.getState>): string | null {
  const g: LatticeGesture | null = s.latticeGesture;
  const lattice = s.latticeSelection ? latticesOf(s.doc).find((l) => l.id === s.latticeSelection!.latticeId) : undefined;
  if (g?.kind === 'extend') {
    return `${g.n >= 0 ? 'Adding' : 'Removing'} ${Math.abs(g.n)} layer(s) of cells along ${g.side > 0 ? '+' : '−'}${AXIS[g.axis]} · release to apply · Esc cancels`;
  }
  if (g?.kind === 'move') return `Moving ${lattice?.name ?? 'lattice'} by (${g.delta.map((v) => v.toFixed(2)).join(', ')}) Å · release to apply · Esc cancels`;
  if (g?.kind === 'paint') return `${g.mode === 'add' ? 'Painting' : 'Erasing'} ${g.cells.length} cell(s) · release to apply · Esc cancels`;
  if (s.tool === 'lattice') {
    const name = s.latticeDraft?.templateName ?? 'lattice';
    return g?.kind === 'place' && g.dragging
      ? `Place ${name} · drag to lay out cells along the in-plane axes · release to place · Esc cancels`
      : `Place ${name} · click the grid for one block, or drag to lay out cells · Shift keeps placing · Esc returns to Select`;
  }
  if (s.tool === 'paint') {
    return `Paint cells of ${lattice?.name ?? 'the lattice'} (${s.latticeBrush.mode === 'add' ? 'add' : 'erase'}, layer ${s.latticeBrush.layer}) · drag over its plane · ⌥-drag rotates the view · Esc returns to Select`;
  }
  if (s.tool === 'select' && lattice && s.workspace === 'build') {
    return `${lattice.name} selected · drag a face handle (+${AXIS[0]}, −${AXIS[0]} …) to add or remove layers of cells · drag an atom to move the lattice (Shift: in the view plane) · Delete removes ${s.latticeSelection!.site ? 'the atom (vacancy)' : 'the lattice'}`;
  }
  return null;
}

function ViewportHud() {
  const s = useStore();
  const lattices = latticesOf(s.doc).length;
  const empty = s.doc.graph.atoms.length === 0 && lattices === 0;
  const lhint = latticeHint(s);
  return (
    <>
      <div className="overlay top-left float-panel hint" style={{ padding: '4px 10px' }} data-testid="viewport-hint">
        <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
          {lhint}
          {!lhint && s.tool === 'select' && !s.rotation && (s.selection.length >= 2 && s.workspace === 'build'
            ? 'Select · drag a colored ring to rotate the selection about X, Y or Z (Shift: 15° steps) · drag the center point to rotate freely · drag an atom to move'
            : 'Select · drag atoms to move · drag empty space to box-select (Shift adds) · right-drag or ⌥-drag rotates the view · middle-drag pans')}
          {s.rotation && (s.rotation.axis === 'free'
            ? `Rotating ${s.rotation.atomIds.length} atoms freely: ${(rotationAngle(s.rotation.matrix) * 180 / Math.PI).toFixed(1)}° · release to apply · Esc cancels`
            : `Rotating ${s.rotation.atomIds.length} atoms about ${s.rotation.axis.toUpperCase()}: ${s.rotation.angleDeg.toFixed(1)}° · Shift snaps to 15° · release to apply · Esc cancels`)}
          {s.tool === 'place' && `Place ${symbolOf(s.placeElement)} · click the grid or an atom · one atom, then back to Select (Shift keeps placing) · Esc cancels`}
          {s.tool === 'bond' && (s.bondPending ? `Bond (${s.bondOrder}) · click second atom` : `Bond (${s.bondOrder}) · click first atom`)}
          {s.drag && ` · moving ${s.drag.atomIds.length} atom(s) Δ=(${s.drag.delta.map((v) => v.toFixed(2)).join(', ')}) Å · Esc cancels`}
        </span>
      </div>
      {s.showGrid && (
        <div className="overlay bottom-left grid-legend" data-testid="grid-legend">
          Grid 1 Å · {s.showSubgrid ? 'subgrid 0.1 Å' : 'subgrid off'} · plane z = {s.planeZ} Å
        </div>
      )}
      {empty && !s.preview && s.tool !== 'place' && s.tool !== 'lattice' && !s.libDrag && (
        <div className="overlay top-center float-panel" style={{ top: '35%', textAlign: 'center', maxWidth: 420 }} data-testid="empty-state">
          <div className="stack" style={{ alignItems: 'center' }}>
            <strong>Start a molecule or a lattice</strong>
            <span className="muted">Insert a curated molecule, place atoms on the grid, design a crystal lattice (Library → Lattices), or open a saved project / XYZ file.</span>
            <div className="row">
              <button className="btn primary" onClick={() => s.beginInsert('ethene')} data-testid="quick-ethene">Insert ethene</button>
              <button className="btn" onClick={() => s.setPlaceElement(6)}>Place atoms</button>
              <button className="btn" onClick={() => s.setLibraryTab('lattices')} data-testid="quick-lattices">Design a lattice</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Drawer({ height }: { height: number }) {
  const s = useStore();
  const startResize = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = height;
    const move = (ev: PointerEvent) => s.setDrawer({ drawerHeight: Math.min(Math.max(h0 - (ev.clientY - y0), 120), window.innerHeight - 220) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <section className="drawer" style={{ height: s.drawerOpen ? height : 'auto' }} aria-label="Results drawer">
      <div>
        {s.drawerOpen && <button className="resize-handle" aria-label="Resize results drawer (use arrow keys)" onPointerDown={startResize}
          onKeyDown={(e) => { if (e.key === 'ArrowUp') s.setDrawer({ drawerHeight: height + 24 }); if (e.key === 'ArrowDown') s.setDrawer({ drawerHeight: Math.max(120, height - 24) }); }} />}
        <div className="drawer-head">
          <div className="tabs" role="tablist" aria-label="Results" style={{ borderBottom: 0 }}>
            {TABS.map((t) => <button key={t.id} role="tab" className="tab" aria-selected={s.drawerTab === t.id && s.drawerOpen} onClick={() => s.setDrawer({ drawerTab: t.id, drawerOpen: true })} data-testid={`drawer-${t.id}`}>{t.label}</button>)}
          </div>
          <button className="icon-btn" aria-label={s.drawerOpen ? 'Collapse drawer' : 'Expand drawer'} onClick={() => s.setDrawer({ drawerOpen: !s.drawerOpen })}><IconChevron up={!s.drawerOpen} /></button>
        </div>
      </div>
      {s.drawerOpen && (
        <div className="drawer-body" role="tabpanel">
          {s.drawerTab === 'geometry' && <GeometryTable />}
          {s.drawerTab === 'orbitals' && <OrbitalTable />}
          {s.drawerTab === 'hamiltonian' && <TermTable />}
          {s.drawerTab === 'history' && <HistoryPanel />}
        </div>
      )}
    </section>
  );
}

function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea, [role="dialog"][aria-modal="true"]')) return;
      const s = useStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); s.redo(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); download(`${s.doc.name.replace(/[^A-Za-z0-9_-]+/g, '_') || 'molecule'}.moleq.json`, s.saveProjectText()); return; }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); s.setSelection(s.doc.graph.atoms.map((a) => a.id)); return; }
      if (mod) return;
      if (e.key === 'Escape') {
        if (s.marquee) return; // the box-selection gesture cancels itself
        if (s.drag || s.rotation || s.preview || s.bondPending || s.insertPending || activeLatticeGesture(s.latticeGesture)) s.cancelTransient();
        else if (s.tool !== 'select') s.setTool('select');
        else s.clearSelection();
        return;
      }
      if (e.key === 'Enter' && s.preview) { e.preventDefault(); s.confirmPreview(); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.workspace === 'build') { e.preventDefault(); s.deleteSelection(); return; }
      const k = e.key.toLowerCase();
      if (k === 'v') s.setTool('select');
      else if (k === 'a' && s.workspace === 'build') s.setTool('place');
      else if (k === 'b' && s.workspace === 'build') s.setTool('bond');
      else if (k === 'k' && s.workspace === 'build') { if (s.latticeDraft) s.beginLatticePlacement(); else { s.setLibraryTab('lattices'); s.setTool('lattice'); } }
      else if (k === 'p' && s.workspace === 'build') s.setTool(s.tool === 'paint' ? 'select' : 'paint');
      else if (k === 'h' && s.workspace === 'build') void s.requestHydrogens();
      else if (k === '1' && s.workspace === 'build') s.setPlaceElement(1);
      else if (k === '6' && s.workspace === 'build') s.setPlaceElement(6);
      else if (k === '7' && s.workspace === 'build') s.setPlaceElement(7);
      else if (k === '8' && s.workspace === 'build') s.setPlaceElement(8);
      else if (k === '9' && s.workspace === 'build') s.setPlaceElement(9);
      else if (k === 'f') s.fitView();
      else if (k === 'l') s.toggleView('showLabels');
      else if (k === 'n') s.toggleView('showAngles');
      else if (k === 'g' && e.shiftKey) s.toggleView('showSubgrid');
      else if (k === 'g') s.toggleView('showGrid');
      else if (e.key === '?') s.setHelp(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
