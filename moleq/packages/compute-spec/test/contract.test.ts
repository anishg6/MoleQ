import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { snapshotHash, canonicalSnapshotEncoding, type NuclearSite } from '@moleq/kernel';
import { validateJob, validateJobRequest, validateLocalizedOrbitals, validateOrbitalDensity, validateOrbitalHeatmap, validateOrbitalSamples } from '../src/index.js';

const dir = join(__dirname, '..', 'examples');
const read = (p: string) => JSON.parse(readFileSync(join(dir, p), 'utf8'));

describe('compute-spec v1 contract (shared with Python tests)', () => {
  it.each(readdirSync(join(dir, 'valid')))('valid example %s passes', (f) => {
    const r = validateJobRequest(read(`valid/${f}`));
    expect(r.errors).toEqual([]);
  });
  it.each(readdirSync(join(dir, 'invalid')))('invalid example %s is rejected', (f) => {
    expect(validateJobRequest(read(`invalid/${f}`)).ok).toBe(false);
  });
  it('kernel canonical snapshot encoding/hash matches the shared fixture', () => {
    const fx = read('snapshot-hash.json');
    expect(canonicalSnapshotEncoding(fx.nuclei as NuclearSite[], fx.electronicState)).toBe(fx.encoding);
    expect(snapshotHash(fx.nuclei as NuclearSite[], fx.electronicState)).toBe(fx.sha256);
  });
  it('job envelope invariants: succeeded requires resultId; failed requires error and no result', () => {
    const base = { schemaVersion: 1, id: 'job-1', operation: 'orbitals.generate', inputHash: 'a'.repeat(64), createdAt: 't', updatedAt: 't', stage: 'done' };
    expect(validateJob({ ...base, status: 'succeeded' }).ok).toBe(false);
    expect(validateJob({ ...base, status: 'succeeded', resultId: 'scf-1' }).ok).toBe(true);
    expect(validateJob({ ...base, status: 'failed', resultId: 'scf-1', error: { code: 'ENGINE_ERROR', message: 'x', recoverable: true } }).ok).toBe(false);
    expect(validateJob({ ...base, status: 'failed', error: { code: 'ENGINE_ERROR', message: 'x', recoverable: true } }).ok).toBe(true);
  });
});

describe('orbital-samples v1 response', () => {
  const ok = {
    schemaVersion: 1, kind: 'orbital-samples', scfResultId: 'scf-1', orbitalId: 'scf-1/mo0', spatialIndex: 0, energy: -0.57, occupation: 2,
    count: 100, seed: 0, geometryUnit: 'angstrom',
    points: Array.from({ length: 300 }, (_, i) => (i % 7) * 0.1), phase: Array.from({ length: 100 }, (_, i) => (i % 2 ? 1 : -1)),
    grid: { origin: [-3.5, -3.5, -3.5], spacing: 0.1, requestedSpacing: 0.1, shape: [70, 70, 78], padding: 3.5, unit: 'angstrom' },
    probabilityInBox: 0.9999, method: 'inverse-CDF', provenance: { engine: 'PySCF', engineVersion: '2.15.1', rng: 'PCG64' }, note: 'x',
  };
  it('accepts a well-formed response', () => expect(validateOrbitalSamples(ok).errors).toEqual([]));
  it('rejects wrong lengths, phases and units', () => {
    expect(validateOrbitalSamples({ ...ok, points: ok.points.slice(1) }).ok).toBe(false);
    expect(validateOrbitalSamples({ ...ok, phase: ok.phase.slice(1) }).ok).toBe(false);
    expect(validateOrbitalSamples({ ...ok, phase: [...ok.phase.slice(1), 0] }).ok).toBe(false);
    expect(validateOrbitalSamples({ ...ok, geometryUnit: 'bohr' }).ok).toBe(false);
    expect(validateOrbitalSamples({ ...ok, extra: 1 }).ok).toBe(false);
  });
});

describe('localized-orbitals v1 response', () => {
  // Produced by the Python service (H2, RHF/STO-3G, 0.3 Å grid); TS and Python validate the same document.
  const real = read('responses/localized-orbitals-h2.json');
  const o = real.orbitals[0];
  const s = o.surfaces[0];
  const withSurface = (patch: Record<string, unknown>) => ({ ...real, orbitals: [{ ...o, surfaces: [{ ...s, ...patch }] }] });
  it('accepts the response produced by the compute service', () => {
    expect(validateLocalizedOrbitals(real).errors).toEqual([]);
    expect(real.counts).toEqual({ core: 0, 'lone-pair': 0, sigma: 1, pi: 0 });
    expect(o.label).toBe('σ H–H');
  });
  it('rejects broken meshes', () => {
    expect(validateLocalizedOrbitals(withSurface({ positive: { ...s.positive, faces: [...s.positive.faces.slice(0, -1), 1e6] } })).ok).toBe(false);
    expect(validateLocalizedOrbitals(withSurface({ positive: { ...s.positive, normals: s.positive.normals.slice(3) } })).ok).toBe(false);
    expect(validateLocalizedOrbitals(withSurface({ positive: { ...s.positive, faces: s.positive.faces.slice(1) } })).ok).toBe(false);
  });
  it('rejects inconsistent counts, unknown types and extra fields', () => {
    expect(validateLocalizedOrbitals({ ...real, counts: { ...real.counts, pi: 1 } }).ok).toBe(false);
    expect(validateLocalizedOrbitals({ ...real, nOccupied: 2 }).ok).toBe(false);
    expect(validateLocalizedOrbitals({ ...real, orbitals: [{ ...o, type: 'delta' }] }).ok).toBe(false);
    expect(validateLocalizedOrbitals({ ...real, kind: 'orbital-samples' }).ok).toBe(false);
    expect(validateLocalizedOrbitals({ ...real, extra: 1 }).ok).toBe(false);
  });
});

describe('orbital-heatmap and orbital-density v1 responses', () => {
  // Produced by the Python service (H2, RHF/STO-3G, 0.4 Å grid); a Python test checks them against its current output.
  const heat = read('responses/orbital-heatmap-h2.json');
  const dens = read('responses/orbital-density-h2.json');
  const vol = heat.volume;
  it('accepts the responses produced by the compute service', () => {
    expect(validateOrbitalHeatmap(heat).errors).toEqual([]);
    expect(validateOrbitalDensity(dens).errors).toEqual([]);
    expect(heat.counts).toEqual({ core: 0, 'lone-pair': 0, sigma: 1, pi: 0 });
    expect(heat.canonical.map((c: { label: string }) => c.label)).toEqual(['σ', 'σ*']);
  });
  it('rejects volumes whose bytes or box do not fit', () => {
    expect(validateOrbitalHeatmap({ ...heat, volume: { ...vol, data: vol.data.slice(4) } }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, volume: { ...vol, data: `${vol.data}A` } }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, volume: { ...vol, offset: [heat.grid.shape[0], 0, 0] } }).ok).toBe(false);
    expect(validateOrbitalDensity({ ...dens, volume: { ...dens.volume, shape: [1, 1, 1] } }).ok).toBe(false);
  });
  it('rejects channels, counts and levels that disagree', () => {
    expect(validateOrbitalHeatmap({ ...heat, volume: { ...vol, channels: ['sigma', 'sigma', 'lone-pair', 'core'] } }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, volume: { ...vol, channels: ['pi', 'sigma', 'lone-pair', 'core'] } }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, counts: { ...heat.counts, pi: 1 } }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, orbitals: [{ ...heat.orbitals[0], probabilityAbove: [1] }] }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, kind: 'orbital-density' }).ok).toBe(false);
    expect(validateOrbitalHeatmap({ ...heat, extra: 1 }).ok).toBe(false);
    expect(validateOrbitalDensity({ ...dens, volume: { ...dens.volume, channels: ['psi-positive', 'psi-positive'] } }).ok).toBe(false);
  });
});
