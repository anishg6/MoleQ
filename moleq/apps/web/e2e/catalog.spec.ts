import { expect, test, type Page } from '@playwright/test';
import { canvasBox, dragTo, openApp, state } from './helpers';

// Molecule catalog (Library → Molecules): the index and each molecule's file are separate lazy chunks.
const catalogRequests = (page: Page) => {
  const urls: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/data/library/catalog/')) urls.push(r.url()); });
  return urls;
};
const moleculeFiles = (urls: string[]) => urls.filter((u) => u.includes('/catalog/molecules/'));

test('catalog: categories load after start-up, search finds a molecule, insert is one undoable step', async ({ page }) => {
  const urls = catalogRequests(page);
  await openApp(page);
  await expect(page.getByTestId('lib-row-ethene')).toBeVisible(); // bundled molecules are listed at once
  await expect(page.getByTestId('lib-cat-medicines')).toBeVisible(); // the index arrives in idle time
  await expect(page.getByTestId('catalog-count')).toContainText('432 molecules');
  await expect(page.getByTestId('catalog-count')).toContainText('RHF-ready');
  expect(moleculeFiles(urls)).toEqual([]); // no molecule geometry is fetched at start-up

  await page.getByTestId('library-search').fill('trimethylxanthine'); // a synonym
  await expect(page.getByTestId('lib-row-caffeine')).toBeVisible();
  await expect(page.getByTestId('rhf-badge-caffeine')).toHaveText('RHF');
  await expect(page.getByTestId('lib-row-caffeine')).toHaveAttribute('title', /PubChem CID 2519/);
  await page.screenshot({ path: 'e2e/screenshots/20-catalog-search.png' });
  await page.getByTestId('insert-caffeine').click();
  await expect(page.getByTestId('preview-panel')).toBeVisible();
  expect(moleculeFiles(urls).some((u) => u.includes('/caffeine.json'))).toBe(true);
  expect((await state(page)).past).toBe(0); // preview only
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C8H10N4O2');
  const s = await state(page);
  expect(s.atoms).toBe(24);
  expect(s.past).toBe(1);
  await page.getByTestId('undo').click();
  expect((await state(page)).atoms).toBe(0);
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C8H10N4O2');
  expect(moleculeFiles(urls).length).toBe(1); // only the inserted molecule's file was ever requested
});

test('catalog: categories expand, compute badges follow the service limits, RHF-ready filter', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('lib-cat-aromatics').click();
  await expect(page.getByTestId('lib-cat-aromatics')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('rhf-badge-naphthalene')).toHaveText('RHF');
  await page.getByTestId('lib-cat-heterocycles').click();
  await expect(page.getByTestId('rhf-badge-pyridine')).toHaveText('RHF');
  await page.getByTestId('lib-cat-inorganic').click();
  await expect(page.getByTestId('exp-geometry-carbon-dioxide')).toBeVisible();
  await expect(page.getByTestId('lib-row-carbon-dioxide')).toHaveAttribute('title', /experimental bond lengths and angles \(NIST CCCBDB\)/);
  await page.getByTestId('lib-cat-inorganic').click(); // collapse again
  await page.screenshot({ path: 'e2e/screenshots/21-catalog-categories.png' });
  await page.getByTestId('rhf-only').check();
  await expect(page.getByTestId('lib-row-pyridine')).toBeVisible(); // N is supported
  await expect(page.getByTestId('lib-row-naphthalene')).toBeVisible();
  await page.getByTestId('library-search').fill('carotene'); // 96 atoms: over the 60-atom limit
  await expect(page.getByTestId('catalog-results')).toContainText('No molecules match');
  await page.getByTestId('rhf-only').uncheck();
  await expect(page.getByTestId('rhf-badge-beta-carotene')).toHaveText('Build only');
  await expect(page.getByTestId('lib-row-beta-carotene')).toHaveAttribute('title', /96 atoms exceeds/);
});

test('catalog: a molecule dragged from a search result drops into the view as one step', async ({ page }) => {
  await openApp(page);
  const b = await canvasBox(page);
  await page.getByTestId('library-search').fill('naphthalene');
  await dragTo(page, page.getByTestId('lib-row-naphthalene').locator('.name'), b.x + b.width / 2, b.y + b.height / 2);
  await expect(page.getByTestId('status-formula')).toHaveText('C10H8');
  await expect(page.getByTestId('preview-panel')).toBeHidden();
  expect((await state(page)).past).toBe(1);
});

test('catalog: a slow molecule shows Loading…, Esc cancels it, and nothing is inserted', async ({ page }) => {
  await page.route('**/catalog/molecules/aspirin.json*', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await openApp(page);
  await page.getByTestId('library-search').fill('aspirin');
  await page.getByTestId('insert-aspirin').click();
  await expect(page.getByTestId('insert-aspirin')).toHaveText('Loading…');
  await expect(page.getByTestId('insert-aspirin')).toHaveAttribute('aria-busy', 'true');
  await page.locator('body').press('Escape');
  await expect(page.getByTestId('insert-aspirin')).toHaveText('Insert…');
  await page.waitForTimeout(2000); // the file arrives after the cancel
  await expect(page.getByTestId('preview-panel')).toBeHidden();
  expect((await state(page)).atoms).toBe(0);
  // Insert again (now cached): the preview opens at once.
  await page.getByTestId('insert-aspirin').click();
  await expect(page.getByTestId('preview-panel')).toBeVisible();
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C9H8O4');
});

test('catalog: a failed index load is reported with Retry; bundled molecules stay usable', async ({ page }) => {
  let fail = true;
  await page.route('**/data/library/catalog/index.json*', (route) => (fail ? route.abort() : route.continue()));
  await openApp(page);
  await expect(page.getByTestId('catalog-error')).toBeVisible();
  await expect(page.getByTestId('lib-row-benzene')).toBeVisible();
  // Preview only, no commit: a committed benzene would be calculated automatically, and the service would then
  // reuse that result instantly in compute.spec's cancel test (identical input hash).
  await page.getByTestId('insert-benzene').click();
  await expect(page.getByTestId('preview-panel')).toBeVisible();
  await page.getByTestId('preview-cancel').click();
  fail = false;
  await page.getByTestId('catalog-error').getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByTestId('catalog-error')).toBeHidden();
  await expect(page.getByTestId('catalog-count')).toContainText('432 molecules');
});

test('catalog: formal charges are kept, shown on labels and in the inspector, without valence warnings', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('library-search').fill('carbon monoxide');
  await page.getByTestId('insert-carbon-monoxide').click();
  await expect(page.getByTestId('preview-panel')).toBeVisible();
  await expect(page.getByTestId('preview-panel').locator('.callout.warning')).toHaveCount(0);
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('CO');
  await page.locator('body').press('Escape'); // the inserted atoms are selected; plain labels need no selection
  await page.getByTestId('toggle-labels').click();
  await expect(page.getByTestId('atom-label')).toHaveText(['C⁻', 'O⁺']);
  await page.screenshot({ path: 'e2e/screenshots/22-formal-charge-labels.png' });
  const s = await state(page);
  await page.evaluate((id) => (window as unknown as { __moleq: { getState(): { setSelection(ids: string[]): void } } }).__moleq.getState().setSelection([id]), s.ids[0]!);
  await expect(page.getByTestId('atom-formal-charge')).toHaveText('−1');
});
