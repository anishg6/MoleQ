/**
 * Edge scrollbars: a horizontal bar appears when the cursor nears the bottom edge of the 3D view and a
 * vertical bar when it nears the right edge. Dragging a thumb pans the camera and orbit target along the
 * camera's right or up axis (view state only; the molecule never moves). Clicking the track pages by one view.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { displayPositions, useStore } from '../../app/store';
import { scrollAxis, pxToWorld, thumb, visibleHalfExtents, type Interval, type ScrollAxis } from './scrollbars';

interface ScrollState { h: ScrollAxis; v: ScrollAxis }
type Controls = { target: THREE.Vector3; update(): void };

let current: ScrollState | null = null;
let panImpl: ((dRight: number, dUp: number) => void) | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };
const near = (a: Interval, b: Interval) => Math.abs(a.lo - b.lo) < 1e-4 && Math.abs(a.hi - b.hi) < 1e-4;
function publish(next: ScrollState) {
  if (current && near(current.h.range, next.h.range) && near(current.h.view, next.h.view) && near(current.v.range, next.v.range) && near(current.v.view, next.v.view)) return;
  current = next;
  listeners.forEach((l) => l());
}

const right = new THREE.Vector3();
const up = new THREE.Vector3();
const tmp = new THREE.Vector3();

/** Inside the Canvas: publishes the scroll geometry each frame and provides the pan action. */
export function ScrollBridge() {
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    if (!controls) return;
    panImpl = (dRight, dUp) => {
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      tmp.copy(right).multiplyScalar(dRight).addScaledVector(up, dUp);
      camera.position.add(tmp);
      controls.target.add(tmp);
      controls.update();
    };
    return () => { panImpl = null; };
  }, [controls, camera]);
  useFrame(({ size }) => {
    if (!controls) return;
    const cam = camera as THREE.PerspectiveCamera;
    const [hw, hh] = visibleHalfExtents(cam.position.distanceTo(controls.target), cam.fov, size.width / Math.max(size.height, 1));
    right.setFromMatrixColumn(cam.matrixWorld, 0);
    up.setFromMatrixColumn(cam.matrixWorld, 1);
    const pts = Object.values(displayPositions(useStore.getState()));
    let u: Interval | null = null, v: Interval | null = null;
    for (const p of pts) {
      tmp.set(p[0], p[1], p[2]).sub(controls.target);
      const a = tmp.dot(right), b = tmp.dot(up);
      u = u ? { lo: Math.min(u.lo, a), hi: Math.max(u.hi, a) } : { lo: a, hi: a };
      v = v ? { lo: Math.min(v.lo, b), hi: Math.max(v.hi, b) } : { lo: b, hi: b };
    }
    publish({ h: scrollAxis(u, { lo: -hw, hi: hw }), v: scrollAxis(v, { lo: -hh, hi: hh }) });
  });
  return null;
}

/** Distance (px) from the bottom or right edge within which the bars appear. */
const REVEAL_PX = 48;

export function ViewportScrollbars() {
  const ref = useRef<HTMLDivElement>(null);
  const [nearBottom, setNearBottom] = useState(false);
  const [nearRight, setNearRight] = useState(false);
  const [dragging, setDragging] = useState<'h' | 'v' | null>(null);
  useEffect(() => {
    const host = ref.current?.parentElement;
    if (!host) return;
    const move = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      setNearBottom(e.clientY > r.bottom - REVEAL_PX && e.clientY <= r.bottom && e.clientX >= r.left && e.clientX <= r.right);
      setNearRight(e.clientX > r.right - REVEAL_PX && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
    };
    const leave = () => { setNearBottom(false); setNearRight(false); };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    return () => { host.removeEventListener('pointermove', move); host.removeEventListener('pointerleave', leave); };
  }, []);
  return (
    <div ref={ref} className="viewport-scrollbars" aria-hidden={false}>
      <Bar dir="h" visible={nearBottom || dragging === 'h'} onDragging={(d) => setDragging(d ? 'h' : null)} />
      <Bar dir="v" visible={nearRight || dragging === 'v'} onDragging={(d) => setDragging(d ? 'v' : null)} />
    </div>
  );
}

function Bar({ dir, visible, onDragging }: { dir: 'h' | 'v'; visible: boolean; onDragging(d: boolean): void }) {
  const state = useSyncExternalStore(subscribe, () => current);
  const track = useRef<HTMLDivElement>(null);
  const [frozen, setFrozen] = useState<{ axis: ScrollAxis; panned: number } | null>(null);
  const live = state ? (dir === 'h' ? state.h : state.v) : null;
  const axis = frozen ? { range: frozen.axis.range, view: { lo: frozen.axis.view.lo + frozen.panned, hi: frozen.axis.view.hi + frozen.panned } } : live;
  const trackPx = (dir === 'h' ? track.current?.clientWidth : track.current?.clientHeight) ?? 0;
  const t = axis && trackPx > 0 ? thumb(axis, trackPx, dir === 'v') : null;
  const pan = (d: number) => (dir === 'h' ? panImpl?.(d, 0) : panImpl?.(0, d));

  const startDrag = (e: React.PointerEvent) => {
    if (e.button !== 0 || !live || trackPx <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const start = dir === 'h' ? e.clientX : e.clientY;
    const axis0 = live;
    let panned = 0;
    setFrozen({ axis: axis0, panned: 0 });
    onDragging(true);
    const move = (ev: PointerEvent) => {
      const px = (dir === 'h' ? ev.clientX : ev.clientY) - start;
      // Vertical track runs top → bottom while the camera's up axis points up.
      const want = dir === 'h' ? pxToWorld(axis0, trackPx, px) : -pxToWorld(axis0, trackPx, px);
      pan(want - panned);
      panned = want;
      setFrozen({ axis: axis0, panned });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setFrozen(null);
      onDragging(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const page = (e: React.PointerEvent) => {
    if (e.button !== 0 || !axis || !t || e.target !== e.currentTarget) return;
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const at = dir === 'h' ? e.clientX - r.left : e.clientY - r.top;
    const viewLen = axis.view.hi - axis.view.lo;
    const forward = at > t.offsetPx + t.sizePx;
    if (dir === 'h') pan(forward ? viewLen : -viewLen);
    else pan(forward ? -viewLen : viewLen);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!axis) return;
    const step = 0.1 * (axis.view.hi - axis.view.lo);
    const k = e.key;
    if (dir === 'h' && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); pan(k === 'ArrowRight' ? step : -step); }
    if (dir === 'v' && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); pan(k === 'ArrowUp' ? step : -step); }
  };
  const valueNow = t && trackPx > t.sizePx ? Math.round((100 * t.offsetPx) / (trackPx - t.sizePx)) : 50;
  return (
    <div ref={track} className={`vscroll ${dir}${visible ? ' visible' : ''}`} onPointerDown={page} data-testid={`scrollbar-${dir}`}>
      {t && (
        <div className="thumb" role="scrollbar" tabIndex={visible ? 0 : -1} aria-orientation={dir === 'h' ? 'horizontal' : 'vertical'}
          aria-label={dir === 'h' ? 'Pan the view left or right' : 'Pan the view up or down'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={valueNow}
          style={dir === 'h' ? { left: t.offsetPx, width: t.sizePx } : { top: t.offsetPx, height: t.sizePx }}
          onPointerDown={startDrag} onKeyDown={key} data-testid={`scrollthumb-${dir}`} />
      )}
    </div>
  );
}
