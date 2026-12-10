import type { CSSProperties } from 'react';

/**
 * Same loading screen as the static one in index.html, so the hand-off to React doesn't flash blank: the same tip
 * (picked there) and the same fade-in moment, counted from page load so nothing fades in twice.
 * When `leaving` is true, it cross-fades cleanly over the mounted app instead of snapping away.
 */
export function Splash({ leaving = false }: { leaving?: boolean }) {
  const tip = (window as Window & { slpTip?: string }).slpTip;
  const delay = { '--splash-delay': `${Math.max(0, 180 - performance.now())}ms` } as CSSProperties;
  return (
    <div
      className={`splash${leaving ? ' is-leaving' : ''}`}
      role={leaving ? undefined : 'status'}
      aria-label={leaving ? undefined : 'Loading SLP Planner'}
      aria-hidden={leaving || undefined}
      style={delay}
    >
      <img src="./icon.png" alt="" />
      SLP Planner
      {tip && <p className="splash-tip">{tip}</p>}
    </div>
  );
}
