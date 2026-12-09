# Architecture

Use a modular monolith plus a local Python service. Package boundaries are logical; create them incrementally when functionality exists. Avoid creating a generic compute framework for unknown future industries.

```mermaid
flowchart TD
  W[Web application] --> UI[UI design system]
  W --> E[Editor]
  W --> V[Viewer]
  W --> IO[Import/export]
  W --> PS[Project store]
  W --> C[API client]
  E --> K[Pure structure kernel]
  V --> K
  V --> E
  IO --> K
  W --> LG[Lattice generators]
  LG --> K
  PS --> K
  C --> S[Versioned JSON contracts]
  PS --> S
  C --> API[FastAPI local service]
  API --> S
  API --> RD[RDKit adapter]
  API --> PY[PySCF adapter]
  API --> H[Hamiltonian / mapping adapter]
  API --> A[Local artifact store]
```

## Ownership
- `kernel`: graph, coordinates, stable IDs, validators, geometry measurements, commands; accepts chemistry data as validated input (no dependencies on other workspace packages). Pure functions and explicit tolerances. No runtime import of data files from sibling packages.
- `editor`: interaction state machines, selection, snapping/placement, command history orchestration. All scientific changes go through kernel commands; camera and drag previews are transient.
- `viewer`: renders derived graph/conformer and optional orbital fields, picking and events. Never changes structure directly. Frame conversion lives here.
- `chemistry-data`: curated element/fragment records and provenance; inject needed data into kernel/editor. RDKit service generates or checks chemistry; do not replicate complex perception rules casually in TS.
- `io`: native/XYZ first; SDF/MOL and SMILES later. Preserve source and loss diagnostics. RDKit conversions needing Python go through API, not direct network calls in kernel/io.
- `ui`: design tokens, generic components, accessible controls; no chemistry computation. `apps/web`: feature composition, task flow, dependency wiring.
- `project-store`: native manifests, revision history and export/import; storage adapter injected, not inside kernel. Use files/project bundles first; transient local preferences separate from science.
- `compute-spec`: authoritative versioned JSON Schemas, units, request/response enums. No UI or engine. `api-client`: runtime validation, request/cancel/status, errors. Python models validated against same schemas; contract tests prevent drift.
- `lattice`: crystal-lattice generators and templates (ADR 0005): pure functions from template parameters to a `LatticeEntity`; depends only on `kernel` (lint-enforced) and loads lazily with its data (`data/lattice`). The kernel owns the entity, its `editLattices` command and its validation.
- `services/api`: HTTP, validation, local job lifecycle, adapters and artifact storage. RDKit chemistry functions, PySCF references, Hamiltonian generation/mapping separated from route code. No arbitrary code execution endpoints.

## Dependency guard
Enforce workspace import boundaries with lint/dependency checks. No deep imports into package internals. Viewer receives state and emits intents; app/editor handles dispatch. No cycles. Public interfaces require tests and review. State changes are commands with preconditions, before/after information sufficient for undo; revision identifiers advance monotonically even when undo returns earlier content. Content hashes identify equivalent inputs independently of history.

## Local runtime
Vite frontend plus FastAPI loopback service; dev proxy for same-origin API calls. Provide one documented launch workflow (pnpm script or VS Code task) after installation. Production local build may serve frontend from API. No authentication claims for a multi-user deployment; explicitly local only. Store project artifacts under user-chosen or app-controlled directories with safe path handling. Local job executor with bounded concurrency and cancellation; no Celery/Redis/cloud initially. Keep BLAS/PySCF thread and memory limits explicit. No database required initially; use atomic manifest writes and immutable binary artifacts. Add SQLite only if indexed multi-project needs justify it.

## Extensibility without overbuilding
An engine advertises supported elements, charge/spin/reference, basis and operations; validate each request. Separate scientific snapshot representation from engine-native objects. Future PBC model should be a distinct structure variant, not a nullable lattice sprinkled through molecular code. Lattice design (ADR 0005) already follows this: `LatticeEntity` is a separate kernel entity beside the molecular graph, and calculation snapshots never contain it. Future ligand workflows should reuse graph/conformer primitives and add domain-specific entities only when approved. No shared generic `parameters: any` or engine calls in UI components.
