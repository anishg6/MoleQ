/** Typed client for the local compute service. Responses are validated against compute-spec v1. */
import {
  assertValid, validateHamiltonianResult, validateJob, validateLocalizedOrbitals, validateOrbitalDensity, validateOrbitalHeatmap, validateOrbitalSamples,
  validateScfResult, type ApiError, type HamiltonianResult, type JobEnvelope, type JobRequest, type LocalizedOrbitals, type OrbitalDensity,
  type OrbitalHeatmap, type OrbitalSamples, type ScfResult, type TermPage,
} from '@moleq/compute-spec';

export class ApiRequestError extends Error {
  constructor(readonly status: number, readonly error: ApiError) {
    super(error.message);
    this.name = 'ApiRequestError';
  }
}

export interface Health { status: 'ok'; appVersion: string; engines: Record<string, string> }
export interface Capabilities {
  elements: number[];
  methods: { reference: string; closedShellOnly: boolean; bases: string[] }[];
  mappings: string[];
  limits: { maxAtoms: number; maxBasisFunctions: number; maxActiveOrbitals: number; maxConcurrentJobs: number; jobTimeoutSeconds: number };
  versions: Record<string, string>;
  constants: { source: string; hartreeToEv: number; bohrRadiusAngstrom: number };
}
export interface Surface { vertices: number[]; normals: number[]; faces: number[] }
export interface OrbitalField {
  scfResultId: string; orbitalId: string; spatialIndex: number; energy: number; occupation: number;
  /** |ψ| on the surfaces (bohr^-3/2): fixed, or found so that the surfaces enclose `enclosedFraction` of |ψ|². */
  isovalue: number; isovalueUnit: string; geometryUnit: 'angstrom';
  isovalueMethod: 'fixed' | 'enclosed-fraction'; enclosedFraction: number | null; enclosedFractionAchieved: number;
  /** True when a fine local grid was needed (compact core orbitals); meshSpacing is that grid's spacing. */
  refined: boolean; meshSpacing: number;
  grid: { origin: number[]; spacing: number; shape: number[]; unit: string };
  normInBox: number; positive: Surface; negative: Surface; note: string;
}
/** Either a fixed isovalue (bohr^-3/2) or the fraction of |ψ|² the surfaces must enclose. */
export type SurfaceLevel = { isovalue: number } | { enclosedFraction: number };
export interface HydrogenProposal { atomicNumber: number; position: [number, number, number]; bondedTo: string }

export interface ClientOptions { baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number }

export function createClient(opts: ClientOptions = {}) {
  const base = opts.baseUrl ?? '';
  const f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 120_000;

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await f(base + path, { ...init, signal: init?.signal ?? ctrl.signal, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
    } catch (e) {
      throw new ApiRequestError(0, { code: 'ENGINE_ERROR', message: `Compute service unreachable (${(e as Error).message}). Start it with "pnpm dev".`, recoverable: true });
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let body: unknown;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (!res.ok) {
      const err = (body as { error?: ApiError } | null)?.error ?? { code: 'ENGINE_ERROR' as const, message: `HTTP ${res.status}`, recoverable: true };
      throw new ApiRequestError(res.status, err);
    }
    return body as T;
  }
  const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

  return {
    health: () => call<Health>('/api/v1/health'),
    capabilities: () => call<Capabilities>('/api/v1/capabilities'),
    submitJob: async (req: JobRequest) => assertValid('job envelope', validateJob(await post<JobEnvelope>('/api/v1/jobs', req))),
    getJob: async (id: string) => assertValid('job envelope', validateJob(await call<JobEnvelope>(`/api/v1/jobs/${encodeURIComponent(id)}`))),
    cancelJob: async (id: string) => assertValid('job envelope', validateJob(await post<JobEnvelope>(`/api/v1/jobs/${encodeURIComponent(id)}/cancel`, {}))),
    getScfResult: async (id: string): Promise<ScfResult> => assertValid('SCF result', validateScfResult(await call(`/api/v1/results/${encodeURIComponent(id)}`))),
    getHamiltonianResult: async (id: string): Promise<HamiltonianResult> =>
      assertValid('Hamiltonian result', validateHamiltonianResult(await call(`/api/v1/results/${encodeURIComponent(id)}`))),
    getTerms: (id: string, representation: 'pauli' | 'fermionic') =>
      call<TermPage>(`/api/v1/hamiltonians/${encodeURIComponent(id)}/terms?representation=${representation}`),
    exportUrl: (id: string, format: 'json' | 'fermionic-csv' | 'pauli-csv') => `${base}/api/v1/hamiltonians/${encodeURIComponent(id)}/export?format=${format}`,
    orbitalField: (scfResultId: string, orbitalId: string, level: SurfaceLevel, spacing: number) =>
      post<OrbitalField>('/api/v1/orbitals/field', { schemaVersion: 1, operation: 'orbitals.field', scfResultId, orbitalId, ...level, spacing }),
    /** Intrinsic bond orbitals (σ/π bonds, lone pairs, cores) of an SCF result, with surfaces enclosing a fraction of |ψ|². */
    localizedOrbitals: async (scfResultId: string, representation: 'bonds' | 'hybrids', enclosedFraction: number, spacing: number, includeCore: boolean): Promise<LocalizedOrbitals> =>
      assertValid('localized orbitals', validateLocalizedOrbitals(await post('/api/v1/orbitals/localized', {
        schemaVersion: 1, operation: 'orbitals.localized', scfResultId, representation, enclosedFraction, spacing, includeCore,
      }))),
    /** Random points drawn from |ψ|² of one orbital (seeded; equal inputs give identical points). */
    orbitalSamples: async (scfResultId: string, orbitalId: string, count: number, seed: number, spacing: number): Promise<OrbitalSamples> =>
      assertValid('orbital samples', validateOrbitalSamples(await post('/api/v1/orbitals/samples', {
        schemaVersion: 1, operation: 'orbitals.samples', scfResultId, orbitalId, count, seed, spacing,
      }))),
    /** |ψ|² of the localized occupied orbitals summed per type (σ, π, lone pair, core), each orbital's volume and MO types. */
    orbitalHeatmap: async (scfResultId: string, spacing: number): Promise<OrbitalHeatmap> =>
      assertValid('orbital heatmap', validateOrbitalHeatmap(await post('/api/v1/orbitals/heatmap', {
        schemaVersion: 1, operation: 'orbitals.heatmap', scfResultId, spacing,
      }))),
    /** |ψ|² of one canonical orbital as a volume split by the sign of ψ. */
    orbitalDensity: async (scfResultId: string, orbitalId: string, spacing: number): Promise<OrbitalDensity> =>
      assertValid('orbital density', validateOrbitalDensity(await post('/api/v1/orbitals/density', {
        schemaVersion: 1, operation: 'orbitals.density', scfResultId, orbitalId, spacing,
      }))),
    completeHydrogens: (atoms: { id: string; atomicNumber: number; position: readonly [number, number, number] }[], bonds: { id: string; atomA: string; atomB: string; order: string }[], targetAtomIds?: string[]) =>
      post<{ proposals: HydrogenProposal[]; provenance: Record<string, string> }>('/api/v1/chemistry/complete-hydrogens', {
        schemaVersion: 1, operation: 'chemistry.completeHydrogens', geometryUnit: 'angstrom', atoms, bonds, ...(targetAtomIds ? { targetAtomIds } : {}),
      }),
  };
}
export type MoleqClient = ReturnType<typeof createClient>;
