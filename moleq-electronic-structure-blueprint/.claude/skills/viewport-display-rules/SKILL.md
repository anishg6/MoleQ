---
name: viewport-display-rules
description: Maintainer rules for how the 3D viewport draws and manipulates molecules. Covers the MoleQ atom color standard, compact atom and bond sizes, the orbital display (a see-through |ψ|² heatmap colored by orbital type, or one canonical orbital by phase, only in the Orbitals and Hamiltonian steps, with element-symbol labels instead of atoms there; computed automatically while building; ten elements), edge scrollbars, axis-indicator styles, the selection rotation gizmo, and how crystal lattices are drawn (sizes, colors, outlines, placement ghost, face handles, clipping). Use when changing or reviewing the viewer, the orbital display, the orbital table, automatic calculation, lattice drawing or editor gestures.
---

# Viewport display rules

These are maintainer instructions from 2026-12-07. Section 2 was replaced twice on 2026-12-08: first by the textbook bonding picture with automatic calculation, then by the heatmap (the newest instruction). Section 7 (crystal lattices) follows the maintainer's lattice request of 2026-12-08 (ADR 0005, approved 2026-12-09). They are the newest rules for the 3D view. If an older rule in another skill, doc or memory conflicts with them, these rules win: the maintainer's most recent instruction is the valid one. When the maintainer changes a rule, update it here, in `add-editor-tool` and `review-ui`, and in the blueprint copy of each.

Read `docs/product-spec.md` and `docs/design-system.md` first. The kernel stays the source of truth. Every rule below is view state or a transient preview, except rotation, which commits one kernel command.

## 1. Atom color standard

Every place that draws an atom uses this standard: the 3D viewport, library tiles, legends, and future 2D depictions and exports.

| Element | Color | Hex |
|---|---|---|
| Hydrogen | white | #FFFFFF |
| Oxygen | red | #FF0D0D |
| Chlorine | green | #1FF01F |
| Nitrogen | blue | #3050F8 |
| Carbon | grey | #909090 |
| Sulfur | yellow | #FFFF30 |
| Phosphorus | orange | #FF8000 |
| Other elements | varies, mostly dark red, pink or maroon | F #FF69B4 pink, Br #A62929 dark red, I #800000 maroon |
| Unknown element | deep pink | #FF1493 |

- **Source of truth.** The hex values come only from `data/library/element-colors.json`, which records provenance. Code reads them through `@moleq/chemistry-data` (`elementColor`, `elementColorName`, `NAMED_COLOR_ELEMENTS`). Never hard-code a hex value in a component.
- **New elements.** Give every new element a color in the dark red / pink / maroon family, plus a color name, in that file. `packages/chemistry-data/test/colors.test.ts` checks the hue families.
- **Rendering.** Render without tone mapping so that the displayed pixels match the data. Selection and hover are halos and never recolor an atom.
- **Legend.** Library tiles show a color swatch, and the title includes the color name (`data-testid="color-standard"`).

## 2. Orbital display: a see-through |ψ|² heatmap, computed while building

The maintainer's newest instruction (2026-12-08) replaced the textbook surfaces with a heatmap:
- "Instead of a regular probability distribution In orbital layout, provide a heatmap. That heatmap should also vary in color as orbital type vary. the heatmap does a great job in showing how the distribution varies as distance. Also, in the table, provide the color and labelling appropriately for the orbitals. Also in the regular Build layer, don't put the bubbly looking orbitals. they should only appear when I click calculate orbitals tab."
- "What I want instead is that I can clearly see through heat map what the exisiting orbitals are in the molecule, and just label the core/center as atomic sign label, like C, H, etc. Do your best to make it visually clear, with best use of color choice."
- "Extend the orbital display to other atoms in the tab, and not just Carbon and Hydrogen."

The earlier instruction still holds where it does not conflict. In the maintainer's words, the picture is "simply the probability distribution that is scientifically accurate", and it is calculated in the backend while the user builds. So every voxel is a computed |ψ|² value. Never draw a decorative or idealized shape, and never show a heatmap for a geometry other than the one it was computed for. The decision record is ADR 0004.

**What is drawn.**
- **Bonding heatmap** (default; preference `orbitalMode: 'bonding'`).
  - It shows |ψ|² (bohr⁻³) of the intrinsic bond orbitals (IBO, Knizia 2013; PySCF `lo.iao` + `lo.ibo`, exponent 4; MINAO reference, STO-3G for I) summed per type: σ, π, lone pair (n) and core.
  - The IBOs are an exact rotation of the occupied orbitals, and twice the sum of the channels is the electron density.
  - Endpoint: `POST /api/v1/orbitals/heatmap` (`services/api/app/electronic_structure/heatmap.py`, schema `orbital-heatmap.schema.json`; contract in `docs/compute-contracts.md`). The grid spacing is 0.15 Å (`HEATMAP_SPACING`).
- **Canonical MO** (`orbitalMode: 'canonical'`).
  - It shows |ψ|² of one canonical orbital, red where ψ ≥ 0 and blue where ψ < 0. Endpoint: `POST /api/v1/orbitals/density`.
  - The HOMO is shown once per result. **Show** in the orbital table picks another orbital; from Build, it also opens the Orbitals step.
- **Types and labels.**
  - Cores are hidden by default (`heat-type-core`).
  - Labels name the atoms: "σ C–H", "π C–C", "σ C–Br", "lone pair O (p)", "core Cl 2p".
  - Cores are the shells below the valence shell. Lone pairs are semi-canonical (σ- and π-type).
- **Elements.** H, C, N, O, F, P, S, Cl, Br and I. Results with Br or I show the nonrelativistic warning.

**Colors.** The tokens are `--color-orbital-*` and `--color-phase-*` in `tokens.css`. The ramps are `RAMPS` and `TYPE_INFO` in `features/orbitals/heatmapData.ts`.
- **Type hues:**

  | Type | Hue | Hex |
  |---|---|---|
  | σ | amber | #f59e0b |
  | π | violet | #b385fb |
  | n (lone pair) | teal | #1fc293 |
  | core | slate | #8a97ad |

  Each hue is the middle stop of a six-stop ramp, from dark (low |ψ|²) to near-white (high |ψ|²). Hue shows the type and brightness shows log |ψ|². Where types overlap, the dominant one sets the hue.
- **Phase colors** (canonical view): red #ef4b4b for ψ ≥ 0, blue #3b82f6 for ψ < 0. The legend says the overall sign is arbitrary. A canonical MO keeps its stored sign.
- **No red or magenta π.** Do not make π red, which is the phase color, or magenta, which blends with amber into orange.
- **Virtual orbitals.** In the table, σ*, π* and empty (one-atom) orbitals reuse the σ, π and n hues with hatched swatches. An untyped orbital is grey "?".
- **Never color alone.** Every color has a symbol or text next to it: type chips, labels, legend rows.

**How it is drawn** (`features/viewer/VolumeHeatmap.tsx`, lazy-loaded; decoding runs in `features/orbitals/heatmap.worker.ts`).
- **Method.** Emission–absorption ray marching through WebGL2 3D textures with trilinear filtering. The pass is rendered offscreen and composited with premultiplied alpha, so element labels stay on top.
- **Transfer function.**
  - s = (log10 |ψ|² − cutoff) / (0 − cutoff), clamped to [0, 1].
  - Emission is 3.2·(0.035 + 0.965·s³) per grid spacing, and absorption is half the emission.
  - Colors are weighted by emission².
- **Highlight.** Pointing at an orbital in the list draws it alone at full strength and dims the rest to 22%.
- **Cutoff.** The slider `heat-cutoff` runs from 10⁻⁴ to 10^−1.5 bohr⁻³ in eighth-decade steps; the default is 10⁻³. The panel states the probability that the colored region holds (`heat-drawn-probability`; `density-info` in the canonical view).
- **Performance** (keep it):
  - It renders only when the camera, the canvas size or a setting changes.
  - While the camera moves, it renders at reduced, adaptive resolution (0.18–0.6 of CSS pixels, one-voxel steps).
  - 140 ms after the camera stops, it renders at full resolution with half-voxel steps.
  - It does not render while idle: `window.__moleqHeatmap.renders` stays constant.
  - Compare camera matrices with a tolerance, because OrbitControls jitters their last bits after Fit view.

**Where it is drawn.**
- **Build.** No orbitals at all; atoms and bonds are drawn as usual. Do not add a toggle that brings orbitals back into Build.
- **Orbitals and Hamiltonian steps.**
  - The heatmap is shown, and each nucleus is an element-symbol chip (`nucleus-label`): a white bold symbol on a dark translucent fill, ringed in the element color (section 1).
  - Selection is a primary-colored halo outside the ring, so the element color stays visible.
  - Spheres and bonds are not drawn there. The spheres stay invisible but pickable, so clicks and hover still work.
- **Hidden.** The heatmap is hidden during a drag, a rotation or a preview, and whenever the result is stale.

**Panel and table.**
- **Display section** (`orbital-display`): the **3D view** control with "Bonding heatmap" and "Canonical MO", help text (`orbital-view-help`) and the cutoff.
- **Bonding view:**
  - the legend `bonding-legend`, with a checkbox `heat-type-{type}`, a ramp bar and a count per type;
  - the summary `bonding-summary`, for example "5 σ · 1 π · 2 core = 8 occupied orbitals";
  - the orbital list `lmo-list`, with type chips, labels and hybrids, sorted σ, π, n, core;
  - the hover text `highlight-info`, below the list so that the list never moves under the cursor;
  - the method note `bonding-method`, with residuals and the grid check.
- **Canonical view:** `phase-legend` and `density-info`.
- **Orbital table.** The Type column `mo-type-{i}` shows the composition bar and its label ("π", "n + σ", hatched "σ*"). The filter matches type labels.
- **Errors** are explicit messages with Retry (`heatmap-error-retry`, `density-error-retry`).

**Automatic calculation while building** (on by default; checkbox `auto-orbitals` in the Orbitals step; saved).
- **When it runs.** About 450 ms after each committed edit (never during transient previews), RHF/STO-3G runs on the local service. The heatmap is prefetched when the result arrives, so the Orbitals step opens with it ready.
- **Reuse.** A result with the same snapshot hash is reused, for example after undo, with no new job.
- **Superseding.** A newer geometry cancels an older automatic job. Automatic runs never pre-empt a calculation the user started.
- **Blocked structures.** For electron parity, limits and unsupported input, show the reason (`auto-status`, status bar "orbitals not calculated") and run nothing.
- **User cancel.** A user's cancel stops automatic runs for that geometry until it changes.
- **Quiet.** Automatic runs do not toast. The status bar item `orbital-status` shows "calculating…", "computing heatmap…" or the counts, for example "5 σ · 1 π".
- **Local only.** Everything stays on the loopback service.

**Kept but unused by the UI.** `orbitals.field` (surfaces), `orbitals.samples` (point cloud) and the surfaces of `orbitals.localized` remain and stay tested (ADR 0004). Do not remove them or bring them back into the UI without asking the maintainer.

**Rules for every orbital view.**
- Everything comes from one immutable SCF result.
- A failure is an explicit error, never a placeholder.
- Keep the oracle tests:
  - `test_heatmap.py`: the density reproduced from the channels, normalization, probabilities, compositions, the virtual IBO against PySCF;
  - `test_elements.py`: CCCBDB energies, BSE basis data, shell structure;
  - `test_localized.py`;
  - `test_sampling.py`.

## 3. Compact atoms and bonds

Molecules use a slim ball-and-stick style, so that even small molecules do not fill the view.

- **Atoms.** Display radius = 0.16 × the van der Waals radius (`atomDisplayRadius`): H 0.192 Å, C 0.272 Å.
- **Bonds.** Single bond cylinder 0.07 Å. Double and triple bonds use 0.047 Å cylinders spaced 0.125 Å apart. The selection halo is 0.13 Å.
- **Fit view.** Fit view frames at least a 2 Å radius plus a 1.5 Å margin.
- Do not enlarge these sizes without asking the maintainer.

## 4. Edge scrollbars

The viewport has a horizontal scrollbar on its bottom edge and a vertical scrollbar on its right edge.
- **Reveal.** A bar appears when the cursor is within 48 px of that edge, while the bar is focused, and during a drag.
- **Panning.** Dragging a thumb pans the camera and the orbit target together, along the screen's right or up vector. Panning is view state only: no structure change and no undo entry.
- **Range.** The scroll range is the union of the content (±1.5 Å) and the current view, extended by one view length on each side, so the canvas feels unbounded. The range is frozen during a drag.
- **Track and keyboard.** A click on the track pages by one view. The arrow keys pan the focused bar.
- **Accessibility.** Each bar has `role="scrollbar"` and aria values.

## 5. Axis indicator styles

The axis indicator sits in the bottom-right corner. A small chooser button next to it (`axis-style-button`) offers five styles:
- **Arrows** (default)
- **Minimal**: thin lines and letters
- **View cube**: labeled faces
- **Classic**: the earlier ball gizmo
- **Hidden**

Behavior:
- The choice persists in the `moleq.layout` preferences.
- Clicking an axis or a cube face turns the camera to look along that axis. The turn is animated and keeps the orbit distance and target.
- Axis colors come from tokens: X #f07078, Y #54d6b0, Z #7cb7f6 (`--color-axis-*`, `AXIS_COLORS`).
- To add a new style:
  - add it to `AXIS_STYLES`;
  - give it an SVG preview in the chooser;
  - add an e2e screenshot.

## 6. Rotating a selection about X, Y and Z

**When the gizmo shows.** It appears in Build, with the Select tool, when two or more atoms are selected. It shows three rings at the selection centroid: X red, Y green and Z blue. A center point between them gives free rotation. The rings keep a constant screen size (78 px radius) and draw on top of the molecule.

**Gestures.**
- **Ring drag.** Rotates about that molecular axis through the centroid.
- **Center-point drag.** Rotates freely: horizontal drag turns about the screen's up axis, vertical drag about its right axis.
- **Shift.** Snaps ring rotations to 15° steps.
- **Readout.** The hint bar shows the live angle ("Rotating N atoms about Z: …°").
- **Clicks pass through.** A press becomes a rotation only after 4 px of movement. A plain click on an atom under a ring still selects that atom.

**Commit.**
- While dragging, the rotation is a transient preview.
- Release commits one `planRotate` command, which is one undo step labeled, for example, "Rotate 6 atoms about Z by 35.0°".
- Esc cancels and leaves no history.
- `planRotate` rejects anything that is not a proper rotation (orthonormal, determinant +1, within 1e-9). It moves only the listed atoms and never edits bonds.

**Numeric alternative.** The Inspector's **Rotate selection** control takes an axis (X, Y or Z) and an angle in degrees. It rotates by the right-hand rule about the centroid.

## 7. Crystal lattices

On 2026-12-08 the maintainer asked for a Lattices tab to "design wide varities of advanced crystal lattices in the same drawing area", with "drag and extend, just like you do with walls in clash of clans", adding: "I simply want to be able to design lattices, I don't need to calculate anything at the moment." ADR 0005 records the design; the maintainer approved it on 2026-12-09. Lattices are drawn by `features/lattice/LatticeLayer.tsx`, which loads lazily, only when the project holds a lattice or the lattice tool is active.

- **Sizes.** The compact sizes of section 3 apply.
  - Atoms are 0.16 × the van der Waals radius, drawn as instanced spheres whose detail falls with atom count (high up to 8 000 atoms, medium up to 60 000, low above).
  - Sticks are 0.07 Å half-cylinders colored per atom. Above 60 000 sticks they are drawn as lines (at most 600 000).
  - A selected atom gets a 1.32× halo and a label: element, site label and cell.
- **Sticks are not bonds.** They join atoms closer than the lattice's stick cutoff (default 1.1 × the nearest-neighbor distance; 1.15 × the flat bond length for nanotubes and ribbons; 0 hides them). Say so wherever sticks are explained.
- **Colors.** The ten editor elements keep section 1. Every other element (Z 1–103) takes a CSS named color from the dark red / pink / maroon family, distinguishable within a material: `data/lattice/element-colors.json`, read through `@moleq/lattice` (`latticeElementColor`, `latticeElementColorName`). Never hard-code a hex value.
- **Outlines.** A selected lattice draws its cell outlines (up to 2 048 cells) in the primary color. Other lattices draw a bounding block in `--color-lattice-outline` #7d8db0 (mirrored as `LATTICE_OUTLINE` in `viewColors.ts`).
- **Placement ghost.** With the lattice tool, the chosen lattice follows the pointer as a translucent first block, with a label for its cells and atoms. The label turns red ("too many") when the project would exceed 150 000 lattice atoms. Above 40 000 atoms the ghost shows only its outline.
- **Face handles.** A selected lattice shows ±a₁, ±a₂ and ±a₃ pill chips in the primary color at its faces. While dragged, a chip shows the layers added or removed (" +2", " -1").
- **Clipping.** The camera's far plane follows the content: far = max(600 Å, distance to the content center + its radius + 50 Å), and near = far / 12 000. Fit view frames molecule atoms and lattice corners together. Do not go back to a fixed far plane: a fitted 400 Å sheet would be clipped.
- **Steps.** Lattices are drawn in every step. They are design only: while a lattice exists, the Orbitals step shows the blocked reason instead of a calculation.
- **Measured or design.** Every lattice shows a "Measured structure" badge (with its COD citation and terms) or a "Design values" badge. Never present design values as measured.

## Verification

| Check | Where |
|---|---|
| Kernel rotation | `packages/kernel/test/rotation.test.ts`: distance preservation, inverse, typed errors |
| Colors and radii | `packages/chemistry-data/test/colors.test.ts` |
| Scrollbar math | `apps/web/src/features/viewer/scrollbars.test.ts` |
| Sampler (kept, unused by the UI) | `services/api/tests/test_sampling.py`, plus contract tests in `packages/compute-spec/test/contract.test.ts` |
| Localized orbitals and enclosed-fraction surfaces (surfaces kept, unused by the UI) | `services/api/tests/test_localized.py`; contract tests for `localized-orbitals` in `packages/compute-spec/test/contract.test.ts` |
| Heatmap service and elements | `services/api/tests/test_heatmap.py`, `services/api/tests/test_elements.py`; contract tests for `orbital-heatmap` and `orbital-density` in `packages/compute-spec/test/contract.test.ts` |
| Heatmap decoding, cutoffs, ramps and preference migration | `apps/web/src/features/orbitals/heatmapData.test.ts`, `apps/web/src/app/prefs.test.ts` |
| Browser | `apps/web/e2e/display.spec.ts`: rendered color hues, rotation gizmo drag, cancel and undo, numeric rotation, scrollbars, axis styles and the snap view |
| Browser | `apps/web/e2e/orbitals.spec.ts`: no orbitals in Build with the heatmap prefetched, reuse after undo, heatmap colors and element-symbol labels, type toggles, cutoff, highlight, no idle rendering, canonical HOMO/LUMO and table types, water and bromomethane, preference migration |
| Browser | `apps/web/e2e/compute.spec.ts`: automatic result in the acceptance path, canonical MO density with phase colors and ∫\|ψ\|², blocked and cancelled states |
| Lattice generators | `packages/lattice/test/generators.test.ts`: oracle tests for coordination, distances, counts, periods, determinism and validity of every template |
| Lattice entity, limits and document schema 2 | `packages/kernel/test/lattice.test.ts`, `packages/io/test/io.test.ts` |
| Lattice view helpers | `apps/web/src/features/lattice/latticeView.test.ts`: placement ranges, extend limits, picking, brush cells |
| Browser | `apps/web/e2e/lattices.spec.ts`: lazy loading, drag layout, handle extension with Esc, undo/redo, painting, atom edits, moving, save/reopen, a COD crystal, rotate and regenerate, RHF blocking |

Take real screenshots and look at them.

Return changed files, the checks actually run, their results and any remaining blockers.
