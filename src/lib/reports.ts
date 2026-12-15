import { cycleMark, dueText, reedMark, reevalMark, type DueMark } from './dueMarks';
// Printable reports and spreadsheet exports. Pure functions: AppData + options in, paper-shaped content out.
import { WEEKDAY_NAMES, ageNow, fmtDate, fmtDowMD, toISO } from './dates';
import { isServedLog, progressNote } from './billing';
import { buildCaseloadEvalAgenda } from './caseloadEvalAgenda';
import { evalDone, transferIepDue } from './evals';
import { canHaveSessions, caregiverNames, findPerson, fullName, initials, listName, parseScore, personName, sortStudents } from './people';
import { fmtClock, planDays } from './schedule';
import { goalSummaries, type GoalSummary } from './snapshot';
import { computeTracker } from './tracker';
import { WEEKDAYS, levelText, type AppData, type Goal, type InitialEval, type ObjectiveScore, type SessionLog, type Student } from './types';

export type ReportId =
  | 'progress' | 'sessions' | 'glance'
  | 'attendance' | 'serviceTime' | 'schedule'
  | 'dates' | 'dataSheet'
  | 'caregiverContacts' | 'staffContacts'
  | 'sessionData';

export type ReportSwitch = 'details' | 'summary' | 'chart' | 'scores' | 'groupNotes';

export interface ReportDef {
  id: ReportId;
  label: string;
  hint: string;
  /** Who it can be narrowed to. 'student' needs at least one picked; the others cover everyone until narrowed. */
  who: 'student' | 'caseload' | 'person' | 'staff';
  range: boolean;
  switches?: ReportSwitch[];
  /** Filters by contact type. */
  contactType?: boolean;
  /** Has a blank-row count. */
  blankRows?: boolean;
  /** Made for a spreadsheet, not for paper. */
  sheetOnly?: boolean;
}

export const REPORT_GROUPS: { title: string; reports: ReportDef[] }[] = [
  {
    title: 'Progress',
    reports: [
      { id: 'progress', label: 'Progress by goal', hint: 'Averages, a chart and a written summary for each goal', who: 'student', range: true, switches: ['summary', 'chart', 'scores', 'details'] },
      { id: 'sessions', label: 'Session notes', hint: 'Every session in date order, with scores and notes', who: 'student', range: true, switches: ['groupNotes', 'details'] },
      { id: 'glance', label: 'Student at a glance', hint: 'One page: services, dates and goals', who: 'student', range: false, switches: ['details'] },
    ],
  },
  {
    title: 'Services',
    reports: [
      { id: 'attendance', label: 'Attendance', hint: 'Sessions attended, missed and why, with minutes', who: 'student', range: true, switches: ['details'] },
      { id: 'serviceTime', label: 'Sessions owed', hint: 'Expected, done and owed so far this year', who: 'caseload', range: false },
      { id: 'schedule', label: 'Weekly schedule', hint: 'Pull-out times by teacher, ready to hand over', who: 'caseload', range: false },
    ],
  },
  {
    title: 'Paperwork',
    reports: [
      { id: 'dates', label: 'IEP and eval dates', hint: 'Who is due and when, soonest first', who: 'caseload', range: false },
      { id: 'dataSheet', label: 'Data sheets', hint: 'Blank sheets with each student’s goals, for pen and paper', who: 'student', range: false, switches: ['details'], blankRows: true },
    ],
  },
  {
    title: 'Contacts',
    reports: [
      { id: 'caregiverContacts', label: 'Caregiver contact log', hint: 'Calls, emails and notes home', who: 'person', range: true, contactType: true },
      { id: 'staffContacts', label: 'Staff contact log', hint: 'Conversations with teachers and staff', who: 'staff', range: true, contactType: true },
    ],
  },
  {
    title: 'Spreadsheet',
    reports: [
      { id: 'sessionData', label: 'Session data', hint: 'One row per goal worked on, for billing or Medicaid forms', who: 'caseload', range: true, switches: ['groupNotes'], sheetOnly: true },
    ],
  },
];
const DEFS = REPORT_GROUPS.flatMap((g) => g.reports);
export const reportDef = (id: string | undefined): ReportDef => DEFS.find((d) => d.id === id) ?? DEFS[0];

export interface ReportOptions extends Record<ReportSwitch, boolean> {
  /** Student, person or staff ids; empty = everyone (nobody for a 'student' report). */
  who: string[];
  from: string;
  to: string;
  /** "A.G." in place of student names, and no birthday, ID number or family names. */
  initials: boolean;
  contactType: string;
  /** Blank rows on a data sheet. */
  rows: number;
}

export interface ReportTable {
  columns: { label: string; num?: boolean; nowrap?: boolean }[];
  rows: string[][];
}

export type ReportBlock =
  | { kind: 'heading'; text: string; aside?: string }
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: { text: string; sub: string[] }[]; numbered?: boolean }
  | { kind: 'facts'; items: [string, string][] }
  | { kind: 'chart'; points: { date: string; value: number }[]; from: string; to: string; target: number | null }
  | { kind: 'table'; table: ReportTable; blank?: boolean };

/** One printed document: each sheet starts a new page. */
export interface ReportSheet {
  key: string;
  /** The student or teacher it is about; '' for a caseload-wide sheet. */
  subject: string;
  facts: [string, string][];
  blocks: ReportBlock[];
}

export interface Report {
  title: string;
  /** "8/17/2026 – 12/18/2026", or '' when the report has no date range. */
  range: string;
  sheets: ReportSheet[];
  csv: ReportTable | null;
  /** Why there is nothing to show; '' when there is. */
  empty: string;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const pct = (v: number) => `${Math.round(v)}%`;
const num = (v: number | null) => (v === null ? '' : String(v));
const join = (parts: (string | false | null | undefined)[], sep = ', ') => parts.filter(Boolean).join(sep);
const col = (label: string, extra: { num?: boolean; nowrap?: boolean } = {}) => ({ label, ...extra });
const cols = (...labels: string[]) => labels.map((l) => col(l));
/** Short values that read badly when split over two lines: names, dates, contact types. */
const tight = (...labels: string[]) => labels.map((l) => col(l, { nowrap: true }));
const DATE = col('Date', { nowrap: true });
const attended = (l: SessionLog) => l.attendance === 'Present' || l.attendance === 'Makeup';
/** A score as read on paper: "80%", or "8/10 (80%)". */
const scoreText = (score: string) => {
  const v = parseScore(score);
  return v === null ? score : score.includes('/') ? `${score} (${pct(v)})` : pct(v);
};

/** What every report needs: the data, the options, and names written the way the options ask. */
class Ctx {
  readonly t: string;
  /** Students with a name, by last name. */
  readonly everyone: Student[];
  readonly students: Student[];
  readonly goalName: Map<string, string>;
  private logsByStudent?: Map<string, SessionLog[]>;
  private allLogsByStudent?: Map<string, SessionLog[]>;
  private goalsByStudent?: Map<string, Goal[]>;
  private objectiveTexts?: Map<string, Map<string, string>>;
  private rowNames = new Map<string, string>();

  constructor(readonly data: AppData, readonly o: ReportOptions, readonly today: Date, readonly def: ReportDef) {
    this.t = toISO(today);
    this.everyone = sortStudents(data.students.filter((s) => s.firstName || s.lastName));
    const whoSet = o.who.length ? new Set(o.who) : null;
    this.students = whoSet ? this.everyone.filter((s) => whoSet.has(s.id)) : def.who === 'student' ? [] : this.everyone.filter((s) => !s.dismissed);
    this.goalName = new Map(data.goals.map((g) => [g.id, join([g.goal, g.nickname], ': ')]));
  }

  inRange = (d: string) => Boolean(d) && d >= this.o.from && d <= this.o.to;
  name = (p: { firstName: string; lastName: string }) => (this.o.initials ? initials(p) : fullName(p));

  /** In-range logs for a selected student, sorted by date while preserving original order for same-date sessions. */
  logs = (s: Student): SessionLog[] => {
    if (!this.logsByStudent) {
      const byStudent = new Map<string, SessionLog[]>();
      const wanted = new Set(this.students.map((x) => x.id));
      for (const l of this.data.sessionLogs) {
        if (!wanted.has(l.studentId) || !this.inRange(l.date)) continue;
        const list = byStudent.get(l.studentId);
        if (list) list.push(l);
        else byStudent.set(l.studentId, [l]);
      }
      for (const list of byStudent.values()) list.sort((a, b) => a.date.localeCompare(b.date));
      this.logsByStudent = byStudent;
    }
    return this.logsByStudent.get(s.id) ?? [];
  };

  /** All logs for a selected student in original order (used when goals narrow the date range). */
  studentLogs = (studentId: string): SessionLog[] => {
    if (!this.allLogsByStudent) {
      const byStudent = new Map<string, SessionLog[]>();
      const wanted = new Set(this.students.map((x) => x.id));
      for (const l of this.data.sessionLogs) {
        if (!wanted.has(l.studentId)) continue;
        const list = byStudent.get(l.studentId);
        if (list) list.push(l);
        else byStudent.set(l.studentId, [l]);
      }
      this.allLogsByStudent = byStudent;
    }
    return this.allLogsByStudent.get(studentId) ?? [];
  };

  studentGoals = (studentId: string): Goal[] => {
    if (!this.goalsByStudent) {
      const byStudent = new Map<string, Goal[]>();
      for (const g of this.data.goals) {
        const list = byStudent.get(g.studentId);
        if (list) list.push(g);
        else byStudent.set(g.studentId, [g]);
      }
      this.goalsByStudent = byStudent;
    }
    return this.goalsByStudent.get(studentId) ?? [];
  };

  goals = (s: Student) => [...this.studentGoals(s.id)].sort((a, b) => a.goal.localeCompare(b.goal, undefined, { numeric: true }));
  manager = (s: Student) => s.caseManager || (s.speechOnly ? this.data.settings.userName : '');

  service = (s: Student) =>
    join([
      s.serviceMinutes !== null && join([`${s.serviceMinutes} min`, s.perPeriod.toLowerCase()], ' '),
      s.sessionsPerPeriod !== null && plural(s.sessionsPerPeriod, 'session'),
    ]);

  /** Rows with a value; `who` rows identify the student, so initials mode leaves them out. */
  facts = (rows: [label: string, value: string, who?: 'who'][]): [string, string][] =>
    rows.filter(([, value, who]) => value && !(who && this.o.initials)).map(([label, value]) => [label, value]);

  details = (s: Student) =>
    !this.o.details ? [] : this.facts([
      ['Grade', s.grade],
      ['Teacher', s.teacher, 'who'],
      ['Date of birth', fmtDate(s.dob), 'who'],
      ['ID number', s.idNumber, 'who'],
      ['Services', this.service(s)],
      ['Annual IEP due', dueText(cycleMark(s, 'annual', this.t))],
    ]);

  /** Name for a table row, where two students with the same name must be told apart. */
  rowName = (p: Student | InitialEval) => {
    const hit = this.rowNames.get(p.id);
    if (hit !== undefined) return hit;
    const v = this.o.initials ? initials(p) : listName(this.data, p);
    this.rowNames.set(p.id, v);
    return v;
  };
  sheet = (s: Student, blocks: ReportBlock[], facts = this.details(s)): ReportSheet => ({ key: s.id, subject: this.name(s), facts, blocks });

  objectives = (goalId: string, scores: ObjectiveScore[] | undefined): string[] => {
    if (!scores?.length) return [];
    const kept = scores.filter((x) => x.score.trim() || x.notes.trim());
    if (!kept.length) return [];
    if (!this.objectiveTexts) {
      const map = new Map<string, Map<string, string>>();
      for (const g of this.data.goals) {
        if (map.has(g.id)) continue;
        map.set(g.id, new Map((g.objectives ?? []).map((x) => [x.id, x.text])));
      }
      this.objectiveTexts = map;
    }
    const texts = this.objectiveTexts.get(goalId);
    return kept.map((x) => `${texts?.get(x.objectiveId) || 'Objective'}: ${join([scoreText(x.score.trim()), x.notes.trim()])}`);
  };
}

type Body = { title: string; sheets: ReportSheet[]; csv?: ReportTable; none: string };
const NONE_PICKED = 'Choose one or more students to see this report.';
/** One caseload-wide sheet, or none when the table is empty. */
const single = (table: ReportTable, facts: [string, string][]): ReportSheet[] =>
  table.rows.length ? [{ key: 'all', subject: '', facts, blocks: [{ kind: 'table', table }] }] : [];

const BUILD: Record<ReportId, (c: Ctx) => Body> = {
  progress(c) {
    const rows: string[][] = [];
    const sheets = c.students.map((s) => {
      const first = c.o.initials ? initials(s) : s.firstName || fullName(s);
      const sums = goalSummaries({ ...c.data, sessionLogs: c.studentLogs(s.id), goals: c.studentGoals(s.id) }, s.id, first, c.o);
      for (const g of sums)
        for (const e of g.entries)
          rows.push([e.date, c.rowName(s), g.goal.goal, g.goal.nickname, e.score, e.value === null ? '' : String(Math.round(e.value)), e.level, e.support, e.rating]);
      const blocks = sums.flatMap((g) => goalBlocks(c, g));
      return c.sheet(s, blocks.length ? blocks : [{ kind: 'text', text: 'No goals in this date range.' }]);
    });
    const columns = cols('Date', 'Student', 'Goal', 'Nickname', 'Score', 'Percent', 'Level', 'Support', 'Rating');
    return { title: 'Progress by goal', sheets, csv: { columns, rows }, none: NONE_PICKED };
  },

  sessions(c) {
    const rows: string[][] = [];
    const sheets = c.students.map((s) => {
      const lines = c.logs(s).map((l) => {
        const goals = l.goals
          .filter((g) => g.goalId || g.score || g.notes)
          .map((g) =>
            join([
              join([c.goalName.get(g.goalId) || 'Goal not picked', join([scoreText(g.score), levelText(g), g.support, g.rating])], ' · '),
              ...c.objectives(g.goalId, g.objectives),
              g.notes?.trim(),
            ], '\n'))
          .join('\n');
        const notes = join([l.notes.trim(), c.o.groupNotes && l.groupNotes.trim() && `Group: ${l.groupNotes.trim()}`], '\n');
        rows.push([l.date, c.rowName(s), l.attendance, l.setting, num(l.minutes), goals, notes]);
        return [fmtDate(l.date), join([l.attendance || 'Attendance not set', l.setting, l.minutes !== null && `${l.minutes} min`]), goals || '—', notes || '—'];
      });
      return c.sheet(s, [lines.length
        ? { kind: 'table', table: { columns: [DATE, ...cols('Session', 'Goals and scores', 'Notes')], rows: lines } }
        : { kind: 'text', text: 'No sessions logged in this date range.' }]);
    });
    const columns = cols('Date', 'Student', 'Attendance', 'Setting', 'Minutes', 'Goals and scores', 'Notes');
    return { title: 'Session notes', sheets, csv: { columns, rows }, none: NONE_PICKED };
  },

  glance(c) {
    const sheets = c.students.map((s) => {
      const goals = c.goals(s).filter((g) => g.status !== 'Discontinued');
      const full = c.o.details ? s : { dob: '', idNumber: '' };
      const facts = c.facts([
        ['Grade', s.grade],
        ['Teacher', s.teacher, 'who'],
        ['Date of birth', full.dob && `${fmtDate(full.dob)} (${ageNow(full.dob)})`, 'who'],
        ['ID number', full.idNumber, 'who'],
        ['Eligibility', join([s.primaryEligibility, s.secondaryEligibility])],
        ['Services', c.service(s)],
        ['Other services', s.services],
        ['Case manager', c.manager(s)],
        ['Annual IEP due', dueText(cycleMark(s, 'annual', c.t))],
        ['Triennial due', dueText(cycleMark(s, 'triennial', c.t))],
        ['Transfer IEP due', fmtDate(transferIepDue(s, c.data.settings))],
        ['Home language', s.homeLanguage && `${s.homeLanguage}${s.interpreter ? ', interpreter needed' : ''}`],
        ['Areas of need', s.goalAreas.join(', ')],
      ]);
      return c.sheet(s, goals.length
        ? [
            { kind: 'heading', text: 'Goals' },
            {
              kind: 'list',
              items: goals.map((g) => ({
                text: join([join([g.goal, g.nickname]) + (g.status === 'Mastered' ? ' (mastered)' : ''), g.fullGoal], ': '),
                sub: (g.objectives ?? []).map((x) => x.text.trim()).filter(Boolean),
              })),
            },
          ]
        : [{ kind: 'text', text: 'No goals entered yet.' }], facts);
    });
    return { title: 'Student at a glance', sheets, none: NONE_PICKED };
  },

  attendance(c) {
    const rows: string[][] = [];
    const sheets = c.students.map((s) => {
      const logs = c.logs(s).filter((l) => l.attendance);
      if (!logs.length) return c.sheet(s, [{ kind: 'text', text: 'No attendance logged in this date range.' }]);
      const came = logs.filter(attended);
      const missed = new Map<string, number>();
      for (const l of logs) {
        rows.push([l.date, c.rowName(s), l.attendance, l.setting, num(l.minutes)]);
        if (!attended(l)) missed.set(l.attendance, (missed.get(l.attendance) ?? 0) + 1);
      }
      return c.sheet(s, [
        {
          kind: 'facts',
          items: [
            ['Attended', plural(came.length, 'session')],
            ['Of those, makeups', String(came.filter((l) => l.attendance === 'Makeup').length)],
            ['Missed', [...missed].map(([why, n]) => `${why} ${n}`).join(', ') || 'None'],
            ['Minutes served', String(came.reduce((a, l) => a + (l.minutes ?? 0), 0))],
          ],
        },
        {
          kind: 'table',
          table: {
            columns: [DATE, ...cols('Attendance', 'Setting'), col('Minutes', { num: true })],
            rows: logs.map((l) => [fmtDowMD(l.date), l.attendance, l.setting || '—', (attended(l) && num(l.minutes)) || '—']),
          },
        },
      ]);
    });
    return { title: 'Attendance', sheets, csv: { columns: cols('Date', 'Student', 'Attendance', 'Setting', 'Minutes'), rows }, none: NONE_PICKED };
  },

  serviceTime(c) {
    const ids = new Map(c.students.map((s) => [s.id, s]));
    const start = c.data.settings.tracker.firstMonday;
    const minutes = new Map<string, number>();
    for (const l of c.data.sessionLogs)
      if (attended(l) && l.date >= start && l.date >= (ids.get(l.studentId)?.enrolledDate ?? '') && l.date <= c.t) minutes.set(l.studentId, (minutes.get(l.studentId) ?? 0) + (l.minutes ?? 0));
    const tracked = computeTracker(c.data, c.today).rows.filter((r) => ids.has(r.studentId)).sort((a, b) => b.owed - a.owed);
    const table: ReportTable = {
      columns: [...cols('Student', 'Services'), ...['Expected', 'Done', 'Student missed', 'Owed', 'Minutes served'].map((l) => col(l, { num: true }))],
      rows: tracked.map((r) => {
        const s = ids.get(r.studentId)!;
        return [c.rowName(s), c.service(s) || 'Not set', String(r.expected), String(r.done), String(r.excused), String(r.owed), String(minutes.get(s.id) ?? 0)];
      }),
    };
    const owed = tracked.reduce((a, r) => a + r.owed, 0);
    return { title: 'Sessions owed', sheets: single(table, [['As of', fmtDate(c.today)], ['Owed in all', plural(owed, 'session')]]), csv: table, none: 'No enrolled students to count yet.' };
  },

  schedule(c) {
    const byId = new Map(c.students.map((s) => [s.id, s]));
    const slots = c.data.plannedSessions
      .filter((p) => p.everyWeeks > 0 && (!p.until || p.until >= c.t))
      .flatMap((p) => planDays(p).flatMap((day) => p.studentIds.flatMap((id) => {
        const s = byId.get(id);
        return s && canHaveSessions(s, c.t) ? [{ p, day, s, teacher: s.teacher.trim() }] : [];
      })))
      .sort((a, b) => WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day) || a.p.start - b.p.start || a.s.lastName.localeCompare(b.s.lastName));
    const every = (n: number) => (n === 1 ? 'Every week' : n === 2 ? 'Every other week' : `Every ${n} weeks`);
    const row = (x: (typeof slots)[number]) =>
      [WEEKDAY_NAMES[x.day], `${fmtClock(x.p.start)} – ${fmtClock(x.p.start + x.p.minutes)}`, c.rowName(x.s), every(x.p.everyWeeks)];
    const columns = [...tight('Day', 'Time'), ...cols('Student', 'How often')];
    const teachers = [...new Set(slots.map((x) => x.teacher))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b));
    return {
      title: 'Weekly speech schedule',
      sheets: teachers.map((teacher) => ({
        key: teacher || 'none',
        subject: teacher || 'No teacher entered',
        facts: [],
        blocks: [{ kind: 'table', table: { columns, rows: slots.filter((x) => x.teacher === teacher).map(row) } }],
      })),
      csv: { columns: [col('Teacher'), ...columns], rows: slots.map((x) => [x.teacher, ...row(x)]) },
      none: 'No repeating sessions are planned yet. Plan them on the Availability page.',
    };
  },

  dates(c) {
    const reed = new Map(buildCaseloadEvalAgenda(c.data, c.t).needs.map((n) => [n.student.id, n.reedBy]));
    const dated = (m: DueMark) => dueText(m) + (m.overdue ? ' (overdue)' : '');
    const list = c.students.map((s) => {
      const ev = c.data.caseloadEvals.find((e) => e.studentId === s.id && !evalDone(e));
      const ard = c.data.iepMeetings.filter((m) => !m.done && m.date >= c.t && findPerson(c.data, m.person)?.rec.id === s.id).map((m) => m.date).sort()[0] ?? '';
      const transfer = transferIepDue(s, c.data.settings);
      const open: string[] = [];
      if (transfer) open.push(`Transfer IEP due ${fmtDate(transfer)}${transfer < c.t ? ' (overdue)' : ''}`);
      const recommendation = reed.get(s.id);
      if (recommendation) open.push('REED · ' + dueText(reedMark(recommendation, c.t)));
      const annual = cycleMark(s, 'annual', c.t);
      const triennial = cycleMark(s, 'triennial', c.t);
      const report = ev && reevalMark(ev, c.data, c.t);
      if (report?.shown) open.push('Re-eval due ' + dated(report));
      return { s, ard, open, annual, triennial, report, next: [annual.shown, triennial.shown, transfer].filter(Boolean).sort()[0] ?? '9999' };
    });
    list.sort((a, b) => a.next.localeCompare(b.next));
    const table: ReportTable = {
      columns: cols('Student', 'Grade', 'Annual IEP', 'Triennial', 'ARD date', 'Also open', 'Case manager'),
      rows: list.map(({ s, ard, open, annual, triennial }) =>
        [
          c.rowName(s),
          s.grade,
          dated(annual),
          dated(triennial),
          fmtDate(ard),
          open.join('\n'),
          c.manager(s),
        ].map((v) => v || '—')),
    };
    // Retain the readable columns and append sortable ISO dates for spreadsheets.
    const fields = (m?: DueMark) => m?.shown
      ? [m.shown, m.kind === 'targetPassed' ? 'legal' : m.kind, m.legal, m.target]
      : ['', '', '', ''];
    const csv: ReportTable = {
      columns: [...table.columns, ...['Annual', 'Triennial', 'Re-eval'].flatMap(label =>
        cols(label + ' date', label + ' basis', label + ' legal date', label + ' target date'))],
      rows: list.map(({ annual, triennial, report }, i) =>
        [...table.rows[i], ...fields(annual), ...fields(triennial), ...fields(report)]),
    };
    return { title: 'IEP and eval dates', sheets: single(table, [['As of', fmtDate(c.today)], ['Students', String(list.length)]]), csv, none: 'No active students on your caseload yet.' };
  },

  dataSheet(c) {
    const columns = cols('Date', 'Minutes', 'Goal', 'Trials and score', 'Support', 'Activity and notes');
    const sheets = c.students.map((s) => {
      const goals = c.goals(s).filter((g) => !g.status || g.status === 'Active');
      return c.sheet(s, [
        goals.length
          ? {
              kind: 'list',
              numbered: true,
              items: goals.map((g) => ({
                text: g.fullGoal || g.nickname || g.goal,
                sub: (g.objectives ?? []).filter((x) => !x.status || x.status === 'Active').map((x) => x.text.trim()).filter(Boolean),
              })),
            }
          : { kind: 'text', text: 'No active goals.' },
        { kind: 'table', blank: true, table: { columns, rows: Array.from({ length: c.o.rows }, () => columns.map(() => '')) } },
      ]);
    });
    return { title: 'Data sheet', sheets, none: NONE_PICKED };
  },

  caregiverContacts(c) {
    // A student added from an initial eval keeps the contacts logged before that.
    const rows = c.data.caregiverContacts
      .filter((x) => !c.o.who.length || c.o.who.includes(x.person) || c.o.who.includes(findPerson(c.data, x.person)?.rec.id ?? ''))
      .map((x) => {
        const p = findPerson(c.data, x.person);
        const family = caregiverNames(c.data, x.person);
        return { ...x, name: p ? c.rowName(p.rec) : 'Unknown student', extra: c.o.initials || family === 'No caregiver found' ? '' : family };
      });
    return contactLog(c, 'Caregiver contact log', 'Student', 'Caregiver', rows);
  },

  staffContacts(c) {
    const staff = new Map(c.data.staff.map((s) => [s.id, s]));
    const rows = c.data.staffContacts
      .filter((x) => !c.o.who.length || c.o.who.includes(x.staffId))
      .map((x) => ({ ...x, name: staff.get(x.staffId)?.name || 'Unknown staff', extra: staff.get(x.staffId)?.position ?? '' }));
    return contactLog(c, 'Staff contact log', 'Staff member', 'Position', rows);
  },

  sessionData(c) {
    const { o, data } = c;
    const students = new Map(c.everyone.map((s) => [s.id, s]));
    const goals = new Map(data.goals.map((g) => [g.id, g]));
    // Missed sessions keep their row, but with no minutes or note that could be billed. Same rule as the billing page.
    const served = isServedLog;
    const groupSize = new Map<string, number>();
    for (const l of data.sessionLogs) if (l.groupId && served(l)) groupSize.set(l.groupId, (groupSize.get(l.groupId) ?? 0) + 1);
    const columns = [...tight('Date', 'Student'), ...cols(
      'ID number', 'Date of birth', 'Grade', 'Attendance', 'Setting', 'Minutes', 'Group size', 'Goal', 'Full goal',
      'Score', 'Percent', 'Level', 'Support', 'Rating', 'Goal notes', 'Session notes', 'Group notes', 'Billed', 'Progress note',
    )];
    const whoSet = o.who.length ? new Set(o.who) : null;
    const sortNames = new Map<string, string>();
    const sortName = (id: string) => {
      let v = sortNames.get(id);
      if (v === undefined) {
        v = personName(data, id);
        sortNames.set(id, v);
      }
      return v;
    };
    const rows = data.sessionLogs
      .filter((l) => c.inRange(l.date) && students.has(l.studentId) && (!whoSet || whoSet.has(l.studentId)))
      .sort((a, b) => a.date.localeCompare(b.date) || sortName(a.studentId).localeCompare(sortName(b.studentId)))
      .flatMap((l) => {
        const s = students.get(l.studentId)!;
        const head = [l.date, c.name(s), o.initials ? '' : s.idNumber, o.initials ? '' : s.dob, s.grade, l.attendance, l.setting, served(l) ? num(l.minutes) : '', served(l) ? String(groupSize.get(l.groupId) ?? 1) : ''];
        const groupNotes = o.groupNotes ? l.groupNotes : '';
        const tail = [l.notes, groupNotes, l.billed ? 'Yes' : 'No', served(l) ? progressNote(data, { ...l, groupNotes }, c.name(s)) : ''];
        const worked = l.goals.filter((g) => g.goalId || g.score || g.notes);
        if (!worked.length) return [[...head, ...Array<string>(8).fill(''), ...tail]];
        return worked.map((g) => {
          const v = parseScore(g.score);
          return [...head, c.goalName.get(g.goalId) ?? '', goals.get(g.goalId)?.fullGoal ?? '', g.score, v === null ? '' : String(Math.round(v)), levelText(g), g.support, g.rating, g.notes ?? '', ...tail];
        });
      });
    // The whole table is far wider than a page, so the screen shows a sample of it.
    const shown = ['Date', 'Student', 'Attendance', 'Minutes', 'Goal', 'Score', 'Session notes'].map((l) => columns.findIndex((x) => x.label === l));
    const sample: ReportTable = { columns: shown.map((i) => columns[i]), rows: rows.slice(0, 15).map((r) => shown.map((i) => r[i] || '—')) };
    const sheets = single(sample, [['Rows', String(rows.length)], ['Columns', String(columns.length)]]);
    sheets[0]?.blocks.push({ kind: 'text', text: `A sample: ${sample.rows.length} of ${rows.length} rows and ${shown.length} of ${columns.length} columns. The spreadsheet has them all.` });
    return { title: 'Session data', sheets, csv: { columns, rows }, none: 'No sessions logged in this date range.' };
  },
};

type ContactLine = { date: string; contactType: string; notes: string; name: string; extra: string };

function contactLog(c: Ctx, title: string, who: string, extraLabel: string, all: ContactLine[]): Body {
  const rows = all
    .filter((r) => c.inRange(r.date) && (!c.o.contactType || r.contactType === c.o.contactType))
    .sort((a, b) => a.date.localeCompare(b.date));
  const withExtra = rows.some((r) => r.extra);
  const columns = [DATE, ...tight(who, ...(withExtra ? [extraLabel] : []), 'How'), ...cols('Notes')];
  const cells = (r: ContactLine, date: string) => [date, r.name, ...(withExtra ? [r.extra] : []), r.contactType, r.notes];
  const byType = new Map<string, number>();
  for (const r of rows) byType.set(r.contactType || 'No type', (byType.get(r.contactType || 'No type') ?? 0) + 1);
  const table: ReportTable = { columns, rows: rows.map((r) => cells(r, fmtDate(r.date)).map((v) => v || '—')) };
  return {
    title,
    sheets: single(table, [
      ['Contacts', String(rows.length)],
      ['By type', [...byType].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')],
    ]),
    csv: { columns, rows: rows.map((r) => cells(r, r.date)) },
    none: 'No contacts match these dates and filters.',
  };
}

/** One goal of the progress report: the goal, its figures, summary, chart, objectives and scores. */
function goalBlocks(c: Ctx, g: GoalSummary): ReportBlock[] {
  const { goal } = g;
  const facts: [string, string][] = [['Sessions on this goal', String(g.sessions)]];
  if (g.avg !== null) facts.push(['Average', `${g.avg}% from ${plural(g.cnt, 'score')}`]);
  if (g.criterion !== null) facts.push(['Criterion', `${g.criterion}%`]);
  if (g.byLevel !== '—' && !g.byLevel.startsWith('No level')) facts.push(['By level', g.byLevel]);
  if (g.latestSupport) facts.push(['Latest support', g.latestSupport]);
  const out: ReportBlock[] = [{ kind: 'heading', text: join([goal.goal, goal.nickname], ': '), aside: g.met }];
  if (goal.fullGoal) out.push({ kind: 'text', text: goal.fullGoal });
  out.push({ kind: 'facts', items: facts });
  if (c.o.summary) out.push({ kind: 'text', text: g.comment });
  if (c.o.chart && g.points.length > 1) {
    const last = g.points[g.points.length - 1].date;
    out.push({ kind: 'chart', points: g.points, from: g.points[0].date, to: last, target: g.criterion });
  }

  const objectives = (goal.objectives ?? []).filter((x) => x.text.trim());
  if (objectives.length) {
    const scored = c.studentLogs(goal.studentId)
      .filter((l) => l.date >= g.from && l.date <= g.to)
      .flatMap((l) => l.goals.filter((x) => x.goalId === goal.id).flatMap((x) => x.objectives ?? []));
    out.push({
      kind: 'table',
      table: {
        columns: [...cols('Objective', 'Status'), col('Average', { num: true }), col('Scores', { num: true })],
        rows: objectives.map((x) => {
          const v = scored.filter((r) => r.objectiveId === x.id).map((r) => parseScore(r.score)).filter((n): n is number => n !== null);
          return [x.text, x.status || 'Active', v.length ? pct(v.reduce((a, b) => a + b, 0) / v.length) : '—', String(v.length)];
        }),
      },
    });
  }
  if (c.o.scores && g.entries.length) {
    out.push({
      kind: 'table',
      table: {
        columns: [DATE, col('Score', { num: true }), ...cols('Level', 'Support', 'Rating')],
        rows: g.entries.map((e) => [fmtDate(e.date), scoreText(e.score), e.level, e.support, e.rating].map((v) => v || '—')),
      },
    });
  }
  return out;
}

export function buildReport(data: AppData, id: ReportId, o: ReportOptions, today: Date): Report {
  const def = reportDef(id);
  const { title, sheets, csv, none } = BUILD[id](new Ctx(data, o, today, def));
  return {
    title,
    range: def.range ? `${fmtDate(o.from)} – ${fmtDate(o.to)}` : '',
    sheets,
    csv: csv?.rows.length ? csv : null,
    empty: sheets.length ? '' : none,
  };
}

/** CSV with a BOM so Excel reads accents. Text a spreadsheet would run as a formula is kept as text. */
export function toCsv(table: ReportTable): string {
  const cell = (v: string) => {
    const safe = /^[=+\-@\t\r]/.test(v) && !Number.isFinite(Number(v)) ? `'${v}` : v;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return `﻿${[table.columns.map((c) => c.label), ...table.rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Split a trailing parenthetical disambiguation tag: "Emma Garcia (5th, dismissed)" → { name: "Emma Garcia", tag: "(5th, dismissed)" }. */
export function splitPersonLabel(label: string): { name: string; tag: string } {
  const m = /^(.*?)\s+(\([^()]+\))$/.exec(label.trim());
  return m ? { name: m[1], tag: m[2] } : { name: label, tag: '' };
}

/** One-line summary of who is picked for a report. */
export function whoSummary(kind: ReportDef['who'], names: string[]): string {
  const noun = kind === 'staff' ? 'staff' : 'students';
  if (!names.length) {
    if (kind === 'student') return 'Nobody picked yet';
    if (kind === 'caseload') return 'All active students';
    return `All ${noun}`;
  }
  if (names.length <= 3) return names.join(', ');
  return `${names.length} selected · ${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** Select all currently shown ids (preserving existing picks), or deselect them if every shown id is already picked. */
export function toggleShownIds(picked: string[], shownIds: string[]): string[] {
  if (!shownIds.length) return picked;
  const set = new Set(picked);
  if (shownIds.every((id) => set.has(id))) {
    const drop = new Set(shownIds);
    return picked.filter((id) => !drop.has(id));
  }
  const next = [...picked];
  for (const id of shownIds) if (!set.has(id)) next.push(id);
  return next;
}
