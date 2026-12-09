/** TS mirror of schemas/*.schema.json (v1). Kept in sync by test/contract.test.ts. */
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'nonconverged' | 'cancelling' | 'cancelled';
export type Operation = 'orbitals.generate' | 'hamiltonian.generate';
export type ErrorCode =
  | 'INVALID_REQUEST' | 'INVALID_STRUCTURE' | 'UNSUPPORTED_ELEMENT' | 'UNSUPPORTED_METHOD' | 'INVALID_ELECTRON_STATE'
  | 'SCF_NONCONVERGED' | 'INVALID_ACTIVE_SPACE' | 'RESOURCE_LIMIT' | 'STALE_REFERENCE' | 'NOT_FOUND' | 'ARTIFACT_CORRUPT'
  | 'CANCELLED' | 'ENGINE_ERROR' | 'VALIDATION_FAILED';

export interface ApiError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly fieldPath?: string;
  readonly recoverable: boolean;
  readonly suggestion?: string;
  readonly logId?: string;
}

export interface SnapshotWire {
  readonly moleculeId: string;
  readonly moleculeRevision: number;
  readonly conformerId: string;
  readonly geometryUnit: 'angstrom';
  readonly nuclei: readonly { readonly atomId: string; readonly atomicNumber: number; readonly cartPos: readonly [number, number, number] }[];
  readonly electronicState: { readonly charge: number; readonly multiplicity: number };
  readonly inputHash: string;
}

export interface ScfMethod {
  readonly reference: 'RHF';
  readonly basis: 'sto-3g';
  readonly scfTolerance: number;
  readonly maxCycles: number;
}

export interface OrbitalsGenerateRequest {
  readonly schemaVersion: 1;
  readonly operation: 'orbitals.generate';
  readonly snapshot: SnapshotWire;
  readonly method: ScfMethod;
  readonly resources?: { readonly threads?: number; readonly memoryMiB?: number };
}

export interface ActiveSpaceSelection {
  readonly activeOrbitalIds: readonly string[];
  readonly frozenOccupiedIds: readonly string[];
  readonly excludedVirtualIds: readonly string[];
}

export interface HamiltonianGenerateRequest {
  readonly schemaVersion: 1;
  readonly operation: 'hamiltonian.generate';
  readonly scfResultId: string;
  readonly activeSpace: ActiveSpaceSelection;
  readonly conventionVersion: 'moleq-hamiltonian-v1';
  readonly mapping: 'jordan-wigner';
  readonly coefficientThreshold: number;
}

export type JobRequest = OrbitalsGenerateRequest | HamiltonianGenerateRequest;

export interface JobEnvelope {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly operation: Operation;
  readonly status: JobStatus;
  readonly inputHash: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly stage: string;
  readonly resultId?: string;
  readonly error?: ApiError;
  readonly diagnostics?: readonly string[];
}

export interface ArtifactRef {
  readonly sha256: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly shape?: readonly number[];
  readonly dtype?: 'float64' | 'complex128';
  readonly axisLabels?: readonly string[];
  readonly unit?: string;
}

export interface EngineProvenance {
  readonly engine: string;
  readonly engineVersion: string;
  readonly appVersion: string;
  readonly adapterVersion: string;
  readonly optionsHash: string;
  readonly createdAt: string;
  readonly numpyVersion?: string;
}

export interface OrbitalRecord {
  readonly id: string;
  readonly spatialIndex: number;
  readonly energy: number;
  readonly occupation: 0 | 2;
  readonly symmetryLabel?: string;
  readonly character: readonly { readonly ao: string; readonly weight: number }[];
}

export interface ScfResult {
  readonly schemaVersion: 1;
  readonly kind: 'scf';
  readonly id: string;
  readonly snapshot: SnapshotWire;
  readonly method: ScfMethod;
  readonly inputHash: string;
  readonly converged: true;
  readonly iterations?: number | null;
  readonly energies: { readonly unit: 'hartree'; readonly total: number; readonly electronic: number; readonly nuclearRepulsion: number };
  readonly nElectrons: number;
  readonly nAO: number;
  readonly nMO: number;
  readonly basis: { readonly name: string; readonly cartesian: boolean; readonly aoLabels: readonly string[] };
  readonly orbitals: readonly OrbitalRecord[];
  readonly homoIndex: number;
  readonly lumoIndex: number | null;
  readonly diagnostics: { readonly orthonormalityResidual: number; readonly warnings: readonly string[] };
  readonly artifacts: { readonly moCoefficients: ArtifactRef; readonly overlap: ArtifactRef; readonly moEnergies: ArtifactRef };
  readonly provenance: EngineProvenance;
}

export interface TermStats {
  readonly termCount: number;
  readonly droppedCount: number;
  readonly droppedCoefficientL1: number;
  readonly identityCoefficient: number;
}

export interface HamiltonianResult {
  readonly schemaVersion: 1;
  readonly kind: 'hamiltonian';
  readonly id: string;
  readonly scfResultId: string;
  readonly snapshotInputHash: string;
  readonly scfInputHash: string;
  readonly inputHash: string;
  readonly activeSpace: ActiveSpaceSelection & { readonly activeAlphaElectrons: number; readonly activeBetaElectrons: number; readonly label: string };
  readonly conventionVersion: 'moleq-hamiltonian-v1';
  readonly units: 'hartree';
  readonly spinOrbitalOrdering: 'interleaved-alpha-beta';
  readonly nSpinOrbitals: number;
  readonly nQubits: number;
  readonly mapping: 'jordan-wigner';
  readonly constantEnergy: number;
  readonly coefficientThreshold: number;
  readonly fermionic: TermStats;
  readonly pauli: TermStats & { readonly maxImaginaryResidual: number };
  readonly diagnostics: {
    readonly hermiticityResidual: number;
    readonly referenceDeterminantEnergy: number;
    readonly scfTotalEnergy: number;
    readonly casciEnergy: number;
    readonly sectorGroundEnergy: number | null;
    readonly fermionPauliMatrixResidual: number | null;
    readonly validation: 'passed' | 'failed' | 'partial';
    readonly notes: readonly string[];
  };
  readonly artifacts: { readonly h1Effective: ArtifactRef; readonly eriChemists: ArtifactRef; readonly fermionicTerms: ArtifactRef; readonly pauliTerms: ArtifactRef };
  readonly provenance: EngineProvenance;
}

export interface FermionicTerm {
  readonly operators: readonly { readonly mode: number; readonly action: 'create' | 'annihilate' }[];
  readonly coefficient: { readonly re: number; readonly im: number };
}
export interface PauliTerm {
  readonly factors: readonly { readonly qubit: number; readonly pauli: 'X' | 'Y' | 'Z' }[];
  readonly coefficient: { readonly re: number; readonly im: number };
}
export type TermPage =
  | { readonly representation: 'fermionic'; readonly total: number; readonly terms: readonly FermionicTerm[] }
  | { readonly representation: 'pauli'; readonly total: number; readonly terms: readonly PauliTerm[] };

/** Response of orbitals.samples (schemas/orbital-samples.schema.json): random points drawn from |ψ|². */
export interface OrbitalSamples {
  readonly schemaVersion: 1;
  readonly kind: 'orbital-samples';
  readonly scfResultId: string;
  readonly orbitalId: string;
  readonly spatialIndex: number;
  /** Hartree. */
  readonly energy: number;
  readonly occupation: number;
  readonly count: number;
  readonly seed: number;
  readonly geometryUnit: 'angstrom';
  /** Flat x0, y0, z0, x1, … in Å; length 3 × count. */
  readonly points: readonly number[];
  /** Sign of ψ at each point; length count. */
  readonly phase: readonly (1 | -1)[];
  readonly grid: {
    readonly origin: readonly number[]; readonly spacing: number; readonly requestedSpacing: number;
    readonly shape: readonly number[]; readonly padding: number; readonly unit: 'angstrom';
  };
  /** ∫_box |ψ|² dV by the midpoint rule; close to 1 when the box holds the orbital and the grid resolves it. */
  readonly probabilityInBox: number;
  readonly method: string;
  readonly provenance: Readonly<Record<string, string>>;
  readonly note: string;
}

/** Closed triangle mesh: flat x,y,z vertices (Å), outward unit normals, faces wound counter-clockwise from outside. */
export interface LobeMesh {
  readonly vertices: readonly number[];
  readonly normals: readonly number[];
  readonly faces: readonly number[];
}

/** ± isosurfaces of one localized orbital (atomId null) or of one atomic hybrid (atomId set). */
export interface LobeSurface {
  readonly atomId: string | null;
  /** |ψ| on the surface, bohr^-3/2. */
  readonly isovalue: number;
  /** Fraction of |ψ|² inside the surface on the grid used. */
  readonly enclosedFraction: number;
  readonly probabilityInBox: number;
  /** Å; finer than the display grid when `refined` (compact core orbitals). */
  readonly spacing: number;
  readonly refined: boolean;
  readonly positive: LobeMesh;
  readonly negative: LobeMesh;
}

export type LocalizedOrbitalType = 'core' | 'lone-pair' | 'sigma' | 'pi';

export interface LocalizedOrbital {
  readonly id: string;
  readonly index: number;
  readonly type: LocalizedOrbitalType;
  readonly label: string;
  /** Atoms with IAO population ≥ 0.1, largest first. */
  readonly centers: readonly string[];
  readonly populations: readonly { readonly atomId: string; readonly population: number }[];
  readonly twoCenterFraction: number;
  readonly perpendicularPFraction: number | null;
  /** π orbitals: unit p direction, the side where ψ > 0. */
  readonly planeNormal: readonly number[] | null;
  readonly centroid: readonly number[];
  readonly labelPosition: readonly number[];
  readonly hybrids: readonly { readonly atomId: string; readonly weight: number; readonly sCharacter: number; readonly pCharacter: number; readonly label: string }[];
  /** Empty when the orbital is not drawn (cores unless requested). */
  readonly surfaces: readonly LobeSurface[];
}

/** Response to orbitals.localized: intrinsic bond orbitals of one SCF result with their surfaces. */
export interface LocalizedOrbitals {
  readonly schemaVersion: 1;
  readonly kind: 'localized-orbitals';
  readonly scfResultId: string;
  readonly representation: 'bonds' | 'hybrids';
  readonly enclosedFraction: number;
  readonly includeCore: boolean;
  readonly geometryUnit: 'angstrom';
  readonly isovalueUnit: 'bohr^-3/2';
  readonly method: { readonly name: 'IBO'; readonly exponent: number; readonly iaoReferenceBasis: string; readonly implementation: string; readonly reference: string; readonly classification: string };
  readonly grid: { readonly origin: readonly number[]; readonly spacing: number; readonly requestedSpacing: number; readonly shape: readonly number[]; readonly padding: number; readonly unit: 'angstrom' };
  readonly nOccupied: number;
  readonly counts: Readonly<Record<LocalizedOrbitalType, number>>;
  readonly orbitals: readonly LocalizedOrbital[];
  readonly diagnostics: { readonly densityResidual: number; readonly orthonormalityResidual: number; readonly iaoSpanResidual: number; readonly localizationGradient: number; readonly warnings: readonly string[] };
  readonly provenance: Readonly<Record<string, string>>;
  readonly note: string;
}

/** Byte encoding of volume data (schemas/orbital-heatmap.schema.json#/$defs/encoding). */
export interface VolumeEncoding {
  readonly kind: 'log10-uint8';
  /** Byte 0: below 10^log10Min. b = 1…255: log10 |ψ|² = log10Min + (b − 1)/254 · (log10Max − log10Min). */
  readonly log10Min: number;
  readonly log10Max: number;
  readonly layout: 'x-fastest';
  readonly transport: 'base64';
  readonly description: string;
}

export interface VolumeGrid {
  /** Position of grid point (0, 0, 0), Å. */
  readonly origin: readonly number[];
  readonly spacing: number;
  readonly requestedSpacing: number;
  /** Points along x, y, z. */
  readonly shape: readonly number[];
  readonly padding: number;
  readonly unit: 'angstrom';
  readonly pointLayout: 'x-fastest';
}

/** A box of grid points (offset and shape in x, y, z order); voxels outside it are below the encoding floor. */
export interface VolumeBlock {
  readonly offset: readonly number[];
  readonly shape: readonly number[];
  /** base64 bytes, x-fastest; channels interleaved per voxel. */
  readonly data: string;
}

/** Types of the occupied localized orbitals (heatmap channels) and of the virtual ones (MO labels only). */
export type VirtualOrbitalType = 'sigma-star' | 'pi-star' | 'empty';
export type OrbitalTypeId = LocalizedOrbitalType | VirtualOrbitalType | 'unknown';

export interface HeatmapChannel {
  readonly type: LocalizedOrbitalType;
  readonly symbol: string;
  readonly count: number;
  /** Σ|ψ|² h³ of the channel over the grid (≈ count when resolved). */
  readonly integral: number;
  /** Fraction of the channel's probability at or above each level in `levels`. */
  readonly probabilityAbove: readonly number[];
}

export interface HeatmapOrbital extends Omit<LocalizedOrbital, 'surfaces'> {
  readonly symbol: string;
  /** Index of the volume channel holding this orbital's type. */
  readonly channel: number;
  readonly volume: VolumeBlock;
  readonly probabilityInBox: number;
  readonly probabilityAbove: readonly number[];
}

export interface CanonicalComposition {
  readonly orbitalId: string;
  readonly spatialIndex: number;
  readonly occupation: number;
  readonly energy: number;
  /** Weight of each localized type in this canonical orbital (≥ 0.01, largest first; the weights sum to 1). */
  readonly composition: readonly { readonly type: OrbitalTypeId; readonly weight: number }[];
  /** Symbols of the types with weight ≥ 0.2, e.g. "σ + n", "π*". */
  readonly label: string;
}

/** Response to orbitals.heatmap: |ψ|² of the localized occupied orbitals summed per type, each orbital's volume, MO types. */
export interface OrbitalHeatmap {
  readonly schemaVersion: 1;
  readonly kind: 'orbital-heatmap';
  readonly scfResultId: string;
  readonly quantity: '|psi|^2';
  readonly densityUnit: 'bohr^-3';
  readonly geometryUnit: 'angstrom';
  readonly encoding: VolumeEncoding;
  /** log10 of the |ψ|² levels (bohr⁻³) at which probabilities are reported. */
  readonly levels: readonly number[];
  readonly grid: VolumeGrid;
  readonly channels: readonly HeatmapChannel[];
  readonly volume: VolumeBlock & { readonly channels: readonly LocalizedOrbitalType[] };
  readonly nOccupied: number;
  readonly counts: Readonly<Record<LocalizedOrbitalType, number>>;
  readonly orbitals: readonly HeatmapOrbital[];
  readonly canonical: readonly CanonicalComposition[];
  readonly virtualTypes: {
    readonly available: boolean;
    readonly counts: Readonly<Record<VirtualOrbitalType, number>>;
    readonly spanResidual: number | null;
    readonly localizationGradient: number | null;
  };
  readonly method: LocalizedOrbitals['method'];
  readonly diagnostics: {
    readonly densityResidual: number; readonly orthonormalityResidual: number; readonly iaoSpanResidual: number;
    readonly localizationGradient: number; readonly coreSeparation: number; readonly compositionResidual: number;
    readonly warnings: readonly string[];
  };
  readonly provenance: Readonly<Record<string, string>>;
  readonly note: string;
}

/** Response to orbitals.density: |ψ|² of one canonical orbital, channels ψ ≥ 0 and ψ < 0. */
export interface OrbitalDensity {
  readonly schemaVersion: 1;
  readonly kind: 'orbital-density';
  readonly scfResultId: string;
  readonly orbitalId: string;
  readonly spatialIndex: number;
  readonly energy: number;
  readonly occupation: number;
  readonly quantity: '|psi|^2';
  readonly densityUnit: 'bohr^-3';
  readonly geometryUnit: 'angstrom';
  readonly encoding: VolumeEncoding;
  readonly levels: readonly number[];
  readonly grid: VolumeGrid;
  readonly volume: VolumeBlock & { readonly channels: readonly ('psi-positive' | 'psi-negative')[] };
  readonly probabilityInBox: number;
  readonly probabilityAbove: readonly number[];
  readonly diagnostics: { readonly warnings: readonly string[] };
  readonly provenance: Readonly<Record<string, string>>;
  readonly note: string;
}
