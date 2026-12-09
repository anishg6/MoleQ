---
name: add-editor-tool
description: Implement a molecular editor tool with transaction semantics and browser verification.
---

# Add Editor Tool

Read product-spec, design-system and scientific-data-model. Define selection and gesture behavior, cancellation and acceptance criteria. Write kernel command tests including undo/redo, invalid inputs and stable IDs. Implement transient preview and one atomic commit; separate camera state. Add precise numeric and keyboard alternative. Test real interaction in Playwright; capture screenshots and report results.

## Viewport interaction rules (maintainer requests, 2026-12-07)

Keep these behaviors in every editor change and verify them in the browser:

1. **Placement is one-shot.** Placing an atom (grid click, click on an atom, drop from the library) or committing a molecule, fragment or hydrogen preview returns the tool to Select, with no ghost left on the cursor. Shift keeps the Place tool armed for repeated placement; Esc leaves it. Library elements and molecules can also be dragged into the viewport; the drop is the commit (one undo step).
2. **Grid.** The XY placement plane is large (effectively unbounded, faded with distance) with 1 Å major lines and a 0.1 Å subgrid (1/10 of the major spacing). A left-toolbar button (Shift+G) shows or hides the subgrid; G hides the whole grid. Show the spacing and plane depth in the viewport. The grid is a background layer and never draws over atoms. Placement snaps to 0.1 Å.
3. **Atom colors** follow the MoleQ color standard, which replaces the earlier Jmol CPK rule: hydrogen white, oxygen red, chlorine green, nitrogen blue, carbon grey, sulfur yellow, phosphorus orange; other elements vary, mostly dark red, pink or maroon (F pink, Br dark red, I maroon, unknown deep pink). The hex values come from `data/library/element-colors.json` through `@moleq/chemistry-data`, with provenance recorded. They apply everywhere atoms are drawn, the 3D view included. Render without tone mapping so displayed colors match; selection and hover are halos, never recolors. Full rule: `viewport-display-rules`.
4. **No internal IDs on the canvas.** 3D labels show element symbols (plus 1-4 ordered-selection indices). Atom and bond IDs (a1, b5, ...) stay in tables, the inspector, history and exports.
5. **Bond-angle overlay.** A left-toolbar toggle (N) draws an arc and a degree label for every angle between two bonds sharing an atom, computed by the kernel (`bondAngles`) from displayed, drag- and preview-aware positions.
6. **Box selection.** With the Select tool, a left-drag on empty space draws a box: atoms whose centers and bonds whose midpoints fall inside are selected (Shift adds). Delete removes the selected atoms and bonds in one command; undo restores them. Camera: right-drag or Alt/Option-drag rotates, middle-drag or Shift+right-drag pans, the wheel zooms.
7. **Compact display, scrollbars, axis styles, orbital views and rotation** (maintainer requests, 2026-12-07; orbital display replaced by the heatmap on 2026-12-08) are specified in `.claude/skills/viewport-display-rules/SKILL.md`:
   - atoms are 0.16 × the vdW radius, with slim bonds;
   - the edge scrollbars pan the view;
   - the axis indicator has a style chooser;
   - orbitals are calculated automatically while building, but Build draws no orbitals.
     - The Orbitals and Hamiltonian steps show a see-through |ψ|² heatmap, colored by type: σ amber, π violet, n teal, core slate.
     - There, each atom is drawn as an element-symbol chip ringed in its element color; spheres and bonds are not drawn but stay pickable.
     - A new tool must hide the heatmap during its transient preview. It must not break the automatic calculation, which reacts only to committed commands.
   - one canonical orbital shows as its |ψ|², red where ψ ≥ 0 and blue where ψ < 0;
   - multi-atom selections get an X/Y/Z ring and center-point rotation gizmo that commits one `planRotate` command.

   Where an older rule conflicts with these, the newer maintainer instruction wins.
8. **Crystal lattice gestures** (maintainer request, 2026-12-08; ADR 0005, approved 2026-12-09; drawing rules in `viewport-display-rules` section 7):
   - Every lattice gesture is transient `latticeGesture` state: the placement ghost and drag layout (tool `K`), face-handle extension, paint strokes (tool `P`) and moving a lattice by dragging one of its atoms. Pointer-up commits one `editLattices` command (one undo step); Esc cancels and leaves no history.
   - The hover ghost is not an active gesture (`activeLatticeGesture`), so it never blocks Esc, undo or other tools.
   - Lattice picking runs in the bubble phase, after the R3F handlers, so molecule atoms take priority over lattice atoms.
   - The lattice and paint tools own the left drag: it does not rotate the camera (Alt still rotates), and a missed click does not clear the selection.
   - Drags snap to 0.1 Å. Moving a lattice uses the horizontal plane through the pressed atom, or the view plane with Shift.
   - Placement is one-shot, as for atoms: after a placement the tool returns to Select; Shift keeps it.
   - Lattices are design only. A new tool must never put a lattice into a calculation snapshot; calculations stay blocked while a lattice exists.
   - `apps/web/e2e/lattices.spec.ts` checks these with real pointer input.

In the repo, `apps/web/e2e/viewport.spec.ts` and `apps/web/e2e/display.spec.ts` check these rules with real pointer input and rendered-pixel checks for colors and the grid; update them when a rule changes.

Return changed files, checks actually run, results and remaining blockers.
