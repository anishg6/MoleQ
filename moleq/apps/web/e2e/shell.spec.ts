import { expect, test } from '@playwright/test';

test('shell renders with workflow, empty state and live compute service; no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await expect(page.getByTestId('api-status')).toContainText('compute online');
  await expect(page.getByRole('navigation', { name: 'Workflow' })).toContainText('Build');
  await expect(page.getByTestId('empty-state')).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/01-empty.png' });
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'MoleQ — help' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
