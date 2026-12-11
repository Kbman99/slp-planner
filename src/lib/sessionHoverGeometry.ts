// Pure geometry for the Sessions hover bubble: it rests exactly on its calendar card, then grows
// away from the edges that stay put. Pinning an edge (instead of moving it and the size together)
// keeps that side of the card perfectly still while the rest grows.

export interface HoverRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface HoverBounds {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

/** One axis of growth, as CSS offsets from the viewport edge the bubble is positioned against. */
export interface HoverAxis {
  /** `start` pins top/left and grows down/right; `end` pins bottom/right and grows up/left. */
  edge: 'start' | 'end';
  rest: number;
  open: number;
}

export interface HoverGrowth {
  vertical: HoverAxis;
  horizontal: HoverAxis;
  width: number;
  height: number;
  /** True when the content is taller than the space available and has to scroll. */
  capped: boolean;
}

function growAxis(start: number, size: number, grown: number, min: number, max: number, viewport: number): HoverAxis {
  const end = start + size;
  if (start + grown <= max) return { edge: 'start', rest: start, open: start };
  if (end - grown >= min) return { edge: 'end', rest: viewport - end, open: viewport - end };
  // Neither side has room alone: grow both ways, never letting go of the original card.
  const open = Math.max(end - grown, Math.min(start, Math.max(min, max - grown)));
  return { edge: 'start', rest: start, open };
}

/** Grow down and right by default, up or left when that side has no room, always covering the card. */
export function computeHoverGrowth(
  card: HoverRect,
  content: { width: number; height: number },
  bounds: HoverBounds,
  viewport: { width: number; height: number },
): HoverGrowth {
  const width = Math.max(card.width, Math.min(content.width, bounds.right - bounds.left));
  const height = Math.max(card.height, Math.min(content.height, bounds.bottom - bounds.top));
  return {
    vertical: growAxis(card.top, card.height, height, bounds.top, bounds.bottom, viewport.height),
    horizontal: growAxis(card.left, card.width, width, bounds.left, bounds.right, viewport.width),
    width,
    height,
    capped: content.height > height + 0.5,
  };
}

/** The part of a card left visible by its scroll viewport, or null when it is scrolled away. */
export function visibleCardRect(card: HoverRect, clip: HoverBounds): HoverRect | null {
  const top = Math.max(card.top, clip.top);
  const bottom = Math.min(card.top + card.height, clip.bottom);
  const left = Math.max(card.left, clip.left);
  const right = Math.min(card.left + card.width, clip.right);
  if (bottom - top < 1 || right - left < 1) return null;
  return { top, left, width: right - left, height: bottom - top };
}
