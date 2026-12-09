/**
 * Axis indicator in the bottom-right corner of the 3D view, in one of several styles the user picks
 * (persisted UI preference). Clicking an axis (or a cube face) turns the view to look along it.
 * Molecular frame = world frame: right-handed, z up.
 */
import { GizmoHelper, GizmoViewport } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useStore, type AxisStyle } from '../../app/store';
import { AXIS_COLORS } from './viewColors';

type Controls = { target: THREE.Vector3; update(): void };
type Snap = (dir: THREE.Vector3) => void;
type AxisKey = 'x' | 'y' | 'z';
const DIRS: Record<AxisKey, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
/** Rotations taking a +Y-pointing part onto each axis. */
const ORIENT: Record<AxisKey, [number, number, number]> = { x: [0, 0, -Math.PI / 2], y: [0, 0, 0], z: [Math.PI / 2, 0, 0] };
const MARGIN: [number, number] = [84, 84];

export function AxisIndicator() {
  const style = useStore((s) => s.axisStyle);
  const snap = useSnapView();
  if (style === 'off') return <MainRenderPass />;
  return (
    <GizmoHelper alignment="bottom-right" margin={MARGIN}>
      {(style === 'arrows' || style === 'lines') && <ArrowAxes variant={style} snap={snap} />}
      {style === 'cube' && <AxisCube snap={snap} />}
      {style === 'spheres' && (
        <group onPointerDown={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); if (e.object.type === 'Sprite') snap(e.object.position.clone()); }}>
          <GizmoViewport disabled axisColors={[AXIS_COLORS.x, AXIS_COLORS.y, AXIS_COLORS.z]} labelColor="#0b101b" font="bold 18px system-ui, sans-serif" />
        </group>
      )}
    </GizmoHelper>
  );
}

/** Without a corner gizmo nothing else renders the scene at priority 1 (the rotation gizmo HUD draws at priority 2). */
function MainRenderPass() {
  useFrame(({ gl, scene, camera }) => {
    gl.autoClear = true;
    gl.render(scene, camera);
  }, 1);
  return null;
}

/**
 * Turn the camera about the orbit target to look along -dir (dir points from the target to the camera),
 * keeping the distance. Views along ±z tilt imperceptibly toward -y so +x points right and orbiting stays defined.
 */
function useSnapView(): Snap {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as Controls | null;
  const anim = useRef<{ from: THREE.Vector3; q: THREE.Quaternion; t0: number; dist: number } | null>(null);
  useFrame(() => {
    const a = anim.current;
    if (!a || !controls) return;
    const k = Math.min(1, (performance.now() - a.t0) / 260);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const dir = a.from.clone().applyQuaternion(new THREE.Quaternion().slerp(a.q, e));
    camera.position.copy(controls.target).addScaledVector(dir, a.dist);
    controls.update();
    if (k >= 1) anim.current = null;
  });
  return useCallback((dir: THREE.Vector3) => {
    if (!controls) return;
    const offset = camera.position.clone().sub(controls.target);
    const to = dir.clone().normalize();
    if (Math.abs(to.z) > 0.999) to.set(0, -0.002, Math.sign(to.z)).normalize();
    const from = offset.clone().normalize();
    anim.current = { from, q: new THREE.Quaternion().setFromUnitVectors(from, to), t0: performance.now(), dist: offset.length() };
  }, [camera, controls]);
}

function letterTexture(text: string, color: string, px = 44): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.font = `700 ${px}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 7;
  g.strokeStyle = 'rgba(11,16,27,0.9)';
  g.strokeText(text, 32, 34);
  g.fillStyle = color;
  g.fillText(text, 32, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function ArrowAxes({ variant, snap }: { variant: 'arrows' | 'lines'; snap: Snap }) {
  const group = useRef<THREE.Group>(null);
  const hudCamera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    // Read-only automation hook: client coordinates of a point on each positive axis of the indicator.
    const w = window as unknown as { __moleqAxisHandles?: () => Record<AxisKey, [number, number]> | null };
    w.__moleqAxisHandles = () => {
      const g = group.current;
      if (!g) return null;
      g.updateWorldMatrix(true, false);
      const rect = gl.domElement.getBoundingClientRect();
      const out = {} as Record<AxisKey, [number, number]>;
      for (const k of ['x', 'y', 'z'] as const) {
        const v = g.localToWorld(DIRS[k].clone().multiplyScalar(30)).project(hudCamera);
        out[k] = [rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height];
      }
      return out;
    };
    return () => { delete w.__moleqAxisHandles; };
  }, [hudCamera, gl]);
  return (
    <group ref={group}>
      {(['x', 'y', 'z'] as const).map((k) => <AxisArrow key={k} axis={k} variant={variant} snap={snap} />)}
      {variant === 'arrows' && (
        <mesh raycast={() => null}>
          <sphereGeometry args={[3.2, 16, 12]} />
          <meshBasicMaterial color="#c9d2e3" toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

function AxisArrow({ axis, variant, snap }: { axis: AxisKey; variant: 'arrows' | 'lines'; snap: Snap }) {
  const L = 42;
  const color = AXIS_COLORS[axis];
  const [hover, setHover] = useState<1 | -1 | null>(null);
  const label = useMemo(() => letterTexture(axis.toUpperCase(), color), [axis, color]);
  useEffect(() => () => label.dispose(), [label]);
  const arrows = variant === 'arrows';
  const shaft = arrows ? 0.72 * L : L;
  const bright = (on: boolean) => (on ? new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.35) : new THREE.Color(color));
  const pick = (sign: 1 | -1) => ({
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(sign); },
    onPointerOut: () => setHover(null),
    onPointerDown: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); snap(DIRS[axis].clone().multiplyScalar(sign)); },
  });
  return (
    <group rotation={ORIENT[axis]}>
      <mesh position={[0, shaft / 2, 0]} raycast={() => null}>
        <cylinderGeometry args={[arrows ? 1.6 : 1.1, arrows ? 1.6 : 1.1, shaft, 10]} />
        <meshBasicMaterial color={bright(hover === 1)} toneMapped={false} />
      </mesh>
      {arrows && (
        <mesh position={[0, shaft + (L - shaft) / 2, 0]} raycast={() => null}>
          <coneGeometry args={[4.6, L - shaft, 16]} />
          <meshBasicMaterial color={bright(hover === 1)} toneMapped={false} />
        </mesh>
      )}
      {arrows && (
        <mesh position={[0, -0.22 * L, 0]} raycast={() => null}>
          <cylinderGeometry args={[1.1, 1.1, 0.44 * L, 8]} />
          <meshBasicMaterial color={bright(hover === -1)} transparent opacity={hover === -1 ? 0.8 : 0.35} toneMapped={false} />
        </mesh>
      )}
      <sprite position={[0, L + 11, 0]} scale={hover === 1 ? 19 : 16} renderOrder={10} raycast={() => null}>
        <spriteMaterial map={label} depthTest={false} transparent toneMapped={false} />
      </sprite>
      {/* Invisible pick volumes: the +axis (shaft, head and label) and, for arrows, the faint -axis stub. */}
      <mesh position={[0, (L + 20) / 2, 0]} {...pick(1)}>
        <cylinderGeometry args={[8, 8, L + 20, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {arrows && (
        <mesh position={[0, -0.25 * L, 0]} {...pick(-1)}>
          <cylinderGeometry args={[7, 7, 0.5 * L, 8]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

/** BoxGeometry face order: +x, −x, +y, −y, +z, −z. Canvas rotations keep every label upright for a z-up view. */
const CUBE_FACES: { label: string; axis: AxisKey; sign: 1 | -1; rot: number }[] = [
  { label: '+X', axis: 'x', sign: 1, rot: -Math.PI / 2 },
  { label: '−X', axis: 'x', sign: -1, rot: Math.PI / 2 },
  { label: '+Y', axis: 'y', sign: 1, rot: Math.PI },
  { label: '−Y', axis: 'y', sign: -1, rot: 0 },
  { label: '+Z', axis: 'z', sign: 1, rot: 0 },
  { label: '−Z', axis: 'z', sign: -1, rot: Math.PI },
];

function faceTexture(label: string, color: string, rot: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1b2436';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#3d4a66';
  g.lineWidth = 6;
  g.strokeRect(3, 3, 122, 122);
  g.translate(64, 64);
  g.rotate(rot);
  g.font = "800 58px system-ui, -apple-system, 'Segoe UI', sans-serif";
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(label, 0, 3);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function AxisCube({ snap }: { snap: Snap }) {
  const S = 38;
  const [hover, setHover] = useState<number | null>(null);
  const textures = useMemo(() => CUBE_FACES.map((f) => faceTexture(f.label, AXIS_COLORS[f.axis], f.rot)), []);
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(S, S, S)), []);
  return (
    <group>
      <mesh
        onPointerMove={(e) => { e.stopPropagation(); setHover(e.face?.materialIndex ?? null); }}
        onPointerOut={() => setHover(null)}
        onPointerDown={(e) => {
          e.stopPropagation();
          const f = CUBE_FACES[e.face?.materialIndex ?? -1];
          if (f) snap(DIRS[f.axis].clone().multiplyScalar(f.sign));
        }}
      >
        <boxGeometry args={[S, S, S]} />
        {textures.map((t, i) => (
          <meshBasicMaterial key={i} attach={`material-${i}`} map={t} color={hover === i ? '#ffffff' : '#c8cfdc'} toneMapped={false} />
        ))}
      </mesh>
      <lineSegments geometry={edges} raycast={() => null}>
        <lineBasicMaterial color="#5b6886" />
      </lineSegments>
      {(['x', 'y', 'z'] as const).map((k) => (
        <mesh key={k} rotation={ORIENT[k]} position={DIRS[k].clone().multiplyScalar(0.75 * S).addScalar(-S / 2).toArray()} raycast={() => null}>
          <cylinderGeometry args={[1.3, 1.3, S * 1.5, 8]} />
          <meshBasicMaterial color={AXIS_COLORS[k]} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/* ------------------------------------------------------------ chooser (DOM) */

const OPTIONS: { id: AxisStyle; label: string; hint: string }[] = [
  { id: 'arrows', label: 'Arrows', hint: 'Colored arrows with X, Y, Z labels' },
  { id: 'lines', label: 'Minimal', hint: 'Thin lines and letters' },
  { id: 'cube', label: 'View cube', hint: 'Labeled faces; click one to look along it' },
  { id: 'spheres', label: 'Classic', hint: 'The previous ball gizmo' },
  { id: 'off', label: 'Hidden', hint: 'No axis indicator' },
];

function Preview({ id }: { id: AxisStyle }) {
  const { x, y, z } = AXIS_COLORS;
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      {id === 'arrows' && (<>
        <path d="M18 24 L34 28" stroke={x} strokeWidth="2.4" /><path d="M34 28 l-5 -4.5 -1 5.5z" fill={x} />
        <path d="M18 24 L26 12" stroke={y} strokeWidth="2.4" /><path d="M26 12 l-5.5 1.5 4.5 3.5z" fill={y} />
        <path d="M18 24 L18 5" stroke={z} strokeWidth="2.4" /><path d="M18 4 l-3 6 6 0z" fill={z} /><circle cx="18" cy="24" r="2.4" fill="#c9d2e3" />
      </>)}
      {id === 'lines' && (<>
        <path d="M14 26 L33 30" stroke={x} strokeWidth="1.4" /><path d="M14 26 L24 13" stroke={y} strokeWidth="1.4" /><path d="M14 26 L14 7" stroke={z} strokeWidth="1.4" />
        <text x="35" y="34" fontSize="7" fill={x} fontWeight="700">X</text><text x="25" y="11" fontSize="7" fill={y} fontWeight="700">Y</text><text x="11" y="6" fontSize="7" fill={z} fontWeight="700">Z</text>
      </>)}
      {id === 'cube' && (<>
        <path d="M9 14 L22 9 L33 14 L20 19z" fill="#1b2436" stroke="#5b6886" /><path d="M9 14 L20 19 L20 33 L9 28z" fill="#1b2436" stroke="#5b6886" /><path d="M20 19 L33 14 L33 28 L20 33z" fill="#1b2436" stroke="#5b6886" />
        <text x="17" y="15.5" fontSize="5.5" fill={z} fontWeight="700">+Z</text><text x="11" y="26" fontSize="5.5" fill={y} fontWeight="700">−Y</text><text x="23" y="26" fontSize="5.5" fill={x} fontWeight="700">+X</text>
      </>)}
      {id === 'spheres' && (<>
        <path d="M20 22 L32 26 M20 22 L27 12 M20 22 L20 8 M20 22 L8 18 M20 22 L13 32 M20 22 L20 35" stroke="#5b6886" strokeWidth="1.2" />
        <circle cx="32" cy="26" r="4" fill={x} /><circle cx="27" cy="12" r="4" fill={y} /><circle cx="20" cy="8" r="4" fill={z} />
        <circle cx="8" cy="18" r="2.6" fill={x} opacity=".6" /><circle cx="13" cy="32" r="2.6" fill={y} opacity=".6" /><circle cx="20" cy="35" r="2.6" fill={z} opacity=".6" />
      </>)}
      {id === 'off' && <path d="M10 30 L30 10" stroke="#6b778c" strokeWidth="1.6" strokeDasharray="3 3" />}
    </svg>
  );
}

export function AxisStyleChooser() {
  const style = useStore((s) => s.axisStyle);
  const setStyle = useStore((s) => s.setAxisStyle);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  return (
    <div className="axis-chooser" ref={ref}>
      {open && (
        <div className="float-panel axis-menu" role="menu" aria-label="Axis indicator style" data-testid="axis-style-menu">
          <div className="axis-menu-title">Axis indicator</div>
          {OPTIONS.map((o) => (
            <button key={o.id} role="menuitemradio" aria-checked={style === o.id} className="axis-option"
              onClick={() => { setStyle(o.id); setOpen(false); }} data-testid={`axis-style-${o.id}`}>
              <Preview id={o.id} />
              <span className="axis-option-text"><span>{o.label}</span><span className="muted">{o.hint}</span></span>
            </button>
          ))}
        </div>
      )}
      <button className="axis-chooser-btn" aria-label={`Axis indicator style: ${OPTIONS.find((o) => o.id === style)?.label}`} aria-haspopup="menu" aria-expanded={open}
        title="Choose the axis indicator style" onClick={() => setOpen((v) => !v)} data-testid="axis-style-button">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" strokeWidth="2" strokeLinecap="round">
          <path d="M7 17 L20 19" stroke={AXIS_COLORS.x} /><path d="M7 17 L14 8" stroke={AXIS_COLORS.y} /><path d="M7 17 L7 3" stroke={AXIS_COLORS.z} />
        </svg>
      </button>
    </div>
  );
}

