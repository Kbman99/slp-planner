import { DueDate } from '../components/DueDate';
import { cycleMark, type DueMark } from '../lib/dueMarks';
import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, Pencil, Plus, Printer, RotateCcw, Search } from 'lucide-react';
import { BirthdayCake } from '../components/BirthdayCake';
import { IepHistory } from '../components/IepHistory';
import { ARIA_MOD, Card, MOD, Page, Stat, useFindShortcut } from '../components/Page';
import { useDialogs } from '../components/Dialog';
import { CopyButton, Select, toOpts } from '../components/cells';
import { LineChart } from '../components/charts';
import { useLogSession } from '../components/LogSession';
import { StudentForm } from '../components/StudentForm';
import { DismissDialog, PaperworkCard, reactivate } from '../components/Paperwork';
import { GoalDrawer } from '../components/GoalDrawer';
import { usePrintPreview } from '../components/PrintPreview';
import { MasteredSticker } from '../components/MasteredSticker';
import { ContactForm } from '../components/ContactForm';
import { useStore } from '../lib/store';
import { deletedLabel } from '../lib/undo';
import { taskEnd } from '../lib/telemetry';
import { focusOnReturn, studentOrder, studentOrigin, useNav, useVisitState } from '../lib/nav';
import { PAGE_META } from '../lib/navModel';
import { ageNow, daysUntil, relDays, fmtDate, fmtMD, fmtShort, isBirthday, today, todayISO } from '../lib/dates';
import { effectiveAnnualDue, effectiveTriennialDue, isTransfer, transferIepDue } from '../lib/evals';
import { stampMastered } from '../lib/goalProgress';
import {
  deleteStudentData,
  hasServiceFrequency,
  listName,
  pendingEnrollment,
  scoreLabel,
  sortStudents,
  studentOptions,
} from '../lib/people';
import { newGoal, uid } from '../lib/defaults';
import { ATTENDANCE_OPTIONS, GOAL_NUMBERS, levelText, type AppData, type Goal, type SessionLog, type Student } from '../lib/types';
import {
  SNAP_PERIODS,
  computeSnapshot,
  currentPeriod,
  dueLine,
  periodLabel,
  studentCaregiverContacts,
  type GoalSummary,
  type SnapPeriod,
  type Snapshot,
} from '../lib/snapshot';
import type { StudentProgressAction } from '../lib/progressReports';
import './snapshotInsights.css';

const ICON = { size: 16, strokeWidth: 2.2 } as const;

type StudentTab = 'overview' | 'sessions' | 'goals' | 'contacts' | 'paperwork';
const STUDENT_TABS: readonly StudentTab[] = ['overview', 'sessions', 'goals', 'contacts', 'paperwork'];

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
function Due({ iso, mark }: { iso: string; mark?: DueMark }) {
  if (!iso) return <span className="muted">—</span>;
  const n = daysUntil(iso);
  const cls = n === null ? undefined : n < 0 ? 'tone-danger' : n <= 30 ? 'tone-warning' : undefined;
  return <span className={cls}>{mark ? <><DueDate mark={mark} full /> · {relDays(iso)}</> : dueLine(iso, today())}</span>;
}

const caregiverLine = (c: { name: string; phone: string; email: string }) => {
  const ln = [c.name, c.phone].filter(Boolean).join('  ·  ');
  return ln || c.email ? [ln, c.email].filter(Boolean).join('\n') : '—';
};

function progressActionTone(a: StudentProgressAction): string | undefined {
  if (a.status === 'all_done') return 'tone-success';
  if (a.status === 'not_expected') return 'muted';
  if (a.urgency === 'overdue') return 'tone-danger';
  if (a.urgency === 'soon') return 'tone-warning';
  if (a.urgency === 'unscheduled') return 'muted';
  return undefined;
}

function goalCoveragePreview(items: { label: string }[], max = 2): string {
  const shown = items.slice(0, max).map((i) => i.label);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} +${rest} more` : shown.join(', ');
}

/** Calm, hairline-divided Action & review band for the Student Snapshot overview. */
function ActionReviewPanel({
  snap,
  onOpenProgressReports,
  onSwitchPeriod,
  onOpenGoals,
  onOpenTracker,
  onOpenFrequency,
}: {
  snap: Snapshot;
  onOpenProgressReports: (quarter?: SnapPeriod) => void;
  onSwitchPeriod: (period: SnapPeriod) => void;
  onOpenGoals: () => void;
  onOpenTracker: () => void;
  onOpenFrequency: () => void;
}) {
  const pa = snap.progressAction;
  const gc = snap.goalCoverage;
  const sc = snap.serviceCoverage;
  const paused = snap.student.dismissed || sc.status === 'pending_enrollment';

  const gapParts: string[] = [];
  if (gc.untargeted.length) {
    gapParts.push(`0 sessions: ${goalCoveragePreview(gc.untargeted)}`);
  }
  if (gc.unscored.length) {
    gapParts.push(`Targeted, no numeric score: ${goalCoveragePreview(gc.unscored)}`);
  }
  if (gc.limited.length) {
    gapParts.push(`1–2 numeric scores: ${goalCoveragePreview(gc.limited)}`);
  }

  return (
    <section className="snap-review" aria-label="Action and review">
      <header className="snap-review-head">
        <h2>Action &amp; review</h2>
        <span className="snap-review-local">Calculated locally from this planner</span>
      </header>
      <ul className="snap-review-list">
        {/* 1. Prioritized next outstanding progress report action */}
        <li className="snap-review-row">
          <span className="snap-review-label">Progress report</span>
          <div className="snap-review-body">
            <p className={`snap-review-main ${progressActionTone(pa) ?? ''}`}>{pa.summary}</p>
            {pa.status === 'action' && (
              <p className="snap-review-detail">
                <b>{pa.doneCount}</b> of <b>{pa.expectedCount}</b> expected reports complete this year
                {pa.outstandingCount > 1 && <> · <b>{pa.outstandingCount - 1}</b> more open</>}
                {snap.progressActionRange && (
                  <>
                    {' '}
                    · {pa.quarterLabel} window {fmtDate(snap.progressActionRange.from)} – {fmtDate(snap.progressActionRange.to)}
                  </>
                )}
              </p>
            )}
            {pa.status === 'all_done' && (
              <p className="snap-review-detail">
                <b>{pa.doneCount}</b> of <b>{pa.expectedCount}</b> expected reports written and sent this school year.
              </p>
            )}
          </div>
          <div className="snap-review-actions no-print">
            {pa.status === 'action' && pa.quarter !== snap.period && (
              <button type="button" className="btn btn-quiet btn-small" onClick={() => onSwitchPeriod(pa.quarter)}>
                View {pa.quarterLabel}
              </button>
            )}
            {pa.status !== 'not_expected' && (
              <button
                type="button"
                className="btn btn-quiet btn-small"
                onClick={() => onOpenProgressReports(pa.status === 'action' ? pa.quarter : undefined)}
              >
                Progress Reports
              </button>
            )}
          </div>
        </li>

        {/* 2. Goal measurement coverage for the selected report period */}
        <li className="snap-review-row">
          <span className="snap-review-label">Goal data · {snap.label}</span>
          <div className="snap-review-body">
            {paused ? (
              <p className="snap-review-main muted">
                {snap.student.dismissed
                  ? 'Student dismissed — goal measurement review paused'
                  : `${sc.pendingNote} — goal measurement review starts after enrollment`}
              </p>
            ) : gc.activeGoals === 0 ? (
              <p className="snap-review-main muted">
                No active goals in {snap.label} ({fmtDate(gc.from)} – {fmtDate(gc.to)})
              </p>
            ) : gc.needingData > 0 ? (
              <>
                <p className="snap-review-main tone-warning">
                  <b>{gc.needingData}</b> of <b>{gc.activeGoals}</b> active {gc.activeGoals === 1 ? 'goal needs' : 'goals need'} usable numeric scores
                </p>
                <p className="snap-review-detail">
                  {gapParts.join(' · ')}
                  {' · '}
                  <b>{gc.numericObservations}</b> numeric of <b>{gc.totalObservations}</b> logged{' '}
                  {gc.totalObservations === 1 ? 'entry' : 'entries'} ({fmtDate(gc.from)} – {fmtDate(gc.to)})
                </p>
                <p className="snap-review-limit">
                  Missing or fewer than 3 numeric scores reflect unlogged data, not poor progress.
                </p>
              </>
            ) : (
              <>
                <p className="snap-review-main tone-success">
                  All <b>{gc.activeGoals}</b> active {gc.activeGoals === 1 ? 'goal has' : 'goals have'} 3+ numeric scores
                </p>
                <p className="snap-review-detail">
                  <b>{gc.numericObservations}</b> numeric of <b>{gc.totalObservations}</b> logged{' '}
                  {gc.totalObservations === 1 ? 'entry' : 'entries'} ({fmtDate(gc.from)} – {fmtDate(gc.to)})
                </p>
              </>
            )}
          </div>
          <div className="snap-review-actions no-print">
            {!paused && (
              <button type="button" className="btn btn-quiet btn-small" onClick={onOpenGoals}>
                View goals
              </button>
            )}
          </div>
        </li>

        {/* 3. Service delivery & open makeups (year to date) */}
        <li className="snap-review-row">
          <span className="snap-review-label">Service &amp; makeups</span>
          <div className="snap-review-body">
            {sc.status === 'dismissed' ? (
              <p className="snap-review-main muted">Student dismissed — service tracking paused</p>
            ) : sc.status === 'pending_enrollment' ? (
              <p className="snap-review-main muted">{sc.pendingNote} — sessions paused until enrolled</p>
            ) : sc.status === 'consult' ? (
              <p className="snap-review-main muted">Consult only — no direct makeup count</p>
            ) : sc.status === 'unscheduled' ? (
              <p className="snap-review-main muted">Service frequency not set — add frequency to track makeups</p>
            ) : sc.owed > 0 ? (
              <>
                <p className="snap-review-main tone-warning">
                  <b>{sc.owed}</b> {sc.owed === 1 ? 'makeup' : 'makeups'} owed
                </p>
                <p className="snap-review-detail">
                  <b>{sc.done}</b> of <b>{sc.expected}</b> expected sessions completed · <b>{sc.excused}</b> excused ·{' '}
                  <b>{sc.makeupsDone}</b> makeups logged
                  {sc.weekLeft > 0 && <> · <b>{sc.weekLeft}</b> left this week</>}
                  {sc.from && <> ({fmtDate(sc.from)} – {fmtDate(sc.to)})</>}
                </p>
              </>
            ) : sc.expected > 0 ? (
              <>
                <p className="snap-review-main tone-success">No makeups owed</p>
                <p className="snap-review-detail">
                  <b>{sc.done}</b> of <b>{sc.expected}</b> expected sessions completed
                  {sc.excused > 0 && <> · <b>{sc.excused}</b> excused</>}
                  {sc.weekLeft > 0 && <> · <b>{sc.weekLeft}</b> left this week</>}
                  {sc.from && <> ({fmtDate(sc.from)} – {fmtDate(sc.to)})</>}
                </p>
              </>
            ) : (
              <>
                <p className="snap-review-main muted">No sessions expected yet</p>
                <p className="snap-review-detail">
                  <b>{sc.done}</b> logged so far{sc.from && <> ({fmtDate(sc.from)} – {fmtDate(sc.to)})</>}
                </p>
              </>
            )}
          </div>
          <div className="snap-review-actions no-print">
            {sc.status === 'unscheduled' ? (
              <button type="button" className="btn btn-quiet btn-small" onClick={onOpenFrequency}>
                Set frequency
              </button>
            ) : sc.status === 'active' ? (
              <button type="button" className="btn btn-quiet btn-small" onClick={onOpenTracker}>
                Session Tracker
              </button>
            ) : null}
          </div>
        </li>
      </ul>
    </section>
  );
}

/** Compact, scannable goal progress row with objectives, notes, and on-demand full details. */
function GoalProgressRow({ s, onEdit }: { s: GoalSummary; onEdit: () => void }) {
  const grey = s.goal.status === 'Mastered' || s.goal.status === 'Discontinued';
  const missingData = s.sessions === 0 || s.cnt < 3;
  const progressLabel =
    s.sessions === 0
      ? `No sessions in ${fmtShort(s.from)}–${fmtShort(s.to)}`
      : s.cnt === 0
        ? `No numeric scores (${s.sessions} targeted — missing data)`
        : s.cnt < 3
          ? `Limited data (${s.cnt} of 3 numeric scores)`
          : `Progress: ${s.making}`;
  const progressTone = missingData
    ? 'muted'
    : s.making === 'Yes'
      ? 'tone-success'
      : s.making === 'No'
        ? 'tone-warning'
        : 'muted';
  const metTone = s.met.startsWith('Mastered') ? 'tone-success' : 'muted';
  const objectives = s.goal.objectives ?? [];

  return (
    <li className={`snap-goal-item${grey ? ' is-closed' : ''}`}>
      <div className="snap-goal-top">
        <div className="snap-goal-id">
          <div className="snap-goal-head">
            <span className="snap-goal-num">{s.goal.goal}</span>
            <span className="snap-goal-nick">{s.goal.nickname || 'Untitled goal'}</span>
            {objectives.length > 0 && (
              <span className="snap-obj-pill">
                {objectives.length} {objectives.length === 1 ? 'objective' : 'objectives'}
              </span>
            )}
            {grey && (
              <span className="snap-goal-status muted">
                {s.goal.status === 'Mastered' && <MasteredSticker decorative />}
                {s.goal.status}
              </span>
            )}
          </div>
          <div className="snap-goal-meta">
            <span className={progressTone}>{progressLabel}</span>
            <span className="snap-sep" aria-hidden>·</span>
            <span className={metTone}>{s.met}</span>
            {s.latestSupport && (
              <>
                <span className="snap-sep" aria-hidden>·</span>
                <span className="muted">{s.latestSupport}</span>
              </>
            )}
          </div>
          {s.goal.notes?.trim() && <p className="snap-goal-note">{s.goal.notes}</p>}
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

      {objectives.length > 0 && (
        <ul className="snap-obj-list" aria-label={`Objectives for ${s.goal.goal}`}>
          {objectives.map((obj, oi) => (
            <li key={obj.id} className={`snap-obj-item${obj.status === 'Mastered' || obj.status === 'Discontinued' ? ' is-closed' : ''}`}>
              <div className="snap-obj-head">
                <span className="snap-obj-text">
                  <b>{oi + 1}.</b> {obj.text || 'Untitled objective'}
                </span>
                {obj.status !== 'Active' && (
                  <span className={obj.status === 'Mastered' ? 'tone-success snap-obj-status' : 'muted snap-obj-status'}>
                    {obj.status}
                  </span>
                )}
              </div>
              {obj.notes.trim() && <p className="snap-obj-note">{obj.notes}</p>}
            </li>
          ))}
        </ul>
      )}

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

/** One full session entry in the student's Sessions tab (unwrapped notes, goals, objectives, group notes). */
function SessionEntryCard({
  log,
  goalsById,
  onEdit,
}: {
  log: SessionLog;
  goalsById: Map<string, Goal>;
  onEdit: () => void;
}) {
  const attTone =
    log.attendance === 'Present' || log.attendance === 'Makeup'
      ? 'is-seen'
      : log.attendance
        ? 'is-missed'
        : '';

  return (
    <article className="snap-session-card">
      <header className="snap-session-head">
        <span className="snap-session-date">{fmtDate(log.date) || 'No date'}</span>
        {log.attendance && <span className={`snap-session-att ${attTone}`}>{log.attendance}</span>}
        <span className="muted snap-session-meta">
          {[log.setting, log.minutes !== null ? `${log.minutes} min` : ''].filter(Boolean).join(' · ')}
        </span>
        {log.groupId && <span className="snap-session-group-tag">Group</span>}
        <span className="spacer" />
        <button type="button" className="btn btn-quiet btn-small no-print" onClick={onEdit}>
          <Pencil size={14} strokeWidth={2.2} aria-hidden /> Edit
        </button>
      </header>

      {log.goals.length > 0 && (
        <ul className="snap-session-goals">
          {log.goals.map((gs, i) => {
            const goal = goalsById.get(gs.goalId);
            const label = goal ? `${goal.goal} · ${goal.nickname || goal.goal}` : 'IEP goal';
            const details = [scoreLabel(gs.score), levelText(gs), gs.support, gs.rating].filter(Boolean).join(' · ');
            const objMap = new Map((goal?.objectives ?? []).map((o) => [o.id, o.text]));
            return (
              <li key={`${gs.goalId}-${i}`} className="snap-session-goal">
                <div className="snap-session-goal-line">
                  <strong>{label}</strong>
                  {details && <span>{details}</span>}
                </div>
                {gs.notes?.trim() && <p className="snap-session-goal-note">{gs.notes}</p>}
                {gs.objectives && gs.objectives.length > 0 && (
                  <ul className="snap-session-objs">
                    {gs.objectives.map((o) => (
                      <li key={o.objectiveId}>
                        <span className="snap-session-obj-name">{objMap.get(o.objectiveId) || 'Objective'}:</span>{' '}
                        {[scoreLabel(o.score), o.notes].filter(Boolean).join(' — ')}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {log.groupNotes.trim() && (
        <div className="snap-session-notes is-group">
          <span className="snap-session-notes-label">Group notes</span>
          <p>{log.groupNotes}</p>
        </div>
      )}

      {log.notes.trim() && (
        <div className="snap-session-notes">
          <span className="snap-session-notes-label">Session notes</span>
          <p>{log.notes}</p>
        </div>
      )}

      {!log.goals.length && !log.groupNotes.trim() && !log.notes.trim() && (
        <p className="muted snap-session-empty">No goal scores or notes recorded.</p>
      )}
    </article>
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
    pendingEnrollment(s, todayISO())
      ? pendingEnrollment(s, todayISO())
      : s.serviceMinutes !== null || s.perPeriod
        ? `${s.serviceMinutes ?? '?'} min${s.perPeriod ? ` ${s.perPeriod.toLowerCase()}` : ''}`
        : '';
  return [s.grade && `Grade ${s.grade}`, s.teacher, service, s.dismissed ? 'Dismissed' : ''].filter(Boolean).join('  ·  ');
}

/**
 * One student's page, shown inside the Caseload page (nav params: studentId, period, tab).
 * Back returns to the page the student was opened from, as it was; the arrows and arrow keys step through the students
 * that page's filters left (or the whole caseload), keeping the report period & tab.
 */
export function StudentSnapshot({ studentId }: { studentId: string }) {
  const { data } = useStore();
  const { params, go } = useNav();
  const logSession = useLogSession();
  const { patch, remove, add, setData } = useStore();
  const { confirm } = useDialogs();
  const [editing, setEditing] = useVisitState('editing', params.edit === '1');
  const [focusFreq, setFocusFreq] = useState(params.setup === 'frequency');
  const [goalDrawer, setGoalDrawer] = useState<{ goal: Goal; isNew: boolean } | null>(null);
  const [goalsView, setGoalsView] = useVisitState<'progress' | 'table'>('goalsView', 'progress');
  const [contactOpen, setContactOpen] = useState(false);
  // No student's name in the file name: it shows in folders, print queues and synced drives.
  const { print, preparing, preview } = usePrintPreview(`Student page ${todayISO()}`, 'student');
  const [dismissOpen, setDismissOpen] = useState(false);
  const [sessionQuery, setSessionQuery] = useVisitState('sessionQuery', '');
  const [sessionAtt, setSessionAtt] = useVisitState('sessionAttendance', '');

  const initialTab: StudentTab = (STUDENT_TABS as readonly string[]).includes(params.tab)
    ? (params.tab as StudentTab)
    : 'overview';
  const [tab, setTab] = useVisitState<StudentTab>('tab', initialTab);

  const period = (SNAP_PERIODS as readonly string[]).includes(params.period)
    ? (params.period as SnapPeriod)
    : currentPeriod(data.settings, today());

  const now = today();
  const snap = useMemo(() => computeSnapshot(data, studentId, period, now), [data, studentId, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const goalsById = useMemo(() => new Map(data.goals.map((g) => [g.id, g])), [data.goals]);

  /** Entire chronological session log for this student, newest first. */
  const allSessions = useMemo(
    () =>
      data.sessionLogs
        .filter((l) => l.studentId === studentId)
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [data.sessionLogs, studentId],
  );

  /** Filtered sessions for the Sessions tab. */
  const filteredSessions = useMemo(() => {
    const q = sessionQuery.trim().toLowerCase();
    return allSessions.filter((l) => {
      if (sessionAtt && l.attendance !== sessionAtt) return false;
      if (!q) return true;
      const goalText = l.goals
        .map((gs) => {
          const g = goalsById.get(gs.goalId);
          return [
            g?.goal,
            g?.nickname,
            gs.score,
            gs.notes,
            ...(gs.objectives ?? []).map((o) => `${o.score} ${o.notes}`),
          ]
            .filter(Boolean)
            .join(' ');
        })
        .join(' ');
      const hay = `${l.date} ${l.attendance} ${l.setting} ${l.notes} ${l.groupNotes} ${goalText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [allSessions, sessionAtt, sessionQuery, goalsById]);

  /** All caregiver contacts for this student, newest first (full unwrapped text). */
  const allContacts = useMemo(
    () => studentCaregiverContacts(data, studentId),
    [data.caregiverContacts, data.students, data.initialEvals, studentId],
  );

  const origin = studentOrigin(params);
  const back = () => {
    if (!origin) return go('caseload');
    focusOnReturn(origin.params, studentId);
    go(origin.page, origin.params);
  };

  const caseloadOrder = useMemo(() => browseOrder(data), [data]);
  /** The filtered list the student was opened from. As it was then, so logging a makeup can't drop them out of it mid-way. */
  const listed = useMemo(() => {
    const ids = origin && studentOrder(origin.params);
    if (!ids?.includes(studentId)) return null;
    const existing = new Set(data.students.map((s) => s.id));
    return ids.filter((id) => existing.has(id));
  }, [origin, studentId, data.students]);
  const order = listed ?? caseloadOrder;
  const idx = order.indexOf(studentId);
  const prevId = idx > 0 ? order[idx - 1] : '';
  const nextId = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : '';
  const show = (id: string) => id && go('caseload', { studentId: id, period, tab });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea, [contenteditable]') || document.querySelector('dialog[open]')) return;
      // On the section tabs the arrows move between tabs instead.
      const inTabs = t.closest('[role="tablist"]');
      if (e.key === 'ArrowLeft' && prevId && !inTabs) go('caseload', { studentId: prevId, period, tab });
      if (e.key === 'ArrowRight' && nextId && !inTabs) go('caseload', { studentId: nextId, period, tab });
      if (e.key === 'Escape') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prevId, nextId, period, tab, go]); // `back` only changes with `go`

  // The Sessions section has a search box; the others leave Ctrl+F alone.
  useFindShortcut();

  const onTabKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const at = STUDENT_TABS.indexOf(tab);
    const last = STUDENT_TABS.length - 1;
    const to =
      e.key === 'ArrowRight' ? (at === last ? 0 : at + 1)
      : e.key === 'ArrowLeft' ? (at === 0 ? last : at - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(STUDENT_TABS[to]);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  const nameOf = (id: string) => {
    const s = data.students.find((x) => x.id === id);
    return (s && listName(data, s)) || 'no name';
  };

  const bar = (
    <div className="snap-bar no-print">
      <button type="button" className="btn btn-quiet snap-back" onClick={back}>
        <ArrowLeft {...ICON} /> {PAGE_META[origin?.page ?? 'caseload'].label}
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
          {listed && listed.length < caseloadOrder.length && ' filtered'}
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
          onCommit={(v) => go('caseload', { studentId, period: v || 'year', tab })}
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
  const transferDue = transferIepDue(s, data.settings);
  const tr = snap.tracker;
  const isNew = params.new === '1';
  const pending = pendingEnrollment(s, todayISO());
  const isPendingEnrollment = pending !== '';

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
    else if (isNew || params.edit) go('caseload', { studentId, period, tab });
  };
  const cancelInfo = () => {
    setEditing(false);
    setFocusFreq(false);
    if (isNew) {
      taskEnd('add_student', 'cancel');
      remove('students', studentId);
      if (params.setup === 'student') go('caseload', { setup: 'student' });
      else back();
    } else if (params.setup === 'frequency') {
      go('dashboard');
    }
  };
  const deleteStudent = async () => {
    const ok = await confirm({
      title: `Delete ${s.firstName || 'this student'} ${s.lastName}?`.trim(),
      message:
        `To keep ${s.firstName ? `${s.firstName}’s` : 'their'} history, choose Dismiss instead.\n\nDeletion permanently removes ${s.firstName ? `${s.firstName}’s` : 'their'} sessions, goals, availability, plans, drafts, meetings, re-evals, contacts, dismissal and progress report marks.`,
      confirmLabel: 'Delete student',
      danger: true,
    });
    if (!ok) return;
    setEditing(false);
    setData(
      (d) => deleteStudentData(d, studentId),
      `Deleted ${`${s.firstName} ${s.lastName}`.trim() || 'student'} and their records`,
    );
    back();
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
        ? `Scores in ${used} logged ${used === 1 ? 'session' : 'sessions'} will stay. Their notes will show “IEP goal targets” in place of the goal name.`
        : undefined,
      confirmLabel: 'Delete goal',
      danger: true,
    });
    if (!ok) return;
    remove('goals', g.id, deletedLabel('goal', s.firstName));
    setGoalDrawer(null);
  };

  const name = s.firstName || s.lastName ? `${s.firstName} ${s.lastName}`.trim() : 'New student';
  const hasSchedule = hasServiceFrequency(s);
  const serviceSummary = [
    s.serviceMinutes !== null ? `${s.serviceMinutes} min` : '',
    s.perPeriod,
    s.sessionsPerPeriod !== null ? `${s.sessionsPerPeriod}/period` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const caseManagerDisplay = s.speechOnly
    ? `${s.caseManager || data.settings.userName || 'You'} (Speech only)`
    : s.caseManager || '—';

  // A student being added isn't saved yet: no due dates, progress report status or sessions behind the form.
  if (isNew && editing) {
    return (
      <Page title="New student">
        <Card>
          <p className="muted snap-empty">Dates, sessions and progress reports appear here after you save this student.</p>
        </Card>
        <StudentForm student={s} isNew focusFrequency={focusFreq} onSave={saveInfo} onCancel={cancelInfo} />
      </Page>
    );
  }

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
          {tr && !s.dismissed && !isPendingEnrollment && (
            <Stat value={tr.owed} label={tr.owed === 1 ? 'makeup owed (all year)' : 'makeups owed (all year)'} tone={tr.owed > 0 ? 'warning' : undefined} />
          )}
        </>
      }
      actions={
        <>
          <button type="button" className="btn btn-subtle no-print" onClick={() => go('reports', { report: 'progress', who: s.id })}>
            Reports
          </button>
          <button type="button" className="icon-btn no-print" title="Print this page" aria-label="Print this page" disabled={preparing} onClick={print}>
            <Printer {...ICON} />
          </button>
          <button
            type="button"
            className="btn btn-subtle no-print"
            onClick={async () => {
              if (!s.dismissed) return setDismissOpen(true);
              const ok = await confirm({
                title: `Reactivate ${s.firstName}?`,
                message: `${s.firstName || 'They'} will return to the active caseload. The dismissal entry will be removed.`,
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
          <button
            type="button"
            className="btn btn-primary no-print"
            data-return-id="log-session"
            disabled={isPendingEnrollment}
            title={!pending ? undefined : s.enrolled === false ? 'Mark student as enrolled in Edit info before logging sessions' : `${pending}. Sessions can be logged from that day.`}
            onClick={() => logSession({ studentIds: [studentId] })}
          >
            <Plus {...ICON} /> Log session
          </button>
        </>
      }
    >
      {bar}

      {/* Student overview tabs */}
      <nav className="snap-tabs no-print" role="tablist" aria-label="Student sections" onKeyDown={onTabKey}>
        {(
          [
            ['overview', 'Overview', null],
            ['sessions', 'Sessions', allSessions.length],
            ['goals', 'Goals', snap.goals.length],
            ['contacts', 'Contacts', allContacts.length],
            ['paperwork', 'Paperwork', null],
          ] as [StudentTab, string, number | null][]
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            className={`snap-tab${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
            {count !== null && <span className="snap-tab-count">{count}</span>}
          </button>
        ))}
      </nav>

      {/* OVERVIEW TAB */}
      {tab === 'overview' && (
        <>
          <section className="snap-overview" aria-label="Student key dates and details">
            <dl className="snap-overview-grid">
              <div>
                <dt>Annual IEP</dt>
                <dd><Due iso={effectiveAnnualDue(s)} mark={cycleMark(s, 'annual')} /></dd>
              </div>
              <div>
                <dt>Triennial</dt>
                <dd><Due iso={effectiveTriennialDue(s)} mark={cycleMark(s, 'triennial')} /></dd>
              </div>
              {transferDue && (
                <div>
                  <dt>Transfer IEP</dt>
                  <dd><Due iso={transferDue} /></dd>
                </div>
              )}
              <div>
                <dt>Case manager</dt>
                <dd>{caseManagerDisplay}</dd>
              </div>
              <div>
                <dt>Services</dt>
                <dd>
                  {isPendingEnrollment ? (
                    <span className="ro-pending">{pending}</span>
                  ) : hasSchedule ? (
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

            <IepHistory key={s.id} student={s} onReviewGoals={() => setTab('goals')} />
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
                      ['Status', s.dismissed ? 'Dismissed' : pending || 'Active'],
                      ['Enrolled', s.enrolled === false ? 'Not enrolled yet' : s.enrolledDate ? fmtDate(s.enrolledDate) : 'Yes'],
                      ['Notes', s.notes || '—'],
                    ]}
                  />
                </Section>
                <Section title="IEP & dates">
                  <Info
                    rows={[
                      ['Meeting type', s.meetingType],
                      ['Annual IEP', <Due iso={effectiveAnnualDue(s)} mark={cycleMark(s, 'annual')} />],
                      ['Triennial', <Due iso={effectiveTriennialDue(s)} mark={cycleMark(s, 'triennial')} />],
                      ...(isTransfer(s) ? ([['Transfer IEP', s.transferIepDone ? `Done ${fmtDate(s.transferIepDone)}` : <Due iso={transferDue} />]] as [string, ReactNode][]) : []),
                      ['Date added', s.dateAdded ? `${fmtDate(s.dateAdded)}${s.howAdded ? ` (${s.howAdded})` : ''}` : 'Start of year'],
                      ['Next progress report', <span className={progressActionTone(snap.progressAction)}>{snap.nextProgressDue}</span>],
                    ]}
                  />
                </Section>
                <Section title="Services">
                  <Info
                    rows={[
                      ['Minutes', s.serviceMinutes !== null || s.perPeriod ? `${s.serviceMinutes ?? ''} min  ·  ${s.perPeriod}` : ''],
                      ['Sessions', s.sessionsPerPeriod !== null ? `${s.sessionsPerPeriod} per period` : ''],
                      ['IEP setting', s.iepSetting || '—'],
                      [
                        'Eligibility',
                        s.primaryEligibility || s.secondaryEligibility
                          ? s.primaryEligibility + (s.secondaryEligibility ? ` / ${s.secondaryEligibility}` : '')
                          : '—',
                      ],
                      ['Goal areas', s.goalAreas.join(', ')],
                      ['Services', [s.services, s.speechOnly ? 'Speech only' : ''].filter(Boolean).join('  ·  ')],
                      ['Case manager', caseManagerDisplay],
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

          <ActionReviewPanel
            snap={snap}
            onOpenProgressReports={(q) => go('progressReports', q && q !== 'year' ? { quarter: q } : undefined)}
            onSwitchPeriod={(p) => go('caseload', { studentId, period: p, tab })}
            onOpenGoals={() => setTab('goals')}
            onOpenTracker={() => go('tracker')}
            onOpenFrequency={() => openEdit(true)}
          />

          <div className="cards snap-cards">
            <Card
              title="Sessions"
              actions={
                allSessions.length > 0 && (
                  <button type="button" className="btn btn-quiet btn-small no-print" onClick={() => setTab('sessions')}>
                    View all {allSessions.length}
                  </button>
                )
              }
            >
              <Info
                rows={[
                  [
                    snap.label,
                    isPendingEnrollment
                      ? `${pending} — sessions paused`
                      : snap.attendanceTotal
                        ? [`${snap.attendanceTotal} logged`, ...snap.attendance.map(([a, n]) => `${a} ${n}`)].join('  ·  ')
                        : `No sessions logged in ${snap.label}`,
                  ],
                  [
                    'Year to date',
                    isPendingEnrollment
                      ? 'Not counted until enrolled'
                      : tr
                        ? `Expected so far: ${tr.expected}  ·  Done: ${tr.done}${
                            tr.pctDone === null ? '' : `  ·  ${Math.round(tr.pctDone * 100)}% done`
                          }`
                        : 'Not on Session Tracker',
                  ],
                  [
                    'Makeups (all year)',
                    isPendingEnrollment
                      ? '—'
                      : tr
                        ? `Excused misses:\u00a0${tr.excused}  ·  Makeups done:\u00a0${tr.makeupsDone}  ·  Still\u00a0owed:\u00a0${tr.owed}`
                        : '—',
                  ],
                ]}
              />
              <h3 className="snap-subhead">Recent sessions</h3>
              {snap.recentSessions.length ? (
                <ul className="snap-rows">
                  {snap.recentSessions.map((l) => (
                    <li key={l.id}>
                      <button type="button" className="snap-row" title="Open in the session logger" onClick={() => logSession({ logId: l.id })}>
                        <span className="snap-row-date">{fmtMD(l.date)}</span>
                        <span className="snap-row-att">{l.attendance || '—'}</span>
                        <span className="snap-row-main">
                          {l.goals
                            .filter((g) => g.score)
                            .map((g) => {
                              const goal = goalsById.get(g.goalId);
                              return `${goal ? goal.nickname || goal.goal : 'goal'} ${scoreLabel(g.score)}`;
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
                <div className="snap-goals-actions no-print">
                  {allContacts.length > 0 && (
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => setTab('contacts')}>
                      View all {allContacts.length}
                    </button>
                  )}
                  <button type="button" className="btn btn-small" onClick={() => setContactOpen(true)}>
                    <Plus {...ICON} /> Log contact
                  </button>
                </div>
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
              {allContacts.length ? (
                <ul className="snap-contact-list">
                  {allContacts.slice(0, 4).map((c) => (
                    <li key={c.id} className="snap-contact-item">
                      <div className="snap-contact-meta">
                        <strong>{fmtDate(c.date) || 'No date'}</strong>
                        {c.contactType && <span className="snap-contact-type">{c.contactType}</span>}
                      </div>
                      {c.notes && <p className="snap-contact-note">{c.notes}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">None logged yet</p>
              )}
            </Card>
          </div>
        </>
      )}

      {/* SESSIONS TAB: entire log of sessions and notes on one page */}
      {tab === 'sessions' && (
        <Card
          title={`All sessions (${allSessions.length})`}
          actions={
            <div className="snap-sessions-tools no-print">
              <label className="goal-search">
                <Search size={15} strokeWidth={2.4} aria-hidden />
                <input
                  type="search"
                  className="search"
                  placeholder={`Notes or goals… (${MOD}+F)`}
                  aria-label="Search notes or goals"
                  aria-keyshortcuts={`${ARIA_MOD}+F`}
                  value={sessionQuery}
                  onChange={(e) => setSessionQuery(e.target.value)}
                />
              </label>
              <Select
                className="filter"
                value={sessionAtt}
                options={toOpts(ATTENDANCE_OPTIONS)}
                placeholder="All attendance"
                onCommit={setSessionAtt}
              />
            </div>
          }
        >
          {filteredSessions.length ? (
            <div className="snap-all-sessions">
              {filteredSessions.map((l) => (
                <SessionEntryCard
                  key={l.id}
                  log={l}
                  goalsById={goalsById}
                  onEdit={() => logSession({ logId: l.id })}
                />
              ))}
            </div>
          ) : (
            <p className="muted snap-empty">
              {allSessions.length
                ? 'No sessions match this filter.'
                : isPendingEnrollment
                  ? 'Sessions will appear here once this student is enrolled.'
                  : 'No sessions logged for this student yet.'}
            </p>
          )}
        </Card>
      )}

      {/* GOALS TAB */}
      {tab === 'goals' && (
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
      )}

      {/* CONTACTS TAB: full, unwrapped contact log */}
      {tab === 'contacts' && (
        <Card
          title={`Caregiver contacts (${allContacts.length})`}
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
          {allContacts.length ? (
            <ul className="snap-contact-list is-full">
              {allContacts.map((c) => (
                <li key={c.id} className="snap-contact-item">
                  <div className="snap-contact-meta">
                    <strong>{fmtDate(c.date) || 'No date'}</strong>
                    {c.contactType && <span className="snap-contact-type">{c.contactType}</span>}
                  </div>
                  {c.notes ? (
                    <p className="snap-contact-note">{c.notes}</p>
                  ) : (
                    <p className="muted snap-contact-note">No notes recorded.</p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted snap-empty">No caregiver contacts logged for this student yet.</p>
          )}
        </Card>
      )}

      {/* PAPERWORK TAB */}
      {tab === 'paperwork' && <PaperworkCard student={s} onReviewGoals={() => setTab('goals')} />}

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
      {preview}
      {dismissOpen && <DismissDialog student={s} onClose={() => setDismissOpen(false)} />}
    </Page>
  );
}
