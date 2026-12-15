// Pure layout geometry for the five-day Sessions week timeline.
// Keeps exact top time anchors for every timed event and resolves overlaps into
// side-by-side lanes without ever shifting an event to a false clock position.
// One `WeekTimeScale` (uniform, or with the two-hour Week Lens) maps minutes to pixels and back
// for labels, cards, overlays, pointer hit testing and keyboard lens moves.

import { DEFAULT_SCHOOL_DAY, SLOT_MIN } from './schedule';

export type SessionWeekStatusTone = 'neutral' | 'accent' | 'done' | 'owed' | 'danger';

export type SessionWeekEventKind = 'planned' | 'logged' | 'draft' | 'mixed' | 'missed';

/**
 * Non-therapy timed commitments that share the week grid. Omit for therapy sessions.
 * Appointments get a type icon and an explicit visible label instead of a participant pulse.
 */
export type SessionWeekCalendarKind = 'meeting' | 'appointment';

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
  /**
   * Optional timed commitment type for meetings ('meeting') and assessments or other appointments
   * ('appointment'). Omit for therapy sessions, which draw one pulse per participant.
   */
  calendarKind?: SessionWeekCalendarKind;
  /** Required status text shown alongside semantic color (Words-Plus-Color rule). */
  statusLabel: string;
  /** Semantic tone mapping to SLP Planner tokens. Defaults to 'neutral'. */
  statusTone?: SessionWeekStatusTone;
  /** Optional formatted time range override; auto-formatted from startMin/durationMin when omitted. */
  timeLabel?: string;
  /** Optional setting label (e.g. "Pull-out", "Push-in", "Consult"). */
  settingLabel?: string;
  /** Scheduling conflicts to explain in the detail panel only. */
  conflictReasons?: readonly string[];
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

/**
 * One forward/inverse time transform shared by labels, cards, overlays, pointer hit testing and
 * keyboard lens moves. Plain data so it can be frozen, compared and mirrored onto DOM data attributes.
 * Without a lens the scale is uniform (`hourHeightPx` everywhere). With a lens the two lens hours use
 * `lensHourHeightPx` and the remaining hours share `outsideHourHeightPx`, the same on every weekday.
 */
export interface WeekTimeScale {
  /** Inclusive start minute of the visible range. */
  startMin: number;
  /** Exclusive end minute of the visible range. */
  endMin: number;
  /** Uniform full-week pixels per hour (the caller's `hourHeightPx`). */
  hourHeightPx: number;
  /** Total height of the timed canvas in pixels. */
  totalHeightPx: number;
  /** Lens start minute, or null for the uniform full-week scale. */
  lensStartMin: number | null;
  /** Lens end minute (exclusive), or null for the uniform full-week scale. */
  lensEndMin: number | null;
  /** Pixels per hour inside the lens (equals `hourHeightPx` without a lens). */
  lensHourHeightPx: number;
  /** Pixels per hour outside the lens (equals `hourHeightPx` without a lens). */
  outsideHourHeightPx: number;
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
  /** Forward/inverse time transform used for every placement in this layout. */
  scale: WeekTimeScale;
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
  /**
   * Optional Week Lens start minute. When set, the same two hours expand across every weekday and
   * the rest of the day compresses to keep the canvas close to its full-week height. Null = uniform.
   */
  lensStartMin?: number | null;
}

const MINUTES_PER_DAY = 24 * 60;
export const DEFAULT_HOUR_HEIGHT_PX = 96;
/** Length of the Week Lens window in minutes. */
export const WEEK_LENS_DURATION_MIN = 120;
/** Lens hours are drawn at this multiple of the full-week hour height. */
export const WEEK_LENS_EXPAND_FACTOR = 1.75;
/** Hours outside the lens never compress below this multiple of the full-week hour height. */
export const WEEK_LENS_MIN_OUTSIDE_FACTOR = 0.5;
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
function deduplicateWeekEvents(events: readonly SessionWeekEvent[]): SessionWeekEvent[] {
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

/**
 * Clamp a requested lens start so the whole two-hour window sits inside the visible range.
 * Returns null when no lens is requested or the range is too short for a lens to mean anything.
 */
export function clampWeekLensStart(
  lensStartMin: number | null | undefined,
  rangeStartMin: number,
  rangeEndMin: number,
  durationMin = WEEK_LENS_DURATION_MIN,
): number | null {
  if (!isFiniteMinute(lensStartMin)) return null;
  if (rangeEndMin - rangeStartMin <= durationMin) return null;
  return Math.max(rangeStartMin, Math.min(rangeEndMin - durationMin, Math.round(lensStartMin)));
}

/** Build the shared forward/inverse time transform for a visible range and optional lens. */
export function createWeekTimeScale(
  range: { startMin: number; endMin: number },
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
  lensStartMin: number | null = null,
): WeekTimeScale {
  const startMin = range.startMin;
  const endMin = Math.max(range.endMin, startMin + 1);
  const lensStart = clampWeekLensStart(lensStartMin, startMin, endMin);
  if (lensStart === null) {
    return {
      startMin,
      endMin,
      hourHeightPx,
      totalHeightPx: ((endMin - startMin) / 60) * hourHeightPx,
      lensStartMin: null,
      lensEndMin: null,
      lensHourHeightPx: hourHeightPx,
      outsideHourHeightPx: hourHeightPx,
    };
  }
  const lensEnd = lensStart + WEEK_LENS_DURATION_MIN;
  const rangeHours = (endMin - startMin) / 60;
  const lensHours = WEEK_LENS_DURATION_MIN / 60;
  const lensHourHeightPx = hourHeightPx * WEEK_LENS_EXPAND_FACTOR;
  // Keep the canvas near its full-week height: outside hours share what the lens leaves over.
  const remainingPx = rangeHours * hourHeightPx - lensHours * lensHourHeightPx;
  const outsideHourHeightPx = Math.max(
    hourHeightPx * WEEK_LENS_MIN_OUTSIDE_FACTOR,
    remainingPx / (rangeHours - lensHours),
  );
  return {
    startMin,
    endMin,
    hourHeightPx,
    totalHeightPx: (rangeHours - lensHours) * outsideHourHeightPx + lensHours * lensHourHeightPx,
    lensStartMin: lensStart,
    lensEndMin: lensEnd,
    lensHourHeightPx,
    outsideHourHeightPx,
  };
}

/** Forward transform: minute of day to pixel offset from the top of the timed canvas. */
export function minuteToOffsetPx(scale: WeekTimeScale, minute: number): number {
  const { startMin, lensStartMin, lensEndMin } = scale;
  if (lensStartMin === null || lensEndMin === null) {
    return ((minute - startMin) / 60) * scale.hourHeightPx;
  }
  const outside = scale.outsideHourHeightPx;
  const inside = scale.lensHourHeightPx;
  if (minute <= lensStartMin) return ((minute - startMin) / 60) * outside;
  const lensTopPx = ((lensStartMin - startMin) / 60) * outside;
  if (minute <= lensEndMin) return lensTopPx + ((minute - lensStartMin) / 60) * inside;
  return lensTopPx + ((lensEndMin - lensStartMin) / 60) * inside + ((minute - lensEndMin) / 60) * outside;
}

/** Inverse transform: pixel offset from the top of the timed canvas to a (fractional) minute of day. */
export function offsetPxToMinute(scale: WeekTimeScale, offsetPx: number): number {
  const { startMin, lensStartMin, lensEndMin } = scale;
  if (lensStartMin === null || lensEndMin === null) {
    return startMin + (offsetPx / scale.hourHeightPx) * 60;
  }
  const outside = scale.outsideHourHeightPx;
  const inside = scale.lensHourHeightPx;
  const lensTopPx = ((lensStartMin - startMin) / 60) * outside;
  if (offsetPx <= lensTopPx) return startMin + (offsetPx / outside) * 60;
  const lensBottomPx = lensTopPx + ((lensEndMin - lensStartMin) / 60) * inside;
  if (offsetPx <= lensBottomPx) return lensStartMin + ((offsetPx - lensTopPx) / inside) * 60;
  return lensEndMin + ((offsetPx - lensBottomPx) / outside) * 60;
}

/** Pixel height of a time span on the scale. */
export function spanToPx(scale: WeekTimeScale, startMin: number, durationMin: number): number {
  return minuteToOffsetPx(scale, startMin + durationMin) - minuteToOffsetPx(scale, startMin);
}

/**
 * Snap a pixel offset to a slot start through the inverse transform. `floor` picks the slot under the
 * pointer (clicks, pointer drops); `round` picks the nearest boundary (card-top drags with a grab offset).
 * Uniform scales give exactly the same minutes as `minuteFromOffsetPx` / card-top snapping.
 */
export function snapOffsetPxToSlot(
  scale: WeekTimeScale,
  offsetPx: number,
  slotMinutes = SLOT_MIN,
  mode: 'floor' | 'round' = 'floor',
): number {
  const rawMin = offsetPxToMinute(scale, Math.max(0, offsetPx));
  const snapped = (mode === 'round' ? Math.round(rawMin / slotMinutes) : Math.floor(rawMin / slotMinutes)) * slotMinutes;
  const maxStart = Math.max(scale.startMin, scale.endMin - slotMinutes);
  return Math.max(scale.startMin, Math.min(maxStart, snapped));
}

/** True when two scales place every minute at the same pixel. */
export function sameWeekTimeScale(a: WeekTimeScale | null | undefined, b: WeekTimeScale | null | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.startMin === b.startMin &&
    a.endMin === b.endMin &&
    a.hourHeightPx === b.hourHeightPx &&
    a.lensStartMin === b.lensStartMin &&
    a.lensHourHeightPx === b.lensHourHeightPx &&
    a.outsideHourHeightPx === b.outsideHourHeightPx
  );
}

/** Data attributes mirroring a scale onto the timed canvas, for DOM hit testing outside React. */
export function weekTimeScaleDataAttributes(scale: WeekTimeScale): Record<`data-${string}`, string | undefined> {
  return {
    'data-range-start-min': String(scale.startMin),
    'data-range-end-min': String(scale.endMin),
    'data-hour-height-px': String(scale.hourHeightPx),
    'data-total-height-px': String(scale.totalHeightPx),
    'data-lens-start-min': scale.lensStartMin === null ? undefined : String(scale.lensStartMin),
    'data-lens-end-min': scale.lensEndMin === null ? undefined : String(scale.lensEndMin),
    'data-lens-hour-height-px': scale.lensStartMin === null ? undefined : String(scale.lensHourHeightPx),
    'data-outside-hour-height-px': scale.lensStartMin === null ? undefined : String(scale.outsideHourHeightPx),
  };
}

/**
 * Rebuild the scale mirrored by `weekTimeScaleDataAttributes` from a DOM dataset (e.g. `.swg-body`).
 * Returns null when the element does not carry a valid range.
 */
export function readWeekTimeScale(dataset: DOMStringMap | Record<string, string | undefined> | null | undefined): WeekTimeScale | null {
  if (!dataset) return null;
  const num = (key: string) => {
    const raw = dataset[key];
    if (raw === undefined || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  };
  const startMin = num('rangeStartMin');
  const endMin = num('rangeEndMin');
  const hourHeightPx = num('hourHeightPx');
  if (startMin === null || endMin === null || hourHeightPx === null || hourHeightPx <= 0 || endMin <= startMin) return null;
  const lensStartMin = num('lensStartMin');
  const lensEndMin = num('lensEndMin');
  const lensHourHeightPx = num('lensHourHeightPx');
  const outsideHourHeightPx = num('outsideHourHeightPx');
  if (
    lensStartMin === null ||
    lensEndMin === null ||
    lensHourHeightPx === null ||
    outsideHourHeightPx === null ||
    lensHourHeightPx <= 0 ||
    outsideHourHeightPx <= 0
  ) {
    return createWeekTimeScale({ startMin, endMin }, hourHeightPx, null);
  }
  const lensTopPx = ((lensStartMin - startMin) / 60) * outsideHourHeightPx;
  return {
    startMin,
    endMin,
    hourHeightPx,
    totalHeightPx:
      lensTopPx +
      ((lensEndMin - lensStartMin) / 60) * lensHourHeightPx +
      ((endMin - lensEndMin) / 60) * outsideHourHeightPx,
    lensStartMin,
    lensEndMin,
    lensHourHeightPx,
    outsideHourHeightPx,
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
function layoutDayTimedEvents(
  items: readonly NormalizedTimedItem[],
  scale: WeekTimeScale,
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

      const exactTopPx = minuteToOffsetPx(scale, entry.item.startMin);
      const rawHeightPx = spanToPx(scale, entry.item.startMin, entry.item.durationMin);
      const heightPx = Math.max(minEventHeightPx, rawHeightPx);

      const { isDense, inlineNameLimit } = rosterDensity(
        entry.item.event.participants.length,
        laneCount / laneSpan,
        heightPx,
      );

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

  capFlooredHeights(placements, scale);
  return placements;
}

/**
 * A short event floored to the readable minimum height must never paint over the next event
 * below it in the same horizontal lanes (common in compressed lens hours). Shrink the floor back
 * to the gap, never below the event's true scaled duration.
 */
function capFlooredHeights(placements: TimedEventPlacement[], scale: WeekTimeScale): void {
  const capped: TimedEventPlacement[] = [];
  for (const p of placements) {
    const rawHeightPx = spanToPx(scale, p.startMin, p.durationMin);
    if (p.heightPx <= rawHeightPx) continue;
    const endMin = p.startMin + p.durationMin;
    const left = p.laneIndex / p.laneCount;
    const right = (p.laneIndex + p.laneSpan) / p.laneCount;
    let nextTopPx = Infinity;
    for (const q of placements) {
      if (q === p || q.startMin < endMin) continue;
      const qLeft = q.laneIndex / q.laneCount;
      const qRight = (q.laneIndex + q.laneSpan) / q.laneCount;
      if (qLeft < right && left < qRight && q.topPx < nextTopPx) nextTopPx = q.topPx;
    }
    if (nextTopPx < p.topPx + p.heightPx) capped.push(Object.assign(p, { heightPx: Math.max(rawHeightPx, nextTopPx - p.topPx) }));
  }
  for (const p of capped) {
    Object.assign(p, rosterDensity(p.event.participants.length, p.laneCount / p.laneSpan, p.heightPx));
  }
}

/** How many names fit inline for a card of this height and width, and whether the full roster belongs in details. */
function rosterDensity(participantCount: number, effectiveCols: number, heightPx: number) {
  // Normal groups (2–4 students in a non-cramped slot) show every individual name inline,
  // while 5+ student groups in short 30-min blocks reserve room for the visible "+N more" indicator.
  let inlineNameLimit: number;
  if (effectiveCols >= 2) {
    inlineNameLimit = heightPx >= 72 ? 2 : 1;
  } else if (heightPx < 30) {
    // Single-row micro cards (compressed lens hours, short back-to-back sessions).
    inlineNameLimit = participantCount > 2 ? 1 : 2;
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
  return { isDense, inlineNameLimit };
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
    lensStartMin = null,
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

  const uniformRange = computeWeekTimeRange(allTimedForRange, schoolStartMin, schoolEndMin, hourHeightPx);
  const scale = createWeekTimeScale(uniformRange, hourHeightPx, lensStartMin);
  const range: WeekTimeRange = { ...uniformRange, totalHeightPx: scale.totalHeightPx };

  const dayLayouts: Record<string, DayColumnLayout> = {};
  let totalUntimedCount = 0;
  let maxUntimedInDay = 0;
  for (const day of days) {
    const dayUntimed = untimedByDay.get(day.iso) ?? [];
    totalUntimedCount += dayUntimed.length;
    if (dayUntimed.length > maxUntimedInDay) maxUntimedInDay = dayUntimed.length;
    dayLayouts[day.iso] = {
      iso: day.iso,
      timed: layoutDayTimedEvents(timedByDay.get(day.iso) ?? [], scale, minEventHeightPx),
      untimed: dayUntimed,
    };
  }

  return {
    range,
    scale,
    days: dayLayouts,
    hasAnyUntimed,
    hasAnyEvents,
    totalUntimedCount,
    maxUntimedInDay,
  };
}
