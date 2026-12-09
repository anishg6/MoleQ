import { useStore } from '../app/store';
import { IconAngle, IconAtom, IconBond, IconFit, IconGrid, IconHydrogen, IconLabel, IconLattice, IconPaintCells, IconSelect, IconSubgrid, IconTrash } from '../ui/icons';

export function Toolbar() {
  const s = useStore();
  const building = s.workspace === 'build';
  const hasSelection = s.selection.length > 0 || s.selectedBonds.length > 0 || s.latticeSelection !== null;
  const lattice = () => { if (s.latticeDraft) s.beginLatticePlacement(); else { s.setLibraryTab('lattices'); s.setTool('lattice'); } };
  return (
    <aside className="toolbar" role="toolbar" aria-label="Editor tools" aria-orientation="vertical">
      <button className="tool" aria-pressed={s.tool === 'select'} title="Select (V). Click atoms to select, drag them to move; drag on empty space to box-select (Shift adds)." aria-label="Select and move" onClick={() => s.setTool('select')} data-testid="tool-select"><IconSelect /><span className="kbd">V</span></button>
      <button className="tool" aria-pressed={s.tool === 'place'} disabled={!building} title="Place atom (A). Click the grid, or an atom to add a bonded atom; the tool then returns to Select. Hold Shift to keep placing." aria-label="Place atom" onClick={() => s.setTool('place')} data-testid="tool-place"><IconAtom /><span className="kbd">A</span></button>
      <button className="tool" aria-pressed={s.tool === 'bond'} disabled={!building} title="Bond (B). Click two atoms to add/change/remove a bond of the chosen order." aria-label="Bond tool" onClick={() => s.setTool('bond')} data-testid="tool-bond"><IconBond /><span className="kbd">B</span></button>
      <button className="tool" aria-pressed={s.tool === 'lattice'} disabled={!building} title={s.latticeDraft ? `Place lattice (K): ${s.latticeDraft.templateName}. Click the grid for one block, or drag to lay out cells; Shift keeps placing.` : 'Place lattice (K): choose one in Library → Lattices first.'} aria-label="Place lattice" onClick={lattice} data-testid="tool-lattice"><IconLattice /><span className="kbd">K</span></button>
      <button className="tool" aria-pressed={s.tool === 'paint'} disabled={!building || !s.latticeSelection} title={s.latticeSelection ? 'Paint cells (P): drag over the selected lattice to add or erase whole cells (brush in the inspector).' : 'Paint cells (P): select a lattice first.'} aria-label="Paint lattice cells" onClick={() => s.setTool(s.tool === 'paint' ? 'select' : 'paint')} data-testid="tool-paint"><IconPaintCells /><span className="kbd">P</span></button>
      <button className="tool" disabled={!building || !s.doc.graph.atoms.length} title="Complete hydrogens (H) using RDKit. Applies to selection, or all atoms. Shows a preview first." aria-label="Complete hydrogens" onClick={() => void s.requestHydrogens()} data-testid="tool-hydrogens"><IconHydrogen /><span className="kbd">H</span></button>
      <button className="tool" disabled={!building || !hasSelection} title="Delete selected atoms and bonds, or the selected lattice or lattice atom (Del)" aria-label="Delete selection" onClick={s.deleteSelection} data-testid="tool-delete"><IconTrash /></button>
      <div style={{ flex: 1 }} />
      <button className="tool" aria-pressed={s.showLabels} title="Element labels (L)" aria-label="Toggle element labels" onClick={() => s.toggleView('showLabels')} data-testid="toggle-labels"><IconLabel /><span className="kbd">L</span></button>
      <button className="tool" aria-pressed={s.showAngles} title="Bond angles (N): every angle between two bonds, in degrees" aria-label="Toggle bond angles" onClick={() => s.toggleView('showAngles')} data-testid="toggle-angles"><IconAngle /><span className="kbd">N</span></button>
      <button className="tool" aria-pressed={s.showGrid} title="Grid: XY placement plane with 1 Å lines (G)" aria-label="Toggle grid" onClick={() => s.toggleView('showGrid')} data-testid="toggle-grid"><IconGrid /><span className="kbd">G</span></button>
      <button className="tool" aria-pressed={s.showSubgrid} disabled={!s.showGrid} title={s.showGrid ? 'Subgrid: 0.1 Å lines (Shift+G)' : 'Subgrid: show the grid first (G)'} aria-label="Toggle 0.1 Å subgrid" onClick={() => s.toggleView('showSubgrid')} data-testid="toggle-subgrid"><IconSubgrid /><span className="kbd">⇧G</span></button>
      <button className="tool" title="Fit view (F)" aria-label="Fit view" onClick={s.fitView} data-testid="fit-view"><IconFit /><span className="kbd">F</span></button>
    </aside>
  );
}
