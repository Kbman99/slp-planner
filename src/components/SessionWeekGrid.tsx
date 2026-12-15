import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CalendarOff,
  Check,
  CircleCheck,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  FileEdit,
  GripVertical,
  Users,
  X,
} from 'lucide-react';
import { fmtDowMD, fmtMD, parseISO } from '../lib/dates';
import { DEFAULT_SCHOOL_DAY, SLOT_MIN, fmtClock, fmtRange } from '../lib/schedule';
import {
  DEFAULT_EVENT_DURATION_MIN,
  DEFAULT_HOUR_HEIGHT_PX,
  DEFAULT_MIN_EVENT_HEIGHT_PX,
  WEEK_LENS_DURATION_MIN,
  clampWeekLensStart,
  computeWeekGridLayout,
  minuteToOffsetPx,
  snapOffsetPxToSlot,
  weekTimeScaleDataAttributes,
  type SessionWeekCalendarKind,
  type SessionWeekDay,
  type SessionWeekEvent,
  type SessionWeekEventAction,
  type SessionWeekEventKind,
  type SessionWeekParticipant,
  type SessionWeekStatusTone,
  type TimedEventPlacement,
  type WeekTimeScale,
} from '../lib/sessionWeekGridGeometry';
import { SessionWeekTimeScaleContext } from './SessionWeekTimeScale';
import { computeHoverGrowth, visibleCardRect, type HoverGrowth, type HoverRect } from '../lib/sessionHoverGeometry';
import './SessionWeekGrid.css';

export type {
  SessionWeekCalendarKind,
  SessionWeekDay,
  SessionWeekDayClosure,
  SessionWeekEvent,
  SessionWeekEventAction,
  SessionWeekEventKind,
  SessionWeekParticipant,
  SessionWeekParticipantStatus,
  SessionWeekStatusTone,
  TimedEventPlacement,
  WeekTimeScale,
} from '../lib/sessionWeekGridGeometry';
export { SessionWeekTimeScaleContext, useSessionWeekTimeScale } from './SessionWeekTimeScale';

export interface SessionWeekSlotSelection {
  date: string;
  startMin: number;
}

export interface SessionWeekEmptyState {
  title: string;
  body?: string;
  action?: ReactNode;
}

/**
 * Pointer-drag trigger props returned by `getSessionDragTriggerProps` for moving
 * a whole timed session. Attached to a non-button grip/header trigger on the card
 * and its hover-expanded card without nesting buttons or colliding with per-student handles.
 */
export interface SessionWeekEventDragTriggerProps {
  onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  title?: string;
  'data-drag-session-id'?: string;
  'data-drag-plan-id'?: string;
  'data-drag-date'?: string;
  [dataAttr: `data-${string}`]: string | undefined;
}

export interface SessionWeekGridProps {
  /** Five Monday–Friday day descriptors for the displayed week. */
  days: readonly SessionWeekDay[];
  /** Calendar-only lane beneath the weekday headings, inside the same scrolling columns. */
  dateLane?: ReactNode;
  calendarHeader?: boolean;
  followStudent?: string;
  /** Read-only session events keyed by stable id (timed or untimed). */
  events: readonly SessionWeekEvent[];
  /** Configured school day start in minutes after midnight (auto-expands if earlier timed events exist). */
  schoolStartMin?: number;
  /** Configured school day end in minutes after midnight (auto-expands if later timed events exist). */
  schoolEndMin?: number;
  /** Optional current local time in minutes after midnight to render a subtle indicator on today's column. */
  nowMin?: number | null;
  /** Slot snap size in minutes when clicking empty canvas space. Defaults to 15. */
  slotMinutes?: number;
  /** Vertical pixels per hour on the time rail. Defaults to 72. */
  hourHeightPx?: number;
  /** Optional CSS max-height for the internal vertical scroll viewport (e.g. '520px' or '68vh'). */
  maxHeight?: string | number;
  /** Label for the untimed tray rail. Defaults to 'No time'. */
  untimedLabel?: string;
  /** Accessible landmark label for the week grid section. */
  ariaLabel?: string;
  /** Optional empty state content when no events exist in the displayed week. */
  emptyState?: SessionWeekEmptyState;
  /** Controlled open event detail id. Omit to let the grid manage selection internally. */
  selectedEventId?: string | null;
  /** Fires when the open detail event changes. */
  onSelectedEventChange?: (eventId: string | null) => void;
  /** Fires when the user activates an event action (or default open action). */
  onOpenEvent?: (event: SessionWeekEvent, actionId?: string) => void;
  /** Optional callback when the user clicks an empty time slot in a day column. */
  onSelectSlot?: (slot: SessionWeekSlotSelection) => void;
  /** Optional callback when the user activates a weekday header. */
  onSelectDay?: (iso: string) => void;
  /** Optional custom action renderer for the named focusable details panel (e.g. Log / Resume / Edit). */
  renderEventActions?: (event: SessionWeekEvent) => ReactNode;
  /** Supplements the event's standard actions in the details panel. */
  renderAdditionalEventActions?: (event: SessionWeekEvent) => ReactNode;
  /** Session review stays separate from generic calendar and hover card content. */
  peek?: {
    navigation: ReactNode;
    notes: ReactNode;
    student: (id: string) => ReactNode;
    onKeyDown: (e: ReactKeyboardEvent) => void;
  };
  /** Optional per-participant actions (e.g. Move student button + drag handle). */
  renderParticipantActions?: (event: SessionWeekEvent, participant: SessionWeekParticipant) => ReactNode;
  /** Optional inline drag handle renderer for visible participants on uncrowded timed cards (must not render nested buttons). */
  renderCardParticipantHandle?: (event: SessionWeekEvent, participant: SessionWeekParticipant) => ReactNode;
  /**
   * Optional overlay renderer inside each timed day column (e.g. snapped drag drop-slot highlight).
   * `scale` is the live time transform; overlays rendered here can also read it from
   * `SessionWeekTimeScaleContext`, which the availability layer and slot highlight already do.
   */
  renderDayOverlay?: (dayIso: string, rangeStartMin: number, hourHeightPx: number, scale: WeekTimeScale) => ReactNode;
  /** True while a student pointer drag is active; makes the details popover pass-through so it never intercepts drops. */
  isDragging?: boolean;
  /** Event id currently hovered as a drag drop target. */
  dropTargetEventId?: string | null;
  /** Semantic tone for the hovered drag drop target card. */
  dropTargetTone?: 'join' | 'warn' | 'blocked' | null;
  /** Guard returning true right after a drag ends so no trailing click-through opens details or slots. */
  shouldIgnoreClick?: () => boolean;
  /** Optional ref attached to the internal vertical scroll container for restoring scroll position. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  /** Controlled expanded state for the "No time" untimed tray. Omit to let the grid manage collapse automatically. */
  untimedExpanded?: boolean;
  /** Fires when the user toggles the "No time" tray or when selecting an untimed event opens a hidden tray. */
  onUntimedExpandedChange?: (expanded: boolean) => void;
  /**
   * Optional pointer-drag trigger props for moving a whole timed session.
   * Attached to a non-button grip/header zone on the card and its hover-expanded card.
   */
  getSessionDragTriggerProps?: (event: SessionWeekEvent) => SessionWeekEventDragTriggerProps | null | undefined;
  /**
   * Optional Week Lens start minute. The same two hours expand across all five weekdays and the
   * rest of the day compresses on one shared scale. Null or omitted keeps the uniform full-week scale.
   * The lens is frozen while `isDragging` so drop targets never move under the pointer.
   */
  lensStartMin?: number | null;
  /**
   * Called with a new lens start when the clinician activates an hour on the time rail or moves
   * the lens with the arrow keys there. Without it the rail stays a static label column.
   */
  onLensStartChange?: (startMin: number) => void;
}

interface PopoverPosition {
  top: number;
  left: number;
}

/**
 * Hover bubble lifecycle. `rest` sits exactly on the card (measured, never painted on its own),
 * `open` grows to the full roster, `closing` runs the same transition back.
 */
interface HoverCardState {
  /** New for every opening, so each one starts from a fresh element. */
  key: number;
  eventId: string;
  phase: 'rest' | 'open' | 'closing';
  /** Visible bounds of the calendar card the bubble grows from. */
  card: HoverRect;
  growth: HoverGrowth | null;
}

/** Pointer rest needed before a card grows, so crossing the calendar stays quiet. */
const HOVER_INTENT_MS = 120;
/** Grace for small slips off the bubble's edge. */
const HOVER_LEAVE_MS = 90;
/** Matches the closing transition in SessionWeekGrid.css. */
const HOVER_EXIT_MS = 120;
const HOVER_MIN_WIDTH = 228;
const HOVER_MAX_WIDTH = 300;
const HOVER_MARGIN = 10;

const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function deriveWeekdayLabel(day: SessionWeekDay): string {
  if (day.weekdayLabel) return day.weekdayLabel;
  const parsed = parseISO(day.iso);
  return parsed ? DOW_SHORT[parsed.getDay()] : day.iso;
}

function deriveDateLabel(day: SessionWeekDay): string {
  if (day.dateLabel) return day.dateLabel;
  return fmtMD(day.iso) || day.iso;
}

function formatEventTime(event: SessionWeekEvent): string {
  if (event.timeLabel) return event.timeLabel;
  if (typeof event.startMin === 'number' && Number.isFinite(event.startMin)) {
    const dur =
      typeof event.durationMin === 'number' && Number.isFinite(event.durationMin) && event.durationMin > 0
        ? event.durationMin
        : DEFAULT_EVENT_DURATION_MIN;
    return fmtRange(event.startMin, dur);
  }
  return 'No time recorded';
}

function deriveEventTitle(event: SessionWeekEvent): string {
  if (event.title?.trim()) return event.title.trim();
  if (event.participants.length === 0) return 'Session';
  if (event.participants.length === 1) return event.participants[0].name;
  if (event.participants.length === 2) {
    return `${event.participants[0].shortName || event.participants[0].name} & ${event.participants[1].shortName || event.participants[1].name}`;
  }
  return `${event.participants.length} students`;
}

function resolveStatusTone(event: SessionWeekEvent): SessionWeekStatusTone {
  if (event.statusTone) return event.statusTone;
  if (event.isDraft || event.kind === 'draft') return 'accent';
  if (event.kind === 'logged') return 'done';
  if (event.kind === 'missed' || event.kind === 'mixed') return 'owed';
  return 'neutral';
}

/** Visible word for a timed commitment type. */
const CALENDAR_KIND_LABEL: Record<SessionWeekCalendarKind, string> = {
  meeting: 'Meeting',
  appointment: 'Assessment',
};

function CalendarKindIcon({ kind, size = 12 }: { kind: SessionWeekCalendarKind; size?: number }) {
  return kind === 'meeting' ? (
    <CalendarDays size={size} strokeWidth={2.3} aria-hidden="true" />
  ) : (
    <ClipboardList size={size} strokeWidth={2.3} aria-hidden="true" />
  );
}

function isLoggedEvent(event: SessionWeekEvent): boolean {
  return !event.calendarKind && !event.isDraft && event.kind === 'logged';
}

/** Solo or group wording for a therapy session, or the commitment type for meetings and assessments. */
function eventTypeLabel(event: SessionWeekEvent): string {
  if (event.calendarKind) return CALENDAR_KIND_LABEL[event.calendarKind];
  const count = event.participants.length;
  return count > 1 ? `Group · ${count}` : 'Individual';
}

/**
 * Edge colour family for the Tempo pulse. Urgency, drafts and logged work take precedence over
 * solo/group so the edge never contradicts the status words beside it.
 */
function eventEdge(event: SessionWeekEvent, tone: SessionWeekStatusTone): string {
  if (event.calendarKind) return event.calendarKind;
  if (tone === 'danger' && !event.conflictReasons) return 'danger';
  if (tone === 'owed') return 'owed';
  if (event.isDraft || event.kind === 'draft') return 'draft';
  if (isLoggedEvent(event)) return 'logged';
  return event.participants.length > 1 ? 'group' : 'solo';
}

/** One sound-wave pulse per participant along the left edge; a straight edge for logged work and appointments. */
function buildWavePath(count: number, heightPx: number, plain: boolean): { d: string; strokeWidth: number } {
  const h = Math.max(8, heightPx);
  const short = h < 42;
  const gap = short ? 3 : 5;
  const x = 6;
  if (plain || count < 1) return { d: `M${x} ${gap} V${h - gap}`, strokeWidth: 2.6 };
  // Keep the turns well separated even when Lens compresses the card.
  const room = h - gap * 2 - 2;
  if (room < 7) return { d: `M${x} ${gap} V${h - gap}`, strokeWidth: 2 };
  const pulses = Math.min(count, Math.floor(room / 7));
  const step = Math.min(13, room / pulses);
  const amp = Math.min(3.6, step * 0.28);
  const base = (h - step * pulses) / 2;
  let d = `M${x} ${gap} V${base}`;
  for (let j = 0; j < pulses; j++) {
    const y = base + j * step;
    // A rounded outward crest with vertical tangents at both ends.
    d += ` C${x} ${y + step * .25} ${x + amp} ${y + step * .25} ${x + amp} ${y + step * .5}`;
    d += ` S${x} ${y + step * .75} ${x} ${y + step}`;
  }
  d += ` V${h - gap}`;
  return { d, strokeWidth: short ? 1.9 : 2.3 };
}

const TempoWave = memo(function TempoWave({ count, heightPx, plain }: { count: number; heightPx: number; plain: boolean }) {
  const h = Math.max(8, Math.round(heightPx));
  const { d, strokeWidth } = buildWavePath(count, h, plain);
  return (
    <svg className="swg-wave" viewBox={`0 0 12 ${h}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

function StatusIcon({ tone, kind, isDraft }: { tone: SessionWeekStatusTone; kind?: SessionWeekEventKind; isDraft?: boolean }) {
  if (isDraft || kind === 'draft') {
    return <FileEdit size={11} strokeWidth={2.3} aria-hidden="true" />;
  }
  if (tone === 'done') {
    return <Check size={11} strokeWidth={2.6} aria-hidden="true" />;
  }
  if (tone === 'owed' || tone === 'danger') {
    return <AlertTriangle size={11} strokeWidth={2.3} aria-hidden="true" />;
  }
  return <Clock size={11} strokeWidth={2.3} aria-hidden="true" />;
}

function defaultActionLabel(event: SessionWeekEvent): { id: string; label: string } {
  if (event.calendarKind) return { id: 'open', label: 'Open record' };
  if (event.isDraft || event.kind === 'draft') return { id: 'resume', label: 'Resume draft' };
  if (event.kind === 'logged') return { id: 'edit', label: 'Edit session' };
  if (event.kind === 'planned') return { id: 'log', label: 'Log session' };
  return { id: 'open', label: 'Open session' };
}

function hasMixedParticipantTones(participants: readonly SessionWeekParticipant[]): boolean {
  if (participants.length <= 1) return false;
  const first = participants[0].status.tone;
  return participants.some((p) => p.status.tone !== first);
}

function eventAriaLabel(event: SessionWeekEvent): string {
  const timeText = formatEventTime(event);
  const whoText =
    event.participants.length > 0
      ? event.participants.map((p) => p.name).join(', ')
      : deriveEventTitle(event);
  const typeText = event.calendarKind ? eventTypeLabel(event) : event.participants.length > 1 ? `Group of ${event.participants.length}` : null;
  return [typeText, timeText, event.statusLabel, whoText, event.settingLabel].filter(Boolean).join(', ');
}

function computePopoverPosition(rect: DOMRect, popoverWidth = 340, popoverHeight = 360): PopoverPosition {
  const width = Math.min(popoverWidth, window.innerWidth - 24);
  const height = Math.min(popoverHeight, window.innerHeight - 24);
  const margin = 12;

  // Prefer placing to the right of the event; flip left when near the right edge (Thu/Fri).
  let left = rect.right + 10;
  if (left + width > window.innerWidth - margin) {
    left = rect.left - width - 10;
  }
  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));

  let top = rect.top;
  if (top + height > window.innerHeight - margin) {
    top = window.innerHeight - height - margin;
  }
  top = Math.max(margin, top);

  return { top, left };
}

/** How much of the roster a card shows itself. The hover bubble starts from the same layout. */
/**
 * Line boxes of a card below its time row, in px, matching SessionWeekGrid.css: name rows (12px / 10.5px names,
 * 20px handle chips) and the "+N more" / note lines. Estimates round up, so a card never shows half a line.
 */
const CARD_LINES = {
  normal: { border: 2, pad: 4, meta: 15, gap: 2, name: 14.4, rowGap: 1, extra: 13.75 },
  compact: { border: 2, pad: 2, meta: 13, gap: 1, name: 12.1, rowGap: 1, extra: 11 },
  handle: { name: 20, rowGap: 2 },
  /** Narrow lanes show the status as a 15px icon. */
  narrowMeta: 15,
  /** Sub-pixel rounding and font differences. */
  slack: 1,
} as const;

/**
 * How many whole name rows fit under a card's time row while keeping `extraLines` ("+N more", note) visible too.
 * 0 means not even one: the card goes single-line (micro). Exported for tests.
 */
export function cardNameRows(
  heightPx: number,
  { compact, narrow = false, handles = false, extraLines = 0 }: { compact: boolean; narrow?: boolean; handles?: boolean; extraLines?: number },
): number {
  const box = compact ? CARD_LINES.compact : CARD_LINES.normal;
  const meta = compact && narrow ? CARD_LINES.narrowMeta : box.meta;
  const name = handles ? CARD_LINES.handle.name : box.name;
  const rowGap = handles ? CARD_LINES.handle.rowGap : box.rowGap;
  const room = heightPx - box.border - box.pad * 2 - meta - box.gap - CARD_LINES.slack - extraLines * (box.extra + box.gap);
  if (room < name) return 0;
  return Math.min(8, Math.floor((room + rowGap) / (name + rowGap)));
}

/** How much of the roster a card shows itself. The hover bubble starts from the same layout. */
function cardDensity(placement: TimedEventPlacement, hasHandleRenderer: boolean) {
  const { event, heightPx, laneCount, isDense, inlineNameLimit } = placement;
  const count = event.participants.length;
  const isNarrow = laneCount > 1;
  const compact = isNarrow || heightPx < 46;
  // Appointments are moved through their source record, never by dragging a student.
  hasHandleRenderer = hasHandleRenderer && !event.calendarKind;
  const visibleCount = Math.min(count, inlineNameLimit);
  const hiddenCount = count - visibleCount;
  const rowsFor = (handles: boolean, extraLines: number) =>
    cardNameRows(heightPx, { compact, narrow: isNarrow, handles, extraLines });
  /** Too short for even one row under the time (compressed lens hours): time and names share one line. */
  const micro = heightPx < 30 || rowsFor(false, 0) < 1;
  // Handle chips are taller than names: only where every chip gets a whole row (two share one below 64px).
  const handleRows = count === 2 && heightPx < 64 ? 1 : count;
  const showCardHandles =
    hasHandleRenderer &&
    !micro &&
    hiddenCount === 0 &&
    ((!compact && !isDense && (count <= 2 || heightPx >= 68)) || (count === 1 && laneCount <= 2 && heightPx >= 38)) &&
    rowsFor(true, 0) >= handleRows;
  // "+N more" keeps its own line when one fits; otherwise it ends the single name row.
  const moreOwnLine = !micro && hiddenCount > 0 && !event.calendarKind && rowsFor(showCardHandles, 1) >= 1;
  /** Whole name rows the roster may use; the rest of a long roster waits in the hover bubble. */
  const nameRows = micro ? 1 : Math.max(1, rowsFor(showCardHandles, moreOwnLine ? 1 : 0));
  const oneLine = !micro && nameRows === 1;
  // The note only where the whole roster and the note both fit (each name could take its own row).
  const showNote = !compact && hiddenCount === 0 && Boolean(event.note) && rowsFor(showCardHandles, 1) >= (showCardHandles ? handleRows : visibleCount);
  // Appointment type and title stack on two rows in narrow lanes only when both rows fit.
  const stackKind = Boolean(event.calendarKind) && isNarrow && heightPx >= 60 && nameRows >= 2;
  const clipped = count > 1 && nameRows < visibleCount;
  const canHoverExpand =
    isNarrow || hiddenCount > 0 || clipped || (Boolean(event.note) && !showNote) || (hasHandleRenderer && !showCardHandles && count > 0);
  return {
    isNarrow,
    compact,
    micro,
    visibleCount,
    hiddenCount,
    showCardHandles,
    nameRows,
    oneLine,
    moreOwnLine,
    showNote,
    stackKind,
    canHoverExpand: canHoverExpand || micro,
  };
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** CSS box for the bubble's current phase. One edge per axis stays pinned while the size changes. */
function hoverBoxStyle({ phase, card, growth }: Pick<HoverCardState, 'phase' | 'card' | 'growth'>) {
  if (!growth) {
    return { top: `${card.top}px`, right: 'auto', bottom: 'auto', left: `${card.left}px`, width: `${card.width}px`, height: `${card.height}px` };
  }
  const open = phase === 'open';
  const { vertical, horizontal } = growth;
  const y = `${open ? vertical.open : vertical.rest}px`;
  const x = `${open ? horizontal.open : horizontal.rest}px`;
  return {
    top: vertical.edge === 'start' ? y : 'auto',
    right: horizontal.edge === 'end' ? x : 'auto',
    bottom: vertical.edge === 'end' ? y : 'auto',
    left: horizontal.edge === 'start' ? x : 'auto',
    width: `${open ? growth.width : card.width}px`,
    height: `${open ? growth.height : card.height}px`,
  };
}

/**
 * Set the resting offsets that lay each bubble part over its twin on the calendar card, so the
 * time and names glide from where they already are instead of being swapped. Run while the bubble
 * is at rest and before its offsets are set. `--clip` hides whatever the card was not showing.
 */
function alignHoverPartsToCard(bubble: HTMLElement, cardEl: HTMLElement, card: HoverRect) {
  const origin = bubble.getBoundingClientRect();
  const align = (part: HTMLElement | null, twin: Element | null, opts: { anchor?: Element | null; clip?: boolean } = {}) => {
    if (!part || !twin) return;
    const from = twin.getBoundingClientRect();
    const to = (opts.anchor ?? part).getBoundingClientRect();
    const scale = opts.anchor
      ? 1
      : parseFloat(getComputedStyle(twin).fontSize) / parseFloat(getComputedStyle(part).fontSize) || 1;
    const dx = from.left - card.left - (to.left - origin.left);
    const dy = from.top + from.height / 2 - card.top - (to.top + to.height / 2 - origin.top);
    part.style.setProperty('--dx', `${dx}px`);
    part.style.setProperty('--dy', `${dy}px`);
    part.style.setProperty('--ds', `${scale}`);
    if (opts.clip !== false) part.style.setProperty('--clip', `calc(100% - ${from.width / scale}px)`);
  };
  const badge = bubble.querySelector<HTMLElement>('.swg-status-badge');
  const badgeAnchor = badge?.querySelector('svg') ?? null;
  const twinNames = cardEl.querySelectorAll('.swg-event-person-name');
  const names = [...bubble.querySelectorAll<HTMLElement>('.swg-event-person-name')];

  align(bubble.querySelector<HTMLElement>('.swg-event-time'), cardEl.querySelector('.swg-event-time'));
  align(badge, cardEl.querySelector('.swg-status-badge svg'), { anchor: badgeAnchor, clip: false });
  names.forEach((name, i) => align(name, twinNames[i] ?? null));
  for (const marker of ['.swg-person-dot', '.swg-card-handle', '.swg-session-drag-trigger > svg']) {
    const twins = cardEl.querySelectorAll(marker);
    bubble.querySelectorAll<HTMLElement>(marker).forEach((el, i) => align(el, twins[i] ?? null, { anchor: el, clip: false }));
  }
  align(bubble.querySelector<HTMLElement>('.swg-hover-note'), cardEl.querySelector('.swg-event-note'));
  align(bubble.querySelector<HTMLElement>('.swg-hover-more'), cardEl.querySelector('.swg-event-more'), { clip: false });
}

function shouldDefaultCollapseUntimed(totalUntimedCount: number, maxUntimedInDay: number): boolean {
  return maxUntimedInDay >= 2 || totalUntimedCount >= 4;
}

interface TimedEventCardProps {
  followed?: boolean;
  placement: TimedEventPlacement;
  isSelected: boolean;
  isHoverExpanded: boolean;
  dropTone?: 'join' | 'warn' | 'blocked' | null;
  renderCardParticipantHandle?: (event: SessionWeekEvent, participant: SessionWeekParticipant) => ReactNode;
  getSessionDragTriggerProps?: (event: SessionWeekEvent) => SessionWeekEventDragTriggerProps | null | undefined;
  onSelect: (event: SessionWeekEvent, triggerEl: HTMLButtonElement, isKeyboard: boolean) => void;
  onHoverStart: (placement: TimedEventPlacement, triggerEl: HTMLButtonElement) => void;
  onHoverEnd: (eventId: string) => void;
  onHoverCancel: () => void;
}

const TimedEventCard = memo(function TimedEventCard({
  placement,
  followed,
  isSelected,
  isHoverExpanded,
  dropTone,
  renderCardParticipantHandle,
  getSessionDragTriggerProps,
  onSelect,
  onHoverStart,
  onHoverEnd,
  onHoverCancel,
}: TimedEventCardProps) {
  const { event, topPx, heightPx, laneIndex, laneCount, laneSpan, isDense } = placement;
  const tone = resolveStatusTone(event);
  const { isNarrow, compact, micro, visibleCount, hiddenCount, showCardHandles, nameRows, oneLine, moreOwnLine, showNote, stackKind, canHoverExpand } =
    cardDensity(placement, Boolean(renderCardParticipantHandle));
  const timeText = event.timeLabel || fmtClock(placement.startMin);
  const mixedTones = hasMixedParticipantTones(event.participants);
  const visibleParticipants = event.participants.slice(0, visibleCount);
  const sessionDragProps = getSessionDragTriggerProps?.(event) ?? null;
  const edge = eventEdge(event, tone);
  const logged = isLoggedEvent(event);
  const typeLabel = eventTypeLabel(event);
  // Solo/group words sit beside the time when there is room; appointments always show theirs below.
  const showTypeInline = !event.calendarKind && !compact;

  const style = {
    top: `${topPx}px`,
    height: `${heightPx}px`,
    left: `calc(${(laneIndex / laneCount) * 100}% + 2px)`,
    width: `calc(${(laneSpan / laneCount) * 100}% - 4px)`,
    // Floor for the unclipped keyboard-focus state, which grows the card to fit its content.
    '--swg-h': `${heightPx}px`,
  } as CSSProperties;

  const timeNode = (
    <>
      {logged && <CircleCheck className="swg-event-check" size={12} strokeWidth={2.4} aria-hidden="true" />}
      {event.calendarKind && compact && <CalendarKindIcon kind={event.calendarKind} size={11} />}
      <span className="swg-event-time">{timeText}</span>
    </>
  );

  return (
    <button
      type="button"
      className={`swg-event swg-tempo swg-edge-${edge} swg-tone-${tone}${compact ? ' is-compact' : ''}${micro ? ' is-micro' : ''}${oneLine ? ' is-one-line' : ''}${isNarrow ? ' is-narrow' : ''}${isSelected ? ' is-selected' : ''}${isHoverExpanded ? ' is-hover-source' : ''}${dropTone ? ` is-drop-${dropTone}` : ''}`}
      style={style}
      data-event-id={event.id}
      data-conflict={event.conflictReasons?.length ? true : undefined}
      data-followed={followed}
      data-start-min={placement.startMin}
      data-lane-count={laneCount}
      data-dense={isDense ? 'true' : 'false'}
      data-cramped={canHoverExpand ? 'true' : 'false'}
      data-calendar-kind={event.calendarKind}
      data-stack-kind={stackKind ? 'true' : undefined}
      data-can-drag-session={sessionDragProps ? 'true' : undefined}
      aria-label={eventAriaLabel(event)}
      aria-expanded={isSelected}
      aria-haspopup="dialog"
      onPointerDownCapture={onHoverCancel}
      onPointerDown={(e) => {
        // Touch keeps the card surface scrollable. Its time grip handles touch dragging.
        if (!sessionDragProps || e.pointerType === 'touch') return;
        if (e.target instanceof Element && e.target.closest('[data-drag-student-id], [data-session-drag-handle]')) return;
        sessionDragProps.onPointerDown?.(e);
      }}
      onPointerEnter={(e) => {
        if (canHoverExpand && e.pointerType !== 'touch') {
          onHoverStart(placement, e.currentTarget);
        }
      }}
      onPointerLeave={(e) => {
        if (canHoverExpand && e.pointerType !== 'touch') {
          onHoverEnd(event.id);
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(event, e.currentTarget, e.nativeEvent.isTrusted && e.detail === 0);
      }}
    >
      <TempoWave count={Math.max(1, event.participants.length)} heightPx={heightPx - 2} plain={logged || Boolean(event.calendarKind)} />
      <span className="swg-event-meta">
        {sessionDragProps ? (
          <span
            role="presentation"
            className="swg-session-drag-trigger"
            data-session-drag-handle="true"
            {...sessionDragProps}
          >
            {!isNarrow && <GripVertical size={11} strokeWidth={2.3} aria-hidden="true" />}
            {timeNode}
          </span>
        ) : (
          <span className="swg-event-when">{timeNode}</span>
        )}
        {showTypeInline && (
          <span className="swg-event-type" aria-hidden="true">
            {typeLabel}
          </span>
        )}
        <span
          className={`swg-status-badge swg-status-${tone}${isNarrow || micro ? ' is-icon-only' : ''}`}
          title={event.statusLabel}
          aria-label={isNarrow || micro ? event.statusLabel : undefined}
        >
          <StatusIcon tone={tone} kind={event.kind} isDraft={event.isDraft} />
          <span className={isNarrow || micro ? 'swg-sr-only' : undefined}>{event.statusLabel}</span>
        </span>
      </span>

      {event.calendarKind ? (
        <span className="swg-event-person swg-event-kind">
          {!compact && <CalendarKindIcon kind={event.calendarKind} />}
          <span className="swg-event-kind-label">{typeLabel}</span>
          <span className="swg-event-person-name">{deriveEventTitle(event)}</span>
        </span>
      ) : visibleParticipants.length > 0 ? (
        <ul
          className={`swg-event-roster${showCardHandles ? ' has-handles' : ''}${showCardHandles && visibleParticipants.length === 2 && heightPx < 64 ? ' is-single-row' : ''}${micro || oneLine ? '' : ' is-clamped'}`}
          // Whole rows only: a roster that wraps further stops at the last row that fits.
          style={micro || oneLine ? undefined : ({ '--swg-name-rows': nameRows } as CSSProperties)}
        >
          {visibleParticipants.map((p, idx) => {
            const handle = showCardHandles ? renderCardParticipantHandle?.(event, p) : null;
            return (
              <li key={p.id} className={`swg-event-person${handle ? ' has-handle' : ''}`}>
                {handle}
                {mixedTones && (
                  <span className={`swg-person-dot is-${p.status.tone}`} aria-hidden="true" />
                )}
                <span className="swg-event-person-name">
                  {event.participants.length > 1 ? p.shortName || p.name : p.name}
                  {!handle && idx < visibleParticipants.length - 1 ? ',' : ''}
                </span>
              </li>
            );
          })}
          {hiddenCount > 0 && !moreOwnLine && !micro && (
            <li className="swg-event-more" aria-hidden="true">
              <Users size={11} strokeWidth={2.3} aria-hidden="true" />
              <span>+{hiddenCount}</span>
            </li>
          )}
        </ul>
      ) : (
        <span className="swg-event-person">
          <span className="swg-event-person-name">{deriveEventTitle(event)}</span>
        </span>
      )}

      {hiddenCount > 0 && !event.calendarKind && (moreOwnLine || micro) && (
        <span className="swg-event-more">
          <Users size={11} strokeWidth={2.3} aria-hidden="true" />
          <span>{micro ? `+${hiddenCount}` : `+${hiddenCount} more (${event.participants.length})`}</span>
        </span>
      )}

      {showNote && <span className="swg-event-note">{event.note}</span>}
    </button>
  );
});

export function SessionWeekGrid({
  days,
  dateLane,
  calendarHeader,
  followStudent,
  events,
  schoolStartMin = DEFAULT_SCHOOL_DAY.start,
  schoolEndMin = DEFAULT_SCHOOL_DAY.end,
  nowMin = null,
  slotMinutes = SLOT_MIN,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
  maxHeight,
  untimedLabel = 'No time',
  ariaLabel = 'Weekly sessions timeline',
  emptyState,
  selectedEventId,
  onSelectedEventChange,
  onOpenEvent,
  onSelectSlot,
  onSelectDay,
  renderEventActions,
  renderAdditionalEventActions,
  peek,
  renderParticipantActions,
  renderCardParticipantHandle,
  renderDayOverlay,
  isDragging = false,
  dropTargetEventId = null,
  dropTargetTone = null,
  shouldIgnoreClick,
  scrollRef,
  untimedExpanded,
  onUntimedExpandedChange,
  getSessionDragTriggerProps,
  lensStartMin = null,
  onLensStartChange,
}: SessionWeekGridProps) {
  const detailTitleId = useId();
  const lensStatusId = useId();
  const untimedTrayId = useId();
  const isControlled = selectedEventId !== undefined;
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const activeEventId = isControlled ? selectedEventId : internalSelectedId;

  const internalScrollRef = useRef<HTMLDivElement | null>(null);
  const setScrollNode = useCallback(
    (node: HTMLDivElement | null) => {
      internalScrollRef.current = node;
      if (scrollRef) {
        (scrollRef as { current: HTMLDivElement | null }).current = node;
      }
    },
    [scrollRef],
  );

  const detailRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const hoverCardRef = useRef<HTMLDivElement | null>(null);
  const hoverTriggerElRef = useRef<HTMLButtonElement | null>(null);
  const hoverIntentRef = useRef<{ timer: number; eventId: string; triggerEl: HTMLButtonElement } | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const hoverExitTimerRef = useRef<number | null>(null);
  const hoverKeyRef = useRef(0);
  /** Event whose bubble was dismissed with Escape. It stays closed until the pointer leaves its card. */
  const hoverDismissedIdRef = useRef<string | null>(null);
  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;

  const [popoverPos, setPopoverPos] = useState<PopoverPosition | null>(null);
  const [hoverCard, setHoverCard] = useState<HoverCardState | null>(null);
  const hoverStateRef = useRef(hoverCard);
  hoverStateRef.current = hoverCard;
  const activeEventIdRef = useRef(activeEventId);
  activeEventIdRef.current = activeEventId;
  const [dragPinnedHoverId, setDragPinnedHoverId] = useState<string | null>(null);
  const dragPinnedHoverIdRef = useRef<string | null>(null);
  dragPinnedHoverIdRef.current = dragPinnedHoverId;
  const [untimedOverride, setUntimedOverride] = useState<boolean | null>(null);

  // Freeze the lens for the length of a drag: drop slots, overlays and the pointer must agree
  // on one transform from pickup to release, even if the caller moves the lens meanwhile.
  const requestedLens = typeof lensStartMin === 'number' && Number.isFinite(lensStartMin) ? lensStartMin : null;
  const frozenLensRef = useRef<{ value: number | null } | null>(null);
  if (!isDragging) frozenLensRef.current = null;
  else if (!frozenLensRef.current) frozenLensRef.current = { value: requestedLens };
  const effectiveLens = frozenLensRef.current ? frozenLensRef.current.value : requestedLens;

  const layout = useMemo(
    () =>
      computeWeekGridLayout({
        days,
        events,
        schoolStartMin,
        schoolEndMin,
        hourHeightPx,
        minEventHeightPx: DEFAULT_MIN_EVENT_HEIGHT_PX,
        defaultDurationMin: DEFAULT_EVENT_DURATION_MIN,
        lensStartMin: effectiveLens,
      }),
    [days, events, schoolStartMin, schoolEndMin, hourHeightPx, effectiveLens],
  );
  const { scale } = layout;
  const scaleKey = `${scale.startMin}:${scale.endMin}:${scale.hourHeightPx}:${scale.lensStartMin ?? 'full'}`;

  const { eventsById, timedPlacementsById, untimedEventIds } = useMemo(() => {
    const byId = new Map<string, SessionWeekEvent>();
    const timedMap = new Map<string, TimedEventPlacement>();
    const untimedSet = new Set<string>();
    for (const day of days) {
      const col = layout.days[day.iso];
      if (!col) continue;
      for (const p of col.timed) {
        byId.set(p.event.id, p.event);
        timedMap.set(p.event.id, p);
      }
      for (const u of col.untimed) {
        byId.set(u.id, u);
        untimedSet.add(u.id);
      }
    }
    return { eventsById: byId, timedPlacementsById: timedMap, untimedEventIds: untimedSet };
  }, [days, layout]);

  const activeEvent = activeEventId ? (eventsById.get(activeEventId) ?? null) : null;

  const isUntimedControlled = untimedExpanded !== undefined;
  const defaultUntimedExpanded = !shouldDefaultCollapseUntimed(layout.totalUntimedCount, layout.maxUntimedInDay);
  const isSelectedEventUntimed = Boolean(activeEventId && untimedEventIds.has(activeEventId));
  const baseUntimedExpanded = isUntimedControlled
    ? Boolean(untimedExpanded)
    : (untimedOverride ?? defaultUntimedExpanded);
  const effectiveUntimedExpanded = baseUntimedExpanded || isSelectedEventUntimed;

  useEffect(() => {
    if (!isSelectedEventUntimed || baseUntimedExpanded) return;
    if (!isUntimedControlled) setUntimedOverride(true);
    onUntimedExpandedChange?.(true);
  }, [isSelectedEventUntimed, baseUntimedExpanded, isUntimedControlled, onUntimedExpandedChange]);

  const setUntimedExpandedState = useCallback(
    (next: boolean) => {
      if (!isUntimedControlled) setUntimedOverride(next);
      onUntimedExpandedChange?.(next);
    },
    [isUntimedControlled, onUntimedExpandedChange],
  );

  const cancelHoverClose = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const cancelHoverIntent = useCallback(() => {
    if (hoverIntentRef.current) window.clearTimeout(hoverIntentRef.current.timer);
    hoverIntentRef.current = null;
  }, []);

  const cancelHoverExit = useCallback(() => {
    if (hoverExitTimerRef.current !== null) window.clearTimeout(hoverExitTimerRef.current);
    hoverExitTimerRef.current = null;
  }, []);

  /** Remove the bubble at once, for when the card under it has moved (scroll, resize) or a drag ended. */
  const clearHoverCard = useCallback(() => {
    cancelHoverClose();
    cancelHoverExit();
    setHoverCard(null);
  }, [cancelHoverClose, cancelHoverExit]);

  /** Shrink the bubble back onto its card, then remove it. */
  const closeHoverCard = useCallback(() => {
    cancelHoverClose();
    if (!hoverStateRef.current || hoverExitTimerRef.current !== null) return;
    if (prefersReducedMotion()) {
      clearHoverCard();
      return;
    }
    setHoverCard((prev) => prev && { ...prev, phase: 'closing' });
    hoverExitTimerRef.current = window.setTimeout(clearHoverCard, HOVER_EXIT_MS);
  }, [cancelHoverClose, clearHoverCard]);

  const openHoverCard = useCallback(
    (eventId: string, triggerEl: HTMLButtonElement) => {
      if (isDraggingRef.current || activeEventIdRef.current === eventId || !triggerEl.isConnected) return;
      const scrollEl = internalScrollRef.current;
      if (!scrollEl) return;
      const clip = scrollEl.getBoundingClientRect();
      const headBottom = scrollEl.querySelector('.swg-head')?.getBoundingClientRect().bottom ?? clip.top;
      const card = visibleCardRect(triggerEl.getBoundingClientRect(), {
        top: Math.max(0, headBottom),
        left: clip.left,
        right: clip.left + scrollEl.clientWidth,
        bottom: Math.min(clip.bottom, document.documentElement.clientHeight),
      });
      if (!card) return;
      cancelHoverClose();
      cancelHoverExit();
      hoverTriggerElRef.current = triggerEl;
      hoverKeyRef.current += 1;
      setHoverCard({ key: hoverKeyRef.current, eventId, phase: 'rest', card, growth: null });
    },
    [cancelHoverClose, cancelHoverExit],
  );

  const scheduleHoverIntent = useCallback(
    (eventId: string, triggerEl: HTMLButtonElement) => {
      cancelHoverIntent();
      const timer = window.setTimeout(() => {
        hoverIntentRef.current = null;
        openHoverCard(eventId, triggerEl);
      }, HOVER_INTENT_MS);
      hoverIntentRef.current = { timer, eventId, triggerEl };
    },
    [cancelHoverIntent, openHoverCard],
  );

  const handleHoverStart = useCallback(
    (placement: TimedEventPlacement, triggerEl: HTMLButtonElement) => {
      const eventId = placement.event.id;
      if (isDraggingRef.current || dragPinnedHoverIdRef.current || activeEventIdRef.current === eventId) return;
      if (hoverDismissedIdRef.current === eventId) return;
      hoverDismissedIdRef.current = null;
      // Reaching a card means the pointer has already left any open bubble.
      closeHoverCard();
      scheduleHoverIntent(eventId, triggerEl);
    },
    [closeHoverCard, scheduleHoverIntent],
  );

  const handleHoverEnd = useCallback(
    (eventId: string) => {
      if (isDraggingRef.current || dragPinnedHoverIdRef.current === eventId) return;
      if (hoverStateRef.current?.eventId !== eventId) return;
      cancelHoverClose();
      hoverCloseTimerRef.current = window.setTimeout(() => {
        hoverCloseTimerRef.current = null;
        if (isDraggingRef.current || dragPinnedHoverIdRef.current === eventId) return;
        if (hoverStateRef.current?.eventId === eventId) closeHoverCard();
      }, HOVER_LEAVE_MS);
    },
    [cancelHoverClose, closeHoverCard],
  );

  const handleCardLeave = useCallback(
    (eventId: string) => {
      if (hoverDismissedIdRef.current === eventId) hoverDismissedIdRef.current = null;
      if (hoverIntentRef.current?.eventId === eventId) cancelHoverIntent();
      handleHoverEnd(eventId);
    },
    [cancelHoverIntent, handleHoverEnd],
  );

  useEffect(
    () => () => {
      cancelHoverIntent();
      cancelHoverClose();
      cancelHoverExit();
    },
    [cancelHoverIntent, cancelHoverClose, cancelHoverExit],
  );

  // Keep hover card open while a drag originating from it is active; clear once drag ends.
  const prevIsDraggingRef = useRef(isDragging);
  useEffect(() => {
    const wasDragging = prevIsDraggingRef.current;
    prevIsDraggingRef.current = isDragging;
    if (isDragging && !wasDragging) {
      cancelHoverIntent();
      if (!dragPinnedHoverIdRef.current) clearHoverCard();
    }
    if (wasDragging && !isDragging && dragPinnedHoverIdRef.current) {
      setDragPinnedHoverId(null);
      clearHoverCard();
    }
  }, [isDragging, cancelHoverIntent, clearHoverCard]);

  // Dismiss hover card if its event opens in details or is no longer present (unless pinned by an active drag).
  const liveHoverPlacement = hoverCard ? (timedPlacementsById.get(hoverCard.eventId) ?? null) : null;
  const hoverCardEventId = hoverCard?.eventId ?? null;
  useEffect(() => {
    if (!hoverCardEventId) return;
    if (activeEventId === hoverCardEventId && !isDraggingRef.current && !dragPinnedHoverIdRef.current) {
      closeHoverCard();
    } else if (!liveHoverPlacement && !isDraggingRef.current && !dragPinnedHoverIdRef.current) {
      clearHoverCard();
    }
  }, [hoverCardEventId, activeEventId, liveHoverPlacement, clearHoverCard, closeHoverCard]);

  // Measure the bubble while it rests on its card, then open it in the same frame so the first
  // thing painted is the card itself. Measures again if the event changes while it is open.
  const hoverPhase = hoverCard?.phase ?? null;
  const hoverKey = hoverCard?.key ?? null;
  const liveHoverEvent = liveHoverPlacement?.event ?? null;
  useLayoutEffect(() => {
    const bubble = hoverCardRef.current;
    const inner = bubble?.querySelector<HTMLElement>('.swg-hover-inner');
    const state = hoverStateRef.current;
    if (!bubble || !inner || !state || !liveHoverEvent || state.phase === 'closing') return;
    if (state.phase === 'rest' && hoverTriggerElRef.current) {
      alignHoverPartsToCard(bubble, hoverTriggerElRef.current, state.card);
    }
    const viewport = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
    const grid = internalScrollRef.current?.getBoundingClientRect();
    const growth = computeHoverGrowth(
      state.card,
      { width: inner.offsetWidth + 2, height: inner.offsetHeight + 2 },
      {
        top: HOVER_MARGIN,
        bottom: viewport.height - HOVER_MARGIN,
        left: Math.max(HOVER_MARGIN, grid?.left ?? 0),
        right: Math.min(viewport.width - HOVER_MARGIN, grid?.right ?? viewport.width),
      },
      viewport,
    );
    if (state.phase === 'rest') {
      // Pin the edges that stay put and flush, so the transition starts exactly on the card.
      Object.assign(bubble.style, hoverBoxStyle({ ...state, growth }));
      bubble.getBoundingClientRect();
    }
    setHoverCard((cur) => (cur && cur.phase !== 'closing' ? { ...cur, phase: 'open', growth } : cur));
  }, [hoverKey, hoverPhase, liveHoverEvent]);

  // The bubble is fixed to the viewport, so any scroll or resize under it drops it at once.
  // A card still waiting to open starts its wait again.
  useEffect(() => {
    const onCardsMoved = (e: Event) => {
      if (e.target instanceof Node && hoverCardRef.current?.contains(e.target)) return;
      const pending = hoverIntentRef.current;
      if (pending) scheduleHoverIntent(pending.eventId, pending.triggerEl);
      if (!hoverStateRef.current || isDraggingRef.current || dragPinnedHoverIdRef.current) return;
      clearHoverCard();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isDraggingRef.current || dragPinnedHoverIdRef.current || activeEventIdRef.current) return;
      const dismissedId = hoverIntentRef.current?.eventId ?? hoverStateRef.current?.eventId;
      if (!dismissedId) return;
      cancelHoverIntent();
      hoverDismissedIdRef.current = dismissedId;
      closeHoverCard();
    };
    document.addEventListener('scroll', onCardsMoved, { capture: true, passive: true });
    window.addEventListener('resize', onCardsMoved);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('scroll', onCardsMoved, { capture: true });
      window.removeEventListener('resize', onCardsMoved);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [cancelHoverIntent, clearHoverCard, closeHoverCard, scheduleHoverIntent]);

  const pinHoverCardForPointerDrag = useCallback((eventId: string) => {
    cancelHoverClose();
    cancelHoverIntent();
    dragPinnedHoverIdRef.current = eventId;
    setDragPinnedHoverId(eventId);
    const onEnd = () => {
      window.removeEventListener('pointerup', onEnd, true);
      window.removeEventListener('pointercancel', onEnd, true);
      queueMicrotask(() => {
        if (!isDraggingRef.current) {
          dragPinnedHoverIdRef.current = null;
          setDragPinnedHoverId((cur) => (cur === eventId ? null : cur));
          // Released after slipping off the edge: the leave was ignored while pressed.
          if (!hoverCardRef.current?.matches(':hover')) handleHoverEnd(eventId);
        }
      });
    };
    window.addEventListener('pointerup', onEnd, true);
    window.addEventListener('pointercancel', onEnd, true);
  }, [cancelHoverClose, cancelHoverIntent, handleHoverEnd]);

  const setActiveEventId = useCallback(
    (nextId: string | null) => {
      if (!isControlled) setInternalSelectedId(nextId);
      onSelectedEventChange?.(nextId);
    },
    [isControlled, onSelectedEventChange],
  );

  const closeDetail = useCallback(
    (restoreFocus: boolean) => {
      setActiveEventId(null);
      setPopoverPos(null);
      if (restoreFocus) {
        const trigger = triggerRef.current;
        if (trigger && trigger.isConnected) {
          queueMicrotask(() => trigger.focus());
        }
      }
    },
    [setActiveEventId],
  );

  const handleSelectEvent = useCallback(
    (event: SessionWeekEvent, triggerEl: HTMLButtonElement, isKeyboard = false) => {
      if (isDraggingRef.current || (!isKeyboard && shouldIgnoreClick?.())) return;
      cancelHoverIntent();
      if (activeEventId === event.id) {
        closeDetail(true);
        return;
      }
      triggerRef.current = triggerEl;
      if (typeof window !== 'undefined') {
        setPopoverPos(computePopoverPosition(triggerEl.getBoundingClientRect()));
      }
      setActiveEventId(event.id);
    },
    [activeEventId, cancelHoverIntent, closeDetail, setActiveEventId, shouldIgnoreClick],
  );

  // Re-clamp popover position using its actual rendered dimensions so dense 6+ student panels never overflow 640px height.
  useLayoutEffect(() => {
    if (!activeEvent || !detailRef.current || !triggerRef.current || typeof window === 'undefined') return;
    const detailRect = detailRef.current.getBoundingClientRect();
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const next = computePopoverPosition(triggerRect, detailRect.width || 340, detailRect.height || 360);
    setPopoverPos((prev) => (prev && prev.top === next.top && prev.left === next.left ? prev : next));
  }, [activeEvent, scaleKey]);

  // A lens change moves every card: drop a hover bubble measured against the old layout.
  const lastScaleKeyRef = useRef(scaleKey);
  useEffect(() => {
    if (lastScaleKeyRef.current === scaleKey) return;
    lastScaleKeyRef.current = scaleKey;
    if (!dragPinnedHoverIdRef.current) {
      cancelHoverIntent();
      clearHoverCard();
    }
  }, [scaleKey, cancelHoverIntent, clearHoverCard]);

  // Bring a newly chosen lens into view (never on first paint, so callers can restore scroll).
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const lastLensRef = useRef(scale.lensStartMin);
  useEffect(() => {
    if (lastLensRef.current === scale.lensStartMin) return;
    lastLensRef.current = scale.lensStartMin;
    const scrollEl = internalScrollRef.current;
    const bodyEl = bodyRef.current;
    if (scale.lensStartMin === null || scale.lensEndMin === null || !scrollEl || !bodyEl) return;
    const headH = scrollEl.querySelector<HTMLElement>('.swg-head')?.offsetHeight ?? 0;
    const bandTop = bodyEl.offsetTop + minuteToOffsetPx(scale, scale.lensStartMin);
    const bandBottom = bodyEl.offsetTop + minuteToOffsetPx(scale, scale.lensEndMin);
    const viewTop = scrollEl.scrollTop + headH;
    const viewBottom = scrollEl.scrollTop + scrollEl.clientHeight;
    if (bandTop >= viewTop && bandBottom <= viewBottom) return;
    const top = Math.max(0, bandTop - headH - 12);
    if (typeof scrollEl.scrollTo === 'function') {
      scrollEl.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } else {
      scrollEl.scrollTop = top;
    }
  }, [scale]);

  // Move focus into the named details dialog on open, and handle Escape / outside click.
  const openDetailId = activeEvent?.id ?? null;
  useEffect(() => {
    if (!openDetailId) return;
    detailRef.current?.scrollTo(0, 0);
    if (!detailRef.current?.contains(document.activeElement) && !document.querySelector('dialog[open]')) {
      detailRef.current?.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isDraggingRef.current || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        e.stopPropagation();
        closeDetail(true);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (isDraggingRef.current || document.querySelector('dialog[open]')) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (detailRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      closeDetail(false);
    };

    const onResize = () => {
      if (triggerRef.current && triggerRef.current.isConnected) {
        const dRect = detailRef.current?.getBoundingClientRect();
        setPopoverPos(
          computePopoverPosition(
            triggerRef.current.getBoundingClientRect(),
            dRect?.width || 340,
            dRect?.height || 360,
          ),
        );
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, [openDetailId, closeDetail]);

  const handleColumnClick = useCallback(
    (iso: string, e: MouseEvent<HTMLDivElement>) => {
      if (!onSelectSlot) return;
      if (isDraggingRef.current || shouldIgnoreClick?.()) return;
      if ((e.target as HTMLElement).closest('button')) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const offsetY = e.clientY - rect.top;
      // Same inverse transform as drag drops, so a click lands on the slot drawn under it.
      const startMin = snapOffsetPxToSlot(scale, offsetY, slotMinutes, 'floor');
      onSelectSlot({ date: iso, startMin });
    },
    [onSelectSlot, shouldIgnoreClick, scale, slotMinutes],
  );

  const lensActive = scale.lensStartMin !== null && scale.lensEndMin !== null;
  const canChangeLens = Boolean(onLensStartChange);
  const lensRangeText = lensActive ? `${fmtClock(scale.lensStartMin!)}–${fmtClock(scale.lensEndMin!)}` : '';
  const railRef = useRef<HTMLDivElement | null>(null);
  const pendingRailFocusRef = useRef<number | null>(null);
  const [railFocusHour, setRailFocusHour] = useState<number | null>(null);
  const hourMarks = layout.range.hourMarks;
  // One tab stop on the rail: the lens's first hour, else the last hour focused, else the first.
  const lensFirstHour = lensActive ? Math.floor(scale.lensStartMin! / 60) * 60 : null;
  const railTabStop =
    lensFirstHour !== null && hourMarks.includes(lensFirstHour)
      ? lensFirstHour
      : railFocusHour !== null && hourMarks.includes(railFocusHour)
        ? railFocusHour
        : hourMarks[0];

  /** The lens a rail hour asks for: that hour first, nudged up so two hours always fit. */
  const lensStartForHour = useCallback(
    (hourMin: number) => clampWeekLensStart(hourMin, scale.startMin, scale.endMin) ?? scale.startMin,
    [scale.startMin, scale.endMin],
  );

  const requestLens = useCallback(
    (startMin: number, focusHour?: number) => {
      if (!onLensStartChange || isDraggingRef.current) return;
      if (typeof focusHour === 'number') pendingRailFocusRef.current = focusHour;
      onLensStartChange(startMin);
    },
    [onLensStartChange],
  );

  // Keep keyboard focus on the hour the arrow keys moved to once the rail re-renders.
  useEffect(() => {
    const hour = pendingRailFocusRef.current;
    if (hour === null) return;
    pendingRailFocusRef.current = null;
    railRef.current?.querySelector<HTMLButtonElement>(`[data-lens-hour="${hour}"]`)?.focus();
  });

  const focusRailHour = useCallback((hour: number) => {
    railRef.current?.querySelector<HTMLButtonElement>(`[data-lens-hour="${hour}"]`)?.focus();
  }, []);

  const handleRailKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLButtonElement>, hourMin: number) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      if (scale.lensStartMin !== null) {
        // With a lens, the arrow keys move the lens an hour at a time; focus follows its first hour.
        const current = scale.lensStartMin;
        const target =
          e.key === 'ArrowUp'
            ? lensStartForHour(current - 60)
            : e.key === 'ArrowDown'
              ? lensStartForHour(current + 60)
              : e.key === 'Home'
                ? lensStartForHour(scale.startMin)
                : lensStartForHour(scale.endMin);
        const focusHour = Math.floor(target / 60) * 60;
        if (target !== current) requestLens(target, focusHour);
        else focusRailHour(focusHour);
        return;
      }
      // Full week: the arrow keys move between hours; Enter or Space opens the lens there.
      const idx = hourMarks.indexOf(hourMin);
      const nextIdx =
        e.key === 'ArrowUp' ? Math.max(0, idx - 1)
          : e.key === 'ArrowDown' ? Math.min(hourMarks.length - 1, idx + 1)
            : e.key === 'Home' ? 0
              : hourMarks.length - 1;
      const next = hourMarks[nextIdx];
      if (next !== undefined) focusRailHour(next);
    },
    [scale.lensStartMin, scale.startMin, scale.endMin, lensStartForHour, requestLens, focusRailHour, hourMarks],
  );

  const scrollStyle: CSSProperties | undefined =
    maxHeight !== undefined
      ? ({ '--swg-max-height': typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight } as CSSProperties)
      : undefined;

  const activeDay = activeEvent ? days.find((d) => d.iso === activeEvent.date) : undefined;
  const activeTone = activeEvent ? resolveStatusTone(activeEvent) : 'neutral';
  const activeActions: readonly SessionWeekEventAction[] = useMemo(() => {
    if (!activeEvent) return [];
    if (activeEvent.actions && activeEvent.actions.length > 0) return activeEvent.actions;
    if (!onOpenEvent) return [];
    const fallback = defaultActionLabel(activeEvent);
    return [{ id: fallback.id, label: fallback.label, primary: true }];
  }, [activeEvent, onOpenEvent]);

  const nowOffsetPx =
    typeof nowMin === 'number' &&
    Number.isFinite(nowMin) &&
    nowMin >= layout.range.startMin &&
    nowMin <= layout.range.endMin
      ? minuteToOffsetPx(scale, nowMin)
      : null;

  // Hour, half-hour and (inside the lens) quarter-hour guides, all through the shared transform.
  const guideLines = useMemo(() => {
    const lines: { min: number; kind: 'hour' | 'half' | 'quarter' }[] = [];
    for (let m = scale.startMin; m < scale.endMin; m += 15) {
      const kind = m % 60 === 0 ? 'hour' : m % 30 === 0 ? 'half' : 'quarter';
      const inLens = scale.lensStartMin !== null && scale.lensEndMin !== null && m > scale.lensStartMin && m < scale.lensEndMin;
      if (kind === 'quarter' && !inLens) continue;
      lines.push({ min: m, kind });
    }
    return lines;
  }, [scale]);

  const lensTopPx = lensActive ? minuteToOffsetPx(scale, scale.lensStartMin!) : 0;
  const lensBottomPx = lensActive ? minuteToOffsetPx(scale, scale.lensEndMin!) : 0;

  return (
    <section className="swg" aria-label={ariaLabel}>
      <div ref={setScrollNode} className="swg-scroll" style={scrollStyle}>
        <div className="swg-head" role="row">
          <div className={`swg-corner${lensActive ? ' is-lens' : ''}`} role="columnheader">
            {lensActive ? (
              <span className="swg-corner-lens" title={`Lens ${lensRangeText}, expanded across all five days`}>
                <svg className="swg-lens-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" focusable="false">
                  <path d="M4 3h16M4 21h16" />
                  <rect x="2" y="7" width="20" height="10" rx="3" />
                </svg>
                <span>Lens</span>
              </span>
            ) : (
              <span>Time</span>
            )}
            <span id={lensStatusId} className="swg-sr-only" role="status" aria-live="polite">
              {lensActive ? `Lens ${lensRangeText} expanded across all five days. Other hours are compressed.` : ''}
            </span>
          </div>
          {days.map((day) => {
            const dow = deriveWeekdayLabel(day);
            const dateText = deriveDateLabel(day);
            const headClass = `swg-day-head${day.isToday ? ' is-today' : ''}${day.isSelected ? ' is-selected' : ''}${day.closure ? ' is-closed' : ''}`;
            const content = (
              <>
                {calendarHeader && <span className="tempo-date-number">{Number(day.iso.slice(-2))}</span>}
                <span className="swg-day-top">
                  <span className="swg-day-dow">{dow}</span>
                  {!calendarHeader && <span className="swg-day-date">{dateText}</span>}
                  {day.isToday && <span className="swg-today-pill">Today</span>}
                  {day.closure && (
                    <span className="swg-closed-pill" title={day.closure.note || day.closure.label}>
                      {day.closure.label}
                    </span>
                  )}
                </span>
                {day.summaryLabel && <span className="swg-day-summary">{day.summaryLabel}</span>}
              </>
            );

            return (
              <div key={day.iso} className={headClass} role="columnheader" data-day-iso={day.iso}>
                {onSelectDay ? (
                  <button
                    type="button"
                    className="swg-day-btn"
                    aria-label={day.fullDateLabel || `${dow} ${dateText}${day.isToday ? ', today' : ''}${day.closure ? `, ${day.closure.label}` : ''}`}
                    aria-pressed={Boolean(day.isSelected)}
                    aria-current={day.isToday ? 'date' : undefined}
                    onClick={() => onSelectDay(day.iso)}
                  >
                    {content}
                  </button>
                ) : (
                  <div className="swg-day-head-inner" aria-current={day.isToday ? 'date' : undefined}>
                    {content}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {dateLane}
        {layout.hasAnyUntimed && (
          <div
            className={`swg-untimed${effectiveUntimedExpanded ? ' is-expanded' : ' is-collapsed'}`}
            role="region"
            aria-label={untimedLabel}
            data-untimed-expanded={effectiveUntimedExpanded ? 'true' : 'false'}
          >
            <div className="swg-untimed-rail">
              <button
                type="button"
                className="swg-untimed-toggle"
                aria-expanded={effectiveUntimedExpanded}
                aria-controls={untimedTrayId}
                aria-label={`${effectiveUntimedExpanded ? 'Collapse' : 'Expand'} ${untimedLabel} (${layout.totalUntimedCount})`}
                onClick={() => setUntimedExpandedState(!effectiveUntimedExpanded)}
              >
                {effectiveUntimedExpanded ? (
                  <ChevronDown size={12} strokeWidth={2.5} aria-hidden="true" />
                ) : (
                  <ChevronRight size={12} strokeWidth={2.5} aria-hidden="true" />
                )}
                <span className="swg-untimed-toggle-label">{untimedLabel}</span>
                <span className="swg-untimed-total">{layout.totalUntimedCount}</span>
              </button>
            </div>
            <div id={untimedTrayId} className="swg-untimed-days">
              {days.map((day) => {
                const untimed = layout.days[day.iso]?.untimed ?? [];
                return (
                  <div
                    key={day.iso}
                    className={`swg-untimed-cell${day.isToday ? ' is-today' : ''}`}
                    data-untimed-day={day.iso}
                  >
                    {effectiveUntimedExpanded ? (
                      untimed.map((ev) => {
                        const tone = resolveStatusTone(ev);
                        const isSelected = activeEvent?.id === ev.id;
                        const label =
                          ev.participants.length > 2
                            ? `${ev.participants[0].shortName || ev.participants[0].name} +${ev.participants.length - 1}`
                            : ev.participants.length > 0
                              ? ev.participants.map((p) => p.shortName || p.name).join(', ')
                              : deriveEventTitle(ev);
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            className={`swg-untimed-chip swg-tone-${tone}${isSelected ? ' is-selected' : ''}`}
                            data-event-id={ev.id}
                            data-untimed="true"
                            aria-label={eventAriaLabel(ev)}
                            aria-expanded={isSelected}
                            aria-haspopup="dialog"
                            onClick={(e) => handleSelectEvent(ev, e.currentTarget, e.nativeEvent.isTrusted && e.detail === 0)}
                          >
                            <span className="swg-untimed-chip-head">
                              {ev.calendarKind && <CalendarKindIcon kind={ev.calendarKind} size={11} />}
                              <span className="swg-untimed-chip-who">{label}</span>
                              <span className={`swg-status-badge swg-status-${tone}`}>
                                <StatusIcon tone={tone} kind={ev.kind} isDraft={ev.isDraft} />
                                <span>{ev.statusLabel}</span>
                              </span>
                            </span>
                          </button>
                        );
                      })
                    ) : untimed.length > 0 ? (
                      <button
                        type="button"
                        className="swg-untimed-count-btn"
                        data-untimed-count-day={day.iso}
                        aria-label={`Show ${untimed.length} ${untimed.length === 1 ? 'session' : 'sessions'} with ${untimedLabel.toLowerCase()} on ${deriveWeekdayLabel(day)} ${deriveDateLabel(day)}`}
                        onClick={() => setUntimedExpandedState(true)}
                      >
                        <span className="swg-untimed-count-num">{untimed.length}</span>
                        <span className="swg-untimed-count-text">
                          {untimed.length === 1 ? 'session' : 'sessions'}
                        </span>
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <SessionWeekTimeScaleContext.Provider value={scale}>
        <div
          ref={bodyRef}
          className={`swg-body${lensActive ? ' is-lens' : ''}`}
          style={{ height: `${layout.range.totalHeightPx}px` }}
          {...weekTimeScaleDataAttributes(scale)}
        >
          <div
            ref={railRef}
            className={`swg-rail${canChangeLens ? ' is-interactive' : ''}`}
            aria-hidden={canChangeLens ? undefined : true}
            role={canChangeLens ? 'group' : undefined}
            aria-label={canChangeLens ? 'Week lens hours' : undefined}
            aria-describedby={canChangeLens ? lensStatusId : undefined}
          >
            {lensActive && (
              <div
                className="swg-rail-lens"
                style={{ top: `${lensTopPx}px`, height: `${lensBottomPx - lensTopPx}px` }}
                aria-hidden="true"
              />
            )}
            {layout.range.hourMarks.map((m, idx) => {
              const top = minuteToOffsetPx(scale, m);
              if (!canChangeLens) return <span key={m} className={`swg-hour-label${idx === 0 ? ' is-first' : ''}`} style={{ top: `${top}px` }}>{fmtClock(m)}</span>;
              const bottom = minuteToOffsetPx(scale, Math.min(scale.endMin, m + 60));
              const inLens = lensActive && m >= scale.lensStartMin! && m < scale.lensEndMin!;
              const target = lensStartForHour(m);
              const targetText = `${fmtClock(target)} to ${fmtClock(target + WEEK_LENS_DURATION_MIN)}`;
              return (
                <button
                  key={m}
                  type="button"
                  className={`swg-hour-btn${inLens ? ' is-active' : ''}`}
                  style={{ top: `${top}px`, height: `${bottom - top}px` }}
                  data-lens-hour={m}
                  aria-pressed={inLens}
                  aria-label={inLens ? `${fmtClock(m)}, in lens ${lensRangeText}` : `Expand ${targetText} across all five days`}
                  title={inLens ? `In lens ${lensRangeText}` : `Expand ${targetText} across all five days`}
                  tabIndex={m === railTabStop ? 0 : -1}
                  onFocus={() => setRailFocusHour(m)}
                  disabled={isDragging}
                  onClick={() => {
                    if (inLens && scale.lensStartMin === target) return;
                    requestLens(target);
                  }}
                  onKeyDown={(e) => handleRailKeyDown(e, m)}
                >
                  <span className={`swg-hour-label${idx === 0 ? ' is-first' : ''}`}>{fmtClock(m)}</span>
                  {inLens && m + 30 < scale.lensEndMin! && (
                    <span
                      className="swg-hour-sub"
                      style={{ top: `${minuteToOffsetPx(scale, m + 30) - top}px` }}
                      aria-hidden="true"
                    >
                      {fmtClock(m + 30)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {days.map((day) => {
            const col = layout.days[day.iso];
            const colClass = `swg-day-col${day.isToday ? ' is-today' : ''}${day.isSelected ? ' is-selected' : ''}${day.closure ? ' is-closed' : ''}${onSelectSlot ? ' is-slot-interactive' : ''}`;
            return (
              <div
                key={day.iso}
                className={colClass}
                data-day-col={day.iso}
                onClick={onSelectSlot ? (e) => handleColumnClick(day.iso, e) : undefined}
              >
                <div className="swg-grid-lines" aria-hidden="true">
                  {lensActive && (
                    <>
                      <div className="swg-compressed-zone" style={{ top: 0, height: `${lensTopPx}px` }} />
                      <div className="swg-lens-zone" style={{ top: `${lensTopPx}px`, height: `${lensBottomPx - lensTopPx}px` }} />
                      <div className="swg-compressed-zone" style={{ top: `${lensBottomPx}px`, bottom: 0 }} />
                    </>
                  )}
                  {guideLines.map(({ min, kind }) => (
                    <div
                      key={min}
                      className={kind === 'hour' ? 'swg-hour-line' : kind === 'half' ? 'swg-half-line' : 'swg-quarter-line'}
                      style={{ top: `${minuteToOffsetPx(scale, min)}px` }}
                    />
                  ))}
                  {lensActive && (
                    <>
                      <div className="swg-lens-edge" style={{ top: `${lensTopPx}px` }} />
                      <div className="swg-lens-edge" style={{ top: `${lensBottomPx}px` }} />
                    </>
                  )}
                </div>

                {day.closure && (
                  <div className="swg-closure-banner">
                    <CalendarOff size={13} strokeWidth={2.2} aria-hidden="true" />
                    <span>{day.closure.note ? `${day.closure.label} · ${day.closure.note}` : day.closure.label}</span>
                  </div>
                )}

                {day.isToday && nowOffsetPx !== null && (
                  <div className="swg-now-line" style={{ top: `${nowOffsetPx}px` }} aria-hidden="true" />
                )}

                {renderDayOverlay?.(day.iso, layout.range.startMin, hourHeightPx, scale)}

                {col?.timed.map((placement) => (
                  <TimedEventCard
                    key={placement.event.id}
                    placement={placement}
                    followed={followStudent && !isDragging
                      ? placement.event.participants.some(p => p.id === followStudent) : undefined}
                    isSelected={activeEvent?.id === placement.event.id}
                    isHoverExpanded={!isDragging && hoverCard?.phase !== 'closing' && hoverCard?.eventId === placement.event.id}
                    dropTone={dropTargetEventId === placement.event.id ? dropTargetTone : null}
                    renderCardParticipantHandle={renderCardParticipantHandle}
                    getSessionDragTriggerProps={getSessionDragTriggerProps}
                    onSelect={handleSelectEvent}
                    onHoverStart={handleHoverStart}
                    onHoverEnd={handleCardLeave}
                    onHoverCancel={cancelHoverIntent}
                  />
                ))}
              </div>
            );
          })}

          {!layout.hasAnyEvents && (
            <div className="swg-empty" role="status">
              <div className="swg-empty-card">
                <p className="swg-empty-title">
                  {emptyState?.title ?? 'No sessions scheduled this week'}
                </p>
                <p className="swg-empty-body">
                  {emptyState?.body ??
                    (onSelectSlot
                      ? 'Click any time slot on the grid to schedule a session, or log one directly.'
                      : 'Planned, logged, and in-progress sessions for this week will appear here.')}
                </p>
                {emptyState?.action && <div className="swg-empty-action">{emptyState.action}</div>}
              </div>
            </div>
          )}
        </div>
        </SessionWeekTimeScaleContext.Provider>
      </div>

      {hoverCard && liveHoverPlacement && (() => {
        const hoverEvent = liveHoverPlacement.event;
        const hoverTone = resolveStatusTone(hoverEvent);
        const hoverEdge = eventEdge(hoverEvent, hoverTone);
        const hoverLogged = isLoggedEvent(hoverEvent);
        const hoverMixed = hasMixedParticipantTones(hoverEvent.participants);
        const hoverSessionDragProps = getSessionDragTriggerProps?.(hoverEvent) ?? null;
        const density = cardDensity(liveHoverPlacement, Boolean(renderCardParticipantHandle));
        const innerMinWidth = Math.max(hoverCard.card.width, HOVER_MIN_WIDTH) - 2;
        const innerMaxWidth = Math.max(hoverCard.card.width, HOVER_MAX_WIDTH) - 2;
        const openDetailsFromHover = (isKeyboard: boolean) => {
          if (isDraggingRef.current || (!isKeyboard && shouldIgnoreClick?.())) return;
          const cardEl =
            hoverTriggerElRef.current?.isConnected && hoverTriggerElRef.current.dataset.eventId === hoverEvent.id
              ? hoverTriggerElRef.current
              : internalScrollRef.current?.querySelector<HTMLButtonElement>(
                  `button[data-event-id="${typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(hoverEvent.id) : hoverEvent.id.replace(/"/g, '\\"')}"]`,
                );
          closeHoverCard();
          if (cardEl) {
            handleSelectEvent(hoverEvent, cardEl, isKeyboard);
          } else {
            setActiveEventId(hoverEvent.id);
          }
        };

        return (
          <div
            key={hoverCard.key}
            ref={hoverCardRef}
            className={`swg-hover-card swg-tempo swg-edge-${hoverEdge} swg-tone-${hoverTone} is-${hoverCard.phase}${hoverCard.growth?.capped ? ' is-capped' : ''}${density.compact ? ' is-compact' : ''}${density.isNarrow ? ' is-narrow' : ''}${density.micro ? ' is-micro' : ''}${density.showCardHandles ? ' has-lead-handles' : ''}${isDragging ? ' is-drag-passthrough' : ''}`}
            style={hoverBoxStyle(hoverCard)}
            data-hover-event-id={hoverEvent.id}
            data-hover-phase={hoverCard.phase}
            onPointerEnter={cancelHoverClose}
            onPointerLeave={() => handleHoverEnd(hoverEvent.id)}
            onWheel={(e) => {
              // The bubble covers the grid but sits outside its scroller, so hand the wheel back.
              if (hoverCard.growth?.capped || isDraggingRef.current || dragPinnedHoverIdRef.current) return;
              clearHoverCard();
              internalScrollRef.current?.scrollBy({ top: e.deltaY });
            }}
            onPointerDownCapture={(e) => {
              if (e.target instanceof Element && e.target.closest('.swg-hover-open-btn')) return;
              pinHoverCardForPointerDrag(hoverEvent.id);
            }}
            onPointerDown={(e) => {
              // Like the card itself: press anywhere to drag the session, except for touch.
              if (!hoverSessionDragProps || e.pointerType === 'touch') return;
              if (
                e.target instanceof Element &&
                e.target.closest('[data-drag-student-id], [data-session-drag-handle], .swg-hover-open-btn')
              ) return;
              hoverSessionDragProps.onPointerDown?.(e);
            }}
            onClick={(e) => {
              e.stopPropagation();
              const target = e.target as HTMLElement | null;
              if (target?.closest('[data-drag-student-id], [data-session-drag-handle], .swg-hover-open-btn')) return;
              openDetailsFromHover(false);
            }}
          >
            <TempoWave
              count={Math.max(1, hoverEvent.participants.length)}
              heightPx={Math.max(hoverCard.card.height, liveHoverPlacement.heightPx) - 2}
              plain={hoverLogged || Boolean(hoverEvent.calendarKind)}
            />
            <div
              className="swg-hover-inner"
              style={{
                minWidth: `min(${innerMinWidth}px, calc(100vw - 22px))`,
                maxWidth: `min(${innerMaxWidth}px, calc(100vw - 22px))`,
              }}
            >
              <div className="swg-hover-meta">
                {hoverSessionDragProps ? (
                  <span
                    role="presentation"
                    className="swg-session-drag-trigger"
                    data-session-drag-handle="true"
                    {...hoverSessionDragProps}
                  >
                    <GripVertical className="swg-hover-part" size={11} strokeWidth={2.3} aria-hidden="true" />
                    {hoverLogged && <CircleCheck className="swg-event-check" size={12} strokeWidth={2.4} aria-hidden="true" />}
                    <span className="swg-event-time swg-hover-part">{formatEventTime(hoverEvent)}</span>
                  </span>
                ) : (
                  <span className="swg-event-when">
                    {hoverLogged && <CircleCheck className="swg-event-check" size={12} strokeWidth={2.4} aria-hidden="true" />}
                    <span className="swg-event-time swg-hover-part">{formatEventTime(hoverEvent)}</span>
                  </span>
                )}
                <span className="swg-event-type swg-hover-type">{eventTypeLabel(hoverEvent)}</span>
                <span className={`swg-status-badge swg-hover-part swg-status-${hoverTone}`}>
                  <StatusIcon tone={hoverTone} kind={hoverEvent.kind} isDraft={hoverEvent.isDraft} />
                  <span>{hoverEvent.statusLabel}</span>
                </span>
              </div>

              {hoverEvent.calendarKind ? (
                <span className="swg-event-person swg-event-kind">
                  <CalendarKindIcon kind={hoverEvent.calendarKind} />
                  <span className="swg-event-person-name swg-hover-part">{deriveEventTitle(hoverEvent)}</span>
                </span>
              ) : hoverEvent.participants.length > 0 ? (
                <ul className="swg-hover-roster">
                  {hoverEvent.participants.map((p, idx) => {
                    const handle = renderCardParticipantHandle?.(hoverEvent, p) ?? null;
                    return (
                      <li key={p.id} className={`swg-hover-person${handle ? ' has-handle' : ''}${idx >= density.visibleCount ? ' is-revealed' : ''}`}>
                        {handle}
                        {hoverMixed && (
                          <span className={`swg-person-dot swg-hover-part is-${p.status.tone}`} aria-hidden="true" />
                        )}
                        <span className="swg-event-person-name swg-hover-part">{p.name}</span>
                        {hoverMixed && (
                          <span className={`swg-hover-person-status is-${p.status.tone}`}>
                            {p.status.label}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <span className="swg-event-person">
                  <span className="swg-event-person-name swg-hover-part">{deriveEventTitle(hoverEvent)}</span>
                </span>
              )}

              {hoverEvent.note && (
                <p className={`swg-hover-note swg-hover-part${density.showNote ? '' : ' is-revealed'}`}>
                  {hoverEvent.note}
                </p>
              )}

              <div className="swg-hover-foot">
                <button
                  type="button"
                  className="swg-hover-open-btn"
                  // Keyboard users open Details from the calendar card itself.
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation();
                    openDetailsFromHover(e.nativeEvent.isTrusted && e.detail === 0);
                  }}
                >
                  Details
                </button>
              </div>

              {density.hiddenCount > 0 && (
                <span className="swg-event-more swg-hover-more" aria-hidden="true">
                  <Users size={11} strokeWidth={2.3} aria-hidden="true" />
                  <span>+{density.hiddenCount} more ({hoverEvent.participants.length})</span>
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {activeEvent && (
        <div
          ref={detailRef}
          onKeyDown={peek?.onKeyDown}
          className={`swg-detail${isDragging ? ' is-drag-passthrough' : ''}`}
          role="dialog"
          aria-modal="false"
          aria-labelledby={detailTitleId}
          tabIndex={-1}
          style={
            popoverPos
              ? { top: `${popoverPos.top}px`, left: `${popoverPos.left}px` }
              : { top: '80px', right: '24px' }
          }
          data-detail-event-id={activeEvent.id}
        >
          {peek?.navigation}
          <div className="swg-detail-head" aria-live="polite">
            <div className="swg-detail-titles">
              <h3 id={detailTitleId} className="swg-detail-title">
                {deriveEventTitle(activeEvent)}
              </h3>
              <p className="swg-detail-meta">
                <span>{activeDay ? `${deriveWeekdayLabel(activeDay)} ${deriveDateLabel(activeDay)}` : fmtDowMD(activeEvent.date)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatEventTime(activeEvent)}</span>
                <span aria-hidden="true">·</span>
                <span className="swg-detail-type">
                  {activeEvent.calendarKind && <CalendarKindIcon kind={activeEvent.calendarKind} />}
                  {eventTypeLabel(activeEvent)}
                </span>
                {activeEvent.settingLabel && activeEvent.settingLabel !== (activeEvent.participants.length > 1 ? 'Group' : 'Individual') && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeEvent.settingLabel}</span>
                  </>
                )}
              </p>
            </div>
            <div className="swg-detail-head-right">
              <span className={`swg-status-badge swg-status-${activeTone}`}>
                <StatusIcon tone={activeTone} kind={activeEvent.kind} isDraft={activeEvent.isDraft} />
                <span>{activeEvent.statusLabel}</span>
              </span>
              <button
                type="button"
                className="swg-detail-close"
                aria-label={activeEvent.calendarKind ? 'Close details' : 'Close session details'}
                onClick={() => closeDetail(true)}
              >
                <X size={16} strokeWidth={2.3} aria-hidden="true" />
              </button>
            </div>
          </div>

          {!!activeEvent.conflictReasons?.length && (
            <div className="tempo-reasons">
              <strong>Scheduling conflict</strong>
              <ul>{activeEvent.conflictReasons.map(line => <li key={line}>{line}</li>)}</ul>
            </div>
          )}
          {peek?.notes}
          {activeEvent.note && (
            <p className="swg-detail-note">{activeEvent.note}</p>
          )}

          {activeEvent.participants.length > 0 && (
            <>
              <p className="swg-detail-roster-head">
                <span>Students ({activeEvent.participants.length})</span>
              </p>
              <ul className="swg-detail-roster">
                {activeEvent.participants.map((p) => {
                  const participantActions = renderParticipantActions?.(activeEvent, p);
                  return (
                    <li key={p.id} className="swg-detail-student">
                      <div className="swg-detail-student-row">
                        <span className="swg-detail-student-main">
                          <span className="swg-detail-student-name">{p.name}</span>
                          {p.status.detail && (
                            <span className="swg-detail-student-detail">{p.status.detail}</span>
                          )}
                        </span>
                        <span className={`swg-status-badge swg-status-${p.status.tone}`}>
                          <StatusIcon tone={p.status.tone} />
                          <span>{p.status.label}</span>
                        </span>
                      </div>
                      {peek?.student(p.id)}
                      {participantActions && (
                        <div className="swg-detail-student-actions">{participantActions}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {(renderEventActions || renderAdditionalEventActions || activeActions.length > 0) && (
            <div className="swg-detail-actions">
              {renderEventActions
                ? renderEventActions(activeEvent)
                : activeActions.map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      className={`swg-detail-btn${action.primary ? ' is-primary' : ''}`}
                      disabled={action.disabled}
                      onClick={() => {
                        if (action.onSelect) {
                          action.onSelect();
                        } else {
                          onOpenEvent?.(activeEvent, action.id);
                        }
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
              {renderAdditionalEventActions?.(activeEvent)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
