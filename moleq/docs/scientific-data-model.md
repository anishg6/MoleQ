# Scientific data model — recommended canonical design

## Principle
The native project is not an RDKit molecule, a PySCF object, a Three.js scene or an XYZ file. It is a versioned, engine-independent scientific document. RDKit handles chemical interpretation and PySCF handles electronic structure; both are adapters. QCSchema is an interchange standard, not the editor's persistence model. Keep graph identity, conformer coordinates and electronic calculation provenance independently addressable.

```mermaid
erDiagram
  PROJECT ||--o{ MOLECULE_DOCUMENT : contains
  MOLECULE_DOCUMENT ||--|| CHEMICAL_GRAPH : current
  CHEMICAL_GRAPH ||--o{ ATOM : contains
  CHEMICAL_GRAPH ||--o{ BOND : connects
  MOLECULE_DOCUMENT ||--o{ CONFORMER : contains
  MOLECULE_DOCUMENT ||--|| ELECTRONIC_STATE : selects
  MOLECULE_DOCUMENT ||--o{ SNAPSHOT : captures
  SNAPSHOT ||--o{ SCF_RESULT : computed_from
  SCF_RESULT ||--o{ ORBITAL : contains
  SCF_RESULT ||--o{ ACTIVE_SPACE : defines
  ACTIVE_SPACE ||--o{ HAMILTONIAN_RESULT : produces
  HAMILTONIAN_RESULT ||--o{ ARTIFACT : references
```

## 1. Entity design (illustrative TypeScript, not implemented code)
Use branded IDs and units in internal types, readonly values or controlled immutable updates. Wire schemas validate finite numbers, enum values, references and cross-field invariants; TypeScript brands alone cannot validate JSON.

```ts
type Brand<T, B extends string> = T & { readonly __brand: B };
type AtomId = Brand<string, 'AtomId'>;
type BondId = Brand<string, 'BondId'>;
type GraphId = Brand<string, 'GraphId'>;
type ConformerId = Brand<string, 'ConformerId'>;
type MoleculeId = Brand<string, 'MoleculeId'>;
type SnapshotId = Brand<string, 'SnapshotId'>;
type CalculationId = Brand<string, 'CalculationId'>;
type OrbitalId = Brand<string, 'OrbitalId'>;
type ActiveSpaceId = Brand<string, 'ActiveSpaceId'>;
type Angstrom = Brand<number, 'Angstrom'>;
type Hartree = Brand<number, 'Hartree'>;
type Vec3<T> = readonly [T, T, T];
type BondOrder = 'single' | 'double' | 'triple' | 'aromatic' | 'unknown';
type Origin = 'user' | 'imported' | 'perceived' | 'generated';
interface Provenance {
  readonly origin: Origin;
  readonly source?: string; // URL, database identifier, or generation recipe
  readonly sourceVersion?: string;
  readonly license?: string;
  readonly software?: string;
  readonly parameters?: Readonly<Record<string, string | number | boolean>>;
  readonly seed?: number;
}
interface Atom {
  readonly id: AtomId;
  readonly atomicNumber: number;
  readonly isotopeMassNumber?: number;
  readonly formalCharge?: number; // unknown is not neutral
  readonly radicalElectrons?: number; // graph annotation, not a spin-state solver
  readonly provenance: Provenance;
}
interface Bond {
  readonly id: BondId;
  readonly atomA: AtomId;
  readonly atomB: AtomId;
  readonly order: BondOrder;
  readonly provenance: Provenance;
}
// Ordered neighbors/reference atoms required for stereochemistry; do not store a
// bare CW/CCW label without reference ordering. Design/validate via RDKit adapter.
interface StereoAnnotation {
  readonly kind: 'tetrahedral' | 'doubleBond';
  readonly center: AtomId | BondId;
  readonly orderedReferenceAtoms: readonly AtomId[];
  readonly parity: 'positive' | 'negative' | 'unspecified';
}
interface ChemicalGraph {
  readonly id: GraphId;
  readonly revision: number;
  readonly atoms: readonly Atom[];
  readonly bonds: readonly Bond[];
  readonly stereochemistry: readonly StereoAnnotation[];
  readonly hydrogenPolicy: 'explicit' | 'incomplete';
}
interface Conformer {
  readonly id: ConformerId;
  readonly graphId: GraphId;
  readonly graphRevision: number;
  readonly geometryRevision: number;
  readonly unit: 'angstrom';
  readonly cartPosByAtomId: Readonly<Record<AtomId, Vec3<Angstrom>>>;
  readonly provenance: Provenance;
}
interface ElectronicState {
  readonly charge: number; // signed integer; positive means electrons removed
  readonly multiplicity: number; // 2S+1, positive integer
}
interface MoleculeDocument {
  readonly id: MoleculeId;
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly name: string;
  readonly graph: ChemicalGraph;
  readonly conformers: readonly Conformer[];
  readonly selectedConformerId: ConformerId;
  readonly electronicState: ElectronicState;
}
```

The document may contain disconnected components. Derive components from connectivity, do not maintain two conflicting truth sources. A fragment library template is not a live molecule: clone with fresh IDs when inserted. All nuclei, including H, must be explicit in computation-ready snapshots. Graph formal charges and radical annotations are not computed charges or sufficient to infer spin. Do not guess molecular net charge or multiplicity from a structure without explicit user confirmation/default visibility. The sum of known formal charges is a diagnostic, not a replacement for the selected electronic state. No ghost atoms, pseudopotentials, dummy atoms or periodic images in first slice.

Graph edits invalidate or remove incompatible conformers with explicit user-facing history; never leave positions indexed to a previous graph silently. A new geometry revision need not alter connectivity. Graph changes are not automatically inferred from dragging. Conformer position map is the sole editable coordinate source; flatten to an explicitly ordered array only at compute boundary. Derived formulas, mass, connectivity components, bond lengths, electron counts and qubit counts are not editable persisted fields. Derived caches may exist with dependency hashes.

### Fragment and curated molecule model
```ts
interface AttachmentSite {
  readonly id: string;
  readonly anchorAtomId: AtomId;
  readonly leavingAtomIds: readonly AtomId[];
  readonly direction: Vec3<number>; // normalized, local conformer frame
  readonly orientationReferenceAtomId?: AtomId;
  readonly allowedBondOrders: readonly BondOrder[];
}
interface LibraryEntry {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly kind: 'wholeMolecule' | 'attachableFragment';
  readonly template: MoleculeDocument;
  readonly attachmentSites: readonly AttachmentSite[];
  readonly provenance: Provenance;
  readonly tags: readonly string[];
}
```
Attachment markers in import sources are translated into explicit sites and never treated as real nuclei. A fragment need not be a valid isolated closed-shell molecule; validate its attachment semantics and the resulting compound. Check anchor/leaving references, direction, stereochemical effects, overlap and allowed bond orders. Do not silently optimize geometry or choose an arbitrary target hydrogen. Removing a leaving group on the target and fragment, remapping IDs, adding the new bond and transforming coordinates are one atomic transaction. Library entries retain original metadata and are never mutated by editing an instance.

### Molecule catalog format (version 1, ADR 0003, approved 2026-12-08)
`data/library/catalog/` is generated by `scripts/generate_catalog.py` and read only through `packages/chemistry-data/src/catalog.ts`. All files are untrusted at load time: they are validated, never repaired, and deep-frozen.
- `index.json`: `{ catalogVersion, formatVersion: 1, generator: { software, sourceVersion, seed, recipe }, identity: { service, retrieved }, categories: [{ id, name }], entries: CatalogItem[] }`.
  - `CatalogItem` fields: `id` (pattern `^[a-z0-9][a-z0-9-]{0,63}$`), `name`, `category`, `formula` (Hill order, as `hillFormula`), `atomCount`, `elements` (ascending Z), `synonyms?`, `tags?`, `note?` (tautomer, protonation or stereo remark that is part of the identity), `pubchemCid?`, `pubchemMatch?` (`synonym-match` | `stereo-parent-match`), `bundled?`, `geometry?` (`experimental`).
  - Bundled entries point at `library.json` and have no file.
- `molecules/<id>.json`: `{ formatVersion: 1, id, version, name, geometryUnit: "angstrom", atoms: Z[], formalCharges?: { "<atom index>": q }, xyz: [x, y, z][], bonds: [i, j, order 1|2|3][], inchiKey, inchiKey3D?, provenance: { origin: "generated", source, software, sourceVersion, seed, license } }`.
  - Bonds are Kekulé; there are no aromatic orders.
  - Expanded to a frozen whole-molecule `LibraryEntry`: atom `i` → id `a{i+1}`, bond `k` → `b{n+k+1}`, formal charges on the atoms, electronic state charge 0 and multiplicity 1 (every catalog molecule is neutral and closed-shell).
  - `inchiKey` is the curated SMILES' key. `inchiKey3D` appears only when ring geometry forces stereo that the SMILES leaves open.
  - `provenance.source` records the SMILES, the PubChem CID and relation, the conformer recipe, and any experimental reference geometry (NIST CCCBDB page and primary reference).
- `pubchem-identity.json`: per-entry PubChem lookup record (InChIKey, CID, title, name lookup, status, accepted), produced by `scripts/verify_catalog_pubchem.py`.

### Crystal lattice entity (design only; ADR 0005)
A lattice is a separate kernel entity beside the molecular graph (`packages/kernel/src/lattice.ts`), not a nullable lattice inside it. It is geometry for design: calculation snapshots never contain lattices, and RHF is blocked while a project holds one.
```ts
interface LatticeSite { readonly z: number; readonly f: Vec3; readonly label?: string } // atomic number, fractional coordinates
type CellRun = readonly [i0: number, i1: number, j: number, k: number];            // cells i0 ≤ i < i1 of row j, layer k
interface LatticeEntity {
  readonly id: LatticeId;                                   // 'l1', 'l2', …
  readonly name: string;
  readonly cell: readonly [Vec3, Vec3, Vec3];               // a₁, a₂, a₃ in Å, molecular frame
  readonly periodic: readonly [boolean, boolean, boolean];  // a 2D sheet repeats along a₁ and a₂ only
  readonly origin: Vec3;                                    // Å, position of cell (0, 0, 0)
  readonly sites: readonly LatticeSite[];
  readonly cells: readonly CellRun[];                       // canonical runs (normalizeCells)
  readonly vacancies: readonly string[];                    // site keys "i,j,k:s"
  readonly substitutions: Readonly<Record<string, number>>; // site key → atomic number
  readonly bondCutoff: number;                              // stick cutoff in Å, drawing only
  readonly template: { readonly id: string; readonly generator: string; readonly params: Readonly<Record<string, number | string | boolean>> };
  readonly provenance: Provenance;                          // generator version, source (COD citation or "design values"), license
}
```
- Atoms are derived, never stored: the atom of cell (i, j, k) and site s sits at origin + (i + f₁)a₁ + (j + f₂)a₂ + (k + f₃)a₃, minus vacancies, with substitutions applied. No atom IDs are minted, so a 100 000-atom sheet is a few runs.
- Every change is one `editLattices` command (add, update, remove): one undo step.
- Limits: 64 lattices per project, 60 000 sites per cell, 150 000 lattice atoms per project, cell indices within ±10 000, at most 100 000 runs, cell lengths 0.05–20 000 Å, non-coplanar cell vectors, stick cutoff 0–10 Å. `latticeProblems` rejects anything else with a message.
- **Document schema 2** (`packages/io/src/native.ts`): a document with lattices is written as `schemaVersion: 2` with a `lattices` array; without lattices it stays schema 1, byte-compatible with earlier files. Earlier builds refuse schema 2 instead of dropping lattices. The project `formatVersion` stays 1. The maintainer approved this public schema change on 2026-12-09.
- The template reference (generator `moleq-lattice/1` and its parameters) lets Regenerate rebuild a lattice while keeping its position, orientation and cells.

## 2. Immutable compute model
```ts
interface NuclearSite {
  readonly atomId: AtomId;
  readonly atomicNumber: number;
  readonly cartPos: Vec3<Angstrom>;
}
interface CalculationSnapshot {
  readonly id: SnapshotId;
  readonly moleculeId: MoleculeId;
  readonly moleculeRevision: number;
  readonly conformerId: ConformerId;
  readonly geometryUnit: 'angstrom';
  readonly nuclei: readonly NuclearSite[]; // fixed order, unique atom IDs
  readonly electronicState: ElectronicState;
  readonly inputHash: string; // versioned exact canonical encoding
}
interface ArtifactRef {
  readonly sha256: string;
  readonly mediaType: string;
  readonly byteLength: number;
  readonly shape?: readonly number[];
  readonly dtype?: 'float64' | 'complex128';
  readonly axisLabels?: readonly string[];
  readonly unit?: string;
}
interface Orbital {
  readonly id: OrbitalId; // scoped to SCF result
  readonly spatialIndex: number; // 0-based, engine order explicitly preserved
  readonly energy: Hartree;
  readonly occupation: 0 | 2; // RHF-only v1
  readonly symmetryLabel?: string;
}
interface ScfResult {
  readonly id: CalculationId;
  readonly snapshotId: SnapshotId;
  readonly reference: 'RHF';
  readonly basisSpec: string;
  readonly basisHash: string;
  readonly converged: boolean;
  readonly totalEnergy: Hartree;
  readonly nuclearRepulsion: Hartree;
  readonly orbitals: readonly Orbital[];
  readonly aoBasisMetadata: ArtifactRef;
  readonly moCoefficients: ArtifactRef; // axes AO, MO
  readonly overlapMatrix: ArtifactRef; // axes AO, AO
  readonly inputHash: string;
  readonly provenance: EngineProvenance;
}
interface EngineProvenance {
  readonly engine: string;
  readonly engineVersion: string;
  readonly appVersion: string;
  readonly adapterVersion: string;
  readonly optionsHash: string;
  readonly createdAt: string; // ISO timestamp, metadata not cache key
}
interface ActiveSpace {
  readonly id: ActiveSpaceId;
  readonly scfResultId: CalculationId;
  readonly activeOrbitalIds: readonly OrbitalId[]; // ordered, defines local index
  readonly frozenOccupiedIds: readonly OrbitalId[];
  readonly excludedVirtualIds: readonly OrbitalId[];
  readonly activeAlphaElectrons: number; // computed/validated
  readonly activeBetaElectrons: number;
}
interface LadderOperator { readonly mode: number; readonly action: 'create' | 'annihilate' }
interface ComplexCoefficient { readonly re: number; readonly im: number }
interface FermionicTerm {
  readonly operators: readonly LadderOperator[]; // left-to-right product; [] = I
  readonly coefficient: ComplexCoefficient;
}
interface PauliTerm {
  readonly factors: readonly { qubit: number; pauli: 'X' | 'Y' | 'Z' }[];
  readonly coefficient: ComplexCoefficient; // im must vanish within tolerance
}
interface HamiltonianResult {
  readonly id: CalculationId;
  readonly activeSpaceId: ActiveSpaceId;
  readonly snapshotId: SnapshotId;
  readonly units: 'hartree';
  readonly conventionVersion: 'moleq-hamiltonian-v1';
  readonly nSpinOrbitals: number;
  readonly activeAlphaElectrons: number;
  readonly activeBetaElectrons: number;
  readonly constantEnergy: Hartree; // E_core before mapping, incl. nuclear repulsion
  readonly integralArtifacts: { h1Effective: ArtifactRef; eriChemists: ArtifactRef };
  readonly fermionicTerms: ArtifactRef; // includes identity exactly once if nonzero
  readonly pauliTerms?: ArtifactRef; // JW constant includes mapped identity terms
  readonly mapping?: 'jordan-wigner';
  readonly spinOrbitalOrdering: 'interleaved-alpha-beta';
  readonly coefficientThreshold: number;
  readonly droppedCoefficientL1: number;
  readonly provenance: EngineProvenance;
  readonly inputHash: string;
}
```
ScfResult above represents a completed result with arrays present; in actual API use a discriminated job/result envelope for queued, running, failed, nonconverged, cancelled and successful states. Nonconverged diagnostics can expose partial data only if labeled and not usable for Hamiltonian generation in v1. Store exact basis/AO ordering (including spherical/cartesian convention), resolved MO coefficients, SCF settings and geometry frame so coefficients and isosurfaces remain interpretable. IDs scope orbitals to a particular result; a new run cannot reuse old orbital IDs even if energy ranks match. Degenerate orbitals can rotate and phase can flip; future tracking requires overlap/subspace methods.

### Provenance, hashes and persistence
- Use immutable calculation inputs and result IDs; maintain current selection and historical results separately. A result is current only if its relevant input dependency hashes match. Revision is for history, not a substitute for scientific equivalence.
- Version a canonical encoding across languages, including exact numeric serialization, ordered nuclei, method, resolved basis, charge, spin, thresholds, engine/adapter version and orbital selection. Test TS/Python agreement; avoid rounding geometry for hashing. Hash actual MO coefficient artifacts if used in subsequent calculation. Do not use canonical SMILES as a geometry/SCF cache key.
- A native project manifest references immutable artifacts via content hash. Small records in JSON; large arrays in typed binary (e.g. NumPy .npy with allow_pickle=False; declared shape/dtype/units, safe parser). No pickles. A portable archive includes manifest, needed artifacts, checksums, README and schemas/version; not absolute paths. Atomic save with migration/version checks; reject corrupted or unknown incompatible files.
- CSV is convenient for terms, not a complete scientific project. JSON structured operators and metadata are authoritative. Export constant offset exactly once; do not add metadata offsets a second time. Preserve double precision in interchange.
- Separate display/camera/selection UI state and ephemeral tool state from scientific project records. Undo operates on scientific edits, not computation records. Store user annotations separately from computed observables. No result silently overwrites input geometry.

## 3. Invariants and validation
| Entity | Invariant |
|---|---|
| Graph | Stable unique IDs; valid endpoints; no self-bonds/duplicate undirected bonds; known atomic numbers supported by element data |
| Conformer | Exactly one finite Cartesian vector per graph atom; revision agreement; no orphan positions |
| Electronic state | Integer charge, positive integer multiplicity, nonnegative electron count, parity/feasibility; RHF requires even electrons and singlet |
| Fragment | Anchor and leaving IDs valid/disjoint; allowed order; usable orientation; validate attachment product |
| Lattice | Three finite, non-coplanar cell vectors of 0.05–20 000 Å; finite origin; 1–60 000 sites with valid Z and finite fractional coordinates; canonical cell runs with indices within ±10 000 and no repeats along a non-periodic axis; vacancies and substitutions name included atoms, never both; stick cutoff 0–10 Å; at most 150 000 lattice atoms |
| Snapshot | Fixed atom order, complete explicit nuclei, supported method, geometry units; no overlaps below documented engine safety tolerance |
| SCF | Convergence, finite energies and dimensions, C†SC ≈ I; orbitals match MO columns and AO metadata |
| Active space | Disjoint exhaustive partition of SCF MOs; frozen occupation=2; excluded occupation=0; nonempty active; electron count from occupations; selected IDs belong to same result |
| Hamiltonian | Hermiticity, correct spin/electron sector, mode ranges, finite coefficients, identity convention, consistent term and integral conventions |
| Artifacts | Hash and declared shape/type/unit validated; no path escape or unsafe deserialization |

## 4. Interoperability choices
- Native project: lossless, versioned, stable IDs and history. XYZ: coordinates + elements only, explicit loss warnings. SDF/MOL: richer chemical graph and stereochemistry; validate with RDKit. SMILES: graph, not a unique geometry; conformer generation is explicit and reproducible. Do not pretend all formats preserve charge/spin or atom IDs.
- QCSchema adapter: fixed ordered nuclei, molecular charge/multiplicity, geometry converted Å↔Bohr using one sourced constant, optional connectivity and provenance. Maintain mapping back to editor IDs, preserve frame and atom ordering; use orientation/COM flags as appropriate for the pinned adapter. Use standard AtomicInput/Result fields where compatible; active-space/Hamiltonian outputs remain versioned MoleQ extensions. Verify against the pinned schema/QCElemental version, do not rely on draft fields.
- RDKit: adapter to/from graph, chemistry warnings, hydrogen completion, conformer generation, aromaticity/stereo; round-trip IDs via explicit mapping, not array indices alone. PySCF: adapter from immutable nuclear snapshot; never infer the electronic Hamiltonian from displayed bond order. Same nuclei, geometry, basis, electronic state and method define the electronic calculation regardless of bond depiction.

See scientific-conventions.md, compute-contracts.md and testing-strategy.md for physics and validation. Interfaces here are a recommendation, to be converted into actual runtime-validated schemas only after review.
