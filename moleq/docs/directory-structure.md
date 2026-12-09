# Proposed repository tree

This is the target logical layout, not an existing implementation. Build only the required paths in each milestone. The instruction bundle itself contains Markdown guidance, scoped rules, skills and reviewers; it is not a runnable application.

```text
moleq/
├── CLAUDE.md
├── README.md
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── tsconfig.base.json
├── .gitignore
├── .vscode/                  # local launch/tasks after scripts exist
├── apps/
│   └── web/
│       ├── src/
│       │   ├── app/
│       │   ├── features/
│       │   │   ├── build/
│       │   │   ├── lattice/      # Lattices tab, designer, inspector, 3D layer (lazy; ADR 0005)
│       │   │   ├── orbitals/
│       │   │   └── hamiltonian/
│       │   ├── layouts/
│       │   └── main.tsx
│       ├── e2e/
│       └── vite.config.ts
├── packages/
│   ├── kernel/src/
│   │   ├── model/            # IDs, graph, conformer, electronic state
│   │   ├── commands/         # typed edits and undo information
│   │   ├── geometry/         # distances, angles, rigid transforms
│   │   ├── validation/
│   │   └── index.ts
│   ├── editor/src/           # tool state machines, drag, selection
│   ├── viewer/src/           # rendering, picking, orbital volumes and surfaces
│   ├── ui/src/               # tokens and reusable controls
│   ├── io/src/               # native + XYZ; later SDF/MOL
│   ├── chemistry-data/src/   # typed data loader and library indexing
│   ├── lattice/src/          # lattice generators and templates; depends only on kernel (ADR 0005)
│   ├── project-store/src/    # persistence, migrations and history
│   ├── compute-spec/
│   │   ├── schemas/          # versioned JSON Schema source of truth
│   │   ├── examples/         # valid/invalid shared fixtures
│   │   └── src/              # generated/checked TS types
│   └── api-client/src/       # typed requests, status and cancellation
├── services/
│   └── api/
│       ├── pyproject.toml
│       ├── app/
│       │   ├── main.py
│       │   ├── routes/
│       │   ├── schemas/
│       │   ├── adapters/
│       │   │   ├── rdkit_adapter.py
│       │   │   ├── qcschema_adapter.py
│       │   │   └── pyscf_adapter.py
│       │   ├── electronic_structure/
│       │   ├── hamiltonian/
│       │   ├── jobs/
│       │   └── artifacts/
│       └── tests/
├── data/
│   ├── elements/
│   ├── molecules/
│   ├── fragments/
│   ├── lattice/              # COD materials, element data Z 1–103, lattice colors (ADR 0005)
│   └── fixtures/             # scientific references and provenance
├── docs/
│   ├── product-spec.md
│   ├── design-system.md
│   ├── architecture.md
│   ├── directory-structure.md
│   ├── scientific-data-model.md
│   ├── scientific-conventions.md
│   ├── compute-contracts.md
│   ├── testing-strategy.md
│   ├── roadmap.md
│   ├── agent-workflow.md
│   ├── decisions.md
│   ├── references.md
│   └── adr/
├── .claude/
│   ├── rules/
│   ├── skills/<skill>/SKILL.md
│   ├── agents/<agent>.md
│   └── settings.json         # only after hook commands are implemented
├── scripts/                 # setup, fixtures, schema checks, data generators (e.g. generate_lattice_data.py), release
└── .github/workflows/        # CI after baseline scripts work
```

Each implemented package has its own manifest, tests and explicit public exports as needed. Local runtime artifacts, virtual environments, user projects, `.env` and secrets are excluded from Git. Commit only small licensed reference fixtures; larger tensors/cubes stay in artifact storage, not the source tree.
