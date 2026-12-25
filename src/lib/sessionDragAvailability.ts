// Pure exact-date drag availability projection for the Sessions week grid.
// Computes 15-minute candidate start cells, merged contiguous runs, and PII-free reason labels
// once per drag/source/week/data (never on pointer motion).

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { parseISO, todayISO } from './dates';
import {
  DEFAULT_SCHOOL_DAY,
  GRID_MIN,
  SCHEDULE_SLOTS,
  SCHEDULE_START,
  SLOT_MIN,
  effectivePlanStudentIds,
  fmtRange,
  hasAvailabilityInfo,
  weekdayOf,
} from './schedule';
import { isSchoolDay } from './schoolDays';
import { timedCommitmentLabel } from './timedCommitments';
import { mapMoveEvaluationForDrag, type MoveOverrideSummary } from './sessionMoveShared';
import type { StudentMoveOptions } from './sessionMove';
import { evaluateStudentMoveWithReadiness } from './sessionMoveReadiness';
import { DEFAULT_EVENT_DURATION_MIN } from './sessionWeekGridGeometry';
import type { AppData, ISODate, PlannedSession, Student } from './types';

export const PAINTED_GRID_START_MIN = SCHEDULE_START;
export const PAINTED_GRID_END_MIN = SCHEDULE_START + SCHEDULE_SLOTS * GRID_MIN;

export type DragMoveMode = 'student' | 'occurrence';

export type DragAvailabilityStatus = 'free' | 'busy' | 'unknown' | 'closed';

export type DragAvailabilityReasonCode =
  | 'free'
  | 'school-closed'
  | 'outside-school-hours'
  | 'availability-conflict'
  | 'student-booked'
  | 'clinician-booked'
  | 'commitment-booked'
  | 'student-ineligible'
  | 'current-slot'
  | 'readiness-blocked'
  | 'move-blocked'
  | 'missing-availability'
  | 'outside-painted-grid';

export interface DragAvailabilityCandidate {
  date: ISODate;
  /** Candidate start time in minutes after midnight. */
  startMin: number;
  /** Candidate session duration in minutes. */
  durationMin: number;
}

export interface DragMoveEvaluationBlocker {
  code: string;
  message?: string;
}

/**
 * Minimal authoritative move decision shape compatible with `StudentMovePlanResult`
 * and `evaluateOccurrenceMove` adapters.
 * A candidate cell can ONLY be marked 'free' when `status === 'ready'`.
 */
export interface DragMoveCandidateEvaluation {
  status: 'ready' | 'needs-confirmation' | 'blocked';
  blockers?: readonly DragMoveEvaluationBlocker[];
  overrides?: readonly MoveOverrideSummary[];
}

export type DragMoveCandidateEvaluator = (
  candidate: DragAvailabilityCandidate,
) => DragMoveCandidateEvaluation;

export interface StudentDragAvailabilitySource {
  mode: 'student';
  studentId: string;
  sourcePlanId: string;
  sourceDate: ISODate;
  /** Optional explicit duration in minutes; defaults to the source plan's duration. */
  durationMin?: number;
}

export interface OccurrenceDragAvailabilitySource {
  mode: 'occurrence';
  sourcePlanId: string;
  sourceDate: ISODate;
  /** Optional explicit duration in minutes; defaults to the source plan's duration. */
  durationMin?: number;
  /**
   * Authoritative whole-occurrence move evaluator (adapter around `evaluateOccurrenceMove`).
   * Required so whole-move previews never diverge from the real move engine or show 'free' when not ready.
   */
  evaluateCandidate: DragMoveCandidateEvaluator;
}

export type DragAvailabilitySource =
  | StudentDragAvailabilitySource
  | OccurrenceDragAvailabilitySource;

export interface DragAvailabilityCell {
  date: ISODate;
  /** Candidate start minute on the grid (e.g. 540 = 9:00). */
  startMin: number;
  /** Exclusive end minute of this single grid step (`startMin + slotMinutes`). */
  cellEndMin: number;
  /** Exclusive end minute of the candidate session (`startMin + durationMin`). */
  sessionEndMin: number;
  status: DragAvailabilityStatus;
  reasonCode: DragAvailabilityReasonCode;
  /** Primary concise, PII-free reason label for legend/hover preview. */
  reasonLabel: string;
  /** All distinct PII-free reason labels contributing to this cell's status. */
  reasons: readonly string[];
}

export interface DragAvailabilityRun {
  date: ISODate;
  /** Inclusive start minute of the first candidate cell in this contiguous run. */
  startMin: number;
  /** Exclusive end minute of the last candidate cell step in this contiguous run. */
  endMin: number;
  status: DragAvailabilityStatus;
  reasonCode: DragAvailabilityReasonCode;
  /** Primary concise, PII-free reason label for this run. */
  reasonLabel: string;
}

export interface DragAvailabilityDay {
  date: ISODate;
  isSchoolDay: boolean;
  closureLabel: string;
  cells: readonly DragAvailabilityCell[];
  runs: readonly DragAvailabilityRun[];
  counts: Record<DragAvailabilityStatus, number>;
}

export interface DragAvailabilityMap {
  mode: DragMoveMode;
  rangeStartMin: number;
  rangeEndMin: number;
  slotMinutes: number;
  /** Number of selected students evaluated (counts only, never PII). */
  selectedStudentCount: number;
  /** Number of selected students lacking painted availability info. */
  missingAvailabilityCount: number;
  days: Readonly<Record<ISODate, DragAvailabilityDay>>;
  counts: Record<DragAvailabilityStatus, number>;
}

export interface ComputeDragAvailabilityOptions {
  /** Ordered ISO dates for the visible week (typically Mon–Fri). */
  dayIsos: readonly ISODate[];
  /** Visible timeline start minute (e.g. `layout.range.startMin`). */
  rangeStartMin: number;
  /** Visible timeline end minute (e.g. `layout.range.endMin`). */
  rangeEndMin: number;
  /** Reference date ('YYYY-MM-DD') for undated dismissal cutoffs. Defaults to `todayISO()`. */
  asOf?: ISODate;
}

export const DRAG_AVAILABILITY_STATUS_LABELS: Readonly<Record<DragAvailabilityStatus, string>> = {
  free: 'Free',
  busy: 'Busy',
  unknown: 'Unknown',
  closed: 'Closed',
};

function emptyStatusCounts(): Record<DragAvailabilityStatus, number> {
  return { free: 0, busy: 0, unknown: 0, closed: 0 };
}

function uniqueNonEmpty(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Create the authoritative candidate evaluator for a single-student exact-date move,
 * delegating directly to `evaluateStudentMoveWithReadiness` (never duplicating move rules).
 */
export function createStudentMoveCandidateEvaluator(
  data: AppData,
  source: Pick<StudentDragAvailabilitySource, 'studentId' | 'sourcePlanId' | 'sourceDate'>,
  opts: Pick<StudentMoveOptions, 'asOf'> = {},
): DragMoveCandidateEvaluator {
  return (candidate) => {
    const result = evaluateStudentMoveWithReadiness(
      data,
      {
        studentId: source.studentId,
        sourcePlanId: source.sourcePlanId,
        sourceDate: source.sourceDate,
        destination: {
          kind: 'new-one-off',
          date: candidate.date,
          start: candidate.startMin,
          minutes: candidate.durationMin,
        },
      },
      opts,
    );
    return mapMoveEvaluationForDrag(result);
  };
}

function classifyBlockerCode(
  code: string,
): { reasonCode: DragAvailabilityReasonCode; label: string } {
  switch (code) {
    case 'no-op':
    case 'same-occurrence':
      return { reasonCode: 'current-slot', label: 'Current slot' };
    case 'student-dismissed-on-target':
      return { reasonCode: 'student-ineligible', label: 'Student dismissed' };
    case 'student-unenrolled-on-target':
      return { reasonCode: 'student-ineligible', label: 'Not enrolled' };
    case 'source-participant-logged':
    case 'source-occurrence-logged':
      return { reasonCode: 'readiness-blocked', label: 'Session already logged' };
    case 'source-participant-draft':
    case 'source-occurrence-draft':
      return { reasonCode: 'readiness-blocked', label: 'Draft in progress' };
    default:
      return { reasonCode: 'move-blocked', label: 'Move blocked' };
  }
}

function resolveSelectedStudentIds(
  data: AppData,
  source: DragAvailabilitySource,
  sourcePlan: PlannedSession | undefined,
  asOf: ISODate,
): string[] {
  if (source.mode === 'student') {
    return source.studentId ? [source.studentId] : [];
  }
  if (sourcePlan) {
    return effectivePlanStudentIds(data, sourcePlan, source.sourceDate, asOf);
  }
  return [];
}

function resolveDurationMin(
  source: DragAvailabilitySource,
  sourcePlan: PlannedSession | undefined,
): number {
  const raw =
    typeof source.durationMin === 'number' && Number.isFinite(source.durationMin) && source.durationMin > 0
      ? source.durationMin
      : sourcePlan && Number.isFinite(sourcePlan.minutes) && sourcePlan.minutes > 0
        ? sourcePlan.minutes
        : DEFAULT_EVENT_DURATION_MIN;
  return Math.max(1, Math.round(raw));
}

function mergeCellsIntoRuns(cells: readonly DragAvailabilityCell[]): DragAvailabilityRun[] {
  const runs: DragAvailabilityRun[] = [];
  for (const cell of cells) {
    const prev = runs[runs.length - 1];
    if (
      prev &&
      prev.endMin === cell.startMin &&
      prev.status === cell.status &&
      prev.reasonCode === cell.reasonCode &&
      prev.reasonLabel === cell.reasonLabel
    ) {
      prev.endMin = cell.cellEndMin;
    } else {
      runs.push({
        date: cell.date,
        startMin: cell.startMin,
        endMin: cell.cellEndMin,
        status: cell.status,
        reasonCode: cell.reasonCode,
        reasonLabel: cell.reasonLabel,
      });
    }
  }
  return runs;
}

/**
 * Compute the exact-date 15-minute candidate start availability map for a drag source across a week.
 * Call once when a drag begins (or when source/week/data changes) — never on pointer motion.
 */
export function computeDragAvailabilityMap(
  data: AppData,
  source: DragAvailabilitySource,
  options: ComputeDragAvailabilityOptions,
): DragAvailabilityMap {
  const asOf = options.asOf ?? todayISO();
  const slotMinutes = SLOT_MIN;
  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const schoolStartMin = schoolDay.start;
  const schoolEndMin = schoolDay.end;
  const { rangeStartMin, rangeEndMin } = options;

  const sourcePlan = data.plannedSessions.find((p) => p.id === source.sourcePlanId);
  const durationMin = resolveDurationMin(source, sourcePlan);
  const selectedStudentIds = resolveSelectedStudentIds(data, source, sourcePlan, asOf);
  const studentsById = new Map<string, Student>(data.students.map((s) => [s.id, s]));
  const selectedStudents: Student[] = [];
  for (const id of selectedStudentIds) {
    const s = studentsById.get(id);
    if (s) selectedStudents.push(s);
  }

  const missingAvailabilityCount = selectedStudents.filter((s) => !hasAvailabilityInfo(data, s)).length;
  const categoryNames = new Map<string, string>(data.availabilityCategories.map((c) => [c.id, c.name]));

  const evaluator: DragMoveCandidateEvaluator =
    source.mode === 'occurrence'
      ? source.evaluateCandidate
      : createStudentMoveCandidateEvaluator(data, source, { asOf });

  const tracker = data.settings.tracker;
  const days: Record<ISODate, DragAvailabilityDay> = {};
  const weekCounts = emptyStatusCounts();

  for (const date of options.dayIsos) {
    const parsed = parseISO(date);
    const schoolOpen = !!parsed && isSchoolDay(tracker, date);
    const closureLabel = parsed ? schoolClosureLabel(schoolClosureReason(tracker, date)) : 'Invalid date';
    const wd = weekdayOf(date);

    const cells: DragAvailabilityCell[] = [];
    const dayCounts = emptyStatusCounts();

    for (let startMin = rangeStartMin; startMin + slotMinutes <= rangeEndMin; startMin += slotMinutes) {
      const cellEndMin = startMin + slotMinutes;
      const sessionEndMin = startMin + durationMin;

      let status: DragAvailabilityStatus;
      let reasonCode: DragAvailabilityReasonCode;
      let reasons: string[];

      if (!schoolOpen || !wd) {
        status = 'closed';
        reasonCode = 'school-closed';
        reasons = [closureLabel || 'School closed'];
      } else if (startMin < schoolStartMin || sessionEndMin > schoolEndMin) {
        status = 'closed';
        reasonCode = 'outside-school-hours';
        reasons = ['Outside school hours'];
      } else {
        const evaluation = evaluator({ date, startMin, durationMin });

        if (evaluation.status === 'blocked') {
          const mapped = (evaluation.blockers ?? []).map((b) => classifyBlockerCode(b.code));
          status = 'busy';
          reasonCode = mapped[0]?.reasonCode ?? 'move-blocked';
          reasons = uniqueNonEmpty(mapped.map((m) => m.label));
        } else if (evaluation.status !== 'ready') {
          status = 'busy';
          const overrideReasons: string[] = [];
          let firstCode: DragAvailabilityReasonCode | null = null;

          for (const ov of evaluation.overrides ?? []) {
            if (ov.kind === 'clinician-booking') {
              firstCode ??= 'clinician-booked';
              overrideReasons.push('Clinician booked');
            } else if (ov.kind === 'timed-commitment') {
              firstCode ??= 'commitment-booked';
              overrideReasons.push(timedCommitmentLabel({ kind: ov.commitmentKind ?? 'meeting', tentative: !!ov.tentative }));
            } else if (ov.kind === 'student-booking') {
              firstCode ??= 'student-booked';
              overrideReasons.push('Already booked');
            } else if (ov.kind === 'availability') {
              firstCode ??= 'availability-conflict';
              overrideReasons.push(categoryNames.get(ov.categoryId!) || 'Class schedule conflict');
            } else {
              firstCode ??= 'move-blocked';
              overrideReasons.push('Schedule conflict');
            }
          }

          reasonCode = firstCode ?? 'move-blocked';
          reasons = uniqueNonEmpty(overrideReasons);
        } else {
          const outsidePaintedGrid =
            startMin < PAINTED_GRID_START_MIN || sessionEndMin > PAINTED_GRID_END_MIN;
          const unknownReasons: string[] = [];
          if (missingAvailabilityCount > 0) {
            unknownReasons.push(
              selectedStudents.length <= 1 || missingAvailabilityCount === selectedStudents.length
                ? 'Availability not painted'
                : `Availability not painted (${missingAvailabilityCount} of ${selectedStudents.length})`,
            );
          }
          if (outsidePaintedGrid) {
            unknownReasons.push('Outside painted availability grid');
          }

          if (unknownReasons.length > 0) {
            status = 'unknown';
            reasonCode =
              missingAvailabilityCount > 0 ? 'missing-availability' : 'outside-painted-grid';
            reasons = unknownReasons;
          } else {
            status = 'free';
            reasonCode = 'free';
            reasons = ['Free'];
          }
        }
      }

      const cell: DragAvailabilityCell = {
        date,
        startMin,
        cellEndMin,
        sessionEndMin,
        status,
        reasonCode,
        reasonLabel: reasons[0] ?? DRAG_AVAILABILITY_STATUS_LABELS[status],
        reasons,
      };
      cells.push(cell);
      dayCounts[status] += 1;
      weekCounts[status] += 1;
    }

    days[date] = {
      date,
      isSchoolDay: schoolOpen,
      closureLabel,
      cells,
      runs: mergeCellsIntoRuns(cells),
      counts: dayCounts,
    };
  }

  return {
    mode: source.mode,
    rangeStartMin,
    rangeEndMin,
    slotMinutes,
    selectedStudentCount: selectedStudentIds.length,
    missingAvailabilityCount,
    days,
    counts: weekCounts,
  };
}

/** O(1) candidate cell lookup for a snapped `(date, startMin)` during pointer hover — no recomputation. */
export function getDragAvailabilityCell(
  map: DragAvailabilityMap | null | undefined,
  date: ISODate | null | undefined,
  startMin: number | null | undefined,
): DragAvailabilityCell | null {
  if (!map || !date || typeof startMin !== 'number' || !Number.isFinite(startMin)) return null;
  const day = map.days[date];
  if (!day || day.cells.length === 0) return null;
  const index = Math.floor((startMin - map.rangeStartMin) / map.slotMinutes);
  if (index < 0 || index >= day.cells.length) return null;
  return day.cells[index] ?? null;
}

/** Format a concise, PII-free accessible summary for a hovered/previewed candidate cell. */
export function formatDragAvailabilityReason(
  cell: DragAvailabilityCell | null | undefined,
): string {
  if (!cell) return '';
  const statusWord = DRAG_AVAILABILITY_STATUS_LABELS[cell.status];
  const range = fmtRange(cell.startMin, cell.sessionEndMin - cell.startMin);
  if (cell.status === 'free') {
    return `${statusWord} · ${range}`;
  }
  const detail = cell.reasons.length > 0 ? cell.reasons.join(', ') : cell.reasonLabel;
  return `${statusWord} · ${detail} · ${range}`;
}
