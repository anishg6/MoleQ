import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clickAtom, insertEthene, state } from './helpers';

const ROOT = join(process.cwd(), '..', '..');
const PY = join(ROOT, 'services', 'api', '.venv', 'bin', 'python');

test('acceptance: ethene → RHF/STO-3G → CAS(4,4) → fermionic + JW → export → independent reconstruction', async ({ page }) => {
  await insertEthene(page);
  await page.getByTestId('step-orbitals').click();
  // Orbitals are calculated automatically after the insert (no button press needed).
  await expect(page.getByTestId('scf-energy')).toContainText('Ha', { timeout: 120_000 });
  const e = Number((await page.getByTestId('scf-energy').textContent())!.replace(' Ha', ''));
  expect(e).toBeLessThan(-77.0);
  expect(e).toBeGreaterThan(-77.2);
  await page.getByTestId('preset-4').click();
  await expect(page.getByTestId('cas-label')).toHaveText('CAS(4,4)');
  await expect(page.getByTestId('qubit-count')).toHaveText('8');
  // Orbital display: the bonding heatmap (default); one canonical orbital's |ψ|², red where ψ ≥ 0 and blue where ψ < 0.
  await expect(page.getByTestId('bonding-summary')).toHaveText('5 σ · 1 π · 2 core = 8 occupied orbitals');
  await page.getByRole('button', { name: 'Canonical MO' }).click();
  await expect(page.getByTestId('orbital-display-current')).toContainText('MO 7 (HOMO)'); // shown once per result
  await expect(page.getByTestId('density-info')).toBeVisible();
  await page.getByTestId('hide-orbital').click();
  await expect(page.getByTestId('orbital-display-empty')).toBeVisible();
  const canvas = (await page.getByTestId('viewport-canvas').boundingBox())!;
  const region = { x: canvas.x + canvas.width * 0.3, y: canvas.y + canvas.height * 0.2, w: canvas.width * 0.4, h: canvas.height * 0.6 };
  /** Mean (max − min) of RGB: the red and blue glow is colorful; grey spheres, the grid and the background are not. */
  const colorfulness = () => page.evaluate((q) => {
    const c = document.querySelector('[data-testid="viewport-canvas"] canvas') as HTMLCanvasElement;
    const r = c.getBoundingClientRect(), k = c.width / r.width;
    const t = document.createElement('canvas');
    t.width = Math.round(q.w * k); t.height = Math.round(q.h * k);
    const ctx = t.getContext('2d')!;
    ctx.drawImage(c, Math.round((q.x - r.left) * k), Math.round((q.y - r.top) * k), t.width, t.height, 0, 0, t.width, t.height);
    const d = ctx.getImageData(0, 0, t.width, t.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!);
    return sum / (d.length / 4);
  }, region);
  await page.mouse.move(canvas.x + 10, canvas.y + 10);
  const plain = await colorfulness();
  await page.getByTestId('show-mo-7').click();
  await expect(page.getByTestId('density-info')).toContainText(/∫\|ψ\|² on the 0\.150 Å grid = (0\.99\d|1\.00\d)/);
  await expect(page.getByTestId('orbital-display-current')).toContainText('MO 7 (HOMO)');
  await expect(page.getByTestId('orbital-display-type')).toContainText('π');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __moleqHeatmap?: { quality: string } }).__moleqHeatmap?.quality)).toBe('fine');
  await page.waitForTimeout(150);
  expect(await colorfulness()).toBeGreaterThan(plain + 10); // the orbital is drawn
  await page.screenshot({ path: 'e2e/screenshots/08-orbitals-homo-density.png' });
  await page.getByRole('button', { name: 'Bonding heatmap' }).click();
  await expect(page.getByTestId('bonding-summary')).toBeVisible();
  await page.getByRole('button', { name: 'Canonical MO' }).click();
  await expect(page.getByTestId('density-info')).toBeVisible(); // cached: no new request
  await page.getByTestId('to-hamiltonian').click();
  await page.getByTestId('run-hamiltonian').click();
  await expect(page.getByTestId('ham-validation')).toHaveText('validation passed', { timeout: 120_000 });
  await expect(page.getByTestId('term-row').first()).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/09-hamiltonian.png' });
  await page.getByTestId('term-filter').fill('Z0 Z1');
  await expect(page.getByTestId('term-count')).toContainText('shown');

  const dl = page.waitForEvent('download');
  await page.getByTestId('export-json').click();
  const path = await (await dl).path();
  const exp = JSON.parse(readFileSync(path!, 'utf8'));
  expect(exp.format).toBe('moleq-hamiltonian');
  expect(exp.summary.nQubits).toBe(8);
  // Independent reconstruction (NumPy-only script; dense Kronecker products).
  const out = execFileSync(PY, [join(ROOT, 'scripts', 'reconstruct_energy.py'), path!]).toString();
  expect(out).toContain('RESULT PASS');

  const csv = page.waitForEvent('download');
  await page.getByTestId('export-pauli-csv').click();
  expect(readFileSync((await (await csv).path())!, 'utf8').split('\n')[0]).toBe('representation,operator,coefficient_re,coefficient_im,unit');

  // Geometry edit invalidates dependent results visibly (automatic recalculation off, so the old result stays).
  await page.getByTestId('step-orbitals').click();
  await page.getByTestId('auto-orbitals').uncheck();
  await page.getByTestId('step-build').click();
  const s = await state(page);
  await clickAtom(page, s.ids[0]!);
  await page.getByTestId('coord-x').fill('0.6');
  await page.getByTestId('coord-x').press('Enter');
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('scf-stale')).toBeVisible();
  await expect(page.getByTestId('stale-callout')).toBeVisible();
  await page.getByTestId('step-hamiltonian').click();
  await expect(page.getByTestId('ham-stale')).toBeVisible();
  await expect(page.getByTestId('run-hamiltonian')).toBeDisabled();
  await page.screenshot({ path: 'e2e/screenshots/10-stale.png' });
  // Undo restores the exact geometry → the result is current again (same snapshot hash).
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('ham-validation')).toHaveText('validation passed');
});

test('invalid electronic state is blocked with the reason; nothing is changed automatically', async ({ page }) => {
  await insertEthene(page);
  await page.getByTestId('charge').fill('1');
  await page.getByTestId('charge').press('Enter');
  await expect(page.getByTestId('rhf-blocked')).toContainText('parity');
  await page.getByTestId('step-orbitals').click();
  await expect(page.getByTestId('run-scf')).toBeDisabled();
  await expect(page.getByTestId('scf-disabled-reason')).toContainText('multiplicity');
  // Automatic calculation reports the same reason and does not run.
  await expect(page.getByTestId('auto-status')).toContainText('multiplicity');
  await expect(page.getByTestId('orbital-status')).toContainText('not calculated');
});

test('cancel a running calculation: no result is published', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('api-status')).toContainText('compute online');
  await page.getByTestId('step-orbitals').click();
  await page.getByTestId('auto-orbitals').uncheck(); // start it by hand, so it is still running when cancelled
  await page.getByTestId('step-build').click();
  await page.getByTestId('lib-tab-molecules').click();
  await page.getByTestId('insert-benzene').click();
  await page.getByTestId('preview-apply').click();
  await page.getByTestId('step-orbitals').click();
  await page.getByTestId('run-scf').click();
  await page.getByTestId('cancel-scf').click();
  await expect(page.getByTestId('toast-info').filter({ hasText: 'cancelled' })).toBeVisible();
  await expect(page.getByTestId('scf-energy')).toHaveCount(0);
  // Recovery: the same calculation can be started again and completes.
  await page.getByTestId('run-scf').click();
  await expect(page.getByTestId('scf-energy')).toContainText('Ha', { timeout: 120_000 });
});
