// Shared Progress Reports workflow logic used by ProgressReports and Student Snapshot.
import { diffDays, fmtDate, parseISO, toISO } from './dates';
import { reportExpected } from './evals';
import { pendingEnrollment } from './people';
import { QUARTERS, type AppData, type ProgressReportMark, type Quarter, type Student } from './types';

export const QUARTER_INFO: Record<Quarter, { label: string; short: string }> = {
  q1: { label: '1st quarter', short: 'Q1' },
  q2: { label: '2nd quarter', short: 'Q2' },
  q3: { label: '3rd quarter', short: 'Q3' },
  q4: { label: '4th quarter', short: 'Q4' },
};

export const EMPTY_PROGRESS_MARK: ProgressReportMark = { written: false, entered: false, sent: false, notes: '' };

/** True when the report has been entered in the district system (older files without `entered` fall back to `sent`). */
export const isProgressEntered = (mark?: ProgressReportMark): boolean => Boolean(mark?.entered ?? mark?.sent);

/** True when the SLP is the case manager and also responsible for sending the progress report to caregivers. */
export const slpSendsProgressReport = (student: Pick<Student, 'speechOnly'>): boolean => Boolean(student.speechOnly);

/** Workflow state of one student's progress report for one quarter. */
export type ProgressReportStep = 'write' | 'enter' | 'send' | 'done' | 'not_expected';

/**
 * Matches the Progress Reports page checklist:
 * - Not expected when dismissed, not enrolled, or added/enrolled after the quarter's due date.
 * - Otherwise: unwritten → 'write', not yet entered in system → 'enter',
 *   case-managed (speech-only) and not yet sent → 'send', else → 'done'.
 */
export function progressReportStep(student: Student, due: string, mark?: ProgressReportMark): ProgressReportStep {
  if (!reportExpected(student, due)) return 'not_expected';
  if (!mark?.written) return 'write';
  if (!isProgressEntered(mark)) return 'enter';
  if (slpSendsProgressReport(student) && !mark.sent) return 'send';
  return 'done';
}

/** First quarter with a due date on or after today, else Q4 (default selection on Progress Reports). */
export function defaultProgressQuarter(due: Record<Quarter, string>, today: Date): Quarter {
  const t = toISO(today);
  return QUARTERS.find((q) => due[q] && due[q] >= t) ?? 'q4';
}

export type ProgressUrgency = 'overdue' | 'soon' | 'upcoming' | 'unscheduled';

export type StudentProgressAction =
  | {
      status: 'action';
      quarter: Quarter;
      quarterLabel: string;
      step: 'write' | 'enter' | 'send';
      due: string;
      /** Days from today until due (negative when overdue); null when no due date is set. */
      daysUntil: number | null;
      urgency: ProgressUrgency;
      expectedCount: number;
      doneCount: number;
      outstandingCount: number;
      summary: string;
    }
  | {
      status: 'all_done';
      expectedCount: number;
      doneCount: number;
      summary: string;
    }
  | {
      status: 'not_expected';
      reason: string;
      summary: string;
    };

const pluralDays = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

function formatDuePhrase(due: string, delta: number | null): string {
  if (!due || delta === null) return 'No due date set';
  if (delta < 0) return `Overdue · ${fmtDate(due)} · ${pluralDays(-delta)} late`;
  if (delta === 0) return `Due today (${fmtDate(due)})`;
  return `Due ${fmtDate(due)} · in ${pluralDays(delta)}`;
}

/**
 * Next outstanding progress-report action for a student, using the same eligibility and written/sent
 * rules as the Progress Reports page.
 *
 * Prioritizes scheduled outstanding quarters by due date (so overdue reports surface first),
 * then falls back to unscheduled outstanding quarters in Q1–Q4 order.
 */
export function nextStudentProgressAction(data: AppData, student: Student, today: Date): StudentProgressAction {
  const todayStr = toISO(today);
  const marks = data.progressReports[student.id] ?? {};
  const dueMap = data.settings.progressDue;

  let expectedCount = 0;
  let doneCount = 0;
  const outstanding: { quarter: Quarter; step: 'write' | 'enter' | 'send'; due: string; order: number }[] = [];

  QUARTERS.forEach((quarter, order) => {
    const due = dueMap[quarter] || '';
    const step = progressReportStep(student, due, marks[quarter]);
    if (step === 'not_expected') return;
    expectedCount++;
    if (step === 'done') {
      doneCount++;
    } else {
      outstanding.push({ quarter, step, due, order });
    }
  });

  if (expectedCount === 0) {
    const pending = pendingEnrollment(student, todayStr);
    const reason = student.dismissed ? 'Dismissed' : pending || 'No reports expected this year';
    return {
      status: 'not_expected',
      reason,
      summary: `Not expected (${reason})`,
    };
  }

  if (outstanding.length === 0) {
    const tail = slpSendsProgressReport(student) ? 'written, entered, and sent' : 'written and entered';
    return {
      status: 'all_done',
      expectedCount,
      doneCount,
      summary: expectedCount === 1 ? `1 expected report ${tail}` : `All ${expectedCount} expected reports ${tail}`,
    };
  }

  // Scheduled quarters first (earliest due date first, putting overdue before upcoming),
  // then unscheduled quarters in Q1–Q4 order.
  outstanding.sort((a, b) => {
    if (a.due && b.due) return a.due.localeCompare(b.due) || a.order - b.order;
    if (a.due) return -1;
    if (b.due) return 1;
    return a.order - b.order;
  });

  const next = outstanding[0]!;
  const dueDate = parseISO(next.due);
  const delta = dueDate ? diffDays(today, dueDate) : null;
  const urgency: ProgressUrgency =
    delta === null ? 'unscheduled' : delta < 0 ? 'overdue' : delta <= 14 ? 'soon' : 'upcoming';
  const quarterLabel = QUARTER_INFO[next.quarter].short;
  const verb = next.step === 'write' ? 'Write' : next.step === 'enter' ? 'Enter' : 'Send';
  const summary = `${verb} ${quarterLabel} · ${formatDuePhrase(next.due, delta)}`;

  return {
    status: 'action',
    quarter: next.quarter,
    quarterLabel,
    step: next.step,
    due: next.due,
    daysUntil: delta,
    urgency,
    expectedCount,
    doneCount,
    outstandingCount: outstanding.length,
    summary,
  };
}
