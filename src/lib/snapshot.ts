// STUDENT SNAPSHOT tab calculations (pure functions of AppData + today).
import type { AppData, Goal, Quarter, SessionLog, Settings, Student } from './types';
import { ATTENDANCE_OPTIONS, LEVEL_OPTIONS, QUARTERS } from './types';
import { computeTracker, type TrackerRow } from './tracker';
import { addDaysISO, diffDays, fmtDate, fmtShort, parseISO, schoolYearStart, toISO } from './dates';
import { caregiverNames, fullName, parseScore } from './people';
import { goalCriterion } from './goalProgress';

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
      entries.push({ date: l.date, score: g.score, value: parseScore(g.score), level: g.level, rating: g.rating, support: g.support });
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
    if (e.rating && e.date > ratingDate) [latestRating, ratingDate] = [e.rating, e.date];
    if (e.support && e.date > supportDate) [latestSupport, supportDate] = [e.support, e.date];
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
  const logs = data.sessionLogs.filter((l) => l.studentId === studentId).sort((a, b) => a.date.localeCompare(b.date));
  return data.goals
    .filter((g) => g.studentId === studentId && (!g.start || g.start <= range.to) && (!g.end || g.end >= range.from))
    .sort((a, b) => a.goal.localeCompare(b.goal) || a.start.localeCompare(b.start))
    .map((g) => summarizeGoal(g, logs, range, first));
}

/** "m/d/yyyy · in N days" / "m/d/yyyy · N days ago" / "—" (the sheet's IEP & DATES lines). */
export function dueLine(iso: string, today: Date): string {
  const d = parseISO(iso);
  if (!d) return '—';
  const n = diffDays(today, d);
  return `${fmtDate(d)}  ·  ${n >= 0 ? `in ${n} days` : `${-n} days ago`}`;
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
  goals: GoalSummary[];
  /** last 10 sessions in range, newest first */
  recentSessions: SessionLog[];
  exportText: string;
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
  const ids = new Set([studentId, ...data.initialEvals.filter((e) => e.addedStudentId === studentId).map((e) => e.id)]);
  const contacts = data.caregiverContacts
    .filter((c) => ids.has(c.person) && c.date)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const lc = contacts[0];
  const lastContact = lc
    ? `${fmtDate(lc.date)}  ·  ${diffDays(parseISO(lc.date)!, today)} days ago${lc.contactType ? `  ·  ${lc.contactType}` : ''}`
    : 'No contacts logged yet';
  const recentContacts = contacts.slice(0, 3).map((c) => {
    const cg = caregiverNames(data, c.person);
    const tx = `${fmtShort(c.date)}  ·  ${c.contactType}${cg && cg !== 'No caregiver found' ? ` w/ ${cg}` : ''}${c.notes ? ` — ${c.notes}` : ''}`;
    return tx.length > 120 ? `${tx.slice(0, 117)}…` : tx;
  });

  const nextDue = QUARTERS.map((q) => data.settings.progressDue[q])
    .filter((d) => d && d >= t)
    .sort()[0];
  const nextProgressDue = nextDue ? `${fmtDate(nextDue)}  ·  in ${diffDays(today, parseISO(nextDue)!)} days` : '—';

  const goals = goalSummaries(data, studentId, first, { from, to });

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
          .map((e, i) => `#${i + 1} ${[e.score || 'no score', e.level, e.rating, e.support].filter(Boolean).join(', ')}`)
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
    tracker: computeTracker(data, today).rows.find((r) => r.studentId === studentId) ?? null,
    lastContact,
    contactsInRange: data.caregiverContacts.filter((c) => ids.has(c.person) && c.date >= from && c.date <= to).length,
    recentContacts,
    nextProgressDue,
    goals,
    recentSessions: inRange.slice(-10).reverse(),
    exportText,
  };
}
