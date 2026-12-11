import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  Flag,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CalendarExportDialog } from './CalendarExportDialog';
import { EmptyState } from './Mascot';
import {
  buildWeekSchedule,
  createCalendarEventIndex,
  findNextScheduledDate,
  type CalendarDay,
  type CalendarEvent,
} from '../lib/calendarEvents';
import { addDaysISO, fmtDowMD, fmtMD, MONTH_NAMES, parseISO, todayISO } from '../lib/dates';
import { useNav } from '../lib/nav';
import { listShortName } from '../lib/people';
import { fmtRange, WEEKDAY_LABEL } from '../lib/schedule';
import { effectivePlanSetting } from '../lib/sessionSetting';
import { track } from '../lib/telemetry';
import type { AppData, PlannedSession, Weekday } from '../lib/types';
import './AvailabilityCalendar.css';

function fmtWeekRange(startISO: string, endISO: string): string {
  const a = parseISO(startISO);
  const b = parseISO(endISO);
  if (!a || !b) return startISO;
  const sm = MONTH_NAMES[a.getMonth()]!.slice(0, 3);
  const em = MONTH_NAMES[b.getMonth()]!.slice(0, 3);
  if (a.getFullYear() !== b.getFullYear()) return `${sm} ${a.getDate()}, ${a.getFullYear()} – ${em} ${b.getDate()}, ${b.getFullYear()}`;
  if (a.getMonth() === b.getMonth()) return `${sm} ${a.getDate()}–${b.getDate()}, ${a.getFullYear()}`;
  return `${sm} ${a.getDate()} – ${em} ${b.getDate()}, ${a.getFullYear()}`;
}

function untimedLabel(ev: CalendarEvent): string {
  if (ev.kind === 'meeting') return 'ARD · Time unset';
  if (ev.kind === 'appointment') return 'Eval · Time unset';
  return 'Due date';
}

export function AvailabilityCalendar({
  data,
  anchorDate,
  onAnchorChange,
  onOpenPlan,
  onEditPlan,
}: {
  /** Data with display-ready category names for conflict lines. */
  data: AppData;
  anchorDate: string;
  onAnchorChange: (iso: string) => void;
  onOpenPlan: (dateISO: string, wd: Weekday) => void;
  onEditPlan: (plan: PlannedSession) => void;
}) {
  const nav = useNav();
  const [exportOpen, setExportOpen] = useState(false);

  const nowISO = todayISO();
  const now = useMemo(() => parseISO(nowISO)!, [nowISO]);
  const eventIndex = useMemo(() => createCalendarEventIndex(data, now), [data, now]);
  const week = useMemo(
    () => buildWeekSchedule(data, anchorDate || nowISO, now, eventIndex),
    [data, anchorDate, now, nowISO, eventIndex],
  );

  const totalItems = week.counts.sessions + week.counts.meetings + week.counts.milestones;
  const nextOpenDay = week.schoolDays.find((d) => d.isSchoolDay && d.weekday && d.iso >= nowISO);
  const nextDate = useMemo(
    () => (totalItems === 0 ? findNextScheduledDate(data, week.sundayEnd, now, eventIndex) : ''),
    [data, week.sundayEnd, now, totalItems, eventIndex],
  );

  const shortNameById = useMemo(
    () => new Map(data.students.map((s) => [s.id, listShortName(data, s)])),
    [data],
  );
  const studentNames = (ids: string[]) => ids.map((id) => shortNameById.get(id) ?? 'Unknown student').join(', ');

  const shiftWeek = (deltaDays: number) => {
    const next = addDaysISO(week.weekStart, deltaDays);
    if (next) {
      onAnchorChange(next);
      track('feature', 'availability_calendar', 'navigate');
    }
  };

  const renderEventRow = (ev: CalendarEvent) => {
    const overdue = ev.date < nowISO;
    const Icon = ev.kind === 'meeting' ? CalendarDays : ev.kind === 'appointment' ? ClipboardCheck : Flag;
    return (
      <li key={ev.uid}>
        <button
          type="button"
          className={`avcal-item is-untimed${overdue ? ' is-overdue' : ''}`}
          onClick={() => {
            track('feature', 'availability_calendar', 'open_event');
            nav.go(ev.page, ev.params, 'link');
          }}
        >
          <span className="avcal-untimed-tag">
            <Icon size={14} strokeWidth={2.2} aria-hidden />
            {untimedLabel(ev)}
          </span>
          <span className="avcal-main">
            <span className="avcal-title">{ev.summary}</span>
            {(ev.statusLabel || overdue) && (
              <span className="avcal-meta">
                {overdue && <span className="avcal-overdue-pill">Overdue</span>}
                {ev.statusLabel && <span className="avcal-status-pill">{ev.statusLabel}</span>}
              </span>
            )}
          </span>
          <ChevronRight size={16} strokeWidth={2.2} className="avcal-chev" aria-hidden />
        </button>
      </li>
    );
  };

  const renderDay = (d: CalendarDay) => {
    const untimed = [...d.meetings, ...d.milestones];
    const hasAny = d.sessions.length > 0 || untimed.length > 0;
    return (
      <section key={d.iso} className={`avcal-day${d.isToday ? ' is-today' : ''}${!d.isSchoolDay ? ' is-closed' : ''}`} aria-label={fmtDowMD(d.iso)}>
        <div className="avcal-day-head">
          <h3 className="avcal-day-title">
            <span>{d.weekday ? WEEKDAY_LABEL[d.weekday] : fmtDowMD(d.iso).split(' ')[0]}</span>
            <span>{fmtMD(d.iso)}</span>
          </h3>
          {d.isToday && <span className="avcal-today-pill">Today</span>}
          {!d.isSchoolDay && d.closureLabel && <span className="avcal-closed-pill">{d.closureLabel}</span>}
          {d.isSchoolDay && d.weekday && (
            <button
              type="button"
              className="btn btn-quiet btn-small avcal-day-add"
              aria-label={`Plan a session on ${fmtDowMD(d.iso)}`}
              onClick={() => onOpenPlan(d.iso, d.weekday!)}
            >
              <CalendarPlus size={14} strokeWidth={2.2} aria-hidden /> Plan
            </button>
          )}
        </div>

        <div className="avcal-day-body">
          {!d.isSchoolDay && !d.isWeekend && (
            <p className="avcal-closed-note">
              {d.closureLabel}: recurring therapy sessions are skipped on this date.
            </p>
          )}

          {untimed.length > 0 && (
            <ul className="avcal-list" aria-label={`Untimed events for ${fmtDowMD(d.iso)}`}>
              {untimed.map(renderEventRow)}
            </ul>
          )}

          {d.sessions.length > 0 && (
            <ul className="avcal-list" aria-label={`Planned sessions for ${fmtDowMD(d.iso)}`}>
              {d.sessions.map((item) => (
                <li key={item.plan.id} className="avcal-row-wrap">
                  <button
                    type="button"
                    className={`avcal-item${item.conflicts.length ? ' is-warn' : ''}`}
                    onClick={() => onEditPlan(item.sourcePlan)}
                  >
                    <span className="avcal-time">{fmtRange(item.plan.start, item.plan.minutes)}</span>
                    <span className="avcal-main">
                      <span className="avcal-title">{studentNames(item.plan.studentIds)}</span>
                      <span className="avcal-meta">
                        <span>{effectivePlanSetting(item.plan) || 'Planned session'}</span>
                        <span>{item.plan.minutes} min</span>
                        {item.plan.everyWeeks === 0 ? <span>One-off</span> : <span>{item.plan.everyWeeks === 1 ? 'Weekly' : `Every ${item.plan.everyWeeks} wks`}</span>}
                        {item.omittedCount > 0 && (
                          <span>
                            {item.omittedCount} {item.omittedCount === 1 ? 'student' : 'students'} omitted on this date
                          </span>
                        )}
                        {item.conflicts.length > 0 && (
                          <span className="avcal-warn-line" title={item.conflicts.join('\n')}>
                            <AlertTriangle size={13} strokeWidth={2.4} aria-hidden />
                            {item.conflicts[0]}
                            {item.conflicts.length > 1 ? ` (+${item.conflicts.length - 1})` : ''}
                          </span>
                        )}
                      </span>
                    </span>
                    <ChevronRight size={16} strokeWidth={2.2} className="avcal-chev" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-small avcal-log-btn"
                    aria-label={`Open Sessions for ${fmtDowMD(d.iso)}`}
                    title={`Open Sessions for ${fmtDowMD(d.iso)}`}
                    onClick={() => {
                      track('feature', 'availability_calendar', 'open_sessions');
                      nav.go('sessionLogs', { date: d.iso }, 'link');
                    }}
                  >
                    Sessions
                  </button>
                </li>
              ))}
            </ul>
          )}

          {!hasAny && d.isSchoolDay && <p className="avcal-day-empty">No sessions, ARDs, or deadlines.</p>}
        </div>
      </section>
    );
  };

  return (
    <div className="avcal" data-area="availability_calendar">
      <div className="avcal-bar">
        <div className="avcal-nav" role="group" aria-label="Week navigation">
          <button type="button" className="icon-btn" aria-label="Previous week" title="Previous week" onClick={() => shiftWeek(-7)}>
            <ChevronLeft size={17} strokeWidth={2.2} aria-hidden />
          </button>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              onAnchorChange(todayISO());
              track('feature', 'availability_calendar', 'today');
            }}
          >
            Today
          </button>
          <button type="button" className="icon-btn" aria-label="Next week" title="Next week" onClick={() => shiftWeek(7)}>
            <ChevronRight size={17} strokeWidth={2.2} aria-hidden />
          </button>
        </div>

        <h2 className="avcal-range">{fmtWeekRange(week.weekStart, week.weekEnd)}</h2>

        {week.isNoSchoolWeek && <span className="avcal-week-note">No school week</span>}
        {week.isIndirectWeek && <span className="avcal-week-note">Indirect week</span>}

        <span className="spacer" />

        <label className="avcal-jump">
          <span>Jump to</span>
          <input
            type="date"
            aria-label="Jump to date"
            value={anchorDate || nowISO}
            onChange={(e) => {
              if (e.target.value) {
                onAnchorChange(e.target.value);
                track('feature', 'availability_calendar', 'jump');
              }
            }}
          />
        </label>

        <button
          type="button"
          className="btn btn-small"
          onClick={() => {
            setExportOpen(true);
            track('feature', 'availability_calendar', 'export_ics');
          }}
        >
          <Download size={15} strokeWidth={2.2} aria-hidden /> Export .ics
        </button>
      </div>

      <p className="avcal-summary" role="status">
        <span>
          <strong>{week.counts.sessions}</strong> planned {week.counts.sessions === 1 ? 'session' : 'sessions'}
        </span>
        <span aria-hidden>·</span>
        <span>
          <strong>{week.counts.meetings}</strong> scheduled {week.counts.meetings === 1 ? 'ARD / eval' : 'ARDs / evals'}
        </span>
        <span aria-hidden>·</span>
        <span>
          <strong>{week.counts.milestones}</strong> dated {week.counts.milestones === 1 ? 'milestone' : 'milestones'}
        </span>
        {week.counts.overdue > 0 && (
          <>
            <span aria-hidden>·</span>
            <span className="tone-danger">
              <strong>{week.counts.overdue}</strong> overdue
            </span>
          </>
        )}
      </p>

      {totalItems === 0 ? (
        <EmptyState
          title={week.isNoSchoolWeek ? 'No school this week' : 'Nothing scheduled this week'}
        >
          {week.isNoSchoolWeek
            ? 'Recurring sessions are paused for this break, and no ARDs or deadlines fall in this week.'
            : 'No planned sessions, scheduled ARDs, or dated milestones fall in this week.'}
          <div className="avcal-empty-actions">
            {nextOpenDay?.weekday && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={() => onOpenPlan(nextOpenDay.iso, nextOpenDay.weekday!)}
              >
                <CalendarPlus size={15} strokeWidth={2.2} aria-hidden /> Plan session
              </button>
            )}
            {nextDate && (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => onAnchorChange(nextDate)}
              >
                <CalendarClock size={15} strokeWidth={2.2} aria-hidden /> Jump to {fmtDowMD(nextDate)}
              </button>
            )}
          </div>
        </EmptyState>
      ) : (
        <>
          <div className="avcal-days">{week.schoolDays.map(renderDay)}</div>
          {week.weekendWithEvents.length > 0 && (
            <>
              <h3 className="avcal-weekend-head">Weekend dates</h3>
              <div className="avcal-days">{week.weekendWithEvents.map(renderDay)}</div>
            </>
          )}
        </>
      )}

      {exportOpen && <CalendarExportDialog onClose={() => setExportOpen(false)} />}
    </div>
  );
}
