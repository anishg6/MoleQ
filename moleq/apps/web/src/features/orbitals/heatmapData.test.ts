import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CanonicalComposition, OrbitalDensity, OrbitalHeatmap } from '@moleq/compute-spec';
import {
  CUTOFF_LEVELS, RAMPS, compositionParts, decodeBase64, decodeDensity, decodeHeatmap, decodeLevel, formatPower, levelT, probabilityAt,
  rampTexels, snapCutoff, transferables,
} from './heatmapData';

const responses = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'compute-spec', 'examples', 'responses');
const read = <T,>(f: string) => JSON.parse(readFileSync(join(responses, f), 'utf8')) as T;
const ENC = { log10Min: -4, log10Max: 1 };

describe('heatmap byte scale', () => {
  it('decodes bytes to |ψ|² on the service scale (0 = below the floor)', () => {
    expect(decodeLevel(0, ENC)).toBe(0);
    expect(decodeLevel(1, ENC)).toBeCloseTo(1e-4, 12);
    expect(decodeLevel(255, ENC)).toBeCloseTo(10, 9);
    expect(Math.log10(decodeLevel(128, ENC))).toBeCloseTo(-4 + (127 / 254) * 5, 12);
  });
  it('places log10 |ψ|² on the shader scale', () => {
    expect(levelT(-4, ENC)).toBe(0);
    expect(levelT(1, ENC)).toBe(1);
    expect(levelT(-3, ENC)).toBeCloseTo(0.2, 12);
  });
  it('decodes base64', () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 255, 128, 7]);
    expect([...decodeBase64(Buffer.from(bytes).toString('base64'))]).toEqual([...bytes]);
    expect(decodeBase64('')).toHaveLength(0);
  });
  it('cutoffs are the service probability levels', () => {
    const heat = read<OrbitalHeatmap>('orbital-heatmap-h2.json');
    expect(CUTOFF_LEVELS).toEqual(heat.levels);
    expect(snapCutoff(-2.97)).toBe(-3);
    expect(snapCutoff(-10)).toBe(-4);
    expect(snapCutoff(3)).toBe(-1.5);
    expect(probabilityAt(heat.levels, heat.channels[0]!.probabilityAbove, -3.05)).toBeNull();
  });
  it('formats powers of ten', () => {
    expect(formatPower(-3)).toBe('10⁻³');
    expect(formatPower(0)).toBe('10⁰');
    expect(formatPower(1)).toBe('10¹');
    expect(formatPower(-2.5)).toBe('3.2 × 10⁻³');
    expect(formatPower(-1.5)).toBe('3.2 × 10⁻²');
  });
});

describe('decoding service responses (H2 fixtures from the compute service)', () => {
  const heat = read<OrbitalHeatmap>('orbital-heatmap-h2.json');
  const dens = read<OrbitalDensity>('orbital-density-h2.json');
  const channelMax = (bytes: Uint8Array, channels: number, c: number) => {
    let m = 0;
    for (let i = c; i < bytes.length; i += channels) m = Math.max(m, bytes[i]!);
    return m;
  };
  it('heatmap: a 4-channel box with its channel names and one box per orbital', () => {
    const d = decodeHeatmap(heat);
    const [nx, ny, nz] = heat.volume.shape as [number, number, number];
    expect(d.volume.bytes).toHaveLength(nx * ny * nz * 4);
    expect(d.volumeChannels).toEqual(heat.volume.channels);
    expect(d.orbitals.map((o) => o.volume.channels)).toEqual([1]);
    expect(transferables(d)).toHaveLength(2);
    // H2 has one σ bond and nothing else: only the σ channel holds data, peaking near 0.1–0.3 bohr⁻³.
    const peak = decodeLevel(channelMax(d.volume.bytes, 4, d.volumeChannels.indexOf('sigma')), heat.encoding);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThan(0.4);
    for (const t of ['pi', 'lone-pair', 'core'] as const) expect(channelMax(d.volume.bytes, 4, d.volumeChannels.indexOf(t))).toBe(0);
    // The σ channel holds most of its probability above 10⁻³ bohr⁻³, and less at higher levels.
    const p = heat.channels.find((c) => c.type === 'sigma')!.probabilityAbove;
    expect(probabilityAt(heat.levels, p, -3)!).toBeGreaterThan(0.9);
    for (let i = 1; i < p.length; i++) expect(p[i]!).toBeLessThanOrEqual(p[i - 1]! + 1e-12);
  });
  it('density: ψ ≥ 0 and ψ < 0 in separate channels, never both in one voxel', () => {
    const d = decodeDensity(dens);
    expect(d.volumeChannels).toEqual(['psi-positive', 'psi-negative']);
    expect(channelMax(d.volume.bytes, 2, 0)).toBeGreaterThan(0);
    expect(channelMax(d.volume.bytes, 2, 1)).toBeGreaterThan(0); // σ* of H2 changes sign between the atoms
    for (let i = 0; i < d.volume.bytes.length; i += 2) expect(d.volume.bytes[i]! > 0 && d.volume.bytes[i + 1]! > 0).toBe(false);
  });
  it('rejects a volume whose length does not match its box', () => {
    expect(() => decodeHeatmap({ ...heat, volume: { ...heat.volume, data: heat.volume.data.slice(0, -4) } })).toThrow(/expected/);
  });
});

describe('colors', () => {
  const luminance = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  };
  it('every ramp runs from dark to light, so brightness reads as |ψ|²', () => {
    for (const [name, ramp] of Object.entries(RAMPS)) {
      const l = ramp.map(luminance);
      for (let i = 1; i < l.length; i++) expect(l[i]!, name).toBeGreaterThan(l[i - 1]!);
    }
  });
  it('ramp texels interpolate the anchors', () => {
    const t = rampTexels(['#000000', '#ffffff'], 3);
    expect([...t]).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
    const s = rampTexels(RAMPS.sigma);
    expect(s).toHaveLength(256 * 4);
    expect([...s.slice(0, 3)]).toEqual([0x2a, 0x16, 0x00]);
    expect([...s.slice(-4, -1)]).toEqual([0xff, 0xf6, 0xd5]);
  });
  it('composition parts are fractions of the listed weights', () => {
    const c = { orbitalId: 'x', spatialIndex: 0, occupation: 0, energy: 0.1, label: 'π*', composition: [{ type: 'pi-star', weight: 0.9 }, { type: 'sigma-star', weight: 0.05 }] } as CanonicalComposition;
    const parts = compositionParts(c);
    expect(parts.map((p) => p.type)).toEqual(['pi-star', 'sigma-star']);
    expect(parts.reduce((a, p) => a + p.fraction, 0)).toBeCloseTo(1, 12);
    expect(parts[0]!.weight).toBe(0.9);
    expect(compositionParts(undefined)).toEqual([]);
  });
});
