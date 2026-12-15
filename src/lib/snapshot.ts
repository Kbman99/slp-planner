// STUDENT SNAPSHOT tab calculations (pure functions of AppData + today).
import type { AppData, CaregiverContact, Goal, Quarter, SessionLog, Settings, Student } from './types';
import { ATTENDANCE_OPTIONS, LEVEL_OPTIONS, levelText, QUARTERS, RATING_OPTIONS, SUPPORT_OPTIONS } from './types';
import { computeTracker, type TrackerRow } from './tracker';
import { addDaysISO, diffDays, fmtDate, fmtShort, parseISO, schoolYearStart, toISO, validISO } from './dates';
import { caregiverNames, createPersonIndex, fullName, hasDirectServiceFrequency, isConsultOnly, parseScore, pendingEnrollment } from './people';
import { goalCriterion, goalTitle, isClosedGoal } from './goalProgress';
import { nextStudentProgressAction, type StudentProgressAction } from './progressReports';

export type SnapPeriod = Quarter | 'year';
export const SNAP_PERIODS: SnapPeriod[] = [...QUARTERS, 'year'];
export const periodLabel = (p: SnapPeriod) => (p === 'year' ? 'Whole Year' : p.toUpperCase());

/**
 * Reporting range of a quarter: Q1 = Jul 1 (year of the Q1 due date) → q1 due; Qn = previous due + 1 → qn due;
 * Whole Year = Jul 1 → q4 due.
 */
export function periodRange(settings: Settings, p: SnapPeriod, today: Date): { from: string; to: string } {
  const due = settings.progressDue;
  const q1 = parseISO(due.q1);
  const jul1 = toISO(q1 ? new Date(q1.getFullYear(), 6, 1) : schoolYearStart(today));
  const yearEnd = due.q4 || addDaysISO(jul1, 364);
  switch (p) {
    case 'q1':
      return { from: jul1, to: due.q1 || yearEnd };
    case 'q2':
      return { from: addDaysISO(due.q1, 1) || jul1, to: due.q2 || yearEnd };
    case 'q3':
      return { from: addDaysISO(due.q2, 1) || jul1, to: due.q3 || yearEnd };
    case 'q4':
      return { from: addDaysISO(due.q3, 1) || jul1, to: yearEnd };
    case 'year':
      return { from: jul1, to: yearEnd };
  }
}

/** The quarter whose reporting period contains today (first due date ≥ today), else Whole Year. */
export function currentPeriod(settings: Settings, today: Date): SnapPeriod {
  const t = toISO(today);
  return QUARTERS.find((q) => settings.progressDue[q] && settings.progressDue[q] >= t) ?? 'year';
}

/** One goal slot of a session log that targeted a goal. */
export interface GoalEntry {
  date: string;
  score: string;
  /** parseScore(score); null when blank or not numeric */
  value: number | null;
  level: string;
  position?: string;
  rating: string;
  support: string;
}

export interface GoalSummary {
  goal: Goal;
  from: string;
  to: string;
  sessions: number;
  /** rounded average of numeric scores, null when none */
  avg: number | null;
  cnt: number;
  points: { date: string; value: number }[];
  /** "Word: 80% (3) · Phrase: 60% (2)" or "—" */
  byLevel: string;
  latestRating: string;
  latestSupport: string;
  criterion: number | null;
  making: string;
  met: string;
  comment: string;
  /** every slot that targeted this goal in [from, to], by date */
  entries: GoalEntry[];
}

const avgOf = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const VALID_RATINGS = new Map<string, string>(RATING_OPTIONS.map((v) => [v.toLowerCase(), v]));
const VALID_SUPPORTS = new Map<string, string>(SUPPORT_OPTIONS.map((v) => [v.toLowerCase(), v]));

function supportedOption(raw: string | null | undefined, allowed: ReadonlyMap<string, string>): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed ? (allowed.get(trimmed.toLowerCase()) ?? '') : '';
}

function summarizeGoal(goal: Goal, logs: SessionLog[], range: { from: string; to: string }, first: string): GoalSummary {
  const from = goal.start && goal.start > range.from ? goal.start : range.from;
  const to = goal.end && goal.end < range.to ? goal.end : range.to;
  let sessions = 0;
  const entries: GoalEntry[] = [];
  for (const l of logs) {
    if (!l.date || l.date < from || l.date > to) continue;
    let hit = false;
    for (const g of l.goals) {
      if (g.goalId !== goal.id) continue;
      hit = true;
      entries.push({ date: l.date, score: g.score, value: parseScore(g.score), level: g.level, ...(g.position ? { position: g.position } : {}), rating: g.rating, support: g.support });
    }
    if (hit) sessions++;
  }

  const scored = entries.filter((e) => e.value !== null) as (GoalEntry & { value: number })[];
  const v = scored.map((e) => e.value);
  const cnt = v.length;
  const avg = cnt ? Math.round(avgOf(v)) : null;
  const mn = cnt ? Math.round(Math.min(...v)) : 0;
  const mx = cnt ? Math.round(Math.max(...v)) : 0;
  const k = Math.floor(cnt / 2);
  const pa = k ? Math.round(avgOf(v.slice(0, k))) : 0;
  const pb = cnt - k ? Math.round(avgOf(v.slice(k))) : 0;
  const lt = cnt ? Math.round(avgOf(v.slice(cnt - Math.min(3, cnt)))) : 0;
  const t = goalCriterion(goal.fullGoal);

  // By level: only slots with a score typed; averages use the numeric ones.
  const lv = new Map<string, number[]>();
  for (const e of entries) {
    if (!e.score.trim()) continue;
    const key = e.level || 'No level';
    if (!lv.has(key)) lv.set(key, []);
    if (e.value !== null) lv.get(key)!.push(e.value);
  }
  const order: string[] = [...LEVEL_OPTIONS, 'No level'];
  const levelParts = order
    .filter((o) => lv.get(o)?.length)
    .map((o) => {
      const xs = lv.get(o)!;
      return `${o}: ${Math.round(avgOf(xs))}% (${xs.length})`;
    });
  const byLevel = levelParts.length ? levelParts.join(' · ') : '—';
  const singleLevel = levelParts.length === 1 && !byLevel.startsWith('No level') ? byLevel.split(':')[0].toLowerCase() : '';

  let latestRating = '';
  let latestSupport = '';
  let ratingDate = '';
  let supportDate = '';
  for (const e of entries) {
    const d = validISO(e.date);
    if (!d) continue;
    const rating = supportedOption(e.rating, VALID_RATINGS);
    if (rating && d >= ratingDate) [latestRating, ratingDate] = [rating, d];
    const support = supportedOption(e.support, VALID_SUPPORTS);
    if (support && d >= supportDate) [latestSupport, supportDate] = [support, d];
  }

  const making =
    sessions === 0
      ? '—'
      : cnt === 0
        ? 'Review (no scores)'
        : cnt < 3
          ? `Review (only ${plural(cnt, 'score')})`
          : (t !== null && lt >= t) || pb >= pa
            ? 'Yes'
            : 'No';

  const met =
    goal.status === 'Mastered'
      ? 'Mastered'
      : goal.status === 'Discontinued'
        ? 'Discontinued'
        : sessions === 0
          ? 'Not Yet Addressed'
          : t !== null && cnt >= 3 && lt >= t
            ? 'Mastered (verify)'
            : 'In Progress';

  let comment: string;
  if (sessions === 0) {
    comment = `${first} was not targeted on this goal during this reporting period.`;
  } else {
    comment = `During this reporting period, ${first} was targeted on this goal in ${plural(sessions, 'session')}.`;
    if (cnt === 0) {
      comment += ' No accuracy data were recorded this period.';
    } else {
      comment += ` ${first} achieved an average of ${avg}% accuracy${singleLevel ? ` at the ${singleLevel} level` : ''}`;
      comment += `${mn !== mx ? ` (range: ${mn}–${mx}%)` : ''} across ${plural(cnt, 'data point')}.`;
      if (!singleLevel && levelParts.length > 1) comment += ` Accuracy by level: ${levelParts.join('; ')}.`;
      if (cnt >= 3) {
        if (pb - pa >= 5) comment += ` Accuracy increased over the reporting period (from an average of ${pa}% to ${pb}%).`;
        else if (pa - pb >= 5)
          comment += ` Accuracy decreased over the reporting period (from an average of ${pa}% to ${pb}%).`;
        else comment += ' Performance remained consistent across the reporting period.';
      }
      if (latestSupport)
        comment +=
          latestSupport.toLowerCase() === 'independent'
            ? ' Most recent data reflect independent performance.'
            : ` Most recent data reflect ${latestSupport.toLowerCase()} support.`;
      if (t !== null)
        comment +=
          cnt >= 3 && lt >= t
            ? ` Recent performance meets the goal criterion of ${t}%.`
            : ` The goal criterion is ${t}% accuracy.`;
    }
  }

  return {
    goal,
    from,
    to,
    sessions,
    avg,
    cnt,
    points: scored.map((e) => ({ date: e.date, value: e.value })),
    byLevel,
    latestRating,
    latestSupport,
    criterion: t,
    making,
    met,
    comment,
    entries,
  };
}

/** Every goal of a student that was open in the range, summarized, in goal order. `first` is the name used in the text. */
export function goalSummaries(data: AppData, studentId: string, first: string, range: { from: string; to: string }): GoalSummary[] {
  const logs = data.sessionLogs
    .filter((l) => l.studentId === studentId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return data.goals
    .filter((g) => g.studentId === studentId && (!g.start || g.start <= range.to) && (!g.end || g.end >= range.from))
    .sort((a, b) => a.goal.localeCompare(b.goal) || a.start.localeCompare(b.start))
    .map((g) => summarizeGoal(g, logs, range, first));
}

/** All caregiver contacts for a student (including contacts logged under a promoted initial eval), newest first. */
export function studentCaregiverContacts(data: AppData, studentId: string): CaregiverContact[] {
  const people = createPersonIndex(data);
  return data.caregiverContacts
    .filter((c) => people.studentId(c.person) === studentId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

/** "m/d/yyyy · in N days" / "m/d/yyyy · N days ago" / "—" (the sheet's IEP & DATES lines). */
export function dueLine(iso: string, today: Date): string {
  const d = parseISO(iso);
  if (!d) return '—';
  const n = diffDays(today, d);
  return `${fmtDate(d)}  ·  ${n >= 0 ? `in ${n} days` : `${-n} days ago`}`;
}

export type GoalCoverageStatus = 'no_sessions' | 'no_scores' | 'limited_scores' | 'sufficient';

export interface GoalCoverageItem {
  goalId: string;
  label: string;
  sessions: number;
  numericScores: number;
  status: GoalCoverageStatus;
}

/** Measurement coverage across active goals in the selected report period (missing/limited data, not clinical judgment). */
export interface GoalMeasurementCoverage {
  from: string;
  to: string;
  activeGoals: number;
  closedGoals: number;
  untargeted: GoalCoverageItem[];
  unscored: GoalCoverageItem[];
  limited: GoalCoverageItem[];
  sufficient: GoalCoverageItem[];
  /** Goal-targeted session entries across active goals in [from, to]. */
  totalObservations: number;
  /** Parseable numeric scores across active goals in [from, to]. */
  numericObservations: number;
  /** Active goals with fewer than 3 numeric scores (untargeted + unscored + limited). */
  needingData: number;
}

export type ServiceCoverageStatus = 'active' | 'pending_enrollment' | 'dismissed' | 'unscheduled' | 'consult';

/** Year-to-date service delivery and open makeup review derived from Session Tracker. */
export interface ServiceDeliveryReview {
  from: string;
  to: string;
  status: ServiceCoverageStatus;
  expected: number;
  done: number;
  excused: number;
  makeupsDone: number;
  owed: number;
  weekExpected: number;
  weekLogged: number;
  weekLeft: number;
  pendingNote: string;
}

export interface Snapshot {
  student: Student;
  first: string;
  period: SnapPeriod;
  label: string;
  from: string;
  to: string;
  /** attendance counts in range, ATTENDANCE_OPTIONS order */
  attendance: [string, number][];
  attendanceTotal: number;
  tracker: TrackerRow | null;
  lastContact: string;
  contactsInRange: number;
  recentContacts: string[];
  nextProgressDue: string;
  progressAction: StudentProgressAction;
  /** Reporting window of the next outstanding progress report quarter, when applicable. */
  progressActionRange: { from: string; to: string } | null;
  goalCoverage: GoalMeasurementCoverage;
  serviceCoverage: ServiceDeliveryReview;
  goals: GoalSummary[];
  /** last 10 sessions in range, newest first */
  recentSessions: SessionLog[];
  exportText: string;
}

function summarizeGoalCoverage(goals: GoalSummary[], from: string, to: string): GoalMeasurementCoverage {
  const untargeted: GoalCoverageItem[] = [];
  const unscored: GoalCoverageItem[] = [];
  const limited: GoalCoverageItem[] = [];
  const sufficient: GoalCoverageItem[] = [];
  let closedGoals = 0;
  let totalObservations = 0;
  let numericObservations = 0;

  for (const g of goals) {
    if (isClosedGoal(g.goal)) {
      closedGoals++;
      continue;
    }
    totalObservations += g.entries.length;
    numericObservations += g.cnt;
    const status: GoalCoverageStatus =
      g.sessions === 0 ? 'no_sessions' : g.cnt === 0 ? 'no_scores' : g.cnt < 3 ? 'limited_scores' : 'sufficient';
    const item: GoalCoverageItem = {
      goalId: g.goal.id,
      label: goalTitle(g.goal),
      sessions: g.sessions,
      numericScores: g.cnt,
      status,
    };
    if (status === 'no_sessions') untargeted.push(item);
    else if (status === 'no_scores') unscored.push(item);
    else if (status === 'limited_scores') limited.push(item);
    else sufficient.push(item);
  }

  const activeGoals = untargeted.length + unscored.length + limited.length + sufficient.length;
  return {
    from,
    to,
    activeGoals,
    closedGoals,
    untargeted,
    unscored,
    limited,
    sufficient,
    totalObservations,
    numericObservations,
    needingData: untargeted.length + unscored.length + limited.length,
  };
}

function summarizeServiceCoverage(
  student: Student,
  trackerRow: TrackerRow | null,
  weekType: string,
  firstMonday: string,
  todayStr: string,
): ServiceDeliveryReview {
  const start = student.enrolledDate || student.dateAdded;
  const from = firstMonday ? (start && start > firstMonday ? start : firstMonday) : start || '';
  const pendingNote = pendingEnrollment(student, todayStr);

  if (student.dismissed) {
    return {
      from,
      to: todayStr,
      status: 'dismissed',
      expected: 0,
      done: 0,
      excused: 0,
      makeupsDone: 0,
      owed: 0,
      weekExpected: 0,
      weekLogged: 0,
      weekLeft: 0,
      pendingNote: '',
    };
  }
  if (pendingNote) {
    return {
      from,
      to: todayStr,
      status: 'pending_enrollment',
      expected: 0,
      done: 0,
      excused: 0,
      makeupsDone: 0,
      owed: 0,
      weekExpected: 0,
      weekLogged: 0,
      weekLeft: 0,
      pendingNote,
    };
  }
  if (isConsultOnly(student)) {
    return {
      from,
      to: todayStr,
      status: 'consult',
      expected: 0,
      done: trackerRow?.done ?? 0,
      excused: trackerRow?.excused ?? 0,
      makeupsDone: trackerRow?.makeupsDone ?? 0,
      owed: 0,
      weekExpected: 0,
      weekLogged: trackerRow?.weekLogged ?? 0,
      weekLeft: 0,
      pendingNote: '',
    };
  }
  if (!hasDirectServiceFrequency(student) || !trackerRow) {
    return {
      from,
      to: todayStr,
      status: 'unscheduled',
      expected: 0,
      done: trackerRow?.done ?? 0,
      excused: trackerRow?.excused ?? 0,
      makeupsDone: trackerRow?.makeupsDone ?? 0,
      owed: 0,
      weekExpected: 0,
      weekLogged: trackerRow?.weekLogged ?? 0,
      weekLeft: 0,
      pendingNote: '',
    };
  }
  const weekLeft = weekType === 'No School' ? 0 : Math.max(0, trackerRow.weekExpected - trackerRow.weekLogged);
  return {
    from,
    to: todayStr,
    status: 'active',
    expected: trackerRow.expected,
    done: trackerRow.done,
    excused: trackerRow.excused,
    makeupsDone: trackerRow.makeupsDone,
    owed: trackerRow.owed,
    weekExpected: trackerRow.weekExpected,
    weekLogged: trackerRow.weekLogged,
    weekLeft,
    pendingNote: '',
  };
}

export function computeSnapshot(data: AppData, studentId: string, period: SnapPeriod, today: Date): Snapshot | null {
  const student = data.students.find((s) => s.id === studentId);
  if (!student) return null;
  const first = student.firstName || fullName(student).split(' ')[0] || '';
  const label = periodLabel(period);
  const { from, to } = periodRange(data.settings, period, today);
  const t = toISO(today);

  const logs = data.sessionLogs
    .filter((l) => l.studentId === studentId)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const inRange = logs.filter((l) => l.date && l.date >= from && l.date <= to);

  const counts = new Map<string, number>();
  for (const l of inRange) if (l.attendance) counts.set(l.attendance, (counts.get(l.attendance) ?? 0) + 1);
  const known: string[] = [...ATTENDANCE_OPTIONS];
  const attendance = [...counts].sort((a, b) => {
    const ia = known.indexOf(a[0]);
    const ib = known.indexOf(b[0]);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const attendanceTotal = attendance.reduce((a, [, n]) => a + n, 0);

  // Caregiver contacts logged for this student (directly or under the initial eval it came from).
  const contacts = studentCaregiverContacts(data, studentId).filter((c) => parseISO(c.date) !== null);
  const lc = contacts[0];
  const lcDate = lc ? parseISO(lc.date) : null;
  const lastContact = lc && lcDate
    ? `${fmtDate(lcDate)}  ·  ${diffDays(lcDate, today)} days ago${lc.contactType ? `  ·  ${lc.contactType}` : ''}`
    : 'No contacts logged yet';
  const recentContacts = contacts.slice(0, 3).map((c) => {
    const cg = caregiverNames(data, c.person);
    const tx = `${fmtShort(c.date)}  ·  ${c.contactType}${cg && cg !== 'No caregiver found' ? ` w/ ${cg}` : ''}${c.notes ? ` — ${c.notes}` : ''}`;
    return tx.length > 120 ? `${tx.slice(0, 117)}…` : tx;
  });

  const progressAction = nextStudentProgressAction(data, student, today);
  const progressActionRange =
    progressAction.status === 'action' ? periodRange(data.settings, progressAction.quarter, today) : null;
  const nextProgressDue = progressAction.summary;

  const goals = goalSummaries(data, studentId, first, { from, to });
  const goalCoverage = summarizeGoalCoverage(goals, from, to);

  const trackerResult = computeTracker(data, today);
  const tracker = trackerResult.rows.find((r) => r.studentId === studentId) ?? null;
  const serviceCoverage = summarizeServiceCoverage(
    student,
    tracker,
    trackerResult.weekType,
    data.settings.tracker.firstMonday,
    t,
  );

  const attText = attendance.length ? attendance.map(([a, n]) => `${a} ${n}`).join(', ') : 'none logged';
  const goalBlocks = goals.map((s) => {
    const lines = [`${s.goal.goal.toUpperCase()} (${s.goal.nickname})`];
    if (s.goal.fullGoal) lines.push(`Goal: ${s.goal.fullGoal}`);
    lines.push(
      `Sessions targeted: ${s.sessions} | Avg: ${s.avg === null ? '—' : `${s.avg}%`} from ${s.cnt} scores | By level: ${s.byLevel}`,
    );
    lines.push(`Latest rating: ${s.latestRating || '—'} | Latest support: ${s.latestSupport || '—'}`);
    const entryText = s.entries.length
      ? s.entries
          .map((e, i) => `#${i + 1} ${[e.score || 'no score', levelText(e), e.rating, e.support].filter(Boolean).join(', ')}`)
          .join('; ')
      : 'none logged';
    lines.push(`Session data in order (score, level, rating, support): ${entryText}`);
    return lines.join('\n');
  });
  const notes = inRange
    .filter((l) => l.notes || l.groupNotes)
    .map((l) => [l.groupNotes && `Group: ${l.groupNotes}`, l.notes].filter(Boolean).join(' / '));
  const exportText =
    `PROGRESS REPORT DATA: ${first}, ${label}\nAttendance: ${attText}\n\n` +
    (goalBlocks.length ? goalBlocks.join('\n\n') : 'No goals found') +
    `\n\nSession notes: ${notes.length ? notes.join('; ') : 'none'}`;

  return {
    student,
    first,
    period,
    label,
    from,
    to,
    attendance,
    attendanceTotal,
    tracker,
    lastContact,
    contactsInRange: contacts.filter((c) => c.date >= from && c.date <= to).length,
    recentContacts,
    nextProgressDue,
    progressAction,
    progressActionRange,
    goalCoverage,
    serviceCoverage,
    goals,
    recentSessions: inRange.slice(-10).reverse(),
    exportText,
  };
}
