import { expect, test } from '@playwright/test';
import { clickAtom, insertEthene, screenOf, state } from './helpers';

test('drag an atom: preview during drag, one undo step restores exact coordinates', async ({ page }) => {
  await insertEthene(page);
  await page.keyboard.press('Escape');
  const before = await state(page);
  const hId = before.ids.find((id) => before.z[id] === 1)!;
  const p = (await screenOf(page, hId))!;
  await page.mouse.move(p[0], p[1]);
  await page.mouse.down();
  await page.mouse.move(p[0] + 30, p[1] + 10, { steps: 4 });
  await page.mouse.move(p[0] + 60, p[1] + 20, { steps: 4 });
  expect((await state(page)).past).toBe(before.past); // transient: not yet committed
  await page.mouse.up();
  const after = await state(page);
  expect(after.past).toBe(before.past + 1);
  expect(after.pos[hId]).not.toEqual(before.pos[hId]);
  await page.screenshot({ path: 'e2e/screenshots/04-after-drag.png' });
  await page.getByTestId('undo').click();
  expect((await state(page)).pos[hId]).toEqual(before.pos[hId]);
});

test('Esc cancels a drag without touching history', async ({ page }) => {
  await insertEthene(page);
  const before = await state(page);
  const p = (await screenOf(page, before.ids[0]!))!;
  await page.mouse.move(p[0], p[1]);
  await page.mouse.down();
  await page.mouse.move(p[0] + 50, p[1], { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const after = await state(page);
  expect(after.past).toBe(before.past);
  expect(after.pos).toEqual(before.pos);
});

test('attach a methyl group with preview, torsion and cancel; undo/redo', async ({ page }) => {
  await insertEthene(page);
  const s0 = await state(page);
  const hId = s0.ids.find((id) => s0.z[id] === 1)!;
  await clickAtom(page, hId);
  await page.getByTestId('lib-tab-groups').click();
  await expect(page.getByTestId('attach-target')).toContainText(`leaving ${hId}`);
  // cancel leaves everything unchanged
  await page.getByTestId('attach-methyl').click();
  await expect(page.getByTestId('preview-panel')).toBeVisible();
  await page.getByTestId('preview-cancel').click();
  expect((await state(page)).past).toBe(s0.past);
  // attach for real
  await clickAtom(page, hId);
  await page.getByTestId('attach-methyl').click();
  await page.getByLabel('Torsion (degrees)').fill('60');
  await page.screenshot({ path: 'e2e/screenshots/05-attach-preview.png' });
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C3H6');
  const s1 = await state(page);
  expect(s1.past).toBe(s0.past + 1);
  expect(s1.ids).not.toContain(hId);
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C2H4');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C3H6');
});

test('measurements, numeric coordinates and set-distance', async ({ page }) => {
  await insertEthene(page);
  const s0 = await state(page);
  const [c1, c2] = s0.ids.filter((id) => s0.z[id] === 6) as [string, string];
  await clickAtom(page, c1);
  await clickAtom(page, c2, ['Shift']);
  await expect(page.getByTestId('measurement')).toContainText('Å');
  // set C=C distance to 1.40 Å: preview then apply
  await page.getByTestId('set-distance').fill('1.4');
  await page.getByTestId('set-distance').press('Enter');
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('measurement')).toContainText('1.4000 Å');
  // numeric coordinate edit of a single atom
  await clickAtom(page, c1);
  await page.getByTestId('coord-z').fill('0.5');
  await page.getByTestId('coord-z').press('Enter');
  expect((await state(page)).pos[c1]![2]).toBe(0.5);
  // invalid input is rejected, not committed
  const past = (await state(page)).past;
  await page.getByTestId('coord-x').fill('abc');
  await page.getByTestId('coord-x').press('Enter');
  await expect(page.getByTestId('coord-x')).toHaveAttribute('aria-invalid', 'true');
  expect((await state(page)).past).toBe(past);
});

test('place a carbon by clicking, then complete hydrogens with RDKit (preview → apply)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('api-status')).toContainText('compute online');
  await page.getByTestId('lib-tab-atoms').click();
  await page.getByTestId('element-C').click();
  const box = (await page.getByTestId('viewport-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId('status-formula')).toHaveText('C');
  await page.getByTestId('tool-select').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('tool-hydrogens').click();
  await expect(page.getByTestId('preview-panel')).toContainText('+4 H');
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('CH4');
  await page.getByTestId('fit-view').click();
  await page.screenshot({ path: 'e2e/screenshots/06-methane-from-hydrogens.png' });
});

test('save, reopen and XYZ import with loss report', async ({ page }) => {
  page.on('dialog', (d) => void d.accept()); // confirm "clear project"
  await insertEthene(page);
  const before = await state(page);
  const dl = page.waitForEvent('download');
  await page.getByTestId('save-project').click();
  const file = await (await dl).path();
  await page.getByLabel('New project').click();
  await expect(page.getByTestId('status-formula')).toHaveText('—');
  await page.getByTestId('open-input').setInputFiles(file!);
  await expect(page.getByTestId('status-formula')).toHaveText('C2H4');
  const after = await state(page);
  expect(after.pos).toEqual(before.pos);
  expect(after.ids).toEqual(before.ids);
  // corrupt project is rejected with a message
  await page.getByTestId('open-input').setInputFiles({ name: 'bad.moleq.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}') });
  await expect(page.getByTestId('toast-error')).toContainText('Could not open project');
  // XYZ import shows a loss report before anything changes
  await page.getByLabel('New project').click();
  const xyz = '3\nwater-like test\nH 0 0 0\nC 0 0 1.1\nH 0 1.0 1.4\n';
  await page.getByTestId('xyz-input').setInputFiles({ name: 'test.xyz', mimeType: 'text/plain', buffer: Buffer.from(xyz) });
  await expect(page.getByTestId('import-dialog')).toContainText('Charge and multiplicity are not in XYZ');
  await page.screenshot({ path: 'e2e/screenshots/07-xyz-import.png' });
  await page.getByTestId('import-accept').click();
  await expect(page.getByTestId('status-formula')).toHaveText('CH2');
  // unsupported element is refused
  await page.getByTestId('xyz-input').setInputFiles({ name: 'fe.xyz', mimeType: 'text/plain', buffer: Buffer.from('1\n\nFe 0 0 0\n') });
  await expect(page.getByTestId('toast-error').filter({ hasText: 'Unsupported element' })).toBeVisible();
});
