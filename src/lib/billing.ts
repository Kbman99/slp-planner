// BILLING LOG rows + Frontline progress-note generation.
import type { AppData, GoalScore, SessionLog } from './types';
import { addDays, MONTH_NAMES, toISO } from './dates';
import { findPerson, fullName } from './people';

// ---------- Month filter ----------

/** Month filter value for the whole school year. */
export const WHOLE_YEAR = '';

export interface MonthOption {
  value: string;
  label: string;
}

/** Aug 1 of the current billing year (Aug–Jul; rolls over on August 1). */
function billingYearStart(today: Date): Date {
  return new Date(today.getMonth() >= 7 ? today.getFullYear() : today.getFullYear() - 1, 7, 1);
}

/** Aug … Jul of the current billing year (value 'YYYY-MM'); WHOLE_YEAR is the extra "Whole school year" choice. */
export function monthOptions(today: Date): MonthOption[] {
  const bs = billingYearStart(today);
  const out: MonthOption[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(bs.getFullYear(), bs.getMonth() + i, 1);
    out.push({
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: `${MONTH_NAMES[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`,
    });
  }
  return out;
}

/** Inclusive ISO date range for a month option. */
export function monthRange(month: string, today: Date): [string, string] {
  if (month === WHOLE_YEAR) {
    const bs = billingYearStart(today);
    return [toISO(bs), toISO(addDays(new Date(bs.getFullYear(), bs.getMonth() + 12, 1), -1))];
  }
  const [y, m] = month.split('-').map(Number);
  return [toISO(new Date(y, m - 1, 1)), toISO(new Date(y, m, 0))];
}

// ---------- Predicates & person resolution ----------

/**
 * True when the session took place: Present or Makeup, or an Evaluation log with no attendance recorded
 * (older Evaluation logs were saved without one). An Evaluation marked with any missed reason did not happen.
 */
export function isServedLog(log: Pick<SessionLog, 'attendance' | 'setting'>): boolean {
  return log.attendance === 'Present' || log.attendance === 'Makeup' || (log.setting === 'Evaluation' && !log.attendance);
}

/** True when a session log counts as billable: it has a student/person and the session took place ({@link isServedLog}). */
export function isBillableLog(log: Pick<SessionLog, 'studentId' | 'attendance' | 'setting'>): boolean {
  return !!log.studentId && isServedLog(log);
}

/** True when a session was logged as missed (any attendance other than one that was served). */
export function isMissedLog(log: Pick<SessionLog, 'attendance' | 'setting'>): boolean {
  return !!log.attendance && !isServedLog(log);
}

/**
 * True when a log belongs in the Billing Log: sessions served, and missed sessions too, since absences are
 * still recorded in the district's billing system. Minutes and "students seen" still count served sessions only.
 */
export function inBillingLog(log: Pick<SessionLog, 'studentId' | 'attendance' | 'setting'>): boolean {
  return !!log.studentId && (isServedLog(log) || isMissedLog(log));
}

/** Suggested note for a missed session, used until the SLP writes her own in the Billing Log. */
export function absenceNote(log: Pick<SessionLog, 'attendance'>, studentName: string): string {
  const fnm = /^(\S+)/.exec(`${studentName} `)?.[1] ?? '';
  return `${fnm} did not receive a speech-language session: ${log.attendance}.`;
}

export interface BillingNavTarget {
  page: 'caseload' | 'initialEvals';
  params: { studentId: string } | { evalId: string };
}

/** True when `recordPersonId` resolves to the selected person filter (handling promoted initial-eval ids). */
export function matchesPersonFilter(data: AppData, recordPersonId: string, filterPersonId: string): boolean {
  if (!filterPersonId) return true;
  const resolvedRecord = findPerson(data, recordPersonId);
  if (!resolvedRecord) return false;
  const resolvedFilter = findPerson(data, filterPersonId);
  return resolvedRecord.rec.id === (resolvedFilter ? resolvedFilter.rec.id : filterPersonId);
}

// ---------- Rows ----------

export interface BillingRow {
  id: string;
  log: SessionLog;
  student: string;
  idNumber: string;
  grade: string;
  note: string;
  /** A missed session: no minutes, and its note is the SLP's own (or a suggested one until she writes it). */
  missed: boolean;
  /** Mirror of log.billed (the Billed ✓ column). */
  billed: boolean;
  /** Navigation target for the Student link (null when the person id cannot be resolved). */
  nav: BillingNavTarget | null;
}

export function billingRows(
  data: AppData,
  month: string,
  notBilledOnly: boolean,
  today: Date,
): BillingRow[] {
  const [st, en] = monthRange(month, today);
  const rows: BillingRow[] = [];
  for (const log of data.sessionLogs) {
    if (!log.date || log.date < st || log.date > en) continue;
    if (!inBillingLog(log)) continue;
    if (notBilledOnly && log.billed) continue;
    const p = findPerson(data, log.studentId);
    const student = p ? fullName(p.rec) : '';
    const stu = p?.kind === 'student' ? p.rec : null;
    rows.push({
      id: log.id,
      log,
      student,
      idNumber: stu?.idNumber ?? '',
      grade: p?.rec.grade ?? '',
      note: isMissedLog(log) ? log.billingNote?.trim() || absenceNote(log, student) : progressNote(data, log, student),
      missed: isMissedLog(log),
      billed: log.billed,
      nav: p
        ? p.kind === 'student'
          ? { page: 'caseload', params: { studentId: p.rec.id } }
          : { page: 'initialEvals', params: { evalId: p.rec.id } }
        : null,
    });
  }
  return rows.sort((a, b) => a.log.date.localeCompare(b.log.date) || a.student.localeCompare(b.student));
}

// ---------- Note generation (port of the sheet's BILLING LOG B7 formula) ----------

const SETTING_WORDS: Record<string, string> = {
  Individual: 'individual ',
  Group: 'small-group ',
  'Push-In': 'push-in (classroom-based) ',
};

const NON_NEG_NUM = '(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const PLAIN_NUM_RE = new RegExp(`^\\+?${NON_NEG_NUM}$`);
const FRAC_RE = new RegExp(`^(${NON_NEG_NUM})\\s*\\/\\s*(${NON_NEG_NUM})$`);
const PCT_RE = new RegExp(`^(\\+?${NON_NEG_NUM})\\s*%$`);

/** Score text as written in notes: "80% accuracy", "75% accuracy (6 of 8 opportunities)", or the raw text. */
export function scorePhrase(raw: string): string {
  const sc = raw.trim();
  if (!sc) return '';
  // Values the sheet stores as numbers (typed "0.8", "42"); negative values stay raw.
  if (PLAIN_NUM_RE.test(sc)) {
    const v = Number(sc);
    return Number.isFinite(v) ? `${Math.round(v <= 1 ? v * 100 : v)}% accuracy` : raw;
  }
  const frac = FRAC_RE.exec(sc);
  if (frac) {
    const a = Number(frac[1]);
    const b = Number(frac[2]);
    const percentage = (a / b) * 100;
    return b > 0 && Number.isFinite(b) && Number.isFinite(percentage)
      ? `${Math.round(percentage)}% accuracy (${frac[1]} of ${frac[2]} opportunities)`
      : raw;
  }
  const pct = PCT_RE.exec(sc);
  if (pct) {
    const value = Number(pct[1]);
    if (Number.isFinite(value)) return `${Math.round(value)}% accuracy`;
  }
  return raw;
}

function goalSentence(data: AppData, fnm: string, gs: GoalScore): string {
  const { goalId, score, level, rating, support, notes, objectives } = gs;
  const filledObjs = (objectives ?? []).filter((o) => o.score.trim() || o.notes.trim());
  if (!goalId && !score && !level && !rating && !support && !notes?.trim() && !filledObjs.length) return '';
  const goal = goalId ? data.goals.find((g) => g.id === goalId) : undefined;
  const target = goal?.sessionWording || goal?.nickname || goal?.goal || 'IEP goal targets';
  const pc = scorePhrase(score);
  const sp = !support
    ? ''
    : support === 'Independent'
      ? ' independently'
      : `${pc ? ' given ' : ' with '}${support.toLowerCase()} support`;
  const main =
    `${fnm} worked on ${target}` +
    (level ? ` at the ${level.toLowerCase()} level` : '') +
    (pc ? `, achieving ${pc}` : '') +
    sp +
    (rating ? `; this skill is ${rating.toLowerCase()}` : '') +
    '.';
  const extras: string[] = [main];
  if (notes?.trim()) extras.push(`Goal notes: ${notes.trim()}`);
  if (filledObjs.length) {
    const objMap = new Map((goal?.objectives ?? []).map((o) => [o.id, o.text]));
    const pieces = filledObjs.map((o) => {
      const label = objMap.get(o.objectiveId) || 'Objective';
      const detail = [scorePhrase(o.score), o.notes.trim()].filter(Boolean).join(' — ');
      return `${label}: ${detail}`;
    });
    extras.push(`Objectives: ${pieces.join('; ')}.`);
  }
  return extras.join(' ');
}

function indefiniteArticle(phrase: string): 'a' | 'an' {
  const num = /^(\d+)/.exec(phrase);
  if (num) {
    const n = Number(num[1]);
    return n === 8 || n === 11 || n === 18 || (n >= 80 && n <= 89) || (n >= 800 && n <= 899) ? 'an' : 'a';
  }
  return /^[aeiou]/i.test(phrase) ? 'an' : 'a';
}

export function progressNote(data: AppData, log: SessionLog, studentName: string): string {
  const fnm = /^(\S+)/.exec(`${studentName} `)?.[1] ?? '';
  const dur = log.minutes === null ? '' : `${log.minutes}-minute `;
  const sessionPhrase =
    log.setting === 'Evaluation'
      ? `${dur}speech-language evaluation session.`
      : `${dur}${log.attendance === 'Makeup' ? 'makeup ' : ''}${SETTING_WORDS[log.setting] ?? ''}speech-language therapy session.`;
  const opening = `${fnm} participated in ${indefiniteArticle(sessionPhrase)} ${sessionPhrase}`;
  const parts = [opening];
  for (const gs of log.goals) {
    const s = goalSentence(data, fnm, gs);
    if (s) parts.push(s);
  }
  if (log.groupNotes) parts.push(`Group notes: ${log.groupNotes}`);
  if (log.notes) parts.push(`Session notes: ${log.notes}`);
  return parts.join(' ');
}
