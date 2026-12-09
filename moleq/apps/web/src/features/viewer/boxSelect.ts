/**
 * Box (marquee) selection in screen space. Pure: the viewer projects atom centers and bond
 * midpoints to canvas pixels and passes them in; nothing here knows about the camera.
 */
export interface ScreenRect { x0: number; y0: number; x1: number; y1: number }
export interface ProjectedAtom { id: string; x: number; y: number }
/** A bond with its projected 3D midpoint. */
export interface ProjectedBond { id: string; atomA: string; atomB: string; x: number; y: number }

export function normalizeRect(r: ScreenRect) {
  return { left: Math.min(r.x0, r.x1), top: Math.min(r.y0, r.y1), right: Math.max(r.x0, r.x1), bottom: Math.max(r.y0, r.y1) };
}

/**
 * Atoms are selected when their center is inside the box. A bond is selected when its midpoint is
 * inside or both of its atoms are, so a box around the middle of a bond selects only that bond.
 * Results keep document order.
 */
export function boxSelect(atoms: readonly ProjectedAtom[], bonds: readonly ProjectedBond[], rect: ScreenRect): { atomIds: string[]; bondIds: string[] } {
  const { left, top, right, bottom } = normalizeRect(rect);
  const inside = (x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;
  const atomIds = atoms.filter((a) => inside(a.x, a.y)).map((a) => a.id);
  const picked = new Set(atomIds);
  const bondIds = bonds.filter((b) => inside(b.x, b.y) || (picked.has(b.atomA) && picked.has(b.atomB))).map((b) => b.id);
  return { atomIds, bondIds };
}
