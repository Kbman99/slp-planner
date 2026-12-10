import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { addDays, mondayOf, parseISO, toISO } from '../lib/dates';

/**
 * Pip, the SLP Planner mascot: a chatty speech bubble whose sound-wave crest rises and falls with the week.
 * Drawn inline (viewBox 0 0 120 120, one 3-unit stroke) so the crest, shadow and sparkles follow the live
 * accent and status tokens, and each pose can carry a small idle motion (see "Pip" in styles.css).
 */
export type MascotPose = 'hello' | 'celebrate' | 'calm' | 'worried' | 'sleep' | 'page' | 'grumpy';
/** What Pip wears for the school calendar: first week, last week, or a late night in the dark theme. */
export type PipAccessory = 'backpack' | 'partyHat' | 'nightcap';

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

/** Accessory parts drawn behind Pip's body (the backpack peeking out at the sides). */
function AccessoryBack({ a }: { a: PipAccessory | null }) {
  if (a !== 'backpack') return null;
  return (
    <g className="pip-acc">
      <rect x="13" y="42" width="94" height="36" rx="10" fill="var(--accent)" stroke={INK} />
      <path d="M13 56h9M98 56h9" stroke={INK} />
    </g>
  );
}

/** Accessory parts drawn over Pip's body: backpack straps, a party hat or a nightcap, all clear of the crest. */
function AccessoryFront({ a }: { a: PipAccessory | null }) {
  switch (a) {
    case 'backpack':
      return <path className="pip-acc" d="M32 34Q29.5 56 33 79M88 34Q90.5 56 87 79" stroke="var(--accent)" strokeWidth="4.5" />;
    case 'partyHat':
      return (
        <g className="pip-acc" transform="translate(38 28.5) rotate(-22)">
          <path d="M-9 0L0-21L9 0Z" fill="var(--accent)" stroke={INK} />
          <path d="M-4.5-7.5l7.5 3.5M-2-14.5l4.5 2.2" stroke={WHITE} strokeWidth="2" />
          <circle cx="0" cy="-22.5" r="3.5" fill={CHEEK} stroke={INK} />
        </g>
      );
    case 'nightcap':
      return (
        <g className="pip-acc">
          <path d="M25 41C22 34 17 29 12 23C16 12 30 5 40 9C46 12 49 18 49 25Z" fill="color-mix(in srgb, var(--accent) 45%, #ffffff)" stroke={INK} />
          <path d="M25 41Q33 29 49 25" stroke={INK} strokeWidth="8" />
          <path d="M25 41Q33 29 49 25" stroke={WHITE} strokeWidth="3.5" />
          <circle cx="12" cy="22" r="4.5" fill={WHITE} stroke={INK} />
        </g>
      );
    default:
      return null;
  }
}

function Body({ pose, acc }: { pose: MascotPose; acc: PipAccessory | null }) {
  switch (pose) {
    case 'hello':
      return (
        <>
          <Shadow />
          <g className="pip-float">
            <AccessoryBack a={acc} />
            <Crest heights={[9, 15, 9]} fill="var(--accent)" />
            <Arm d="M25 66Q16 70 16 80" hand={[16, 80]} />
            <Arm className="pip-wave" d="M95 56Q106 50 106 36" hand={[106, 36]} />
            <Bubble />
            <Eyes />
            <Cheeks />
            <path d="M53 63h14q-1 8-7 8t-7-8z" fill={INK} stroke={INK} />
            <AccessoryFront a={acc} />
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
            <AccessoryBack a={acc} />
            <Crest heights={[14, 22, 14]} fill="var(--success)" />
            <Arm className="pip-cheer-l" d="M26 54Q14 46 14 32" hand={[14, 32]} />
            <Arm className="pip-cheer-r" d="M94 54Q106 46 106 32" hand={[106, 32]} />
            <Bubble />
            <Cheeks />
            <path d="M46 56q4-6 8 0M66 56q4-6 8 0" stroke={INK} />
            <path d="M52 62h16q0 11-8 11t-8-11z" fill={INK} stroke={INK} />
            <ellipse cx="60" cy="70" rx="4" ry="2" fill={CHEEK} />
            <AccessoryFront a={acc} />
          </g>
        </>
      );
    case 'calm':
      return (
        <>
          <Shadow />
          <g className="pip-float">
            <AccessoryBack a={acc} />
            <Crest heights={[7, 11, 7]} fill="var(--accent)" />
            <ArmsDown />
            <Bubble />
            <Eyes />
            <Cheeks />
            <path d="M54 64q6 5 12 0" stroke={INK} />
            <AccessoryFront a={acc} />
          </g>
        </>
      );
    case 'page':
      // Holding up a blank sheet: the paper covers Pip's chin, and the hands overlap its edges.
      return (
        <>
          <Shadow />
          <g className="pip-float">
            <AccessoryBack a={acc} />
            <Crest heights={[7, 11, 7]} fill="var(--accent)" />
            <Bubble />
            <Eyes />
            <Cheeks />
            <path d="M55 63.5q5 4 10 0" stroke={INK} />
            <AccessoryFront a={acc} />
            <g className="pip-sheet">
              <path d="M39 73H74L81 80V108H39Z" fill={WHITE} stroke={INK} />
              <path d="M74 73V80H81" stroke={INK} />
              <path d="M47 86h20M47 93h26M47 100h14" stroke="color-mix(in srgb, var(--accent) 45%, #ffffff)" />
            </g>
            <Arm d="M24 65Q18 82 37 90" hand={[38, 90]} />
            <Arm d="M96 65Q102 82 83 90" hand={[82, 90]} />
          </g>
        </>
      );
    case 'grumpy':
      // Put out, not furious: brows down, puffed cheeks, hands on hips, one shake of the head.
      return (
        <>
          <Shadow />
          <g className="pip-huff">
            <AccessoryBack a={acc} />
            <Crest heights={[10, 15, 10]} fill="var(--danger)" />
            <Arm d="M25 60Q6 68 26 80" hand={[28, 80]} />
            <Arm d="M95 60Q114 68 94 80" hand={[92, 80]} />
            <Bubble />
            <g fill={CHEEK} opacity=".65">
              <ellipse cx="39" cy="64" rx="6.5" ry="4.5" />
              <ellipse cx="81" cy="64" rx="6.5" ry="4.5" />
            </g>
            <path d="M43 44l12 5M77 44l-12 5" stroke={INK} strokeWidth="3.5" />
            <g className="pip-eyes" fill={INK}>
              <ellipse cx="50" cy="55" rx="3" ry="3.4" />
              <ellipse cx="70" cy="55" rx="3" ry="3.4" />
            </g>
            <path d="M53 69q7-6 14 0" stroke={INK} />
            <AccessoryFront a={acc} />
          </g>
        </>
      );
    case 'worried':
      return (
        <>
          <Shadow />
          <g className="pip-fidget">
            <AccessoryBack a={acc} />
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
            <AccessoryFront a={acc} />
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
              <AccessoryBack a={acc} />
              <Crest heights={[3, 3, 3]} fill="color-mix(in srgb, var(--accent) 50%, #ffffff)" />
              <ArmsDown />
              <Bubble />
              <Cheeks />
              <path d="M46 55q4 3.5 8 0M66 55q4 3.5 8 0" stroke={INK} />
              <ellipse cx="60" cy="66" rx="2.5" ry="2" fill={INK} />
              <AccessoryFront a={acc} />
            </g>
          </g>
        </>
      );
  }
}

/** Today's accessory, set by PipDressProvider; null outside it. */
const PipDressCtx = createContext<PipAccessory | null>(null);

/** The accessory for this moment: the first or last school week (Mon–Fri), else a nightcap on dark evenings (7pm–6am). */
function dressFor(now: Date, firstMonday: string, lastDay: string, dark: boolean): PipAccessory | null {
  const day = toISO(now);
  const inWeek = (iso: string) => {
    const d = parseISO(iso);
    if (!d) return false;
    const mon = mondayOf(d);
    return day >= toISO(mon) && day <= toISO(addDays(mon, 4));
  };
  if (inWeek(firstMonday)) return 'backpack';
  if (inWeek(lastDay)) return 'partyHat';
  const h = now.getHours();
  return dark && (h >= 19 || h < 6) ? 'nightcap' : null;
}

/** Dresses every Pip below it for the school calendar; re-checks once a minute while the window is visible. */
export function PipDressProvider({ firstMonday, lastDay, dark, children }: { firstMonday: string; lastDay: string; dark: boolean; children: ReactNode }) {
  const [dress, setDress] = useState(() => dressFor(new Date(), firstMonday, lastDay, dark));
  useEffect(() => {
    const update = () => setDress(dressFor(new Date(), firstMonday, lastDay, dark));
    update();
    const timer = window.setInterval(() => !document.hidden && update(), 60_000);
    const onVisible = () => !document.hidden && update();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [firstMonday, lastDay, dark]);
  return <PipDressCtx.Provider value={dress}>{children}</PipDressCtx.Provider>;
}

/**
 * Pip in one pose. Decorative by default; pass `label` when Pip carries meaning on its own.
 * `accessory` overrides the calendar's (null for none); left out, Pip wears what PipDressProvider picks.
 */
export function Mascot({
  pose,
  size = 96,
  label,
  className,
  accessory,
}: {
  pose: MascotPose;
  size?: number;
  label?: string;
  className?: string;
  accessory?: PipAccessory | null;
}) {
  const dress = useContext(PipDressCtx);
  const acc = accessory === undefined ? dress : accessory;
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
      <Body pose={pose} acc={acc} />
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
