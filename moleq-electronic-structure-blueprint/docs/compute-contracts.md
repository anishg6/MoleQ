# Compute boundary and result contracts

Use versioned JSON Schemas in packages/compute-spec/schemas; runtime validation on both ends. Generate TS types and check Python models in CI. Discriminated operations, typed failure codes, explicit capability constraints. Examples here are conceptual, not live endpoints.

## Operations
| Operation | Input | Output |
|---|---|---|
| capabilities | none | Supported elements, basis, method, limits, versions |
| chemistry.validate | graph/conformer | Diagnostics only; no silent edits |
| chemistry.completeHydrogens | graph/conformer | Proposed structure diff for explicit commit |
| chemistry.generateConformer | graph, seed, options | Proposed conformers and provenance |
| orbitals.generate | immutable snapshot, RHF options | SCF result or typed failure |
| orbitals.field | SCF result ID, orbital ID, grid spec | Scalar field artifact and grid metadata |
| hamiltonian.generate | SCF result ID/hash, active-space selection, threshold, mapping | Integral and operator artifacts |
| jobs.status / cancel | job ID | Actual status; cancellation request/confirmation distinguished |
| artifacts.read | authorized local artifact ID | Validated data, no arbitrary filesystem path |

Example SCF request:
```json
{
  "schemaVersion": 1,
  "operation": "orbitals.generate",
  "snapshot": {
    "geometryUnit": "angstrom",
    "nuclei": [
      {"atomId":"h1","atomicNumber":1,"cartPos":[0,0,0]},
      {"atomId":"h2","atomicNumber":1,"cartPos":[0,0,0.74]}
    ],
    "electronicState":{"charge":0,"multiplicity":1}
  },
  "method":{"reference":"RHF","basis":"sto-3g","scfTolerance":1e-9,"maxCycles":100},
  "resources":{"threads":2,"memoryMiB":1024}
}
```
Geometry here is an illustrative H2 test coordinate, not an experimentally validated equilibrium value. Full schema adds snapshot/document identifiers and versioned hash. Server validates or computes the authoritative content hash; do not trust a client-provided hash alone.

Example active-space request (illustrative MO IDs for ethene/STO-3G, 16 total electrons, 14 spatial orbitals, 8 initially occupied):
```json
{
  "schemaVersion":1,
  "operation":"hamiltonian.generate",
  "scfResultId":"scf-ethene-example",
  "activeSpace":{
    "activeOrbitalIds":["mo6","mo7","mo8","mo9"],
    "frozenOccupiedIds":["mo0","mo1","mo2","mo3","mo4","mo5"],
    "excludedVirtualIds":["mo10","mo11","mo12","mo13"]
  },
  "conventionVersion":"moleq-hamiltonian-v1",
  "mapping":"jordan-wigner",
  "coefficientThreshold":1e-12
}
```
Actual IDs returned by the SCF calculation are required. This is CAS(4,4), 8 spin orbitals prior to reductions. Active electrons derived on server; reject a conflicting client count. Store orbital ordering and exact MO artifact. No arbitrary freezing of singly occupied orbitals in RHF v1.

## Lifecycle
Job envelope is discriminated: queued, running, succeeded, failed, nonconverged, cancelling, cancelled. Include IDs, operation, immutable input hash, timestamp, stage and diagnostics. Only succeeded jobs expose usable scientific artifacts for downstream operations; partial diagnostic data may exist but clearly marked. Progress is indeterminate if no quantitative measure exists. Cancel with cooperative termination or managed worker process; never publish partial success. Use a bounded local queue/worker with memory/time/thread and tensor size caps. Server returns limit errors before expensive allocations where possible. A stale calculation can succeed for its own snapshot but not replace current selection or results silently.

## Errors and compatibility
Typed codes e.g. INVALID_STRUCTURE, UNSUPPORTED_METHOD, INVALID_ELECTRON_STATE, SCF_NONCONVERGED, INVALID_ACTIVE_SPACE, RESOURCE_LIMIT, STALE_REFERENCE, ARTIFACT_CORRUPT, CANCELLED, ENGINE_ERROR. Include field path, human explanation, recoverable flag and suggested next action where applicable. Trace/log IDs separate from scientific metadata. No raw traceback in UI; local detailed log accessible. Pin supported engine versions and test actual basis support. Report dependencies missing, no fabricated response.

## Artifacts and exports
Fermionic sparse terms: ordered ladder operators with mode/action and complex coefficient. Pauli sparse terms: sorted qubit/Pauli factors and coefficient. Use identity [] and explicit convention. CSV columns representation/operator/coefficient_re/coefficient_im/unit; companion metadata file or native bundle required for reproduction. JSON contains version, conventions, counts, snapshot, active-space/MO provenance, energy offset semantics, full precision, threshold and diagnostics. Large tensors and tables separate content-addressed artifacts. Reject oversized imports and unsafe path references. No embedded executable code. QCSchema adapter exports compatible fields with unit conversion; custom active-space metadata uses namespaced extensions.
