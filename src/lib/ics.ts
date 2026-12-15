import { dueLabel } from './dueMarks';
import type { AppData } from './types';
import { addDays, parseISO, toISO } from './dates';
import { collectCalendarEvents } from './calendarEvents';

export interface CalendarOptions {
  /** Write 'A.G.' instead of full student names. */
  initialsOnly: boolean;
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

/**
 * RFC 5545 floating local date-time ("20261209T100000"): meetings are stored as local wall-clock times with no zone,
 * so they stay at the same clock time wherever the calendar is opened. `minute` may reach 1440 (an end at midnight).
 */
function localDateTime(date: string, minute: number): string {
  const day = minute >= 24 * 60 ? toISO(addDays(parseISO(date)!, 1)) : date;
  const m = minute % (24 * 60);
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${day.replace(/-/g, '')}T${hh}${mm}00`;
}

export function buildCalendar(data: AppData, today: Date, opts: CalendarOptions = { initialsOnly: true }): string {
  const events = collectCalendarEvents(data, today, { initialsOnly: opts.initialsOnly });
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
    const summary = e.mark && dueLabel(e.mark) ? `${dueLabel(e.mark)} · ${e.summary}` : e.summary;
    const timed = e.timed && e.startMinute !== undefined && e.durationMinutes !== undefined;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}@slp-planner`,
      `DTSTAMP:${stamp}`,
      ...(timed
        ? [`DTSTART:${localDateTime(e.date, e.startMinute!)}`, `DTEND:${localDateTime(e.date, e.startMinute! + e.durationMinutes!)}`]
        : [`DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${toISO(addDays(parseISO(e.date)!, 1)).replace(/-/g, '')}`]),
      `SUMMARY:${escapeText(summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push(
      `STATUS:${e.tentative ? 'TENTATIVE' : 'CONFIRMED'}`,
      // A timed meeting holds the time (busy); all-day items never block a calendar.
      `TRANSP:${timed ? 'OPAQUE' : 'TRANSPARENT'}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(summary)}`,
      'TRIGGER:-P1D',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
