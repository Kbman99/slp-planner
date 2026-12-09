// SESSION TRACKER calculations (ports of the sheet's E/F/G/H/I/J/K/T columns and M2).
import type { AppData, SessionLog } from './types';
import { addDays, mondayOf, parseISO, toISO, weekdayMon0 } from './dates';
import { activeStudents, fullName } from './people';

export type WeekType = 'Direct' | 'Indirect' | 'No School';

export interface TrackerWeek {
  monday: string;
  type: WeekType;
}

export interface TrackerRow {
  studentId: string;
  name: string;
  sessions: number | null;
  perPeriod: string;
  expected: number;
  done: number;
  pctDone: number | null;
  excused: number;
  makeupsDone: number;
  owed: number;
  /** Sessions expected this week (Weekly / 3:1 Model only; 0 otherwise). */
  weekExpected: number;
  /** Sessions with attendance logged this week (Mon–Sun). */
  weekLogged: number;
}

export interface ToSee {
  studentId: string;
  name: string;
  /** sessions still expected this week */
  left: number;
}

export interface TrackerResult {
  rows: TrackerRow[];
  directWeeksSoFar: number;
  weeks: TrackerWeek[];
  /** Type of the current week; '' when today is outside the school year. */
  weekType: WeekType | '';
  /** Students with sessions still expected this week, caseload order (empty in no-school weeks). */
  toSee: ToSee[];
}

/** Every Monday from firstMonday to lastDay (step 7) with its type. */
export function trackerWeeks(data: AppData): TrackerWeek[] {
  const { firstMonday, lastDay, indirectWeeks, noSchoolWeeks } = data.settings.tracker;
  const start = parseISO(firstMonday);
  const end = parseISO(lastDay);
  if (!start || !end) return [];
  const noSchool = new Set(noSchoolWeeks);
  const indirect = new Set(indirectWeeks);
  const out: TrackerWeek[] = [];
  for (let d = start; d <= end; d = addDays(d, 7)) {
    const monday = toISO(d);
    out.push({ monday, type: noSchool.has(monday) ? 'No School' : indirect.has(monday) ? 'Indirect' : 'Direct' });
  }
  return out;
}

/** Attendance values that are not "excused misses". */
const NOT_EXCUSED: Record<string, true> = { Present: true, Makeup: true, 'SLP Absent': true, 'SLP Unavailable': true };
const SLP_MISS: Record<string, true> = { 'SLP Absent': true, 'SLP Unavailable': true };

export function computeTracker(data: AppData, today: Date): TrackerResult {
  const weeks = trackerWeeks(data);
  const sessionDays = Math.max(1, data.settings.tracker.sessionDays || 1);
  const dow = weekdayMon0(today);
  const cmDate = mondayOf(today);
  const cm = toISO(cmDate);
  const todayStr = toISO(today);
  const weekEnd = toISO(addDays(cmDate, 6));
  const fr = Math.min(dow + 1, sessionDays) / sessionDays;
  const ct: WeekType | '' = weeks.find((w) => w.monday === cm)?.type ?? '';

  const directBefore = weeks.filter((w) => w.monday < cm && w.type === 'Direct').length;
  const directWeeksSoFar = Math.round((directBefore + (ct === 'Direct' ? fr : 0)) * 10) / 10;
  const all = weeks.filter((w) => w.type !== 'No School').length;
  const firstMonday = data.settings.tracker.firstMonday;

  const logsByStudent = new Map<string, SessionLog[]>();
  for (const l of data.sessionLogs) {
    if (!l.studentId) continue;
    const list = logsByStudent.get(l.studentId);
    if (list) list.push(l);
    else logsByStudent.set(l.studentId, [l]);
  }

  const rows: TrackerRow[] = [];
  const toSee: ToSee[] = [];
  for (const s of activeStudents(data)) {
    const name = fullName(s);
    const n = s.sessionsPerPeriod ?? 0;
    const per = s.perPeriod;
    const logs = logsByStudent.get(s.id) ?? [];

    // Start: the Monday on/after dateAdded, never before the first Monday.
    const added = parseISO(s.dateAdded);
    let st = firstMonday;
    if (added) {
      const wd = weekdayMon0(added);
      const addMon = toISO(wd === 0 ? added : addDays(added, 7 - wd));
      if (addMon > st) st = addMon;
    }
    const inc = cm >= st;
    let dwBase = 0;
    let twBase = 0;
    for (const w of weeks) {
      if (w.monday < st || w.monday >= cm) continue;
      if (w.type === 'Direct') dwBase++;
      if (w.type !== 'No School') twBase++;
    }
    const dw = dwBase + (inc && ct === 'Direct' ? fr : 0);
    const tw = twBase + (inc && ct !== '' && ct !== 'No School' ? fr : 0);
    const raw =
      per === '3:1 Model'
        ? n * dw
        : per === 'Weekly'
          ? n * tw
          : per === 'Monthly'
            ? (n * tw) / 4
            : per === 'Yearly'
              ? all
                ? (n * tw) / all
                : 0
              : 0;
    const expected = Math.floor(raw + 1e-9);

    let done = 0;
    let excused = 0;
    let makeupsDone = 0;
    let slpMissThisWeek = 0;
    let loggedThisWeek = 0;
    for (const l of logs) {
      const a = l.attendance;
      if (a === 'Makeup') makeupsDone++;
      if (l.date && l.date <= todayStr && a) {
        if (a === 'Present' || a === 'Makeup') done++;
        if (!NOT_EXCUSED[a]) excused++;
        if (l.date >= cm && SLP_MISS[a]) slpMissThisWeek++;
      }
      if (a && l.date >= cm && l.date <= weekEnd) loggedThisWeek++;
    }
    const base = expected - done - excused;
    const sMiss = dow + 1 < sessionDays ? slpMissThisWeek : 0;
    const owed = Math.max(0, base, sMiss - Math.max(0, -base));
    const exWeek =
      per === '3:1 Model'
        ? ct === 'Direct'
          ? n
          : 0
        : per === 'Weekly'
          ? ct === 'Direct' || ct === 'Indirect'
            ? n
            : 0
          : 0;
    rows.push({
      studentId: s.id,
      name,
      sessions: s.sessionsPerPeriod,
      perPeriod: per,
      expected,
      done,
      pctDone: done + owed === 0 ? null : done / (done + owed),
      excused,
      makeupsDone,
      owed,
      weekExpected: exWeek,
      weekLogged: loggedThisWeek,
    });
    const left = exWeek - loggedThisWeek;
    if (left > 0 && ct !== 'No School') toSee.push({ studentId: s.id, name, left });
  }

  return { rows, directWeeksSoFar, weeks, weekType: ct, toSee };
}
