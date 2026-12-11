import { addDaysISO, fmtDate, mondayOf, parseISO, toISO, validISO } from './dates';
import {
  annualStatutoryLimit,
  caseloadEvalIepDue,
  effectiveAnnualDue,
  effectiveTriennialDue,
  evalDone,
  iepCopyOwed,
  iepMeetingDue,
  iepMeetingStatutoryDue,
  initialArdDue,
  initialArdLegal,
  reevalTriennial,
  transferIepDue,
  triennialStatutoryLimit,
} from './evals';
import { reedBy } from './texasRules';
import type { AppData, IepMeeting } from './types';

/**
 * A student with an open re-eval has two IEP dates: the re-eval's (consent + N calendar days) and the
 * triennial on their record. Returns a note naming both so the difference is explained, or ''.
 */
export function reevalDueNote(data: AppData, person: string): string {
  const ev = data.caseloadEvals.find((e) => e.studentId === person && e.consentDate && !evalDone(e));
  if (!ev) return '';
  const triennial = data.students.find((s) => s.id === person)?.triennialDue;
  const due = caseloadEvalIepDue(ev, data);
  if (due === triennial) return `Re-eval due ${fmtDate(due)}, the triennial date`;
  return `Re-eval due ${fmtDate(due)} (${data.settings.caseloadEvalDays} calendar days after consent)${
    triennial ? ` · triennial due ${fmtDate(triennial)}` : ''
  }`;
}

/** The REED date for a student with an open re-eval whose review of existing data isn't done, or ''. */
export function openReedBy(data: AppData, person: string): string {
  const ev = data.caseloadEvals.find((e) => e.studentId === person && !evalDone(e));
  return ev && !ev.reedDate && !ev.consentDate ? reedBy(data.settings.tracker, reevalTriennial(data, ev)) : '';
}

export type SchedulingNeed = { person: string; meetingType: string; due: string; draft?: IepMeeting; note?: string; urgent?: boolean };
type MeetingFlag = { meeting: IepMeeting; due: string; past: boolean; late: boolean };
/** A finished IEP whose copy hasn't gone to the parent; `due` is '' when no day count applies yet. */
export type CopyOwed = { meeting: IepMeeting; due: string };

export function buildIepAgenda(data: AppData, today: string) {
  const soon = addDaysISO(today, 14);
  const scheduling: SchedulingNeed[] = [];
  const attention: MeetingFlag[] = [];
  const completed: IepMeeting[] = [];
  const copies: CopyOwed[] = [];
  const upcoming = new Map<string, IepMeeting[]>();
  const undated = new Map<string, IepMeeting>();
  const countedDrafts = new Set<string>();
  const latestDated = new Map<string, string>();
  const added = new Map(data.initialEvals.map((e) => [e.id, e.addedStudentId]));
  const keyOf = (person: string, type: string) =>
    `${added.get(person) || person}:${type}`;
  const openTransfers = new Map<string, { due: string; verified: string }>();
  for (const s of data.students) {
    if (s.dismissed) continue;
    const verified = validISO(s.transferVerified);
    const due = transferIepDue(s, data.settings);
    if (verified && parseISO(due)) openTransfers.set(s.id, { due, verified });
  }
  const transferMatched = new Set<string>();

  const ordered = [...data.iepMeetings].sort(
    (a, b) => a.date.localeCompare(b.date) || Number(b.done) - Number(a.done),
  );
  for (const m of ordered) {
    const personId = added.get(m.person) || m.person;
    const key = keyOf(m.person, m.meetingType);
    const date = parseISO(m.date);
    if (date) latestDated.set(key, m.date);
    else if (!m.done && !undated.has(key)) undated.set(key, m);

    const openTransfer = date ? openTransfers.get(personId) : undefined;
    let transferDue = '';
    if (openTransfer && m.date >= openTransfer.verified && !transferMatched.has(personId)) {
      transferMatched.add(personId);
      transferDue = openTransfer.due;
    }

    if (m.done) {
      completed.push(m);
      const owed = iepCopyOwed(data, m);
      if (owed) copies.push({ meeting: m, due: owed.due });
    } else if (date) {
      const meetingDue = validISO(iepMeetingDue(data, m, today));
      const statutoryDue = validISO(iepMeetingStatutoryDue(data, m, today)) || meetingDue;
      const due = transferDue && (!meetingDue || transferDue < meetingDue) ? transferDue : meetingDue;
      const lateLimit = transferDue && (!statutoryDue || transferDue < statutoryDue) ? transferDue : statutoryDue;
      const past = m.date < today;
      const late = Boolean(lateLimit && m.date > lateLimit);
      if (past || late) attention.push({ meeting: m, due: late ? lateLimit : due, past, late });
      else {
        const week = toISO(mondayOf(date));
        const group = upcoming.get(week);
        if (group) group.push(m);
        else upcoming.set(week, [m]);
      }
    }
  }

  const addNeed = (person: string, meetingType: string, due: string, cycleStart: string) => {
    if (!parseISO(due) || due > soon) return;
    const key = keyOf(person, meetingType);
    const latest = latestDated.get(key);
    if (latest && latest > cycleStart) return;
    const draft = undated.get(key);
    if (draft) countedDrafts.add(draft.id);
    scheduling.push({ person, meetingType, due, draft });
  };
  const dismissed = new Set<string>();
  for (const s of data.students) {
    if (s.dismissed) {
      dismissed.add(s.id);
      continue;
    }
    // Historical meetings from a previous cycle do not satisfy the current deadline.
    const annualDue = effectiveAnnualDue(s, today);
    const annualLimit = annualStatutoryLimit(s);
    const triennialDue = effectiveTriennialDue(s, today);
    const triennialLimit = triennialStatutoryLimit(s);
    addNeed(s.id, 'Annual', annualDue, addDaysISO(annualLimit || annualDue, -365));
    addNeed(s.id, 'Triennial', triennialDue, addDaysISO(triennialLimit || triennialDue, -365));
  }
  for (const [studentId, { due }] of openTransfers) {
    // The 20 days are short, so a transfer shows here from the day eligibility is verified.
    if (transferMatched.has(studentId)) continue;
    const draft = undated.get(keyOf(studentId, ''));
    if (draft) countedDrafts.add(draft.id);
    scheduling.push({ person: studentId, meetingType: '', due, draft, note: 'Transfer IEP · 20 school days from verified eligibility' });
  }
  for (const e of data.initialEvals) {
    // Not on this caseload: someone else holds that ARD.
    if (dismissed.has(e.addedStudentId) || e.qualifies === 'Yes - not mine') continue;
    const person = e.addedStudentId || e.id;
    const legal = initialArdLegal(e, data.settings, today);
    if (legal.summerEsy) {
      const key = keyOf(person, 'Initial');
      const latest = latestDated.get(key);
      if (!latest || (e.consentDate && latest <= e.consentDate)) {
        const draft = undated.get(key);
        if (draft) countedDrafts.add(draft.id);
        scheduling.push({
          person,
          meetingType: 'Initial',
          due: '',
          draft,
          urgent: true,
          note: 'Initial ARD · Urgent (summer ESY — meet as expeditiously as possible)',
        });
      }
      continue;
    }
    const due = initialArdDue(e, data.settings, today);
    addNeed(person, 'Initial', due, e.consentDate);
  }
  for (const m of ordered) {
    if (!m.done && !parseISO(m.date) && !countedDrafts.has(m.id)) {
      scheduling.push({ person: m.person, meetingType: m.meetingType, due: iepMeetingDue(data, m, today), draft: m });
    }
  }
  scheduling.sort((a, b) =>
    Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) ||
    (a.due && b.due ? a.due.localeCompare(b.due) : Number(Boolean(b.due)) - Number(Boolean(a.due))),
  );
  return { scheduling, attention, upcoming, copies, completed: completed.reverse() };
}
