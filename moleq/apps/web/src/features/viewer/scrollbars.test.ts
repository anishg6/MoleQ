import { describe, expect, it } from 'vitest';
import { MIN_THUMB_PX, pxToWorld, scrollAxis, thumb, visibleHalfExtents } from './scrollbars';

describe('edge scrollbars', () => {
  it('range = union(content ± margin, view) extended by one view length each side', () => {
    const a = scrollAxis({ lo: -2, hi: 6 }, { lo: -1, hi: 1 }, 1);
    expect(a.range).toEqual({ lo: -3 - 2, hi: 7 + 2 });
    const empty = scrollAxis(null, { lo: -1, hi: 1 });
    expect(empty.range).toEqual({ lo: -3, hi: 3 });
  });

  it('centered view over centered content gives a centered thumb', () => {
    const t = thumb(scrollAxis({ lo: -1, hi: 1 }, { lo: -2, hi: 2 }, 0), 400);
    expect(t.sizePx).toBeCloseTo(400 / 3, 9);
    expect(t.offsetPx + t.sizePx / 2).toBeCloseTo(200, 9);
  });

  it('moving the view right moves the thumb right; reversed axis measures from the top', () => {
    const content = { lo: -5, hi: 5 };
    const left = thumb(scrollAxis(content, { lo: -4, hi: -2 }), 300);
    const right = thumb(scrollAxis(content, { lo: 2, hi: 4 }), 300);
    expect(right.offsetPx).toBeGreaterThan(left.offsetPx);
    const up = thumb(scrollAxis(content, { lo: 2, hi: 4 }), 300, true);
    expect(up.offsetPx).toBeCloseTo(left.offsetPx, 9); // symmetric
  });

  it('keeps a minimum thumb and stays inside the track', () => {
    const t = thumb(scrollAxis({ lo: -500, hi: 500 }, { lo: 499, hi: 500 }), 200);
    expect(t.sizePx).toBe(MIN_THUMB_PX);
    expect(t.offsetPx + t.sizePx).toBeLessThanOrEqual(200);
  });

  it('dragging the thumb across the free track pans across the free range', () => {
    const a = scrollAxis({ lo: -3, hi: 3 }, { lo: -1, hi: 1 }, 0);
    const t = thumb(a, 500);
    const freePx = 500 - t.sizePx;
    expect(pxToWorld(a, 500, freePx)).toBeCloseTo(a.range.hi - a.range.lo - 2, 9);
    expect(pxToWorld(a, 500, -10)).toBeLessThan(0);
  });

  it('visible extents follow the field of view', () => {
    const [w, h] = visibleHalfExtents(10, 90, 2);
    expect(h).toBeCloseTo(10, 9);
    expect(w).toBeCloseTo(20, 9);
  });
});
