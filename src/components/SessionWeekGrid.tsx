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
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AlertTriangle,
  CalendarOff,
  Check,
  Clock,
  FileEdit,
  Users,
  X,
} from 'lucide-react';
import { fmtDowMD, fmtMD, parseISO } from '../lib/dates';
import { DEFAULT_SCHOOL_DAY, SLOT_MIN, fmtClock, fmtRange } from '../lib/schedule';
import {
  DEFAULT_EVENT_DURATION_MIN,
  DEFAULT_HOUR_HEIGHT_PX,
  DEFAULT_MIN_EVENT_HEIGHT_PX,
  computeWeekGridLayout,
  minuteFromOffsetPx,
  type SessionWeekDay,
  type SessionWeekEvent,
  type SessionWeekEventAction,
  type SessionWeekEventKind,
  type SessionWeekParticipant,
  type SessionWeekStatusTone,
  type TimedEventPlacement,
} from '../lib/sessionWeekGridGeometry';
import './SessionWeekGrid.css';

export type {
  SessionWeekDay,
  SessionWeekDayClosure,
  SessionWeekEvent,
  SessionWeekEventAction,
  SessionWeekEventKind,
  SessionWeekParticipant,
  SessionWeekParticipantStatus,
  SessionWeekStatusTone,
  TimedEventPlacement,
} from '../lib/sessionWeekGridGeometry';

export interface SessionWeekSlotSelection {
  date: string;
  startMin: number;
}

export interface SessionWeekEmptyState {
  title: string;
  body?: string;
  action?: ReactNode;
}

export interface SessionWeekGridProps {
  /** Five Monday–Friday day descriptors for the displayed week. */
  days: readonly SessionWeekDay[];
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
  /** Optional per-participant action renderer inside the details roster (e.g. Move student button + drag handle). */
  renderParticipantActions?: (event: SessionWeekEvent, participant: SessionWeekParticipant) => ReactNode;
  /** Optional inline drag handle renderer for visible participants on uncrowded timed cards (must not render nested buttons). */
  renderCardParticipantHandle?: (event: SessionWeekEvent, participant: SessionWeekParticipant) => ReactNode;
  /** Optional overlay renderer inside each timed day column (e.g. snapped drag drop-slot highlight). */
  renderDayOverlay?: (dayIso: string, rangeStartMin: number, hourHeightPx: number) => ReactNode;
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
}

interface PopoverPosition {
  top: number;
  left: number;
}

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
  return [timeText, event.statusLabel, whoText, event.settingLabel].filter(Boolean).join(', ');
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

interface TimedEventCardProps {
  placement: TimedEventPlacement;
  isSelected: boolean;
  dropTone?: 'join' | 'warn' | 'blocked' | null;
  renderCardParticipantHandle?: (event: SessionWeekEvent, participant: SessionWeekParticipant) => ReactNode;
  onSelect: (event: SessionWeekEvent, triggerEl: HTMLButtonElement, isKeyboard: boolean) => void;
}

const TimedEventCard = memo(function TimedEventCard({
  placement,
  isSelected,
  dropTone,
  renderCardParticipantHandle,
  onSelect,
}: TimedEventCardProps) {
  const { event, topPx, heightPx, laneIndex, laneCount, laneSpan, isDense, inlineNameLimit } = placement;
  const tone = resolveStatusTone(event);
  const compact = laneCount > 1 || heightPx < 46;
  const timeText = event.timeLabel || fmtClock(placement.startMin);
  const mixedTones = hasMixedParticipantTones(event.participants);
  const visibleParticipants = event.participants.slice(0, inlineNameLimit);
  const hiddenCount = Math.max(0, event.participants.length - visibleParticipants.length);
  const showCardHandles =
    Boolean(renderCardParticipantHandle) &&
    !compact &&
    !isDense &&
    hiddenCount === 0 &&
    (event.participants.length <= 2 || heightPx >= 68);

  const style: CSSProperties = {
    top: `${topPx}px`,
    height: `${heightPx}px`,
    left: `calc(${(laneIndex / laneCount) * 100}% + 2px)`,
    width: `calc(${(laneSpan / laneCount) * 100}% - 4px)`,
  };

  return (
    <button
      type="button"
      className={`swg-event swg-tone-${tone}${compact ? ' is-compact' : ''}${isSelected ? ' is-selected' : ''}${dropTone ? ` is-drop-${dropTone}` : ''}`}
      style={style}
      data-event-id={event.id}
      data-start-min={placement.startMin}
      data-lane-count={laneCount}
      data-dense={isDense ? 'true' : 'false'}
      aria-label={eventAriaLabel(event)}
      aria-expanded={isSelected}
      aria-haspopup="dialog"
      onClick={(e) => {
        e.stopPropagation();
        onSelect(event, e.currentTarget, e.nativeEvent.isTrusted && e.detail === 0);
      }}
    >
      <span className="swg-event-meta">
        <span className="swg-event-time">{timeText}</span>
        <span className={`swg-status-badge swg-status-${tone}`}>
          <StatusIcon tone={tone} kind={event.kind} isDraft={event.isDraft} />
          <span>{event.statusLabel}</span>
        </span>
      </span>

      {visibleParticipants.length > 0 ? (
        <ul className={`swg-event-roster${showCardHandles ? ' has-handles' : ''}`}>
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
        </ul>
      ) : (
        <span className="swg-event-person">
          <span className="swg-event-person-name">{deriveEventTitle(event)}</span>
        </span>
      )}

      {hiddenCount > 0 && (
        <span className="swg-event-more">
          <Users size={11} strokeWidth={2.3} aria-hidden="true" />
          <span>+{hiddenCount} more ({event.participants.length})</span>
        </span>
      )}

      {!compact && hiddenCount === 0 && event.note && (
        <span className="swg-event-note">{event.note}</span>
      )}
    </button>
  );
});

export function SessionWeekGrid({
  days,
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
  renderParticipantActions,
  renderCardParticipantHandle,
  renderDayOverlay,
  isDragging = false,
  dropTargetEventId = null,
  dropTargetTone = null,
  shouldIgnoreClick,
  scrollRef,
}: SessionWeekGridProps) {
  const detailTitleId = useId();
  const isControlled = selectedEventId !== undefined;
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const activeEventId = isControlled ? selectedEventId : internalSelectedId;

  const detailRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;
  const [popoverPos, setPopoverPos] = useState<PopoverPosition | null>(null);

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
      }),
    [days, events, schoolStartMin, schoolEndMin, hourHeightPx],
  );

  const eventsById = useMemo(() => {
    const map = new Map<string, SessionWeekEvent>();
    for (const day of days) {
      const col = layout.days[day.iso];
      if (!col) continue;
      for (const p of col.timed) map.set(p.event.id, p.event);
      for (const u of col.untimed) map.set(u.id, u);
    }
    return map;
  }, [days, layout]);

  const activeEvent = activeEventId ? (eventsById.get(activeEventId) ?? null) : null;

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
    [activeEventId, closeDetail, setActiveEventId, shouldIgnoreClick],
  );

  // Re-clamp popover position using its actual rendered dimensions so dense 6+ student panels never overflow 640px height.
  useLayoutEffect(() => {
    if (!activeEvent || !detailRef.current || !triggerRef.current || typeof window === 'undefined') return;
    const detailRect = detailRef.current.getBoundingClientRect();
    const triggerRect = triggerRef.current.getBoundingClientRect();
    const next = computePopoverPosition(triggerRect, detailRect.width || 340, detailRect.height || 360);
    setPopoverPos((prev) => (prev && prev.top === next.top && prev.left === next.left ? prev : next));
  }, [activeEvent]);

  // Move focus into the named details dialog on open, and handle Escape / outside click.
  const openDetailId = activeEvent?.id ?? null;
  useEffect(() => {
    if (!openDetailId) return;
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
      const startMin = minuteFromOffsetPx(
        offsetY,
        layout.range.startMin,
        layout.range.endMin,
        hourHeightPx,
        slotMinutes,
      );
      onSelectSlot({ date: iso, startMin });
    },
    [onSelectSlot, shouldIgnoreClick, layout.range.startMin, layout.range.endMin, hourHeightPx, slotMinutes],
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
      ? ((nowMin - layout.range.startMin) / 60) * hourHeightPx
      : null;

  return (
    <section className="swg" aria-label={ariaLabel}>
      <div ref={scrollRef} className="swg-scroll" style={scrollStyle}>
        <div className="swg-head" role="row">
          <div className="swg-corner" role="columnheader">
            <span>Time</span>
          </div>
          {days.map((day) => {
            const dow = deriveWeekdayLabel(day);
            const dateText = deriveDateLabel(day);
            const headClass = `swg-day-head${day.isToday ? ' is-today' : ''}${day.isSelected ? ' is-selected' : ''}${day.closure ? ' is-closed' : ''}`;
            const content = (
              <>
                <span className="swg-day-top">
                  <span className="swg-day-dow">{dow}</span>
                  <span className="swg-day-date">{dateText}</span>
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

        {layout.hasAnyUntimed && (
          <div className="swg-untimed" role="region" aria-label={untimedLabel}>
            <div className="swg-untimed-rail">{untimedLabel}</div>
            {days.map((day) => {
              const untimed = layout.days[day.iso]?.untimed ?? [];
              return (
                <div
                  key={day.iso}
                  className={`swg-untimed-cell${day.isToday ? ' is-today' : ''}`}
                  data-untimed-day={day.iso}
                >
                  {untimed.map((ev) => {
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
                          <span className="swg-untimed-chip-who">{label}</span>
                          <span className={`swg-status-badge swg-status-${tone}`}>
                            <StatusIcon tone={tone} kind={ev.kind} isDraft={ev.isDraft} />
                            <span>{ev.statusLabel}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}

        <div
          className="swg-body"
          style={{ height: `${layout.range.totalHeightPx}px` }}
          data-range-start-min={layout.range.startMin}
          data-range-end-min={layout.range.endMin}
          data-hour-height-px={hourHeightPx}
        >
          <div className="swg-rail" aria-hidden="true">
            {layout.range.hourMarks.map((m, idx) => (
              <span
                key={m}
                className={`swg-hour-label${idx === 0 ? ' is-first' : ''}`}
                style={{ top: `${((m - layout.range.startMin) / 60) * hourHeightPx}px` }}
              >
                {fmtClock(m)}
              </span>
            ))}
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
                  {layout.range.hourMarks.map((m) => {
                    const top = ((m - layout.range.startMin) / 60) * hourHeightPx;
                    return (
                      <div key={m}>
                        <div className="swg-hour-line" style={{ top: `${top}px` }} />
                        <div className="swg-half-line" style={{ top: `${top + hourHeightPx / 2}px` }} />
                      </div>
                    );
                  })}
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

                {renderDayOverlay?.(day.iso, layout.range.startMin, hourHeightPx)}

                {col?.timed.map((placement) => (
                  <TimedEventCard
                    key={placement.event.id}
                    placement={placement}
                    isSelected={activeEvent?.id === placement.event.id}
                    dropTone={dropTargetEventId === placement.event.id ? dropTargetTone : null}
                    renderCardParticipantHandle={renderCardParticipantHandle}
                    onSelect={handleSelectEvent}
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
      </div>

      {activeEvent && (
        <div
          ref={detailRef}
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
          <div className="swg-detail-head">
            <div className="swg-detail-titles">
              <h3 id={detailTitleId} className="swg-detail-title">
                {deriveEventTitle(activeEvent)}
              </h3>
              <p className="swg-detail-meta">
                <span>{activeDay ? `${deriveWeekdayLabel(activeDay)} ${deriveDateLabel(activeDay)}` : fmtDowMD(activeEvent.date)}</span>
                <span aria-hidden="true">·</span>
                <span>{formatEventTime(activeEvent)}</span>
                {activeEvent.settingLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeEvent.settingLabel}</span>
                  </>
                )}
              </p>
            </div>
            <button
              type="button"
              className="swg-detail-close"
              aria-label="Close session details"
              onClick={() => closeDetail(true)}
            >
              <X size={16} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>

          <div>
            <span className={`swg-status-badge swg-status-${activeTone}`}>
              <StatusIcon tone={activeTone} kind={activeEvent.kind} isDraft={activeEvent.isDraft} />
              <span>{activeEvent.statusLabel}</span>
            </span>
          </div>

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
                      {participantActions && (
                        <div className="swg-detail-student-actions">{participantActions}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {(renderEventActions || activeActions.length > 0) && (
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
            </div>
          )}
        </div>
      )}
    </section>
  );
}
