import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Cake,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileText,
  GraduationCap,
  ListTodo,
  Plus,
  UsersRound,
} from 'lucide-react';
import { BirthdayCake } from '../components/BirthdayCake';
import { GettingStarted } from '../components/GettingStarted';
import { useLogSession } from '../components/LogSession';
import { IconChip, Page, Stat } from '../components/Page';
import { CalendarExportDialog } from '../components/CalendarExportDialog';
import { Mascot } from '../components/Mascot';
import { useStore } from '../lib/store';
import { useNav, type NavParams, type PageId } from '../lib/nav';
import { MONTH_NAMES, fmtDowMD, fmtMD, toISO, today } from '../lib/dates';
import { computeDashboard, type ComingItem, type DashEntry } from '../lib/dashboard';
import { birthdaysOn, fullName } from '../lib/people';
import { birthdayLine, clearedLine, noteAttention, pipGreeting } from '../lib/pip';
import './dashboardOnboarding.css';

const fmtNum = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : n.toFixed(1));
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);
/** How many names a list shows before "and n more". */
const TOP = 5;
/** How many urgent items Needs attention shows before expanding. */
const ATTENTION_CAP = 5;

/** "Good morning, Sarah" ("Good morning" without a name). */
function greeting(now: Date, name: string): string {
  const h = now.getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return name ? `${hello}, ${name}` : hello;
}

const Chev = () => <ChevronRight size={16} strokeWidth={2.2} className="dash-chev" aria-hidden />;

/** A dated deadline row (callout and Coming up). */
function DeadlineRow({ it, go }: { it: ComingItem; go: (p: PageId, params?: NavParams) => void }) {
  return (
    <li>
      <button type="button" className={`dash-item${it.tone ? ` tone-${it.tone}` : ''}`} onClick={() => go(it.page, it.params)}>
        <span className="dash-item-date">{it.dateLabel}</span>
        <span className="dash-item-text">{it.text}</span>
        {it.tone === 'past' && <span className="dash-pill">Overdue</span>}
        <Chev />
      </button>
    </li>
  );
}

/** A person row: date, name with a muted note under it. */
function EntryRow({ en, go }: { en: DashEntry; go: (p: PageId, params?: NavParams) => void }) {
  return (
    <li>
      <button type="button" className={`dash-entry${en.tone ? ` tone-${en.tone}` : ''}`} onClick={() => go(en.page, en.params)}>
        <span className="dash-item-date">{en.dateLabel}</span>
        <span className="dash-entry-text">
          <span className="dash-entry-name">{en.name}</span>
          <span className="dash-entry-note">{en.note}</span>
        </span>
        {en.tone === 'past' && <span className="dash-pill">Overdue</span>}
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
function Fact({ label, value, onClick }: { label: string; value: number; onClick?: () => void }) {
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

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`dash-bar${max && value >= max ? ' done' : ''}`} role="presentation">
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function Dashboard() {
  const { data, setSettings } = useStore();
  const [exporting, setExporting] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const { go } = useNav();
  const logSession = useLogSession();
  const now = today();
  const d = useMemo(() => computeDashboard(data, today()), [data]);
  const monthName = MONTH_NAMES[now.getMonth()];
  const overdue = d.attention.filter((it) => it.tone === 'past').length;
  const dueSoon = d.attention.length - overdue;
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
  const visibleAttention = showAllAttention ? d.attention : d.attention.slice(0, ATTENTION_CAP);
  const hiddenAttention = d.attention.length - visibleAttention.length;
  const evalOverflow = d.evalsDue.slice(4);
  const moreReevals = evalOverflow.filter((en) => en.page === 'caseloadEvals').length;
  const moreInitials = evalOverflow.filter((en) => en.page === 'initialEvals').length;
  const pip = pipGreeting(d, data.settings.tracker.sessionDays, new Date());
  const bdays = useMemo(() => birthdaysOn(data, toISO(today())), [data]);
  const bdayIds = new Set(bdays.map((s) => s.id));
  const bdayLine = birthdayLine(bdays.map((s) => s.firstName || fullName(s)));
  const cleared = clearedLine(d, toISO(now));
  const hasAttention = d.attention.length > 0;
  useEffect(() => {
    if (hasAttention) noteAttention(toISO(today()));
  }, [hasAttention]);
  // Deadlines cleared in a week that's behind: pleased, not partying.
  const pose = bdayLine ? 'celebrate' : cleared ? (pip.pose === 'worried' ? 'hello' : 'celebrate') : pip.pose;

  // The greeting moment is the page header: Pip and its line for the week, the date, the caseload line.
  return (
    <Page
      title={greeting(new Date(), data.settings.userName.trim())}
      glow={d.weekExpected > 0 && d.toSee === 0}
      art={<Mascot pose={pose} size={156} className="dash-pip" />}
      subtitle={
        <>
          {now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          <span className={`pip-says is-${pip.pose}`}>{pip.line}</span>
          {cleared && (
            <span className="pip-says pip-also is-celebrate">
              <Check size={17} strokeWidth={2.8} aria-hidden /> {cleared}
            </span>
          )}
          {bdayLine && <span className="pip-says pip-also pip-bday">{bdayLine}</span>}
        </>
      }
      stats={
        isFreshPlanner ? undefined : (
          <>
            <Stat value={d.caseloadSize} label={plural(d.caseloadSize, 'student')} onClick={() => go('caseload')} />
            <Stat value={d.speechOnly} label="speech only" />
            <Stat value={fmtNum(d.minutesWeek)} label="service minutes a week" />
            <Stat value={fmtNum(d.minutesMonth)} label="a month" />
          </>
        )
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
            <button type="button" className="btn" onClick={() => setExporting(true)}>
              <CalendarDays size={17} strokeWidth={2.2} aria-hidden />
              Export to calendar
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
        <div className="dash">
        <div className="dash-main">
          {d.attention.length > 0 && (
            <section className={`dash-alert ${overdue ? 'is-danger' : 'is-warning'}`} data-area="attention" aria-labelledby="dash-alert-title">
              <h2 id="dash-alert-title" className="dash-alert-title">
                {overdue ? (
                  <CircleAlert size={18} strokeWidth={2.4} aria-hidden />
                ) : (
                  <Clock size={18} strokeWidth={2.4} aria-hidden />
                )}
                Needs attention
                <span className="dash-alert-note">
                  {overdue > 0 && `${overdue} overdue`}
                  {overdue > 0 && dueSoon > 0 && ' · '}
                  {dueSoon > 0 && `${dueSoon} due in the next few days`}
                </span>
              </h2>
              <ul className="dash-list">
                {visibleAttention.map((it, i) => (
                  <DeadlineRow key={i} it={it} go={go} />
                ))}
              </ul>
              {d.attention.length > ATTENTION_CAP && (
                <button
                  type="button"
                  className="btn btn-quiet btn-small dash-more"
                  aria-expanded={showAllAttention}
                  onClick={() => setShowAllAttention((v) => !v)}
                >
                  {showAllAttention ? 'Show fewer' : `Show ${hiddenAttention} more`}
                </button>
              )}
            </section>
          )}

          <section className="dash-section" data-area="week" aria-labelledby="dash-week-title">
            <h2 id="dash-week-title" className="dash-h2">
              <IconChip icon={CalendarCheck} tone={d.weekExpected > 0 && d.toSee === 0 ? 'success' : undefined} />
              This week
              {d.weekExpected > 0 && (
                <span className="dash-h2-note">
                  <b>{d.weekLogged}</b> of <b>{d.weekExpected}</b> sessions logged
                </span>
              )}
            </h2>
            {d.weekExpected > 0 && <Bar value={d.weekLogged} max={d.weekExpected} />}
            <div className="dash-pair">
              <div>
                <h3 className="dash-h3">
                  Still to see
                  {d.toSee > 0 && <span className="dash-h3-count">{d.toSee}</span>}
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
              <div>
                <h3 className="dash-h3">
                  Makeups owed
                  {d.behind > 0 && <span className="dash-count">{d.behind}</span>}
                </h3>
                {d.owedList.length ? (
                  <>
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
                  </>
                ) : (
                  <p className="dash-empty">Nobody is owed a makeup.</p>
                )}
              </div>
            </div>
          </section>

          <section className="dash-section" data-area="coming-up" aria-labelledby="dash-coming-title">
            <h2 id="dash-coming-title" className="dash-h2">
              <IconChip icon={CalendarClock} />
              Coming up
              <span className="dash-h2-note">next two weeks</span>
            </h2>
            {d.comingUp.length ? (
              <ul className="dash-list">
                {d.comingUp.map((it, i) => (
                  <DeadlineRow key={i} it={it} go={go} />
                ))}
              </ul>
            ) : (
              <p className="dash-empty">
                {d.attention.length ? 'Nothing else due in the next two weeks.' : 'Nothing due in the next two weeks. A calm stretch.'}
              </p>
            )}
          </section>

          <section className="dash-section dash-pair" data-area="paperwork">
            <div>
              <h2 className="dash-h2">
                <IconChip icon={UsersRound} />
                IEP meetings
                {d.meetingsLeftMonth > 0 && (
                  <span className="dash-h2-note">
                    <b>{d.meetingsLeftMonth}</b> left in {monthName}
                  </span>
                )}
              </h2>
              {d.meetings.length ? (
                <>
                  <ul className="dash-list">
                    {d.meetings.slice(0, 4).map((en) => (
                      <EntryRow key={en.key} en={en} go={go} />
                    ))}
                  </ul>
                  <More n={d.meetings.length - 4} label={plural(d.meetings.length - 4, 'meeting')} onClick={() => go('iep')} />
                </>
              ) : (
                <p className="dash-empty">No IEP meetings scheduled.</p>
              )}
            </div>
            <div>
              <h2 className="dash-h2">
                <IconChip icon={ClipboardList} />
                Evals
                <span className="dash-h2-note">due in 60 days</span>
              </h2>
              {d.evalsDue.length ? (
                <>
                  <ul className="dash-list">
                    {d.evalsDue.slice(0, 4).map((en) => (
                      <EntryRow key={en.key} en={en} go={go} />
                    ))}
                  </ul>
                  {(moreReevals > 0 || moreInitials > 0) && (
                    <div className="dash-more-row">
                      {moreReevals > 0 && (
                        <More
                          n={moreReevals}
                          label={plural(moreReevals, 're-eval')}
                          onClick={() => go('caseloadEvals')}
                        />
                      )}
                      {moreInitials > 0 && (
                        <More
                          n={moreInitials}
                          label={plural(moreInitials, 'initial eval')}
                          onClick={() => go('initialEvals')}
                        />
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="dash-empty">No evals due in the next 60 days.</p>
              )}
            </div>
          </section>
        </div>

        <aside className="dash-side">
          {d.progress && (
            <section className="dash-side-section" data-area="progress-reports">
              <h3 className="dash-h3">
                <IconChip
                  icon={FileText}
                  small
                  tone={d.progress.expected > 0 && d.progress.written >= d.progress.expected ? 'success' : undefined}
                />
                Progress reports
              </h3>
              <button type="button" className="dash-block" onClick={() => go('progressReports')}>
                <span className="dash-block-line">
                  <b>Q{d.progress.quarter}</b> due {fmtDowMD(d.progress.due)}
                  <span className={d.progress.daysLeft <= 5 && d.progress.written < d.progress.expected ? 'tone-warning' : ''}>
                    {' · '}
                    {d.progress.daysLeft === 0
                      ? 'today'
                      : `in ${d.progress.daysLeft} ${plural(d.progress.daysLeft, 'day')}`}
                  </span>
                </span>
                <Bar value={d.progress.written} max={d.progress.expected} />
                <span className="dash-block-line muted">
                  {d.progress.expected > 0 && d.progress.written >= d.progress.expected ? (
                    <span className="tone-success">
                      All <b>{d.progress.expected}</b> written · <b>{d.progress.sent}</b> sent
                    </span>
                  ) : (
                    <>
                      <b>{d.progress.written}</b> of <b>{d.progress.expected}</b> written · <b>{d.progress.sent}</b> sent
                    </>
                  )}
                </span>
                <Chev />
              </button>
            </section>
          )}

          <section className="dash-side-section" data-area="follow-up">
            <h3 className="dash-h3">
              <IconChip icon={ListTodo} small />
              Follow up
            </h3>
            <ul className="dash-list">
              <li>
                <button type="button" className="dash-name" onClick={() => go('billing')}>
                  <span className="dash-name-text">
                    {d.notBilled ? (
                      <>
                        <b>{d.notBilled}</b> {plural(d.notBilled, 'session')} not billed
                      </>
                    ) : data.sessionLogs.length === 0 ? (
                      'No sessions logged yet'
                    ) : (
                      'Every session is billed'
                    )}
                  </span>
                  <span className="dash-name-note">Billing Log</span>
                  <Chev />
                </button>
              </li>
              {d.quarterStart && (
                <li>
                  <button type="button" className="dash-name" onClick={() => go('caregiverLog')}>
                    <span className="dash-entry-text">
                      <span className="dash-name-text">
                        {d.noContact.length ? (
                          <>
                            <b>{d.noContact.length}</b> {plural(d.noContact.length, 'family', 'families')} not contacted
                            since {fmtMD(d.quarterStart)}
                          </>
                        ) : (
                          'Every family contacted this quarter'
                        )}
                      </span>
                      {d.noContact.length > 0 && (
                        <span className="dash-entry-note">
                          {d.noContact
                            .slice(0, 3)
                            .map((s) => s.name)
                            .join(', ')}
                          {d.noContact.length > 3 && ` and ${d.noContact.length - 3} more`}
                        </span>
                      )}
                    </span>
                    <Chev />
                  </button>
                </li>
              )}
            </ul>
          </section>

          {d.birthdays.length > 0 && (
            <section className="dash-side-section" data-area="birthdays">
              <h3 className="dash-h3">
                <IconChip icon={Cake} small />
                Birthdays this week
              </h3>
              <ul className="dash-list">
                {d.birthdays.map((en) => (
                  <li key={en.key}>
                    <button type="button" className="dash-name" onClick={() => go(en.page, en.params)}>
                      <span className="dash-name-text">
                        {en.name} <span className="muted">{en.note}</span>
                      </span>
                      <span className={`dash-name-note${en.tone === 'today' ? ' tone-accent' : ''}`}>{en.dateLabel}</span>
                      <Chev />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="dash-side-section" data-area="caseload">
            <h3 className="dash-h3">
              <IconChip icon={GraduationCap} small />
              Caseload
            </h3>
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
              <Fact label="Triennials this year" value={d.triennials} />
              <Fact label="Added this year" value={d.addedThisYear} />
              <Fact label="Dismissed from speech" value={d.speechDismissals} onClick={() => go('dismissals')} />
              <Fact label="Moved or withdrew" value={d.movedWithdrew} />
            </ul>
          </section>

          <section className="dash-side-section" data-area="evaluations">
            <h3 className="dash-h3">
              <IconChip icon={ClipboardCheck} small />
              Evaluations this year
            </h3>
            <ul className="dash-facts">
              <Fact label="Done" value={d.evals.done} />
              <Fact label="Decision needed" value={d.evals.decision} />
              <Fact label="In progress" value={d.evals.active} />
              <Fact label="Waiting on consent" value={d.evals.consent} />
            </ul>
          </section>
        </aside>
      </div>
      )}

      {exporting && <CalendarExportDialog onClose={() => setExporting(false)} />}
    </Page>
  );
}
