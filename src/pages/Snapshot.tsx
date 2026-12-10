import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Pencil, Plus, Printer, RotateCcw } from 'lucide-react';
import { BirthdayCake } from '../components/BirthdayCake';
import { Card, Page, Stat } from '../components/Page';
import { useDialogs } from '../components/Dialog';
import { CopyButton, Select } from '../components/cells';
import { LineChart } from '../components/charts';
import { useLogSession } from '../components/LogSession';
import { StudentForm } from '../components/StudentForm';
import { DismissDialog, PaperworkCard, reactivate } from '../components/Paperwork';
import { GoalDrawer } from '../components/GoalDrawer';
import { MasteredSticker } from '../components/MasteredSticker';
import { ContactForm } from '../components/ContactForm';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { taskEnd } from '../lib/telemetry';
import { useNav } from '../lib/nav';
import { ageNow, daysUntil, fmtDate, fmtMD, fmtShort, isBirthday, today, todayISO } from '../lib/dates';
import { stampMastered } from '../lib/goalProgress';
import { sortStudents, studentOptions } from '../lib/people';
import { newGoal, uid } from '../lib/defaults';
import { GOAL_NUMBERS, type AppData, type Goal, type Student } from '../lib/types';
import {
  SNAP_PERIODS,
  computeSnapshot,
  currentPeriod,
  dueLine,
  periodLabel,
  type GoalSummary,
  type SnapPeriod,
} from '../lib/snapshot';

const ICON = { size: 16, strokeWidth: 2.2 } as const;

function Info({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="snap-info">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v === '' || v === null || v === undefined ? <span className="muted">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One titled group inside the full profile disclosure. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="snap-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** An IEP due date, toned only when it needs attention (amber within 30 days, red when past). */
function Due({ iso }: { iso: string }) {
  if (!iso) return <span className="muted">—</span>;
  const n = daysUntil(iso);
  const cls = n === null ? undefined : n < 0 ? 'tone-danger' : n <= 30 ? 'tone-warning' : undefined;
  return <span className={cls}>{dueLine(iso, today())}</span>;
}

const caregiverLine = (c: { name: string; phone: string; email: string }) => {
  const ln = [c.name, c.phone].filter(Boolean).join('  ·  ');
  return ln || c.email ? [ln, c.email].filter(Boolean).join('\n') : '—';
};

/** Compact, scannable goal progress row with on-demand full details. */
function GoalProgressRow({ s, onEdit }: { s: GoalSummary; onEdit: () => void }) {
  const grey = s.goal.status === 'Mastered' || s.goal.status === 'Discontinued';
  const progressTone =
    s.making === 'Yes' ? 'tone-success' : s.making === 'No' || s.making.startsWith('Review') ? 'tone-warning' : 'muted';
  const metTone = s.met.startsWith('Mastered') ? 'tone-success' : 'muted';
  return (
    <li className={`snap-goal-item${grey ? ' is-closed' : ''}`}>
      <div className="snap-goal-top">
        <div className="snap-goal-id">
          <div className="snap-goal-head">
            <span className="snap-goal-num">{s.goal.goal}</span>
            <span className="snap-goal-nick">{s.goal.nickname || 'Untitled goal'}</span>
            {grey && (
              <span className="snap-goal-status muted">
                {s.goal.status === 'Mastered' && <MasteredSticker decorative />}
                {s.goal.status}
              </span>
            )}
          </div>
          <div className="snap-goal-meta">
            <span className={progressTone}>Progress: {s.making}</span>
            <span className="snap-sep" aria-hidden>·</span>
            <span className={metTone}>{s.met}</span>
            {s.latestSupport && (
              <>
                <span className="snap-sep" aria-hidden>·</span>
                <span className="muted">{s.latestSupport}</span>
              </>
            )}
          </div>
        </div>

        <div className="snap-goal-metrics">
          <span className="snap-goal-metric">
            <b>{s.avg === null ? '—' : `${s.avg}%`}</b>
            <span className="muted">avg</span>
          </span>
          <span className="snap-goal-metric">
            <b>{s.cnt}</b>
            <span className="muted">{s.cnt === 1 ? 'score' : 'scores'}</span>
          </span>
          <span className="snap-goal-metric">
            <b>{s.sessions}</b>
            <span className="muted">{s.sessions === 1 ? 'session' : 'sessions'}</span>
          </span>
        </div>

        <div className="snap-goal-trend">
          {s.points.length < 2 ? (
            <span className="muted">
              {s.points.length} score{s.points.length === 1 ? '' : 's'}
            </span>
          ) : (
            <LineChart points={s.points} from={s.from} to={s.to} target={s.criterion} width={180} height={64} />
          )}
        </div>

        <div className="snap-goal-btns no-print">
          <CopyButton text={s.comment} label="Copy note" className="btn btn-small btn-quiet" />
          <button type="button" className="icon-btn" title="Edit goal" aria-label={`Edit ${s.goal.goal}`} onClick={onEdit}>
            <Pencil {...ICON} />
          </button>
        </div>
      </div>

      <details className="snap-goal-more">
        <summary>
          <ChevronDown size={15} strokeWidth={2.2} aria-hidden />
          Full goal &amp; draft note
        </summary>
        <div className="snap-goal-more-body">
          {s.goal.fullGoal && <p className="snap-goal-full">{s.goal.fullGoal}</p>}
          <dl className="snap-goal-facts">
            <div>
              <dt>Window</dt>
              <dd>
                {fmtShort(s.from)} – {fmtShort(s.to)}
                {s.goal.start ? ` (started ${fmtShort(s.goal.start)})` : ''}
              </dd>
            </div>
            {s.byLevel && (
              <div>
                <dt>By level</dt>
                <dd>{s.byLevel}</dd>
              </div>
            )}
            {s.latestRating && (
              <div>
                <dt>Latest rating</dt>
                <dd>{s.latestRating}</dd>
              </div>
            )}
          </dl>
          {s.comment && (
            <div className="snap-goal-draft">
              <div className="snap-comment">{s.comment}</div>
              <CopyButton text={s.comment} label="Copy note" className="btn btn-small no-print" />
            </div>
          )}
        </div>
      </details>
    </li>
  );
}

function GoalTableRow({ s, onEdit }: { s: GoalSummary; onEdit: () => void }) {
  const grey = s.goal.status === 'Mastered' || s.goal.status === 'Discontinued';
  return (
    <tr className={grey ? 'row-grey' : undefined}>
      <td className="snap-nowrap no-print">
        <button type="button" className="icon-btn" title="Edit goal" aria-label="Edit goal" onClick={onEdit}>
          <Pencil {...ICON} />
        </button>
      </td>
      <td className="snap-nowrap">
        <b>{s.goal.goal}</b>
        {grey && (
          <div className="muted">
            {s.goal.status === 'Mastered' && <MasteredSticker decorative />}
            {s.goal.status}
          </div>
        )}
      </td>
      <td>{s.goal.nickname}</td>
      <td className="snap-nowrap">{fmtShort(s.goal.start)}</td>
      <td className="snap-nowrap">{fmtShort(s.from)}</td>
      <td className="snap-nowrap">{fmtShort(s.to)}</td>
      <td className="snap-num">{s.sessions}</td>
      <td className="snap-num">{s.avg === null ? '—' : `${s.avg}%`}</td>
      <td className="snap-num">{s.cnt}</td>
      <td className="snap-trend">
        {s.points.length < 2 ? (
          <span className="muted">
            {s.points.length} score{s.points.length === 1 ? '' : 's'} so far
          </span>
        ) : (
          <LineChart points={s.points} from={s.from} to={s.to} target={s.criterion} width={260} height={110} />
        )}
      </td>
      <td className="snap-wrap">{s.byLevel}</td>
      <td>{s.latestRating || '—'}</td>
      <td>{s.latestSupport || '—'}</td>
      <td className="snap-wrap snap-long">{s.goal.fullGoal}</td>
      <td className={s.making === 'Yes' ? 'tone-success' : s.making === 'No' || s.making.startsWith('Review') ? 'tone-warning' : ''}>
        {s.making}
      </td>
      <td className={s.met.startsWith('Mastered') ? 'tone-success' : ''}>{s.met}</td>
      <td className="snap-wrap snap-long">
        <div className="snap-comment">{s.comment}</div>
        <CopyButton text={s.comment} />
      </td>
    </tr>
  );
}

/** Caseload order for prev/next: active students by last name, then dismissed ones. */
function browseOrder(data: AppData): string[] {
  const named = data.students.filter((s) => s.firstName || s.lastName);
  return [...sortStudents(named.filter((s) => !s.dismissed)), ...sortStudents(named.filter((s) => s.dismissed))].map(
    (s) => s.id,
  );
}

/** The key facts under the student's name: grade, teacher, service. */
function facts(s: Student): string {
  const service =
    s.serviceMinutes !== null || s.perPeriod
      ? `${s.serviceMinutes ?? '?'} min${s.perPeriod ? ` ${s.perPeriod.toLowerCase()}` : ''}`
      : '';
  return [s.grade && `Grade ${s.grade}`, s.teacher, service, s.dismissed ? 'Dismissed' : ''].filter(Boolean).join('  ·  ');
}

/**
 * One student's page, shown inside the Caseload page (nav params: studentId, period).
 * Back returns to the caseload table; the arrows and arrow keys step through students, keeping the report period.
 */
export function StudentSnapshot({ studentId }: { studentId: string }) {
  const { data } = useStore();
  const { params, go } = useNav();
  const logSession = useLogSession();
  const { patch, remove, add, setData } = useStore();
  const { confirm } = useDialogs();
  const [editing, setEditing] = useState(params.edit === '1');
  const [focusFreq, setFocusFreq] = useState(params.setup === 'frequency');
  /** goal being edited in GoalDrawer, or null */
  const [goalDrawer, setGoalDrawer] = useState<{ goal: Goal; isNew: boolean } | null>(null);
  const [goalsView, setGoalsView] = useState<'progress' | 'table'>('progress');
  const [contactOpen, setContactOpen] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);
  const period = (SNAP_PERIODS as readonly string[]).includes(params.period)
    ? (params.period as SnapPeriod)
    : currentPeriod(data.settings, today());

  const now = today();
  const snap = useMemo(() => computeSnapshot(data, studentId, period, now), [data, studentId, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const order = useMemo(() => browseOrder(data), [data]);
  const idx = order.indexOf(studentId);
  const prevId = idx > 0 ? order[idx - 1] : '';
  const nextId = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : '';
  const show = (id: string) => id && go('caseload', { studentId: id, period });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea, [contenteditable]') || document.querySelector('.ls-overlay, dialog[open]')) return;
      if (e.key === 'ArrowLeft' && prevId) go('caseload', { studentId: prevId, period });
      if (e.key === 'ArrowRight' && nextId) go('caseload', { studentId: nextId, period });
      if (e.key === 'Escape') go('caseload');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prevId, nextId, period, go]);

  const nameOf = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return s ? `${s.firstName} ${s.lastName}`.trim() : '';
  };

  const bar = (
    <div className="snap-bar no-print">
      <button type="button" className="btn btn-quiet snap-back" onClick={() => go('caseload')}>
        <ArrowLeft {...ICON} /> Caseload
      </button>
      <div className="snap-browse">
        <button
          type="button"
          className="icon-btn"
          disabled={!prevId}
          title={prevId ? `Previous: ${nameOf(prevId)}` : 'Previous student'}
          aria-label="Previous student"
          onClick={() => show(prevId)}
        >
          <ChevronLeft {...ICON} />
        </button>
        <span className="muted">
          <b>{idx + 1}</b> of <b>{order.length}</b>
        </span>
        <button
          type="button"
          className="icon-btn"
          disabled={!nextId}
          title={nextId ? `Next: ${nameOf(nextId)}` : 'Next student'}
          aria-label="Next student"
          onClick={() => show(nextId)}
        >
          <ChevronRight {...ICON} />
        </button>
      </div>
      <span className="spacer" />
      <label className="snap-pick">
        Jump to
        <Select className="filter" value={studentId} options={studentOptions(data)} onCommit={show} />
      </label>
      <label className="snap-pick">
        Report period
        <Select
          className="filter"
          value={period}
          options={SNAP_PERIODS.map((p) => ({ value: p, label: periodLabel(p) }))}
          onCommit={(v) => go('caseload', { studentId, period: v || 'year' })}
        />
      </label>
      {snap && <CopyButton text={snap.exportText} label="Copy report" className="btn btn-small" />}
    </div>
  );

  if (!snap) {
    return (
      <Page title="Student">
        {bar}
        <Card>
          <p className="muted">This student no longer exists.</p>
        </Card>
      </Page>
    );
  }

  const s = snap.student;
  const tr = snap.tracker;
  const isNew = params.new === '1';

  const openEdit = (frequency = false) => {
    setFocusFreq(frequency);
    setEditing(true);
  };

  const saveInfo = (next: typeof s) => {
    patch('students', studentId, next);
    setEditing(false);
    setFocusFreq(false);
    if (isNew) taskEnd('add_student', 'done');
    if (params.setup === 'student' || params.setup === 'frequency') go('dashboard');
    else if (isNew || params.edit) go('caseload', { studentId, period });
  };
  const cancelInfo = () => {
    setEditing(false);
    setFocusFreq(false);
    // A student created by "Add student" and never saved is discarded.
    if (isNew) {
      taskEnd('add_student', 'cancel');
      remove('students', studentId);
      go('caseload', params.setup === 'student' ? { setup: 'student' } : undefined);
    } else if (params.setup === 'frequency') {
      go('dashboard');
    }
  };
  const deleteStudent = async () => {
    const ok = await confirm({
      title: `Delete ${s.firstName || 'this student'} ${s.lastName}?`.trim(),
      message:
        'This permanently removes the student and their sessions, goals, IEP meetings, re-evals, contacts, dismissal and progress-report marks.\n\nTo keep their history, use Dismiss instead.',
      confirmLabel: 'Delete everything',
      danger: true,
    });
    if (!ok) return;
    setEditing(false);
    setData((d) => {
      const { [studentId]: _gone, ...progressReports } = d.progressReports;
      return {
        ...d,
        students: d.students.filter((x) => x.id !== studentId),
        sessionLogs: d.sessionLogs.filter((l) => l.studentId !== studentId),
        goals: d.goals.filter((g) => g.studentId !== studentId),
        iepMeetings: d.iepMeetings.filter((m) => m.person !== studentId),
        caseloadEvals: d.caseloadEvals.filter((e) => e.studentId !== studentId),
        caregiverContacts: d.caregiverContacts.filter((c) => c.person !== studentId),
        dismissals: d.dismissals.filter((x) => x.studentId !== studentId),
        initialEvals: d.initialEvals.map((e) => (e.addedStudentId === studentId ? { ...e, addedStudentId: '' } : e)),
        progressReports,
      };
    }, `Deleted ${`${s.firstName} ${s.lastName}`.trim() || 'student'} and their records`);
    go('caseload');
  };

  const usedNumbers = new Set(
    data.goals.filter((g) => g.studentId === studentId && g.status !== 'Mastered' && g.status !== 'Discontinued').map((g) => g.goal),
  );
  const blankGoal = (): Goal => ({ ...newGoal(), studentId, goal: GOAL_NUMBERS.find((n) => !usedNumbers.has(n)) ?? '' });
  const saveGoal = (g: Goal) => {
    const prev = data.goals.find((x) => x.id === g.id);
    const next = { ...g, ...stampMastered(prev, g, todayISO()) };
    if (prev) patch('goals', g.id, next);
    else {
      add('goals', next);
      taskEnd('add_goal', 'done');
    }
    setGoalDrawer(null);
  };
  const deleteGoal = async (g: Goal) => {
    const used = data.sessionLogs.filter((l) => l.goals.some((x) => x.goalId === g.id)).length;
    const ok = await confirm({
      title: `Delete "${g.nickname || g.goal}"?`,
      message: used
        ? `${used} logged session(s) have scores for this goal. They stay, but their notes will say "IEP goal targets" instead of the goal name.`
        : undefined,
      confirmLabel: 'Delete goal',
      danger: true,
    });
    if (!ok) return;
    remove('goals', g.id, deletedLabel('goal', s.firstName));
    setGoalDrawer(null);
  };

  const name = s.firstName || s.lastName ? `${s.firstName} ${s.lastName}`.trim() : 'New student';
  const hasSchedule =
    s.perPeriod === 'Consult only' ||
    ((s.sessionsPerPeriod ?? 0) > 0 && ['Weekly', 'Monthly', 'Yearly', '3:1 Model'].includes(s.perPeriod));
  const serviceSummary = [
    s.serviceMinutes !== null ? `${s.serviceMinutes} min` : '',
    s.perPeriod,
    s.sessionsPerPeriod !== null ? `${s.sessionsPerPeriod}/period` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Page
      title={
        isBirthday(s.dob, todayISO()) ? (
          <>
            {name} <BirthdayCake size={20} />
          </>
        ) : (
          name
        )
      }
      subtitle={facts(s) || undefined}
      stats={
        <>
          <span className="stat snap-range">
            Report period: {snap.label} ({fmtDate(snap.from)} – {fmtDate(snap.to)})
          </span>
          {tr && !s.dismissed && (
            <Stat value={tr.owed} label={tr.owed === 1 ? 'makeup owed (all year)' : 'makeups owed (all year)'} tone={tr.owed > 0 ? 'warning' : undefined} />
          )}
        </>
      }
      actions={
        <>
          <button type="button" className="icon-btn no-print" title="Print" aria-label="Print" onClick={() => window.print()}>
            <Printer {...ICON} />
          </button>
          <button
            type="button"
            className="btn btn-subtle no-print"
            onClick={async () => {
              if (!s.dismissed) return setDismissOpen(true);
              const ok = await confirm({
                title: `Reactivate ${s.firstName}?`,
                message: 'They go back on the active caseload, and their entry on the Dismissals log is removed.',
                confirmLabel: 'Reactivate',
              });
              if (ok) reactivate(setData, studentId);
            }}
          >
            {s.dismissed ? (
              <>
                <RotateCcw {...ICON} /> Reactivate
              </>
            ) : (
              'Dismiss'
            )}
          </button>
          <button type="button" className="btn no-print" onClick={() => openEdit(false)}>
            <Pencil {...ICON} /> Edit info
          </button>
          <button type="button" className="btn btn-primary no-print" onClick={() => logSession({ studentIds: [studentId] })}>
            <Plus {...ICON} /> Log session
          </button>
        </>
      }
    >
      {bar}

      <section className="snap-overview" aria-label="Student key dates and details">
        <dl className="snap-overview-grid">
          <div>
            <dt>Annual IEP</dt>
            <dd><Due iso={s.annualDue} /></dd>
          </div>
          <div>
            <dt>Triennial</dt>
            <dd><Due iso={s.triennialDue} /></dd>
          </div>
          <div>
            <dt>Next progress report</dt>
            <dd>{snap.nextProgressDue || <span className="muted">—</span>}</dd>
          </div>
          <div>
            <dt>Services</dt>
            <dd>
              {hasSchedule ? (
                serviceSummary
              ) : (
                <>
                  <span className="muted">Not set</span>{' '}
                  <button type="button" className="link-btn no-print" onClick={() => openEdit(true)}>
                    Set frequency
                  </button>
                </>
              )}
            </dd>
          </div>
        </dl>

        <details className="snap-profile-details">
          <summary>
            <ChevronDown size={16} strokeWidth={2.2} aria-hidden />
            <span>Full profile</span>
            <span className="muted snap-profile-hint">
              {[
                s.caregiver1.name && `Caregiver: ${s.caregiver1.name}`,
                s.homeLanguage && `${s.homeLanguage}${s.interpreter ? ' (interpreter)' : ''}`,
                s.primaryEligibility,
              ]
                .filter(Boolean)
                .join(' · ') || 'Student, IEP dates, services & family'}
            </span>
          </summary>
          <div className="snap-profile-grid">
            <Section title="Student">
              <Info
                rows={[
                  ['Grade', s.grade],
                  ['Teacher', s.teacher],
                  ['ID number', s.idNumber],
                  ['Birthday', fmtDate(s.dob)],
                  ['Age', ageNow(s.dob)],
                  ['Status', s.dismissed ? 'Dismissed' : 'Active'],
                  ['Notes', s.notes || '—'],
                ]}
              />
            </Section>
            <Section title="IEP & dates">
              <Info
                rows={[
                  ['Meeting type', s.meetingType],
                  ['Annual IEP', <Due iso={s.annualDue} />],
                  ['Triennial', <Due iso={s.triennialDue} />],
                  ['Date added', s.dateAdded ? `${fmtDate(s.dateAdded)}${s.howAdded ? ` (${s.howAdded})` : ''}` : 'Start of year'],
                  ['Next progress report', snap.nextProgressDue],
                ]}
              />
            </Section>
            <Section title="Services">
              <Info
                rows={[
                  ['Minutes', s.serviceMinutes !== null || s.perPeriod ? `${s.serviceMinutes ?? ''} min  ·  ${s.perPeriod}` : ''],
                  ['Sessions', s.sessionsPerPeriod !== null ? `${s.sessionsPerPeriod} per period` : ''],
                  [
                    'Eligibility',
                    s.primaryEligibility || s.secondaryEligibility
                      ? s.primaryEligibility + (s.secondaryEligibility ? ` / ${s.secondaryEligibility}` : '')
                      : '—',
                  ],
                  ['Goal areas', s.goalAreas.join(', ')],
                  ['Services', [s.services, s.speechOnly ? 'Speech only' : ''].filter(Boolean).join('  ·  ')],
                  ['Case manager', s.caseManager],
                ]}
              />
            </Section>
            <Section title="Family & language">
              <Info
                rows={[
                  ['Language', (s.homeLanguage || '—') + (s.interpreter ? '  ·  Interpreter needed' : '')],
                  ['Caregiver 1', caregiverLine(s.caregiver1)],
                  ['Caregiver 2', caregiverLine(s.caregiver2)],
                  ['Last contact', snap.lastContact],
                  [`Contacts (${snap.label})`, `${snap.contactsInRange} logged`],
                ]}
              />
            </Section>
          </div>
        </details>
      </section>

      <div className="cards snap-cards">
        <Card title="Sessions">
          <Info
            rows={[
              [
                snap.label,
                snap.attendanceTotal
                  ? [`${snap.attendanceTotal} logged`, ...snap.attendance.map(([a, n]) => `${a} ${n}`)].join('  ·  ')
                  : `No sessions logged in ${snap.label}`,
              ],
              [
                'Year to date',
                tr
                  ? `Expected so far: ${tr.expected}  ·  Done: ${tr.done}  ·  ${
                      tr.pctDone === null ? '—' : `${Math.round(tr.pctDone * 100)}%`
                    } done`
                  : 'Not on Session Tracker',
              ],
              [
                'Makeups (all year)',
                tr ? `Excused misses: ${tr.excused}  ·  Makeups done: ${tr.makeupsDone}  ·  Still owed: ${tr.owed}` : '—',
              ],
            ]}
          />
          <h3 className="snap-subhead">Recent sessions</h3>
          {snap.recentSessions.length ? (
            <ul className="snap-rows">
              {snap.recentSessions.map((l) => (
                <li key={l.id}>
                  <button type="button" className="snap-row" title="Open in the session form" onClick={() => logSession({ logId: l.id })}>
                    <span className="snap-row-date">{fmtMD(l.date)}</span>
                    <span className="snap-row-att">{l.attendance || '—'}</span>
                    <span className="snap-row-main">
                      {l.goals
                        .filter((g) => g.score)
                        .map((g) => {
                          const goal = data.goals.find((x) => x.id === g.goalId);
                          return `${goal ? goal.nickname || goal.goal : 'goal'} ${g.score}`;
                        })
                        .join(' · ')}
                      {l.groupNotes && <span className="muted snap-row-note">Group: {l.groupNotes}</span>}
                      {l.notes && <span className="muted snap-row-note">{l.notes}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No sessions logged</p>
          )}
        </Card>
        <Card
          title="Caregiver contacts"
          actions={
            <button type="button" className="btn btn-small no-print" onClick={() => setContactOpen(true)}>
              <Plus {...ICON} /> Log contact
            </button>
          }
        >
          {contactOpen && (
            <ContactForm
              title="Log caregiver contact"
              onCancel={() => setContactOpen(false)}
              onSave={(c) => {
                add('caregiverContacts', { id: uid(), person: studentId, ...c });
                setContactOpen(false);
              }}
            />
          )}
          {snap.recentContacts.length ? (
            <ul className="snap-rows snap-text-rows">
              {snap.recentContacts.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">None logged yet</p>
          )}
        </Card>
      </div>

      <Card
        title={`Goals · ${snap.label}`}
        actions={
          <div className="snap-goals-actions no-print">
            {snap.goals.length > 0 && (
              <div className="seg" role="group" aria-label="Goals view">
                <button type="button" aria-pressed={goalsView === 'progress'} className={goalsView === 'progress' ? 'on' : ''} onClick={() => setGoalsView('progress')}>
                  Progress
                </button>
                <button type="button" aria-pressed={goalsView === 'table'} className={goalsView === 'table' ? 'on' : ''} onClick={() => setGoalsView('table')}>
                  Table
                </button>
              </div>
            )}
            <button type="button" className="btn btn-small" onClick={() => setGoalDrawer({ goal: blankGoal(), isNew: true })}>
              <Plus {...ICON} /> Add goal
            </button>
          </div>
        }
        className="snap-goals"
      >
        {snap.goals.length ? (
          goalsView === 'progress' ? (
            <ul className="snap-goal-list">
              {snap.goals.map((g) => (
                <GoalProgressRow key={g.goal.id} s={g} onEdit={() => setGoalDrawer({ goal: g.goal, isNew: false })} />
              ))}
            </ul>
          ) : (
            <div className="table-scroll">
              <table className="grid snap-table">
                <thead>
                  <tr>
                    {[
                      '',
                      'Goal',
                      'Nickname',
                      'Start',
                      'From',
                      'To',
                      'Sessions',
                      'Avg %',
                      '# scores',
                      'Trend',
                      'By level',
                      'Latest rating',
                      'Latest support',
                      'Full goal',
                      'Making progress?',
                      'Goal met?',
                      'Comment (draft)',
                    ].map((h, i) => (
                      <th key={i} className={i === 0 ? 'no-print' : undefined}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {snap.goals.map((g) => (
                    <GoalTableRow key={g.goal.id} s={g} onEdit={() => setGoalDrawer({ goal: g.goal, isNew: false })} />
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <p className="muted snap-empty">No goals active in {snap.label} yet.</p>
        )}
        <p className="muted snap-goals-foot no-print">
          Showing goals active in {snap.label}.{' '}
          <button type="button" className="link-btn" onClick={() => go('goals')}>
            All goals for every student
          </button>
        </p>
      </Card>

      <PaperworkCard student={s} />

      <Card
        title={`Progress report · ${snap.label}`}
        actions={<CopyButton text={snap.exportText} label="Copy report" />}
        className="snap-export-card"
      >
        <pre className="snap-export">{snap.exportText}</pre>
      </Card>

      {editing && (
        <StudentForm
          student={s}
          isNew={isNew}
          focusFrequency={focusFreq}
          onSave={saveInfo}
          onCancel={cancelInfo}
          onDelete={isNew ? undefined : deleteStudent}
        />
      )}
      {goalDrawer && (
        <GoalDrawer
          data={data}
          initial={goalDrawer.goal}
          isNew={goalDrawer.isNew}
          todayISO={todayISO()}
          onSave={saveGoal}
          onDelete={goalDrawer.isNew ? undefined : () => void deleteGoal(goalDrawer.goal)}
          onCancel={() => setGoalDrawer(null)}
        />
      )}
      {dismissOpen && <DismissDialog student={s} onClose={() => setDismissOpen(false)} />}
    </Page>
  );
}
