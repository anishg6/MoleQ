import { expect, test, type Page } from '@playwright/test';
import { canvasBox, openApp } from './helpers';

// Library → Lattices: design crystal lattices in the same view. Lattices are design-only (calculations are blocked
// while one exists); the lattice code and the materials file load only when the tab (or a lattice) needs them.

type V3 = [number, number, number];
interface L { id: string; name: string; cell: V3[]; origin: V3; cells: [number, number, number, number][]; vacancies: string[]; substitutions: Record<string, number>; sites: { z: number; f: V3 }[]; template: { id: string; params: Record<string, unknown> } }
interface S {
  doc: { lattices?: L[]; graph: { atoms: unknown[] } };
  history: { past: { label: string }[]; future: unknown[] };
  tool: string;
  latticeSelection: { latticeId: string; site: string | null } | null;
  latticeGesture: { kind: string; origin?: V3 } | null;
  latticeDraft: { generated: { cell: V3[] } } | null;
}
type W = Window & { __moleq: { getState(): S }; __moleqProject(p: V3): [number, number] | null };

const lattices = (page: Page) => page.evaluate(() => (window as unknown as W).__moleq.getState().doc.lattices ?? []);
const lastLabel = (page: Page) => page.evaluate(() => (window as unknown as W).__moleq.getState().history.past.at(-1)?.label ?? null);
const cellCount = (l: L) => l.cells.reduce((n, r) => n + r[1] - r[0], 0);
/** Screen point of a lattice-frame point origin + u·a₁ + v·a₂ + w·a₃. */
const screenAt = (page: Page, origin: V3, cell: V3[], u: V3) => page.evaluate(([o, c, f]) => {
  const p = [0, 1, 2].map((i) => o[i]! + f[0]! * c[0]![i]! + f[1]! * c[1]![i]! + f[2]! * c[2]![i]!) as V3;
  return (window as unknown as W).__moleqProject(p)!;
}, [origin, cell, u] as const);
/** Screen point of an atom: site s of cell (i, j, k) of lattice n. */
const atomAt = async (page: Page, n: number, i: number, j: number, k: number, s: number) => {
  const l = (await lattices(page))[n]!;
  const f = l.sites[s]!.f;
  return screenAt(page, l.origin, l.cell, [i + f[0], j + f[1], k + f[2]]);
};

async function openDesigner(page: Page, query: string, id: string) {
  await page.getByTestId('lib-tab-lattices').click();
  if (await page.getByTestId('lattice-back').isVisible()) await page.getByTestId('lattice-back').click();
  await page.getByTestId('lattice-search').fill(query);
  await page.getByTestId(`lattice-row-${id}`).getByRole('button').click();
  await expect(page.getByTestId('lattice-designer')).toBeVisible();
}
async function setParam(page: Page, key: string, value: string) {
  await page.getByTestId(`lattice-param-${key}`).fill(value);
  await page.getByTestId(`lattice-param-${key}`).press('Enter');
}

test('lattices: the library loads on demand; a lattice is laid out by dragging and extended with a face handle', async ({ page }) => {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  await openApp(page);
  const latticeCode = () => urls.filter((u) => /packages\/lattice\/|data\/lattice\/|LatticeTab|LatticeLayer|LatticeInspector/.test(u));
  expect(latticeCode()).toEqual([]); // nothing of the lattice library at start-up
  await page.getByTestId('lib-tab-lattices').click();
  await expect(page.getByTestId('lattice-count')).toContainText('61 measured structures (COD)');
  expect(latticeCode().some((u) => u.includes('materials.json'))).toBe(true);
  await expect(page.getByTestId('lattice-cat-twisted')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/30-lattices-tab.png' });

  // Graphene: press on the grid and drag out 4 × 3 cells, like laying out a wall.
  await openDesigner(page, 'graphene', 'layer-graphene');
  await expect(page.getByTestId('lattice-designer-source-values')).toHaveText('Measured structure');
  await expect(page.getByTestId('lattice-designer-source')).toContainText('Crystallography Open Database entry 9011577');
  await page.getByTestId('lattice-place').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__moleq.getState().tool)).toBe('lattice');
  const b = await canvasBox(page);
  const x0 = b.x + b.width * 0.35, y0 = b.y + b.height * 0.6;
  await page.mouse.move(x0 - 10, y0);
  await page.mouse.move(x0, y0, { steps: 3 });
  await expect(page.getByTestId('lattice-ghost-label')).toContainText('8 × 8 cells · 128 atoms'); // the first block follows the pointer
  await page.mouse.down();
  const origin = (await page.evaluate(() => (window as unknown as W).__moleq.getState().latticeGesture?.origin))!;
  const cell = (await page.evaluate(() => (window as unknown as W).__moleq.getState().latticeDraft!.generated.cell));
  const end = await screenAt(page, origin, cell, [3.5, 2.5, 0]);
  await page.mouse.move((x0 + end[0]) / 2, (y0 + end[1]) / 2, { steps: 6 });
  await page.mouse.move(end[0], end[1], { steps: 6 });
  await expect(page.getByTestId('lattice-ghost-label')).toContainText('4 × 3 cells · 24 atoms');
  await expect(page.getByTestId('viewport-hint')).toContainText('release to place');
  await page.screenshot({ path: 'e2e/screenshots/31-lattice-laying-out.png' });
  await page.mouse.up();
  await expect.poll(async () => (await lattices(page)).length).toBe(1);
  let [g] = await lattices(page);
  expect(cellCount(g!)).toBe(12);
  expect(g!.origin[2]).toBe(0);
  expect(await lastLabel(page)).toBe('Add lattice Graphene');
  await expect(page.getByTestId('status-lattices')).toContainText('1 lattice · 24 atoms');
  expect(await page.evaluate(() => (window as unknown as W).__moleq.getState().tool)).toBe('select');

  // Face handle: drag +a₁ outward by two cells (one command); Esc during a drag changes nothing.
  await page.getByTestId('fit-view').click();
  const handle = page.getByTestId('lattice-handle-0p');
  await expect(handle).toBeVisible();
  const dragHandle = async (cells: number, finish: 'up' | 'esc') => {
    const l = (await lattices(page))[0]!;
    const hb = (await handle.boundingBox())!;
    const hx = hb.x + hb.width / 2, hy = hb.y + hb.height / 2;
    const p0 = await screenAt(page, l.origin, l.cell, [0, 0, 0]), p1 = await screenAt(page, l.origin, l.cell, [1, 0, 0]);
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + (p1[0] - p0[0]) * cells * 0.5, hy + (p1[1] - p0[1]) * cells * 0.5, { steps: 4 });
    await page.mouse.move(hx + (p1[0] - p0[0]) * cells, hy + (p1[1] - p0[1]) * cells, { steps: 4 });
    if (finish === 'esc') await page.keyboard.press('Escape');
    else await page.screenshot({ path: 'e2e/screenshots/32-lattice-extending.png' });
    await page.mouse.up();
  };
  await dragHandle(2, 'esc');
  expect(cellCount((await lattices(page))[0]!)).toBe(12);
  expect(await lastLabel(page)).toBe('Add lattice Graphene');
  await dragHandle(2, 'up');
  await expect.poll(async () => cellCount((await lattices(page))[0]!)).toBe(18);
  expect(await lastLabel(page)).toBe('Extend Graphene by 2 layers along +a₁');
  await page.getByTestId('undo').click();
  await expect.poll(async () => cellCount((await lattices(page))[0]!)).toBe(12);
  await page.getByTestId('redo').click();
  await expect.poll(async () => cellCount((await lattices(page))[0]!)).toBe(18);
  await page.screenshot({ path: 'e2e/screenshots/33-lattice-extended.png' });

  // An advanced structure: twisted bilayer graphene, commensurate cell for 5° (5.0858°, 508 atoms).
  await openDesigner(page, 'twisted graphene', 'twisted-graphene');
  await setParam(page, 'tolerance', '0.2');
  await setParam(page, 'angle', '5');
  await expect(page.getByTestId('lattice-designer-info')).toContainText('Twist 5.0858°');
  await expect(page.getByTestId('lattice-designer').getByTestId('lattice-sites')).toHaveText('508 · C508');
  await expect(page.getByTestId('lattice-designer-source-values')).toHaveText('Design values');
  await page.getByTestId('lattice-add-origin').click();
  await expect.poll(async () => (await lattices(page)).length).toBe(2);
  g = (await lattices(page))[1];
  expect(g!.name).toBe('Twisted bilayer graphene (5.086°)');
  await page.screenshot({ path: 'e2e/screenshots/34-twisted-bilayer-graphene.png' });
});

test('lattices: paint cells, edit an atom, move the lattice, save and reopen', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await openApp(page);
  await openDesigner(page, 'graphene', 'layer-graphene');
  await page.getByTestId('lattice-add-origin').click();
  await expect.poll(async () => (await lattices(page)).length).toBe(1);
  await expect(page.getByTestId('lattice-inspector')).toBeVisible();
  expect(cellCount((await lattices(page))[0]!)).toBe(64);

  // Paint (P): drag across three empty cells beyond the +a₁ face.
  await page.keyboard.press('p');
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__moleq.getState().tool)).toBe('paint');
  const l0 = (await lattices(page))[0]!;
  const a = await screenAt(page, l0.origin, l0.cell, [8.5, 3.5, 0]), z = await screenAt(page, l0.origin, l0.cell, [10.5, 3.5, 0]);
  await page.mouse.move(a[0], a[1]);
  await page.mouse.down();
  await page.mouse.move(z[0], z[1], { steps: 8 });
  await expect(page.getByTestId('viewport-hint')).toContainText('Painting 3 cell(s)');
  await page.mouse.up();
  await expect.poll(async () => cellCount((await lattices(page))[0]!)).toBe(67);
  expect(await lastLabel(page)).toBe('Add 3 cells to Graphene');
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__moleq.getState().tool)).toBe('select');

  // Pick an atom; replace it with N (one step); remove another (a vacancy).
  let p = await atomAt(page, 0, 2, 2, 0, 1);
  await page.mouse.click(p[0], p[1]);
  await expect(page.getByTestId('lattice-atom-section')).toBeVisible();
  await expect(page.getByTestId('lattice-atom-label')).toContainText('cell (2, 2, 0)');
  const before = (await page.evaluate(() => (window as unknown as W).__moleq.getState().history.past.length));
  await page.getByTestId('lattice-atom-element').fill('N');
  await page.getByTestId('lattice-atom-element').press('Enter');
  await expect.poll(async () => (await lattices(page))[0]!.substitutions).toEqual({ '2,2,0:1': 7 });
  expect(await page.evaluate(() => (window as unknown as W).__moleq.getState().history.past.length)).toBe(before + 1);
  p = await atomAt(page, 0, 3, 3, 0, 0);
  await page.mouse.click(p[0], p[1]);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await lattices(page))[0]!.vacancies).toEqual(['3,3,0:0']);
  await expect(page.getByTestId('status-lattices')).toContainText('133 atoms');
  await page.screenshot({ path: 'e2e/screenshots/35-lattice-edits.png' });

  // Drag an atom: the lattice moves over its plane (z kept) in 0.1 Å steps, as one command.
  p = await atomAt(page, 0, 4, 4, 0, 0);
  await page.mouse.move(p[0], p[1]);
  await page.mouse.down();
  await page.mouse.move(p[0] + 60, p[1] + 25, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await lattices(page))[0]!.origin[0]).not.toBe(0);
  const moved = (await lattices(page))[0]!;
  expect(moved.origin[2]).toBe(0);
  for (const v of moved.origin) expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThan(1e-9);
  expect(await lastLabel(page)).toMatch(/^Move lattice Graphene by/);

  // Save and reopen: cells, vacancies, substitutions and origin come back.
  const dl = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const file = await (await dl).path();
  await page.getByLabel('New project').click();
  await expect.poll(async () => (await lattices(page)).length).toBe(0);
  await page.getByTestId('open-input').setInputFiles(file!);
  await expect.poll(async () => (await lattices(page)).length).toBe(1);
  const back = (await lattices(page))[0]!;
  expect(back.cells).toEqual(moved.cells);
  expect(back.vacancies).toEqual(moved.vacancies);
  expect(back.substitutions).toEqual(moved.substitutions);
  expect(back.origin).toEqual(moved.origin);
  expect(back.template).toEqual(moved.template);
});

test('lattices: a measured 3D crystal; rotate and regenerate keep its orientation; calculations wait until it is deleted', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('quick-ethene').click();
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C2H4');

  await openDesigner(page, 'perovskite', 'prototype-perovskite');
  await expect(page.getByTestId('lattice-designer').getByTestId('lattice-sites')).toHaveText('5 · O3 Sr Ti');
  await page.getByTestId('lattice-add-origin').click();
  await expect.poll(async () => (await lattices(page)).length).toBe(1);
  await expect(page.getByTestId('lattice-section')).toBeVisible();
  await expect(page.getByTestId('lattice-source')).toContainText('Crystallography Open Database entry');

  // Rotate 30° about z, then regenerate with a = 4.0 Å: the new cell keeps the rotation.
  await page.getByTestId('lattice-rotate-angle').fill('30');
  await page.getByTestId('lattice-rotate-angle').press('Enter');
  await page.getByTestId('lattice-rotate').click();
  await expect.poll(async () => (await lattices(page))[0]!.cell[0]![1]).toBeGreaterThan(1);
  await page.getByTestId('lattice-edit-a').fill('4');
  await page.getByTestId('lattice-edit-a').press('Enter');
  await page.getByTestId('lattice-regenerate').click();
  await expect.poll(async () => (await lattices(page))[0]!.template.params.a).toBe(4);
  const c0 = (await lattices(page))[0]!.cell[0]!;
  expect(Math.hypot(...c0)).toBeCloseTo(4, 9);
  expect((Math.atan2(c0[1], c0[0]) * 180) / Math.PI).toBeCloseTo(30, 9);
  await page.getByTestId('fit-view').click();
  await page.screenshot({ path: 'e2e/screenshots/36-perovskite-rotated.png' });

  // RHF is blocked (stated, not hidden) while a lattice exists.
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('run-scf')).toBeDisabled();
  await expect(page.getByText('This project holds a crystal lattice, which is for design only').first()).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/37-lattice-blocks-rhf.png' });
  await page.getByTestId('step-build').click();
  await page.getByTestId('lattice-delete').click();
  await expect.poll(async () => (await lattices(page)).length).toBe(0);
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('run-scf')).toBeEnabled();
});
