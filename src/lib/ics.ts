import type { AppData, InitialEval, Quarter, Student } from './types';
import { QUARTERS } from './types';
import { addDays, parseISO, toISO } from './dates';
import { caseloadEvalIepDue, evalDone, iepCopyOwed, iepMeetingDue, initialArdDue, initialEvalDue, noticeBy, reportFinished, transferIepDue } from './evals';
import { buildCaseloadEvalAgenda } from './caseloadEvalAgenda';
import { findPerson, listName } from './people';

export interface CalendarOptions {
  /** Write 'A.G.' instead of full student names. */
  initialsOnly: boolean;
}

interface CalEvent {
  uid: string;
  date: string;
  summary: string;
  description?: string;
  tentative?: boolean;
}

const escapeText = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

const enc = new TextEncoder();

/** RFC 5545 §3.1: fold lines longer than 75 octets, never splitting a UTF-8 character. */
function fold(line: string): string {
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
      limit = 74; // continuation lines start with one space
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function initials(p: { firstName: string; lastName: string }): string {
  return [p.firstName, p.lastName]
    .map((n) => n.trim()[0])
    .filter(Boolean)
    .map((c) => `${c!.toUpperCase()}.`)
    .join('');
}

export function buildCalendar(data: AppData, today: Date, opts: CalendarOptions = { initialsOnly: true }): string {
  const cutoff = toISO(addDays(today, -30));
  const name = (p: Student | InitialEval) => (opts.initialsOnly ? initials(p) : listName(data, p));
  const events: CalEvent[] = [];
  const push = (e: CalEvent) => {
    if (parseISO(e.date) && e.date >= cutoff) events.push(e);
  };

  for (const m of data.iepMeetings) {
    if (m.done || !m.date) continue;
    const p = m.person ? findPerson(data, m.person) : null;
    if (p?.kind === 'student' && p.rec.dismissed) continue;
    const tentative = m.status === 'Tentative';
    const due = iepMeetingDue(data, m);
    const desc = [m.status && `Status: ${m.status}`, due && `IEP due: ${due}`, m.notes].filter(Boolean).join('\n');
    push({
      uid: `iep-${m.id}`,
      date: m.date,
      summary: `ARD (${m.meetingType || 'IEP'})${p ? ` – ${name(p.rec)}` : ''}`,
      description: desc || undefined,
      tentative,
    });
    const notice = noticeBy(data, m).date;
    if (notice && p) push({ uid: `notice-${m.id}`, date: notice, summary: `Send ARD notice – ${name(p.rec)}` });
  }
  for (const m of data.iepMeetings) {
    const copy = iepCopyOwed(data, m)?.due;
    const p = copy && m.person ? findPerson(data, m.person) : null;
    if (copy && p) push({ uid: `iepcopy-${m.id}`, date: copy, summary: `Send parents the finished IEP – ${name(p.rec)}` });
  }

  for (const s of data.students) {
    if (s.dismissed) continue;
    push({ uid: `annual-${s.id}`, date: s.annualDue, summary: `Annual IEP due – ${name(s)}` });
    push({ uid: `triennial-${s.id}`, date: s.triennialDue, summary: `Triennial due – ${name(s)}` });
    push({ uid: `transfer-${s.id}`, date: transferIepDue(s, data.settings), summary: `Transfer IEP due – ${name(s)}` });
  }

  for (const { student, reedBy } of buildCaseloadEvalAgenda(data, toISO(today)).needs)
    push({ uid: `reed-${student.id}`, date: reedBy, summary: `Finish REED – ${name(student)}` });

  for (const ev of data.caseloadEvals) {
    if (evalDone(ev)) continue;
    const s = data.students.find((x) => x.id === ev.studentId);
    if (!s || s.dismissed) continue;
    push({ uid: `celpeer-${ev.id}`, date: ev.peerReviewBy, summary: `Send eval to peer review – ${name(s)}` });
    if (ev.consentDate)
      push({ uid: `celiep-${ev.id}`, date: caseloadEvalIepDue(ev, data), summary: `Eval IEP due – ${name(s)}` });
  }

  for (const ev of data.initialEvals) {
    if (evalDone(ev) || ev.addedStudentId) continue;
    push({ uid: `inipeer-${ev.id}`, date: ev.peerReviewBy, summary: `Send initial eval to peer review – ${name(ev)}` });
    if (reportFinished(ev)) push({ uid: `iniard-${ev.id}`, date: initialArdDue(ev, data.settings), summary: `Initial ARD due – ${name(ev)}` });
    else push({ uid: `inidue-${ev.id}`, date: initialEvalDue(ev, data.settings), summary: `Initial eval due – ${name(ev)}` });
  }

  for (const q of QUARTERS as Quarter[]) {
    push({ uid: `progress-${q}`, date: data.settings.progressDue[q], summary: `${q.toUpperCase()} progress reports due` });
  }

  events.sort((a, b) => a.date.localeCompare(b.date));
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SLP Planner//Calendar Export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:SLP Planner',
  ];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}@slp-planner`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`,
      `DTEND;VALUE=DATE:${toISO(addDays(parseISO(e.date)!, 1)).replace(/-/g, '')}`,
      `SUMMARY:${escapeText(e.summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push(
      `STATUS:${e.tentative ? 'TENTATIVE' : 'CONFIRMED'}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(e.summary)}`,
      'TRIGGER:-P1D',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
