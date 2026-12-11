// Pure layout geometry for the five-day Sessions week timeline.
// Keeps exact top time anchors for every timed event and resolves overlaps into
// side-by-side lanes without ever shifting an event to a false clock position.

import { DEFAULT_SCHOOL_DAY, SLOT_MIN } from './schedule';

export type SessionWeekStatusTone = 'neutral' | 'accent' | 'done' | 'owed' | 'danger';

export type SessionWeekEventKind = 'planned' | 'logged' | 'draft' | 'mixed' | 'missed';

export interface SessionWeekParticipantStatus {
  label: string;
  tone: SessionWeekStatusTone;
  detail?: string;
}

export interface SessionWeekParticipant {
  id: string;
  name: string;
  shortName?: string;
  status: SessionWeekParticipantStatus;
}

export interface SessionWeekEventAction {
  id: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

export interface SessionWeekEvent {
  /** Stable unique identifier for the event (e.g. plan occurrence id, log id, or draft id). */
  id: string;
  /** Local ISO date 'YYYY-MM-DD'. */
  date: string;
  /** Local start minute from midnight (e.g. 510 = 8:30). Null/undefined places the event in the untimed tray. */
  startMin?: number | null;
  /** Duration in minutes. Defaults to 30 for timed layout when omitted or non-positive. */
  durationMin?: number | null;
  /** Optional explicit title; falls back to participant names. */
  title?: string;
  /** High-level event category for iconography and subtle affordances. */
  kind?: SessionWeekEventKind;
  /** Required status text shown alongside semantic color (Words-Plus-Color rule). */
  statusLabel: string;
  /** Semantic tone mapping to SLP Planner tokens. Defaults to 'neutral'. */
  statusTone?: SessionWeekStatusTone;
  /** Optional formatted time range override; auto-formatted from startMin/durationMin when omitted. */
  timeLabel?: string;
  /** Optional setting label (e.g. "Pull-out", "Push-in", "Consult"). */
  settingLabel?: string;
  /** Optional concise secondary note (e.g. "Makeup", "Draft in progress"). */
  note?: string;
  /** True when this event represents an active/in-progress draft. */
  isDraft?: boolean;
  /**
   * Optional id of an existing saved/planned event that this draft supersedes.
   * When present, the superseded event is suppressed so draft content is never duplicated.
   */
  replacesEventId?: string | null;
  /** Ordered list of participants with individual statuses. */
  participants: readonly SessionWeekParticipant[];
  /** Optional caller-defined actions (e.g. Log, Resume, Edit) shown in the event details. */
  actions?: readonly SessionWeekEventAction[];
}

export interface SessionWeekDayClosure {
  label: string;
  note?: string;
}

export interface SessionWeekDay {
  /** Local ISO date 'YYYY-MM-DD'. */
  iso: string;
  /** Optional short weekday heading (e.g. "Mon"). Derived from iso if omitted. */
  weekdayLabel?: string;
  /** Optional short date label (e.g. "12/7"). Derived from iso if omitted. */
  dateLabel?: string;
  /** Optional full accessible date label (e.g. "Monday, December 7"). */
  fullDateLabel?: string;
  isToday?: boolean;
  isSelected?: boolean;
  closure?: SessionWeekDayClosure | null;
  /** Optional compact day summary (e.g. "4/5 logged"). */
  summaryLabel?: string;
}

export interface TimedEventPlacement {
  event: SessionWeekEvent;
  /** Exact local start minute (clamped only to [0, 1439]). */
  startMin: number;
  /** Effective duration in minutes used for interval overlap and visual height. */
  durationMin: number;
  /** Exact top offset in pixels from rangeStartMin. Never shifted for overlaps. */
  topPx: number;
  /** Visual height in pixels (proportional to duration, floored to minEventHeightPx for readability). */
  heightPx: number;
  /** Zero-based side-by-side lane within its overlap cluster. */
  laneIndex: number;
  /** Total concurrent lanes in this event's overlap cluster. */
  laneCount: number;
  /** Horizontal span across unused adjacent lanes (usually 1, >1 when trailing lanes are free). */
  laneSpan: number;
  /** True when the block is narrow or short enough that full roster names should open in details. */
  isDense: boolean;
  /** Number of individual participant names that fit cleanly inline before "+N more". */
  inlineNameLimit: number;
}

export interface WeekTimeRange {
  /** Inclusive start minute on a clean hour boundary (e.g. 480 = 8:00). */
  startMin: number;
  /** Exclusive end minute on a clean hour boundary (e.g. 900 = 3:00). */
  endMin: number;
  /** Whole hour marks in minutes from startMin through endMin (inclusive of start, exclusive of end). */
  hourMarks: number[];
  /** Total vertical height of the timed canvas in pixels. */
  totalHeightPx: number;
}

export interface DayColumnLayout {
  iso: string;
  timed: TimedEventPlacement[];
  untimed: SessionWeekEvent[];
}

export interface WeekGridLayout {
  range: WeekTimeRange;
  days: Record<string, DayColumnLayout>;
  hasAnyUntimed: boolean;
  hasAnyEvents: boolean;
  /** Total untimed events across the displayed week. */
  totalUntimedCount: number;
  /** Maximum number of untimed events in any single displayed day column. */
  maxUntimedInDay: number;
}

export interface ComputeWeekGridOptions {
  days: readonly SessionWeekDay[];
  events: readonly SessionWeekEvent[];
  schoolStartMin?: number;
  schoolEndMin?: number;
  hourHeightPx?: number;
  minEventHeightPx?: number;
  defaultDurationMin?: number;
}

const MINUTES_PER_DAY = 24 * 60;
export const DEFAULT_HOUR_HEIGHT_PX = 96;
export const DEFAULT_MIN_EVENT_HEIGHT_PX = 38;
export const DEFAULT_EVENT_DURATION_MIN = 30;

function isFiniteMinute(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clampMinute(min: number, max = MINUTES_PER_DAY): number {
  return Math.max(0, Math.min(max, Math.round(min)));
}

/**
 * Deduplicate events by id and suppress any event superseded by a draft's `replacesEventId`.
 * Guarantees no duplicated draft + saved-log pairs appear on the timeline.
 */
export function deduplicateWeekEvents(events: readonly SessionWeekEvent[]): SessionWeekEvent[] {
  const replacedIds = new Set<string>();
  for (const ev of events) {
    if (ev.replacesEventId && ev.replacesEventId !== ev.id) {
      replacedIds.add(ev.replacesEventId);
    }
  }
  const seenIds = new Set<string>();
  const out: SessionWeekEvent[] = [];
  for (const ev of events) {
    if (replacedIds.has(ev.id) || seenIds.has(ev.id)) continue;
    seenIds.add(ev.id);
    out.push(ev);
  }
  return out;
}

/**
 * Compute the visible time range from configured school hours, expanding automatically
 * to include any timed event outside configured hours, snapped cleanly to whole hours.
 */
export function computeWeekTimeRange(
  timedEvents: readonly { startMin: number; durationMin: number }[],
  schoolStartMin = DEFAULT_SCHOOL_DAY.start,
  schoolEndMin = DEFAULT_SCHOOL_DAY.end,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
): WeekTimeRange {
  const baseStart = clampMinute(isFiniteMinute(schoolStartMin) ? schoolStartMin : DEFAULT_SCHOOL_DAY.start, MINUTES_PER_DAY - 60);
  const rawBaseEnd = isFiniteMinute(schoolEndMin) ? schoolEndMin : DEFAULT_SCHOOL_DAY.end;
  const baseEnd = clampMinute(Math.max(baseStart + 60, rawBaseEnd), MINUTES_PER_DAY);

  let minStart = baseStart;
  let maxEnd = baseEnd;

  for (const ev of timedEvents) {
    if (ev.startMin < minStart) minStart = ev.startMin;
    const evEnd = clampMinute(ev.startMin + ev.durationMin, MINUTES_PER_DAY);
    if (evEnd > maxEnd) maxEnd = evEnd;
  }

  const snappedStart = Math.max(0, Math.floor(minStart / 60) * 60);
  const snappedEnd = Math.min(MINUTES_PER_DAY, Math.max(snappedStart + 60, Math.ceil(maxEnd / 60) * 60));

  const hourMarks: number[] = [];
  for (let m = snappedStart; m < snappedEnd; m += 60) {
    hourMarks.push(m);
  }

  const totalHeightPx = ((snappedEnd - snappedStart) / 60) * hourHeightPx;
  return {
    startMin: snappedStart,
    endMin: snappedEnd,
    hourMarks,
    totalHeightPx,
  };
}

interface NormalizedTimedItem {
  event: SessionWeekEvent;
  startMin: number;
  durationMin: number;
  endMin: number;
  order: number;
}

/**
 * Partition one day's timed events into connected overlap clusters and assign side-by-side lanes.
 * Top anchor is ALWAYS exact from `startMin` — overlaps expand horizontally into lanes, never vertically.
 */
export function layoutDayTimedEvents(
  items: readonly NormalizedTimedItem[],
  rangeStartMin: number,
  hourHeightPx: number,
  minEventHeightPx: number,
): TimedEventPlacement[] {
  if (items.length === 0) return [];

  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.durationMin - a.durationMin || a.order - b.order,
  );

  // Build connected overlap clusters (sweep-line).
  const clusters: NormalizedTimedItem[][] = [];
  let currentCluster: NormalizedTimedItem[] = [];
  let clusterEnd = -1;

  for (const item of sorted) {
    if (currentCluster.length === 0) {
      currentCluster = [item];
      clusterEnd = item.endMin;
    } else if (item.startMin < clusterEnd) {
      currentCluster.push(item);
      if (item.endMin > clusterEnd) clusterEnd = item.endMin;
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const placements: TimedEventPlacement[] = [];

  for (const cluster of clusters) {
    // Greedy interval coloring: assign each event to the lowest available lane.
    const laneEndMins: number[] = [];
    const assigned: { item: NormalizedTimedItem; laneIndex: number }[] = [];

    for (const item of cluster) {
      let laneIndex = -1;
      for (let i = 0; i < laneEndMins.length; i++) {
        if (laneEndMins[i] <= item.startMin) {
          laneIndex = i;
          break;
        }
      }
      if (laneIndex === -1) {
        laneIndex = laneEndMins.length;
        laneEndMins.push(item.endMin);
      } else {
        laneEndMins[laneIndex] = item.endMin;
      }
      assigned.push({ item, laneIndex });
    }

    const laneCount = laneEndMins.length;

    for (const entry of assigned) {
      // Allow an event to expand right into adjacent lanes if nothing overlaps it in those lanes.
      let laneSpan = 1;
      for (let nextLane = entry.laneIndex + 1; nextLane < laneCount; nextLane++) {
        const blocked = assigned.some(
          (other) =>
            other.laneIndex === nextLane &&
            other.item.startMin < entry.item.endMin &&
            other.item.endMin > entry.item.startMin,
        );
        if (blocked) break;
        laneSpan += 1;
      }

      const exactTopPx = ((entry.item.startMin - rangeStartMin) / 60) * hourHeightPx;
      const rawHeightPx = (entry.item.durationMin / 60) * hourHeightPx;
      const heightPx = Math.max(minEventHeightPx, rawHeightPx);

      const participantCount = entry.item.event.participants.length;
      const effectiveCols = laneCount / laneSpan;

      // Determine how many individual names fit comfortably inline in wrapped flow.
      // Normal groups (2–4 students in a non-cramped slot) show every individual name inline,
      // while 5+ student groups in short 30-min blocks reserve room for the visible "+N more" indicator.
      let inlineNameLimit: number;
      if (effectiveCols >= 2) {
        inlineNameLimit = heightPx >= 72 ? 2 : 1;
      } else if (heightPx < 56) {
        inlineNameLimit = participantCount > 3 ? 2 : 3;
      } else if (heightPx < 84) {
        inlineNameLimit = 4;
      } else if (heightPx < 116) {
        inlineNameLimit = 6;
      } else {
        inlineNameLimit = 8;
      }

      const isDense =
        participantCount > inlineNameLimit ||
        effectiveCols >= 2 ||
        (participantCount >= 5 && heightPx < 96);

      placements.push({
        event: entry.item.event,
        startMin: entry.item.startMin,
        durationMin: entry.item.durationMin,
        topPx: exactTopPx,
        heightPx,
        laneIndex: entry.laneIndex,
        laneCount,
        laneSpan,
        isDense,
        inlineNameLimit,
      });
    }
  }

  return placements;
}

/**
 * Quantize a vertical pixel offset inside the timed column to the nearest slot boundary
 * (defaults to 15-minute schedule grid).
 */
export function minuteFromOffsetPx(
  offsetPx: number,
  rangeStartMin: number,
  rangeEndMin: number,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
  slotMinutes = SLOT_MIN,
): number {
  const safeOffset = Math.max(0, offsetPx);
  const rawMin = rangeStartMin + (safeOffset / hourHeightPx) * 60;
  const snapped = Math.floor(rawMin / slotMinutes) * slotMinutes;
  const maxStart = Math.max(rangeStartMin, rangeEndMin - slotMinutes);
  return Math.max(rangeStartMin, Math.min(maxStart, snapped));
}

/**
 * Full pure projection of five-day week layout: deduplicates drafts, computes auto-expanded
 * hour range, separates untimed records per day, and computes exact-anchor overlap lanes.
 */
export function computeWeekGridLayout(options: ComputeWeekGridOptions): WeekGridLayout {
  const {
    days,
    events,
    schoolStartMin = DEFAULT_SCHOOL_DAY.start,
    schoolEndMin = DEFAULT_SCHOOL_DAY.end,
    hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
    minEventHeightPx = DEFAULT_MIN_EVENT_HEIGHT_PX,
    defaultDurationMin = DEFAULT_EVENT_DURATION_MIN,
  } = options;

  const deduped = deduplicateWeekEvents(events);
  const daySet = new Set(days.map((d) => d.iso));

  const timedByDay = new Map<string, NormalizedTimedItem[]>();
  const untimedByDay = new Map<string, SessionWeekEvent[]>();
  const allTimedForRange: { startMin: number; durationMin: number }[] = [];

  for (const day of days) {
    timedByDay.set(day.iso, []);
    untimedByDay.set(day.iso, []);
  }

  let hasAnyUntimed = false;
  let hasAnyEvents = false;

  deduped.forEach((event, order) => {
    if (!daySet.has(event.date)) return;
    hasAnyEvents = true;

    if (isFiniteMinute(event.startMin)) {
      const startMin = clampMinute(event.startMin, MINUTES_PER_DAY - 1);
      const rawDur = isFiniteMinute(event.durationMin) && event.durationMin > 0 ? event.durationMin : defaultDurationMin;
      const durationMin = Math.max(5, Math.min(MINUTES_PER_DAY - startMin, Math.round(rawDur)));
      const item: NormalizedTimedItem = {
        event,
        startMin,
        durationMin,
        endMin: startMin + durationMin,
        order,
      };
      timedByDay.get(event.date)!.push(item);
      allTimedForRange.push({ startMin, durationMin });
    } else {
      hasAnyUntimed = true;
      untimedByDay.get(event.date)!.push(event);
    }
  });

  const range = computeWeekTimeRange(allTimedForRange, schoolStartMin, schoolEndMin, hourHeightPx);

  const dayLayouts: Record<string, DayColumnLayout> = {};
  let totalUntimedCount = 0;
  let maxUntimedInDay = 0;
  for (const day of days) {
    const dayUntimed = untimedByDay.get(day.iso) ?? [];
    totalUntimedCount += dayUntimed.length;
    if (dayUntimed.length > maxUntimedInDay) maxUntimedInDay = dayUntimed.length;
    dayLayouts[day.iso] = {
      iso: day.iso,
      timed: layoutDayTimedEvents(timedByDay.get(day.iso) ?? [], range.startMin, hourHeightPx, minEventHeightPx),
      untimed: dayUntimed,
    };
  }

  return {
    range,
    days: dayLayouts,
    hasAnyUntimed,
    hasAnyEvents,
    totalUntimedCount,
    maxUntimedInDay,
  };
}
