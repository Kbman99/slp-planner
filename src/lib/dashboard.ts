// DASHBOARD tab calculations (pure functions of AppData + today).
import type { AppData, Student } from './types';
import { QUARTERS } from './types';
import type { NavParams, PageId } from './nav';
import { computeTracker } from './tracker';
import { caseloadEvalIepDue, iepMeetingStats, initialEvalDue, peerReviewDueCount, statusCounts } from './evals';
import { addDaysISO, fmtDowMD, fmtMD, toISO } from './dates';
import { activeStudents, fullName, personName } from './people';

/** Weekly service minutes as on the CASELOAD header (Monthly ÷ 4, Yearly ÷ 40). */
export function weeklyMinutes(s: Student): number {
  const m = s.serviceMinutes ?? 0;
  switch (s.perPeriod) {
    case 'Weekly':
    case '3:1 Model':
      return m;
    case 'Monthly':
      return m / 4;
    case 'Yearly':
      return m / 40;
    default:
      return 0;
  }
}

/** Monthly service minutes (Weekly × 4, 3:1 Model × 3, Monthly × 1, Yearly ÷ 10). */
export function monthlyMinutes(s: Student): number {
  const m = s.serviceMinutes ?? 0;
  switch (s.perPeriod) {
    case 'Weekly':
      return m * 4;
    case '3:1 Model':
      return m * 3;
    case 'Monthly':
      return m;
    case 'Yearly':
      return m / 10;
    default:
      return 0;
  }
}

/** MASCOT stage 0 (all caught up) … 4 (way behind, 31+). */
export function mascotStage(behind: number): number {
  if (behind <= 0) return 0;
  if (behind <= 5) return 1;
  if (behind <= 15) return 2;
  if (behind <= 30) return 3;
  return 4;
}

export type ComingTone = 'past' | 'today' | 'soon' | '';

export interface ComingItem {
  date: string;
  /** "⚠️ m/d" (past), "TODAY", or "ddd m/d" */
  dateLabel: string;
  text: string;
  tone: ComingTone;
  page: PageId;
  params?: NavParams;
}

export interface DashboardSummary {
  behind: number;
  mascot: number;
  caption: string;
  caseloadSize: number;
  speechOnly: number;
  minutesWeek: number;
  minutesMonth: number;
  triennials: number;
  speechDismissals: number;
  movedWithdrew: number;
  addedThisYear: number;
  caseloadEvalsDue60: number;
  initialEvalsDue60: number;
  iepRemainingMonth: number;
  evals: { completed: number; inProgress: number; notStarted: number };
  iepDone: number;
  iepRemaining: number;
  comingUp: ComingItem[];
}

export function computeDashboard(data: AppData, today: Date): DashboardSummary {
  const { settings } = data;
  const t = toISO(today);
  const iep = iepMeetingStats(data.iepMeetings, today);
  const e = addDaysISO(t, 14);
  const lo = addDaysISO(t, -180);
  const soon = addDaysISO(t, 5);

  const behind = computeTracker(data, today).rows.reduce((a, r) => a + r.owed, 0);
  const notDismissed = data.students.filter((s) => !s.dismissed);

  // COMING UP · NEXT 2 WEEKS
  const raw: Omit<ComingItem, 'dateLabel' | 'tone'>[] = [];
  const inRange = (d: string) => !!d && d >= lo && d <= e;
  for (const m of data.iepMeetings) {
    if (!m.done && inRange(m.date)) {
      const name = personName(data, m.person);
      raw.push({ date: m.date, text: `ARD${m.meetingType ? ` (${m.meetingType})` : ''} – ${name}`, page: 'iep' });
    }
  }
  for (const ev of data.caseloadEvals) {
    if (ev.status === 'Completed') continue;
    const name = personName(data, ev.studentId);
    if (inRange(ev.peerReviewBy))
      raw.push({ date: ev.peerReviewBy, text: `Send eval to peer review – ${name}`, page: 'caseloadEvals' });
    const due = caseloadEvalIepDue(ev, settings);
    if (inRange(due)) raw.push({ date: due, text: `Eval IEP due – ${name}`, page: 'caseloadEvals' });
  }
  for (const ev of data.initialEvals) {
    if (ev.status === 'Completed') continue;
    const name = fullName(ev);
    if (inRange(ev.peerReviewBy))
      raw.push({ date: ev.peerReviewBy, text: `Send initial eval to peer review – ${name}`, page: 'initialEvals' });
    const due = initialEvalDue(ev, settings);
    if (inRange(due)) raw.push({ date: due, text: `Initial eval due – ${name}`, page: 'initialEvals' });
  }
  for (const s of notDismissed) {
    const name = fullName(s);
    if (inRange(s.annualDue))
      raw.push({ date: s.annualDue, text: `Annual IEP due – ${name}`, page: 'caseload', params: { studentId: s.id } });
    if (inRange(s.triennialDue))
      raw.push({ date: s.triennialDue, text: `Triennial due – ${name}`, page: 'caseload', params: { studentId: s.id } });
  }
  QUARTERS.forEach((q, i) => {
    const d = settings.progressDue[q];
    if (d && d >= t && d <= e) raw.push({ date: d, text: `Q${i + 1} progress reports due`, page: 'progressReports' });
  });
  raw.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const comingUp: ComingItem[] = raw.map((r) => {
    const tone: ComingTone = r.date < t ? 'past' : r.date === t ? 'today' : r.date <= soon ? 'soon' : '';
    const dateLabel = tone === 'past' ? `⚠️ ${fmtMD(r.date)}` : tone === 'today' ? 'TODAY' : fmtDowMD(r.date);
    return { ...r, tone, dateLabel };
  });

  return {
    behind,
    mascot: mascotStage(behind),
    caption: behind === 0 ? 'All caught up! 🎉' : `${behind} session${behind === 1 ? '' : 's'} behind`,
    caseloadSize: activeStudents(data).length,
    speechOnly: data.students.filter((s) => s.speechOnly).length,
    minutesWeek: notDismissed.reduce((a, s) => a + weeklyMinutes(s), 0),
    minutesMonth: notDismissed.reduce((a, s) => a + monthlyMinutes(s), 0),
    triennials: data.students.filter((s) => s.meetingType.includes('Triennial')).length,
    speechDismissals: data.dismissals.filter((d) => d.reason === 'Dismissed from Speech').length,
    movedWithdrew: data.dismissals.filter((d) => d.reason === 'Moved / Withdrew').length,
    addedThisYear: data.students.filter((s) => s.howAdded && s.howAdded !== 'Returning').length,
    caseloadEvalsDue60: peerReviewDueCount(data.caseloadEvals, today),
    initialEvalsDue60: peerReviewDueCount(data.initialEvals, today),
    iepRemainingMonth: iep.thisMonth,
    evals: statusCounts([...data.caseloadEvals, ...data.initialEvals]),
    iepDone: iep.completed,
    iepRemaining: iep.remaining,
    comingUp,
  };
}
