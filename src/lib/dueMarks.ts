import { fmtDate, todayISO, validISO } from './dates';
import * as rules from './evals';
import { findPerson } from './people';
import { EVAL_ROLE_LABEL, INTERNAL_DUE_SCHOOL_DAYS, PEER_REQUEST_SCHOOL_DAYS, absenceExtensionDays, peerRequestBy, type EvalRole } from './texasRules';
import type { AppData, CaseloadEval, IepMeeting, InitialEval, Settings, Student } from './types';

export interface DueMark {
  shown: string;
  target: string;
  legal: string;
  kind: 'target' | 'legal' | 'targetPassed' | 'yourDate' | 'plain';
  heading: string;
  rule: string;
  legalRule: string;
  role?: EvalRole;
  /** `target` is a date the SLP entered that matches neither the rule's target nor the legal deadline. */
  typed?: boolean;
  /** With `typed`: the target the rules would set (described by `rule`), for the tooltip. */
  ruleTarget?: string;
  estimated?: boolean;
  passed: boolean;
  overdue: boolean;
}

type Details = Partial<Pick<DueMark, 'target' | 'legal' | 'legalRule' | 'typed' | 'ruleTarget' | 'estimated' | 'role'>>;

// The rules choose the active date. A personal reminder can pass without a missed deadline.
function mark(shown: string, today: string, heading: string, rule: string, details: Details = {}): DueMark {
  shown = validISO(shown);
  const target = validISO(details.target);
  const legal = validISO(details.legal);
  const passed = !!target && target < today && (!legal || target < legal);
  const kind = !shown ? 'plain' : details.typed && shown === target ? 'yourDate'
    : shown === legal ? (passed ? 'targetPassed' : 'legal') : target ? 'target' : 'plain';
  return { legalRule: '', ...details, shown, target, legal, heading, rule, kind, passed,
    overdue: !!shown && (legal || shown) < today && (!!legal || !target) };
}

export function cycleMark(s: Pick<Student, 'annualDue' | 'annualStatutoryDue' | 'triennialDue' | 'triennialStatutoryDue'>, cycle: 'annual' | 'triennial', today = todayISO()) {
  const annual = cycle === 'annual';
  const target = validISO(annual ? s.annualDue : s.triennialDue);
  const legal = annual ? rules.annualStatutoryLimit(s) : rules.triennialStatutoryLimit(s);
  const shown = annual ? rules.effectiveAnnualDue(s, today) : rules.effectiveTriennialDue(s, today);
  const heading = annual ? 'Annual IEP' : 'Triennial review';
  if (target === legal) return mark(shown, today, heading, 'Date on file');
  return mark(shown, today, heading, 'One day before the legal deadline', {
    target, legal, legalRule: annual ? '365 days after the review' : 'Three years after the evaluation',
  });
}

const reportRule = (role: EvalRole) => `${INTERNAL_DUE_SCHOOL_DAYS[role]} school days before the legal deadline`;

export function reevalMark(ev: CaseloadEval, data: AppData, today = todayISO()) {
  const shown = rules.caseloadEvalIepDue(ev, data, today);
  if (!shown) return mark('', today, 'Re-evaluation', '');
  const legal = rules.reevalFederalDue(ev, data, today);
  const role = rules.caseloadEvalRole(ev, data);
  return mark(shown, today, 'Evaluation report', reportRule(role), {
    role, legal, target: rules.caseloadEvalInternalDue(ev, data, today),
    legalRule: legal === rules.reevalTriennial(data, ev, today) ? 'The triennial sets the deadline'
      : `${data.settings.caseloadEvalDays} calendar days after consent`,
  });
}

export function initialMark(ev: InitialEval, settings: Settings, today = todayISO()) {
  const limit = rules.initialEvalLimit(ev, settings);
  const role = rules.initialEvalRole(ev);
  const ruleTarget = rules.initialEvalTarget(ev, settings);
  // A typed date on the rule's target or the legal deadline reads as Target or Legal, not as the SLP's own date.
  const typed = rules.initialEvalTypedDue(ev, settings);
  const own = typed && typed !== limit.date ? typed : '';
  return mark(rules.initialEvalDue(ev, settings, today), today, 'Evaluation report', reportRule(role), {
    role, typed: !!own, target: own || ruleTarget, ruleTarget: own && ruleTarget,
    legal: limit.date, legalRule: limit.rule, estimated: limit.estimated,
  });
}

export function peerMark(ev: InitialEval | CaseloadEval, data: AppData, today = todayISO()) {
  if (!('studentId' in ev)) return initialPeerMark(ev, data.settings, today);
  const ruleDate = peerRequestBy(data.settings.tracker, rules.caseloadEvalInternalDue(ev, data, today));
  return peerRequestMark(ev, rules.caseloadEvalPeerBy(ev, data, today), ruleDate, today);
}

export function initialPeerMark(ev: InitialEval, settings: Settings, today = todayISO()) {
  const ruleDate = peerRequestBy(settings.tracker, rules.initialEvalTarget(ev, settings));
  return peerRequestMark(ev, rules.initialEvalPeerBy(ev, settings), ruleDate, today);
}

/** A typed request date on the rule's own date is that target, not the SLP's own date. */
function peerRequestMark(ev: InitialEval | CaseloadEval, date: string, ruleDate: string, today: string) {
  const typed = !!validISO(ev.peerReviewBy) && date !== validISO(ruleDate);
  return mark(date, today, 'Peer review request', `${PEER_REQUEST_SCHOOL_DAYS} school days before the report target`,
    { target: date, typed, ruleTarget: typed ? ruleDate : '' });
}

export function ardMark(ev: InitialEval, settings: Settings, today = todayISO()) {
  const limit = rules.initialArdLegal(ev, settings, today);
  const shown = rules.initialArdDue(ev, settings, today);
  const district = rules.initialArdTarget(ev, settings, today);
  const plan = rules.initialArdPlan(ev, settings, today).date;
  const projected = shown !== district && shown === plan && plan !== limit.date;
  const target = projected ? plan : district || (plan < limit.date ? plan : '');
  return mark(shown, today, 'Initial ARD', projected || !district ? 'Planned from the report due date'
    : `${settings.initialIepDays} calendar days after the report ${rules.reportFinished(ev) ? 'was finished' : 'is due'}`, {
    target: shown && (!limit.date || target < limit.date) ? target : '', legal: limit.date,
    legalRule: (rules.reportFinished(ev) ? '' : 'Projected for ') + limit.rule, estimated: limit.estimated,
  });
}

export function revisionMark(date: string, settings: Settings, today = todayISO()) {
  return mark(date, today, 'Revision ARD', `${settings.reevalArdDays ?? 30} calendar days after the report was locked`);
}

export function meetingMark(data: AppData, m: IepMeeting, today = todayISO()) {
  const shown = rules.iepMeetingDue(data, m, today);
  const linked = rules.evalArdFor(data, m, today);
  const p = m.person ? findPerson(data, m.person) : null;
  const s = p?.kind === 'student' ? p.rec : undefined;
  const cycle = s && (m.meetingType === 'Annual' || m.meetingType === 'Triennial')
    ? cycleMark(s, m.meetingType === 'Triennial' ? 'triennial' : 'annual', today)
    : null;
  const ev = linked?.kind === 'initial' || m.meetingType === 'Initial'
    ? data.initialEvals.find(e => e.id === m.person || (!!m.person && e.addedStudentId === m.person))
    : undefined;
  const evalM = linked?.kind === 'reeval'
    ? revisionMark(linked.due, data.settings, today)
    : linked?.kind === 'initial' && ev
      ? ardMark(ev, data.settings, today)
      : null;

  if (evalM && cycle?.shown) {
    if (!evalM.shown) return cycle;
    const evalLimit = evalM.legal || evalM.shown;
    const cycleLimit = cycle.legal || cycle.shown;
    if (cycle.shown < evalM.shown || (cycle.shown === evalM.shown && cycleLimit < evalLimit)) return cycle;
    if (cycleLimit && (!evalLimit || cycleLimit < evalLimit)) {
      return mark(evalM.shown, today, evalM.heading, evalM.rule, {
        target: evalM.target && evalM.target < cycleLimit ? evalM.target : '',
        legal: cycleLimit,
        legalRule: cycle.legalRule ? `${cycle.heading}: ${cycle.legalRule}` : `${cycle.heading} date on file`,
      });
    }
    return evalM;
  }
  if (evalM?.shown) return evalM;
  if (m.meetingType === 'Initial' && ev && shown) return ardMark(ev, data.settings, today);
  if (s && shown && m.meetingType === 'Revision') {
    // Not an evaluation ARD: a revision has no deadline of its own, only the current IEP's annual dates.
    const annual = cycleMark(s, 'annual', today);
    return { ...annual, heading: 'Revision ARD',
      rule: `Annual IEP ${annual.target ? 'target' : 'date'}. A revision has no deadline of its own`,
      legalRule: annual.legal ? 'The current IEP ends (365 days after the review)' : '' };
  }
  if (cycle?.shown) return cycle;
  if (s && shown) return cycleMark(s, 'annual', today);
  return mark(shown, today, 'IEP meeting', '', { legal: rules.iepMeetingStatutoryDue(data, m, today) });
}

export const dueHeading = (m: DueMark) => m.heading + (m.role ? ' · ' + EVAL_ROLE_LABEL[m.role] : '');
export const targetLabel = (m: DueMark) => m.typed ? 'Your date' : 'Target';
export const legalLabel = (m: DueMark) => m.estimated ? 'Est. legal' : 'Legal';
export const dueLabel = (m: DueMark) => m.kind === 'plain' ? '' : m.kind === 'target' || m.kind === 'yourDate' ? targetLabel(m) : legalLabel(m);
export const passedLabel = (m: DueMark) => m.typed ? 'Your date passed' : 'Target passed';

export function dueText(m: DueMark, format: (date: string) => string = fmtDate, closed = false) {
  if (!m.shown) return '';
  if (m.kind === 'plain') return format(m.shown);
  const target = m.target && `${targetLabel(m)} ${format(m.target)}`;
  const legal = m.legal && `${legalLabel(m)} ${format(m.legal)}`;
  return [...(m.shown === m.legal && m.kind !== 'yourDate' ? [legal, target] : [target, legal]),
    !closed && m.passed && passedLabel(m)].filter(Boolean).join(' · ');
}

/** A transfer student's IEP: a legal deadline only, 20 school days after eligibility was verified. */
export function transferMark(due: string, estimated: boolean, today = todayISO(), absences?: number | null) {
  const extra = absenceExtensionDays(absences ?? 0);
  return mark(due, today, 'Transfer IEP', '', {
    legal: due, legalRule: '20 school days after eligibility was verified' + (extra ? `, plus ${extra} days for absences` : ''), estimated,
  });
}

export function reedMark(date: string, today = todayISO()) {
  return mark(date, today, 'REED recommendation', '45 school days before the triennial date', { target: date });
}
