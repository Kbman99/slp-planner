import { CheckCircle2, Circle, CircleDot, Compass } from 'lucide-react';
import { useNav } from '../lib/nav';
import { todayISO } from '../lib/dates';
import { activeStudents, canHaveSessions, listName } from '../lib/people';
import { useStore } from '../lib/store';
import { useLogSession } from './LogSession';
import '../pages/dashboardOnboarding.css';

export function GettingStarted() {
  const { data, setSettings } = useStore();
  const { go } = useNav();
  const logSession = useLogSession();
  const guide = data.settings.gettingStarted;
  if (guide?.hidden || (!guide && (data.students.length > 0 || data.sessionLogs.length > 0))) return null;

  const students = activeStudents(data);
  const first = students[0];
  const hasFrequency = (s: (typeof students)[number]) =>
    s.perPeriod === 'Consult only' ||
    ((s.sessionsPerPeriod ?? 0) > 0 && ['Weekly', 'Monthly', 'Yearly', '3:1 Model'].includes(s.perPeriod));
  const withFrequency = students.filter(hasFrequency);
  const unscheduled = students.find((s) => !hasFrequency(s)) ?? first;
  const scheduled = withFrequency.length > 0;
  const canStart = withFrequency.find((s) => canHaveSessions(s, todayISO()));
  const activeIds = new Set(students.map((s) => s.id));
  const logged = data.sessionLogs.some((log) => log.date && log.attendance && activeIds.has(log.studentId));
  const steps = [
    {
      label: 'Add your first student',
      done: !!first,
      ready: true,
      button: 'Add first student',
      help: 'Add one student in Caseload, or import your existing SLP Planner spreadsheet.',
      run: () => go('caseload', { setup: 'student' }),
    },
    {
      label: 'Set a session frequency',
      done: scheduled,
      ready: !!first,
      button:
        unscheduled && students.length === 1
          ? `Set frequency for ${listName(data, unscheduled)}`
          : 'Set session frequency',
      help: 'Enter the session frequency from your student’s IEP under Services so weekly counts work.',
      run: () => unscheduled && go('caseload', { studentId: unscheduled.id, edit: '1', setup: 'frequency' }),
    },
    {
      label: 'Review the school calendar',
      done: !!guide?.calendarReviewed,
      ready: true,
      button: 'Review school calendar',
      help: 'Check your first Monday, last day, and session days per week so the tracker counts the right weeks.',
      run: () => go('tracker', { setup: 'calendar' }),
    },
    {
      label: 'Log your first session',
      done: logged,
      ready: !!canStart,
      button: 'Log first session',
      help: canStart
        ? 'Open a session with your student already selected. Log a real session when you’re ready.'
        : 'Your first session can be logged once a student with a set frequency is enrolled.',
      run: () => canStart && logSession({ studentIds: [canStart.id] }),
    },
  ];
  const next = steps.findIndex((step) => !step.done);
  const count = steps.filter((step) => step.done).length;
  const pct = (count / steps.length) * 100;
  const hide = () =>
    setSettings((s) => ({
      ...s,
      gettingStarted: { calendarReviewed: !!s.gettingStarted?.calendarReviewed, hidden: true },
    }));
  const start = (action: () => void) => {
    if (!guide) setSettings((s) => ({ ...s, gettingStarted: { calendarReviewed: false, hidden: false } }));
    action();
  };
  const action = steps[next];

  return (
    <section
      className="setup-guide"
      aria-labelledby="setup-guide-title"
      data-area="getting-started"
      data-tour-anchor="setup-guide"
    >
      <div className="setup-guide-heading">
        <h2 id="setup-guide-title">{action ? 'Get started with SLP Planner' : 'You’re ready to track sessions'}</h2>
        <span className="setup-guide-count muted" role="status">
          <b>{count}</b> of <b>{steps.length}</b> complete
        </span>
      </div>
      <p className="setup-guide-intro">
        {action
          ? 'Set up one student to start tracking sessions. Add the rest of your caseload when you’re ready.'
          : 'Open Sessions to review what you’ve logged and see who’s still due this week.'}
      </p>
      <div className={`setup-guide-bar${count === steps.length ? ' done' : ''}`} role="presentation">
        <span style={{ width: `${pct}%` }} />
      </div>
      <ol className="setup-guide-steps">
        {steps.map((step, i) => {
          const Icon = step.done ? CheckCircle2 : i === next ? CircleDot : Circle;
          const clickable = !step.done && step.ready;
          const state = step.done ? 'done' : i === next ? 'current' : step.ready ? 'ready' : 'locked';
          const inner = (
            <>
              <Icon size={18} strokeWidth={2.2} aria-hidden />
              <span>
                {step.label}
                {step.done && <span className="setup-guide-sr"> (complete)</span>}
              </span>
            </>
          );
          return (
            <li key={step.label} data-done={step.done} data-state={state} aria-current={i === next ? 'step' : undefined}>
              {clickable ? (
                <button type="button" className="setup-guide-step-btn" onClick={() => start(step.run)}>
                  {inner}
                </button>
              ) : (
                <span className="setup-guide-step-label">{inner}</span>
              )}
            </li>
          );
        })}
      </ol>
      {action && <p className="setup-guide-help">{action.help}</p>}
      <div className="setup-guide-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={Boolean(action && !action.ready)}
          onClick={
            action
              ? () => start(action.run)
              : () => {
                  hide();
                  go('sessionLogs');
                }
          }
        >
          {action?.button ?? 'Open Sessions'}
        </button>
        {next === 0 && (
          <button type="button" className="btn" onClick={() => start(() => go('settings', { setup: 'import' }))}>
            Import spreadsheet
          </button>
        )}
        <div className="setup-guide-end">
          {action && (
            <button
              type="button"
              className="btn btn-subtle"
              onClick={() => start(() => go('dashboard', { tour: 'intro' }))}
            >
              <Compass size={15} strokeWidth={2.2} aria-hidden />
              Take tour
            </button>
          )}
          <button type="button" className="btn btn-subtle" onClick={hide}>
            {action ? 'Hide guide' : 'Done'}
          </button>
        </div>
      </div>
    </section>
  );
}
