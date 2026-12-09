---
name: review-ui
description: Review a scientific UI feature using interaction and visual evidence.
---

# Review Ui

Read design-system and product-spec. Check empty, loading, error, cancel and stale states; keyboard, labels, units, contrast and resize. Use Playwright on actual implementation, not just mock screenshots; inspect relevant workflows and screenshots. Record defects with reproduction steps; distinguish mocked and live backend verification.

## Viewport checks (maintainer requests, 2026-12-07)

When reviewing viewport or editor UI, also confirm with real pointer input and screenshots:
- after one placement or library drop the tool is Select again (no ghost on the cursor); Shift keeps placing;
- the grid reaches the horizon with 1 Å lines and a 0.1 Å subgrid, the subgrid toggle works, and the grid never tints atoms;
- atom colors in the 3D view follow the MoleQ color standard: H white, O red, Cl green, N blue, C grey, S yellow, P orange, other elements dark red/pink/maroon. Check by sampling rendered pixels: carbon close to #909090, hydrogen white, and the hue of each named color;
- no atom or bond IDs are drawn on the canvas (element symbols only); IDs remain in the tables;
- the bond-angle toggle shows every bond angle in degrees and follows drags live;
- a drag on empty space box-selects atoms and bonds; Delete and undo each act as one step;
- the compact atom and bond sizes;
- edge scrollbars that appear near the bottom and right edges and pan the view;
- every axis-indicator style, and that a click on an axis or cube face snaps the view;
- the orbital display (maintainer, 2026-12-08; the heatmap is the newest rule):
  - orbitals are calculated automatically after an edit, but Build shows no orbitals; the status bar shows the counts once the heatmap is prefetched;
  - the Orbitals step shows a see-through |ψ|² heatmap colored by type (σ amber, π violet, n teal, core slate when switched on). Brightness falls off with distance from the nuclei. Check the hues by sampling rendered pixels and look at side views too: π above and below the bond axis;
  - each nucleus is an element-symbol chip ringed in its element color, with no spheres or bonds drawn over the heatmap. Selection keeps the ring visible;
  - type checkboxes, the cutoff slider (with the stated probability) and the list hover (one orbital at full strength, the list does not move) work;
  - the canonical view shows the chosen orbital's |ψ|², red where ψ ≥ 0 and blue where ψ < 0, with ∫|ψ|² on the grid;
  - the orbital table's Type column shows colored composition bars and labels (σ, π, n, core; hatched σ*, π*);
  - molecules with N, O, F, P, S, Cl, Br and I calculate and show lone pairs and cores; Br and I show the nonrelativistic warning;
  - nothing renders while idle (`window.__moleqHeatmap.renders` stays constant), and rotating stays smooth;
  - blocked, stale, error (Retry) and cancelled states are explicit;
- the rotation gizmo:
  - ring and center-point drags, with Shift snapping;
  - Esc cancels;
  - one undo step per rotation;
  - a click on an atom under a ring still selects it.

  Details are in `viewport-display-rules`.
- crystal lattices (maintainer, 2026-12-08; ADR 0005, approved 2026-12-09):
  - the Lattices tab's code and data load only when it opens (no lattice requests at start-up); search, the designer's parameters and its live cell summary work, and a bad parameter is named in its error;
  - the placement ghost follows the pointer; a click places one block and a drag lays out cells; the face handles add and remove layers and show the count; Esc cancels each gesture; each commit is one undo step;
  - paint cells adds and erases single cells; pressing a lattice atom selects it (a molecule atom under the pointer wins); substitution, vacancy, move (0.1 Å steps), rotate and regenerate each act as one step;
  - lattice atoms use the compact sizes and the color standard (sample rendered pixels, new elements included); sticks are described as a drawing aid; every lattice shows its "Measured structure" (with citation) or "Design values" badge;
  - a large sheet, for example twisted bilayer graphene at the magic angle, is not clipped after Fit view, and orbiting it stays responsive;
  - RHF is blocked with the stated reason while a lattice exists, and works again after the lattice is deleted;
  - save/reopen keeps lattices, and XYZ export reports what it loses.
- performance evidence: headless Chromium renders with SwiftShader (software) by default, which makes large lattices and heatmaps look slow. For frame times or interaction latency, launch it with `--use-angle=metal --enable-gpu --ignore-gpu-blocklist` (Apple GPU), record which GPU was used, and never report SwiftShader timings as app performance.

Rules and rationale: `.claude/skills/add-editor-tool/SKILL.md` and `.claude/skills/viewport-display-rules/SKILL.md`. Where these conflict, the newer maintainer instruction wins.

Return changed files, checks actually run, results and remaining blockers.
