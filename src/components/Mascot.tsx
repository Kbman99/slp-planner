import type { ReactNode } from 'react';

/**
 * Pip, the SLP Planner mascot: a chatty speech bubble whose sound-wave crest rises and falls with the week.
 * Drawn inline (viewBox 0 0 120 120, one 3-unit stroke) so the crest, shadow and sparkles follow the live
 * accent and status tokens, and each pose can carry a small idle motion (see "Pip" in styles.css).
 */
export type MascotPose = 'hello' | 'celebrate' | 'calm' | 'worried' | 'sleep';

const INK = '#2b2838';
const WHITE = '#ffffff';
const CHEEK = '#e5679b';

const BUBBLE =
  'M48 26H72A26 26 0 0 1 98 52V60A26 26 0 0 1 72 86H58L40 98L44 85A26 26 0 0 1 22 60V52A26 26 0 0 1 48 26Z';

/** The three sound-wave bars on Pip's head; `heights` are the bar heights left to right. */
function Crest({ heights, fill }: { heights: [number, number, number]; fill: string }) {
  return (
    <g className="pip-crest">
      {heights.map((h, i) => (
        <rect key={i} className="pip-bar" x={49 + i * 8} y={28 - h} width="6" height={h + 4} rx="3" fill={fill} stroke={INK} />
      ))}
    </g>
  );
}

/** A noodle arm: an ink stroke with a white core (reads on light and dark grounds) and a round hand. */
function Arm({ d, hand, className }: { d: string; hand: [number, number]; className?: string }) {
  return (
    <g className={className}>
      <path d={d} stroke={INK} strokeWidth="8" />
      <path d={d} stroke={WHITE} strokeWidth="2.5" />
      <circle cx={hand[0]} cy={hand[1]} r="4.5" fill={WHITE} stroke={INK} />
    </g>
  );
}

const Shadow = () => <ellipse className="pip-shadow" cx="60" cy="111" rx="28" ry="4" fill="var(--accent)" opacity=".14" />;
const Bubble = () => <path d={BUBBLE} fill={WHITE} stroke={INK} />;
const Cheeks = () => (
  <g fill={CHEEK} opacity=".45">
    <ellipse cx="41" cy="63" rx="5" ry="3" />
    <ellipse cx="79" cy="63" rx="5" ry="3" />
  </g>
);
const Eyes = () => (
  <g className="pip-eyes" fill={INK}>
    <ellipse cx="50" cy="54" rx="3.2" ry="4.2" />
    <ellipse cx="70" cy="54" rx="3.2" ry="4.2" />
  </g>
);
const ArmsDown = () => (
  <>
    <Arm d="M25 66Q18 74 20 82" hand={[20, 82]} />
    <Arm d="M95 66Q102 74 100 82" hand={[100, 82]} />
  </>
);

/** Four-point sparkle centred on (x, y). */
const sparkle = (x: number, y: number, r: number) => {
  const q = r * 0.2;
  return `M${x} ${y - r}Q${x + q} ${y - q} ${x + r} ${y}Q${x + q} ${y + q} ${x} ${y + r}Q${x - q} ${y + q} ${x - r} ${y}Q${x - q} ${y - q} ${x} ${y - r}Z`;
};

function Body({ pose }: { pose: MascotPose }) {
  switch (pose) {
    case 'hello':
      return (
        <>
          <Shadow />
          <g className="pip-float">
            <Crest heights={[9, 15, 9]} fill="var(--accent)" />
            <Arm d="M25 66Q16 70 16 80" hand={[16, 80]} />
            <Arm className="pip-wave" d="M95 56Q106 50 106 36" hand={[106, 36]} />
            <Bubble />
            <Eyes />
            <Cheeks />
            <path d="M53 63h14q-1 8-7 8t-7-8z" fill={INK} stroke={INK} />
            <path className="pip-wave-lines" d="M113 28q3 5 1 10M98 26q3-5 9-5" stroke="var(--accent)" opacity=".55" />
          </g>
        </>
      );
    case 'celebrate':
      return (
        <>
          <Shadow />
          <g className="pip-sparkles">
            <circle cx="28" cy="14" r="3" fill="var(--success)" />
            <circle cx="9" cy="86" r="2.5" fill={CHEEK} />
            <circle cx="113" cy="80" r="2.5" fill="var(--success)" />
            <path d="M90 10l6 3M16 100l5-4" stroke="var(--accent)" />
            <path d={sparkle(106, 98, 5.5)} fill="var(--accent)" />
          </g>
          <g className="pip-hop">
            <Crest heights={[14, 22, 14]} fill="var(--success)" />
            <Arm className="pip-cheer-l" d="M26 54Q14 46 14 32" hand={[14, 32]} />
            <Arm className="pip-cheer-r" d="M94 54Q106 46 106 32" hand={[106, 32]} />
            <Bubble />
            <Cheeks />
            <path d="M46 56q4-6 8 0M66 56q4-6 8 0" stroke={INK} />
            <path d="M52 62h16q0 11-8 11t-8-11z" fill={INK} stroke={INK} />
            <ellipse cx="60" cy="70" rx="4" ry="2" fill={CHEEK} />
          </g>
        </>
      );
    case 'calm':
      return (
        <>
          <Shadow />
          <g className="pip-float">
            <Crest heights={[7, 11, 7]} fill="var(--accent)" />
            <ArmsDown />
            <Bubble />
            <Eyes />
            <Cheeks />
            <path d="M54 64q6 5 12 0" stroke={INK} />
          </g>
        </>
      );
    case 'worried':
      return (
        <>
          <Shadow />
          <g className="pip-fidget">
            <Crest heights={[6, 9, 6]} fill="var(--warning)" />
            <Arm d="M25 64Q16 68 22 78" hand={[22, 78]} />
            <Arm d="M95 64Q104 68 98 78" hand={[98, 78]} />
            <Bubble />
            <path className="pip-drop" d="M92 20c-4 6-5 9-3 11s7 0 6-4c-.4-2-1.5-4-3-7z" fill="color-mix(in srgb, var(--accent) 50%, #ffffff)" stroke={INK} />
            <path d="M44 46l9-3M67 43l9 3" stroke={INK} />
            <g className="pip-eyes" fill={INK}>
              <ellipse cx="50" cy="54" rx="3" ry="3.6" />
              <ellipse cx="70" cy="54" rx="3" ry="3.6" />
            </g>
            <path d="M51 67q2.25-3 4.5 0t4.5 0t4.5 0t4.5 0" stroke={INK} />
          </g>
        </>
      );
    case 'sleep':
      return (
        <>
          <Shadow />
          <path className="pip-z" d="M90 22h7l-7 8h7" stroke="var(--accent-ink)" />
          <path className="pip-z pip-z2" d="M103 10h5l-5 6h5" stroke="var(--accent-ink)" />
          <g transform="rotate(-7 60 100)">
            <g className="pip-breathe">
              <Crest heights={[3, 3, 3]} fill="color-mix(in srgb, var(--accent) 50%, #ffffff)" />
              <ArmsDown />
              <Bubble />
              <Cheeks />
              <path d="M46 55q4 3.5 8 0M66 55q4 3.5 8 0" stroke={INK} />
              <ellipse cx="60" cy="66" rx="2.5" ry="2" fill={INK} />
            </g>
          </g>
        </>
      );
  }
}

/** Pip in one pose. Decorative by default; pass `label` when Pip carries meaning on its own. */
export function Mascot({ pose, size = 96, label, className }: { pose: MascotPose; size?: number; label?: string; className?: string }) {
  return (
    <svg
      className={`pip pip-${pose}${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <Body pose={pose} />
    </svg>
  );
}

/** A quiet empty state: Pip at rest, a short line, and the next action named. */
export function EmptyState({ title, children, pose = 'calm', size = 72 }: { title: string; children?: ReactNode; pose?: MascotPose; size?: number }) {
  return (
    <div className="empty-state">
      <Mascot pose={pose} size={size} />
      <div className="empty-state-text">
        <p className="empty-state-title">{title}</p>
        {children && <div className="empty-state-body">{children}</div>}
      </div>
    </div>
  );
}
