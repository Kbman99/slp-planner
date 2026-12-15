import type { ProjectedWeekEvent } from './sessionWeekProjection';
import { targetLabel, legalLabel, ardMark, cycleMark, initialMark, peerMark, reevalMark, revisionMark, reedMark, transferMark, type DueMark } from './dueMarks';
// DASHBOARD tab calculations (pure functions of AppData + today).
import type { AppData, Quarter, Student } from './types';
import { QUARTERS } from './types';
import type { NavParams, PageId } from './nav';
import { computeTracker, weekStreak, type WeekType } from './tracker';
import {
  caseloadEvalStage,
  reevalArdOwed,
  checklistProgress,
  evalDone,
  iepChecklistProgress,
  iepMeetingStats,
  initialArdLegal,
  initialReportCopyDue,
  iepCopyOwed,
  noticeBy,
  reportFinished,
  transferIepDue,
  transferIepEstimated,
  initialEvalStage,
  quarterSummary,
  stageCounts,
  type EvalStage,
} from './evals';
import { buildCaseloadEvalAgenda } from './caseloadEvalAgenda';
import { inBillingLog, monthRange, WHOLE_YEAR } from './billing';
import { addDays, addDaysISO, diffDays, fmtDowMD, fmtMD, isBirthday, parseISO, schoolYearStart, toISO } from './dates';
import { activeStudents, canHaveSessions, createPersonIndex, hasServiceFrequency, listName, personName, weeklyMinutes } from './people';

export { weeklyMinutes };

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

export type ComingTone = 'past' | 'today' | 'soon' | '';

export interface ComingItem {
  date: string;
  /** "m/d" (past), "Today", or "ddd m/d" */
  dateLabel: string;
  mark?: DueMark;
  text: string;
  tone: ComingTone;
  page: PageId;
  params?: NavParams;
}

/** A named line in a dashboard list: who, a short note, and the page it opens. */
export interface DashEntry {
  key: string;
  name: string;
  /** ISO date the entry is about ('' when none). */
  date: string;
  dateLabel: string;
  mark?: DueMark;
  note: string;
  tone: ComingTone;
  page: PageId;
  params?: NavParams;
}

export interface DashboardSummary {
  /** This week: sessions logged (capped per student at what's expected) of sessions expected. */
  weekLogged: number;
  weekExpected: number;
  /** Sessions still to see this week, and who (caseload order). */
  toSee: number;
  toSeeList: { studentId: string; name: string; left: number }[];
  /** Makeups still owed beyond this week's sessions, to fit in before the week ends. */
  makeupsLeft: number;
  /** Makeups owed in total, and who owes the most first. */
  behind: number;
  owedList: { studentId: string; name: string; owed: number }[];
  /** Type of the current week ('' outside the school year). */
  weekType: WeekType | '';
  /** Direct weeks in a row with everyone seen (see weekStreak). */
  streak: number;
  caseloadSize: number;
  /** Active students with a session frequency (or Consult only) configured. */
  scheduledCount: number;
  /** Active students missing a session frequency so weekly expectations can be set up. */
  unscheduledStudents: { studentId: string; name: string }[];
  speechOnly: number;
  minutesWeek: number;
  minutesMonth: number;
  /** Active students per grade, in the grade list's order. */
  byGrade: { grade: string; count: number }[];
  triennials: number;
  speechDismissals: number;
  movedWithdrew: number;
  addedThisYear: number;
  /** Caseload and initial evals by derived stage. */
  evals: Record<EvalStage, number>;
  /** Overdue, today and the next few days: the callout. */
  attention: ComingItem[];
  /** The rest of the next two weeks. */
  comingUp: ComingItem[];
  /** Upcoming IEP meetings (not done, today or later), soonest first. */
  meetings: DashEntry[];
  meetingsLeftMonth: number;
  /** Open caseload and initial evals due within 60 days (overdue included), soonest first. */
  evalsDue: DashEntry[];
  /** The quarter whose progress reports are due next (null after the last due date). */
  progress: {
    quarter: number;
    due: string;
    daysLeft: number;
    expected: number;
    written: number;
    sent: number;
  } | null;
  /** Logged sessions this school year not marked billed (what the Billing Log shows by default). */
  notBilled: number;
  /** Active students with no caregiver contact logged since the current quarter began. */
  noContact: { studentId: string; name: string }[];
  /** First day of the quarter used for noContact ('' outside the school year). */
  quarterStart: string;
  /** Birthdays in the next seven days. */
  birthdays: DashEntry[];
}

const byDate = <T extends { date: string }>(a: T, b: T) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

function toneOf(date: string, t: string, soon: string): ComingTone {
  return date < t ? 'past' : date === t ? 'today' : date <= soon ? 'soon' : '';
}

function labelOf(date: string, tone: ComingTone): string {
  return tone === 'past' ? fmtMD(date) : tone === 'today' ? 'Today' : fmtDowMD(date);
}

/** The quarter whose progress reports are due next, with the day after the previous due date as its start. */
function currentQuarter(data: AppData, t: string, today: Date): { q: Quarter; index: number; start: string } | null {
  const due = data.settings.progressDue;
  const index = QUARTERS.findIndex((q) => due[q] && due[q] >= t);
  if (index < 0) return null;
  const prev = index > 0 ? due[QUARTERS[index - 1]] : '';
  const start = prev ? addDaysISO(prev, 1) : data.settings.tracker.firstMonday || toISO(schoolYearStart(today));
  return { q: QUARTERS[index], index, start };
}

export function computeDashboard(data: AppData, today: Date): DashboardSummary {
  const { settings } = data;
  const t = toISO(today);
  const iep = iepMeetingStats(data.iepMeetings, today);
  const e = addDaysISO(t, 14);
  const lo = addDaysISO(t, -180);
  const soon = addDaysISO(t, 5);
  const in60 = addDaysISO(t, 60);

  const tracker = computeTracker(data, today);
  const active = activeStudents(data);
  const notDismissed = data.students.filter((s) => !s.dismissed);

  // COMING UP · NEXT 2 WEEKS (plus anything overdue from the last six months)
  const raw: Omit<ComingItem, 'dateLabel' | 'tone'>[] = [];
  const urgentManual: ComingItem[] = [];
  const inRange = (d: string) => !!d && d >= lo && d <= e;
  for (const m of data.iepMeetings) {
    const name = personName(data, m.person);
    const notice = noticeBy(data, m).date;
    if (inRange(notice) && m.date >= t) raw.push({ date: notice, text: `Send ARD notice – ${name}`, page: 'iep' });
    const copy = iepCopyOwed(data, m)?.due ?? '';
    if (inRange(copy)) raw.push({ date: copy, text: `Send parents the finished IEP – ${name}`, page: 'iep' });
    if (!m.done && inRange(m.date)) {
      raw.push({ date: m.date, text: `ARD${m.meetingType ? ` (${m.meetingType})` : ''}${name ? ` – ${name}` : ''}`, page: 'iep' });
    }
  }
  for (const ev of data.caseloadEvals) {
    if (evalDone(ev)) continue;
    const name = personName(data, ev.studentId);
    const params = { evalId: ev.id };
    const peer = peerMark(ev, data, t);
    if (!reportFinished(ev) && inRange(peer.shown)) raw.push({ date: peer.shown, mark: peer, text: `Ask for peer review – ${name}`, page: 'caseloadEvals', params });
    const mark = reevalMark(ev, data, t);
    if (inRange(mark.shown)) raw.push({ date: mark.shown, mark, text: `Eval report due – ${name}`, page: 'caseloadEvals', params });
  }
  for (const ev of data.initialEvals) {
    if (evalDone(ev)) continue;
    const name = listName(data, ev);
    const params = { evalId: ev.id };
    const peer = peerMark(ev, data, t);
    if (ev.consentDate && !reportFinished(ev) && inRange(peer.shown)) raw.push({ date: peer.shown, mark: peer, text: `Ask for peer review (initial eval) – ${name}`, page: 'initialEvals', params });
    const ard = !!reportFinished(ev);
    const ardLegal = ard ? initialArdLegal(ev, settings, t) : null;
    if (ardLegal?.summerEsy) {
      const scheduled = data.iepMeetings.some(
        (m) => m.meetingType === 'Initial' && m.date && (m.person === ev.id || (!!ev.addedStudentId && m.person === ev.addedStudentId)),
      );
      if (!scheduled) {
        urgentManual.push({ date: '', dateLabel: 'ASAP', text: `Initial ARD (summer ESY) – ${name}`, tone: 'soon', page: 'iep' });
      }
    } else {
      const mark = ard ? ardMark(ev, settings, t) : initialMark(ev, settings, t);
      // Only legal dates carry the label; targets are calendar days and never estimated.
      const est = mark.shown === mark.legal && mark.estimated ? ' (estimated)' : '';
      if (inRange(mark.shown)) raw.push({ date: mark.shown, mark, text: `${ard ? 'Initial ARD' : 'Initial eval'} due${est} – ${name}`, page: 'initialEvals', params });
    }
    const copy = ev.reportSentDate ? '' : initialReportCopyDue(data, ev);
    if (inRange(copy)) raw.push({ date: copy, text: `Give parents the eval report – ${name}`, page: 'initialEvals', params });
  }
  for (const s of notDismissed) {
    const name = listName(data, s);
    const annual = cycleMark(s, 'annual', t);
    if (inRange(annual.shown))
      raw.push({ date: annual.shown, mark: annual, text: `Annual IEP due – ${name}`, page: 'caseload', params: { studentId: s.id } });
    const triennial = cycleMark(s, 'triennial', t);
    if (inRange(triennial.shown))
      raw.push({ date: triennial.shown, mark: triennial, text: `Triennial due – ${name}`, page: 'caseload', params: { studentId: s.id } });
    const revision = reevalArdOwed(data, s.id, t);
    if (revision && inRange(revision.due)) raw.push({ date: revision.due, mark: revisionMark(revision.due, settings, t), text: `Revision ARD due – ${name}`, page: 'iep', params: { studentId: s.id } });
    const transfer = transferIepDue(s, settings);
    // The mark says "Est. legal" when the school calendar can't settle the count yet.
    if (inRange(transfer)) raw.push({ date: transfer, mark: transferMark(transfer, transferIepEstimated(s, settings), t, s.transferAbsences), text: `Transfer IEP due – ${name}`, page: 'caseload', params: { studentId: s.id } });
  }
  for (const need of buildCaseloadEvalAgenda(data, t).needs) {
    if (inRange(need.reedBy))
      raw.push({ date: need.reedBy, mark: reedMark(need.reedBy, t), text: `Recommended REED target – ${listName(data, need.student)}`, page: 'caseloadEvals' });
  }
  QUARTERS.forEach((q, i) => {
    const d = settings.progressDue[q];
    if (d && d >= t && d <= e) raw.push({ date: d, text: `Q${i + 1} progress reports due`, page: 'progressReports' });
  });
  raw.sort(byDate);
  const attention: ComingItem[] = [...urgentManual];
  const comingUp: ComingItem[] = [];
  for (const r of raw) {
    const tone = r.mark?.passed && !r.mark.overdue && r.date < t ? 'soon' : toneOf(r.date, t, soon);
    (tone ? attention : comingUp).push({ ...r, tone, dateLabel: labelOf(r.date, tone) });
  }

  // NEXT IEP MEETINGS
  const meetings: DashEntry[] = data.iepMeetings
    .filter((m) => !m.done && m.date >= t)
    .sort(byDate)
    .map((m) => {
      const prep = iepChecklistProgress(data, m);
      const tone = toneOf(m.date, t, soon);
      const kind = [m.meetingType, m.status].filter(Boolean).join(', ');
      return {
        key: m.id,
        name: personName(data, m.person) || 'No student picked',
        date: m.date,
        dateLabel: labelOf(m.date, tone),
        note: `${kind ? `${kind} · ` : ''}${m.ready || prep.value === prep.max ? 'Ready' : `prep ${prep.value} of ${prep.max}`}`,
        tone,
        page: 'iep',
      };
    });

  // EVALS DUE IN 60 DAYS
  const evalsDue: DashEntry[] = [];
  const evalEntry = (key: string, name: string, mark: DueMark, stage: EvalStage, prep: { value: number; max: number }, page: PageId, kind: string) => {
    const due = mark.shown;
    const tone = mark.passed && !mark.overdue && due < t ? 'soon' : toneOf(due, t, soon);
    evalsDue.push({
      key,
      name,
      date: due, mark,
      dateLabel: labelOf(due, tone),
      note: `${kind} · ${stage === 'consent' ? 'waiting on consent' : stage === 'decision' ? 'decision needed' : `${prep.value} of ${prep.max} done`}`,
      tone,
      page,
      params: { evalId: key },
    });
  };
  for (const ev of data.caseloadEvals) {
    const mark = reevalMark(ev, data, t);
    if (evalDone(ev) || !mark.shown || mark.shown > in60) continue;
    evalEntry(ev.id, personName(data, ev.studentId), mark, caseloadEvalStage(ev), checklistProgress(ev.checklist), 'caseloadEvals', 'Re-eval');
  }
  for (const ev of data.initialEvals) {
    const ard = !!reportFinished(ev);
    const mark = ard ? ardMark(ev, settings, t) : initialMark(ev, settings, t);
    if (evalDone(ev) || !mark.shown || mark.shown > in60) continue;
    evalEntry(ev.id, listName(data, ev), mark, initialEvalStage(ev), checklistProgress(ev.checklist), 'initialEvals', ard ? 'Initial ARD' : 'Initial');
  }
  evalsDue.sort(byDate);

  // PROGRESS REPORTS + CAREGIVER CONTACTS this quarter
  const cq = currentQuarter(data, t, today);
  let progress: DashboardSummary['progress'] = null;
  const noContact: DashboardSummary['noContact'] = [];
  if (cq) {
    const qs = quarterSummary(data, cq.q);
    progress = {
      quarter: cq.index + 1,
      due: qs.due,
      daysLeft: diffDays(today, parseISO(qs.due) ?? today),
      expected: qs.expected,
      written: qs.written,
      sent: qs.sent,
    };
    const people = createPersonIndex(data);
    const contacted = new Set<string>();
    for (const c of data.caregiverContacts) {
      if (c.date >= cq.start && c.date <= t) {
        const sid = people.studentId(c.person);
        if (sid) contacted.add(sid);
      }
    }
    for (const s of active) if (canHaveSessions(s, t) && !contacted.has(s.id)) noContact.push({ studentId: s.id, name: listName(data, s) });
  }

  // NOT BILLED (the Billing Log's default view: whole school year, not billed yet)
  const [bs, be] = monthRange(WHOLE_YEAR, today);
  const notBilled = data.sessionLogs.filter(
    (l) => !l.billed && !!l.date && l.date >= bs && l.date <= be && inBillingLog(l),
  ).length;

  // BIRTHDAYS in the next seven days
  const birthdays: DashEntry[] = [];
  for (const s of active) {
    const dob = parseISO(s.dob);
    if (!dob) continue;
    for (let k = 0; k < 7; k++) {
      const d = addDays(today, k);
      const date = toISO(d);
      if (!isBirthday(s.dob, date)) continue;
      const tone: ComingTone = k === 0 ? 'today' : '';
      birthdays.push({
        key: s.id,
        name: listName(data, s),
        date,
        dateLabel: k === 0 ? 'Today' : fmtDowMD(d),
        note: `turns ${d.getFullYear() - dob.getFullYear()}`,
        tone,
        page: 'caseload',
        params: { studentId: s.id },
      });
      break;
    }
  }
  birthdays.sort(byDate);

  // CASELOAD BY GRADE
  const gradeCounts = new Map<string, number>();
  for (const s of active) {
    const g = s.grade || 'No grade';
    gradeCounts.set(g, (gradeCounts.get(g) ?? 0) + 1);
  }
  const order = settings.lists.grade;
  const rank = (g: string) => {
    const i = order.indexOf(g);
    return i < 0 ? order.length : i;
  };
  const byGrade = [...gradeCounts]
    .map(([grade, count]) => ({ grade, count }))
    .sort((a, b) => rank(a.grade) - rank(b.grade) || a.grade.localeCompare(b.grade));

  const enrolledActive = active.filter((s) => canHaveSessions(s, t));
  const unscheduledStudents = enrolledActive
    .filter((s) => !hasServiceFrequency(s))
    .map((s) => ({ studentId: s.id, name: listName(data, s) }));

  return {
    weekLogged: tracker.rows.reduce((a, r) => a + Math.min(r.weekLogged, r.weekExpected), 0),
    weekExpected: tracker.rows.reduce((a, r) => a + r.weekExpected, 0),
    toSee: tracker.toSee.reduce((a, s) => a + s.left, 0),
    toSeeList: tracker.toSee,
    makeupsLeft: tracker.rows.reduce((a, r) => a + r.makeupsLeft, 0),
    behind: tracker.rows.reduce((a, r) => a + r.owed, 0),
    weekType: tracker.weekType,
    streak: weekStreak(data, today),
    owedList: tracker.rows
      .filter((r) => r.owed > 0)
      .sort((a, b) => b.owed - a.owed)
      .map((r) => ({ studentId: r.studentId, name: r.name, owed: r.owed })),
    caseloadSize: active.length,
    scheduledCount: enrolledActive.length - unscheduledStudents.length,
    unscheduledStudents,
    speechOnly: active.filter((s) => s.speechOnly).length,
    minutesWeek: notDismissed.filter((s) => canHaveSessions(s, t)).reduce((a, s) => a + weeklyMinutes(s), 0),
    minutesMonth: notDismissed.filter((s) => canHaveSessions(s, t)).reduce((a, s) => a + monthlyMinutes(s), 0),
    byGrade,
    triennials: data.students.filter((s) => s.meetingType.includes('Triennial')).length,
    speechDismissals: data.dismissals.filter((d) => d.reason === 'Dismissed from Speech').length,
    movedWithdrew: data.dismissals.filter((d) => d.reason === 'Moved / Withdrew').length,
    addedThisYear: data.students.filter((s) => s.howAdded && s.howAdded !== 'Returning').length,
    evals: stageCounts([...data.caseloadEvals, ...data.initialEvals]),
    attention,
    comingUp,
    meetings,
    meetingsLeftMonth: iep.thisMonth,
    evalsDue,
    progress,
    notBilled,
    noContact,
    quarterStart: cq?.start ?? '',
    birthdays,
  };
}


/** Only outstanding planned occurrences can be next. Saved groups and drafts have their own actions. */
export function nextSession(events: ProjectedWeekEvent[], now: Date, closure?: string) {
  const date = toISO(now);
  if (now.getDay() === 0 || now.getDay() === 6) return { message: 'Weekend', event: null };
  if (closure) return { message: closure, event: null };
  const minute = now.getHours() * 60 + now.getMinutes();
  const plans = events.filter(e => e.date === date && e.startMin != null &&
    Object.values(e.actionTargets).some(t => t.kind === 'log-plan'));
  const event = plans.filter(e => e.startMin! + (e.durationMin || 1) > minute)
    .sort((a, b) => a.startMin! - b.startMin!)[0];
  if (!event) {
    const hasSessions = events.some(e => e.date === date);
    return { message: hasSessions ? 'No more sessions scheduled today' : 'No sessions today', event: null };
  }
  const until = event.startMin! - minute;
  const message = until <= 0 ? 'In progress' : until < 60 ? `Next · In ${until} minute${until === 1 ? '' : 's'}` : 'Next session';
  return { message, event };
}

export function deadlinePair(mark: DueMark) {
  return [
    mark.target && mark.target !== mark.legal ? { label: targetLabel(mark), date: mark.target } : null,
    mark.legal ? { label: legalLabel(mark), date: mark.legal } : null,
  ];
}
