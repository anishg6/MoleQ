/**
 * 3D display features (maintainer request 2026-12-07): atom colors for every editor element, smaller
 * atoms, the selection rotation gizmo, numeric rotation, edge scrollbars and axis indicator styles.
 * Real browser, real compute service (hydrogen completion), no mocks.
 */
import { expect, test, type Page } from '@playwright/test';
import { canvasBox, insertEthene, openApp, pixelAt, screenOf, state } from './helpers';

type V3 = [number, number, number];
type W = Window & {
  __moleq: { getState(): { history: { past: { label: string }[] }; rotation: unknown; selection: string[] } };
  __moleqRotateHandles?: () => Record<'x' | 'y' | 'z' | 'free', [number, number]> | null;
  __moleqAxisHandles?: () => Record<'x' | 'y' | 'z', [number, number]> | null;
  __moleqView?: () => { position: number[]; target: number[] } | null;
};
const lastLabel = (page: Page) => page.evaluate(() => (window as unknown as W).__moleq.getState().history.past.at(-1)?.label ?? null);
const rotateHandles = (page: Page) => page.evaluate(() => (window as unknown as W).__moleqRotateHandles?.() ?? null);
const view = (page: Page) => page.evaluate(() => (window as unknown as W).__moleqView?.() ?? null);
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const centroid = (ps: number[][]) => [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k]!, 0) / ps.length);

/** Hue in degrees of an sRGB triple (0–255). */
function hue([r, g, b]: [number, number, number]): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
}

async function placeAt(page: Page, symbol: string, p: V3) {
  await page.getByTestId(`element-${symbol}`).click();
  for (const [i, k] of (['x', 'y', 'z'] as const).entries()) {
    await page.getByTestId(`add-${k}`).fill(String(p[i]));
    await page.getByTestId(`add-${k}`).press('Enter');
  }
  await page.getByTestId('add-at-coords').click();
}

/** Drag from a point along a direction in small steps (a real pointer drag). */
async function dragBy(page: Page, from: [number, number], d: [number, number], opts: { shift?: boolean; release?: boolean } = {}) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  if (opts.shift) await page.keyboard.down('Shift');
  await page.mouse.move(from[0] + d[0], from[1] + d[1], { steps: 14 });
  if (opts.release !== false) await page.mouse.up();
  if (opts.shift) await page.keyboard.up('Shift');
}

test('every editor element is drawn in the 3D view in its standard color', async ({ page }) => {
  await openApp(page);
  // Isolated atoms only test colors here: no automatic calculation for them.
  await page.evaluate(() => (window as unknown as { __moleq: { getState(): { setAutoOrbitals(on: boolean): void } } }).__moleq.getState().setAutoOrbitals(false));
  await page.getByTestId('lib-tab-atoms').click();
  // Named colors of the standard plus the dark red / pink / maroon family for the others.
  const expected: { sym: string; ok: (h: number) => boolean; name: string }[] = [
    { sym: 'O', name: 'red', ok: (h) => h < 12 || h > 348 },
    { sym: 'N', name: 'blue', ok: (h) => h > 215 && h < 245 },
    { sym: 'S', name: 'yellow', ok: (h) => h > 50 && h < 70 },
    { sym: 'P', name: 'orange', ok: (h) => h > 22 && h < 42 },
    { sym: 'Cl', name: 'green', ok: (h) => h > 100 && h < 140 },
    { sym: 'F', name: 'pink', ok: (h) => h > 315 && h < 350 },
    { sym: 'Br', name: 'dark red', ok: (h) => h < 12 || h > 348 },
    { sym: 'I', name: 'maroon', ok: (h) => h < 12 || h > 348 },
  ];
  for (const [i, e] of expected.entries()) await placeAt(page, e.sym, [-3.75 + 2.5 * (i % 4), i < 4 ? 1.4 : -1.4, 0]);
  await expect(page.getByTestId('status-formula')).toHaveText('BrClFINOPS');
  await page.keyboard.press('Escape'); // clear the selection halo
  await page.getByTestId('fit-view').click();
  const b = await canvasBox(page);
  await page.mouse.move(b.x + 8, b.y + 8);
  await page.waitForTimeout(150);
  const s = await state(page);
  for (const [i, e] of expected.entries()) {
    const id = s.ids[i]!;
    const p = (await screenOf(page, id))!;
    const rgb = await pixelAt(page, p[0], p[1]);
    const h = hue(rgb);
    console.log(`${e.sym} (${e.name}) rendered rgb(${rgb.map((v) => v.toFixed(0)).join(', ')}) hue ${h.toFixed(1)}°`);
    expect(e.ok(h), `${e.sym} should look ${e.name}; hue ${h.toFixed(1)}°`).toBe(true);
    expect(Math.max(...rgb) - Math.min(...rgb), `${e.sym} is saturated`).toBeGreaterThan(60);
  }
  await page.screenshot({ path: 'e2e/screenshots/15-element-colors.png' });
  // RHF/STO-3G accepts every editor element (validated against CCCBDB in the service tests): nothing is blocked.
  await expect(page.getByTestId('rhf-blocked')).toHaveCount(0);
});

test('hydrogen completion works for the new elements (O → water)', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('lib-tab-atoms').click();
  await placeAt(page, 'O', [0, 0, 0]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('h');
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('H2O');
  const s = await state(page);
  const o = s.ids.find((id) => s.z[id] === 8)!;
  for (const id of s.ids.filter((x) => x !== o)) expect(dist(s.pos[id]!, s.pos[o]!)).toBeGreaterThan(0.9);
});

test('rotation gizmo: drag a ring to rotate the selection rigidly, Esc cancels, undo restores', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Control+a');
  await expect.poll(() => rotateHandles(page)).not.toBeNull();
  const before = await state(page);
  const past0 = before.past;
  const pts0 = before.ids.map((id) => before.pos[id]!);
  const h = (await rotateHandles(page))!;

  // Drag the Z ring tangentially: a rotation about z through the centroid.
  const r: [number, number] = [h.z[0] - h.free[0], h.z[1] - h.free[1]];
  const n = Math.hypot(...r);
  const tangent: [number, number] = [(-r[1] / n) * 70, (r[0] / n) * 70];
  await dragBy(page, h.z, tangent, { release: false });
  await expect(page.getByTestId('viewport-hint')).toContainText('Rotating 6 atoms about Z');
  await page.screenshot({ path: 'e2e/screenshots/16-rotation-gizmo.png' });
  await page.mouse.up();
  const after = await state(page);
  expect(after.past).toBe(past0 + 1);
  expect(await lastLabel(page)).toMatch(/^Rotate 6 atoms about Z by -?\d+\.\d°$/);
  const pts1 = after.ids.map((id) => after.pos[id]!);
  let moved = 0;
  for (let i = 0; i < pts0.length; i++) {
    expect(pts1[i]![2]).toBeCloseTo(pts0[i]![2]!, 9); // z unchanged by a rotation about z
    moved = Math.max(moved, dist(pts1[i]!, pts0[i]!));
    for (let j = 0; j < pts0.length; j++) expect(dist(pts1[i]!, pts1[j]!)).toBeCloseTo(dist(pts0[i]!, pts0[j]!), 9);
  }
  expect(moved).toBeGreaterThan(0.2);
  centroid(pts1).forEach((c, k) => expect(c).toBeCloseTo(centroid(pts0)[k]!, 9));

  // Esc during a drag cancels: nothing committed, selection kept.
  const h2 = (await rotateHandles(page))!;
  await dragBy(page, h2.x, [40, 50], { release: false });
  await expect(page.getByTestId('viewport-hint')).toContainText('Rotating 6 atoms about X');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const cancelled = await state(page);
  expect(cancelled.past).toBe(past0 + 1);
  expect(cancelled.pos).toEqual(after.pos);
  expect(cancelled.selection).toHaveLength(6);

  // Free rotation from the center point, then undo twice restores the original geometry exactly.
  const h3 = (await rotateHandles(page))!;
  await dragBy(page, h3.free, [60, 35]);
  const free = await state(page);
  expect(free.past).toBe(past0 + 2);
  expect(await lastLabel(page)).toMatch(/^Rotate 6 atoms freely by \d+\.\d°$/);
  const pts2 = free.ids.map((id) => free.pos[id]!);
  for (let i = 0; i < pts0.length; i++) for (let j = 0; j < pts0.length; j++) expect(dist(pts2[i]!, pts2[j]!)).toBeCloseTo(dist(pts0[i]!, pts0[j]!), 9);
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  expect((await state(page)).pos).toEqual(before.pos);
});

test('numeric rotation of the selection about X by 90° (right-hand rule)', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Control+a');
  const s0 = await state(page);
  const c = centroid(s0.ids.map((id) => s0.pos[id]!));
  await page.getByTestId('rotate-selection').getByRole('button', { name: 'X', exact: true }).click();
  await page.getByTestId('rotate-degrees').fill('90');
  await page.getByTestId('rotate-degrees').press('Enter');
  await page.getByTestId('apply-rotation').click();
  const s1 = await state(page);
  expect(await lastLabel(page)).toBe('Rotate 6 atom(s) about X by 90.0°');
  for (const id of s0.ids) {
    const [x, y, z] = s0.pos[id]!.map((v, k) => v - c[k]!);
    const p = s1.pos[id]!.map((v, k) => v - c[k]!);
    expect(p[0]).toBeCloseTo(x!, 9);
    expect(p[1]).toBeCloseTo(-z!, 9); // Rx(90°): (y, z) → (−z, y)
    expect(p[2]).toBeCloseTo(y!, 9);
  }
});

test('edge scrollbars appear near the bottom and right edges and pan the view only', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  const b = await canvasBox(page);
  const s0 = await state(page);
  const id = s0.ids[0]!;
  await expect(page.getByTestId('scrollbar-h')).not.toHaveClass(/visible/);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height - 20);
  await expect(page.getByTestId('scrollbar-h')).toHaveClass(/visible/);
  await expect(page.getByTestId('scrollbar-v')).not.toHaveClass(/visible/);
  await page.screenshot({ path: 'e2e/screenshots/17-scrollbar-bottom.png' });
  const p0 = (await screenOf(page, id))!;
  const t = (await page.getByTestId('scrollthumb-h').boundingBox())!;
  await dragBy(page, [t.x + t.width / 2, t.y + t.height / 2], [90, 0]);
  const p1 = (await screenOf(page, id))!;
  expect(p1[0]).toBeLessThan(p0[0] - 30); // view moved right, so the molecule moves left on screen
  expect(Math.abs(p1[1] - p0[1])).toBeLessThan(2);

  await page.mouse.move(b.x + b.width - 18, b.y + b.height / 2);
  await expect(page.getByTestId('scrollbar-v')).toHaveClass(/visible/);
  const tv = (await page.getByTestId('scrollthumb-v').boundingBox())!;
  await dragBy(page, [tv.x + tv.width / 2, tv.y + tv.height / 2], [0, 70]);
  const p2 = (await screenOf(page, id))!;
  expect(p2[1]).toBeLessThan(p1[1] - 25); // view moved down, so the molecule moves up on screen
  await page.screenshot({ path: 'e2e/screenshots/17b-scrollbar-right.png' });
  // View state only: geometry and history untouched.
  const s1 = await state(page);
  expect(s1.pos).toEqual(s0.pos);
  expect(s1.past).toBe(s0.past);
  // Away from the edges the bars hide again.
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.getByTestId('scrollbar-v')).not.toHaveClass(/visible/);
});

test('axis indicator styles: choose, persist, click an axis to look along it', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  const b = await canvasBox(page);
  const corner = { x: b.x + b.width - 190, y: b.y + b.height - 190, width: 190, height: 190 };
  await page.getByTestId('axis-style-button').click();
  await expect(page.getByTestId('axis-style-menu')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/18-axis-style-menu.png' });
  await page.keyboard.press('Escape');
  for (const style of ['arrows', 'lines', 'cube', 'spheres', 'off'] as const) {
    await page.getByTestId('axis-style-button').click();
    await page.getByTestId(`axis-style-${style}`).click();
    await expect(page.getByTestId('axis-style-menu')).toBeHidden();
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `e2e/screenshots/19-axis-${style}.png`, clip: corner });
  }
  // "Hidden" still renders the scene (the main render pass takes over from the corner HUD).
  const s = await state(page);
  const p = (await screenOf(page, s.ids[0]!))!;
  const rgb = await pixelAt(page, p[0], p[1]);
  expect(Math.min(...rgb), 'carbon atom still drawn with the indicator hidden').toBeGreaterThan(80);
  await page.reload();
  await expect(page.getByTestId('api-status')).toContainText('compute online');
  await page.getByTestId('axis-style-button').click();
  await expect(page.getByTestId('axis-style-off')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('axis-style-arrows').click();
  await page.getByTestId('quick-ethene').click();
  await page.getByTestId('preview-apply').click();
  await page.keyboard.press('Escape');
  // Click the +Z arrow: the camera turns to look down the z axis (top view).
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__moleqAxisHandles?.() ?? null)).not.toBeNull();
  const ax = (await page.evaluate(() => (window as unknown as W).__moleqAxisHandles!()))!;
  await page.mouse.click(ax.z[0], ax.z[1]);
  await expect.poll(async () => {
    const v = (await view(page))!;
    const d = [0, 1, 2].map((k) => v.position[k]! - v.target[k]!);
    return d[2]! / Math.hypot(...d);
  }, { timeout: 5000 }).toBeGreaterThan(0.999);
  await page.screenshot({ path: 'e2e/screenshots/19b-top-view.png' });
});
