import { memo, useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  DRAG_AVAILABILITY_STATUS_LABELS,
  computeDragAvailabilityMap,
  formatDragAvailabilityReason,
  getDragAvailabilityCell,
  type ComputeDragAvailabilityOptions,
  type DragAvailabilityCell,
  type DragAvailabilityMap,
  type DragAvailabilitySource,
  type DragAvailabilityStatus,
} from '../lib/sessionDragAvailability';
import { DEFAULT_HOUR_HEIGHT_PX, minuteToOffsetPx } from '../lib/sessionWeekGridGeometry';
import { useOverlayTimeScale } from './SessionWeekTimeScale';
import type { AppData, ISODate } from '../lib/types';
import './SessionDragAvailabilityLayer.css';

export type {
  ComputeDragAvailabilityOptions,
  DragAvailabilityCandidate,
  DragAvailabilityCell,
  DragAvailabilityDay,
  DragAvailabilityMap,
  DragAvailabilityReasonCode,
  DragAvailabilityRun,
  DragAvailabilitySource,
  DragAvailabilityStatus,
  DragMoveCandidateEvaluation,
  DragMoveCandidateEvaluator,
  DragMoveMode,
  OccurrenceDragAvailabilitySource,
  StudentDragAvailabilitySource,
} from '../lib/sessionDragAvailability';

const LEGEND_STATUSES: readonly DragAvailabilityStatus[] = ['free', 'busy', 'unknown', 'closed'];

export interface UseDragAvailabilityMapParams extends ComputeDragAvailabilityOptions {
  /** Current application data snapshot. */
  data: AppData;
  /** Active drag source, or null/undefined when no drag is active. */
  source: DragAvailabilitySource | null | undefined;
}

/**
 * Memoized hook that computes the exact-date drag availability map ONCE per active
 * drag/source/week/data — never on pointer motion.
 */
export function useDragAvailabilityMap({
  data,
  source,
  dayIsos,
  rangeStartMin,
  rangeEndMin,
  slotMinutes,
  asOf,
  readinessGuard,
}: UseDragAvailabilityMapParams): DragAvailabilityMap | null {
  const dayKey = dayIsos.join(',');
  const sourceMode = source?.mode ?? null;
  const sourcePlanId = source?.sourcePlanId ?? '';
  const sourceDate = source?.sourceDate ?? '';
  const sourceDurationMin = source?.durationMin;
  const sourceStudentId = source?.mode === 'student' ? source.studentId : '';
  const sourceStudentIdsKey =
    source?.mode === 'occurrence' && source.studentIds ? source.studentIds.join(',') : '';
  const sourceEvaluator = source?.evaluateCandidate;

  return useMemo(() => {
    if (!source || !sourceMode || dayIsos.length === 0) return null;
    return computeDragAvailabilityMap(data, source, {
      dayIsos,
      rangeStartMin,
      rangeEndMin,
      slotMinutes,
      asOf,
      readinessGuard,
    });
    // Depend on stable source/week/data identity only — never pointer coordinates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data,
    sourceMode,
    sourcePlanId,
    sourceDate,
    sourceDurationMin,
    sourceStudentId,
    sourceStudentIdsKey,
    sourceEvaluator,
    dayKey,
    rangeStartMin,
    rangeEndMin,
    slotMinutes,
    asOf,
    readinessGuard,
  ]);
}

export interface SessionDragAvailabilityLayerProps {
  /** Precomputed week availability map from `computeDragAvailabilityMap` / `useDragAvailabilityMap`. */
  map: DragAvailabilityMap | null | undefined;
  /** ISO date of the day column being rendered. */
  dayIso: ISODate;
  /** Visible timeline start minute passed by `SessionWeekGrid`'s `renderDayOverlay`. */
  rangeStartMin: number;
  /** Optional visible timeline end minute; defaults to `map.rangeEndMin`. */
  rangeEndMin?: number;
  /** Vertical pixels per hour passed by `SessionWeekGrid`. Defaults to `DEFAULT_HOUR_HEIGHT_PX`. */
  hourHeightPx?: number;
  /** Optional currently hovered candidate start minute on this day (for subtle non-intercepting focus framing). */
  activeStartMin?: number | null;
}

/**
 * Quiet, non-intercepting background availability layer for a single `SessionWeekGrid` day column.
 * Renders merged contiguous 15-minute candidate-start runs UNDER session cards and slot highlights,
 * with zero pointer interception and zero PII.
 */
export const SessionDragAvailabilityLayer = memo(function SessionDragAvailabilityLayer({
  map,
  dayIso,
  rangeStartMin,
  rangeEndMin,
  hourHeightPx = DEFAULT_HOUR_HEIGHT_PX,
  activeStartMin = null,
}: SessionDragAvailabilityLayerProps) {
  // Follows the enclosing grid's Week Lens so shading lines up with the slots it describes.
  const scale = useOverlayTimeScale(rangeStartMin, hourHeightPx);
  if (!map) return null;
  const day = map.days[dayIso];
  if (!day || day.runs.length === 0) return null;

  const visibleEndMin =
    typeof rangeEndMin === 'number' && Number.isFinite(rangeEndMin)
      ? rangeEndMin
      : map.rangeEndMin;

  return (
    <div
      className="sdal-col"
      aria-hidden="true"
      data-drag-availability-day={dayIso}
      data-drag-availability-mode={map.mode}
    >
      {day.runs.map((run) => {
        const clampedStart = Math.max(rangeStartMin, run.startMin);
        const clampedEnd = Math.min(visibleEndMin, run.endMin);
        if (clampedEnd <= clampedStart) return null;

        const topPx = minuteToOffsetPx(scale, clampedStart);
        const heightPx = minuteToOffsetPx(scale, clampedEnd) - topPx;
        const isActiveRun =
          typeof activeStartMin === 'number' &&
          activeStartMin >= run.startMin &&
          activeStartMin < run.endMin;

        const style: CSSProperties = {
          top: `${topPx}px`,
          height: `${heightPx}px`,
        };

        return (
          <div
            key={`${run.startMin}-${run.endMin}-${run.status}`}
            className={`sdal-run sdal-status-${run.status}${isActiveRun ? ' is-active-run' : ''}`}
            style={style}
            data-availability-status={run.status}
            data-reason-code={run.reasonCode}
            data-reason-label={run.reasonLabel}
            data-start-min={run.startMin}
            data-end-min={run.endMin}
          />
        );
      })}
    </div>
  );
});

export interface SessionDragAvailabilityLegendProps {
  /** Precomputed week availability map. */
  map: DragAvailabilityMap | null | undefined;
  /** Optional hovered candidate slot `{ date, startMin }` for live accessible reason readout. */
  hoveredSlot?: { date: ISODate; startMin: number } | null;
  /** Optional pre-resolved hovered cell (overrides `hoveredSlot` lookup when provided). */
  hoveredCell?: DragAvailabilityCell | null;
  /** Optional accessible landmark label. Defaults to "Drag availability key". */
  ariaLabel?: string;
  /** Optional extra CSS class. */
  className?: string;
}

/**
 * Quiet Words-Plus-Color+Pattern legend for Free, Busy, Unknown, and Closed states,
 * paired with a polite live region announcing the hovered candidate's PII-free reason.
 */
export const SessionDragAvailabilityLegend = memo(function SessionDragAvailabilityLegend({
  map,
  hoveredSlot,
  hoveredCell,
  ariaLabel = 'Drag availability key',
  className,
}: SessionDragAvailabilityLegendProps) {
  if (!map) return null;

  const resolvedCell =
    hoveredCell !== undefined
      ? hoveredCell
      : hoveredSlot
        ? getDragAvailabilityCell(map, hoveredSlot.date, hoveredSlot.startMin)
        : null;

  const reasonSummary = formatDragAvailabilityReason(resolvedCell);
  const missingHint =
    map.missingAvailabilityCount > 0
      ? map.selectedStudentCount <= 1 || map.missingAvailabilityCount === map.selectedStudentCount
        ? 'Availability not painted'
        : `${map.missingAvailabilityCount} of ${map.selectedStudentCount} missing availability`
      : '';

  return (
    <div
      className={`sdal-legend${className ? ` ${className}` : ''}`}
      role="region"
      aria-label={ariaLabel}
      data-drag-availability-legend="true"
    >
      <ul className="sdal-legend-items">
        {LEGEND_STATUSES.map((status) => (
          <li
            key={status}
            className="sdal-legend-item"
            data-legend-status={status}
          >
            <span className={`sdal-swatch sdal-status-${status}`} aria-hidden="true" />
            <span className="sdal-legend-word">{DRAG_AVAILABILITY_STATUS_LABELS[status]}</span>
          </li>
        ))}
      </ul>

      <div
        className="sdal-legend-live"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-availability-live-reason="true"
      >
        {resolvedCell ? (
          <span className={`sdal-reason-pill sdal-pill-${resolvedCell.status}`}>
            {reasonSummary}
          </span>
        ) : missingHint ? (
          <span className="sdal-legend-note">{missingHint}</span>
        ) : (
          <span className="sdal-legend-note">
            {map.counts.free > 0
              ? `${map.counts.free} open ${map.counts.free === 1 ? 'start' : 'starts'} this week`
              : 'No open starts in this week'}
          </span>
        )}
      </div>
    </div>
  );
});

export interface SessionDragAvailabilityPreviewReasonProps {
  cell: DragAvailabilityCell | null | undefined;
  className?: string;
}

/**
 * Compact PII-free status + reason pill suitable for embedding inside a floating drag preview.
 */
export const SessionDragAvailabilityPreviewReason = memo(function SessionDragAvailabilityPreviewReason({
  cell,
  className,
}: SessionDragAvailabilityPreviewReasonProps) {
  if (!cell) return null;
  return (
    <span
      className={`sdal-reason-pill sdal-pill-${cell.status}${className ? ` ${className}` : ''}`}
      data-preview-availability-status={cell.status}
      data-preview-reason-code={cell.reasonCode}
    >
      {formatDragAvailabilityReason(cell)}
    </span>
  );
});

/**
 * Convenience adapter creating a `SessionWeekGrid` `renderDayOverlay` callback that renders
 * `SessionDragAvailabilityLayer` beneath any optional foreground overlay (such as a slot highlight).
 */
export function createDragAvailabilityDayOverlayRenderer(
  map: DragAvailabilityMap | null | undefined,
  options: {
    activeSlot?: { date: ISODate; startMin: number } | null;
    rangeEndMin?: number;
    renderForegroundOverlay?: (dayIso: string, rangeStartMin: number, hourHeightPx: number) => ReactNode;
  } = {},
): (dayIso: string, rangeStartMin: number, hourHeightPx: number) => ReactNode {
  const { activeSlot, rangeEndMin, renderForegroundOverlay } = options;
  return (dayIso, rangeStartMin, hourHeightPx) => (
    <>
      {map && (
        <SessionDragAvailabilityLayer
          map={map}
          dayIso={dayIso}
          rangeStartMin={rangeStartMin}
          rangeEndMin={rangeEndMin}
          hourHeightPx={hourHeightPx}
          activeStartMin={activeSlot && activeSlot.date === dayIso ? activeSlot.startMin : null}
        />
      )}
      {renderForegroundOverlay?.(dayIso, rangeStartMin, hourHeightPx)}
    </>
  );
}
