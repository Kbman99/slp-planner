// The Caseload Evals agenda: open re-evals grouped by how urgent their IEP due date is, students whose
// triennial is coming up without a re-eval, and finished ones. Pure functions of AppData + today.
import { addDaysISO, diffDays, fmtDowMD, fmtMD, parseISO, validISO } from './dates';
import { caseloadEvalIepDue, caseloadEvalStage, dueTone, effectiveTriennialDue, reevalArdOwed, reportFinished, triennialStatutoryLimit } from './evals';
import { reedBy } from './texasRules';
import { activeStudents, personName } from './people';
import { newCaseloadEval } from './defaults';
import type { AppData, CaseloadEval, Settings, Student } from './types';

/** An open re-eval counts as "due soon" when its IEP due date is within this many days. */
export const RE_EVAL_SOON_DAYS = 30;
/** Students show under "Needs a re-eval" when their triennial is due within this many days. */
export const RE_EVAL_LEAD_DAYS = 120;
/** Also include a student once their recommended REED target (45 school days before triennial) is within this window. */
export const RE_EVAL_REED_LEAD_DAYS = RE_EVAL_SOON_DAYS;

export type ReEvalSection = 'overdue' | 'soon' | 'needs' | 'consent' | 'active' | 'done';

export interface ReEvalItem {
  ev: CaseloadEval;
  name: string;
  due: string;
}

export interface ReEvalNeed {
  student: Student;
  due: string;
  /** Finish the review of existing data by this date (45 school days before the triennial). */
  reedBy: string;
}

export interface ReEvalAgenda {
  overdue: ReEvalItem[];
  soon: ReEvalItem[];
  consent: ReEvalItem[];
  active: ReEvalItem[];
  done: ReEvalItem[];
  needs: ReEvalNeed[];
  /** Re-evals that still need work. */
  open: number;
}

/** Sort by IEP due date (blank last), then by name. */
const byDue = (a: ReEvalItem, b: ReEvalItem) =>
  (a.due && b.due ? a.due.localeCompare(b.due) : Number(!a.due) - Number(!b.due)) || a.name.localeCompare(b.name);

const doneSortDate = (item: ReEvalItem) =>
  validISO(item.due) || validISO(item.ev.reportDate) || validISO(item.ev.reedDate ?? '');

/** Most recent first, with undated records last, then by name. */
const byDone = (a: ReEvalItem, b: ReEvalItem) => {
  const da = doneSortDate(a);
  const db = doneSortDate(b);
  return (da && db ? db.localeCompare(da) : Number(!da) - Number(!db)) || a.name.localeCompare(b.name);
};

export function buildCaseloadEvalAgenda(data: AppData, todayISO: string): ReEvalAgenda {
  const out: ReEvalAgenda = { overdue: [], soon: [], consent: [], active: [], done: [], needs: [], open: 0 };
  const soon = addDaysISO(todayISO, RE_EVAL_SOON_DAYS);
  const dismissed = new Set(data.students.filter((s) => s.dismissed).map((s) => s.id));
  for (const ev of data.caseloadEvals) {
    const stage = caseloadEvalStage(ev);
    const name = personName(data, ev.studentId) || 'No student picked';
    if (stage === 'done') {
      out.done.push({ ev, name, due: caseloadEvalIepDue(ev, data, todayISO) });
      continue;
    }
    if (dismissed.has(ev.studentId)) continue;
    // Once the written report is locked, the open deadline is the revision ARD, not the report due date.
    const due = reportFinished(ev)
      ? (() => {
          const ard = reevalArdOwed(data, ev.studentId, todayISO);
          return ard?.evalId === ev.id ? ard.due : '';
        })()
      : caseloadEvalIepDue(ev, data, todayISO);
    const item = { ev, name, due };
    out.open++;
    if (item.due && item.due < todayISO) out.overdue.push(item);
    else if (item.due && item.due <= soon) out.soon.push(item);
    else if (stage === 'consent') out.consent.push(item);
    else out.active.push(item);
  }
  for (const list of [out.overdue, out.soon, out.consent, out.active]) list.sort(byDue);
  // Most recently due/finished first, with undated records last, so a just-finished re-eval sits at the top of Done.
  out.done.sort(byDone);

  const lead = addDaysISO(todayISO, RE_EVAL_LEAD_DAYS);
  const reedLead = addDaysISO(todayISO, RE_EVAL_REED_LEAD_DAYS);
  for (const student of activeStudents(data)) {
    const due = effectiveTriennialDue(student, todayISO);
    if (!parseISO(due) || !lead) continue;
    const reed = reedBy(data.settings.tracker, triennialStatutoryLimit(student));
    const withinTriennialLead = due <= lead;
    const withinReedLead = Boolean(parseISO(reed) && reedLead && reed <= reedLead);
    if (!withinTriennialLead && !withinReedLead) continue;
    // An open re-eval, or one from the year before this triennial, already covers it.
    // Done consent-less re-evals (e.g. no-testing REEDs) compare reedDate/reportDate so they don't suppress future cycles.
    const cycleStart = addDaysISO(due, -365);
    const covered = data.caseloadEvals.some((ev) => {
      if (ev.studentId !== student.id) return false;
      if (caseloadEvalStage(ev) !== 'done') return true;
      const evalDate = validISO(ev.consentDate) || validISO(ev.reedDate) || validISO(ev.reportDate);
      return !evalDate || evalDate >= cycleStart;
    });
    if (!covered) out.needs.push({ student, due, reedBy: reed });
  }
  out.needs.sort((a, b) => a.due.localeCompare(b.due));
  return out;
}

/** Reasons a re-eval starts with: the student's meeting type when it is one of the reasons, else Triennial. */
export function defaultReasons(student: Student, settings: Settings): string[] {
  const reasons = settings.lists.caseloadEvalReason;
  if (reasons.includes(student.meetingType)) return [student.meetingType];
  return reasons.includes('Triennial') ? ['Triennial'] : [];
}

/** A new, unsaved re-eval for a student, filled in from the student record. */
export function reEvalDraft(student: Student, settings: Settings): CaseloadEval {
  return {
    ...newCaseloadEval(),
    studentId: student.id,
    reasons: defaultReasons(student, settings),
    areasOfConcern: [...student.goalAreas],
  };
}

/**
 * A deadline in words, so urgency never rests on color alone:
 * "Overdue · 11/14", "Due Sat 12/19 · in 10 days", "Due Mon 2/8".
 */
export function dueWords(date: string, todayISO: string, soonDays = RE_EVAL_SOON_DAYS): { text: string; sub: string; tone: 'overdue' | 'soon' | '' } {
  const d = parseISO(date);
  const t = parseISO(todayISO);
  if (!d || !t) return { text: '', sub: '', tone: '' };
  const tone = dueTone(date, todayISO, soonDays);
  if (tone === 'overdue') return { text: `Overdue · ${fmtMD(d)}`, sub: '', tone };
  const n = diffDays(t, d);
  const sub = tone === 'soon' ? (n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`) : '';
  return { text: `Due ${fmtDowMD(d)}`, sub, tone };
}
