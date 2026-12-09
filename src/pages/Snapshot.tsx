import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Pencil, Plus, Printer, RotateCcw } from 'lucide-react';
import { Card, Page, Stat } from '../components/Page';
import { useDialogs } from '../components/Dialog';
import { CopyButton, Select, toOpts } from '../components/cells';
import { LineChart } from '../components/charts';
import { useLogSession } from '../components/LogSession';
import { StudentForm } from '../components/StudentForm';
import { DismissDialog, PaperworkCard, reactivate } from '../components/Paperwork';
import { GoalForm } from '../components/GoalForm';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { taskEnd } from '../lib/telemetry';
import { useNav } from '../lib/nav';
import { ageNow, daysUntil, fmtDate, fmtMD, fmtShort, today, todayISO } from '../lib/dates';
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

/** One titled group inside the profile card. */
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

function GoalRow({ s, onEdit }: { s: GoalSummary; onEdit: () => void }) {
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
        {grey && <div className="muted">{s.goal.status}</div>}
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
 * Back returns to the caseload table; the arrows and arrow keys step through students, keeping the quarter.
 */
export function StudentSnapshot({ studentId }: { studentId: string }) {
  const { data } = useStore();
  const { params, go } = useNav();
  const logSession = useLogSession();
  const { patch, remove, add, setData } = useStore();
  const { confirm } = useDialogs();
  const [editing, setEditing] = useState(params.edit === '1');
  /** goal id being edited, 'new' for the add form, '' for none */
  const [goalEdit, setGoalEdit] = useState('');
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
      if (t.closest('input, select, textarea, [contenteditable]') || document.querySelector('.ls-overlay, .sf, .gf, .sc-form')) return;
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
          {idx + 1} of {order.length}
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
        Showing
        <Select
          className="filter"
          value={period}
          options={SNAP_PERIODS.map((p) => ({ value: p, label: periodLabel(p) }))}
          onCommit={(v) => go('caseload', { studentId, period: v || 'year' })}
        />
      </label>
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

  const saveInfo = (next: typeof s) => {
    patch('students', studentId, next);
    setEditing(false);
    if (isNew) taskEnd('add_student', 'done');
    if (isNew || params.edit) go('caseload', { studentId, period });
  };
  const cancelInfo = () => {
    setEditing(false);
    // A student created by "Add student" and never saved is discarded.
    if (isNew) {
      taskEnd('add_student', 'cancel');
      remove('students', studentId);
      go('caseload');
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
    if (data.goals.some((x) => x.id === g.id)) patch('goals', g.id, g);
    else {
      add('goals', g);
      taskEnd('add_goal', 'done');
    }
    setGoalEdit('');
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
    setGoalEdit('');
  };
  const goalCols = 17;
  const name = s.firstName || s.lastName ? `${s.firstName} ${s.lastName}`.trim() : 'New student';

  return (
    <Page
      title={name}
      subtitle={facts(s) || undefined}
      stats={
        editing ? undefined : (
          <>
            <span className="stat snap-range">
              {snap.label}: {fmtDate(snap.from)} – {fmtDate(snap.to)}
            </span>
            {tr && !s.dismissed && (
              <Stat value={tr.owed} label={tr.owed === 1 ? 'makeup owed' : 'makeups owed'} tone={tr.owed > 0 ? 'warning' : undefined} />
            )}
          </>
        )
      }
      actions={
        editing ? undefined : (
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
                'Dismiss…'
              )}
            </button>
            <button type="button" className="btn no-print" onClick={() => setEditing(true)}>
              <Pencil {...ICON} /> Edit info
            </button>
            <button type="button" className="btn btn-primary no-print" onClick={() => logSession({ studentIds: [studentId] })}>
              <Plus {...ICON} /> Log session
            </button>
          </>
        )
      }
    >
      {bar}

      {editing ? (
        <StudentForm student={s} onSave={saveInfo} onCancel={cancelInfo} onDelete={isNew ? undefined : deleteStudent} />
      ) : (
        <Card className="snap-profile">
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
                ['Contacts', `${snap.contactsInRange} logged in ${snap.label}`],
              ]}
            />
          </Section>
        </Card>
      )}

      <div className="cards snap-cards">
        <Card title="Sessions">
          <Info
            rows={[
              [
                `This ${snap.period === 'year' ? 'year' : 'quarter'}`,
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
                'Makeups',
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
            !contactOpen && (
              <button type="button" className="btn btn-small no-print" onClick={() => setContactOpen(true)}>
                <Plus {...ICON} /> Log contact
              </button>
            )
          }
        >
          {contactOpen && (
            <ContactForm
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
            !contactOpen && <p className="muted">None logged yet</p>
          )}
        </Card>
      </div>

      <Card
        title={`Goals · ${snap.label}`}
        actions={
          goalEdit !== 'new' && (
            <button type="button" className="btn btn-small no-print" onClick={() => setGoalEdit('new')}>
              <Plus {...ICON} /> Add goal
            </button>
          )
        }
        className="snap-goals"
      >
        {goalEdit === 'new' && (
          <div className="snap-goal-new">
            <GoalForm goal={blankGoal()} isNew onSave={saveGoal} onCancel={() => setGoalEdit('')} />
          </div>
        )}
        {snap.goals.length ? (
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
                {snap.goals.map((g) =>
                  goalEdit === g.goal.id ? (
                    <tr key={g.goal.id} className="snap-goal-edit">
                      <td colSpan={goalCols}>
                        <GoalForm
                          goal={g.goal}
                          isNew={false}
                          onSave={saveGoal}
                          onCancel={() => setGoalEdit('')}
                          onDelete={() => deleteGoal(g.goal)}
                        />
                      </td>
                    </tr>
                  ) : (
                    <GoalRow key={g.goal.id} s={g} onEdit={() => setGoalEdit(g.goal.id)} />
                  ),
                )}
              </tbody>
            </table>
          </div>
        ) : (
          goalEdit !== 'new' && <p className="muted snap-empty">No goals active in {snap.label} yet.</p>
        )}
        <p className="muted snap-goals-foot no-print">
          Showing goals active in {snap.label}.{' '}
          <button type="button" className="link-btn" onClick={() => go('goals')}>
            All goals for every student
          </button>
        </p>
      </Card>

      <PaperworkCard student={s} />
      {dismissOpen && <DismissDialog student={s} onClose={() => setDismissOpen(false)} />}

      <Card title="Progress report export" actions={<CopyButton text={snap.exportText} />} className="snap-export-card">
        <pre className="snap-export">{snap.exportText}</pre>
      </Card>
    </Page>
  );
}

/** Quick caregiver-contact entry for one student (adds to the Caregiver Contact Log). */
function ContactForm({
  onSave,
  onCancel,
}: {
  onSave: (c: { date: string; contactType: string; notes: string }) => void;
  onCancel: () => void;
}) {
  const { data } = useStore();
  const [date, setDate] = useState(todayISO());
  const [contactType, setType] = useState(data.settings.lists.contactType[0] ?? '');
  const [notes, setNotes] = useState('');
  return (
    <form
      className="sc-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ date, contactType, notes });
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <div className="row">
        <label className="field">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          Type
          <Select className="" value={contactType} options={toOpts(data.settings.lists.contactType)} onCommit={setType} />
        </label>
      </div>
      <label className="field">
        Notes
        <textarea autoFocus rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <div className="gf-actions">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={!date}>
          Save contact
        </button>
      </div>
    </form>
  );
}
