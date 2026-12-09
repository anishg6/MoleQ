import { expect, test } from '@playwright/test';
import { canvasBox, dragTo, drawnPixels, insertEthene, openApp, pixelAt, screenOf, state } from './helpers';

test('placement is one-shot: back to Select after one atom; Shift keeps placing; Esc leaves the tool', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('lib-tab-atoms').click();
  await page.getByTestId('element-C').click();
  await expect(page.getByTestId('tool-place')).toHaveAttribute('aria-pressed', 'true');
  const b = await canvasBox(page);
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  await page.mouse.click(cx, cy);
  await expect(page.getByTestId('status-formula')).toHaveText('C');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
  // Later clicks on empty space place nothing: the cursor is free.
  await page.mouse.click(cx + 150, cy + 60);
  await page.mouse.click(cx - 150, cy - 60);
  expect((await state(page)).atoms).toBe(1);
  // Shift keeps the tool armed for repeated placement; Esc then leaves it.
  await page.getByTestId('element-H').click();
  await page.keyboard.down('Shift');
  await page.mouse.click(cx - 200, cy + 40);
  await page.mouse.click(cx + 200, cy + 40);
  await page.keyboard.up('Shift');
  expect((await state(page)).atoms).toBe(3);
  await expect(page.getByTestId('tool-place')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
});

test('drag-and-drop from the library drops an atom or a whole molecule; the cursor is then free', async ({ page }) => {
  await openApp(page);
  const b = await canvasBox(page);
  await page.getByTestId('lib-tab-atoms').click();
  await dragTo(page, page.getByTestId('element-C'), b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.getByTestId('status-formula')).toHaveText('C');
  await expect(page.getByTestId('tool-select')).toHaveAttribute('aria-pressed', 'true');
  expect((await state(page)).past).toBe(1);
  // A molecule: its preview follows the pointer over the view and the drop commits one step.
  await page.getByTestId('lib-tab-molecules').click();
  const row = (await page.getByTestId('lib-row-methane').boundingBox())!;
  await page.mouse.move(row.x + 40, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 220, b.y + b.height / 2 + 40, { steps: 12 });
  await expect(page.getByTestId('preview-panel')).toBeVisible();
  await page.mouse.move(b.x + b.width / 2 - 240, b.y + b.height / 2 + 40, { steps: 4 });
  await page.screenshot({ path: 'e2e/screenshots/15-drag-drop-molecule.png' });
  await page.mouse.up();
  await expect(page.getByTestId('status-formula')).toHaveText('C2H4');
  await expect(page.getByTestId('preview-panel')).toBeHidden();
  const s = await state(page);
  expect(s.past).toBe(2);
  expect(s.tool).toBe('select');
  await page.mouse.click(b.x + b.width / 2 + 200, b.y + b.height / 2 - 100);
  expect((await state(page)).atoms).toBe(6);
});

test('box selection: dragging on empty space selects atoms and bonds; Delete removes them in one undo step', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  const s0 = await state(page);
  const pts = (await Promise.all(s0.ids.map((id) => screenOf(page, id)))) as [number, number][];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  await page.mouse.move(Math.min(...xs) - 40, Math.min(...ys) - 40);
  await page.mouse.down();
  await page.mouse.move(Math.max(...xs) + 40, Math.max(...ys) + 40, { steps: 10 });
  await expect(page.getByTestId('marquee')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/13-box-select.png' });
  await page.mouse.up();
  await expect(page.getByTestId('marquee')).toBeHidden();
  await page.screenshot({ path: 'e2e/screenshots/13b-box-selected.png' });
  const s1 = await state(page);
  expect([...s1.selection].sort()).toEqual([...s0.ids].sort());
  expect([...s1.selectedBonds].sort()).toEqual([...s0.bondIds].sort());
  const after = (await screenOf(page, s0.ids[0]!))!; // a left-drag selects; it does not rotate the camera
  expect(Math.hypot(after[0] - pts[0]![0], after[1] - pts[0]![1])).toBeLessThan(0.5);
  await expect(page.getByTestId('multi-inspector')).toContainText('6 atoms · 5 bonds');
  await page.keyboard.press('Delete');
  expect((await state(page)).atoms).toBe(0);
  expect((await state(page)).past).toBe(s0.past + 1);
  await page.getByTestId('undo').click();
  expect((await state(page)).atoms).toBe(6);

  // A box around the middle of the C=C bond selects only that bond; Delete keeps both atoms.
  await page.keyboard.press('Escape');
  const [c1, c2] = s0.ids.filter((id) => s0.z[id] === 6) as [string, string];
  const p1 = (await screenOf(page, c1))!, p2 = (await screenOf(page, c2))!;
  const mx = (p1[0] + p2[0]) / 2, my = (p1[1] + p2[1]) / 2;
  await page.mouse.move(mx - 10, my - 10);
  await page.mouse.down();
  await page.mouse.move(mx + 10, my + 10, { steps: 4 });
  await page.mouse.up();
  const s2 = await state(page);
  expect(s2.selection).toEqual([]);
  expect(s2.selectedBonds).toHaveLength(1);
  await expect(page.getByTestId('bond-inspector')).toContainText('C–C');
  await page.keyboard.press('Delete');
  const s3 = await state(page);
  expect([s3.atoms, s3.bonds]).toEqual([6, 4]);
  await page.getByTestId('undo').click();
  expect((await state(page)).bonds).toBe(5);
});

test('camera: right-drag rotates the view', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  const id = (await state(page)).ids[0]!;
  const before = await screenOf(page, id);
  const b = await canvasBox(page);
  await page.mouse.move(b.x + 140, b.y + b.height - 140);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(b.x + 260, b.y + b.height - 170, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  expect(await screenOf(page, id)).not.toEqual(before);
  expect((await state(page)).past).toBe(1); // camera only: no edit
});

test('bond-angle overlay: every angle between bonds, in degrees; toggles off', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('toggle-angles').click();
  const labels = page.getByTestId('angle-label');
  await expect(labels).toHaveCount(6);
  const deg = (await labels.allTextContents()).map((t) => parseFloat(t));
  for (const d of deg) { expect(d).toBeGreaterThan(110); expect(d).toBeLessThan(130); }
  expect(deg.reduce((a, x) => a + x, 0)).toBeCloseTo(720, 0); // two planar sp2 carbons: 3 angles each summing to 360°
  await page.screenshot({ path: 'e2e/screenshots/12-angles.png' });
  await page.keyboard.press('n');
  await expect(labels).toHaveCount(0);
});

test('on-canvas labels show element symbols only; internal IDs stay in the tables', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('toggle-labels').click();
  const labels = page.getByTestId('atom-label');
  await expect(labels).toHaveCount(6);
  const texts = await labels.allTextContents();
  expect([...texts].sort()).toEqual(['C', 'C', 'H', 'H', 'H', 'H']);
  await expect(page.getByTestId('geometry-table')).toContainText('a1');
  await page.screenshot({ path: 'e2e/screenshots/14-labels.png' });
});

test('grid: 1 Å lines plus a 0.1 Å subgrid that can be switched off', async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId('toggle-subgrid')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('grid-legend')).toContainText('Grid 1 Å · subgrid 0.1 Å');
  const b = await canvasBox(page);
  const region = { x: b.x + b.width * 0.25, y: b.y + b.height * 0.5, w: b.width * 0.5, h: b.height * 0.35 };
  const withSubgrid = await drawnPixels(page, region);
  await page.screenshot({ path: 'e2e/screenshots/11-grid-subgrid.png' });
  await page.keyboard.press('Shift+G');
  await expect(page.getByTestId('toggle-subgrid')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('grid-legend')).toContainText('subgrid off');
  await page.waitForTimeout(100);
  const majorOnly = await drawnPixels(page, region);
  expect(majorOnly).toBeGreaterThan(0);
  expect(withSubgrid).toBeGreaterThan(majorOnly * 1.5);
  await page.keyboard.press('g');
  await expect(page.getByTestId('grid-legend')).toBeHidden();
  await expect(page.getByTestId('toggle-subgrid')).toBeDisabled();
  await page.waitForTimeout(100);
  expect(await drawnPixels(page, region)).toBe(0);
});

test('atoms are drawn in the MoleQ color standard: carbon grey (#909090), hydrogen white', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  const b = await canvasBox(page);
  await page.mouse.move(b.x + 8, b.y + 8); // no hover halo on any atom
  await page.waitForTimeout(100);
  const s = await state(page);
  for (const id of s.ids) {
    const p = (await screenOf(page, id))!;
    const [r, g, bl] = await pixelAt(page, p[0], p[1]);
    const mean = (r + g + bl) / 3;
    console.log(`${id} Z=${s.z[id]} rendered rgb(${r.toFixed(0)}, ${g.toFixed(0)}, ${bl.toFixed(0)})`);
    expect(Math.max(r, g, bl) - Math.min(r, g, bl), `${id} is neutral gray/white`).toBeLessThanOrEqual(10);
    if (s.z[id] === 6) expect(mean, `carbon ${id} rgb(${r},${g},${bl})`).toBeGreaterThan(0x70);
    if (s.z[id] === 6) expect(mean, `carbon ${id} rgb(${r},${g},${bl})`).toBeLessThan(0xb8);
    if (s.z[id] === 1) expect(mean, `hydrogen ${id} rgb(${r},${g},${bl})`).toBeGreaterThan(0xd8);
  }
});
