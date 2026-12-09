/**
 * Orbital heatmap data on the client: decoding the service's volumes (log10-uint8, base64, x-fastest), the color
 * scheme of orbital types and phases, and the display levels. Pure functions (unit-tested; used by the loader worker,
 * the 3D view, the Orbitals panel and the orbital table).
 */
import type {
  CanonicalComposition, HeatmapOrbital, LocalizedOrbitalType, OrbitalDensity, OrbitalHeatmap, OrbitalTypeId, VolumeBlock, VolumeEncoding,
} from '@moleq/compute-spec';

/** A stored box of voxels, decoded from base64: `channels` bytes per voxel, x-fastest. */
export interface VolumeBytes {
  readonly offset: readonly [number, number, number];
  readonly shape: readonly [number, number, number];
  readonly channels: number;
  readonly bytes: Uint8Array;
}
export type HeatOrbital = Omit<HeatmapOrbital, 'volume'> & { readonly volume: VolumeBytes };
export type PhaseChannel = 'psi-positive' | 'psi-negative';
export type HeatmapData = Omit<OrbitalHeatmap, 'volume' | 'orbitals'> & {
  readonly volume: VolumeBytes;
  /** Orbital type held by each channel of `volume`, in order. */
  readonly volumeChannels: readonly LocalizedOrbitalType[];
  readonly orbitals: readonly HeatOrbital[];
};
export type DensityData = Omit<OrbitalDensity, 'volume'> & { readonly volume: VolumeBytes; readonly volumeChannels: readonly PhaseChannel[] };

/** Display order of the localized orbital types (legend, toggles). */
export const HEAT_CHANNELS: readonly LocalizedOrbitalType[] = ['sigma', 'pi', 'lone-pair', 'core'];

/** base64 → bytes (native Uint8Array.fromBase64 where the browser has it). */
export function decodeBase64(b64: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (native) return native(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeBlock(v: VolumeBlock, channels: number): VolumeBytes {
  const bytes = decodeBase64(v.data);
  const shape = [v.shape[0]!, v.shape[1]!, v.shape[2]!] as const;
  if (bytes.length !== shape[0] * shape[1] * shape[2] * channels) throw new Error(`Volume holds ${bytes.length} bytes, expected ${shape[0] * shape[1] * shape[2] * channels}.`);
  return { offset: [v.offset[0]!, v.offset[1]!, v.offset[2]!], shape, channels, bytes };
}

export function decodeHeatmap(r: OrbitalHeatmap): HeatmapData {
  return {
    ...r, volume: decodeBlock(r.volume, 4), volumeChannels: [...r.volume.channels],
    orbitals: r.orbitals.map((o) => ({ ...o, volume: decodeBlock(o.volume, 1) })),
  };
}

export function decodeDensity(r: OrbitalDensity): DensityData {
  return { ...r, volume: decodeBlock(r.volume, 2), volumeChannels: [...r.volume.channels] };
}

/** Buffers to transfer (not copy) from the worker. */
export function transferables(d: HeatmapData | DensityData): ArrayBuffer[] {
  const out = [d.volume.bytes.buffer as ArrayBuffer];
  if ('orbitals' in d) for (const o of d.orbitals) out.push(o.volume.bytes.buffer as ArrayBuffer);
  return out;
}

/** |ψ|² (bohr⁻³) of a stored byte (0 below the floor). */
export function decodeLevel(byte: number, enc: Pick<VolumeEncoding, 'log10Min' | 'log10Max'>): number {
  return byte === 0 ? 0 : 10 ** (enc.log10Min + ((byte - 1) / 254) * (enc.log10Max - enc.log10Min));
}

/** Position of log10 |ψ|² on the byte scale, 0 at the floor and 1 at the top (the shader's t). */
export function levelT(log10: number, enc: Pick<VolumeEncoding, 'log10Min' | 'log10Max'>): number {
  return (log10 - enc.log10Min) / (enc.log10Max - enc.log10Min);
}

/** Display cutoffs offered by the slider: the service's probability levels, 10⁻⁴ … 10⁻¹·⁵ bohr⁻³ in 1/8 decades. */
export const CUTOFF_LEVELS: readonly number[] = Array.from({ length: 21 }, (_, k) => Number((-4 + 0.125 * k).toFixed(3)));
export const DEFAULT_CUTOFF = -3;
/** Top of the color scale: |ψ|² ≥ 1 bohr⁻³ is drawn at full brightness. */
export const DISPLAY_TOP_LOG10 = 0;
export const snapCutoff = (x: number) => CUTOFF_LEVELS.reduce((best, l) => (Math.abs(l - x) < Math.abs(best - x) ? l : best), DEFAULT_CUTOFF);

/** Probability reported at a cutoff that is one of `levels` (null when it is not). */
export function probabilityAt(levels: readonly number[], probs: readonly number[], cutoff: number): number | null {
  const i = levels.findIndex((l) => Math.abs(l - cutoff) < 1e-6);
  return i >= 0 ? probs[i]! : null;
}

const SUPERSCRIPT: Record<string, string> = { '-': '⁻', '.': '·', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
/** 10^x for display: "10⁻³", or "3.2 × 10⁻³" for fractional exponents. */
export function formatPower(log10: number): string {
  const e = Math.floor(log10 + 1e-9);
  const m = 10 ** (log10 - e);
  const exp = [...String(e)].map((c) => SUPERSCRIPT[c] ?? c).join('');
  return Math.abs(m - 1) < 5e-3 ? `10${exp}` : `${m.toFixed(1)} × 10${exp}`;
}

/* ------------------------------------------------------------------ colors */

/**
 * Sequential heat ramps, dark (low |ψ|²) to light (high |ψ|²), one hue per orbital type, so that type is read
 * from hue and density from brightness on the dark 3D view. Canonical orbitals use the phase ramps (red ψ ≥ 0,
 * blue ψ < 0, the textbook convention). Each ramp's fourth stop is its token in styles/tokens.css
 * (--color-orbital-*, --color-phase-*); legends draw the whole ramp with rampCss.
 */
export const RAMPS = {
  sigma: ['#2a1600', '#7c3d03', '#c2670a', '#f59e0b', '#fcd34d', '#fff6d5'],
  pi: ['#1c0b38', '#47208c', '#7c4ddb', '#b385fb', '#dcc6ff', '#f7f0ff'],
  'lone-pair': ['#00201a', '#03513f', '#0a8a68', '#1fc293', '#7ee8c6', '#e3fff6'],
  core: ['#121826', '#2c3748', '#55637a', '#8a97ad', '#c4cdda', '#f6f8fb'],
  positive: ['#2c0606', '#7a1010', '#c42424', '#ef4b4b', '#fca5a5', '#fff0f0'],
  negative: ['#071233', '#11307d', '#1f55c7', '#3b82f6', '#9cc3fd', '#eef5ff'],
} as const;
export type RampName = keyof typeof RAMPS;
/** Ramp of each density channel: the textbook phase colors. */
export const PHASE_RAMP: Readonly<Record<PhaseChannel, RampName>> = { 'psi-positive': 'positive', 'psi-negative': 'negative' };
/** Row of each ramp in the shader's ramp texture. */
export const RAMP_ROWS: readonly RampName[] = ['sigma', 'pi', 'lone-pair', 'core', 'positive', 'negative'];

/** Name, symbol and swatch color (the ramp's main hue) of every orbital type; antibonding and empty types are hatched. */
export const TYPE_INFO: Record<OrbitalTypeId, { readonly symbol: string; readonly name: string; readonly color: string; readonly hatched: boolean }> = {
  sigma: { symbol: 'σ', name: 'σ bond', color: RAMPS.sigma[3], hatched: false },
  pi: { symbol: 'π', name: 'π bond', color: RAMPS.pi[3], hatched: false },
  'lone-pair': { symbol: 'n', name: 'lone pair', color: RAMPS['lone-pair'][3], hatched: false },
  core: { symbol: 'core', name: 'core', color: RAMPS.core[3], hatched: false },
  'sigma-star': { symbol: 'σ*', name: 'σ* antibonding', color: RAMPS.sigma[3], hatched: true },
  'pi-star': { symbol: 'π*', name: 'π* antibonding', color: RAMPS.pi[3], hatched: true },
  empty: { symbol: 'empty', name: 'empty (one atom)', color: RAMPS['lone-pair'][3], hatched: true },
  unknown: { symbol: '?', name: 'not typed', color: '#6b778c', hatched: false },
};

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** RGBA texels of a ramp, linearly interpolated between equally spaced anchors (sRGB bytes, as displayed). */
export function rampTexels(anchors: readonly string[], n = 256): Uint8Array {
  const rgb = anchors.map(hexRgb);
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (rgb.length - 1);
    const k = Math.min(Math.floor(x), rgb.length - 2);
    const f = x - k;
    for (let c = 0; c < 3; c++) out[4 * i + c] = Math.round(rgb[k]![c]! * (1 - f) + rgb[k + 1]![c]! * f);
    out[4 * i + 3] = 255;
  }
  return out;
}

/** CSS gradient of a ramp, for legends. */
export const rampCss = (name: RampName) => `linear-gradient(90deg, ${RAMPS[name].join(', ')})`;

/** Composition of a canonical orbital as fractions of the listed weights (types below 1% are not listed). */
export function compositionParts(c: CanonicalComposition | undefined): { type: OrbitalTypeId; weight: number; fraction: number }[] {
  if (!c) return [];
  const total = c.composition.reduce((a, p) => a + p.weight, 0) || 1;
  return c.composition.map((p) => ({ type: p.type, weight: p.weight, fraction: p.weight / total }));
}
