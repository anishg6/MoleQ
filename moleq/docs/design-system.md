# Design system and interaction direction

A professional scientific workstation rather than a dashboard full of cards. Draw inspiration from CAD tools for precision, modern productivity apps for restraint, and molecular visualization software for scientific legibility. Do not copy proprietary assets.

## Layout
```text
┌──────────────────── MoleQ · Project / Ethene ───────────────────────┐
│ File · Edit      Build → Orbitals → Hamiltonian         Save / Help │
├──────┬───────────────────────────────────────┬──────────────────────┤
│ Tool │                                       │ Library / Inspector  │
│ bar  │       Main interactive 3D viewport    │ Atoms | Molecules    │
│      │       grid, labels, axis, gizmo        │ Groups | Bonds |     │
│      │                                       │ Lattices             │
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
| lattice outline | #7D8DB0 (`--color-lattice-outline`: unselected lattice outlines; a selected lattice uses primary) |

Use a readable sans-serif (Inter if bundled/license checked, system fallback) and tabular numerals/monospace for operator and numerical tables. Shared CSS variables and reusable components; 4/8 px spacing rhythm, restrained borders and shadows, consistent focus rings. Use semantic element colors from a documented palette: the MoleQ atom color standard (H white, O red, Cl green, N blue, C grey, S yellow, P orange, other elements dark red/pink/maroon; `data/library/element-colors.json`). Molecular colors are not the same as status colors. Do not rely on color alone. Aim for WCAG AA text contrast, labeled controls and keyboard navigation. Test contrast rather than assuming these proposed tokens pass every pairing.

## Scientific UX
- Primary actions named for outcome: Calculate orbitals, Generate Hamiltonian, Export. Disabled actions explain why; not hidden failures.
- Show meaningful precision; retain full precision in exports. Display units in every property/axis/header; allow explicit conversion. Avoid rounding stored values on edit unless user requests it.
- Always distinguish inferred bonds, active selection, fixed atoms, stale results, nonconverged calculations and historical snapshots. Show MO phase colors with a legend and the drawing level (the |ψ|² cutoff and the probability it encloses); phase itself is arbitrary.
- **Orbital heatmap colors** (ADR 0004). The type hues are tokens in `apps/web/src/styles/tokens.css`. Each hue is the middle (fourth) stop of a six-stop ramp in `features/orbitals/heatmapData.ts` (`RAMPS`, `TYPE_INFO`), running from dark (low |ψ|²) to near-white (high |ψ|², log scale), so hue gives the type and brightness gives the density:
  - σ amber `--color-orbital-sigma` #f59e0b;
  - π violet `--color-orbital-pi` #b385fb;
  - lone pair (n) teal `--color-orbital-lone-pair` #1fc293;
  - core slate `--color-orbital-core` #8a97ad.
- **Virtual and untyped orbitals.** σ*, π* and empty (one-atom) virtual orbitals reuse the σ, π and n hues with hatched swatches; an untyped orbital is grey "?".
- **Phase colors.** In the canonical view: ψ ≥ 0 red `--color-phase-positive` #ef4b4b, ψ < 0 blue `--color-phase-negative` #3b82f6. The same ramps apply.
- **Why π is violet.** π is not red, which is the ψ > 0 phase color. A magenta π also turned orange where it overlapped amber σ.
- **Type labels next to color.** Type is never shown by color alone. The orbital list uses chips with the symbol (σ, π, n, core) and a text label ("σ C–H", "lone pair O (p)"). The orbital table's Type column uses a stacked composition bar with a label ("n + σ", "π*"). The legend has a checkbox, a ramp bar and a count for each type.
- **Atoms in the Orbitals and Hamiltonian steps.** Each nucleus is an element-symbol chip (`.nucleus-label`) with a dark translucent fill, white bold text and a 1.5 px ring in the element color. Selection adds a primary-colored halo outside the ring, so the element color stays visible. Spheres and bonds are not drawn there; Build draws atoms and bonds and no orbitals.
- **When the heatmap is hidden.** It is hidden while atoms move (drag, rotation, previews) and whenever the result is stale. While the camera moves it renders at reduced resolution and sharpens 140 ms after the camera stops. It does not render while nothing changes.
- **Crystal lattices** (ADR 0005). Lattice atoms use the compact molecule sizes (`.claude/skills/viewport-display-rules`): spheres at 0.16 × van der Waals radius, 0.07 Å sticks colored per atom, and a 1.32× halo with a label (element, site label, cell) for the selected atom. Elements outside the editor's ten take CSS named colors from the dark red / pink / maroon family, distinguishable within a material (`data/lattice/element-colors.json`). Sticks are a drawing aid, not bonds, and the info line says so. The placement ghost is a translucent first block with a label for its cells and atoms; the label turns red, with the limit, when the project would exceed the lattice-atom limit. Face handles are pill chips (+a₁, −a₁, …) in the primary color; while dragged they show the number of layers added or removed. The lattice and paint tools use a crosshair cursor. Every lattice shows a "Measured structure" or "Design values" badge; measured ones show their COD citation and terms.
- Provide tooltips, keyboard help, empty-state example, recovery actions and undo. Prevent accidental destructive operations without confirming ordinary edits. No fake progress or synthetic scientific values in production.
- Use neutral 3D lighting, clear silhouette, grid toggle, perspective/orthographic toggle when implemented, fit-to-view, axis indicator. Selection is an outline/halo, not a replacement for element identity. Avoid animations that interfere with manipulation; respect reduced motion.

## Performance targets (proposed, not measurements)
Benchmark on a recorded laptop/browser/GPU. For a 100-atom molecule, target smooth orbit/drag (~60 fps when hardware supports it), p95 editor action response <100 ms, and local initial shell load <3 s after server startup. Stretch rendering target 1,000 atoms, not a quantum calculation promise. Profile before optimizing. Use instanced rendering/virtualized tables/workers where measurements justify them. Compute runs in backend worker/process; show actual queue/running/failure states and support cancellation. Do not promise live ab initio energy updates during drag. Crystal lattices (up to 150 000 atoms) draw atoms as instanced spheres whose detail falls with atom count, and sticks as lines above 60 000 sticks; the lattice code and data are separate lazy chunks that load only when the Lattices tab opens or a lattice exists, so start-up is unchanged (ADR 0005).
