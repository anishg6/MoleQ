/**
 * 3D viewport. A derived view of the kernel document: it renders committed positions plus
 * transient overlays and emits intents to the store. It never owns scientific data.
 * Frame mapping: molecular frame (Å, right-handed) = three.js world frame, z up.
 *
 * Pointer conventions. Select tool: click an atom to select it, drag an atom to move the
 * selection, drag on empty space to box-select (Shift adds). Camera, with every tool:
 * right-drag or Alt/Option-drag rotates, middle-drag or Shift+right-drag pans, the wheel zooms.
 * With the Place and Bond tools a left-drag on empty space also rotates.
 */
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html, Line, OrbitControls } from '@react-three/drei';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import {
  add, bondAngles, dot, latticesOf, neighbors, norm, normalize, perpendicular, proposeBondedPosition, scale, sub,
  type AtomId, type BondOrder, type Vec3,
} from '@moleq/kernel';
import { ELEMENT_TABLE, atomDisplayRadius, elementColor, proposedBondLength, symbolOf } from '@moleq/chemistry-data';
import { chargeSuperscript } from '../../app/format';
import { displayPositions, orbitalScene, selectedBondSet, useStore } from '../../app/store';
import { latticeCorners } from '../lattice/latticeView';
import { AxisIndicator, AxisStyleChooser } from './AxisIndicator';
import { boxSelect } from './boxSelect';
import { OrbitalDisplay } from './OrbitalDisplay';
import { claimPointer, pointerClaimed, resetPointerClaim } from './pointerClaim';
import { RotationGizmo } from './RotationGizmo';
import { AXIS_COLORS, MEASURE, PRIMARY } from './viewColors';
import { ScrollBridge, ViewportScrollbars } from './ViewportScrollbars';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

/** Crystal lattices: drawing and gestures load only once the project holds a lattice or the Lattice tool is on. */
const LatticeLayer = lazy(() => import('../lattice/LatticeLayer'));
/** Tools whose left-drag is their own gesture (no camera rotation, no box selection). */
const DRAG_TOOLS: readonly string[] = ['lattice', 'paint'];

/**
 * Atom style: colors follow the MoleQ atom color standard (H white, C grey, N blue, O red, P orange,
 * S yellow, Cl green, others dark red / pink / maroon; @moleq/chemistry-data). Sphere radius is a fixed
 * fraction of the van der Waals radius (a drawing convention). Selection never recolors an atom.
 */
const style = (z: number) => ({ color: elementColor(z), radius: atomDisplayRadius(z) });
/** Bond cylinder radii and multiple-bond spacing (Å), kept slim next to the atom spheres. */
const BOND_RADIUS = { single: 0.07, multiple: 0.047, spacing: 0.125, halo: 0.13 } as const;
const sphere = new THREE.SphereGeometry(1, 32, 20);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 14, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
/** Edge length (Å) of the grid quad and invisible picking planes: effectively unbounded. */
const PLANE_SIZE = 1000;
/** Placement snaps to the 0.1 Å subgrid. */
const snap = (v: number) => Math.round(v * 10) / 10;
/** OrbitControls ignores a button mapped to an unknown action (used to free left-drag for box selection). */
const NO_ACTION = -1 as unknown as THREE.MOUSE;

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

export function Viewport() {
  const [ok] = useState(webglAvailable);
  if (!ok) {
    return (
      <div className="empty" role="alert" style={{ height: '100%', justifyContent: 'center' }}>
        <strong>3D view unavailable</strong>
        <span>WebGL is not available in this browser. You can still edit coordinates in the Geometry table and run calculations.</span>
      </div>
    );
  }
  return (
    <>
      <Canvas
        flat // no tone mapping, so rendered atoms show their standard colors
        camera={{ position: [5, -7, 5], fov: 40, near: 0.05, far: 600 }}
        dpr={[1, 2]}
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onPointerMissed={(e) => {
          const s = useStore.getState();
          // A press claimed by an object outside the R3F scene graph (a lattice atom, a handle) is not a miss.
          if (e.button === 0 && !pointerClaimed() && s.tool !== 'place' && !DRAG_TOOLS.includes(s.tool)) s.clearSelection();
        }}
        data-testid="viewport-canvas"
      >
        <Scene />
      </Canvas>
      <MarqueeBox />
      <ViewportScrollbars />
      <AxisStyleChooser />
    </>
  );
}

function MarqueeBox() {
  const m = useStore((s) => s.marquee);
  if (!m) return null;
  return (
    <div className="marquee" data-testid="marquee" aria-hidden="true"
      style={{ left: Math.min(m.x0, m.x1), top: Math.min(m.y0, m.y1), width: Math.abs(m.x1 - m.x0), height: Math.abs(m.y1 - m.y0) }} />
  );
}

function Scene() {
  return (
    <>
      {/* Physical light units (three ≥ r155): ambient + key ≈ π, so a surface facing the key light shows its true color. */}
      <ambientLight intensity={1.1} />
      <directionalLight position={[5, -6, 10]} intensity={2.1} />
      <directionalLight position={[-6, 4, -3]} intensity={0.55} />
      <MolecularGrid />
      <Molecule />
      <LatticeLoader />
      <AngleOverlay />
      <PreviewLayer />
      <PlacementLayer />
      <DropLayer />
      <OrbitalDisplay />
      <Controls />
      <PointerController />
      <ScrollBridge />
      <AxisIndicator />
      <RotationGizmo />
    </>
  );
}

function LatticeLoader() {
  const needed = useStore((s) => latticesOf(s.doc).length > 0 || s.tool === 'lattice');
  if (!needed) return null;
  return <Suspense fallback={null}><LatticeLayer /></Suspense>;
}

/* ---------------------------------------------------------------- grid */

const GRID_VERT = /* glsl */ `
varying vec2 vXY;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vXY = world.xy;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const GRID_FRAG = /* glsl */ `
uniform vec3 uMinorColor;
uniform vec3 uMajorColor;
uniform vec3 uAxisXColor;
uniform vec3 uAxisYColor;
uniform float uMinor;   // 1 shows the 0.1 Å subgrid, 0 hides it
uniform vec2 uCenter;   // fade center: orbit target on the plane (Å)
uniform float uRadius;  // fade radius (Å)
varying vec2 vXY;

// Antialiased coverage of lines every 'spacing' Å along one coordinate, 'px' pixels wide.
// Lines fade out before they crowd closer than a few pixels, so dense subgrids never alias.
float lineCoverage(float coord, float spacing, float px) {
  float r = coord / spacing;
  float w = max(fwidth(r), 1e-5);
  float d = abs(fract(r - 0.5) - 0.5) / w;
  float line = 1.0 - smoothstep(0.5 * px - 0.5, 0.5 * px + 0.5, d);
  return line * (1.0 - smoothstep(0.12, 0.33, w));
}
float gridCoverage(vec2 p, float spacing, float px) {
  return max(lineCoverage(p.x, spacing, px), lineCoverage(p.y, spacing, px));
}
float axisCoverage(float coord, float px) {
  float d = abs(coord) / max(fwidth(coord), 1e-5);
  return 1.0 - smoothstep(0.5 * px - 0.5, 0.5 * px + 0.5, d);
}
void over(inout vec4 acc, vec3 color, float alpha) {
  acc.rgb = color * alpha + acc.rgb * (1.0 - alpha);
  acc.a = alpha + acc.a * (1.0 - alpha);
}
void main() {
  vec4 acc = vec4(0.0); // premultiplied
  over(acc, uMinorColor, 0.6 * uMinor * gridCoverage(vXY, 0.1, 1.0));
  over(acc, uMajorColor, 0.95 * gridCoverage(vXY, 1.0, 1.3));
  over(acc, uAxisXColor, 0.7 * axisCoverage(vXY.y, 1.6)); // molecular x axis (y = 0)
  over(acc, uAxisYColor, 0.7 * axisCoverage(vXY.x, 1.6)); // molecular y axis (x = 0)
  float alpha = acc.a * (1.0 - smoothstep(0.35 * uRadius, uRadius, distance(vXY, uCenter)));
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(acc.rgb / max(acc.a, 1e-4), alpha);
  #include <colorspace_fragment>
}`;

/**
 * XY placement grid at z = planeZ: 1 Å major lines and an optional 0.1 Å subgrid, drawn by a
 * shader in world coordinates on a quad that follows the orbit target, faded with distance.
 * It is a background layer: drawn first in the opaque pass without writing depth, so atoms on
 * either side of the plane always draw over it and keep their true colors.
 */
function MolecularGrid() {
  const showGrid = useStore((s) => s.showGrid);
  const showSubgrid = useStore((s) => s.showSubgrid);
  const planeZ = useStore((s) => s.planeZ);
  const mesh = useRef<THREE.Mesh>(null);
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: {
      uMinorColor: { value: new THREE.Color('#2c3956') },
      uMajorColor: { value: new THREE.Color('#4a5a80') },
      uAxisXColor: { value: new THREE.Color(AXIS_COLORS.x) },
      uAxisYColor: { value: new THREE.Color(AXIS_COLORS.y) },
      uMinor: { value: 1 },
      uCenter: { value: new THREE.Vector2() },
      uRadius: { value: 60 },
    },
    vertexShader: GRID_VERT,
    fragmentShader: GRID_FRAG,
    transparent: false, // opaque queue (renderOrder −1 → first), but alpha-blended:
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    side: THREE.DoubleSide,
  }), []);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => { material.uniforms.uMinor!.value = showSubgrid ? 1 : 0; }, [material, showSubgrid]);
  useFrame(({ camera, controls }) => {
    const target = (controls as unknown as { target?: THREE.Vector3 } | null)?.target;
    if (!target || !mesh.current) return;
    mesh.current.position.set(Math.round(target.x), Math.round(target.y), planeZ);
    (material.uniforms.uCenter!.value as THREE.Vector2).set(target.x, target.y);
    material.uniforms.uRadius!.value = THREE.MathUtils.clamp(6 * camera.position.distanceTo(target), 45, 450);
  });
  if (!showGrid) return null;
  return (
    <mesh ref={mesh} material={material} position={[0, 0, planeZ]} renderOrder={-1} raycast={() => null}>
      <planeGeometry args={[PLANE_SIZE, PLANE_SIZE]} />
    </mesh>
  );
}

/* ------------------------------------------------------- camera + pointer */

/** Bounding sphere of everything drawn from the document: molecule atoms and lattice blocks (Å). */
function contentSphere(doc: ReturnType<typeof useStore.getState>['doc']): THREE.Sphere {
  const pts: Vec3[] = [...Object.values(doc.conformer.cartPosByAtomId), ...latticesOf(doc).flatMap(latticeCorners)];
  const box = new THREE.Box3();
  if (pts.length === 0) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(4, 4, 4));
  else pts.forEach((p) => box.expandByPoint(new THREE.Vector3(...p)));
  return box.getBoundingSphere(new THREE.Sphere());
}
/** Default clipping: 600 Å far plane at the near/far ratio of the original camera (0.05 Å near). */
const FAR = 600, DEPTH_RATIO = FAR / 0.05;

function Controls() {
  const fitNonce = useStore((s) => s.fitNonce);
  const doc = useStore((s) => s.doc);
  const controls = useThree((s) => s.controls) as unknown as {
    target: THREE.Vector3; update(): void; addEventListener(t: 'change', f: () => void): void; removeEventListener(t: 'change', f: () => void): void;
  } | null;
  const camera = useThree((s) => s.camera);
  const sphere = useMemo(() => contentSphere(doc), [doc]);
  // Large lattices reach far beyond 600 Å: the far plane follows the content and the camera (the near plane keeps
  // the depth precision of the default camera), so a fitted view never clips them away.
  useEffect(() => {
    if (!controls) return;
    const cam = camera as THREE.PerspectiveCamera;
    const clip = () => {
      const far = Math.max(FAR, cam.position.distanceTo(sphere.center) + sphere.radius + 50);
      const near = far / DEPTH_RATIO;
      if (far !== cam.far || near !== cam.near) { cam.far = far; cam.near = near; cam.updateProjectionMatrix(); }
    };
    clip();
    controls.addEventListener('change', clip);
    return () => controls.removeEventListener('change', clip);
  }, [controls, camera, sphere]);
  useEffect(() => {
    if (!controls) return;
    const sph = contentSphere(useStore.getState().doc);
    // Generous framing so even a small molecule stays modest on screen.
    const r = Math.max(sph.radius, 2.0) + 1.5;
    const dir = camera.position.clone().sub(controls.target).normalize();
    const fov = ((camera as THREE.PerspectiveCamera).fov * Math.PI) / 180;
    controls.target.copy(sph.center);
    camera.position.copy(sph.center.clone().add(dir.multiplyScalar(r / Math.sin(fov / 2))));
    controls.update();
  }, [fitNonce, controls, camera]);
  const size = useThree((s) => s.size);
  useEffect(() => {
    // Read-only automation hook: project an atom's committed position to client coordinates.
    (window as unknown as { __moleqScreen?: (id: string) => [number, number] | null }).__moleqScreen = (id) => {
      const p = useStore.getState().doc.conformer.cartPosByAtomId[id];
      if (!p) return null;
      const v = new THREE.Vector3(...p).project(camera);
      const rect = document.querySelector('[data-testid="viewport-canvas"]')?.getBoundingClientRect();
      if (!rect) return null;
      return [rect.left + ((v.x + 1) / 2) * size.width, rect.top + ((1 - v.y) / 2) * size.height];
    };
    // Read-only automation hook: project any point (Å, molecular frame) to client coordinates.
    (window as unknown as { __moleqProject?: (p: Vec3) => [number, number] | null }).__moleqProject = (p) => {
      const v = new THREE.Vector3(...p).project(camera);
      const rect = document.querySelector('[data-testid="viewport-canvas"]')?.getBoundingClientRect();
      return rect ? [rect.left + ((v.x + 1) / 2) * size.width, rect.top + ((1 - v.y) / 2) * size.height] : null;
    };
    // Read-only automation hook: camera position and orbit target (view state, Å).
    (window as unknown as { __moleqView?: () => { position: number[]; target: number[] } | null }).__moleqView = () =>
      controls ? { position: camera.position.toArray(), target: controls.target.toArray() } : null;
  }, [camera, size, controls]);
  return <OrbitControls makeDefault enableDamping={false} />;
}

/**
 * Mouse-button mapping and box selection. A capture-phase listener runs before OrbitControls
 * and the atom handlers: with the Select tool a left-drag on empty space draws a selection box
 * (nothing is committed; selection is UI state); otherwise it rotates the camera.
 */
function PointerController() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const connected = useThree((s) => s.events.connected) as HTMLElement | false | undefined;
  const controls = useThree((s) => s.controls) as unknown as { mouseButtons: { LEFT: THREE.MOUSE; MIDDLE: THREE.MOUSE; RIGHT: THREE.MOUSE } } | null;
  useEffect(() => {
    if (!controls) return;
    controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    const el = connected || gl.domElement;

    const beginBox = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      const x0 = e.clientX - rect.left, y0 = e.clientY - rect.top;
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      let active = false;
      const stop = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('keydown', key);
        useStore.getState().setMarquee(null);
      };
      const move = (ev: PointerEvent) => {
        if (pointerClaimed()) { stop(); return; } // the press started an atom drag or a gizmo rotation instead
        const x1 = ev.clientX - rect.left, y1 = ev.clientY - rect.top;
        if (!active && Math.hypot(x1 - x0, y1 - y0) < 4) return;
        active = true;
        useStore.getState().setMarquee({ x0, y0, x1, y1 });
      };
      const up = (ev: PointerEvent) => {
        stop();
        if (!active || pointerClaimed()) return;
        const s = useStore.getState();
        const pos = displayPositions(s);
        const project = (p: Vec3): [number, number] | null => {
          const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
          return v.z < -1 || v.z > 1 ? null : [((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height];
        };
        const atoms = s.doc.graph.atoms.flatMap((a) => {
          const q = pos[a.id] ? project(pos[a.id]!) : null;
          return q ? [{ id: a.id, x: q[0], y: q[1] }] : [];
        });
        const bonds = s.doc.graph.bonds.flatMap((b) => {
          const pa = pos[b.atomA], pb = pos[b.atomB];
          const q = pa && pb ? project(scale(add(pa, pb), 0.5)) : null;
          return q ? [{ id: b.id, atomA: b.atomA, atomB: b.atomB, x: q[0], y: q[1] }] : [];
        });
        const r = boxSelect(atoms, bonds, { x0, y0, x1: ev.clientX - rect.left, y1: ev.clientY - rect.top });
        s.setBoxSelection(r.atomIds, r.bondIds, additive);
      };
      const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') stop(); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('keydown', key);
    };

    const onDown = (e: PointerEvent) => {
      resetPointerClaim();
      const s = useStore.getState();
      const box = s.tool === 'select' && e.button === 0 && !e.altKey && !s.drag && !s.libDrag;
      const toolDrag = DRAG_TOOLS.includes(s.tool) && !e.altKey;
      controls.mouseButtons.LEFT = box || toolDrag ? NO_ACTION : THREE.MOUSE.ROTATE;
      if (box) beginBox(e);
    };
    el.addEventListener('pointerdown', onDown, { capture: true });
    return () => el.removeEventListener('pointerdown', onDown, { capture: true });
  }, [controls, connected, gl, camera]);
  return null;
}

/** Track a pointer drag on atoms in a camera-parallel plane; commit on pointer-up. */
function useAtomDrag() {
  const { camera, gl, controls } = useThree();
  return (e: ThreeEvent<PointerEvent>, ids: AtomId[], origin: Vec3, onClickNoDrag?: () => void) => {
    const ctl = controls as unknown as { enabled: boolean } | null;
    const normal = camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(...origin));
    const ray = new THREE.Raycaster();
    const rect = gl.domElement.getBoundingClientRect();
    const hit = (cx: number, cy: number) => {
      ray.setFromCamera(new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1), camera);
      return ray.ray.intersectPlane(plane, new THREE.Vector3());
    };
    const start = hit(e.clientX, e.clientY);
    if (!start) return;
    const sx = e.clientX, sy = e.clientY;
    let dragging = false;
    if (ctl) ctl.enabled = false;
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
      if (!dragging) { dragging = true; useStore.getState().beginDrag(ids); }
      const p = hit(ev.clientX, ev.clientY);
      if (p) useStore.getState().updateDrag([p.x - start.x, p.y - start.y, p.z - start.z]);
    };
    const finish = (commitDrag: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      if (ctl) ctl.enabled = true;
      if (dragging) { if (commitDrag) useStore.getState().endDrag(); else useStore.getState().cancelTransient(); }
      else if (commitDrag) onClickNoDrag?.();
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') finish(false); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  };
}

/* ------------------------------------------------------------ molecule */

function Molecule() {
  const doc = useStore((s) => s.doc);
  const drag = useStore((s) => s.drag);
  const rotation = useStore((s) => s.rotation);
  const preview = useStore((s) => s.preview);
  const selection = useStore((s) => s.selection);
  const selectedBonds = useStore((s) => s.selectedBonds);
  const hover = useStore((s) => s.hover);
  const showLabels = useStore((s) => s.showLabels);
  const bondPending = useStore((s) => s.bondPending);
  /** While the orbital heatmap is shown, atoms are element labels at the nuclei: no spheres or sticks over the heatmap. */
  const labelsOnly = useStore((s) => orbitalScene(s) !== null);
  const positions = useMemo(() => displayPositions({ doc, drag, rotation, preview }), [doc, drag, rotation, preview]);
  const removed = useMemo(() => new Set(preview?.kind === 'setDistance' ? [] : preview?.command.removeAtomIds ?? []), [preview]);
  const bondSel = useMemo(() => selectedBondSet({ doc, selection, selectedBonds }), [doc, selection, selectedBonds]);
  const startDrag = useAtomDrag();

  const onDown = (e: ThreeEvent<PointerEvent>, id: AtomId) => {
    if (e.button !== 0) return;
    claimPointer();
    e.stopPropagation();
    const s = useStore.getState();
    if (s.preview && s.preview.kind !== 'setDistance') return; // finish or cancel the preview first
    if (s.tool === 'place') { s.placeBonded(id, e.shiftKey); return; }
    if (s.tool === 'bond') { s.bondClick(id); return; }
    if (DRAG_TOOLS.includes(s.tool)) return; // the lattice tools own the left button
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    if (additive) { s.select(id, true); return; }
    const wasSelected = s.selection.includes(id);
    if (!wasSelected) s.select(id, false);
    const ids = useStore.getState().selection;
    // Pressing on a selected atom drags the whole selection; a click without movement selects just that atom.
    startDrag(e, ids, positions[id]!, wasSelected ? () => useStore.getState().select(id, false) : undefined);
  };
  // A library atom dropped on an existing atom is added bonded to it.
  const onUp = (e: ThreeEvent<PointerEvent>, id: AtomId) => {
    const s = useStore.getState();
    if (s.libDrag?.kind !== 'atom') return;
    e.stopPropagation();
    useStore.setState({ libDrag: null });
    s.placeBonded(id, e.shiftKey);
  };

  return (
    <group>
      {!labelsOnly && doc.graph.bonds.map((b) => {
        const pa = positions[b.atomA], pb = positions[b.atomB];
        if (!pa || !pb) return null;
        const ref = neighbors(doc, b.atomA).find((n) => n !== b.atomB) ?? neighbors(doc, b.atomB).find((n) => n !== b.atomA);
        return (
          <group key={b.id}>
            <BondMesh a={pa} b={pb} order={b.order} refPoint={ref ? positions[ref] : undefined}
              colorA={style(atomZ(doc, b.atomA)).color} colorB={style(atomZ(doc, b.atomB)).color}
              opacity={removed.has(b.atomA) || removed.has(b.atomB) ? 0.25 : b.provenance.origin === 'perceived' ? 0.6 : 1} />
            {bondSel.has(b.id) && <BondHalo a={pa} b={pb} />}
          </group>
        );
      })}
      {doc.graph.atoms.map((a) => {
        const p = positions[a.id];
        if (!p) return null;
        const st = style(a.atomicNumber);
        const selIdx = selection.indexOf(a.id);
        const isRemoved = removed.has(a.id);
        const ordered = selIdx >= 0 && selection.length >= 2 && selection.length <= 4;
        return (
          <group key={a.id} position={p as unknown as THREE.Vector3Tuple}>
            <mesh
              geometry={sphere}
              scale={st.radius}
              onPointerDown={(e) => onDown(e, a.id)}
              onPointerUp={(e) => onUp(e, a.id)}
              onPointerOver={(e) => { e.stopPropagation(); useStore.getState().setHover(a.id); }}
              onPointerOut={() => useStore.getState().setHover(null)}
              userData={{ atomId: a.id }}
            >
              {/* Hidden but still pickable while labels stand in for atoms. */}
              <meshStandardMaterial color={isRemoved ? '#f07078' : st.color} roughness={0.5} metalness={0} transparent={isRemoved} opacity={isRemoved ? 0.45 : 1} visible={!labelsOnly} />
            </mesh>
            {labelsOnly && (
              <Html center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
                <span className={`nucleus-label${selIdx >= 0 ? ' sel' : hover === a.id ? ' hover' : ''}`} style={{ '--ring': st.color } as CSSProperties}
                  data-testid="nucleus-label">
                  {ordered ? `${selIdx + 1}·` : ''}{symbolOf(a.atomicNumber)}{chargeSuperscript(a.formalCharge)}
                </span>
              </Html>
            )}
            {!labelsOnly && (selIdx >= 0 || hover === a.id || bondPending === a.id) && (
              <mesh geometry={sphere} scale={st.radius * 1.32} raycast={() => null}>
                <meshBasicMaterial color={PRIMARY} transparent opacity={selIdx >= 0 || bondPending === a.id ? 0.38 : 0.18} side={THREE.BackSide} depthWrite={false} />
              </mesh>
            )}
            {/* On-canvas labels show chemistry, never internal IDs (IDs live in the tables). */}
            {!labelsOnly && (showLabels || (selIdx >= 0 && selection.length <= 4)) && (
              <Html zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
                <span className={`atom-label${selIdx >= 0 ? ' sel' : ''}`} data-testid="atom-label">
                  {ordered ? `${selIdx + 1}·` : ''}{symbolOf(a.atomicNumber)}{chargeSuperscript(a.formalCharge)}
                </span>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
}

function atomZ(doc: ReturnType<typeof useStore.getState>['doc'], id: AtomId): number {
  return doc.graph.atoms.find((a) => a.id === id)?.atomicNumber ?? 0;
}

function BondMesh({ a, b, order, refPoint, colorA, colorB, opacity, ghost }: { a: Vec3; b: Vec3; order: BondOrder; refPoint?: Vec3 | undefined; colorA: string; colorB: string; opacity: number; ghost?: boolean }) {
  const d = sub(b, a);
  const len = Math.hypot(...d);
  if (len < 1e-6) return null;
  const axis = scale(d, 1 / len);
  let off: Vec3 = perpendicular(axis);
  if (refPoint) {
    const r = sub(refPoint, a);
    const inPlane = normalize(sub(r, scale(axis, dot(r, axis))));
    if (inPlane) off = inPlane;
  }
  const n = order === 'single' ? 1 : order === 'double' || order === 'aromatic' ? 2 : 3;
  const radius = n === 1 ? BOND_RADIUS.single : BOND_RADIUS.multiple;
  const spacing = BOND_RADIUS.spacing;
  const offsets: number[] = n === 1 ? [0] : n === 2 ? [-spacing / 2, spacing / 2] : [-spacing, 0, spacing];
  const quat = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, new THREE.Vector3(...axis));
  return (
    <group>
      {offsets.map((o, i) => {
        const shift = scale(off, o);
        const dashed = order === 'aromatic' && i === 1;
        return [0, 1].map((half) => {
          const mid: Vec3 = [a[0] + d[0] * (0.25 + half * 0.5) + shift[0], a[1] + d[1] * (0.25 + half * 0.5) + shift[1], a[2] + d[2] * (0.25 + half * 0.5) + shift[2]];
          return (
            <mesh key={`${i}-${half}`} geometry={cylinder} position={mid as unknown as THREE.Vector3Tuple} quaternion={quat} scale={[radius * (dashed ? 0.6 : 1), len / 2, radius * (dashed ? 0.6 : 1)]} raycast={() => null}>
              <meshStandardMaterial color={ghost ? PRIMARY : half === 0 ? colorA : colorB} roughness={0.5} metalness={0} transparent={opacity < 1 || !!ghost} opacity={ghost ? 0.55 : opacity} />
            </mesh>
          );
        });
      })}
    </group>
  );
}

/** Selection halo around a bond (an outline, like the atom halo; element colors stay visible). */
function BondHalo({ a, b }: { a: Vec3; b: Vec3 }) {
  const d = sub(b, a);
  const len = norm(d);
  if (len < 1e-6) return null;
  const quat = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, new THREE.Vector3(d[0] / len, d[1] / len, d[2] / len));
  return (
    <mesh geometry={cylinder} position={add(a, scale(d, 0.5)) as unknown as THREE.Vector3Tuple} quaternion={quat} scale={[BOND_RADIUS.halo, len, BOND_RADIUS.halo]} raycast={() => null}>
      <meshBasicMaterial color={PRIMARY} transparent opacity={0.4} side={THREE.BackSide} depthWrite={false} />
    </mesh>
  );
}

/* -------------------------------------------------------- angle overlay */

/** Arc points and label anchor for the angle a–v–c (radians) drawn in the plane of the two bonds. */
function angleArc(pv: Vec3, pa: Vec3, pc: Vec3, theta: number): { arc: Vec3[]; label: Vec3 } {
  const u = normalize(sub(pa, pv)) ?? [1, 0, 0];
  const v = normalize(sub(pc, pv)) ?? [0, 1, 0];
  const e2 = normalize(sub(v, scale(u, dot(u, v)))) ?? perpendicular(u); // collinear: any perpendicular plane
  const r = Math.min(0.42, 0.36 * Math.min(norm(sub(pa, pv)), norm(sub(pc, pv))));
  const at = (t: number, rad: number): Vec3 => add(pv, add(scale(u, rad * Math.cos(t)), scale(e2, rad * Math.sin(t))));
  const n = Math.max(6, Math.ceil(theta / (Math.PI / 32)));
  return { arc: Array.from({ length: n + 1 }, (_, i) => at((theta * i) / n, r)), label: at(theta / 2, r + 0.24) };
}

/** Every bond angle (kernel `bondAngles`) on the displayed geometry, so values follow drags live. */
function AngleOverlay() {
  const show = useStore((s) => s.showAngles);
  const doc = useStore((s) => s.doc);
  const drag = useStore((s) => s.drag);
  const rotation = useStore((s) => s.rotation);
  const preview = useStore((s) => s.preview);
  const items = useMemo(() => {
    if (!show) return [];
    const pos = displayPositions({ doc, drag, rotation, preview });
    return bondAngles(doc, pos).map((g) => ({ key: `${g.vertex}:${g.a}:${g.c}`, degrees: (g.radians * 180) / Math.PI, ...angleArc(pos[g.vertex]!, pos[g.a]!, pos[g.c]!, g.radians) }));
  }, [show, doc, drag, rotation, preview]);
  if (!show) return null;
  return (
    <group>
      {items.map((it) => (
        <group key={it.key}>
          <Line points={it.arc as unknown as [number, number, number][]} color={MEASURE} lineWidth={1.4} transparent opacity={0.85} raycast={() => null} />
          <Html position={it.label as unknown as THREE.Vector3Tuple} center zIndexRange={[9, 0]} style={{ pointerEvents: 'none' }}>
            <span className="angle-label" data-testid="angle-label">{it.degrees.toFixed(1)}°</span>
          </Html>
        </group>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------- previews */

/** Ghost atoms/bonds for insert, attach and hydrogen-completion previews. */
function PreviewLayer() {
  const preview = useStore((s) => s.preview);
  const doc = useStore((s) => s.doc);
  if (!preview || preview.kind === 'setDistance') return null;
  const cmd = preview.command;
  const pos: Record<string, Vec3> = { ...doc.conformer.cartPosByAtomId };
  for (const a of cmd.addAtoms ?? []) pos[a.id] = a.position;
  return (
    <group>
      {(cmd.addBonds ?? []).map((b) => pos[b.atomA] && pos[b.atomB] ? (
        <BondMesh key={b.id} a={pos[b.atomA]!} b={pos[b.atomB]!} order={b.order} colorA={PRIMARY} colorB={PRIMARY} opacity={0.6} ghost />
      ) : null)}
      {(cmd.addAtoms ?? []).map((a) => (
        <mesh key={a.id} geometry={sphere} position={a.position as unknown as THREE.Vector3Tuple} scale={style(a.atomicNumber).radius} raycast={() => null}>
          <meshStandardMaterial color={style(a.atomicNumber).color} emissive={PRIMARY} emissiveIntensity={0.35} transparent opacity={0.6} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Click-to-place (or drop a dragged library atom) on the placement plane z = planeZ, with a ghost
 * preview. Placement is one-shot: afterwards the tool returns to Select unless Shift is held.
 */
function PlacementLayer() {
  const tool = useStore((s) => s.tool);
  const planeZ = useStore((s) => s.planeZ);
  const placeElement = useStore((s) => s.placeElement);
  const hover = useStore((s) => s.hover);
  const doc = useStore((s) => s.doc);
  const [ghost, setGhost] = useState<Vec3 | null>(null);
  const downAt = useRef<[number, number] | null>(null);
  if (tool !== 'place') return null;
  let ghostPos: Vec3 | null = ghost;
  if (hover) {
    const anchor = doc.graph.atoms.find((a) => a.id === hover);
    ghostPos = anchor ? proposeBondedPosition(doc, hover, proposedBondLength(anchor.atomicNumber, placeElement)) : null;
  }
  return (
    <group>
      <mesh
        position={[0, 0, planeZ]}
        onPointerMove={(e) => { if (!useStore.getState().hover) setGhost([snap(e.point.x), snap(e.point.y), planeZ]); }}
        onPointerOut={() => setGhost(null)}
        onPointerDown={(e) => { downAt.current = [e.clientX, e.clientY]; }}
        onPointerUp={(e) => {
          const s = useStore.getState();
          if (s.libDrag?.kind !== 'atom') return; // a library drop (the press began on an element tile)
          e.stopPropagation();
          s.dropLibraryDrag([snap(e.point.x), snap(e.point.y), planeZ], e.shiftKey);
        }}
        onClick={(e) => {
          const d = downAt.current;
          if (e.button !== 0 || !d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4) return;
          e.stopPropagation();
          useStore.getState().placeAtomAt([snap(e.point.x), snap(e.point.y), planeZ], e.shiftKey);
        }}
      >
        <planeGeometry args={[PLANE_SIZE, PLANE_SIZE]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      {ghostPos && (
        <mesh geometry={sphere} position={ghostPos as unknown as THREE.Vector3Tuple} scale={style(placeElement).radius} raycast={() => null}>
          <meshStandardMaterial color={style(placeElement).color} emissive={PRIMARY} emissiveIntensity={0.4} transparent opacity={0.5} />
        </mesh>
      )}
      {ghostPos && (
        <Html position={ghostPos as unknown as THREE.Vector3Tuple} style={{ pointerEvents: 'none' }}>
          <span className="atom-label">{ELEMENT_TABLE.get(placeElement)?.symbol} ({ghostPos.map((v) => v.toFixed(2)).join(', ')}) Å</span>
        </Html>
      )}
    </group>
  );
}

/** While a library molecule is dragged over the view, its insert preview follows the pointer; release commits it. */
function DropLayer() {
  const libDrag = useStore((s) => s.libDrag);
  const planeZ = useStore((s) => s.planeZ);
  if (libDrag?.kind !== 'molecule') return null;
  return (
    <mesh
      position={[0, 0, planeZ]}
      onPointerMove={(e) => useStore.getState().moveLibraryDrag([snap(e.point.x), snap(e.point.y), planeZ])}
      onPointerUp={(e) => { e.stopPropagation(); useStore.getState().dropLibraryDrag([snap(e.point.x), snap(e.point.y), planeZ], e.shiftKey); }}
    >
      <planeGeometry args={[PLANE_SIZE, PLANE_SIZE]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}
