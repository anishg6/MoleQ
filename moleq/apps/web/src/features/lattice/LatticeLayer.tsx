/**
 * Crystal lattices in the 3D view (loaded only when the project holds a lattice or the Lattice tool is on).
 * A derived view of the kernel's lattice entities: atoms are expanded from each cell, its basis and its included
 * cells, and drawn as instanced spheres; sticks join atoms closer than the lattice's stick cutoff (a drawing aid).
 *
 * Gestures (transient until pointer-up, which commits one kernel command; Esc cancels):
 * - Lattice tool: click the grid to place the chosen lattice's first block, or drag to lay out cells along its
 *   in-plane axes, like laying out a wall; Shift keeps the tool.
 * - Face handles (Select tool, selected lattice): drag a handle to add or remove whole layers of cells.
 * - Paint cells tool: drag over the lattice's plane to add (or erase) the cells under the pointer.
 * - Select tool: press an atom to select it (and its lattice); drag to move the lattice.
 */
import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  MAX_LATTICE_ATOMS, addCells, cellCount, displayBonds, documentLatticeAtomCount, expandLattice, extendCells, latticeAtomCount, latticePoint, latticesOf,
  mintIds, parseSiteKey, pruneSiteEdits, removeCells, siteKey, translateLattice, type LatticeAtoms, type LatticeEntity, type Vec3,
} from '@moleq/kernel';
import { ATOM_DISPLAY_FRACTION } from '@moleq/chemistry-data';
import { createLatticeEntity, elementSymbol, latticeElementColor, vdwRadius } from '@moleq/lattice';
import { useStore, type CellRange, type LatticeGesture } from '../../app/store';
import { claimPointer, pointerClaimed } from '../viewer/pointerClaim';
import { ERROR, LATTICE_OUTLINE, PRIMARY } from '../viewer/viewColors';
import {
  AXIS_NAME, blockEdges, cellAtPoint, cellBoxEdges, cellEdges, cellsBetween, extendLimits, faceCentre, gestureLattice, handlePosition,
  paintPlane, pickAtom, placementRange, rangeCells, rangeCount, rayPlane, type Ray,
} from './latticeView';

type Int3 = [number, number, number];
const ZERO: Vec3 = [0, 0, 0];
const NO_ATOMS: LatticeAtoms = { count: 0, positions: new Float64Array(0), atomicNumbers: new Uint16Array(0), cells: new Int32Array(0), sites: new Uint32Array(0) };
const NO_RAYCAST = () => null;
/** Stick (half-cylinder) radius and selection halo factor: the molecule's compact sizes (viewport-display-rules §3). */
const STICK_RADIUS = 0.07;
const HALO = 1.32;
/** Pairs drawn as cylinders; beyond this, as lines. At most MAX_STICKS pairs are drawn at all. */
const CYLINDER_STICKS = 60_000;
const MAX_STICKS = 600_000;
/** Cell outlines of the selected lattice are drawn up to this many cells (the bounding block otherwise). */
const OUTLINE_CELLS = 2048;
/** A placement ghost shows atoms up to this many (outlines beyond). */
const GHOST_ATOMS = 40_000;
/** Placement snaps to the 0.1 Å subgrid, like atom placement. */
const snap = (v: number) => Math.round(v * 10) / 10;

const SPHERE = {
  high: new THREE.SphereGeometry(1, 20, 14),
  medium: new THREE.IcosahedronGeometry(1, 2),
  low: new THREE.IcosahedronGeometry(1, 1),
};
const STICK = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const colors = new Map<number, THREE.Color>();
/** MoleQ atom colour standard (data/lattice/element-colors.json, generated from the editor's standard). */
function colorOf(z: number): THREE.Color {
  let c = colors.get(z);
  if (!c) { c = new THREE.Color(latticeElementColor(z)); colors.set(z, c); }
  return c;
}
/** Display radius: the molecule rule, 0.16 × the van der Waals radius. */
const radiusOf = (z: number) => ATOM_DISPLAY_FRACTION * vdwRadius(z);

/** What is drawn now (gesture applied), for picking. */
const rendered = new Map<string, { l: LatticeEntity; atoms: LatticeAtoms; offset: Vec3 }>();
const st = () => useStore.getState();

export default function LatticeLayer() {
  const doc = useStore((s) => s.doc);
  const gesture = useStore((s) => s.latticeGesture);
  const sel = useStore((s) => s.latticeSelection);
  const tool = useStore((s) => s.tool);
  const workspace = useStore((s) => s.workspace);
  const lattices = latticesOf(doc);
  const selected = sel ? lattices.find((l) => l.id === sel.latticeId) ?? null : null;
  const handles = tool === 'select' && workspace === 'build' && selected && (!gesture || gesture.kind === 'extend');
  return (
    <group>
      {lattices.map((l) => (
        <GestureLattice key={l.id} l={l} gesture={gesture} selected={sel?.latticeId === l.id} site={sel?.latticeId === l.id ? sel.site : null} />
      ))}
      {tool === 'lattice' && <PlacementTool />}
      {tool === 'paint' && selected && <PaintTool l={selected} />}
      {handles && <ExtendHandles l={selected} gesture={gesture} />}
      <PickController />
    </group>
  );
}

/* ---------------------------------------------------------------- drawing */

function GestureLattice({ l, gesture, selected, site }: { l: LatticeEntity; gesture: LatticeGesture | null; selected: boolean; site: string | null }) {
  const targeted = gesture && gesture.kind !== 'place' && gesture.latticeId === l.id ? gesture : null;
  const shown = useMemo(() => (targeted && targeted.kind !== 'move' ? gestureLattice(l, targeted) : l), [l, targeted]);
  const offset = targeted?.kind === 'move' ? targeted.delta : ZERO;
  return <LatticeView l={shown} offset={offset} selected={selected} site={site} />;
}

const LatticeView = memo(function LatticeView({ l, offset, selected, site, ghost, overLimit, hideAtoms }: {
  l: LatticeEntity; offset: Vec3; selected?: boolean; site?: string | null; ghost?: boolean; overLimit?: boolean; hideAtoms?: boolean;
}) {
  // Atoms relative to the origin: moving the lattice moves the group, without expanding it again.
  const atoms = useMemo(() => (hideAtoms ? NO_ATOMS : expandLattice({ ...l, origin: ZERO })), [l, hideAtoms]);
  const sticks = useMemo(() => displayBonds(atoms.positions, atoms.count, hideAtoms ? 0 : l.bondCutoff, MAX_STICKS), [atoms, l.bondCutoff, hideAtoms]);
  useEffect(() => {
    if (ghost) return;
    rendered.set(l.id, { l, atoms, offset });
    return () => { if (rendered.get(l.id)?.atoms === atoms) rendered.delete(l.id); };
  }, [l, atoms, offset, ghost]);
  const position = useMemo(() => [l.origin[0] + offset[0], l.origin[1] + offset[1], l.origin[2] + offset[2]] as THREE.Vector3Tuple, [l.origin, offset]);
  return (
    <group position={position}>
      {!hideAtoms && <AtomInstances atoms={atoms} ghost={!!ghost} overLimit={!!overLimit} />}
      {!hideAtoms && sticks.pairs.length > 0 && <Sticks atoms={atoms} pairs={sticks.pairs} ghost={!!ghost} />}
      <CellOutline l={l} selected={!!selected} ghost={!!ghost} overLimit={!!overLimit} />
      {site && <SiteHalo atoms={atoms} l={l} site={site} />}
    </group>
  );
});

function AtomInstances({ atoms, ghost, overLimit }: { atoms: LatticeAtoms; ghost: boolean; overLimit: boolean }) {
  const count = atoms.count;
  const geometry = count <= 8000 ? SPHERE.high : count <= 60_000 ? SPHERE.medium : SPHERE.low;
  const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
  const material = useMemo(() => new THREE.MeshStandardMaterial({
    roughness: 0.5, metalness: 0, transparent: ghost, opacity: ghost ? 0.5 : 1, depthWrite: !ghost,
    emissive: new THREE.Color(ghost ? (overLimit ? ERROR : PRIMARY) : '#000000'), emissiveIntensity: ghost ? 0.4 : 0,
  }), [ghost, overLimit]);
  useEffect(() => () => material.dispose(), [material]);
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const mat = new THREE.Matrix4();
    for (let n = 0; n < count; n++) {
      const z = atoms.atomicNumbers[n]!;
      const r = radiusOf(z);
      mat.makeScale(r, r, r).setPosition(atoms.positions[3 * n]!, atoms.positions[3 * n + 1]!, atoms.positions[3 * n + 2]!);
      m.setMatrixAt(n, mat);
      m.setColorAt(n, colorOf(z));
    }
    m.count = count;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [atoms, count, capacity, geometry, material]);
  return <instancedMesh key={`${capacity}:${geometry.uuid}:${material.uuid}`} ref={ref} args={[geometry, material, capacity]} raycast={NO_RAYCAST} />;
}

/** Sticks: each half takes the colour of its atom, like the molecule's bonds. */
function Sticks({ atoms, pairs, ghost }: { atoms: LatticeAtoms; pairs: Uint32Array; ghost: boolean }) {
  return pairs.length / 2 <= CYLINDER_STICKS ? <StickCylinders atoms={atoms} pairs={pairs} ghost={ghost} /> : <StickLines atoms={atoms} pairs={pairs} />;
}

function StickCylinders({ atoms, pairs, ghost }: { atoms: LatticeAtoms; pairs: Uint32Array; ghost: boolean }) {
  const count = pairs.length; // two halves per pair
  const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(Math.max(1, count))));
  const material = useMemo(() => new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0, transparent: ghost, opacity: ghost ? 0.45 : 1, depthWrite: !ghost }), [ghost]);
  useEffect(() => () => material.dispose(), [material]);
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const p = atoms.positions;
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), dir = new THREE.Vector3(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    for (let k = 0; k < pairs.length; k += 2) {
      const a = pairs[k]!, b = pairs[k + 1]!;
      const dx = p[3 * b]! - p[3 * a]!, dy = p[3 * b + 1]! - p[3 * a + 1]!, dz = p[3 * b + 2]! - p[3 * a + 2]!;
      const len = Math.hypot(dx, dy, dz);
      q.setFromUnitVectors(Y_AXIS, dir.set(dx / len, dy / len, dz / len));
      scl.set(STICK_RADIUS, len / 2, STICK_RADIUS);
      for (let h = 0; h < 2; h++) {
        const t = 0.25 + 0.5 * h;
        pos.set(p[3 * a]! + dx * t, p[3 * a + 1]! + dy * t, p[3 * a + 2]! + dz * t);
        m.setMatrixAt(k + h, mat.compose(pos, q, scl));
        m.setColorAt(k + h, colorOf(atoms.atomicNumbers[h ? b : a]!));
      }
    }
    m.count = count;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
  }, [atoms, pairs, count, capacity, material]);
  return <instancedMesh key={`${capacity}:${material.uuid}`} ref={ref} args={[STICK, material, capacity]} raycast={NO_RAYCAST} />;
}

function StickLines({ atoms, pairs }: { atoms: LatticeAtoms; pairs: Uint32Array }) {
  const geometry = useMemo(() => {
    const p = atoms.positions;
    const pos = new Float32Array(pairs.length * 6), col = new Float32Array(pairs.length * 6);
    for (let k = 0; k < pairs.length; k += 2) {
      const a = pairs[k]!, b = pairs[k + 1]!;
      const ca = colorOf(atoms.atomicNumbers[a]!), cb = colorOf(atoms.atomicNumbers[b]!);
      const mid = [0, 1, 2].map((i) => (p[3 * a + i]! + p[3 * b + i]!) / 2);
      const o = k * 6;
      for (let i = 0; i < 3; i++) {
        pos[o + i] = p[3 * a + i]!; pos[o + 3 + i] = mid[i]!; pos[o + 6 + i] = mid[i]!; pos[o + 9 + i] = p[3 * b + i]!;
      }
      col.set([ca.r, ca.g, ca.b, ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cb.r, cb.g, cb.b], o);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }, [atoms, pairs]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <lineSegments geometry={geometry} raycast={NO_RAYCAST}><lineBasicMaterial vertexColors /></lineSegments>;
}

function Segments({ edges, color, opacity }: { edges: Float32Array; color: string; opacity: number }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(edges, 3));
    return g;
  }, [edges]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} raycast={NO_RAYCAST} renderOrder={2}>
      <lineBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </lineSegments>
  );
}

/** Unit-cell outlines: every cell of the selected lattice (up to OUTLINE_CELLS), otherwise the bounding block. */
function CellOutline({ l, selected, ghost, overLimit }: { l: LatticeEntity; selected: boolean; ghost: boolean; overLimit: boolean }) {
  const detailed = selected || ghost;
  const edges = useMemo(() => (detailed ? cellEdges(l, OUTLINE_CELLS) : null) ?? blockEdges(l), [l, detailed]);
  const color = overLimit ? ERROR : detailed ? PRIMARY : LATTICE_OUTLINE;
  return <Segments edges={edges} color={color} opacity={selected ? 0.8 : ghost ? 0.75 : 0.45} />;
}

/** Halo and label of the selected atom of a lattice. */
function SiteHalo({ atoms, l, site }: { atoms: LatticeAtoms; l: LatticeEntity; site: string }) {
  const index = useMemo(() => {
    const p = parseSiteKey(site);
    if (!p) return -1;
    for (let n = 0; n < atoms.count; n++) {
      if (atoms.sites[n] === p.s && atoms.cells[3 * n] === p.i && atoms.cells[3 * n + 1] === p.j && atoms.cells[3 * n + 2] === p.k) return n;
    }
    return -1;
  }, [atoms, site]);
  if (index < 0) return null;
  const z = atoms.atomicNumbers[index]!;
  const pos: THREE.Vector3Tuple = [atoms.positions[3 * index]!, atoms.positions[3 * index + 1]!, atoms.positions[3 * index + 2]!];
  const s = l.sites[atoms.sites[index]!];
  return (
    <group position={pos}>
      <mesh geometry={SPHERE.high} scale={radiusOf(z) * HALO} raycast={NO_RAYCAST}>
        <meshBasicMaterial color={PRIMARY} transparent opacity={0.45} side={THREE.BackSide} depthWrite={false} />
      </mesh>
      <Html zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <span className="atom-label sel" data-testid="lattice-atom-label">
          {elementSymbol(z)}{s?.label ? ` · ${s.label}` : ''} · cell ({atoms.cells[3 * index]}, {atoms.cells[3 * index + 1]}, {atoms.cells[3 * index + 2]})
        </span>
      </Html>
    </group>
  );
}

/* ------------------------------------------------------------ pointer math */

function useScreen() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  return useMemo(() => {
    const raycaster = new THREE.Raycaster();
    const rayAt = (cx: number, cy: number): Ray => {
      const r = gl.domElement.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
      const o = raycaster.ray.origin, d = raycaster.ray.direction;
      return { origin: [o.x, o.y, o.z], dir: [d.x, d.y, d.z] };
    };
    const toScreen = (p: Vec3): [number, number] => {
      const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
      const r = gl.domElement.getBoundingClientRect();
      return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
    };
    return { rayAt, toScreen };
  }, [camera, gl]);
}

/** Window listeners for one pointer gesture, removed together; Esc cancels. */
function trackPointer(handlers: { move(e: PointerEvent): void; end(commit: boolean, e: PointerEvent | null): void }): void {
  const move = (e: PointerEvent) => handlers.move(e);
  const up = (e: PointerEvent) => { stop(); handlers.end(true, e); };
  const cancel = () => { stop(); handlers.end(false, null); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') cancel(); };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key);
}

const atomsElsewhere = (l: LatticeEntity) => documentLatticeAtomCount(st().doc) - latticeAtomCount(l);
const limitText = `the limit is ${MAX_LATTICE_ATOMS.toLocaleString('en-US')} lattice atoms per project`;

/* -------------------------------------------------------------- placement */

const sameRange = (a: CellRange, b: CellRange) => a.min.every((x, i) => x === b.min[i]) && a.max.every((x, i) => x === b.max[i]);

function PlacementTool() {
  const draft = useStore((s) => s.latticeDraft);
  const gesture = useStore((s) => s.latticeGesture);
  const planeZ = useStore((s) => s.planeZ);
  const doc = useStore((s) => s.doc);
  const gl = useThree((s) => s.gl);
  const { rayAt } = useScreen();
  const place = gesture?.kind === 'place' ? gesture : null;
  const rangeKey = place ? `${place.min.join(',')}:${place.max.join(',')}` : '';
  // The ghost is built at the origin and moved with the pointer, so hovering does not rebuild it.
  const ghost = useMemo(() => {
    if (!draft || !place) return null;
    return createLatticeEntity({ id: 'ghost', template: { id: draft.templateId, name: draft.templateName }, params: draft.params, generated: draft.generated, origin: ZERO, cells: rangeCells(place) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt when the cell range changes, not when the pointer moves
  }, [draft, rangeKey]);

  useEffect(() => {
    const el = gl.domElement;
    const hit = (e: PointerEvent): Vec3 | null => rayPlane(rayAt(e.clientX, e.clientY), { point: [0, 0, planeZ], normal: [0, 0, 1] });
    const firstBlock = (): CellRange => {
      const b = st().latticeDraft!.generated.block;
      return { min: [0, 0, 0], max: [b[0] - 1, b[1] - 1, b[2] - 1] };
    };
    let pressed: { origin: Vec3; x0: number; y0: number; moved: boolean } | null = null;
    const hover = (e: PointerEvent) => {
      if (pressed || !st().latticeDraft) return;
      const p = hit(e);
      if (p) st().setLatticeGesture({ kind: 'place', origin: [snap(p[0]), snap(p[1]), planeZ], dragging: false, ...firstBlock() });
    };
    const leave = () => { if (!pressed && st().latticeGesture?.kind === 'place') st().setLatticeGesture(null); };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.altKey || !st().latticeDraft) return;
      const p = hit(e);
      if (!p) return;
      claimPointer();
      const origin: Vec3 = [snap(p[0]), snap(p[1]), planeZ];
      pressed = { origin, x0: e.clientX, y0: e.clientY, moved: false };
      st().setLatticeGesture({ kind: 'place', origin, dragging: true, ...firstBlock() });
      trackPointer({
        move(ev) {
          if (!pressed) return;
          if (!pressed.moved && Math.hypot(ev.clientX - pressed.x0, ev.clientY - pressed.y0) < 4) return;
          pressed.moved = true;
          const q = hit(ev);
          const g = st().latticeDraft?.generated;
          if (!q || !g) return;
          const r = placementRange(g.cell, g.periodic, g.block, [q[0] - pressed.origin[0], q[1] - pressed.origin[1], 0]);
          const cur = st().latticeGesture;
          if (cur?.kind === 'place' && sameRange(cur, r)) return;
          st().setLatticeGesture({ kind: 'place', origin: pressed.origin, dragging: true, ...r });
        },
        end(commit, ev) {
          const g = st().latticeGesture;
          pressed = null;
          st().setLatticeGesture(null);
          if (commit && g?.kind === 'place' && g.dragging) placeDraft(g.origin, g, !!ev?.shiftKey);
        },
      });
    };
    el.addEventListener('pointermove', hover);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', hover);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerleave', leave);
    };
  }, [gl, rayAt, planeZ]);

  if (!draft || !place || !ghost) return null;
  const atoms = rangeCount(place) * draft.generated.sites.length;
  const over = documentLatticeAtomCount(doc) + atoms > MAX_LATTICE_ATOMS;
  const dims = [0, 1, 2].filter((i) => draft.generated.periodic[i]).map((i) => place.max[i]! - place.min[i]! + 1);
  const far = latticePoint(ghost, [place.max[0] + 1, place.max[1] + 1, place.min[2]]);
  return (
    <group>
      <LatticeView l={ghost} offset={place.origin} ghost overLimit={over} hideAtoms={atoms > GHOST_ATOMS} />
      <Html position={[far[0] + place.origin[0], far[1] + place.origin[1], far[2] + place.origin[2]]} zIndexRange={[12, 0]} style={{ pointerEvents: 'none' }}>
        <span className={`atom-label lattice-ghost-label${over ? ' over' : ''}`} data-testid="lattice-ghost-label">
          {dims.join(' × ')} cell{dims.reduce((a, b) => a * b, 1) === 1 ? '' : 's'} · {atoms.toLocaleString('en-US')} atoms
          {over ? ` · too many: ${limitText}` : ''}
        </span>
      </Html>
    </group>
  );
}

/** Commit the draft at a point with a cell range (one undo step). */
function placeDraft(origin: Vec3, range: CellRange, keepTool: boolean): void {
  const s = st();
  const d = s.latticeDraft;
  if (!d) return;
  const atoms = rangeCount(range) * d.generated.sites.length;
  if (documentLatticeAtomCount(s.doc) + atoms > MAX_LATTICE_ATOMS) {
    s.toast('error', `Not placed: ${atoms.toLocaleString('en-US')} atoms would exceed ${limitText}. Lay out fewer cells.`);
    return;
  }
  const [id] = mintIds(s.doc, 'l', 1);
  const l = createLatticeEntity({ id: id!, template: { id: d.templateId, name: d.templateName }, params: d.params, generated: d.generated, origin, cells: rangeCells(range) });
  s.addLattice(l, keepTool);
}

/* ------------------------------------------------------------- face drags */

function ExtendHandles({ l, gesture }: { l: LatticeEntity; gesture: LatticeGesture | null }) {
  const shown = useMemo(() => gestureLattice(l, gesture), [l, gesture]);
  const axes = ([0, 1, 2] as const).filter((i) => l.periodic[i]);
  return (
    <>
      {axes.flatMap((axis) => ([1, -1] as const).map((side) => {
        const active = gesture?.kind === 'extend' && gesture.axis === axis && gesture.side === side ? gesture.n : null;
        return <Handle key={`${axis}${side}`} l={l} shown={shown} axis={axis} side={side} active={active} />;
      }))}
    </>
  );
}

function Handle({ l, shown, axis, side, active }: { l: LatticeEntity; shown: LatticeEntity; axis: 0 | 1 | 2; side: 1 | -1; active: number | null }) {
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const { toScreen } = useScreen();
  const pos = handlePosition(shown, axis, side);
  const name = `${side > 0 ? '+' : '−'}${AXIS_NAME[axis]}`;
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    claimPointer();
    // Pointer motion along the axis as drawn on screen, in cells: one cell per projected cell length.
    const c = faceCentre(l, axis, side);
    const a = l.cell[axis];
    const s0 = toScreen(c), s1 = toScreen([c[0] + a[0], c[1] + a[1], c[2] + a[2]]);
    const sx = s1[0] - s0[0], sy = s1[1] - s0[1];
    const len2 = sx * sx + sy * sy;
    if (len2 < 16) { st().toast('info', `${AXIS_NAME[axis]} points almost straight at you: turn the view to drag this face.`); return; }
    const { lo, hi } = extendLimits(l, axis, side, MAX_LATTICE_ATOMS, atomsElsewhere(l));
    const x0 = e.clientX, y0 = e.clientY;
    let n = 0, capped = false;
    if (controls) controls.enabled = false;
    st().setLatticeGesture({ kind: 'extend', latticeId: l.id, axis, side, n: 0 });
    trackPointer({
      move(ev) {
        const t = ((ev.clientX - x0) * sx + (ev.clientY - y0) * sy) / len2;
        const raw = Math.round(side * t);
        const m = Math.max(lo, Math.min(hi, raw));
        capped = raw > hi;
        if (m !== n) { n = m; st().setLatticeGesture({ kind: 'extend', latticeId: l.id, axis, side, n }); }
      },
      end(commit) {
        if (controls) controls.enabled = true;
        const g = st().latticeGesture;
        st().setLatticeGesture(null);
        if (!commit || g?.kind !== 'extend' || g.latticeId !== l.id || g.n === 0) return;
        const cur = latticesOf(st().doc).find((x) => x.id === l.id);
        if (!cur) return;
        const next = pruneSiteEdits({ ...cur, cells: extendCells(cur.cells, axis, side, g.n) });
        const what = Math.abs(g.n) === 1 ? 'layer' : 'layers';
        st().updateLattice(next, g.n > 0 ? `Extend ${cur.name} by ${g.n} ${what} along ${name}` : `Remove ${-g.n} ${what} of ${cur.name} at ${name}`);
        if (capped) st().toast('warning', `Extension stopped at the atom limit (${limitText}).`);
      },
    });
  };
  return (
    <Html position={pos} center zIndexRange={[30, 0]}>
      <button type="button" className={`lattice-handle${active !== null ? ' active' : ''}`} onPointerDown={onPointerDown}
        title={`Drag along ${name} to add or remove whole layers of cells (Esc cancels)`} aria-label={`Extend or shrink along ${name}`}
        data-testid={`lattice-handle-${axis}${side > 0 ? 'p' : 'm'}`}>
        {name}{active ? <span className="count">{active > 0 ? ` +${active}` : ` ${active}`}</span> : null}
      </button>
    </Html>
  );
}

/* ------------------------------------------------------------------ brush */

function PaintTool({ l }: { l: LatticeEntity }) {
  const brush = useStore((s) => s.latticeBrush);
  const gl = useThree((s) => s.gl);
  const { rayAt } = useScreen();
  const [hover, setHover] = useState<Int3 | null>(null);
  useEffect(() => {
    const el = gl.domElement;
    const cellUnder = (e: PointerEvent): Int3 | null => {
      const ray = rayAt(e.clientX, e.clientY);
      const plane = paintPlane(l, brush.layer, ray.dir);
      const p = plane ? rayPlane(ray, plane) : null;
      return p ? cellAtPoint(l, p, brush.layer) : null;
    };
    let stroke: { last: Int3; cells: Int3[]; seen: Set<string> } | null = null;
    const move = (e: PointerEvent) => {
      if (stroke) return;
      const c = cellUnder(e);
      setHover((h) => (c && h && c.every((x, i) => x === h[i]) ? h : c));
    };
    const leave = () => { if (!stroke) setHover(null); };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.altKey) return;
      const c = cellUnder(e);
      if (!c) return;
      claimPointer();
      stroke = { last: c, cells: [c], seen: new Set([c.join(',')]) };
      st().setLatticeGesture({ kind: 'paint', latticeId: l.id, mode: brush.mode, cells: [c] });
      trackPointer({
        move(ev) {
          if (!stroke) return;
          const c2 = cellUnder(ev);
          if (!c2) return;
          setHover(c2);
          let added = false;
          for (const x of cellsBetween(stroke.last, c2)) {
            const k = x.join(',');
            if (!stroke.seen.has(k)) { stroke.seen.add(k); stroke.cells.push(x); added = true; }
          }
          stroke.last = c2;
          if (added) st().setLatticeGesture({ kind: 'paint', latticeId: l.id, mode: brush.mode, cells: [...stroke.cells] });
        },
        end(commit) {
          stroke = null;
          const g = st().latticeGesture;
          st().setLatticeGesture(null);
          if (commit && g?.kind === 'paint' && g.latticeId === l.id) commitPaint(l, g);
        },
      });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('pointerdown', down);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('pointerdown', down);
    };
  }, [gl, rayAt, l, brush]);
  const edges = useMemo(() => (hover ? cellBoxEdges(l, hover) : null), [l, hover]);
  if (!edges) return null;
  return (
    <group position={l.origin as unknown as THREE.Vector3Tuple}>
      <Segments edges={edges} color={brush.mode === 'add' ? PRIMARY : ERROR} opacity={0.95} />
    </group>
  );
}

function commitPaint(l: LatticeEntity, g: Extract<LatticeGesture, { kind: 'paint' }>): void {
  const s = st();
  const cur = latticesOf(s.doc).find((x) => x.id === l.id);
  if (!cur) return;
  const cells = g.mode === 'add' ? addCells(cur.cells, g.cells) : removeCells(cur.cells, g.cells);
  const delta = cellCount(cells) - cellCount(cur.cells);
  if (delta === 0) return;
  if (!cells.length) { s.toast('warning', 'A lattice keeps at least one cell: use Delete lattice to remove it.'); return; }
  const next = pruneSiteEdits({ ...cur, cells });
  if (atomsElsewhere(cur) + latticeAtomCount(next) > MAX_LATTICE_ATOMS) { s.toast('error', `Not painted: ${limitText}.`); return; }
  s.updateLattice(next, delta > 0 ? `Add ${delta} cell${delta === 1 ? '' : 's'} to ${cur.name}` : `Erase ${-delta} cell${delta === -1 ? '' : 's'} of ${cur.name}`);
}

/* ------------------------------------------------------- picking and moving */

function PickController() {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { enabled: boolean } | null;
  const connected = useThree((s) => s.events.connected) as HTMLElement | false | undefined;
  const { rayAt } = useScreen();
  useEffect(() => {
    const el = connected || gl.domElement;
    // Bubble phase, registered after the 3D view's own handlers: a press that a molecule atom or a gizmo claimed is theirs.
    const onDown = (e: PointerEvent) => {
      const s = st();
      if (e.button !== 0 || e.altKey || s.tool !== 'select' || pointerClaimed() || s.drag || s.rotation || s.preview || s.libDrag || s.latticeGesture) return;
      if (e.target !== gl.domElement) return; // labels and handles over the canvas handle their own presses
      const ray = rayAt(e.clientX, e.clientY);
      let best: { id: string; index: number; t: number } | null = null;
      for (const [id, r] of rendered) {
        const offset: Vec3 = [r.l.origin[0] + r.offset[0], r.l.origin[1] + r.offset[1], r.l.origin[2] + r.offset[2]];
        const h = pickAtom(ray, r.atoms.positions, r.atoms.count, (n) => Math.max(0.25, 1.15 * radiusOf(r.atoms.atomicNumbers[n]!)), offset);
        if (h && (!best || h.t < best.t)) best = { id, ...h };
      }
      if (!best) return;
      claimPointer();
      const a = rendered.get(best.id)!.atoms;
      const n = best.index;
      s.selectLattice(best.id, siteKey(a.cells[3 * n]!, a.cells[3 * n + 1]!, a.cells[3 * n + 2]!, a.sites[n]!));
      if (s.workspace !== 'build') return;
      // Drag the lattice over the horizontal plane through the pressed atom, like moving it across the floor (its height
      // stays); with Shift, or when the view looks along that plane, in the plane parallel to the screen.
      const at: Vec3 = [ray.origin[0] + best.t * ray.dir[0], ray.origin[1] + best.t * ray.dir[1], ray.origin[2] + best.t * ray.dir[2]];
      const view = camera.getWorldDirection(new THREE.Vector3());
      const free = e.shiftKey || Math.abs(view.z) < 0.25;
      const normal: Vec3 = free ? [view.x, view.y, view.z] : [0, 0, 1];
      const hit = (cx: number, cy: number) => rayPlane(rayAt(cx, cy), { point: at, normal });
      const start = hit(e.clientX, e.clientY);
      if (!start) return;
      const id = best.id, x0 = e.clientX, y0 = e.clientY;
      let moving = false;
      if (controls) controls.enabled = false;
      trackPointer({
        move(ev) {
          if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
          moving = true;
          const p = hit(ev.clientX, ev.clientY);
          // Steps of 0.1 Å, like placement (the inspector takes exact coordinates).
          if (p) st().setLatticeGesture({ kind: 'move', latticeId: id, delta: [snap(p[0] - start[0]), snap(p[1] - start[1]), free ? snap(p[2] - start[2]) : 0] });
        },
        end(commit) {
          if (controls) controls.enabled = true;
          const g = st().latticeGesture;
          if (g?.kind !== 'move' || g.latticeId !== id) return;
          st().setLatticeGesture(null);
          const cur = latticesOf(st().doc).find((x) => x.id === id);
          if (commit && cur && Math.hypot(...g.delta) > 1e-6) {
            st().updateLattice(translateLattice(cur, g.delta), `Move lattice ${cur.name} by (${g.delta.map((v) => v.toFixed(2)).join(', ')}) Å`);
          }
        },
      });
    };
    el.addEventListener('pointerdown', onDown);
    return () => el.removeEventListener('pointerdown', onDown);
  }, [connected, gl, camera, controls, rayAt]);
  return null;
}
