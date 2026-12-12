// The live week time transform, shared from SessionWeekGrid with overlays rendered inside its
// day columns (availability shading, drop-slot highlight), so they follow the Week Lens without
// any caller changes. Outside a grid, overlays fall back to the uniform scale from their props.

import { createContext, useContext } from 'react';
import { createWeekTimeScale, type WeekTimeScale } from '../lib/sessionWeekGridGeometry';

export const SessionWeekTimeScaleContext = createContext<WeekTimeScale | null>(null);

/** The enclosing SessionWeekGrid's time scale, or null outside a grid. */
export function useSessionWeekTimeScale(): WeekTimeScale | null {
  return useContext(SessionWeekTimeScaleContext);
}

/**
 * Scale for an overlay given the coordinates its caller passed. Uses the grid's live scale when it
 * describes the same canvas (same start minute and full-week hour height); otherwise a uniform one.
 */
export function useOverlayTimeScale(rangeStartMin: number, hourHeightPx: number): WeekTimeScale {
  const live = useSessionWeekTimeScale();
  if (live && live.startMin === rangeStartMin && live.hourHeightPx === hourHeightPx) return live;
  return createWeekTimeScale({ startMin: rangeStartMin, endMin: Math.max(rangeStartMin + 60, live?.endMin ?? 24 * 60) }, hourHeightPx, null);
}
