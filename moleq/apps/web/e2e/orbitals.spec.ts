import { expect, test, type Page } from '@playwright/test';
import { canvasBox, clickAtom, insertEthene, openApp, pixelAt, screenOf, state } from './helpers';

interface HeatState {
  scfOrder: string[]; currentScfId: string | null; highlightLmo: string | null; heatCutoff: number; orbitalMode: string;
  heatTypes: Record<string, boolean>; heatmap: { scfId: string; data: { counts: Record<string, number> } | null } | null;
}
type W = Window & { __moleq: { getState(): HeatState }; __moleqHeatmap?: { renders: number; quality: string | null } };
const scf = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__moleq.getState();
  return { order: s.scfOrder, current: s.currentScfId };
});
const store = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__moleq.getState();
  return {
    highlight: s.highlightLmo, cutoff: s.heatCutoff, mode: s.orbitalMode, types: s.heatTypes,
    prefetched: s.heatmap?.scfId === s.currentScfId ? s.heatmap?.data?.counts ?? null : null,
  };
});
/** Offscreen volume passes so far and the quality of the last one (read-only hook of the 3D view). */
const volume = (page: Page) => page.evaluate(() => (window as unknown as W).__moleqHeatmap ?? null);
const settled = async (page: Page) => {
  await expect.poll(async () => (await volume(page))?.quality, { timeout: 30_000 }).toBe('fine');
  await page.waitForTimeout(150);
};

/** Mean over a client rectangle of (max − min) of RGB: colored glow is high, grey spheres, grid and background are low. */
const colorfulness = (page: Page, q: { x: number; y: number; w: number; h: number }) => page.evaluate((r0) => {
  const c = document.querySelector('[data-testid="viewport-canvas"] canvas') as HTMLCanvasElement;
  const r = c.getBoundingClientRect(), k = c.width / r.width;
  const t = document.createElement('canvas');
  t.width = Math.round(r0.w * k); t.height = Math.round(r0.h * k);
  const ctx = t.getContext('2d')!;
  ctx.drawImage(c, Math.round((r0.x - r.left) * k), Math.round((r0.y - r.top) * k), t.width, t.height, 0, 0, t.width, t.height);
  const d = ctx.getImageData(0, 0, t.width, t.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
  return sum / (d.length / 4);
}, q);

test('orbitals are calculated automatically while building, but drawn only in the Orbitals step', async ({ page }) => {
  await insertEthene(page);
  await expect(page.getByTestId('orbital-status')).toContainText('5 σ · 1 π', { timeout: 60_000 });
  expect((await scf(page)).order).toHaveLength(1);
  // The heatmap is fetched in the background (so the Orbitals step opens at once) but nothing is drawn while building.
  await expect.poll(async () => (await store(page)).prefetched).toEqual({ core: 2, sigma: 5, pi: 1, 'lone-pair': 0 });
  await expect(page.getByTestId('toggle-orbitals')).toHaveCount(0);
  await page.keyboard.press('Escape'); // clear the selection halo
  const b = await canvasBox(page);
  await page.mouse.move(b.x + 8, b.y + 8);
  await page.waitForTimeout(200);
  await expect(page.getByTestId('nucleus-label')).toHaveCount(0);
  expect(await volume(page)).toBeNull(); // the volume renderer was never loaded
  const s = await state(page);
  for (const id of s.ids) {
    const p = (await screenOf(page, id))!;
    const [r, g, bl] = await pixelAt(page, p[0], p[1]);
    expect(Math.max(r, g, bl) - Math.min(r, g, bl), `${id} is drawn as its neutral sphere`).toBeLessThanOrEqual(10);
  }
  const region = { x: b.x + b.width * 0.3, y: b.y + b.height * 0.25, w: b.width * 0.4, h: b.height * 0.5 };
  const build = await colorfulness(page, region);
  await page.screenshot({ path: 'e2e/screenshots/20-build-no-orbitals.png' });
  await page.getByTestId('step-orbitals').click();
  await settled(page);
  const orbitals = await colorfulness(page, region);
  console.log(`colorfulness: Build ${build.toFixed(1)}, Orbitals step ${orbitals.toFixed(1)}`);
  expect(orbitals).toBeGreaterThan(build + 15);
  await page.getByTestId('step-build').click();
  await expect(page.getByTestId('nucleus-label')).toHaveCount(0);

  // An edit recalculates for the new geometry; undo reuses the earlier result (same snapshot hash).
  const first = (await scf(page)).current;
  await clickAtom(page, s.ids[0]!);
  await page.getByTestId('coord-x').fill('0.62');
  await page.getByTestId('coord-x').press('Enter');
  await expect.poll(async () => (await scf(page)).order.length, { timeout: 60_000 }).toBe(2);
  await expect(page.getByTestId('orbital-status')).toContainText('5 σ · 1 π');
  expect((await scf(page)).current).not.toBe(first);
  await page.getByTestId('undo').click();
  await expect.poll(async () => (await scf(page)).current).toBe(first);
  expect((await scf(page)).order).toHaveLength(2); // no new calculation
  await expect(page.getByTestId('orbital-status')).toContainText('5 σ · 1 π');
});

test('Orbitals step: heatmap colored by orbital type, element labels at the nuclei, types, cutoff, highlight', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await insertEthene(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('bonding-summary')).toHaveText('5 σ · 1 π · 2 core = 8 occupied orbitals', { timeout: 60_000 });
  const rows = page.getByTestId('lmo-list').locator('li');
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toContainText('σ C–'); // σ bonds first, cores last
  await expect(page.getByTestId('lmo-list')).toContainText('π C–C');
  await expect(page.getByTestId('bonding-method')).toContainText('IBO (exponent 4; IAO reference basis minao');
  await expect(page.getByTestId('bonding-method')).toContainText('Grid check');
  // Atoms are element symbols at the nuclei: the canvas under each label shows the heatmap, not a grey or white sphere.
  await expect(page.getByTestId('nucleus-label')).toHaveCount(6);
  expect((await page.getByTestId('nucleus-label').allTextContents()).sort()).toEqual(['C', 'C', 'H', 'H', 'H', 'H']);
  await settled(page);
  const b = await canvasBox(page);
  await page.mouse.move(b.x + 8, b.y + 8);
  const s = await state(page);
  for (const id of s.ids.filter((i) => s.z[i] === 6)) {
    const p = (await screenOf(page, id))!;
    const [r, g, bl] = await pixelAt(page, p[0], p[1]);
    expect(Math.max(r, g, bl) - Math.min(r, g, bl), `${id}: heatmap color, not the neutral grey sphere`).toBeGreaterThan(20);
  }
  // Idle: the volume is not redrawn every frame.
  const before = (await volume(page))!.renders;
  await page.waitForTimeout(600);
  expect((await volume(page))!.renders).toBe(before);
  await page.getByTestId('orbital-display').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'e2e/screenshots/21-orbitals-heatmap.png' });

  // Types: cores are off by default; turning π off redraws the volume.
  await expect(page.getByTestId('heat-type-core')).not.toBeChecked();
  await expect(page.getByTestId('heat-type-sigma')).toBeChecked();
  await expect(page.getByTestId('heat-type-lone-pair')).toBeDisabled(); // ethene has none
  await page.getByTestId('heat-type-pi').uncheck();
  await expect.poll(async () => (await store(page)).types.pi).toBe(false);
  await expect.poll(async () => (await volume(page))!.renders).toBeGreaterThan(before);
  await page.getByTestId('heat-type-pi').check();

  // Cutoff on the service's probability levels; the probability inside the drawn region follows it.
  const share = async () => Number((await page.getByTestId('heat-drawn-probability').textContent())!.match(/([\d.]+)%/)![1]);
  const atDefault = await share();
  expect(atDefault).toBeGreaterThan(90);
  await page.getByTestId('heat-cutoff').focus();
  await page.keyboard.press('End');
  await expect.poll(async () => (await store(page)).cutoff).toBe(-1.5);
  await expect(page.getByText('Draw where |ψ|² ≥ 3.2 × 10⁻² bohr⁻³')).toBeVisible();
  expect(await share()).toBeLessThan(atDefault);
  await page.keyboard.press('Home');
  await expect.poll(async () => (await store(page)).cutoff).toBe(-4);
  await page.getByTestId('heat-cutoff').press('ArrowRight'); // one 1/8 decade up
  await expect.poll(async () => (await store(page)).cutoff).toBe(-3.875);
  for (let i = 0; i < 7; i++) await page.getByTestId('heat-cutoff').press('ArrowRight');
  await expect.poll(async () => (await store(page)).cutoff).toBe(-3);

  // Pointing at an orbital draws it alone at full strength; the list does not move under the pointer.
  const pi = rows.filter({ hasText: 'π C–C' });
  await pi.hover();
  await expect.poll(async () => (await store(page)).highlight).toMatch(/\/ibo\d+$/);
  await expect(page.getByTestId('highlight-info')).toContainText('π C–C:');
  await settled(page);
  await page.screenshot({ path: 'e2e/screenshots/22-orbitals-highlight-pi.png' });
  await page.mouse.move(b.x + 8, b.y + 8);
  await expect.poll(async () => (await store(page)).highlight).toBeNull();
  // A hidden type can still be pointed at.
  await rows.filter({ hasText: 'core C' }).first().hover();
  await expect(page.getByTestId('highlight-info')).toContainText('core C 1s:');
  await page.mouse.move(b.x + 8, b.y + 8);
  expect(errors).toEqual([]);
});

test('canonical orbitals: |ψ|² by the sign of ψ, types in the orbital table, Show from the table', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('bonding-summary')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Canonical MO' }).click();
  await expect(page.getByTestId('orbital-display-current')).toContainText('MO 7 (HOMO)'); // shown once per result
  await expect(page.getByTestId('orbital-display-type')).toContainText('π');
  await expect(page.getByTestId('density-info')).toContainText("of this orbital's probability lies where |ψ|² ≥ 10⁻³ bohr⁻³");
  await expect(page.getByTestId('density-info')).toContainText(/∫\|ψ\|² on the 0\.150 Å grid = (0\.99\d|1\.00\d)/);
  await expect(page.getByTestId('phase-legend')).toContainText('ψ ≥ 0');
  await expect(page.getByTestId('nucleus-label')).toHaveCount(6);
  await settled(page);
  await page.screenshot({ path: 'e2e/screenshots/23-orbitals-homo-density.png' });
  // Types in the orbital table: π HOMO, π* LUMO, two cores.
  await expect(page.getByTestId('mo-type-7')).toContainText('π');
  await expect(page.getByTestId('mo-type-8')).toContainText('π*');
  await expect(page.getByTestId('mo-type-0')).toContainText('core');
  await expect(page.getByTestId('mo-type-1')).toContainText('core');
  await page.getByTestId('show-mo-8').click();
  await expect(page.getByTestId('orbital-display-current')).toContainText('MO 8 (LUMO)');
  await expect(page.getByTestId('orbital-display-type')).toContainText('π*');
  await settled(page);
  await page.screenshot({ path: 'e2e/screenshots/24-orbitals-lumo-density.png' });
  // Hide: nothing to draw, so the atoms are spheres and sticks again.
  await page.getByTestId('hide-orbital').click();
  await expect(page.getByTestId('orbital-display-empty')).toBeVisible();
  await expect(page.getByTestId('nucleus-label')).toHaveCount(0);
  // Show from the table while building opens the Orbitals step.
  await page.getByTestId('step-build').click();
  await page.getByTestId('drawer-orbitals').click();
  await page.getByTestId('show-mo-6').click();
  await expect(page.getByTestId('orbitals-panel')).toBeVisible();
  await expect(page.getByTestId('orbital-display-current')).toContainText('MO 6');
});

test('other elements: lone pairs of water and the warning for bromine', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('library-search').fill('water');
  await page.getByTestId('insert-water').click();
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('H2O');
  await page.keyboard.press('Escape');
  await page.getByTestId('fit-view').click();
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('bonding-summary')).toHaveText('2 σ · 0 π · 2 lone pairs · 1 core = 5 occupied orbitals', { timeout: 60_000 });
  await expect(page.getByTestId('lmo-list')).toContainText('lone pair O (p)');
  expect((await page.getByTestId('nucleus-label').allTextContents()).sort()).toEqual(['H', 'H', 'O']);
  await expect(page.getByTestId('mo-type-4')).toContainText('n'); // HOMO: the O lone pair
  await settled(page);
  await page.screenshot({ path: 'e2e/screenshots/25-orbitals-water.png' });

  page.once('dialog', (d) => void d.accept()); // "Clear the current project?"
  await page.getByLabel('New project').click();
  await expect(page.getByTestId('status-formula')).toHaveText('—');
  await page.getByTestId('library-search').fill('bromomethane');
  await page.getByTestId('insert-bromomethane').click();
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('CH3Br');
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('scf-summary')).toContainText('Contains Br: this nonrelativistic calculation omits relativistic effects', { timeout: 120_000 });
  await expect(page.getByTestId('bonding-summary')).toHaveText('4 σ · 0 π · 3 lone pairs · 15 core = 22 occupied orbitals', { timeout: 120_000 });
  await expect(page.getByTestId('lmo-list')).toContainText('σ C–Br');
});

test('display settings saved by earlier versions are migrated (wavefunction view → canonical, core setting kept)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('moleq.layout', JSON.stringify({ orbitalView: 'wavefunction', enclosedFraction: 0.73, showCore: true })));
  await insertEthene(page);
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByRole('button', { name: 'Canonical MO' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('orbital-display-current')).toContainText('MO 7 (HOMO)', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Bonding heatmap' }).click();
  await expect(page.getByTestId('heat-type-core')).toBeChecked();
});
