# Design system and interaction direction

A professional scientific workstation rather than a dashboard full of cards. Draw inspiration from CAD tools for precision, modern productivity apps for restraint, and molecular visualization software for scientific legibility. Do not copy proprietary assets.

## Layout
```text
┌──────────────────── MoleQ · Project / Ethene ───────────────────────┐
│ File · Edit      Build → Orbitals → Hamiltonian         Save / Help │
├──────┬───────────────────────────────────────┬──────────────────────┤
│ Tool │                                       │ Library / Inspector  │
│ bar  │       Main interactive 3D viewport    │ Atoms | Molecules    │
│      │       grid, labels, axis, gizmo        │ Groups | Bonds       │
│      │                                       │ Search · previews    │
│      │                                       │ Selected properties  │
├──────┴───────────────────────────────────────┴──────────────────────┤
│ Geometry | Orbital table | Hamiltonian | History / Logs             │
├─────────────────────────────────────────────────────────────────────┤
│ Atoms · charge · spin · units · warnings · compute state      Next │
└─────────────────────────────────────────────────────────────────────┘
```
Build is viewport-first; Orbitals pairs the viewport with orbital selection; Hamiltonian prioritizes the table and context summary. Use resizable/collapsible panels with sensible minimum widths, preserve workspace layout across sessions. Desktop-first, support narrow windows by collapsing panels, not shrinking all text. Provide a usable non-WebGL error state.

## Proposed visual tokens
| Semantic token | Dark theme |
|---|---|
| canvas | #0B101B |
| panel | #141B2D |
| elevated | #202A3D |
| border | #344158 |
| text | #E8EDF5 |
| muted text | #A1AEC2 |
| primary | #8B7CF6 |
| primary action text | #0B101B (verify contrast) |
| success | #54D6B0 |
| warning | #F4B860 |
| error | #F07078 |

Use a readable sans-serif (Inter if bundled/license checked, system fallback) and tabular numerals/monospace for operator and numerical tables. Shared CSS variables and reusable components; 4/8 px spacing rhythm, restrained borders and shadows, consistent focus rings. Use semantic element colors from a documented palette; molecular colors are not the same as status colors. Do not rely on color alone. Aim for WCAG AA text contrast, labeled controls and keyboard navigation. Test contrast rather than assuming these proposed tokens pass every pairing.

## Scientific UX
- Primary actions named for outcome: Calculate orbitals, Generate Hamiltonian, Export. Disabled actions explain why; not hidden failures.
- Show meaningful precision; retain full precision in exports. Display units in every property/axis/header; allow explicit conversion. Avoid rounding stored values on edit unless user requests it.
- Always distinguish inferred bonds, active selection, fixed atoms, stale results, nonconverged calculations and historical snapshots. Show MO phase colors with legend and isovalue; phase itself is arbitrary.
- Provide tooltips, keyboard help, empty-state example, recovery actions and undo. Prevent accidental destructive operations without confirming ordinary edits. No fake progress or synthetic scientific values in production.
- Use neutral 3D lighting, clear silhouette, grid toggle, perspective/orthographic toggle when implemented, fit-to-view, axis indicator. Selection is an outline/halo, not a replacement for element identity. Avoid animations that interfere with manipulation; respect reduced motion.

## Performance targets (proposed, not measurements)
Benchmark on a recorded laptop/browser/GPU. For a 100-atom molecule, target smooth orbit/drag (~60 fps when hardware supports it), p95 editor action response <100 ms, and local initial shell load <3 s after server startup. Stretch rendering target 1,000 atoms, not a quantum calculation promise. Profile before optimizing. Use instanced rendering/virtualized tables/workers where measurements justify them. Compute runs in backend worker/process; show actual queue/running/failure states and support cancellation. Do not promise live ab initio energy updates during drag.
