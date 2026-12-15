// Pure exact-date drag availability projection for the Sessions week grid.
// Computes 15-minute candidate start cells, merged contiguous runs, and PII-free reason labels
// once per drag/source/week/data (never on pointer motion).
//
// Authoritative move-readiness parity:
// - Single-student moves reuse `evaluateStudentMoveWithReadiness` directly.
// - Whole-occurrence moves require a caller-supplied evaluator callback (adapter for future
//   `evaluateOccurrenceMove`) so there is never a second authoritative whole-move engine
//   and never a chance to show 'free' when the actual move is not ready.

import { schoolClosureLabel, schoolClosureReason } from './calendarEvents';
import { parseISO, todayISO } from './dates';
import {
  DEFAULT_SCHOOL_DAY,
  GRID_MIN,
  SCHEDULE_SLOTS,
  SCHEDULE_START,
  SLOT_MIN,
  canParticipateInPlans,
  dismissalCutoff,
  effectivePlanStudentIds,
  fmtRange,
  hasAvailabilityInfo,
  slotOf,
  studentDay,
  weekdayOf,
} from './schedule';
import { isSchoolDay } from './schoolDays';
import { timedCommitmentLabel, type TimedCommitmentKind } from './timedCommitments';
import { mapMoveOverride } from './sessionMoveShared';
import type { StudentMoveOptions, StudentMovePlanResult, StudentMoveReadinessGuard } from './sessionMove';
import { evaluateStudentMoveWithReadiness } from './sessionMoveReadiness';
import { DEFAULT_EVENT_DURATION_MIN } from './sessionWeekGridGeometry';
import type { AppData, ISODate, PlannedSession, Student, Weekday } from './types';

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

export interface DragMoveEvaluationOverride {
  kind: 'availability' | 'student-booking' | 'clinician-booking' | 'timed-commitment' | (string & {});
  categoryId?: string;
  message?: string;
  /** For 'timed-commitment': which kind of record holds the time (PII-free). */
  commitmentKind?: TimedCommitmentKind;
  /** For 'timed-commitment': a Tentative ARD (reported as tentative, never as settled). */
  tentative?: boolean;
}

/**
 * Minimal authoritative move decision shape compatible with `StudentMovePlanResult`
 * and future `evaluateOccurrenceMove` adapters.
 * A candidate cell can ONLY be marked 'free' when `status === 'ready'`, `canApply !== false`,
 * `requiresConfirmation !== true`, and both `blockers` and `overrides` are empty.
 */
export interface DragMoveCandidateEvaluation {
  status: 'ready' | 'needs-confirmation' | 'blocked';
  canApply?: boolean;
  requiresConfirmation?: boolean;
  blockers?: readonly DragMoveEvaluationBlocker[];
  overrides?: readonly DragMoveEvaluationOverride[];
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
  /** Optional evaluator override; defaults to `createStudentMoveCandidateEvaluator`. */
  evaluateCandidate?: DragMoveCandidateEvaluator;
}

export interface OccurrenceDragAvailabilitySource {
  mode: 'occurrence';
  sourcePlanId: string;
  sourceDate: ISODate;
  /** Optional explicit participant IDs; defaults to effective eligible participants on `sourceDate`. */
  studentIds?: readonly string[];
  /** Optional explicit duration in minutes; defaults to the source plan's duration. */
  durationMin?: number;
  /**
   * Authoritative whole-occurrence move evaluator (adapter around future `evaluateOccurrenceMove`).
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
  /** All distinct PII-free reason labels for this run. */
  reasons: readonly string[];
  /** Number of 15-minute candidate start cells merged into this run. */
  cellCount: number;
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
  sourcePlanId: string;
  sourceDate: ISODate;
  durationMin: number;
  rangeStartMin: number;
  rangeEndMin: number;
  slotMinutes: number;
  schoolStartMin: number;
  schoolEndMin: number;
  /** Number of selected students evaluated (counts only, never PII). */
  selectedStudentCount: number;
  /** Number of selected students lacking painted availability info. */
  missingAvailabilityCount: number;
  /** Ordered day ISOs included in this map. */
  dayIsos: readonly ISODate[];
  days: Readonly<Record<ISODate, DragAvailabilityDay>>;
  counts: Record<DragAvailabilityStatus, number>;
}

export interface ComputeDragAvailabilityOptions {
  /** Ordered ISO dates for the visible week (typically Mon–Fri). */
  dayIsos: readonly ISODate[];
  /** Visible timeline start minute (e.g. `layout.range.startMin`). Defaults to hour-floored school start. */
  rangeStartMin?: number;
  /** Visible timeline end minute (e.g. `layout.range.endMin`). Defaults to hour-ceiled school end. */
  rangeEndMin?: number;
  /** Candidate start increment in minutes. Defaults to `SLOT_MIN` (15). */
  slotMinutes?: number;
  /** Reference date ('YYYY-MM-DD') for undated dismissal cutoffs. Defaults to `todayISO()`. */
  asOf?: ISODate;
  /** Optional extra readiness guard composed into `evaluateStudentMoveWithReadiness` for student moves. */
  readinessGuard?: StudentMoveReadinessGuard;
}

const MINUTES_PER_DAY = 24 * 60;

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

function mapStudentMoveResult(result: StudentMovePlanResult): DragMoveCandidateEvaluation {
  return {
    status: result.status,
    canApply: result.canApply,
    requiresConfirmation: result.requiresConfirmation,
    blockers: result.blockers.map((b) => ({ code: b.code })),
    overrides: result.overrides.map(mapMoveOverride),
  };
}

/**
 * Create the authoritative candidate evaluator for a single-student exact-date move,
 * delegating directly to `evaluateStudentMoveWithReadiness` (never duplicating move rules).
 */
export function createStudentMoveCandidateEvaluator(
  data: AppData,
  source: Pick<StudentDragAvailabilitySource, 'studentId' | 'sourcePlanId' | 'sourceDate'>,
  opts: Pick<StudentMoveOptions, 'asOf' | 'readinessGuard'> = {},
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
    return mapStudentMoveResult(result);
  };
}

function isEvaluationReady(evaluation: DragMoveCandidateEvaluation | null | undefined): boolean {
  if (!evaluation || evaluation.status !== 'ready') return false;
  if (evaluation.canApply === false) return false;
  if (evaluation.requiresConfirmation === true) return false;
  if (evaluation.blockers && evaluation.blockers.length > 0) return false;
  if (evaluation.overrides && evaluation.overrides.length > 0) return false;
  return true;
}

function classifyBlockerCode(
  code: string,
  closureLabel: string,
): { reasonCode: DragAvailabilityReasonCode; label: string; isClosed?: boolean } {
  switch (code) {
    case 'target-not-school-day':
      return {
        reasonCode: 'school-closed',
        label: closureLabel || 'School closed',
        isClosed: true,
      };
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
    case 'target-occurrence-logged':
      return { reasonCode: 'readiness-blocked', label: 'Target already logged' };
    case 'target-occurrence-draft':
      return { reasonCode: 'readiness-blocked', label: 'Target has active draft' };
    case 'readiness-blocked':
      return { reasonCode: 'readiness-blocked', label: 'Already logged or drafted' };
    case 'invalid-time':
      return { reasonCode: 'outside-school-hours', label: 'Outside day bounds' };
    default:
      return { reasonCode: 'move-blocked', label: 'Move blocked' };
  }
}

function collectPaintedBusyCategories(
  students: readonly Student[],
  wd: Weekday,
  startMin: number,
  endMin: number,
  getStudentSlots: (student: Student, day: Weekday) => readonly string[],
  categoryNames: ReadonlyMap<string, string>,
): string[] {
  const fromSlot = Math.max(0, slotOf(startMin));
  const toSlot = Math.min(SCHEDULE_SLOTS - 1, slotOf(endMin - 1));
  if (fromSlot > toSlot) return [];

  const names: string[] = [];
  for (const student of students) {
    const slots = getStudentSlots(student, wd);
    for (let i = fromSlot; i <= toSlot; i++) {
      const catId = slots[i];
      if (!catId) continue;
      names.push(categoryNames.get(catId) || 'Class schedule conflict');
    }
  }
  return uniqueNonEmpty(names);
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
  if (source.studentIds) {
    return uniqueNonEmpty(source.studentIds);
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
      prev.cellCount += 1;
    } else {
      runs.push({
        date: cell.date,
        startMin: cell.startMin,
        endMin: cell.cellEndMin,
        status: cell.status,
        reasonCode: cell.reasonCode,
        reasonLabel: cell.reasonLabel,
        reasons: cell.reasons,
        cellCount: 1,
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
  const slotMinutes = Math.max(1, Math.round(options.slotMinutes ?? SLOT_MIN));
  const schoolDay = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const schoolStartMin = schoolDay.start;
  const schoolEndMin = schoolDay.end;

  const defaultRangeStart = Math.max(0, Math.floor(schoolStartMin / 60) * 60);
  const defaultRangeEnd = Math.min(MINUTES_PER_DAY, Math.max(defaultRangeStart + 60, Math.ceil(schoolEndMin / 60) * 60));

  const rangeStartMin =
    typeof options.rangeStartMin === 'number' && Number.isFinite(options.rangeStartMin)
      ? Math.max(0, Math.min(MINUTES_PER_DAY - slotMinutes, Math.round(options.rangeStartMin)))
      : defaultRangeStart;
  const rangeEndMin =
    typeof options.rangeEndMin === 'number' && Number.isFinite(options.rangeEndMin)
      ? Math.max(rangeStartMin + slotMinutes, Math.min(MINUTES_PER_DAY, Math.round(options.rangeEndMin)))
      : defaultRangeEnd;

  const sourcePlan = data.plannedSessions.find((p) => p.id === source.sourcePlanId);
  const durationMin = resolveDurationMin(source, sourcePlan);
  const selectedStudentIds = resolveSelectedStudentIds(data, source, sourcePlan, asOf);
  const studentsById = new Map<string, Student>(data.students.map((s) => [s.id, s]));
  const selectedStudents: Student[] = [];
  let hasMissingStudentRecord = false;
  for (const id of selectedStudentIds) {
    const s = studentsById.get(id);
    if (s) selectedStudents.push(s);
    else hasMissingStudentRecord = true;
  }

  const missingAvailabilityCount = selectedStudents.filter((s) => !hasAvailabilityInfo(data, s)).length;
  const categoryNames = new Map<string, string>(data.availabilityCategories.map((c) => [c.id, c.name]));

  // Cache per-(student, weekday) availability slots once per map build.
  const studentSlotCache = new Map<string, string[]>();
  const getStudentSlots = (student: Student, wd: Weekday): readonly string[] => {
    const key = `${student.id}:${wd}`;
    let cached = studentSlotCache.get(key);
    if (!cached) {
      cached = studentDay(data, student, wd).slots;
      studentSlotCache.set(key, cached);
    }
    return cached;
  };

  const evaluator: DragMoveCandidateEvaluator | null =
    typeof source.evaluateCandidate === 'function'
      ? source.evaluateCandidate
      : source.mode === 'student'
        ? createStudentMoveCandidateEvaluator(data, source, {
            asOf,
            readinessGuard: options.readinessGuard,
          })
        : null;

  const tracker = data.settings.tracker;
  const days: Record<ISODate, DragAvailabilityDay> = {};
  const weekCounts = emptyStatusCounts();

  for (const date of options.dayIsos) {
    const parsed = parseISO(date);
    const schoolOpen = !!parsed && isSchoolDay(tracker, date);
    const closureLabel = parsed ? schoolClosureLabel(schoolClosureReason(tracker, date)) : 'Invalid date';
    const wd = weekdayOf(date);

    // Precompute student eligibility on this exact date once per day.
    let dayIneligibleReason: string | null = null;
    if (selectedStudentIds.length === 0 || hasMissingStudentRecord) {
      dayIneligibleReason = 'No eligible students';
    } else if (parsed) {
      for (const student of selectedStudents) {
        const cutoff = dismissalCutoff(data, student, asOf);
        if (cutoff && date >= cutoff) {
          dayIneligibleReason = 'Student dismissed';
          break;
        }
        if (!canParticipateInPlans(data, student, date, asOf)) {
          dayIneligibleReason = 'Not enrolled';
          break;
        }
      }
    }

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
      } else if (!evaluator) {
        status = 'busy';
        reasonCode = 'move-blocked';
        reasons = ['Move evaluator unavailable'];
      } else {
        const evaluation = evaluator({ date, startMin, durationMin });

        if (!isEvaluationReady(evaluation)) {
          if (evaluation?.status === 'blocked') {
            const blockerList = evaluation.blockers ?? [];
            const mapped = blockerList.map((b) => classifyBlockerCode(b.code, closureLabel));
            const closedBlocker = mapped.find((m) => m.isClosed);
            if (closedBlocker) {
              status = 'closed';
              reasonCode = 'school-closed';
              reasons = [closedBlocker.label];
            } else {
              status = 'busy';
              reasonCode = mapped[0]?.reasonCode ?? 'move-blocked';
              reasons = uniqueNonEmpty(mapped.map((m) => m.label));
              if (reasons.length === 0) reasons = ['Move blocked'];
            }
          } else {
            // 'needs-confirmation' or any non-ready result -> never show 'free'.
            status = 'busy';
            const overrides = evaluation?.overrides ?? [];
            const paintedCategories = collectPaintedBusyCategories(
              selectedStudents,
              wd,
              startMin,
              sessionEndMin,
              getStudentSlots,
              categoryNames,
            );
            const overrideReasons: string[] = [];
            let firstCode: DragAvailabilityReasonCode | null = null;

            for (const ov of overrides) {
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
                if (ov.categoryId) {
                  overrideReasons.push(categoryNames.get(ov.categoryId) || 'Class schedule conflict');
                } else if (paintedCategories.length > 0) {
                  overrideReasons.push(...paintedCategories);
                } else {
                  overrideReasons.push('Class schedule conflict');
                }
              } else {
                firstCode ??= 'move-blocked';
                overrideReasons.push('Schedule conflict');
              }
            }

            reasonCode = firstCode ?? (paintedCategories.length > 0 ? 'availability-conflict' : 'move-blocked');
            reasons = uniqueNonEmpty(
              overrideReasons.length > 0
                ? overrideReasons
                : paintedCategories.length > 0
                  ? paintedCategories
                  : ['Schedule conflict'],
            );
          }
        } else if (dayIneligibleReason) {
          // Defensive parity: never mark 'free' if any selected student is ineligible on this date.
          status = 'busy';
          reasonCode = 'student-ineligible';
          reasons = [dayIneligibleReason];
        } else {
          // Evaluator returned 'ready': verify painted availability across all selected students
          // and check whether any part of [startMin, sessionEndMin) is unverified/unknown.
          const paintedCategories = collectPaintedBusyCategories(
            selectedStudents,
            wd,
            startMin,
            sessionEndMin,
            getStudentSlots,
            categoryNames,
          );
          if (paintedCategories.length > 0) {
            status = 'busy';
            reasonCode = 'availability-conflict';
            reasons = paintedCategories;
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
    sourcePlanId: source.sourcePlanId,
    sourceDate: source.sourceDate,
    durationMin,
    rangeStartMin,
    rangeEndMin,
    slotMinutes,
    schoolStartMin,
    schoolEndMin,
    selectedStudentCount: selectedStudentIds.length,
    missingAvailabilityCount,
    dayIsos: [...options.dayIsos],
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
