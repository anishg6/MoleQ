/**
 * Rotation gizmo for a multi-atom selection: X, Y and Z rings (axis colors, rotation about that molecular
 * axis through the selection centroid) and a center point for free (trackball) rotation. It draws in a HUD
 * layer on top of the molecule, through the main camera, at a constant screen size. Dragging shows a
 * transient preview; release commits one planRotate command (one undo step); Esc cancels. Shift snaps
 * axis rotations to 15° steps.
 */
import { Hud } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { axisAngle, centroid, mulMat3, type Vec3 } from '@moleq/kernel';
import { useStore, type RotationAxis } from '../../app/store';
import { claimPointer } from './pointerClaim';
import { AXIS_COLORS } from './viewColors';

/** Ring radius on screen, in CSS pixels. */
const RADIUS_PX = 78;
/** Free rotation: radians per pixel of pointer travel. */
const FREE_RAD_PER_PX = 1 / 110;
const AXIS_DIR: Record<'x' | 'y' | 'z', THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
/** TorusGeometry lies in the XY plane (axis +z); these rotations give rings about x, y and z. */
const RING_ROT: Record<'x' | 'y' | 'z', [number, number, number]> = { x: [0, Math.PI / 2, 0], y: [-Math.PI / 2, 0, 0], z: [0, 0, 0] };

type Controls = { enabled: boolean };
const v3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

/** The gizmo shows in Build with the Select tool when at least two atoms are selected and nothing else is in progress. */
export function useRotationGizmoVisible(): boolean {
  return useStore((s) => s.workspace === 'build' && s.tool === 'select' && s.selection.length >= 2 && !s.drag && !s.preview && !s.libDrag);
}

export function RotationGizmo() {
  const visible = useRotationGizmoVisible();
  if (!visible) return null;
  // renderPriority 2: drawn after the scene and the corner axis indicator (priority 1), and hit-tested before them.
  return <Hud renderPriority={2}><GizmoRings /></Hud>;
}

function GizmoRings() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const gl = useThree((s) => s.gl);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const group = useRef<THREE.Group>(null);
  const [hover, setHover] = useState<RotationAxis | null>(null);
  const rotation = useStore((s) => s.rotation);
  const selection = useStore((s) => s.selection);
  const doc = useStore((s) => s.doc);
  const pivot: Vec3 = rotation?.pivot ?? centroid(selection.map((id) => doc.conformer.cartPosByAtomId[id]).filter((p): p is Vec3 => !!p));
  const active = rotation?.axis ?? null;

  /** World length of one screen pixel at the pivot depth. */
  const worldPerPx = () => {
    const p = new THREE.Vector3(...pivot);
    const depth = p.sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3()));
    return (2 * Math.max(depth, camera.near) * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(size.height, 1);
  };
  useFrame(() => {
    const g = group.current;
    if (!g) return;
    g.position.set(...pivot);
    g.scale.setScalar(RADIUS_PX * worldPerPx());
  });

  // Read-only automation hook: client coordinates of a grab point on each ring and of the center point.
  useEffect(() => {
    const w = window as unknown as { __moleqRotateHandles?: () => Record<RotationAxis, [number, number]> | null };
    w.__moleqRotateHandles = () => {
      const g = group.current;
      if (!g) return null;
      g.updateWorldMatrix(true, false);
      const rect = gl.domElement.getBoundingClientRect();
      const screen = (p: THREE.Vector3): [number, number] => {
        const v = p.clone().project(camera);
        return [rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height];
      };
      const center = screen(g.position);
      const out = { free: center } as Record<RotationAxis, [number, number]>;
      for (const k of ['x', 'y', 'z'] as const) {
        const e = new THREE.Euler(...RING_ROT[k]);
        let best: [number, number] = center, bestD = -1;
        for (let i = 0; i < 72; i++) {
          const t = (i / 72) * Math.PI * 2;
          const q = screen(new THREE.Vector3(Math.cos(t), Math.sin(t), 0).applyEuler(e).applyMatrix4(g.matrixWorld));
          const d = Math.hypot(q[0] - center[0], q[1] - center[1]);
          if (d > bestD) { bestD = d; best = q; }
        }
        out[k] = best;
      }
      return out;
    };
    return () => { delete w.__moleqRotateHandles; };
  }, [camera, gl]);

  /**
   * A press on a handle becomes a rotation only once the pointer moves a few pixels. A plain click passes
   * through to the atom underneath, if any (click selects it, Shift/Ctrl/⌘+click toggles it), so atoms under
   * a ring stay selectable.
   */
  const begin = (axis: RotationAxis) => (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    claimPointer();
    const atomUnder = e.intersections.map((h) => h.object.userData?.atomId).find((id): id is string => typeof id === 'string');
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const x0 = e.nativeEvent.clientX, y0 = e.nativeEvent.clientY;
    const grab = e.point.clone();
    const rect = gl.domElement.getBoundingClientRect();
    if (controls) controls.enabled = false;
    let update: ((ev: PointerEvent) => void) | null = null;

    const start = (): boolean => {
      const store = useStore.getState();
      store.beginRotation([...store.selection], axis);
      const r = useStore.getState().rotation;
      if (!r) return false;
      gl.domElement.style.cursor = 'grabbing';
      const P = new THREE.Vector3(...r.pivot);
      if (axis === 'free') {
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        update = (ev) => {
          const dx = ev.clientX - x0, dy = ev.clientY - y0;
          // Drag right turns the front of the selection right (about camera up); drag down turns it down (about camera right).
          store.updateRotation(mulMat3(axisAngle(v3(right), dy * FREE_RAD_PER_PX), axisAngle(v3(up), dx * FREE_RAD_PER_PX)), 0);
        };
        return true;
      }
      const a = AXIS_DIR[axis];
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(a, P);
      const ray = new THREE.Raycaster();
      const hit = (cx: number, cy: number) => {
        ray.setFromCamera(new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1), camera);
        return ray.ray.intersectPlane(plane, new THREE.Vector3());
      };
      const toScreen = (p: THREE.Vector3) => {
        const v = p.clone().project(camera);
        return new THREE.Vector2(((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height);
      };
      const startHit = hit(x0, y0);
      // Nearly edge-on ring: measure the drag along the ring's on-screen tangent at the grab point instead.
      const edgeOn = Math.abs(a.dot(camera.getWorldDirection(new THREE.Vector3()))) < 0.25 || !startHit;
      const radial = grab.clone().sub(P);
      const tangent = a.clone().cross(radial.lengthSq() > 1e-12 ? radial : new THREE.Vector3(1, 0, 0)).normalize();
      const t2 = toScreen(grab.clone().addScaledVector(tangent, 0.05 * RADIUS_PX * worldPerPx())).sub(toScreen(grab));
      if (t2.lengthSq() < 1e-6) t2.set(1, 0); else t2.normalize();
      let total = 0, prev = 0;
      update = (ev) => {
        let theta: number;
        if (!edgeOn) {
          const cur = hit(ev.clientX, ev.clientY);
          if (!cur) return;
          const v0 = startHit!.clone().sub(P), v1 = cur.sub(P);
          const ang = Math.atan2(v0.clone().cross(v1).dot(a), v0.dot(v1));
          let d = ang - prev;
          if (d > Math.PI) d -= 2 * Math.PI;
          if (d < -Math.PI) d += 2 * Math.PI;
          total += d;
          prev = ang;
          theta = total;
        } else {
          theta = ((ev.clientX - x0) * t2.x + (ev.clientY - y0) * t2.y) / RADIUS_PX;
        }
        let deg = (theta * 180) / Math.PI;
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        store.updateRotation(axisAngle(v3(a), (deg * Math.PI) / 180), deg);
      };
      return true;
    };

    const move = (ev: PointerEvent) => {
      if (!update) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        if (!start()) { finish(false); return; }
      }
      update!(ev);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
      if (controls) controls.enabled = true;
      gl.domElement.style.cursor = '';
      if (!update) {
        if (commit && atomUnder) useStore.getState().select(atomUnder, additive);
        return;
      }
      if (commit) useStore.getState().endRotation();
      else useStore.getState().cancelTransient();
    };
    const up = () => finish(true);
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') finish(false); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
  };

  const hoverProps = (axis: RotationAxis) => ({
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(axis); if (!useStore.getState().rotation) gl.domElement.style.cursor = 'grab'; },
    onPointerOut: () => { setHover(null); if (!useStore.getState().rotation) gl.domElement.style.cursor = ''; },
    onPointerDown: begin(axis),
  });
  const lit = (axis: RotationAxis) => hover === axis || active === axis;
  const dim = (axis: RotationAxis) => active !== null && active !== axis;

  return (
    <group ref={group}>
      {(['x', 'y', 'z'] as const).map((k) => (
        <group key={k} rotation={RING_ROT[k]}>
          <mesh raycast={() => null} renderOrder={2}>
            <torusGeometry args={[1, lit(k) ? 0.036 : 0.022, 8, 120]} />
            <meshBasicMaterial color={lit(k) ? new THREE.Color(AXIS_COLORS[k]).lerp(new THREE.Color('#ffffff'), 0.3) : AXIS_COLORS[k]}
              transparent opacity={dim(k) ? 0.25 : 0.95} toneMapped={false} />
          </mesh>
          {/* Invisible, wider pick ring (about 7 px). */}
          <mesh {...hoverProps(k)}>
            <torusGeometry args={[1, 0.11, 6, 64]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
        </group>
      ))}
      <mesh {...hoverProps('free')} renderOrder={3}>
        <sphereGeometry args={[lit('free') ? 0.12 : 0.09, 20, 14]} />
        <meshBasicMaterial color={lit('free') ? '#ffffff' : '#d6dcea'} transparent opacity={dim('free') ? 0.3 : 0.95} toneMapped={false} />
      </mesh>
    </group>
  );
}
