import { useEffect, useState, type CSSProperties } from 'react';

/** Brand colors only: the accent, its tint, the app icon's pink, and done-green. Never amber or red (they mean owed / danger). */
const COLORS = ['var(--accent)', 'color-mix(in srgb, var(--accent) 45%, #ffffff)', '#e5679b', 'var(--success)'];
const SHAPES = ['rect', 'dot', 'strip'] as const;
const PIECES = 46;
/** Longest delay + duration in the burst, so the overlay leaves right after the last piece lands. */
const LIFETIME_MS = 2500;

/** Deterministic 0..1 noise, so every celebration has the same tidy spread. */
const noise = (i: number, salt: number) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

const pieces = Array.from({ length: PIECES }, (_, i) => {
  // An upward fan (-165°..-15°), then gravity pulls every piece down past where it started.
  const angle = ((-165 + noise(i, 1) * 150) * Math.PI) / 180;
  const dist = 170 + noise(i, 2) * 300;
  return {
    shape: SHAPES[i % SHAPES.length],
    style: {
      '--x': `${Math.round(Math.cos(angle) * dist * 1.25)}px`,
      '--y': `${Math.round(Math.sin(angle) * dist)}px`,
      '--fall': `${Math.round(380 + noise(i, 3) * 260)}px`,
      '--r': `${Math.round((noise(i, 4) - 0.5) * 1100)}deg`,
      '--c': COLORS[i % COLORS.length],
      animationDelay: `${Math.round(noise(i, 5) * 140)}ms`,
      animationDuration: `${Math.round(1650 + noise(i, 6) * 650)}ms`,
    } as CSSProperties,
  };
});

/**
 * One pass of confetti from a section (`from`, a selector; the week's "Still to see" by default) across the page, then gone.
 * Skipped entirely with reduced motion (Pip's celebrate pose still carries the moment).
 */
export function Confetti({ onDone, from = '[data-area="to_see"]' }: { onDone: () => void; from?: string }) {
  // Measured once when the burst starts; the section it bursts from is already on screen.
  const [origin] = useState(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    const r = (document.querySelector(from) ?? document.querySelector('.main'))?.getBoundingClientRect();
    return r ? { x: r.left + Math.min(r.width / 2, 260), y: Math.max(r.top + 40, 120) } : { x: innerWidth / 2, y: innerHeight / 3 };
  });

  useEffect(() => {
    const timer = window.setTimeout(onDone, origin ? LIFETIME_MS : 0);
    return () => window.clearTimeout(timer);
  }, []);

  if (!origin) return null;
  return (
    <div className="confetti" aria-hidden style={{ '--ox': `${origin.x}px`, '--oy': `${origin.y}px` } as CSSProperties}>
      {pieces.map((p, i) => (
        <i key={i} className={`confetti-${p.shape}`} style={p.style} />
      ))}
    </div>
  );
}
