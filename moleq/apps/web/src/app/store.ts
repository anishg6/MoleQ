/**
 * Editor/UI orchestration. The kernel document is the single source of truth for science;
 * every committed edit is a kernel command (one undo step). Drag/insert/attach previews are
 * transient and never enter history. Calculations consume immutable snapshots.
 */
import { create } from 'zustand';
import {
  add, applyCommand, axisAngle, centroid, commit as kernelCommit, createSnapshot, emptyDocument, emptyHistory, hasCell, latticesOf,
  mintIds, neighbors, parseSiteKey, planAttachment, planInsertMolecule, planRotate, planSetDistance, planTranslate, previewPositions,
  proposeBondedPosition, redo as kernelRedo, rotateAbout, rotationAngle, suggestInsertCenter, undo as kernelUndo, type AtomId, type BondId,
  type BondOrder, type Command, type History, type LatticeEntity, type Mat3, type MoleculeDocument, type PlanWarning, type Vec3,
} from '@moleq/kernel';
import type { GeneratedLattice, Params } from '@moleq/lattice';
import { ELEMENT_TABLE, libraryEntryIfLoaded, loadLibraryEntry, proposedBondLength, type LibraryEntry } from '@moleq/chemistry-data';
import { exportXyz, importXyz, parseProject, serializeProject, type XyzImportReport } from '@moleq/io';
import {
  validateHamiltonianResult, validateScfResult, type HamiltonianResult, type JobEnvelope, type ScfResult, type TermPage,
} from '@moleq/compute-spec';
import { ApiRequestError, createClient, type Capabilities, type Health } from '@moleq/api-client';
import type { LocalizedOrbitalType } from '@moleq/compute-spec';
import { DEFAULT_CUTOFF, snapCutoff, type DensityData, type HeatmapData } from '../features/orbitals/heatmapData';
import { loadDensity, loadHeatmap } from '../features/orbitals/heatmapLoader';
import { latticeComputeMessage, rhfBlockReason } from './computeSupport';
import { frontierPreset, fullSpace, summarize, type Role, type Roles } from './activeSpace';

export const APP_VERSION = '0.1.0';
export const api = createClient();

export type Workspace = 'build' | 'orbitals' | 'hamiltonian';
/** `lattice`: place the lattice chosen in the Lattices tab (click or drag on the grid); `paint`: add or erase cells of the selected lattice. */
export type Tool = 'select' | 'place' | 'bond' | 'lattice' | 'paint';
export type DrawerTab = 'geometry' | 'orbitals' | 'hamiltonian' | 'history';
export type LibraryTab = 'atoms' | 'molecules' | 'groups' | 'bonds' | 'lattices';
export interface Toast { id: number; level: 'info' | 'success' | 'warning' | 'error'; text: string }
type EditCommand = Extract<Command, { type: 'editStructure' }>;

export interface PlanPreview {
  kind: 'insert' | 'attach' | 'hydrogens' | 'setDistance';
  label: string;
  command: EditCommand;
  warnings: readonly PlanWarning[];
  newAtomIds: readonly AtomId[];
}
export interface InsertState { entryId: string; rotationDeg: number; center: Vec3 }
export interface AttachState {
  entryId: string;
  targetAnchorId: AtomId;
  targetLeavingIds: AtomId[];
  torsionDeg: number;
  bondLength: number;
  bondOrder: BondOrder;
}
/** `auto`: started by automatic calculation after an edit (quiet: no toasts; superseded by the next edit). */
export interface JobTrack { job: JobEnvelope; snapshotHash: string; startedAt: number; auto?: boolean }
export interface ImportState { fileName: string; doc: MoleculeDocument; report: XyzImportReport }
/**
 * What the Orbitals and Hamiltonian steps show for an SCF result (the Build step shows no orbitals):
 * - bonding: a see-through heatmap of |ψ|² of the localized orbitals, one color per type (σ, π, lone pair, core);
 * - canonical: |ψ|² of one canonical orbital, red where ψ ≥ 0 and blue where ψ < 0.
 */
export type OrbitalMode = 'bonding' | 'canonical';
/** Heatmap (localized orbitals by type, their volumes, MO types) of one SCF result. */
export interface HeatmapState { scfId: string; loading: boolean; data: HeatmapData | null; error: string | null }
/** |ψ|² volume of one canonical orbital. */
export interface DensityState { orbitalId: string; loading: boolean; data: DensityData | null; error: string | null }
/** Automatic RHF while building: what it is doing for the current geometry. */
export interface AutoScfState { status: 'off' | 'idle' | 'waiting' | 'running' | 'current' | 'blocked' | 'failed'; message: string | null }
/** Requested heatmap grid spacing (Å); the service coarsens it for large molecules and reports the value used. */
export const HEATMAP_SPACING = 0.15;
/** Pause after the last edit before an automatic calculation starts (ms). */
export const AUTO_SCF_DELAY_MS = 450;
export const HEAT_TYPE_DEFAULTS: Readonly<Record<LocalizedOrbitalType, boolean>> = { sigma: true, pi: true, 'lone-pair': true, core: false };
/** Style of the axis indicator in the corner of the 3D view. */
export type AxisStyle = 'arrows' | 'lines' | 'cube' | 'spheres' | 'off';
export const AXIS_STYLES: readonly AxisStyle[] = ['arrows', 'lines', 'cube', 'spheres', 'off'];
export type RotationAxis = 'x' | 'y' | 'z' | 'free';
/** Transient rigid rotation of the selection (rotation gizmo drag); committed as one command on release. */
export interface RotationState { atomIds: AtomId[]; pivot: Vec3; axis: RotationAxis; matrix: Mat3; angleDeg: number }
/** A library item being dragged onto the viewport (pointer held down). */
export type LibraryDrag = { kind: 'atom'; z: number } | { kind: 'molecule'; entryId: string };
/** Box-selection rectangle in canvas pixels while the pointer is held. */
export interface Marquee { x0: number; y0: number; x1: number; y1: number }
export type ViewToggle = 'showLabels' | 'showGrid' | 'showSubgrid' | 'showAngles';
/** A lattice, or one of its atoms (site key "i,j,k:s"), selected in the view. Selection is UI state. */
export interface LatticeSelection { latticeId: string; site: string | null }
/** The template and parameters chosen in the Lattices tab, ready to place with the Lattice tool. */
export interface LatticeDraft { templateId: string; templateName: string; params: Params; generated: GeneratedLattice }
/** Cell index range [min, max] (inclusive) along the three axes. */
export type CellRange = { min: [number, number, number]; max: [number, number, number] };
/**
 * Transient lattice gestures (the document is unchanged until pointer-up commits one command; Esc cancels):
 * place: the Lattice tool's ghost (origin and cell range; a drag lays out cells along the in-plane axes);
 * extend: a face handle dragged by n cells (negative removes); paint: cells visited by the brush; move: a translation.
 */
export type LatticeGesture =
  | ({ kind: 'place'; origin: Vec3; dragging: boolean } & CellRange)
  | { kind: 'extend'; latticeId: string; axis: 0 | 1 | 2; side: 1 | -1; n: number }
  | { kind: 'paint'; latticeId: string; mode: 'add' | 'erase'; cells: readonly (readonly [number, number, number])[] }
  | { kind: 'move'; latticeId: string; delta: Vec3 };
/** Brush of the Paint cells tool: add or erase, and the layer index k it paints on (3D lattices). */
export interface LatticeBrush { mode: 'add' | 'erase'; layer: number }
/** A lattice gesture in progress (the Lattice tool's hover ghost is not one: it never blocks undo or Esc). */
export const activeLatticeGesture = (g: LatticeGesture | null): boolean => !!g && !(g.kind === 'place' && !g.dragging);

/** Bumped by every new Insert… request and by cancelTransient, so only the latest request can open a preview. */
let insertToken = 0;

const snapCache = new WeakMap<MoleculeDocument, string>();
/** Canonical snapshot hash of the current document (memoized per immutable document). */
export function currentHash(doc: MoleculeDocument): string | null {
  if (doc.graph.atoms.length === 0) return null;
  let h = snapCache.get(doc);
  if (!h) { h = createSnapshot(doc).inputHash; snapCache.set(doc, h); }
  return h;
}

interface Prefs {
  drawerHeight: number; sidebarOpen: boolean; view: Record<ViewToggle, boolean>; axisStyle: AxisStyle;
  orbitalMode: OrbitalMode; heatTypes: Record<LocalizedOrbitalType, boolean>; heatCutoff: number; autoOrbitals: boolean;
}
const DEFAULT_VIEW: Record<ViewToggle, boolean> = { showLabels: false, showGrid: true, showSubgrid: true, showAngles: false };
const DEFAULT_PREFS: Prefs = {
  drawerHeight: 230, sidebarOpen: true, view: { ...DEFAULT_VIEW }, axisStyle: 'arrows', orbitalMode: 'bonding',
  heatTypes: { ...HEAT_TYPE_DEFAULTS }, heatCutoff: DEFAULT_CUTOFF, autoOrbitals: true,
};
/** Settings saved by earlier versions: their canonical-orbital views ('lobes', 'cloud', 'wavefunction', 'density') map to canonical. */
const CANONICAL_VIEWS = ['lobes', 'cloud', 'wavefunction', 'density'];
export function migratePrefs(p: Record<string, unknown>): Prefs {
  const v = (p.view ?? {}) as Record<string, unknown>;
  const view = { ...DEFAULT_VIEW };
  for (const k of Object.keys(DEFAULT_VIEW) as ViewToggle[]) if (typeof v[k] === 'boolean') view[k] = v[k] as boolean;
  const t = (p.heatTypes ?? {}) as Record<string, unknown>;
  const heatTypes = { ...HEAT_TYPE_DEFAULTS };
  if (!p.heatTypes && p.showCore === true) heatTypes.core = true; // the earlier "Core 1s orbitals" checkbox
  for (const k of Object.keys(HEAT_TYPE_DEFAULTS) as LocalizedOrbitalType[]) if (typeof t[k] === 'boolean') heatTypes[k] = t[k] as boolean;
  return {
    drawerHeight: typeof p.drawerHeight === 'number' ? p.drawerHeight : DEFAULT_PREFS.drawerHeight, sidebarOpen: p.sidebarOpen !== false, view,
    axisStyle: AXIS_STYLES.includes(p.axisStyle as AxisStyle) ? (p.axisStyle as AxisStyle) : DEFAULT_PREFS.axisStyle,
    orbitalMode: p.orbitalMode === 'canonical' || (p.orbitalMode === undefined && CANONICAL_VIEWS.includes(p.orbitalView as string)) ? 'canonical' : 'bonding',
    heatTypes,
    heatCutoff: typeof p.heatCutoff === 'number' && Number.isFinite(p.heatCutoff) ? snapCutoff(p.heatCutoff) : DEFAULT_CUTOFF,
    autoOrbitals: p.autoOrbitals !== false,
  };
}
function loadPrefs(): Prefs {
  try { return migratePrefs(JSON.parse(localStorage.getItem('moleq.layout') ?? '{}') as Record<string, unknown>); }
  catch { return { ...DEFAULT_PREFS, view: { ...DEFAULT_VIEW }, heatTypes: { ...HEAT_TYPE_DEFAULTS } }; }
}
/** Layout and view settings persist across sessions (UI state only; never scientific data). */
type PrefKey = 'drawerHeight' | 'sidebarOpen' | ViewToggle | 'axisStyle' | 'orbitalMode' | 'heatTypes' | 'heatCutoff' | 'autoOrbitals';
function savePrefs(s: Pick<AppState, PrefKey>): void {
  const view = Object.fromEntries((Object.keys(DEFAULT_VIEW) as ViewToggle[]).map((k) => [k, s[k]]));
  const prefs = {
    drawerHeight: s.drawerHeight, sidebarOpen: s.sidebarOpen, view, axisStyle: s.axisStyle, orbitalMode: s.orbitalMode,
    heatTypes: s.heatTypes, heatCutoff: s.heatCutoff, autoOrbitals: s.autoOrbitals,
  };
  try { localStorage.setItem('moleq.layout', JSON.stringify(prefs)); } catch { /* storage unavailable */ }
}

export interface AppState {
  doc: MoleculeDocument;
  history: History;
  selection: AtomId[];
  /** Bonds selected explicitly (box selection). Bonds between selected atoms are implied. */
  selectedBonds: BondId[];
  marquee: Marquee | null;
  libDrag: LibraryDrag | null;
  hover: AtomId | null;
  tool: Tool;
  placeElement: number;
  bondOrder: BondOrder;
  bondPending: AtomId | null;
  planeZ: number;
  drag: { atomIds: AtomId[]; delta: Vec3 } | null;
  rotation: RotationState | null;
  preview: PlanPreview | null;
  insert: InsertState | null;
  /** Catalog molecule whose file is loading for an Insert… request (cancelled by Esc or another request). */
  insertPending: string | null;
  attach: AttachState | null;
  importing: ImportState | null;
  workspace: Workspace;
  libraryTab: LibraryTab;
  drawerTab: DrawerTab;
  drawerOpen: boolean;
  drawerHeight: number;
  sidebarOpen: boolean;
  showLabels: boolean;
  showGrid: boolean;
  /** 0.1 Å subgrid inside the 1 Å grid. */
  showSubgrid: boolean;
  /** Bond-angle overlay (arcs + degrees) in the viewport. */
  showAngles: boolean;
  axisStyle: AxisStyle;
  fitNonce: number;
  helpOpen: boolean;
  toasts: Toast[];
  apiStatus: 'unknown' | 'ok' | 'down';
  health: Health | null;
  caps: Capabilities | null;
  scfMethod: { scfTolerance: number; maxCycles: number };
  scfResults: Record<string, ScfResult>;
  scfOrder: string[];
  currentScfId: string | null;
  scfJob: JobTrack | null;
  roles: Roles;
  presetLabel: string | null;
  hamResults: Record<string, HamiltonianResult>;
  hamOrder: string[];
  currentHamId: string | null;
  hamJob: JobTrack | null;
  threshold: number;
  terms: { hamId: string; rep: 'pauli' | 'fermionic'; page: TermPage | null; loading: boolean; error: string | null } | null;
  /** Canonical orbital shown in the canonical mode, or null. */
  shownOrbitalId: string | null;
  orbitalMode: OrbitalMode;
  /** Orbital types drawn in the bonding heatmap. */
  heatTypes: Record<LocalizedOrbitalType, boolean>;
  /** log10 of the smallest |ψ|² drawn (bohr⁻³); one of CUTOFF_LEVELS. */
  heatCutoff: number;
  heatmap: HeatmapState | null;
  density: DensityState | null;
  /** Localized orbital emphasized in the view (hover or click in the orbital list). */
  highlightLmo: string | null;
  /** Calculate orbitals automatically after each edit (RHF/STO-3G on the local service). */
  autoOrbitals: boolean;
  autoScf: AutoScfState;
  energyUnit: 'Ha' | 'eV';
  log: { t: string; level: Toast['level']; text: string }[];
  latticeSelection: LatticeSelection | null;
  latticeDraft: LatticeDraft | null;
  latticeGesture: LatticeGesture | null;
  latticeBrush: LatticeBrush;
}

interface Actions {
  toast(level: Toast['level'], text: string): void;
  dismissToast(id: number): void;
  commit(cmd: Command): boolean;
  undo(): void;
  redo(): void;
  setTool(t: Tool): void;
  setPlaceElement(z: number): void;
  setBondOrder(o: BondOrder): void;
  setPlaneZ(z: number): void;
  select(id: AtomId, additive: boolean): void;
  setSelection(ids: AtomId[]): void;
  setBoxSelection(atomIds: AtomId[], bondIds: BondId[], additive: boolean): void;
  setMarquee(m: Marquee | null): void;
  clearSelection(): void;
  setHover(id: AtomId | null): void;
  beginDrag(ids: AtomId[]): void;
  updateDrag(delta: Vec3): void;
  endDrag(): void;
  beginRotation(atomIds: AtomId[], axis: RotationAxis): void;
  updateRotation(matrix: Mat3, angleDeg: number): void;
  endRotation(): void;
  /** Numeric rotation of the selection about its centroid (one command). */
  rotateSelection(axis: 'x' | 'y' | 'z', degrees: number): void;
  cancelTransient(): void;
  /** One-shot: the tool returns to Select afterwards unless `keepTool` (Shift held). */
  placeAtomAt(p: Vec3, keepTool?: boolean): void;
  placeBonded(anchor: AtomId, keepTool?: boolean): void;
  startLibraryDrag(d: LibraryDrag): void;
  moveLibraryDrag(p: Vec3): void;
  dropLibraryDrag(p: Vec3, keepTool?: boolean): void;
  bondClick(id: AtomId): void;
  deleteSelection(): void;
  translateSelection(delta: Vec3): void;
  setAtomPosition(id: AtomId, p: Vec3): void;
  setElement(id: AtomId, z: number): void;
  setBondBetween(a: AtomId, b: AtomId, order: BondOrder | null): void;
  previewSetDistance(fixed: AtomId, moving: AtomId, target: number): void;
  /** Insert… for any library molecule: bundled ones start the preview at once, catalog ones after their file loads. */
  requestInsert(entryId: string): void;
  /** Start the insert preview for an entry that is already available (see libraryEntryIfLoaded). */
  beginInsert(entryId: string): void;
  updateInsert(patch: Partial<InsertState>): void;
  beginAttach(entryId: string): void;
  updateAttach(patch: Partial<AttachState>): void;
  confirmPreview(): void;
  requestHydrogens(): Promise<void>;
  newProject(): void;
  openProjectText(text: string): void;
  saveProjectText(): string;
  beginImportXyz(fileName: string, text: string, perceive: boolean): void;
  acceptImport(mode: 'replace' | 'add'): void;
  cancelImport(): void;
  /** `symbolOf` names elements outside the editor's table (lattice materials). */
  exportXyzText(symbolOf?: (z: number) => string | undefined): { text: string; losses: readonly string[] };
  setWorkspace(w: Workspace): void;
  setDrawer(p: Partial<Pick<AppState, 'drawerTab' | 'drawerOpen' | 'drawerHeight' | 'sidebarOpen'>>): void;
  /** Show a Library tab (opens the sidebar in the Build step). */
  setLibraryTab(t: LibraryTab): void;
  toggleView(k: ViewToggle): void;
  setAxisStyle(a: AxisStyle): void;
  fitView(): void;
  setHelp(open: boolean): void;
  setRename(name: string): void;
  setElectronicState(charge: number, multiplicity: number): void;
  checkHealth(): Promise<void>;
  setScfMethod(p: Partial<AppState['scfMethod']>): void;
  runScf(opts?: { auto?: boolean }): Promise<void>;
  cancelJob(kind: 'scf' | 'ham'): Promise<void>;
  selectScf(id: string): void;
  setRole(orbitalId: string, role: Role): void;
  applyPreset(n: number | 'full'): void;
  setThreshold(t: number): void;
  runHamiltonian(): Promise<void>;
  selectHam(id: string): void;
  loadTerms(rep: 'pauli' | 'fermionic'): Promise<void>;
  showOrbital(orbitalId: string | null): Promise<void>;
  setOrbitalMode(m: OrbitalMode): void;
  setHeatType(t: LocalizedOrbitalType, on: boolean): void;
  setHeatCutoff(log10: number): void;
  /** Load the heatmap or orbital density again after a failure. */
  retryOrbitalDisplay(): void;
  setHighlightLmo(id: string | null): void;
  setAutoOrbitals(on: boolean): void;
  setEnergyUnit(u: 'Ha' | 'eV'): void;
  /** Select a lattice (site null) or one of its atoms; clears the atom selection. */
  selectLattice(latticeId: string, site?: string | null): void;
  setLatticeDraft(d: LatticeDraft | null): void;
  /** Lattice tool: click or drag on the grid places the draft. */
  beginLatticePlacement(): void;
  setLatticeGesture(g: LatticeGesture | null): void;
  setLatticeBrush(patch: Partial<LatticeBrush>): void;
  /** Add a lattice (one undo step) and select it; the tool returns to Select unless `keepTool`. */
  addLattice(l: LatticeEntity, keepTool?: boolean): boolean;
  /** Replace a lattice by an edited version (one undo step). */
  updateLattice(l: LatticeEntity, label: string): boolean;
  removeLattice(latticeId: string): boolean;
}

let toastSeq = 1;
const prefs = loadPrefs();
const errText = (e: unknown) => (e instanceof ApiRequestError ? e.error.message + (e.error.suggestion ? ` ${e.error.suggestion}` : '') : (e as Error).message);
const now = () => new Date().toLocaleTimeString();

function initialDocument(): MoleculeDocument {
  return emptyDocument('mol-1', 'Untitled molecule');
}

export const useStore = create<AppState & Actions>()((set, get) => ({
  doc: initialDocument(),
  history: emptyHistory,
  selection: [],
  selectedBonds: [],
  marquee: null,
  libDrag: null,
  hover: null,
  tool: 'select',
  placeElement: 6,
  bondOrder: 'single',
  bondPending: null,
  planeZ: 0,
  drag: null,
  rotation: null,
  preview: null,
  insert: null,
  insertPending: null,
  attach: null,
  importing: null,
  workspace: 'build',
  libraryTab: 'molecules',
  drawerTab: 'geometry',
  drawerOpen: true,
  drawerHeight: prefs.drawerHeight,
  sidebarOpen: prefs.sidebarOpen,
  ...prefs.view,
  axisStyle: prefs.axisStyle,
  fitNonce: 0,
  helpOpen: false,
  toasts: [],
  apiStatus: 'unknown',
  health: null,
  caps: null,
  scfMethod: { scfTolerance: 1e-9, maxCycles: 100 },
  scfResults: {},
  scfOrder: [],
  currentScfId: null,
  scfJob: null,
  roles: {},
  presetLabel: null,
  hamResults: {},
  hamOrder: [],
  currentHamId: null,
  hamJob: null,
  threshold: 1e-10,
  terms: null,
  shownOrbitalId: null,
  orbitalMode: prefs.orbitalMode,
  heatTypes: prefs.heatTypes,
  heatCutoff: prefs.heatCutoff,
  heatmap: null,
  density: null,
  highlightLmo: null,
  autoOrbitals: prefs.autoOrbitals,
  autoScf: { status: prefs.autoOrbitals ? 'idle' : 'off', message: null },
  energyUnit: 'Ha',
  log: [],
  latticeSelection: null,
  latticeDraft: null,
  latticeGesture: null,
  latticeBrush: { mode: 'add', layer: 0 },

  toast(level, text) {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, level, text }], log: [...s.log.slice(-199), { t: now(), level, text }] }));
    setTimeout(() => get().dismissToast(id), level === 'error' ? 12000 : level === 'warning' ? 6000 : 4000);
  },
  dismissToast(id) { set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })); },

  commit(cmd) {
    const s = get();
    const r = kernelCommit({ doc: s.doc, history: s.history }, cmd);
    if (!r.ok) { s.toast('error', r.error.message); return false; }
    set({ doc: r.state.doc, history: r.state.history, ...liveSelection(r.state.doc, s), preview: null, insert: null, attach: null, bondPending: null, latticeGesture: null });
    return true;
  },
  undo() {
    const s = get();
    if (s.drag || s.preview || s.rotation || s.insertPending || activeLatticeGesture(s.latticeGesture)) { s.cancelTransient(); return; }
    const r = kernelUndo({ doc: s.doc, history: s.history });
    if (!r) return;
    set({ doc: r.doc, history: r.history, ...liveSelection(r.doc, s) });
  },
  redo() {
    const s = get();
    const r = kernelRedo({ doc: s.doc, history: s.history });
    if (!r) return;
    set({ doc: r.doc, history: r.history, ...liveSelection(r.doc, s) });
  },

  setTool(tool) {
    const s = get();
    s.cancelTransient();
    if (tool === 'lattice' && !s.latticeDraft) { s.toast('info', 'Choose a lattice in Library → Lattices first.'); return; }
    if (tool === 'paint' && !s.latticeSelection) { s.toast('info', 'Select a lattice to paint its cells.'); return; }
    set({ tool, bondPending: null });
  },
  setPlaceElement(placeElement) { set({ placeElement, tool: 'place' }); },
  setBondOrder(bondOrder) { set({ bondOrder }); },
  setPlaneZ(planeZ) { if (Number.isFinite(planeZ)) set({ planeZ }); },
  select(id, additive) {
    set((s) => {
      if (!additive) return { selection: [id], selectedBonds: [], latticeSelection: null };
      return { selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id], latticeSelection: null };
    });
  },
  setSelection(selection) { set({ selection, selectedBonds: [], latticeSelection: null }); },
  setBoxSelection(atomIds, bondIds, additive) {
    set((s) => additive
      ? { selection: [...s.selection, ...atomIds.filter((id) => !s.selection.includes(id))], selectedBonds: [...s.selectedBonds, ...bondIds.filter((id) => !s.selectedBonds.includes(id))], latticeSelection: null }
      : { selection: atomIds, selectedBonds: bondIds, latticeSelection: null });
  },
  setMarquee(marquee) { set({ marquee }); },
  clearSelection() {
    // The Paint cells tool works on the selected lattice: leaving the selection ends it.
    set((s) => ({ selection: [], selectedBonds: [], bondPending: null, latticeSelection: null, ...(s.tool === 'paint' ? { tool: 'select' as const } : {}) }));
  },
  setHover(hover) { if (get().hover !== hover) set({ hover }); },

  beginDrag(atomIds) { set({ drag: { atomIds, delta: [0, 0, 0] } }); },
  updateDrag(delta) { const d = get().drag; if (d) set({ drag: { ...d, delta } }); },
  endDrag() {
    const s = get();
    const d = s.drag;
    set({ drag: null });
    if (!d || Math.hypot(...d.delta) < 1e-6) return;
    const plan = planTranslate(s.doc, d.atomIds, d.delta, d.atomIds.length === 1 ? `Move atom ${d.atomIds[0]}` : `Move ${d.atomIds.length} atoms`);
    if (plan.ok) s.commit(plan.command);
  },
  beginRotation(atomIds, axis) {
    const s = get();
    const pts = atomIds.map((id) => s.doc.conformer.cartPosByAtomId[id]).filter((p): p is Vec3 => !!p);
    if (pts.length === 0) return;
    set({ rotation: { atomIds, pivot: centroid(pts), axis, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], angleDeg: 0 } });
  },
  updateRotation(matrix, angleDeg) { const r = get().rotation; if (r) set({ rotation: { ...r, matrix, angleDeg } }); },
  endRotation() {
    const s = get();
    const r = s.rotation;
    set({ rotation: null });
    if (!r || rotationAngle(r.matrix) < 1e-6) return;
    const n = r.atomIds.length;
    const what = n === 1 ? `atom ${r.atomIds[0]}` : `${n} atoms`;
    const label = r.axis === 'free'
      ? `Rotate ${what} freely by ${(rotationAngle(r.matrix) * 180 / Math.PI).toFixed(1)}°`
      : `Rotate ${what} about ${r.axis.toUpperCase()} by ${r.angleDeg.toFixed(1)}°`;
    const plan = planRotate(s.doc, r.atomIds, r.pivot, r.matrix, label);
    if (plan.ok) s.commit(plan.command); else s.toast('error', plan.message);
  },
  rotateSelection(axis, degrees) {
    const s = get();
    if (!Number.isFinite(degrees) || degrees === 0) return;
    const pts = s.selection.map((id) => s.doc.conformer.cartPosByAtomId[id]).filter((p): p is Vec3 => !!p);
    const dir: Vec3 = axis === 'x' ? [1, 0, 0] : axis === 'y' ? [0, 1, 0] : [0, 0, 1];
    const plan = planRotate(s.doc, s.selection, centroid(pts), axisAngle(dir, (degrees * Math.PI) / 180),
      `Rotate ${s.selection.length} atom(s) about ${axis.toUpperCase()} by ${degrees.toFixed(1)}°`);
    if (plan.ok) s.commit(plan.command); else s.toast('error', plan.message);
  },
  cancelTransient() {
    insertToken++; // a molecule still loading for Insert… is not previewed when it arrives
    set({ drag: null, rotation: null, preview: null, insert: null, insertPending: null, attach: null, bondPending: null, libDrag: null, marquee: null, latticeGesture: null });
  },

  placeAtomAt(p, keepTool = false) {
    const s = get();
    const [id] = mintIds(s.doc, 'a', 1);
    if (!s.commit({ type: 'editStructure', label: `Place ${ELEMENT_TABLE.get(s.placeElement)?.symbol} atom`, addAtoms: [{ id: id!, atomicNumber: s.placeElement, position: p }] })) return;
    set({ selection: [id!], selectedBonds: [], tool: keepTool ? s.tool : 'select' });
  },
  placeBonded(anchor, keepTool = false) {
    const s = get();
    const anchorAtom = s.doc.graph.atoms.find((a) => a.id === anchor);
    if (!anchorAtom) return;
    const pos = proposeBondedPosition(s.doc, anchor, proposedBondLength(anchorAtom.atomicNumber, s.placeElement));
    if (!pos) return;
    const [id] = mintIds(s.doc, 'a', 1);
    const [bid] = mintIds({ nextSerial: s.doc.nextSerial + 1 }, 'b', 1);
    const ok = s.commit({
      type: 'editStructure', label: `Add ${ELEMENT_TABLE.get(s.placeElement)?.symbol} bonded to ${anchor}`,
      addAtoms: [{ id: id!, atomicNumber: s.placeElement, position: pos }],
      addBonds: [{ id: bid!, atomA: anchor, atomB: id!, order: s.bondOrder }],
    });
    if (ok) set({ selection: [id!], selectedBonds: [], tool: keepTool ? s.tool : 'select' });
  },
  startLibraryDrag(d) {
    const s = get();
    if (d.kind === 'atom') set({ placeElement: d.z, tool: 'place', libDrag: d, bondPending: null });
    else {
      if (s.preview) return;
      s.beginInsert(d.entryId);
      if (!get().insert) return;
      set({ libDrag: d });
    }
    // Released anywhere (on the canvas the drop handler runs first): the drag is over.
    window.addEventListener('pointerup', () => set({ libDrag: null }), { once: true });
  },
  moveLibraryDrag(p) {
    const s = get();
    if (s.libDrag?.kind === 'molecule' && s.insert) s.updateInsert({ center: p });
  },
  dropLibraryDrag(p, keepTool = false) {
    const s = get();
    const d = s.libDrag;
    if (!d) return;
    set({ libDrag: null });
    if (d.kind === 'atom') { s.placeAtomAt(p, keepTool); return; }
    if (!s.insert) return;
    s.updateInsert({ center: p });
    get().confirmPreview(); // dropping is the commit gesture: one undoable command
  },
  bondClick(id) {
    const s = get();
    if (!s.bondPending) { set({ bondPending: id, selection: [id] }); return; }
    if (s.bondPending === id) { set({ bondPending: null }); return; }
    const a = s.bondPending;
    const existing = s.doc.graph.bonds.find((b) => (b.atomA === a && b.atomB === id) || (b.atomA === id && b.atomB === a));
    s.setBondBetween(a, id, existing && existing.order === s.bondOrder ? null : s.bondOrder);
    set({ bondPending: null, selection: [a, id] });
  },
  deleteSelection() {
    const s = get();
    if (s.latticeSelection && s.selection.length === 0 && s.selectedBonds.length === 0) {
      const l = latticesOf(s.doc).find((x) => x.id === s.latticeSelection!.latticeId);
      if (!l) return;
      const site = s.latticeSelection.site;
      if (!site) { s.removeLattice(l.id); return; }
      // One atom of a lattice: a vacancy (the cell and the other atoms stay).
      const { [site]: _sub, ...substitutions } = l.substitutions;
      if (s.updateLattice({ ...l, vacancies: [...l.vacancies, site].sort(), substitutions }, `Remove atom ${site} from ${l.name}`)) set({ latticeSelection: { latticeId: l.id, site: null } });
      return;
    }
    const removed = new Set(s.selection);
    // Bonds touching a deleted atom go with it in the same command; list only the others.
    const bondIds = s.selectedBonds.filter((id) => {
      const b = s.doc.graph.bonds.find((x) => x.id === id);
      return b && !removed.has(b.atomA) && !removed.has(b.atomB);
    });
    if (s.selection.length === 0 && bondIds.length === 0) return;
    const parts = [
      s.selection.length === 1 ? `atom ${s.selection[0]}` : s.selection.length > 1 ? `${s.selection.length} atoms` : '',
      bondIds.length === 1 ? `bond ${bondIds[0]}` : bondIds.length > 1 ? `${bondIds.length} bonds` : '',
    ].filter(Boolean);
    s.commit({ type: 'editStructure', label: `Delete ${parts.join(' and ')}`, ...(s.selection.length ? { removeAtomIds: s.selection } : {}), ...(bondIds.length ? { removeBondIds: bondIds } : {}) });
  },
  translateSelection(delta) {
    const s = get();
    const plan = planTranslate(s.doc, s.selection, delta, `Translate ${s.selection.length} atom(s)`);
    if (plan.ok) s.commit(plan.command); else s.toast('error', plan.message);
  },
  setAtomPosition(id, p) {
    get().commit({ type: 'editStructure', label: `Set position of ${id}`, setPositions: { [id]: p } });
  },
  setElement(id, z) {
    get().commit({ type: 'editStructure', label: `Change ${id} to ${ELEMENT_TABLE.get(z)?.symbol}`, setElements: { [id]: z } });
  },
  setBondBetween(a, b, order) {
    get().commit({ type: 'setBondOrder', atomA: a, atomB: b, order });
  },
  previewSetDistance(fixed, moving, target) {
    const s = get();
    const plan = planSetDistance(s.doc, fixed, moving, target);
    if (!plan.ok) { s.toast('error', plan.message); return; }
    set({ preview: { kind: 'setDistance', label: plan.command.label, command: plan.command, warnings: plan.warnings, newAtomIds: [] }, insert: null, attach: null });
  },

  requestInsert(entryId) {
    const s = get();
    if (s.preview) return;
    if (libraryEntryIfLoaded(entryId)) { insertToken++; set({ insertPending: null }); s.beginInsert(entryId); return; }
    const token = ++insertToken;
    set({ insertPending: entryId });
    loadLibraryEntry(entryId).then(
      () => {
        // Cancelled (Esc, new or opened project) or superseded by another request: do nothing.
        if (token !== insertToken || get().insertPending !== entryId) return;
        set({ insertPending: null });
        if (!get().preview) get().beginInsert(entryId);
      },
      (e: unknown) => {
        if (token !== insertToken || get().insertPending !== entryId) return;
        set({ insertPending: null });
        get().toast('error', `Could not load the molecule: ${e instanceof Error ? e.message : String(e)}`);
      },
    );
  },
  beginInsert(entryId) {
    const s = get();
    const entry = libraryEntryIfLoaded(entryId);
    if (!entry) return;
    const center = suggestInsertCenter(s.doc, entry.template);
    const insert: InsertState = { entryId, rotationDeg: 0, center };
    set({ insert, attach: null, workspace: 'build', tool: 'select', bondPending: null });
    get().updateInsert({});
  },
  updateInsert(patch) {
    const s = get();
    if (!s.insert) return;
    const insert = { ...s.insert, ...patch };
    const entry = libraryEntryIfLoaded(insert.entryId)!;
    const plan = planInsertMolecule(s.doc, entry.template, insert.center, { ...entry.provenance, origin: 'library', source: `MoleQ library ${entry.id} v${entry.version}; ${entry.provenance.source ?? ''}` }, (insert.rotationDeg * Math.PI) / 180);
    if (!plan.ok) { s.toast('error', plan.message); set({ insert: null, preview: null }); return; }
    set({ insert, preview: { kind: 'insert', label: plan.command.label, command: plan.command, warnings: plan.warnings, newAtomIds: plan.newAtomIds } });
  },
  beginAttach(entryId) {
    const s = get();
    const entry = libraryEntryIfLoaded(entryId);
    if (!entry || entry.kind !== 'attachableFragment') return;
    const target = resolveAttachTarget(s.doc, s.selection);
    if (!target.ok) { s.toast('warning', target.message); return; }
    const site = entry.attachmentSites[0]!;
    const anchorZ = s.doc.graph.atoms.find((a) => a.id === target.anchor)!.atomicNumber;
    const fragZ = entry.template.graph.atoms.find((a) => a.id === site.anchorAtomId)!.atomicNumber;
    set({
      attach: { entryId, targetAnchorId: target.anchor, targetLeavingIds: target.leaving, torsionDeg: 0, bondLength: Number(proposedBondLength(anchorZ, fragZ).toFixed(4)), bondOrder: site.allowedBondOrders[0] ?? 'single' },
      insert: null, workspace: 'build', tool: 'select', bondPending: null,
    });
    get().updateAttach({});
  },
  updateAttach(patch) {
    const s = get();
    if (!s.attach) return;
    const attach = { ...s.attach, ...patch };
    const entry = libraryEntryIfLoaded(attach.entryId)!;
    const site = entry.attachmentSites[0]!;
    const plan = planAttachment(s.doc, {
      targetAnchorId: attach.targetAnchorId, targetLeavingIds: attach.targetLeavingIds,
      fragment: entry.template, fragmentAnchorId: site.anchorAtomId, fragmentLeavingIds: site.leavingAtomIds,
      bondOrder: attach.bondOrder, bondLength: attach.bondLength, torsion: (attach.torsionDeg * Math.PI) / 180,
      provenance: { ...entry.provenance, origin: 'library', source: `MoleQ library ${entry.id} v${entry.version}; ${entry.provenance.source ?? ''}` },
    });
    if (!plan.ok) { s.toast('error', plan.message); set({ attach: null, preview: null }); return; }
    set({ attach, preview: { kind: 'attach', label: plan.command.label, command: plan.command, warnings: plan.warnings, newAtomIds: plan.newAtomIds } });
  },
  confirmPreview() {
    const s = get();
    if (!s.preview) return;
    const newIds = s.preview.newAtomIds;
    if (!s.commit(s.preview.command)) return;
    set({ tool: 'select', ...(newIds.length ? { selection: [...newIds], selectedBonds: [] } : {}) });
  },
  async requestHydrogens() {
    const s = get();
    if (s.doc.graph.atoms.length === 0) return;
    const targets = s.selection.length ? s.selection : undefined;
    try {
      const atoms = s.doc.graph.atoms.map((a) => ({ id: a.id, atomicNumber: a.atomicNumber, position: s.doc.conformer.cartPosByAtomId[a.id]!, ...(a.formalCharge ? { formalCharge: a.formalCharge } : {}) }));
      const bonds = s.doc.graph.bonds.map((b) => ({ id: b.id, atomA: b.atomA, atomB: b.atomB, order: b.order }));
      const r = await api.completeHydrogens(atoms, bonds, targets);
      const doc = get().doc;
      if (doc !== s.doc) { get().toast('warning', 'Structure changed while hydrogens were computed; proposal discarded.'); return; }
      if (r.proposals.length === 0) { get().toast('info', 'No hydrogens to add: all valences are satisfied.'); return; }
      const ids = mintIds(doc, 'a', r.proposals.length);
      const bids = mintIds({ nextSerial: doc.nextSerial + ids.length }, 'b', r.proposals.length);
      const prov = { origin: 'generated' as const, software: 'RDKit', sourceVersion: r.provenance.version, source: r.provenance.method };
      const command: EditCommand = {
        type: 'editStructure', label: `Complete hydrogens (+${r.proposals.length} H)`,
        addAtoms: r.proposals.map((p, i) => ({ id: ids[i]!, atomicNumber: 1, position: p.position, provenance: prov })),
        addBonds: r.proposals.map((p, i) => ({ id: bids[i]!, atomA: p.bondedTo, atomB: ids[i]!, order: 'single' as const, provenance: prov })),
      };
      set({ preview: { kind: 'hydrogens', label: command.label, command, warnings: [], newAtomIds: ids }, insert: null, attach: null, tool: 'select' });
    } catch (e) { get().toast('error', errText(e)); }
  },

  newProject() {
    set({
      doc: initialDocument(), history: emptyHistory, selection: [], selectedBonds: [], preview: null, insert: null, insertPending: null, attach: null, drag: null,
      scfResults: {}, scfOrder: [], currentScfId: null, roles: {}, presetLabel: null, hamResults: {}, hamOrder: [], currentHamId: null, terms: null,
      shownOrbitalId: null, heatmap: null, density: null, highlightLmo: null, workspace: 'build', rotation: null,
      latticeSelection: null, latticeGesture: null, tool: 'select',
    });
  },
  openProjectText(text) {
    try {
      const p = parseProject(text);
      const scfResults: Record<string, ScfResult> = {};
      const hamResults: Record<string, HamiltonianResult> = {};
      let dropped = 0;
      for (const r of p.results.scf) { const v = validateScfResult(r); if (v.ok) scfResults[v.value!.id] = v.value!; else dropped++; }
      for (const r of p.results.hamiltonians) { const v = validateHamiltonianResult(r); if (v.ok) hamResults[v.value!.id] = v.value!; else dropped++; }
      const hash = currentHash(p.document);
      const scfOrder = Object.keys(scfResults);
      const hamOrder = Object.keys(hamResults);
      const currentScfId = [...scfOrder].reverse().find((id) => scfResults[id]!.snapshot.inputHash === hash) ?? null;
      const currentHamId = [...hamOrder].reverse().find((id) => hamResults[id]!.scfResultId === currentScfId) ?? null;
      const scf = currentScfId ? scfResults[currentScfId]! : null;
      const ham = currentHamId ? hamResults[currentHamId]! : null;
      const roles: Record<string, Role> = {};
      if (ham) {
        ham.activeSpace.activeOrbitalIds.forEach((id) => (roles[id] = 'active'));
        ham.activeSpace.frozenOccupiedIds.forEach((id) => (roles[id] = 'frozen'));
        ham.activeSpace.excludedVirtualIds.forEach((id) => (roles[id] = 'excluded'));
      }
      set({
        doc: p.document, history: emptyHistory, selection: [], selectedBonds: [], preview: null, insert: null, insertPending: null, attach: null, drag: null,
        latticeSelection: null, latticeGesture: null, tool: 'select',
        scfResults, scfOrder, currentScfId, hamResults, hamOrder, currentHamId, terms: null, shownOrbitalId: null, rotation: null,
        heatmap: null, density: null, highlightLmo: null,
        roles: ham ? roles : scf ? frontierPreset(scf, 4) ?? fullSpace(scf) : {}, presetLabel: ham ? 'restored from project' : null,
        fitNonce: get().fitNonce + 1,
      });
      const nl = latticesOf(p.document).length;
      get().toast('success', `Opened “${p.document.name}” (${p.document.graph.atoms.length} atoms${nl ? `, ${nl} lattice${nl === 1 ? '' : 's'}` : ''}, ${scfOrder.length} SCF / ${hamOrder.length} Hamiltonian records)${dropped ? `; ${dropped} invalid record(s) ignored` : ''}.`);
    } catch (e) { get().toast('error', `Could not open project: ${(e as Error).message}`); }
  },
  saveProjectText() {
    const s = get();
    return serializeProject(s.doc, { scf: s.scfOrder.map((id) => s.scfResults[id]), hamiltonians: s.hamOrder.map((id) => s.hamResults[id]) }, APP_VERSION);
  },
  beginImportXyz(fileName, text, perceive) {
    const r = importXyz(text, ELEMENT_TABLE, { perceiveBonds: perceive, source: `XYZ file ${fileName}` });
    if (!r.ok) { get().toast('error', `XYZ import failed${r.line ? ` (line ${r.line})` : ''}: ${r.error}`); return; }
    set({ importing: { fileName, doc: r.doc, report: r.report } });
  },
  acceptImport(mode) {
    const s = get();
    if (!s.importing) return;
    const imp = s.importing.doc;
    if (mode === 'replace' || s.doc.graph.atoms.length === 0) {
      s.commit({ type: 'replaceDocument', label: `Import ${s.importing.fileName}`, document: imp });
    } else {
      // Keep imported coordinates: insert at its own centroid without rotation.
      const pts = Object.values(imp.conformer.cartPosByAtomId);
      const c: Vec3 = pts.reduce<Vec3>((acc, p) => add(acc, [p[0] / pts.length, p[1] / pts.length, p[2] / pts.length]), [0, 0, 0]);
      const plan = planInsertMolecule(s.doc, imp, c, { origin: 'imported', source: `XYZ file ${s.importing.fileName}` });
      if (plan.ok) s.commit({ ...plan.command, label: `Import ${s.importing.fileName}` });
    }
    set({ importing: null, fitNonce: get().fitNonce + 1 });
  },
  cancelImport() { set({ importing: null }); },
  exportXyzText(symbolOf) { return exportXyz(get().doc, ELEMENT_TABLE, symbolOf ? { symbolOf } : {}); },

  setWorkspace(workspace) {
    const drawerTab: DrawerTab = workspace === 'build' ? 'geometry' : workspace === 'orbitals' ? 'orbitals' : 'hamiltonian';
    get().cancelTransient();
    set({ workspace, drawerTab, drawerOpen: true, tool: 'select' });
    if (workspace === 'hamiltonian') {
      const s = get();
      if (s.currentHamId && (!s.terms || s.terms.hamId !== s.currentHamId)) void s.loadTerms(s.terms?.rep ?? 'pauli');
    }
  },
  setLibraryTab(libraryTab) {
    const s = get();
    if (s.workspace !== 'build') s.setWorkspace('build');
    set({ libraryTab, sidebarOpen: true });
  },
  setDrawer(p) {
    set(p);
    savePrefs(get());
  },
  toggleView(k) {
    set((s) => ({ [k]: !s[k] }) as Partial<AppState>);
    savePrefs(get());
  },
  setAxisStyle(axisStyle) { set({ axisStyle }); savePrefs(get()); },
  fitView() { set((s) => ({ fitNonce: s.fitNonce + 1 })); },
  setHelp(helpOpen) { set({ helpOpen }); },
  setRename(name) { if (name.trim() && name !== get().doc.name) get().commit({ type: 'rename', name }); },
  setElectronicState(charge, multiplicity) {
    const st = get().doc.electronicState;
    if (st.charge === charge && st.multiplicity === multiplicity) return;
    get().commit({ type: 'setElectronicState', state: { charge, multiplicity } });
  },

  async checkHealth() {
    try {
      const [health, caps] = await Promise.all([api.health(), api.capabilities()]);
      set({ apiStatus: 'ok', health, caps });
    } catch { set({ apiStatus: 'down' }); }
  },
  setScfMethod(p) { set((s) => ({ scfMethod: { ...s.scfMethod, ...p } })); },
  async runScf(opts) {
    const auto = opts?.auto === true;
    const s = get();
    const snapshot = createSnapshot(s.doc);
    const active = s.scfJob && ACTIVE.includes(s.scfJob.job.status) ? s.scfJob : null;
    if (active && active.snapshotHash === snapshot.inputHash) return; // already calculating this geometry
    if (active && !active.auto && auto) return; // never pre-empt a calculation the user started
    if (active) void api.cancelJob(active.job.id).catch(() => undefined); // a newer geometry supersedes it
    if (!auto) suppressedHash = null;
    try {
      const job = await api.submitJob({ schemaVersion: 1, operation: 'orbitals.generate', snapshot, method: { reference: 'RHF', basis: 'sto-3g', ...s.scfMethod }, resources: { threads: 2, memoryMiB: 1024 } });
      set({ scfJob: { job, snapshotHash: snapshot.inputHash, startedAt: Date.now(), auto } });
      if (auto) set({ autoScf: { status: 'running', message: null } });
      else get().toast('info', `RHF/STO-3G started for ${snapshot.nuclei.length} nuclei.`);
      void pollJob('scf', job.id);
    } catch (e) {
      if (auto) set({ autoScf: { status: 'failed', message: errText(e) } });
      else get().toast('error', errText(e));
    }
  },
  async cancelJob(kind) {
    const t = kind === 'scf' ? get().scfJob : get().hamJob;
    if (!t) return;
    // A cancelled geometry is not recalculated automatically until it changes (or the user starts it).
    if (kind === 'scf') suppressedHash = t.snapshotHash;
    try {
      const job = await api.cancelJob(t.job.id);
      set(kind === 'scf' ? { scfJob: { ...t, job } } : { hamJob: { ...t, job } });
    } catch (e) { get().toast('error', errText(e)); }
  },
  selectScf(id) {
    const s = get();
    const scf = s.scfResults[id];
    if (!scf || s.currentScfId === id) return; // already current: keep its roles and display
    // Selections never carry over between SCF results: start from an explicit preset.
    set({
      currentScfId: id, roles: frontierPreset(scf, 4) ?? frontierPreset(scf, 2) ?? fullSpace(scf), presetLabel: frontierPreset(scf, 4) ? 'frontier CAS(4,4)' : 'default',
      shownOrbitalId: null, heatmap: null, density: null, highlightLmo: null,
    });
  },
  setRole(orbitalId, role) { set((s) => ({ roles: { ...s.roles, [orbitalId]: role }, presetLabel: 'custom' })); },
  applyPreset(n) {
    const s = get();
    const scf = s.currentScfId ? s.scfResults[s.currentScfId] : null;
    if (!scf) return;
    const roles = n === 'full' ? fullSpace(scf) : frontierPreset(scf, n);
    if (!roles) { s.toast('warning', `CAS(${n},${n}) is not available for this molecule/basis.`); return; }
    set({ roles, presetLabel: n === 'full' ? 'full space' : `frontier CAS(${n},${n})` });
  },
  setThreshold(threshold) { if (threshold >= 0 && threshold <= 1e-3) set({ threshold }); },
  async runHamiltonian() {
    const s = get();
    const scf = s.currentScfId ? s.scfResults[s.currentScfId] : null;
    if (!scf) return;
    const sum = summarize(scf, s.roles);
    if (sum.issues.length) { s.toast('error', sum.issues[0]!); return; }
    try {
      const job = await api.submitJob({
        schemaVersion: 1, operation: 'hamiltonian.generate', scfResultId: scf.id,
        activeSpace: { activeOrbitalIds: sum.activeIds, frozenOccupiedIds: sum.frozenIds, excludedVirtualIds: sum.excludedIds },
        conventionVersion: 'moleq-hamiltonian-v1', mapping: 'jordan-wigner', coefficientThreshold: s.threshold,
      });
      set({ hamJob: { job, snapshotHash: scf.snapshot.inputHash, startedAt: Date.now() } });
      void pollJob('ham', job.id);
    } catch (e) { get().toast('error', errText(e)); }
  },
  selectHam(id) {
    set({ currentHamId: id, terms: null });
    void get().loadTerms('pauli');
  },
  async loadTerms(rep) {
    const s = get();
    const id = s.currentHamId;
    if (!id) return;
    set({ terms: { hamId: id, rep, page: null, loading: true, error: null } });
    try {
      const page = await api.getTerms(id, rep);
      if (get().currentHamId === id) set({ terms: { hamId: id, rep, page, loading: false, error: null } });
    } catch (e) {
      set({ terms: { hamId: id, rep, page: null, loading: false, error: errText(e) } });
    }
  },
  async showOrbital(orbitalId) {
    if (!orbitalId) { set({ shownOrbitalId: null }); return; }
    // One canonical orbital is drawn in the canonical mode; the bonding mode shows the localized orbitals instead.
    if (get().orbitalMode !== 'canonical') { set({ orbitalMode: 'canonical' }); savePrefs(get()); }
    // Orbitals are drawn in the Orbitals and Hamiltonian steps only.
    if (get().workspace === 'build') get().setWorkspace('orbitals');
    set({ shownOrbitalId: orbitalId });
    await loadShownDensity();
  },
  setOrbitalMode(orbitalMode) { set({ orbitalMode }); savePrefs(get()); },
  setHeatType(type, on) {
    if (get().heatTypes[type] === on) return;
    set((s) => ({ heatTypes: { ...s.heatTypes, [type]: on } }));
    savePrefs(get());
  },
  setHeatCutoff(log10) {
    if (!Number.isFinite(log10)) return;
    set({ heatCutoff: snapCutoff(log10) });
    savePrefs(get());
  },
  retryOrbitalDisplay() {
    const s = get();
    // Clearing a failed load runs the display loader again (see the subscription at the end of this file).
    set({ heatmap: s.heatmap?.error ? null : s.heatmap, density: s.density?.error ? null : s.density });
  },
  setHighlightLmo(highlightLmo) { if (get().highlightLmo !== highlightLmo) set({ highlightLmo }); },
  setAutoOrbitals(autoOrbitals) {
    set({ autoOrbitals });
    savePrefs(get());
    if (!autoOrbitals) {
      const t = get().scfJob;
      if (t?.auto && ACTIVE.includes(t.job.status)) void get().cancelJob('scf');
    }
  },
  setEnergyUnit(energyUnit) { set({ energyUnit }); },

  selectLattice(latticeId, site = null) {
    set((s) => ({ latticeSelection: { latticeId, site }, selection: [], selectedBonds: [], bondPending: null, ...(s.tool === 'paint' && s.latticeSelection?.latticeId !== latticeId ? { tool: 'select' as const } : {}) }));
  },
  setLatticeDraft(latticeDraft) {
    set((s) => ({ latticeDraft, ...(latticeDraft ? {} : { latticeGesture: s.latticeGesture?.kind === 'place' ? null : s.latticeGesture, tool: s.tool === 'lattice' ? 'select' as const : s.tool }) }));
  },
  beginLatticePlacement() {
    const s = get();
    if (!s.latticeDraft) return;
    s.cancelTransient();
    set({ tool: 'lattice', workspace: 'build', bondPending: null });
  },
  setLatticeGesture(latticeGesture) { set({ latticeGesture }); },
  setLatticeBrush(patch) { set((s) => ({ latticeBrush: { ...s.latticeBrush, ...patch } })); },
  addLattice(l, keepTool = false) {
    const s = get();
    if (!s.commit({ type: 'editLattices', label: `Add lattice ${l.name}`, add: [l] })) return false;
    set({ latticeSelection: { latticeId: l.id, site: null }, selection: [], selectedBonds: [], tool: keepTool ? s.tool : 'select' });
    return true;
  },
  updateLattice(l, label) {
    return get().commit({ type: 'editLattices', label, update: [l] });
  },
  removeLattice(latticeId) {
    const s = get();
    const l = latticesOf(s.doc).find((x) => x.id === latticeId);
    if (!l) return false;
    return s.commit({ type: 'editLattices', label: `Delete lattice ${l.name}`, remove: [latticeId] });
  },
}));

/** Does the lattice still generate this atom (site exists, its cell is included, not a vacancy)? */
function latticeAtomExists(l: LatticeEntity, key: string): boolean {
  const p = parseSiteKey(key);
  return !!p && p.s < l.sites.length && !l.vacancies.includes(key) && hasCell(l.cells, p.i, p.j, p.k);
}

/** Resolve the attachment target from the selection: one terminal atom (leaving) or [anchor, leaving]. */
export function resolveAttachTarget(doc: MoleculeDocument, sel: readonly AtomId[]): { ok: true; anchor: AtomId; leaving: AtomId[] } | { ok: false; message: string } {
  if (sel.length === 1) {
    const nb = neighbors(doc, sel[0]!);
    if (nb.length === 1) return { ok: true, anchor: nb[0]!, leaving: [sel[0]!] };
    return { ok: false, message: 'Select the terminal hydrogen to replace (or select anchor, then the leaving atom).' };
  }
  if (sel.length === 2) {
    const [a, l] = sel as [AtomId, AtomId];
    if (neighbors(doc, a).includes(l) && neighbors(doc, l).length === 1) return { ok: true, anchor: a, leaving: [l] };
    return { ok: false, message: 'Second selected atom must be a terminal atom bonded to the first (anchor).' };
  }
  return { ok: false, message: 'Select the terminal hydrogen to replace before attaching a group.' };
}

const ACTIVE: readonly string[] = ['queued', 'running', 'cancelling'];
/** Geometry whose automatic calculation the user cancelled: not restarted automatically until the geometry changes. */
let suppressedHash: string | null = null;
let autoTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Automatic calculation while building: after each edit settles, RHF runs for the new geometry on the local
 * service. An existing result for exactly this geometry (e.g. after undo) is reused. Structures RHF cannot treat
 * are reported, not changed. A newer geometry supersedes (cancels) an older automatic calculation.
 */
function scheduleAutoScf(): void {
  if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
  const s = useStore.getState();
  const put = (autoScf: AutoScfState) => {
    const a = useStore.getState().autoScf;
    if (a.status !== autoScf.status || a.message !== autoScf.message) useStore.setState({ autoScf });
  };
  const hash = currentHash(s.doc);
  const t = s.scfJob;
  /** Cancel an automatic job for another geometry (it would only produce a stale result). */
  const supersede = () => { if (t?.auto && ACTIVE.includes(t.job.status) && t.snapshotHash !== hash) void api.cancelJob(t.job.id).catch(() => undefined); };
  const latticeReason = latticeComputeMessage(s.doc);
  if (latticeReason) {
    if (t?.auto && ACTIVE.includes(t.job.status)) void api.cancelJob(t.job.id).catch(() => undefined);
    put(s.autoOrbitals ? { status: 'blocked', message: latticeReason } : { status: 'off', message: null });
    return;
  }
  const existing = hash ? [...s.scfOrder].reverse().find((id) => s.scfResults[id]!.snapshot.inputHash === hash) : undefined;
  if (existing && s.autoOrbitals) {
    supersede();
    s.selectScf(existing); // e.g. after undo back to a calculated geometry
    put({ status: 'current', message: null });
    return;
  }
  if (!s.autoOrbitals) { put({ status: 'off', message: null }); return; }
  if (!hash) { supersede(); put({ status: 'idle', message: null }); return; }
  if (s.apiStatus !== 'ok' || !s.caps) { put({ status: 'idle', message: 'Waiting for the compute service.' }); return; }
  const reason = rhfBlockReason(s.doc, s.caps);
  if (reason) { supersede(); put({ status: 'blocked', message: reason }); return; }
  if (suppressedHash === hash) { put({ status: 'idle', message: 'Cancelled for this geometry; choose Calculate orbitals to run it.' }); return; }
  if (t && ACTIVE.includes(t.job.status) && t.snapshotHash === hash) { put({ status: 'running', message: null }); return; }
  put({ status: 'waiting', message: null });
  autoTimer = setTimeout(() => {
    autoTimer = null;
    const st = useStore.getState();
    if (st.autoOrbitals && currentHash(st.doc) === hash) void st.runScf({ auto: true });
  }, AUTO_SCF_DELAY_MS);
}

/** Recently shown volumes, reused when the user returns to a result or orbital (a heatmap is up to a few MB). */
const HEATMAP_CACHE_SIZE = 3;
const DENSITY_CACHE_SIZE = 8;
const heatmapCache = new Map<string, HeatmapData>();
const densityCache = new Map<string, DensityData>();
/** The HOMO is shown once per SCF result in the canonical mode; after Hide it stays hidden. */
let autoShownFor: string | null = null;

function remember<T>(cache: Map<string, T>, key: string, value: T, size: number): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > size) cache.delete(cache.keys().next().value!);
}

/**
 * Fetch what the orbital display needs for the current SCF result: the heatmap (localized orbitals by type and the
 * types of the canonical orbitals) and, in the canonical mode, the shown orbital's |ψ|². The Build step draws no
 * orbitals; with automatic orbitals on, the heatmap is fetched there in the background (decoded in a worker) so the
 * Orbitals step opens without waiting. Results for an edited geometry are never fetched (they would be stale).
 */
async function ensureOrbitalDisplay(): Promise<void> {
  const s = useStore.getState();
  const wf = workflowStatus(s);
  if (!wf.scf || wf.scfStale) return;
  const scf = wf.scf;
  if (s.workspace === 'build' && !s.autoOrbitals) return;
  const heat = loadHeatmapFor(scf.id);
  if (s.workspace === 'build' || s.orbitalMode !== 'canonical') { await heat; return; }
  if (!s.shownOrbitalId && autoShownFor !== scf.id) {
    autoShownFor = scf.id;
    useStore.setState({ shownOrbitalId: `${scf.id}/mo${scf.homoIndex}` });
    await heat;
    return; // the state change runs this again
  }
  await Promise.all([heat, loadShownDensity()]);
}

async function loadHeatmapFor(scfId: string): Promise<void> {
  const s = useStore.getState();
  // A failure is not retried automatically (Retry clears it): edits would otherwise repeat a failing request.
  if (s.heatmap?.scfId === scfId && (s.heatmap.loading || s.heatmap.data || s.heatmap.error)) return;
  const cached = heatmapCache.get(scfId);
  if (cached) { useStore.setState({ heatmap: { scfId, loading: false, data: cached, error: null } }); return; }
  useStore.setState({ heatmap: { scfId, loading: true, data: null, error: null } });
  const mine = () => useStore.getState().heatmap?.scfId === scfId;
  try {
    const data = await loadHeatmap(scfId, HEATMAP_SPACING);
    remember(heatmapCache, scfId, data, HEATMAP_CACHE_SIZE);
    if (mine()) useStore.setState({ heatmap: { scfId, loading: false, data, error: null } });
  } catch (e) {
    if (mine()) useStore.setState({ heatmap: { scfId, loading: false, data: null, error: errText(e) } });
  }
}

/** Load |ψ|² of the shown canonical orbital (cached per orbital; orbital ids include their SCF result id). */
async function loadShownDensity(): Promise<void> {
  const s = useStore.getState();
  const orbitalId = s.shownOrbitalId;
  const scfId = s.currentScfId;
  if (!orbitalId || !scfId || s.orbitalMode !== 'canonical') return;
  if (s.density?.orbitalId === orbitalId && (s.density.loading || s.density.data || s.density.error)) return;
  const cached = densityCache.get(orbitalId);
  if (cached) { useStore.setState({ density: { orbitalId, loading: false, data: cached, error: null } }); return; }
  useStore.setState({ density: { orbitalId, loading: true, data: null, error: null } });
  const mine = () => useStore.getState().density?.orbitalId === orbitalId;
  try {
    const data = await loadDensity(scfId, orbitalId, HEATMAP_SPACING);
    remember(densityCache, orbitalId, data, DENSITY_CACHE_SIZE);
    if (mine()) useStore.setState({ density: { orbitalId, loading: false, data, error: null } });
  } catch (e) {
    if (mine()) useStore.setState({ density: { orbitalId, loading: false, data: null, error: errText(e) } });
  }
}

/** Poll one job until it reaches a terminal state. Late results never silently replace current ones. */
async function pollJob(kind: 'scf' | 'ham', jobId: string): Promise<void> {
  const st = useStore.getState;
  for (;;) {
    await new Promise((r) => setTimeout(r, 300));
    const track = kind === 'scf' ? st().scfJob : st().hamJob;
    if (!track || track.job.id !== jobId) return; // superseded by a newer calculation (already cancelled)
    let job: JobEnvelope;
    try { job = await api.getJob(jobId); } catch (e) {
      if (track.auto) useStore.setState({ autoScf: { status: 'failed', message: `Lost contact with the calculation: ${errText(e)}` } });
      else st().toast('error', `Lost contact with job ${jobId}: ${errText(e)}`);
      useStore.setState(kind === 'scf' ? { scfJob: null } : { hamJob: null });
      return;
    }
    const now = kind === 'scf' ? st().scfJob : st().hamJob;
    if (!now || now.job.id !== jobId) return;
    useStore.setState(kind === 'scf' ? { scfJob: { ...track, job } } : { hamJob: { ...track, job } });
    if (ACTIVE.includes(job.status)) continue;
    if (job.status === 'succeeded' && job.resultId) {
      try {
        if (kind === 'scf') await onScfResult(job.resultId, !!track.auto); else await onHamResult(job.resultId);
      } catch (e) { st().toast('error', errText(e)); }
    } else if (job.status === 'cancelled') {
      // Automatic runs the app dropped itself (newer edit, structure became invalid) end quietly.
      if (!track.auto || suppressedHash === track.snapshotHash) st().toast('info', 'Calculation cancelled. No result was published.');
      if (track.auto) scheduleAutoScf();
    } else {
      const msg = `${job.status === 'nonconverged' ? 'Not converged' : 'Failed'}: ${job.error?.message ?? 'unknown error'}${job.error?.suggestion ? ` ${job.error.suggestion}` : ''}`;
      if (track.auto) useStore.setState({ autoScf: { status: 'failed', message: msg } });
      else st().toast('error', msg);
    }
    return;
  }
}

async function onScfResult(id: string, auto = false): Promise<void> {
  const scf = await api.getScfResult(id);
  const s = useStore.getState();
  const isCurrent = scf.snapshot.inputHash === currentHash(s.doc);
  useStore.setState((x) => ({ scfResults: { ...x.scfResults, [id]: scf }, scfOrder: x.scfOrder.includes(id) ? x.scfOrder : [...x.scfOrder, id] }));
  if (isCurrent) {
    s.selectScf(id);
    if (auto) useStore.setState({ autoScf: { status: 'current', message: null } });
    else s.toast('success', `RHF converged: E = ${scf.energies.total.toFixed(8)} Ha (${scf.iterations ?? '?'} cycles).`);
  } else if (!auto) {
    s.toast('warning', 'A calculation finished for an earlier geometry. It is kept in history, marked stale, and was not applied to the current structure.');
  }
}

async function onHamResult(id: string): Promise<void> {
  const ham = await api.getHamiltonianResult(id);
  const s = useStore.getState();
  useStore.setState((x) => ({ hamResults: { ...x.hamResults, [id]: ham }, hamOrder: x.hamOrder.includes(id) ? x.hamOrder : [...x.hamOrder, id] }));
  const scf = s.scfResults[ham.scfResultId];
  if (scf && scf.snapshot.inputHash === currentHash(s.doc) && s.currentScfId === ham.scfResultId) {
    s.selectHam(id);
    s.toast('success', `${ham.activeSpace.label} Hamiltonian ready: ${ham.nQubits} qubits, ${ham.pauli.termCount} Pauli terms (validation ${ham.diagnostics.validation}).`);
  } else {
    s.toast('warning', 'A Hamiltonian finished for an SCF result that is no longer current; kept in history as stale.');
  }
}

/** Selections restricted to atoms, bonds and lattices that still exist in `doc` (after commit, undo or redo). */
function liveSelection(doc: MoleculeDocument, s: Pick<AppState, 'selection' | 'selectedBonds' | 'latticeSelection'>): Pick<AppState, 'selection' | 'selectedBonds' | 'latticeSelection'> {
  const atoms = new Set(doc.graph.atoms.map((a) => a.id));
  const bonds = new Set(doc.graph.bonds.map((b) => b.id));
  const ls = s.latticeSelection;
  const l = ls ? latticesOf(doc).find((x) => x.id === ls.latticeId) : undefined;
  const latticeSelection = ls && l ? { latticeId: l.id, site: ls.site && latticeAtomExists(l, ls.site) ? ls.site : null } : null;
  return { selection: s.selection.filter((x) => atoms.has(x)), selectedBonds: s.selectedBonds.filter((x) => bonds.has(x)), latticeSelection };
}

/** Bonds shown as selected: explicit box-selected bonds plus bonds between two selected atoms. */
export function selectedBondSet(s: Pick<AppState, 'doc' | 'selection' | 'selectedBonds'>): Set<BondId> {
  const atoms = new Set(s.selection);
  const out = new Set(s.selectedBonds);
  for (const b of s.doc.graph.bonds) if (atoms.has(b.atomA) && atoms.has(b.atomB)) out.add(b.id);
  return out;
}

/** Positions to render: committed positions + transient drag/rotation/preview overlays. */
export function displayPositions(s: Pick<AppState, 'doc' | 'drag' | 'preview' | 'rotation'>): Record<AtomId, Vec3> {
  if (s.preview?.kind === 'setDistance') return previewPositions(s.doc, s.preview.command);
  if (!s.drag && !s.rotation) return s.doc.conformer.cartPosByAtomId as Record<AtomId, Vec3>;
  const out: Record<AtomId, Vec3> = { ...s.doc.conformer.cartPosByAtomId };
  if (s.drag) for (const id of s.drag.atomIds) if (out[id]) out[id] = add(out[id]!, s.drag.delta);
  if (s.rotation) for (const id of s.rotation.atomIds) if (out[id]) out[id] = rotateAbout(out[id]!, s.rotation.pivot, s.rotation.matrix);
  return out;
}

/** A bundled library entry, or a catalog molecule that has been loaded (previews only exist for loaded entries). */
export function libraryEntry(id: string): LibraryEntry | undefined {
  return libraryEntryIfLoaded(id);
}

/** Dependency status for workflow indicators. */
export function workflowStatus(s: AppState) {
  const hash = currentHash(s.doc);
  const scf = s.currentScfId ? s.scfResults[s.currentScfId] ?? null : null;
  const ham = s.currentHamId ? s.hamResults[s.currentHamId] ?? null : null;
  // Calculations treat isolated molecules: while the project holds lattices no result describes it.
  const lattices = latticesOf(s.doc).length > 0;
  const scfStale = !!scf && (scf.snapshot.inputHash !== hash || lattices);
  const hamStale = !!ham && (scfStale || ham.scfResultId !== s.currentScfId);
  return { hash, scf, ham, scfStale, hamStale, lattices };
}

/**
 * What the 3D view draws for orbitals: the bonding heatmap, |ψ|² of the shown canonical orbital, or nothing (Build
 * step, no current result, a failed load, atoms moving). While it draws one, atoms are shown as element labels only.
 */
export type OrbitalScene = 'heatmap' | 'density' | null;
export function orbitalScene(s: AppState): OrbitalScene {
  if (s.workspace === 'build' || s.drag || s.rotation || s.preview) return null;
  const wf = workflowStatus(s);
  if (!wf.scf || wf.scfStale) return null;
  if (s.orbitalMode === 'bonding') return s.heatmap?.scfId === wf.scf.id && !s.heatmap.error ? 'heatmap' : null;
  return s.shownOrbitalId && s.density?.orbitalId === s.shownOrbitalId && !s.density.error ? 'density' : null;
}

// Automatic calculation follows the committed structure (never transient drags or previews), the setting and the service.
useStore.subscribe((s, prev) => {
  if (s.doc !== prev.doc || s.autoOrbitals !== prev.autoOrbitals || s.apiStatus !== prev.apiStatus || s.caps !== prev.caps || s.scfOrder !== prev.scfOrder) scheduleAutoScf();
});
// Display data follows the current result, workspace and display mode.
useStore.subscribe((s, prev) => {
  if (s.currentScfId !== prev.currentScfId || s.doc !== prev.doc || s.workspace !== prev.workspace || s.orbitalMode !== prev.orbitalMode
    || s.shownOrbitalId !== prev.shownOrbitalId || s.autoOrbitals !== prev.autoOrbitals
    || (s.heatmap === null && prev.heatmap !== null) || (s.density === null && prev.density !== null)) void ensureOrbitalDisplay();
});

export { applyCommand };
