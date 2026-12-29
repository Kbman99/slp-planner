import { LockRecommendation } from '../components/LockCard';
import { DueDate } from '../components/DueDate';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  Check,
  FileCheck2,
  ChevronRight,
  Plus,
} from 'lucide-react';
import { BirthdayCake } from '../components/BirthdayCake';
import { GettingStarted } from '../components/GettingStarted';
import { useLogSession } from '../components/LogSession';
import { IconChip, Page } from '../components/Page';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { Mascot } from '../components/Mascot';
import { useStore } from '../lib/store';
import { useNav, type NavParams, type PageId } from '../lib/nav';
import { useListPeek } from '../components/SessionPeek';
import { UnfinishedSessions } from '../components/UnfinishedSessions';
import { track } from '../lib/telemetry';
import { dueLabel, passedLabel } from '../lib/dueMarks';
import { plannedOpenRequest } from '../lib/sessionDraft';
import { projectSessionWeek } from '../lib/sessionWeekProjection';
import { plannerRecords } from '../lib/tempoCalendar';
import { fmtClock, fmtRange } from '../lib/schedule';
import { addDaysISO, mondayOf, fmtDowMD, fmtMD, parseISO, toISO } from '../lib/dates';
import { computeDashboard, deadlinePair, nextSession, type ComingItem, type DashEntry } from '../lib/dashboard';
import { birthdaysOn, fullName } from '../lib/people';
import { birthdayLine, clearedLine, noteAttention, pipGreeting } from '../lib/pip';
import './dashboardOnboarding.css';
import './dashboard.css';

const fmtNum = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1));
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
/** How many names a list shows before "and n more". */
const TOP = 5;
/** How many urgent items Due soon shows before expanding. */
const ATTENTION_CAP = 3;
/** Due soon covers two weeks; meetings and evals past that wait under "Later" up to this many days out. */
const LATER_DAYS = 60;

/** "Good morning, Sarah" ("Good morning" without a name). */
function greeting(now: Date, name: string): string {
  const h = now.getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return name ? `${hello}, ${name}` : hello;
}

const Chev = () => <ChevronRight size={16} strokeWidth={2.2} className="dash-chev" aria-hidden />;

function DeadlineRow({ it, expanded, go }: { it: ComingItem; expanded: boolean; go: (p: PageId, params?: NavParams) => void }) {
  const { mark } = it;
  const [task, ...person] = it.text.split(' – ');
  const paired = expanded && mark && (mark.target || mark.legal);
  return (
    <li>
      <button type="button" className={`dash-item tone-${it.tone}`} onClick={() => go(it.page, it.params)}>
        {!paired && <span className="dash-date">
          {mark ? <DueDate mark={mark}><time dateTime={mark.shown}>{fmtMD(mark.shown)}</time></DueDate> : it.dateLabel}
        </span>}
        <span className="dash-entry-text">
          <b>{person.join(' – ') || task}</b>
          <span className="dash-entry-note">{[person.length && task, !paired && mark && dueLabel(mark)].filter(Boolean).join(' · ')}</span>
        </span>
        {it.tone === 'past' ? <strong className="dash-pill">Overdue</strong> :
          mark?.passed && <strong className="dash-count" aria-label={passedLabel(mark)}>Passed</strong>}
        {paired && <DueDate mark={mark}>
          {deadlinePair(mark).map((part, i) => <span key={i} className="dash-deadline">
            {part ? <><small>{part.label}</small><time dateTime={part.date}>{fmtMD(part.date)}</time></> : '—'}
          </span>)}
        </DueDate>}
        <Chev />
      </button>
    </li>
  );
}

function TodayAgenda({ clock }: { clock: Date }) {
  const { data } = useStore();
  const { go } = useNav();
  const peek = useListPeek();
  const log = useLogSession();
  const date = toISO(clock);
  const { events, rows, closure } = useMemo(() => {
    const day = parseISO(date)!;
    const week = projectSessionWeek({ data, monday: toISO(mondayOf(day)), todayIso: date });
    const events = [...week.events, ...week.weekendEvents].filter(e => e.date === date);
    const records = plannerRecords(data, day).filter(r => r.date === date && r.kind !== 'milestone');
    const rows = [
      ...events.map(event => ({ start: event.startMin, event })),
      ...records.map(record => ({ start: record.startMinute, record })),
    ].sort((a, b) => (a.start ?? 1440) - (b.start ?? 1440));
    return { events, rows, closure: week.days.find(d => d.iso === date)?.closure };
  }, [data, date]);
  const next = nextSession(events, clock, closure?.note || closure?.label);
  // Keep the current session in reach even after a long morning of saved logs.
  const heroIndex = rows.findIndex(row => 'event' in row && row.event === next.event);
  const agenda = heroIndex > 0 ? [rows[heroIndex], ...rows.filter((_, i) => i !== heroIndex)] : rows;
  return <section data-area="today">
    <h2 className="dash-h2"><IconChip icon={CalendarDays} />Today
      <button className="link-btn" onClick={() => go('sessionLogs', { view: 'today' })}>All sessions <Chev /></button>
    </h2>
    {peek.panel}
    {!next.event && <p className="dash-rest">{next.message}</p>}
    {agenda.map(row => {
      if ('record' in row) {
        const r = row.record;
        return <button key={r.uid} className="agenda-line agenda-open" onClick={() => go(r.page, r.params)}>
          <span className="agenda-time">{r.startMinute == null ? 'Time unset' : fmtClock(r.startMinute)}</span>
          <span>{r.summary}<small>{r.statusLabel}</small></span><Chev />
        </button>;
      }
      const e = row.event;
      const hero = e === next.event;
      const primary = e.actions?.find(a => a.primary);
      const target = primary && e.actionTargets[primary.id];
      const names = e.participants.map(p => e.participants.length > 1 ? p.shortName || p.name : p.name).join(', ') || e.title;
      const action = target?.kind === 'resume-draft' ? 'Resume' : target?.kind === 'edit-log' ? 'Edit' :
        e.kind === 'mixed' ? 'Log remaining' : hero && e.participants.length > 1 ? 'Log group' : 'Log';
      return <div key={e.id} className={`agenda-line${hero ? ' agenda-hero' : ''}`}>
        <button type="button" className="agenda-open" onClick={() => peek.show(events, e)}>
          <span className="agenda-time">{e.startMin == null ? 'Time unset' : hero && e.durationMin ? fmtRange(e.startMin, e.durationMin) : fmtClock(e.startMin)}</span>
          <span>{hero && <small>{next.message}</small>}{names}
            <small>{[e.settingLabel, e.durationMin && `${e.durationMin} min`, e.kind !== 'planned' && e.statusLabel].filter(Boolean).join(' · ')}</small>
          </span>
        </button>
        {target && <button type="button" className={hero ? 'btn btn-primary' : 'btn btn-small'}
          aria-label={`${action} for ${names}`} onClick={() => {
            if (target.kind === 'log-plan') {
              if (hero) track('feature', 'dashboard_hero_log');
              log(plannedOpenRequest(target.plan, target.date, { studentIds: target.studentIds }));
            } else if (target.kind === 'resume-draft') log({ draftId: target.draftId });
            else if (target.kind === 'edit-log') log({ logId: target.logId });
            else peek.show(events, e);
          }}>{action}</button>}
      </div>;
    })}
  </section>;
}

/** A person row: date, name with a muted note under it. */
function EntryRow({ en, go }: { en: DashEntry; go: (p: PageId, params?: NavParams) => void }) {
  return (
    <li>
      <button type="button" className={`dash-entry${en.tone ? ` tone-${en.tone}` : ''}`} onClick={() => go(en.page, en.params)}>
        <span className="dash-item-date">{en.mark ? <DueDate mark={en.mark} /> : en.dateLabel}</span>
        <span className="dash-entry-text">
          <span className="dash-entry-name">{en.name}</span>
          <span className="dash-entry-note">{en.note}</span>
        </span>
        {en.tone === 'past' && !en.mark && <span className="dash-pill">Overdue</span>}
        <Chev />
      </button>
    </li>
  );
}

/** A name row with a value at the right (still to see, makeups owed). */
function NameRow({ name, value, birthday, onClick }: { name: string; value: ReactNode; birthday?: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" className="dash-name" onClick={onClick}>
        <span className="dash-name-text">
          {name}
          {birthday && <BirthdayCake />}
        </span>
        {value}
        <Chev />
      </button>
    </li>
  );
}

/** "and 4 more" under a trimmed list; opens the full page. */
function More({ n, label, onClick }: { n: number; label: string; onClick: () => void }) {
  return n > 0 ? (
    <button type="button" className="btn btn-quiet btn-small dash-more" onClick={onClick}>
      and {n} more {label}
      <ChevronRight size={16} strokeWidth={2.2} aria-hidden />
    </button>
  ) : null;
}

/** One hairline fact row: a label, its number, and a chevron when it opens a page. */
function Fact({ label, value, onClick }: { label: string; value: ReactNode; onClick?: () => void }) {
  const body = (
    <>
      <span className="dash-fact-label">{label}</span>
      <span className="dash-fact-value">{value}</span>
      {onClick ? <Chev /> : <span className="dash-chev-space" aria-hidden />}
    </>
  );
  return (
    <li>
      {onClick ? (
        <button type="button" className="dash-fact clickable" onClick={onClick}>
          {body}
        </button>
      ) : (
        <div className="dash-fact">{body}</div>
      )}
    </li>
  );
}

function Bar({ value, max, sent = 0 }: { value: number; max: number; sent?: number }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`dash-bar${max && value >= max ? ' done' : ''}`} role="presentation">
      <span style={{ width: `${pct}%` }}>{sent > 0 && value > 0 && <span style={{ width: `${Math.min(100, sent / value * 100)}%` }} />}</span>
    </div>
  );
}

export default function Dashboard() {
  const { data, setSettings } = useStore();
  const [glance, setGlance] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const { go } = useNav();
  const logSession = useLogSession();
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      setClock(new Date());
      timer = window.setTimeout(refresh, 60_000 - Date.now() % 60_000);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const date = toISO(clock);
  const now = useMemo(() => parseISO(date)!, [date]);
  const d = useMemo(() => computeDashboard(data, now), [data, now]);
  // Surface missed deadlines before passed reminders, keeping the source order within each group.
  // Today's meetings sit in the Today agenda and the progress-report date in its own block, so neither repeats here.
  const deadlines = [...d.attention, ...d.comingUp]
    .filter(it => !(it.date === date && it.page === 'iep' && it.text.startsWith('ARD')) && !(d.progress && it.page === 'progressReports'))
    .sort((a, b) => Number(b.tone === 'past') - Number(a.tone === 'past'));
  const overdue = deadlines.filter(it => it.tone === 'past');
  const legalOverdue = overdue.filter(it => it.mark?.legal).length;
  const upcoming = deadlines.length - overdue.length;
  // Meetings and evals past the two-week window: out of the way until asked for.
  const horizon = addDaysISO(date, 14);
  const laterEnd = addDaysISO(date, LATER_DAYS);
  const laterMeetings = d.meetings.filter(en => en.date > horizon && en.date <= laterEnd);
  const laterEvals = d.evalsDue.filter(en => en.date > horizon);
  const later = [...laterMeetings, ...laterEvals].sort((a, b) => a.date.localeCompare(b.date));
  const laterSummary = [
    laterMeetings.length && `${laterMeetings.length} ${plural(laterMeetings.length, 'meeting')}`,
    laterEvals.length && `${laterEvals.length} ${plural(laterEvals.length, 'eval')}`,
  ].filter(Boolean).join(', ');
  const toSessions = (studentId?: string) => go('sessionLogs', studentId ? { studentId } : undefined);
  const firstUnscheduled = d.unscheduledStudents[0];
  const openFrequencySetup = () =>
    firstUnscheduled
      ? go('caseload', { studentId: firstUnscheduled.studentId, edit: '1', setup: 'frequency' })
      : go('caseload');
  const guide = data.settings.gettingStarted;
  const guideVisible = !(guide?.hidden || (!guide && (data.students.length > 0 || data.sessionLogs.length > 0)));
  const isFreshPlanner =
    data.students.length === 0 &&
    data.sessionLogs.length === 0 &&
    data.iepMeetings.length === 0 &&
    data.caseloadEvals.length === 0 &&
    data.initialEvals.length === 0 &&
    data.dismissals.length === 0;
  const showGuide = () =>
    setSettings((s) => ({
      ...s,
      gettingStarted: { calendarReviewed: !!s.gettingStarted?.calendarReviewed, hidden: false },
    }));
  const pip = pipGreeting(d, data.settings.tracker.sessionDays, clock);
  const bdays = useMemo(() => birthdaysOn(data, date), [data, date]);
  const bdayIds = new Set(bdays.map((s) => s.id));
  const bdayLine = birthdayLine(bdays.map((s) => s.firstName || fullName(s)));
  const cleared = clearedLine(d, toISO(now));
  const hasAttention = d.attention.length > 0;
  useEffect(() => {
    if (hasAttention) noteAttention(date);
  }, [hasAttention, date]);
  // Deadlines cleared in a week that's behind: pleased, not partying.
  const pose = bdayLine ? 'celebrate' : cleared ? (pip.pose === 'worried' ? 'hello' : 'celebrate') : pip.pose;

  // The greeting moment is the page header: Pip and its line for the week, the date, the caseload line.
  return (
    <Page
      title={<><span className="dash-day">
        {now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} · {fmtClock(clock.getHours() * 60 + clock.getMinutes())}
      </span>{greeting(clock, data.settings.userName.trim())}</>}
      glow={d.weekExpected > 0 && d.toSee === 0}
      art={<Mascot pose={pose} size={156} className="dash-pip" />}
      subtitle={
        <>
          <span className={`pip-says is-${pip.pose}`}>{pip.line}</span>
          {cleared ? (
            <span className="pip-says pip-also is-celebrate">
              <Check size={17} strokeWidth={2.8} aria-hidden /> {cleared}
            </span>
          ) : (
            bdayLine && <span className="pip-says pip-also pip-bday">{bdayLine}</span>
          )}
        </>
      }
      actions={
        isFreshPlanner ? (
          guideVisible ? undefined : (
            <>
              <button type="button" className="btn" onClick={() => go('settings', { setup: 'import' })}>
                Import spreadsheet
              </button>
              <button type="button" className="btn btn-primary" onClick={() => go('caseload', { setup: 'student' })}>
                <Plus size={17} strokeWidth={2.5} aria-hidden />
                Add first student
              </button>
            </>
          )
        ) : (
          <>
            <button type="button" className="btn" onClick={() => go('calendar', { date })}>
              <CalendarDays size={17} strokeWidth={2.2} aria-hidden />
              Calendar
            </button>
            {d.caseloadSize > 0 && d.scheduledCount === 0 ? (
              !guideVisible && (
                <button type="button" className="btn btn-primary" onClick={openFrequencySetup}>
                  Set session frequency
                </button>
              )
            ) : d.caseloadSize > 0 ? (
              <button
                type="button"
                className={guideVisible ? 'btn' : 'btn btn-primary'}
                onClick={() => logSession({ studentIds: [] })}
              >
                <Plus size={17} strokeWidth={2.5} aria-hidden />
                Log session
              </button>
            ) : null}
          </>
        )
      }
    >
      <GettingStarted />
      {isFreshPlanner ? (
        !guideVisible && (
          <section className="dash-fresh" data-area="fresh-empty">
            <p className="dash-fresh-text">
              Your weekly schedule, deadlines, and paperwork will appear here once you add your caseload.
            </p>
            <button type="button" className="btn btn-subtle" onClick={showGuide}>
              Show setup guide
            </button>
          </section>
        )
      ) : (
        <>
        <div className="dash">
        <div className="dash-main">
          <TodayAgenda clock={clock} />
          <UnfinishedSessions openDrafts={() => go('sessionLogs', { view: 'today' })} />
          <section className="dash-section" data-area="week" aria-labelledby="dash-week-title">
            <h2 id="dash-week-title" className="dash-h2">
              <IconChip icon={CalendarCheck} tone={d.weekExpected > 0 && d.toSee === 0 ? 'success' : undefined} />
              This week
              {d.weekExpected > 0 && (
                <button className="link-btn" onClick={() => toSessions()}>
                  {d.weekLogged} of {d.weekExpected} logged<Chev />
                </button>
              )}
            </h2>
            {d.weekExpected > 0 && <Bar value={d.weekLogged} max={d.weekExpected} />}
            <div className="dash-pair">
              <div>
                <h3 className="dash-h3">
                  Still to see
                  {/* Students, like the rows below and Pip's line; d.toSee counts sessions. */}
                  {d.toSeeList.length > 0 && <span className="dash-h3-count">{d.toSeeList.length}</span>}
                </h3>
                {d.weekExpected === 0 ? (
                  d.caseloadSize === 0 ? (
                    <p className="dash-empty">
                      <span>
                        Add a student in Caseload to track weekly sessions.{' '}
                        <button type="button" className="link-btn" onClick={() => go('caseload')}>
                          Open Caseload
                        </button>
                      </span>
                    </p>
                  ) : d.scheduledCount === 0 ? (
                    <p className="dash-empty">
                      <span>
                        No session frequencies set yet.{' '}
                        <button type="button" className="link-btn" onClick={openFrequencySetup}>
                          {d.unscheduledStudents.length === 1 && firstUnscheduled
                            ? `Set frequency for ${firstUnscheduled.name}`
                            : 'Set session frequencies'}
                        </button>
                      </span>
                    </p>
                  ) : d.weekType === 'No School' ? (
                    <p className="dash-empty">No school this week.</p>
                  ) : d.weekType === '' ? (
                    <p className="dash-empty">Outside the school year.</p>
                  ) : (
                    <p className="dash-empty">No sessions expected this week.</p>
                  )
                ) : d.toSee === 0 ? (
                  <p className="dash-empty tone-success">
                    <Check size={18} strokeWidth={2.6} aria-hidden />
                    Everyone's seen this week.
                  </p>
                ) : (
                  <>
                    <ul className="dash-list">
                      {d.toSeeList.slice(0, TOP).map((s) => (
                        <NameRow
                          key={s.studentId}
                          name={s.name}
                          value={<span className="dash-name-note">{s.left} left</span>}
                          birthday={bdayIds.has(s.studentId)}
                          onClick={() => toSessions(s.studentId)}
                        />
                      ))}
                    </ul>
                    <More n={d.toSeeList.length - TOP} label="to see" onClick={() => toSessions()} />
                  </>
                )}
              </div>
              {d.owedList.length > 0 && <div>
                <h3 className="dash-h3">
                  Makeups owed
                  {d.behind > 0 && <span className="dash-count">{d.behind}</span>}
                </h3>
                <ul className="dash-list">
                  {d.owedList.slice(0, TOP).map((r) => (
                    <NameRow
                      key={r.studentId}
                      name={r.name}
                      value={<span className="dash-name-note">{r.owed} owed</span>}
                      birthday={bdayIds.has(r.studentId)}
                      onClick={() => toSessions(r.studentId)}
                    />
                  ))}
                </ul>
                <More n={d.owedList.length - TOP} label="owed" onClick={() => toSessions()} />
              </div>}
            </div>
          </section>

        </div>

        <aside className="dash-side">
          <section className="dash-side-section dash-due" data-area="attention" aria-labelledby="dash-due-title">
            <h2 id="dash-due-title" className="dash-h2">
              <IconChip icon={CalendarClock} />Due soon
              {!!deadlines.length && <button className="link-btn" aria-expanded={showAllAttention}
                onClick={() => setShowAllAttention(v => !v)}>
                {showAllAttention ? 'Show fewer' : `All ${deadlines.length}`}<Chev />
              </button>}
            </h2>
            {deadlines.length ? <>
              <p className="dash-summary">
                {overdue.length > 0 && <><b className="tone-danger">
                  {overdue.length} overdue{legalOverdue > 0 && ` (${legalOverdue === overdue.length ? 'legal' : `${legalOverdue} legal`})`}
                </b>{' · '}</>}
                {upcoming} in the next two weeks
              </p>
              <ul className="dash-list">
                {(showAllAttention ? deadlines : deadlines.slice(0, ATTENTION_CAP)).map((it, i) =>
                  <DeadlineRow key={i} it={it} expanded={showAllAttention} go={go} />)}
              </ul>
            </> : <p className="dash-empty">Nothing due in the next two weeks. A calm stretch.</p>}
            {later.length > 0 && <div className="dash-later">
              <button type="button" className="dash-later-toggle" aria-expanded={showLater} onClick={() => setShowLater(v => !v)}>
                <span>Later <span className="muted">· {laterSummary} in the next two months</span></span>
                <ChevronRight size={16} strokeWidth={2.2} className="dash-chev" aria-hidden />
              </button>
              {showLater && <ul className="dash-list">
                {later.map(en => <EntryRow key={en.key} en={en} go={go} />)}
              </ul>}
            </div>}
          </section>
          {d.progress && (
            <section className="dash-side-section" data-area="progress-reports">
              <h2 className="dash-h2"><IconChip icon={FileCheck2} />Q{d.progress.quarter} progress reports
                <button className="link-btn" onClick={() => go('progressReports')}>Open reports<Chev /></button>
              </h2>
              <div className="dash-report">
                <span className="dash-block-line">
                  Due {fmtDowMD(d.progress.due)}
                  <span className={d.progress.daysLeft <= 5 && d.progress.written < d.progress.expected ? 'tone-warning' : ''}>
                    {' · '}
                    {d.progress.daysLeft === 0
                      ? 'today'
                      : `in ${d.progress.daysLeft} ${plural(d.progress.daysLeft, 'day')}`}
                  </span>
                </span>
                <Bar value={d.progress.written} max={d.progress.expected} sent={d.progress.entered} />
                <span className="dash-block-line muted">
                  {d.progress.expected > 0 && d.progress.written >= d.progress.expected ? (
                    <span className="tone-success">
                      All <b>{d.progress.expected}</b> written · <b>{d.progress.entered}</b> entered
                      {d.progress.sendExpected > 0 && <> · <b>{d.progress.sent}/{d.progress.sendExpected}</b> sent</>}
                    </span>
                  ) : (
                    <>
                      <b>{d.progress.written}</b> of <b>{d.progress.expected}</b> written · <b>{d.progress.entered}</b> entered
                      {d.progress.sendExpected > 0 && <> · <b>{d.progress.sent}/{d.progress.sendExpected}</b> sent</>}
                    </>
                  )}
                </span>
              </div>
            </section>
          )}

          {d.notBilled > 0 && (
            <section className="dash-side-section" data-area="follow-up">
              <ul className="dash-list">
                <li>
                  <button type="button" className="dash-name" onClick={() => go('billing')}>
                    <span className="dash-name-text"><b>{d.notBilled}</b> {plural(d.notBilled, 'session')} not billed yet</span>
                    <Chev />
                  </button>
                </li>
              </ul>
            </section>
          )}
        </aside>
      </div>
        <footer className="dash-foot">
          <span>{d.caseloadSize} {plural(d.caseloadSize, 'student')} · {fmtNum(d.minutesWeek)} service min / week</span>
          <button className="link-btn" aria-expanded={glance} onClick={() => setGlance(v => !v)}>Year at a glance<Chev /></button>
          <button className="link-btn" onClick={() => setExporting(true)}>Export to calendar</button>
        </footer>
        {glance && <section className="dash-year" data-area="year-glance">
          <h2 className="dash-h2">Year at a glance</h2>
          <button className="link-btn" onClick={() => toSessions()}>{d.behind} {plural(d.behind, 'makeup')} owed</button>
            {d.byGrade.length > 0 && (
              <p className="dash-grades">
                {d.byGrade.map((g) => (
                  <span key={g.grade} className="dash-grade">
                    {g.grade} <b>{g.count}</b>
                  </span>
                ))}
              </p>
            )}
            <ul className="dash-facts">
              <Fact label="Speech only" value={d.speechOnly} />
              <Fact label="Service minutes a month" value={fmtNum(d.minutesMonth)} />
            </ul>
            <h4 className="dash-glance-h">Caseload</h4>
            <ul className="dash-facts">
              <Fact label="Triennials this year" value={d.triennials} />
              <Fact label="Added this year" value={d.addedThisYear} />
              <Fact label="Dismissed from speech" value={d.speechDismissals} onClick={() => go('dismissals')} />
              <Fact label="Moved or withdrew" value={d.movedWithdrew} />
            </ul>
            <h4 className="dash-glance-h">Evaluations this year</h4>
            <ul className="dash-facts">
              <Fact label="Done" value={d.evals.done} />
              <Fact label="Decision needed" value={d.evals.decision} />
              <Fact label="In progress" value={d.evals.active} />
              <Fact label="Waiting on consent" value={d.evals.consent} />
            </ul>
        </section>}
      </>
      )}

      <LockRecommendation />
      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}
