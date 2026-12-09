import Ajv2020 from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import common from '../schemas/common.schema.json';
import request from '../schemas/request.schema.json';
import job from '../schemas/job.schema.json';
import scfResult from '../schemas/scf-result.schema.json';
import hamiltonianResult from '../schemas/hamiltonian-result.schema.json';
import terms from '../schemas/terms.schema.json';
import orbitalSamples from '../schemas/orbital-samples.schema.json';
import localizedOrbitals from '../schemas/localized-orbitals.schema.json';
import orbitalHeatmap from '../schemas/orbital-heatmap.schema.json';
import orbitalDensity from '../schemas/orbital-density.schema.json';
import type {
  HamiltonianResult, JobEnvelope, JobRequest, LobeMesh, LocalizedOrbitals, OrbitalDensity, OrbitalHeatmap, OrbitalSamples, ScfResult, VolumeBlock,
} from './types.js';

export const SCHEMA_VERSION = 1;

const ajv = new Ajv2020({ allErrors: true, strict: false });
ajv.addSchema([common, terms, request]);

export interface ValidationOutcome<T> { readonly ok: boolean; readonly value?: T; readonly errors: readonly string[] }

function wrap<T>(fn: ValidateFunction): (x: unknown) => ValidationOutcome<T> {
  return (x) => {
    const ok = fn(x) as boolean;
    const errors = ok ? [] : (fn.errors ?? []).map((e: ErrorObject) => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`);
    return ok ? { ok, value: x as T, errors } : { ok, errors };
  };
}

/**
 * A validator compiled on first use. Orbital display responses are validated in the heatmap worker (or by tests), so
 * the app's start-up does not pay for compiling their schemas.
 */
function lazy<T>(schema: object): (x: unknown) => ValidationOutcome<T> {
  let check: ((x: unknown) => ValidationOutcome<T>) | null = null;
  return (x) => (check ??= wrap<T>(ajv.compile(schema)))(x);
}

export const validateJobRequest = wrap<JobRequest>(ajv.getSchema(request.$id)!);
export const validateJob = wrap<JobEnvelope>(ajv.compile(job));
export const validateScfResult = wrap<ScfResult>(ajv.compile(scfResult));
export const validateHamiltonianResult = wrap<HamiltonianResult>(ajv.compile(hamiltonianResult));
const validateOrbitalSamplesSchema = lazy<OrbitalSamples>(orbitalSamples);
/** Schema check plus the length invariants JSON Schema cannot express (3 coordinates and one phase per point). */
export function validateOrbitalSamples(x: unknown): ValidationOutcome<OrbitalSamples> {
  const r = validateOrbitalSamplesSchema(x);
  if (!r.ok) return r;
  const v = r.value!;
  const errors: string[] = [];
  if (v.points.length !== 3 * v.count) errors.push(`/points has ${v.points.length} numbers, expected 3 × count = ${3 * v.count}`);
  if (v.phase.length !== v.count) errors.push(`/phase has ${v.phase.length} entries, expected count = ${v.count}`);
  if (!v.points.every(Number.isFinite)) errors.push('/points contains a non-finite value');
  return errors.length ? { ok: false, errors } : r;
}

const validateLocalizedOrbitalsSchema = lazy<LocalizedOrbitals>(localizedOrbitals);

/** Integrity of one mesh: whole triangles and vectors, one normal per vertex, face indices in range, finite numbers. */
export function meshErrors(m: LobeMesh, path: string): string[] {
  const errors: string[] = [];
  if (m.vertices.length % 3) errors.push(`${path}/vertices length ${m.vertices.length} is not a multiple of 3`);
  if (m.normals.length !== m.vertices.length) errors.push(`${path}/normals has ${m.normals.length} numbers, expected ${m.vertices.length}`);
  if (m.faces.length % 3) errors.push(`${path}/faces length ${m.faces.length} is not a multiple of 3`);
  const n = m.vertices.length / 3;
  if (m.faces.some((f) => f >= n)) errors.push(`${path}/faces refers to a vertex beyond ${n - 1}`);
  if (!m.vertices.every(Number.isFinite) || !m.normals.every(Number.isFinite)) errors.push(`${path} contains a non-finite value`);
  return errors;
}

/** Schema check plus mesh integrity and the counts invariant (counts match the listed orbital types). */
export function validateLocalizedOrbitals(x: unknown): ValidationOutcome<LocalizedOrbitals> {
  const r = validateLocalizedOrbitalsSchema(x);
  if (!r.ok) return r;
  const v = r.value!;
  const errors: string[] = [];
  v.orbitals.forEach((o, i) => o.surfaces.forEach((s, j) => {
    errors.push(...meshErrors(s.positive, `/orbitals/${i}/surfaces/${j}/positive`), ...meshErrors(s.negative, `/orbitals/${i}/surfaces/${j}/negative`));
  }));
  for (const t of ['core', 'lone-pair', 'sigma', 'pi'] as const) {
    const n = v.orbitals.filter((o) => o.type === t).length;
    if (v.counts[t] !== n) errors.push(`/counts/${t} is ${v.counts[t]} but ${n} orbitals have that type`);
  }
  if (v.orbitals.length !== v.nOccupied) errors.push(`/orbitals has ${v.orbitals.length} entries, expected nOccupied = ${v.nOccupied}`);
  return errors.length ? { ok: false, errors } : r;
}

const validateOrbitalHeatmapSchema = lazy<OrbitalHeatmap>(orbitalHeatmap);
const validateOrbitalDensitySchema = lazy<OrbitalDensity>(orbitalDensity);

/** Bytes encoded by a base64 string (without decoding it). */
export function base64Length(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return (b64.length / 4) * 3 - pad;
}

/** A stored box lies inside the grid and its data holds exactly shape × channels bytes. */
export function volumeErrors(v: VolumeBlock, gridShape: readonly number[], channels: number, path: string): string[] {
  const errors: string[] = [];
  const n = v.shape[0]! * v.shape[1]! * v.shape[2]!;
  if (v.data.length % 4) errors.push(`${path}/data is not padded base64`);
  else if (base64Length(v.data) !== n * channels) errors.push(`${path}/data holds ${base64Length(v.data)} bytes, expected ${n * channels}`);
  for (let k = 0; k < 3; k++) {
    if (n > 0 && v.offset[k]! + v.shape[k]! > gridShape[k]!) errors.push(`${path} extends beyond the grid along axis ${k}`);
  }
  return errors;
}

/** Schema check plus volume sizes and the counts invariants. */
export function validateOrbitalHeatmap(x: unknown): ValidationOutcome<OrbitalHeatmap> {
  const r = validateOrbitalHeatmapSchema(x);
  if (!r.ok) return r;
  const v = r.value!;
  const errors = volumeErrors(v.volume, v.grid.shape, 4, '/volume');
  v.orbitals.forEach((o, i) => errors.push(...volumeErrors(o.volume, v.grid.shape, 1, `/orbitals/${i}/volume`)));
  for (const t of ['core', 'lone-pair', 'sigma', 'pi'] as const) {
    const n = v.orbitals.filter((o) => o.type === t).length;
    if (v.counts[t] !== n) errors.push(`/counts/${t} is ${v.counts[t]} but ${n} orbitals have that type`);
  }
  if (v.orbitals.length !== v.nOccupied) errors.push(`/orbitals has ${v.orbitals.length} entries, expected nOccupied = ${v.nOccupied}`);
  if (v.orbitals.some((o) => o.probabilityAbove.length !== v.levels.length)) errors.push('/orbitals: probabilityAbove does not match levels');
  v.orbitals.forEach((o, i) => {
    if (v.volume.channels[o.channel] !== o.type) errors.push(`/orbitals/${i}/channel ${o.channel} does not hold type ${o.type}`);
  });
  v.channels.forEach((c, i) => {
    if (v.volume.channels[i] !== c.type) errors.push(`/channels/${i} is ${c.type} but volume channel ${i} is ${v.volume.channels[i]}`);
  });
  return errors.length ? { ok: false, errors } : r;
}

export function validateOrbitalDensity(x: unknown): ValidationOutcome<OrbitalDensity> {
  const r = validateOrbitalDensitySchema(x);
  if (!r.ok) return r;
  const v = r.value!;
  const errors = volumeErrors(v.volume, v.grid.shape, 2, '/volume');
  if (v.probabilityAbove.length !== v.levels.length) errors.push('/probabilityAbove does not match levels');
  return errors.length ? { ok: false, errors } : r;
}

export class ContractError extends Error {
  constructor(readonly what: string, readonly errors: readonly string[]) {
    super(`${what} violates the v1 contract: ${errors.slice(0, 3).join('; ')}`);
    this.name = 'ContractError';
  }
}

export function assertValid<T>(what: string, outcome: ValidationOutcome<T>): T {
  if (!outcome.ok) throw new ContractError(what, outcome.errors);
  return outcome.value as T;
}
