/**
 * Edge scrollbars for the 3D view ("infinite canvas" model). Along one screen axis of the camera
 * (right or up, through the orbit target), the scrollable range is the union of the molecule's
 * extent (plus a margin) and the visible interval, extended by one view length on each side, so
 * there is always room to scroll a little past the content. Pure functions, lengths in Å.
 */
export interface Interval { readonly lo: number; readonly hi: number }
export interface ScrollAxis { readonly range: Interval; readonly view: Interval }

/** Margin (Å) kept around the molecule inside the scrollable range. */
export const CONTENT_MARGIN = 1.5;
/** Smallest thumb length in pixels, so it stays easy to grab. */
export const MIN_THUMB_PX = 28;

export function scrollAxis(content: Interval | null, view: Interval, margin = CONTENT_MARGIN): ScrollAxis {
  const len = view.hi - view.lo;
  const lo = Math.min(view.lo, content ? content.lo - margin : view.lo);
  const hi = Math.max(view.hi, content ? content.hi + margin : view.hi);
  return { range: { lo: lo - len, hi: hi + len }, view };
}

/** Thumb offset and length in pixels along a track of `trackPx` pixels. `reversed` measures from `hi` (vertical bars: top = up). */
export function thumb(axis: ScrollAxis, trackPx: number, reversed = false): { offsetPx: number; sizePx: number } {
  const total = axis.range.hi - axis.range.lo;
  if (!(total > 0) || !(trackPx > 0)) return { offsetPx: 0, sizePx: Math.max(0, trackPx) };
  const size = Math.min(trackPx, Math.max(MIN_THUMB_PX, ((axis.view.hi - axis.view.lo) / total) * trackPx));
  const start = reversed ? axis.range.hi - axis.view.hi : axis.view.lo - axis.range.lo;
  // Map the free part of the range onto the free part of the track (the thumb may be enlarged to MIN_THUMB_PX).
  const free = total - (axis.view.hi - axis.view.lo);
  const offset = free > 0 ? (start / free) * (trackPx - size) : 0;
  return { offsetPx: Math.min(trackPx - size, Math.max(0, offset)), sizePx: size };
}

/** World distance (Å) moved when the thumb moves `dPx` pixels (sign: along the track direction). */
export function pxToWorld(axis: ScrollAxis, trackPx: number, dPx: number): number {
  const total = axis.range.hi - axis.range.lo;
  const viewLen = axis.view.hi - axis.view.lo;
  const sizePx = thumb(axis, trackPx).sizePx;
  const freePx = trackPx - sizePx;
  return freePx > 0 ? (dPx * (total - viewLen)) / freePx : 0;
}

/** Visible half extents (Å) of a perspective view at distance `d` from the camera: [halfWidth, halfHeight]. */
export function visibleHalfExtents(distance: number, fovDeg: number, aspect: number): [number, number] {
  const halfH = distance * Math.tan((fovDeg * Math.PI) / 360);
  return [halfH * aspect, halfH];
}
