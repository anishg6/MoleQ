import { expect, type Locator, type Page } from '@playwright/test';

interface Snap {
  doc: { graph: { atoms: { id: string; atomicNumber: number }[]; bonds: { id: string }[] }; conformer: { cartPosByAtomId: Record<string, number[]> } };
  history: { past: unknown[] };
  selection: string[];
  selectedBonds: string[];
  tool: string;
}
type W = Window & { __moleq: { getState(): Snap }; __moleqScreen(id: string): [number, number] | null };
export const state = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as W).__moleq.getState();
  return {
    atoms: s.doc.graph.atoms.length, bonds: s.doc.graph.bonds.length, past: s.history.past.length, selection: s.selection, selectedBonds: s.selectedBonds,
    tool: s.tool, pos: s.doc.conformer.cartPosByAtomId, ids: s.doc.graph.atoms.map((a) => a.id), bondIds: s.doc.graph.bonds.map((b) => b.id),
    z: Object.fromEntries(s.doc.graph.atoms.map((a) => [a.id, a.atomicNumber])) as Record<string, number>,
  };
});
export const screenOf = (page: Page, id: string) => page.evaluate((i) => (window as unknown as W).__moleqScreen(i), id);

export async function openApp(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('api-status')).toContainText('compute online');
}

export async function insertEthene(page: Page) {
  await openApp(page);
  await page.getByTestId('quick-ethene').click();
  await page.getByTestId('preview-apply').click();
  await expect(page.getByTestId('status-formula')).toHaveText('C2H4');
  await page.getByTestId('fit-view').click();
  await page.waitForTimeout(150);
}

export async function clickAtom(page: Page, id: string, modifiers: ('Shift')[] = []) {
  const p = await screenOf(page, id);
  if (!p) throw new Error(`no screen position for ${id}`);
  await page.mouse.move(p[0], p[1]);
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.down();
  await page.mouse.up();
  for (const m of modifiers) await page.keyboard.up(m);
}

export const canvasBox = async (page: Page) => (await page.getByTestId('viewport-canvas').boundingBox())!;

/** Press on a library item and release over a viewport point (real pointer drag-and-drop). */
export async function dragTo(page: Page, from: Locator, x: number, y: number) {
  const b = (await from.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
  await page.mouse.up();
}

/** Mean RGB of the rendered WebGL canvas in a 5×5 px patch centered on a client point. */
export const pixelAt = (page: Page, x: number, y: number) => page.evaluate(([cx, cy]) => {
  const c = document.querySelector('[data-testid="viewport-canvas"] canvas') as HTMLCanvasElement;
  const r = c.getBoundingClientRect();
  const sx = Math.round((cx! - r.left) * (c.width / r.width)), sy = Math.round((cy! - r.top) * (c.height / r.height));
  const t = document.createElement('canvas');
  t.width = 5; t.height = 5;
  const ctx = t.getContext('2d')!;
  ctx.drawImage(c, sx - 2, sy - 2, 5, 5, 0, 0, 5, 5);
  const d = ctx.getImageData(0, 0, 5, 5).data;
  let r0 = 0, g0 = 0, b0 = 0;
  for (let i = 0; i < d.length; i += 4) { r0 += d[i]!; g0 += d[i + 1]!; b0 += d[i + 2]!; }
  return [r0 / 25, g0 / 25, b0 / 25] as [number, number, number];
}, [x, y]);

/** Number of drawn (non-transparent) canvas pixels inside a client-space rectangle. */
export const drawnPixels = (page: Page, rect: { x: number; y: number; w: number; h: number }) => page.evaluate((q) => {
  const c = document.querySelector('[data-testid="viewport-canvas"] canvas') as HTMLCanvasElement;
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  const w = Math.round(q.w * k), h = Math.round(q.h * k);
  const t = document.createElement('canvas');
  t.width = w; t.height = h;
  const ctx = t.getContext('2d')!;
  ctx.drawImage(c, Math.round((q.x - r.left) * k), Math.round((q.y - r.top) * k), w, h, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]! > 8) n++;
  return n;
}, rect);
