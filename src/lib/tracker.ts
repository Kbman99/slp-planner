// SESSION TRACKER calculations (ports of the sheet's E/F/G/H/I/J/K/T columns and M2).
import type { AppData, Student } from './types';
import { addDays, mondayOf, parseISO, toISO, weekdayMon0 } from './dates';
import { activeStudents, canHaveSessions, listName } from './people';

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

/** Sessions a student is expected to get in one week of `type` (only Weekly and 3:1 Model plans set a weekly count). */
function weekSessions(per: string, n: number, type: WeekType | ''): number {
  if (per === '3:1 Model') return type === 'Direct' ? n : 0;
  if (per === 'Weekly') return type === 'Direct' || type === 'Indirect' ? n : 0;
  return 0;
}

/**
 * Pure bounded caches for calendar-date -> Monday ISO conversions.
 * Safe across mutable AppData because these depend solely on the immutable date string.
 */
const MAX_DATE_CACHE = 4096;
const mondayIsoCache = new Map<string, string>();
const nextOrSameMondayCache = new Map<string, string>();

function mondayIsoOf(iso: string): string {
  if (!iso) return '';
  let hit = mondayIsoCache.get(iso);
  if (hit !== undefined) return hit;
  const d = parseISO(iso);
  hit = d ? toISO(mondayOf(d)) : '';
  if (mondayIsoCache.size >= MAX_DATE_CACHE) mondayIsoCache.clear();
  mondayIsoCache.set(iso, hit);
  return hit;
}

function nextOrSameMondayIso(iso: string): string {
  if (!iso) return '';
  let hit = nextOrSameMondayCache.get(iso);
  if (hit !== undefined) return hit;
  const d = parseISO(iso);
  if (!d) {
    hit = '';
  } else {
    const wd = weekdayMon0(d);
    hit = toISO(wd === 0 ? d : addDays(d, 7 - wd));
  }
  if (nextOrSameMondayCache.size >= MAX_DATE_CACHE) nextOrSameMondayCache.clear();
  nextOrSameMondayCache.set(iso, hit);
  return hit;
}

/** First index in sorted `weeks` whose `monday >= target`. */
function lowerBoundWeek(weeks: TrackerWeek[], target: string): number {
  let lo = 0;
  let hi = weeks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (weeks[mid].monday < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Direct weeks in a row in which every student with a weekly expectation received all of their sessions
 * (attended or made up; a missed session breaks the run even when it was logged), counting back from this week
 * once it is complete, otherwise from last week. Indirect and no-school weeks neither count nor break the run.
 */
export function weekStreak(data: AppData, today: Date): number {
  const cm = toISO(mondayOf(today));
  const weeks = trackerWeeks(data);
  const direct: string[] = [];
  const directIdxByMonday = new Map<string, number>();
  for (let i = 0; i < weeks.length; i++) {
    const w = weeks[i];
    if (w.monday > cm) break;
    if (w.type === 'Direct') {
      directIdxByMonday.set(w.monday, direct.length);
      direct.push(w.monday);
    }
  }
  const nDirect = direct.length;
  if (nDirect === 0) return 0;

  const firstMonday = data.settings.tracker.firstMonday;
  const students: { col: number; start: string; want: number }[] = [];
  const colByStudentId = new Map<string, number>();
  const rawStudents = data.students;
  for (let i = 0; i < rawStudents.length; i++) {
    const s = rawStudents[i];
    if (s.dismissed || (!s.firstName && !s.lastName) || s.enrolled === false) continue;
    const want = weekSessions(s.perPeriod, s.sessionsPerPeriod ?? 0, 'Direct');
    if (!want) continue;
    let col = colByStudentId.get(s.id);
    if (col === undefined) {
      col = colByStudentId.size;
      colByStudentId.set(s.id, col);
    }
    students.push({ col, start: startMonday(s.enrolledDate || s.dateAdded, firstMonday), want });
  }
  const nCols = colByStudentId.size;
  if (nCols === 0) return 0;

  const minMonday = direct[0];
  const lastDirectDate = parseISO(direct[nDirect - 1]);
  const maxWeekEnd = lastDirectDate ? toISO(addDays(lastDirectDate, 6)) : direct[nDirect - 1];
  const received = new Int32Array(nDirect * nCols);

  const sessionLogs = data.sessionLogs;
  for (let i = 0; i < sessionLogs.length; i++) {
    const l = sessionLogs[i];
    const a = l.attendance;
    if (a !== 'Present' && a !== 'Makeup') continue;
    const sid = l.studentId;
    if (!sid) continue;
    const col = colByStudentId.get(sid);
    if (col === undefined) continue;
    const date = l.date;
    if (!date || date < minMonday || date > maxWeekEnd) continue;
    const mon = mondayIsoOf(date);
    if (!mon) continue;
    const wIdx = directIdxByMonday.get(mon);
    if (wIdx === undefined) continue;
    received[wIdx * nCols + col]++;
  }

  let streak = 0;
  for (let wIdx = nDirect - 1; wIdx >= 0; wIdx--) {
    const monday = direct[wIdx];
    const base = wIdx * nCols;
    let anyone = false;
    let ok = true;
    for (let i = 0; i < students.length; i++) {
      const st = students[i];
      if (monday < st.start) continue;
      anyone = true;
      if (received[base + st.col] < st.want) {
        ok = false;
        break;
      }
    }
    if (!anyone) continue;
    if (!ok) {
      if (monday === cm) continue; // this week is still in progress
      break;
    }
    streak++;
  }
  return streak;
}

/** The Monday a student's expectations start: the Monday on/after they enrolled (or were added), never before the first Monday. */
function startMonday(dateAdded: string, firstMonday: string): string {
  const addMon = nextOrSameMondayIso(dateAdded);
  if (!addMon) return firstMonday;
  return addMon > firstMonday ? addMon : firstMonday;
}

export function computeTracker(data: AppData, today: Date): TrackerResult {
  const weeks = trackerWeeks(data);
  const sessionDays = Math.max(1, data.settings.tracker.sessionDays || 1);
  const dow = weekdayMon0(today);
  const cmDate = mondayOf(today);
  const cm = toISO(cmDate);
  const todayStr = toISO(today);
  const weekEnd = toISO(addDays(cmDate, 6));
  const fr = Math.min(dow + 1, sessionDays) / sessionDays;
  const firstMonday = data.settings.tracker.firstMonday;

  const wLen = weeks.length;
  const prefixDirect = new Int32Array(wLen + 1);
  const prefixNonNoSchool = new Int32Array(wLen + 1);
  let ct: WeekType | '' = '';
  let cmIdx = wLen;
  for (let i = 0; i < wLen; i++) {
    const w = weeks[i];
    prefixDirect[i + 1] = prefixDirect[i] + (w.type === 'Direct' ? 1 : 0);
    prefixNonNoSchool[i + 1] = prefixNonNoSchool[i] + (w.type !== 'No School' ? 1 : 0);
    if (cmIdx === wLen && w.monday >= cm) {
      cmIdx = i;
      if (w.monday === cm) ct = w.type;
    }
  }
  const directBefore = prefixDirect[cmIdx];
  const directWeeksSoFar = Math.round((directBefore + (ct === 'Direct' ? fr : 0)) * 10) / 10;
  const all = prefixNonNoSchool[wLen];

  const active = activeStudents(data);
  const eligible: Student[] = [];
  const enrolledDates: string[] = [];
  const idxById = new Map<string, number>();
  for (let i = 0; i < active.length; i++) {
    const s = active[i];
    // Students who haven't enrolled yet cannot have sessions and never accrue misses.
    if (!canHaveSessions(s, todayStr)) continue;
    idxById.set(s.id, eligible.length);
    eligible.push(s);
    enrolledDates.push(s.enrolledDate ?? '');
  }

  const nEligible = eligible.length;
  const doneArr = new Int32Array(nEligible);
  const excusedArr = new Int32Array(nEligible);
  const makeupsDoneArr = new Int32Array(nEligible);
  const slpMissArr = new Int32Array(nEligible);
  const loggedWeekArr = new Int32Array(nEligible);

  const sessionLogs = data.sessionLogs;
  for (let i = 0; i < sessionLogs.length; i++) {
    const l = sessionLogs[i];
    const sid = l.studentId;
    if (!sid) continue;
    const idx = idxById.get(sid);
    if (idx === undefined) continue;
    const a = l.attendance;
    if (!a) continue;
    const date = l.date;
    // Expectations start at enrollment, so sessions from before it (an earlier stay) can't pay them off.
    const enrolledDate = enrolledDates[idx];
    if (enrolledDate && date && date < enrolledDate) continue;
    if (a === 'Present') {
      if (date) {
        if (date <= todayStr) doneArr[idx]++;
        if (date >= cm && date <= weekEnd) loggedWeekArr[idx]++;
      }
    } else if (a === 'Makeup') {
      makeupsDoneArr[idx]++;
      if (date) {
        if (date <= todayStr) doneArr[idx]++;
        if (date >= cm && date <= weekEnd) loggedWeekArr[idx]++;
      }
    } else if (a === 'SLP Absent' || a === 'SLP Unavailable') {
      if (date && date >= cm) {
        if (date <= todayStr) slpMissArr[idx]++;
        if (date <= weekEnd) loggedWeekArr[idx]++;
      }
    } else if (date) {
      if (date <= todayStr) excusedArr[idx]++;
      if (date >= cm && date <= weekEnd) loggedWeekArr[idx]++;
    }
  }

  const firstIdx = lowerBoundWeek(weeks, firstMonday);
  const countSlpMiss = dow + 1 < sessionDays;
  const rows: TrackerRow[] = new Array(nEligible);
  const toSee: ToSee[] = [];

  for (let i = 0; i < nEligible; i++) {
    const s = eligible[i];
    const name = listName(data, s);
    const n = s.sessionsPerPeriod ?? 0;
    const per = s.perPeriod;

    const st = startMonday(s.enrolledDate || s.dateAdded, firstMonday);
    const inc = cm >= st;
    const stIdx = st === firstMonday ? firstIdx : lowerBoundWeek(weeks, st);
    const dwBase = stIdx < cmIdx ? prefixDirect[cmIdx] - prefixDirect[stIdx] : 0;
    const twBase = stIdx < cmIdx ? prefixNonNoSchool[cmIdx] - prefixNonNoSchool[stIdx] : 0;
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

    const done = doneArr[i];
    const excused = excusedArr[i];
    const makeupsDone = makeupsDoneArr[i];
    const loggedThisWeek = loggedWeekArr[i];
    const base = expected - done - excused;
    const sMiss = countSlpMiss ? slpMissArr[i] : 0;
    const owed = Math.max(0, base, sMiss - Math.max(0, -base));
    // The week they enroll in isn't expected unless they started on its Monday, same as `expected` above.
    const exWeek = inc ? weekSessions(per, n, ct) : 0;
    rows[i] = {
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
    };
    const left = exWeek - loggedThisWeek;
    if (left > 0 && ct !== 'No School') toSee.push({ studentId: s.id, name, left });
  }

  return { rows, directWeeksSoFar, weeks, weekType: ct, toSee };
}
