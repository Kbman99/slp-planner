import { initialMark, dueText, type DueMark } from './dueMarks';
// The Initial Evals agenda: every open referral in the section that says what it needs next.
import { diffDays, fmtDowMD, fmtMD, parseISO, schoolYearStart, toISO } from './dates';
import { dueTone, initialEvalStage, pastInitialTarget, reportFinished, type DueTone, type EvalStage } from './evals';
import type { AppData, InitialEval, Settings } from './types';

export const MY_CASELOAD = 'Yes - my caseload';

/** Stored qualifies values (kept from the sheet) with the short labels the page shows. */
export const QUALIFIES_CHOICES: { value: string; label: string; next: string }[] = [
  { value: MY_CASELOAD, label: 'Yes, my caseload', next: 'Add them to your caseload. The initial ARD stays on your meeting list.' },
  { value: 'Yes - not mine', label: 'Yes, another SLP', next: 'The other SLP holds the ARD. It leaves your meeting list.' },
  { value: 'No', label: 'No', next: 'The eval moves to Decided.' },
];

export const qualifiesLabel = (value: string) => QUALIFIES_CHOICES.find((c) => c.value === value)?.label ?? value;

/** Ready to add: qualified for this caseload and not on it yet. */
export const awaitingCaseload = (ev: InitialEval) => ev.qualifies === MY_CASELOAD && !ev.addedStudentId;

export type { DueTone };

/** How a due date reads: "Overdue · Sun 11/29" + "10 days late", "Due Sat 12/19" + "in 10 days", or plain. */
export function dueWords(date: string, todayISO: string, tone: DueTone): { label: string; sub: string } {
  const d = parseISO(date);
  const t = parseISO(todayISO);
  if (!d || !t) return { label: '', sub: '' };
  const days = diffDays(t, d);
  if (tone === 'overdue') return { label: `Overdue · ${fmtDowMD(d)}`, sub: -days === 1 ? '1 day late' : `${-days} days late` };
  if (tone === 'soon') return { label: `Due ${fmtDowMD(d)}`, sub: days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days` };
  return { label: `Due ${fmtDowMD(d)}`, sub: '' };
}

export interface AgendaItem {
  ev: InitialEval;
  mark: DueMark;
  stage: EvalStage;
  /** Eval due date ('' until consent or an override). */
  due: string;
  /** Urgency of the eval due date; '' once the work is in (decision or done). */
  tone: DueTone;
  /** The district target has passed and `due` is now the legal limit. */
  pastTarget: boolean;
  /** Active date and its basis for search and text views. */
  basis: string;
}

/** Earliest due first; undated last (by referral date). */
const byDue = (a: AgendaItem, b: AgendaItem) =>
  a.due && b.due ? a.due.localeCompare(b.due) : a.due || b.due ? Number(Boolean(b.due)) - Number(Boolean(a.due))
    : a.ev.referralDate.localeCompare(b.ev.referralDate);

export function agendaItem(ev: InitialEval, settings: Settings, todayISO: string): AgendaItem {
  const stage = initialEvalStage(ev);
  const mark = initialMark(ev, settings, todayISO);
  const due = mark.shown;
  const working = (stage === 'consent' || stage === 'active') && !reportFinished(ev);
  return {
    ev, mark,
    stage,
    due,
    tone: working && (!mark.passed || mark.overdue) ? dueTone(due, todayISO) : '',
    pastTarget: working && pastInitialTarget(ev, settings, todayISO),
    basis: working ? dueText(mark, fmtMD) : '',
  };
}

export interface InitialEvalAgenda {
  /** Open evals whose due date is past or within 14 days. */
  urgent: AgendaItem[];
  consent: AgendaItem[];
  active: AgendaItem[];
  decision: AgendaItem[];
  /** Newest first. */
  decided: AgendaItem[];
  overdue: number;
  soon: number;
  open: number;
}

/** Agenda sections, each sorted by eval due. An eval sits in exactly one section. */
export function buildInitialEvalAgenda(evals: InitialEval[], settings: Settings, todayISO: string): InitialEvalAgenda {
  const urgent: AgendaItem[] = [];
  const consent: AgendaItem[] = [];
  const active: AgendaItem[] = [];
  const decision: AgendaItem[] = [];
  const decided: AgendaItem[] = [];
  for (const ev of evals) {
    const item = agendaItem(ev, settings, todayISO);
    if (item.tone) urgent.push(item);
    else if (item.stage === 'consent') consent.push(item);
    else if (item.stage === 'active') active.push(item);
    else if (item.stage === 'decision') decision.push(item);
    else decided.push(item);
  }
  for (const list of [urgent, consent, active, decision]) list.sort(byDue);
  decided.sort((a, b) => -byDue(a, b));
  return {
    urgent,
    consent,
    active,
    decision,
    decided,
    overdue: urgent.filter((i) => i.tone === 'overdue').length,
    soon: urgent.filter((i) => i.tone === 'soon').length,
    open: evals.length - decided.length,
  };
}

/** Evals whose student was added to the caseload this school year. */
export function addedThisYear(data: AppData, now: Date): number {
  const start = toISO(schoolYearStart(now));
  const added = new Map(data.students.map((s) => [s.id, s.dateAdded]));
  return data.initialEvals.filter((e) => e.addedStudentId && (added.get(e.addedStudentId) ?? '') >= start).length;
}
