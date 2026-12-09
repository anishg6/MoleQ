/**
 * See-through heatmap of |ψ|² in the 3D view. Lazy-loaded: this module and its shaders load the first time the
 * Orbitals step shows a heatmap, so start-up does not pay for it.
 *
 * Volume ray casting: each pixel's ray through the grid box accumulates emission and absorption front to back.
 * Every channel (orbital type, or sign of ψ) has its own heat ramp, dark at the display cutoff and light at
 * |ψ|² ≥ 1 bohr⁻³, so the hue tells the type and the brightness tells how the probability falls off with distance.
 * Everything above the cutoff gets at least a faint tint (so the drawn region is visible to its edge); emission then
 * grows with the cube of the ramp position, and absorption is weaker than emission, so the outer region stays
 * see-through and the regions of high probability (bonds, lone pairs, nuclei) glow through it.
 *
 * Cost: the volume is drawn into an offscreen target, at low resolution while the camera or a setting changes
 * (lowered further on slow renderers) and once at full resolution when the view settles; every frame only
 * composites that image (one texture read per pixel).
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { VolumeEncoding, VolumeGrid } from '@moleq/compute-spec';
import { DISPLAY_TOP_LOG10, RAMPS, RAMP_ROWS, levelT, rampTexels, type RampName, type VolumeBytes } from '../orbitals/heatmapData';

export interface VolumeHeatmapProps {
  readonly grid: VolumeGrid;
  readonly encoding: VolumeEncoding;
  /** 4 channels (σ, π, n, core) or 2 (ψ ≥ 0, ψ < 0). */
  readonly volume: VolumeBytes;
  /** Ramp of each channel of `volume`. */
  readonly ramps: readonly RampName[];
  /** Channels drawn. */
  readonly visible: readonly boolean[];
  /** log10 of the smallest |ψ|² drawn (bohr⁻³). */
  readonly cutoff: number;
  /** One orbital drawn at full strength while the others are dimmed. */
  readonly highlight: { readonly volume: VolumeBytes; readonly ramp: RampName } | null;
}

/** Emission (1/Å) at the top of the ramp; absorption is this times ABSORPTION; FLOOR is the share drawn just above the cutoff. */
const SIGMA = 3.2;
const ABSORPTION = 0.5;
const FLOOR = 0.035;
/** Opacity factor of the other orbitals while one is highlighted. */
const DIMMED = 0.22;
/** Ray step in grid spacings: coarse while the view moves, fine when it settles. */
const STEP = { fast: 1.0, fine: 0.5 } as const;
/** Offscreen resolution relative to CSS pixels: fine is fixed, fast adapts to the frame time within its range. */
const FINE_SCALE = 1.0;
const FAST_SCALE = { start: 0.45, min: 0.18, max: 0.6 } as const;
/** A pause this long after the last camera or setting change renders the fine image (ms). */
const SETTLE_MS = 140;

const VERTEX = /* glsl */ `
varying vec3 vPos;
void main() {
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform sampler3D uVolume;
uniform sampler3D uHighlight;
uniform sampler2D uRamp;
uniform vec3 uCamera;
uniform vec3 uBoxSize;
uniform float uStep;
uniform vec4 uShow;
uniform vec4 uRow;
uniform float uLo;
uniform float uTop;
uniform float uSigma;
uniform float uAbsorption;
uniform float uFloor;
uniform float uDim;
uniform float uHasHighlight;
uniform vec3 uHighlightScale;
uniform vec3 uHighlightOffset;
uniform float uHighlightRow;
varying vec3 vPos;

vec3 ramp(float s, float row) { return texture(uRamp, vec2((s * 255.0 + 0.5) / 256.0, row)).rgb; }

void main() {
  // Ray in box space (the box is [-0.5, 0.5]^3, texture coordinates = position + 0.5).
  vec3 dir = normalize(vPos - uCamera);
  vec3 inv = 1.0 / dir;
  vec3 ta = (vec3(-0.5) - uCamera) * inv;
  vec3 tb = (vec3(0.5) - uCamera) * inv;
  vec3 tmin = min(ta, tb);
  vec3 tmax = max(ta, tb);
  float tNear = max(max(tmin.x, max(tmin.y, tmin.z)), 0.0);
  float tFar = min(tmax.x, min(tmax.y, tmax.z));
  if (tFar <= tNear) discard;
  float dt = uStep / length(dir * uBoxSize);
  // Per-pixel start offset (interleaved gradient noise) instead of banding.
  float t = tNear + dt * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float span = 1.0 / (uTop - uLo);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 2048; i++) {
    if (t >= tFar || acc.a >= 0.985) break;
    vec3 q = uCamera + t * dir + 0.5;
    vec4 s = clamp((texture(uVolume, q) - uLo) * span, 0.0, 1.0) * uShow;
    vec4 sig = uSigma * uDim * step(1e-4, s) * (uFloor + (1.0 - uFloor) * s * s * s);
    float total = sig.x + sig.y + sig.z + sig.w;
    // Color: types weighted by the square of their emission, so each point takes the hue of the type that dominates it
    // (boundaries between σ, π and lone pairs stay sharp); brightness and opacity come from the total.
    vec4 w = sig * sig;
    float wTotal = w.x + w.y + w.z + w.w;
    vec3 col = vec3(0.0);
    if (w.x > 0.0) col += w.x * ramp(s.x, uRow.x);
    if (w.y > 0.0) col += w.y * ramp(s.y, uRow.y);
    if (w.z > 0.0) col += w.z * ramp(s.z, uRow.z);
    if (w.w > 0.0) col += w.w * ramp(s.w, uRow.w);
    if (uHasHighlight > 0.5) {
      vec3 qh = q * uHighlightScale + uHighlightOffset;
      if (all(greaterThanEqual(qh, vec3(0.0))) && all(lessThanEqual(qh, vec3(1.0)))) {
        float sh = clamp((texture(uHighlight, qh).r - uLo) * span, 0.0, 1.0);
        float sigh = uSigma * step(1e-4, sh) * (uFloor + (1.0 - uFloor) * sh * sh * sh);
        if (sigh > 0.0) { col += sigh * sigh * ramp(sh, uHighlightRow); total += sigh; wTotal += sigh * sigh; }
      }
    }
    if (total > 1e-5) {
      // Emission and absorption over this step (front to back); light from behind shows through the haze.
      acc.rgb += (1.0 - acc.a) * (1.0 - exp(-total * uStep)) * (col / wTotal);
      acc.a += (1.0 - acc.a) * (1.0 - exp(-uAbsorption * total * uStep));
    }
    t += dt;
  }
  gl_FragColor = vec4(min(acc.rgb, vec3(1.0)), acc.a); // premultiplied; may add light (rgb > a)
}`;

const COMPOSITE_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D uImage;
varying vec2 vUv;
void main() { gl_FragColor = texture(uImage, vUv); }`;

function volumeTexture(v: VolumeBytes): THREE.Data3DTexture {
  const tex = new THREE.Data3DTexture(v.bytes, v.shape[0], v.shape[1], v.shape[2]);
  tex.format = v.channels === 4 ? THREE.RGBAFormat : v.channels === 2 ? THREE.RGFormat : THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

function rampTexture(): THREE.DataTexture {
  const n = 256;
  const data = new Uint8Array(n * RAMP_ROWS.length * 4);
  RAMP_ROWS.forEach((name, r) => data.set(rampTexels(RAMPS[name], n), r * n * 4));
  const tex = new THREE.DataTexture(data, n, RAMP_ROWS.length, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Matrices equal within rounding. OrbitControls recomputes the camera from spherical coordinates every frame, which
 * can change the matrix in the last bits while nothing moves; exact comparison would redraw the volume every frame.
 */
function sameMatrix(a: THREE.Matrix4, b: THREE.Matrix4): boolean {
  for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i]! - b.elements[i]!) > 1e-7 * (1 + Math.abs(b.elements[i]!))) return false;
  return true;
}

/** v coordinate of a ramp's row in the ramp texture (row centers, so rows never blend). */
const rowCoord = (name: RampName) => (RAMP_ROWS.indexOf(name) + 0.5) / RAMP_ROWS.length;
/** Texture value (byte / 255) of a log10 |ψ|² level. */
const texValue = (log10: number, enc: VolumeEncoding) => (1 + 254 * Math.min(1, Math.max(0, levelT(log10, enc)))) / 255;

/** Read-only automation hook: how often and at what size the volume was drawn (tests, measurements). */
interface HeatmapStats { renders: number; quality: 'fast' | 'fine' | null; width: number; height: number }
const stats = (): HeatmapStats => {
  const w = window as unknown as { __moleqHeatmap?: HeatmapStats };
  return (w.__moleqHeatmap ??= { renders: 0, quality: null, width: 0, height: 0 });
};

export default function VolumeHeatmap({ grid, encoding, volume, ramps, visible, cutoff, highlight }: VolumeHeatmapProps) {
  const size = useThree((s) => s.size);
  const volumeTex = useMemo(() => volumeTexture(volume), [volume]);
  const highlightTex = useMemo(() => (highlight ? volumeTexture(highlight.volume) : null), [highlight]);
  const res = useMemo(() => {
    const empty = volumeTexture({ offset: [0, 0, 0], shape: [1, 1, 1], channels: 1, bytes: new Uint8Array(1) });
    const ramp = rampTexture();
    const target = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
    const targets = { fast: target(), fine: target() };
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.NoBlending,
      uniforms: {
        uVolume: { value: null }, uHighlight: { value: empty }, uRamp: { value: ramp },
        uCamera: { value: new THREE.Vector3() }, uBoxSize: { value: new THREE.Vector3(1, 1, 1) }, uStep: { value: 0.1 },
        uShow: { value: new THREE.Vector4() }, uRow: { value: new THREE.Vector4() },
        uLo: { value: 0 }, uTop: { value: 1 }, uSigma: { value: SIGMA }, uAbsorption: { value: ABSORPTION }, uFloor: { value: FLOOR }, uDim: { value: 1 },
        uHasHighlight: { value: 0 }, uHighlightScale: { value: new THREE.Vector3(1, 1, 1) },
        uHighlightOffset: { value: new THREE.Vector3() }, uHighlightRow: { value: 0 },
      },
    });
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
    box.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(box);
    const composite = new THREE.ShaderMaterial({
      vertexShader: COMPOSITE_VERTEX, fragmentShader: COMPOSITE_FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: { uImage: { value: targets.fine.texture } },
    });
    const quad = new THREE.PlaneGeometry(2, 2);
    return { empty, ramp, targets, material, box, scene, composite, quad };
  }, []);
  useEffect(() => () => {
    res.empty.dispose(); res.ramp.dispose(); res.targets.fast.dispose(); res.targets.fine.dispose();
    res.material.dispose(); res.box.geometry.dispose(); res.composite.dispose(); res.quad.dispose();
  }, [res]);
  useEffect(() => () => volumeTex.dispose(), [volumeTex]);
  useEffect(() => () => highlightTex?.dispose(), [highlightTex]);

  /** Bumped whenever the drawn image changes for reasons other than the camera. */
  const version = useRef(0);
  const frame = useRef({ cam: new THREE.Matrix4(), proj: new THREE.Matrix4(), changedAt: -Infinity, drawn: -1, quality: null as 'fast' | 'fine' | null, size: '', fastScale: FAST_SCALE.start as number });

  // Uniforms that depend on the data and settings (set before the next frame draws).
  useLayoutEffect(() => {
    const u = res.material.uniforms;
    const h = grid.spacing;
    const [ox, oy, oz] = volume.offset, [nx, ny, nz] = volume.shape;
    // The box spans the voxel centers ± half a spacing; voxel (i, j, k) of the box is at origin + h·(offset + (i, j, k)).
    res.box.scale.set(nx * h, ny * h, nz * h);
    res.box.position.set(grid.origin[0]! + h * (ox - 0.5 + nx / 2), grid.origin[1]! + h * (oy - 0.5 + ny / 2), grid.origin[2]! + h * (oz - 0.5 + nz / 2));
    res.box.updateMatrixWorld(true);
    u.uBoxSize!.value.set(nx * h, ny * h, nz * h);
    u.uVolume!.value = volumeTex;
    u.uShow!.value.set(...([0, 1, 2, 3].map((c) => (visible[c] && c < volume.channels ? 1 : 0)) as [number, number, number, number]));
    u.uRow!.value.set(...([0, 1, 2, 3].map((c) => rowCoord(ramps[c] ?? 'core')) as [number, number, number, number]));
    u.uLo!.value = texValue(cutoff, encoding);
    u.uTop!.value = texValue(Math.max(DISPLAY_TOP_LOG10, cutoff + 0.5), encoding);
    if (highlight && highlightTex) {
      const [hx, hy, hz] = highlight.volume.offset, [mx, my, mz] = highlight.volume.shape;
      u.uHighlight!.value = highlightTex;
      u.uHasHighlight!.value = 1;
      u.uHighlightScale!.value.set(nx / mx, ny / my, nz / mz);
      u.uHighlightOffset!.value.set((ox - hx) / mx, (oy - hy) / my, (oz - hz) / mz);
      u.uHighlightRow!.value = rowCoord(highlight.ramp);
      u.uDim!.value = DIMMED;
    } else {
      u.uHighlight!.value = res.empty;
      u.uHasHighlight!.value = 0;
      u.uDim!.value = 1;
    }
    // Nothing to draw: the pass only clears its image.
    res.box.visible = !!highlight || [0, 1, 2, 3].some((c) => visible[c] && c < volume.channels);
    version.current++;
  }, [res, grid, encoding, volume, volumeTex, ramps, visible, cutoff, highlight, highlightTex]);

  useFrame((state, delta) => {
    const { gl, camera } = state;
    const f = frame.current;
    const now = performance.now();
    camera.updateMatrixWorld();
    const sizeKey = `${size.width}x${size.height}`;
    const changed = !sameMatrix(camera.matrixWorld, f.cam) || !sameMatrix(camera.projectionMatrix, f.proj) || f.drawn !== version.current || f.size !== sizeKey;
    if (changed) {
      f.cam.copy(camera.matrixWorld);
      f.proj.copy(camera.projectionMatrix);
      f.changedAt = now;
      // Keep interaction smooth on slow renderers: lower the moving image's resolution when frames are slow.
      if (f.quality === 'fast' && delta > 0) {
        if (delta > 0.05) f.fastScale = Math.max(FAST_SCALE.min, f.fastScale * 0.8);
        else if (delta < 0.022) f.fastScale = Math.min(FAST_SCALE.max, f.fastScale * 1.1);
      }
    }
    const quality: 'fast' | 'fine' = now - f.changedAt < SETTLE_MS ? 'fast' : 'fine';
    // Redraw on a change, and once more in fine quality when the view settles.
    if (!changed && !(quality === 'fine' && f.quality !== 'fine')) return;
    const scale = quality === 'fast' ? f.fastScale : FINE_SCALE;
    const w = Math.max(1, Math.round(size.width * scale)), h = Math.max(1, Math.round(size.height * scale));
    const target = res.targets[quality];
    if (target.width !== w || target.height !== h) target.setSize(w, h);
    const u = res.material.uniforms;
    res.box.worldToLocal(u.uCamera!.value.copy(camera.position));
    u.uStep!.value = grid.spacing * STEP[quality];
    const prevTarget = gl.getRenderTarget();
    const prevColor = gl.getClearColor(new THREE.Color());
    const prevAlpha = gl.getClearAlpha();
    gl.setRenderTarget(target);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, false, false);
    gl.render(res.scene, camera);
    gl.setRenderTarget(prevTarget);
    gl.setClearColor(prevColor, prevAlpha);
    res.composite.uniforms.uImage!.value = target.texture;
    f.drawn = version.current;
    f.quality = quality;
    f.size = sizeKey;
    const st = stats();
    st.renders++;
    st.quality = quality;
    st.width = w;
    st.height = h;
  });

  // Drawn after everything else in the scene (labels are HTML above the canvas).
  return <mesh geometry={res.quad} material={res.composite} frustumCulled={false} renderOrder={20} raycast={() => null} />;
}
