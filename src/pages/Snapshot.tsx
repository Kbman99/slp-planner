import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Card, Page } from '../components/Page';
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
import { ageNow, fmtDate, fmtMD, fmtShort, today, todayISO } from '../lib/dates';
import { sortStudents, studentOptions } from '../lib/people';
import { newGoal, uid } from '../lib/defaults';
import { GOAL_NUMBERS, type AppData, type Goal } from '../lib/types';
import {
  SNAP_PERIODS,
  computeSnapshot,
  currentPeriod,
  dueLine,
  periodLabel,
  type GoalSummary,
  type SnapPeriod,
} from '../lib/snapshot';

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

const caregiverLine = (c: { name: string; phone: string; email: string }) => {
  const ln = [c.name, c.phone].filter(Boolean).join('  ·  ');
  return ln || c.email ? [ln, c.email].filter(Boolean).join('\n') : '—';
};

function GoalRow({ s, onEdit }: { s: GoalSummary; onEdit: () => void }) {
  const grey = s.goal.status === 'Mastered' || s.goal.status === 'Discontinued';
  return (
    <tr className={grey ? 'row-grey' : undefined}>
      <td className="snap-nowrap no-print">
        <button type="button" className="btn btn-small" onClick={onEdit}>
          ✎ Edit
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
      <td className={s.making === 'Yes' ? 'good' : s.making === 'No' ? 'warn-30' : s.making.startsWith('Review') ? 'warn-60' : ''}>
        {s.making}
      </td>
      <td className={s.met.startsWith('Mastered') ? 'good' : s.met === 'Not Yet Addressed' ? 'warn-60' : ''}>{s.met}</td>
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

/**
 * One student's snapshot, shown inside the Caseload page (nav params: studentId, period).
 * Back returns to the caseload table; ‹ › and the arrow keys step through students, keeping the quarter.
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

  const pickers = (
    <>
      <div className="snap-browse no-print">
        <button type="button" className="btn" disabled={!prevId} title={nameOf(prevId)} onClick={() => show(prevId)}>
          ‹ Prev
        </button>
        <span className="muted">
          {idx + 1} of {order.length}
        </span>
        <button type="button" className="btn" disabled={!nextId} title={nameOf(nextId)} onClick={() => show(nextId)}>
          Next ›
        </button>
      </div>
      <label className="field">
        Jump to
        <Select className="" value={studentId} options={studentOptions(data)} onCommit={show} />
      </label>
      <label className="field">
        Quarter
        <Select
          className=""
          value={period}
          options={SNAP_PERIODS.map((p) => ({ value: p, label: periodLabel(p) }))}
          onCommit={(v) => go('caseload', { studentId, period: v || 'year' })}
        />
      </label>
      <button type="button" className="btn btn-primary no-print" onClick={() => logSession({ studentIds: [studentId] })}>
        + Log session
      </button>
      <button type="button" className="btn no-print" onClick={() => window.print()}>
        🖨️ Print
      </button>
    </>
  );

  const back = (
    <button type="button" className="btn snap-back no-print" onClick={() => go('caseload')}>
      ← Caseload
    </button>
  );

  if (!snap) {
    return (
      <Page title="Student Snapshot" icon="🔎" actions={pickers}>
        {back}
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
    // A student created by "+ Add student" and never saved is discarded.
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

  return (
    <Page
      title="Student Snapshot"
      icon="🔎"
      stats={
        <span className="snap-range">
          {snap.label}: {fmtDate(snap.from)} – {fmtDate(snap.to)}
        </span>
      }
      actions={pickers}
    >
      {back}
      <h2 className="snap-name">
        {s.firstName || s.lastName ? `${s.firstName} ${s.lastName}` : 'New student'}
        {s.dismissed && <span className="snap-badge">Dismissed</span>}
        <span className="snap-name-actions no-print">
      {!editing && (
        <button type="button" className="btn no-print" onClick={() => setEditing(true)}>
          ✎ Edit info
        </button>
      )}
      {snap && !editing && (
        <button
          type="button"
          className="btn no-print"
          onClick={async () => {
            if (!snap.student.dismissed) return setDismissOpen(true);
            const ok = await confirm({
              title: `Reactivate ${snap.student.firstName}?`,
              message: 'They go back on the active caseload, and their entry on the Dismissals log is removed.',
              confirmLabel: 'Reactivate',
            });
            if (ok) reactivate(setData, studentId);
          }}
        >
          {snap.student.dismissed ? '↩ Reactivate' : '👋 Dismiss…'}
        </button>
      )}
        </span>
      </h2>

      {editing ? (
        <StudentForm student={s} onSave={saveInfo} onCancel={cancelInfo} onDelete={isNew ? undefined : deleteStudent} />
      ) : (
      <div className="cards snap-cards">
        <Card title="👧🏽 Student" color="var(--purple)">
          <Info
            rows={[
              ['Grade', s.grade],
              ['Teacher', s.teacher],
              ['ID #', s.idNumber],
              ['DOB', fmtDate(s.dob)],
              ['Age', ageNow(s.dob)],
              ['Status', s.dismissed ? 'Dismissed' : 'Active'],
              ['Notes', s.notes || '—'],
            ]}
          />
        </Card>
        <Card title="🗓️ IEP & Dates" color="var(--pink)">
          <Info
            rows={[
              ['Meeting type', s.meetingType],
              ['Annual IEP', dueLine(s.annualDue, now)],
              ['Triennial', dueLine(s.triennialDue, now)],
              ['Date added', s.dateAdded ? `${fmtDate(s.dateAdded)}${s.howAdded ? ` (${s.howAdded})` : ''}` : 'Start of year'],
              ['Next progress report', snap.nextProgressDue],
            ]}
          />
        </Card>
        <Card title="🎯 Services" color="var(--green)">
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
              ['Services', s.services + (s.speechOnly ? '  ·  Speech only' : '')],
              ['Case manager', s.caseManager],
            ]}
          />
        </Card>
        <Card title="🏡 Family & Language" color="var(--blue)">
          <Info
            rows={[
              ['Language', (s.homeLanguage || '—') + (s.interpreter ? '  ·  Interpreter needed' : '')],
              ['Caregiver 1', caregiverLine(s.caregiver1)],
              ['Caregiver 2', caregiverLine(s.caregiver2)],
              ['Last contact', snap.lastContact],
              ['Contacts', `${snap.contactsInRange} logged in ${snap.label}`],
            ]}
          />
        </Card>
      </div>
      )}

      <div className="cards snap-cards">
        <Card title="📝 Sessions" color="var(--orange)">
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
        </Card>
        <Card
          title={
            <span className="snap-export-title">
              📞 Recent caregiver contacts
              {!contactOpen && (
                <button type="button" className="btn btn-small no-print" onClick={() => setContactOpen(true)}>
                  + Log contact
                </button>
              )}
            </span>
          }
          color="var(--yellow)"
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
            <ul className="snap-list">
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
        title={
          <span className="snap-export-title">
            🎯 Goals · {snap.label}
            {goalEdit !== 'new' && (
              <button type="button" className="btn btn-small no-print" onClick={() => setGoalEdit('new')}>
                + Add goal
              </button>
            )}
          </span>
        }
        color="var(--purple)"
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
            All goals for every student ›
          </button>
        </p>
      </Card>

      <div className="snap-cards">
        <PaperworkCard student={s} />
      </div>
      {dismissOpen && <DismissDialog student={s} onClose={() => setDismissOpen(false)} />}

      <div className="cards snap-cards">
        <Card title="🕒 Recent sessions" color="var(--green)">
          {snap.recentSessions.length ? (
            <table className="snap-mini">
              <tbody>
                {snap.recentSessions.map((l) => (
                  <tr key={l.id} className="snap-click" title="Open in the session form" onClick={() => logSession({ logId: l.id })}>
                    <td className="snap-nowrap">{fmtMD(l.date)}</td>
                    <td className="snap-nowrap">{l.attendance || '—'}</td>
                    <td>
                      {l.goals
                        .filter((g) => g.score)
                        .map((g) => {
                          const goal = data.goals.find((x) => x.id === g.goalId);
                          return `${goal ? goal.nickname || goal.goal : 'goal'} ${g.score}`;
                        })
                        .join(' · ')}
                      {l.notes && <div className="muted">{l.notes}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No sessions logged</p>
          )}
        </Card>
        <Card
          title={
            <span className="snap-export-title">
              📈 Progress report export <CopyButton text={snap.exportText} />
            </span>
          }
          color="var(--pink)"
        >
          <pre className="snap-export">{snap.exportText}</pre>
        </Card>
      </div>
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
