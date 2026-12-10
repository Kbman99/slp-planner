import { useRef, useState } from 'react';
import { useDialogs } from './Dialog';
import { FormDrawer } from './FormDrawer';
import { LineChart } from './charts';
import { fmtDate, fmtMD } from '../lib/dates';
import { goalProgress } from '../lib/goalProgress';
import { personName, studentOptions } from '../lib/people';
import { useTask, type CancelStage } from '../lib/telemetry';
import { GOAL_NUMBERS, GOAL_STATUSES, type AppData, type Goal } from '../lib/types';

/** Add or edit one goal in the right-side drawer; editing also shows the goal's scores so far. */
export function GoalDrawer({ data, initial, isNew, todayISO, onSave, onDelete, onCancel }: {
  data: AppData;
  initial: Goal;
  isNew: boolean;
  todayISO: string;
  onSave: (goal: Goal) => void;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const { confirm } = useDialogs();
  const [d, setD] = useState(initial);
  const set = (p: Partial<Goal>) => setD((x) => ({ ...x, ...p }));
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  const valid = Boolean(d.studentId && d.goal && (d.nickname.trim() || d.fullGoal.trim()));
  const requestCancel = async () => {
    if (dirty) {
      const ok = await confirm({
        title: 'Discard unsaved goal changes?',
        message: 'Your edits to this goal haven’t been saved yet.',
        confirmLabel: 'Discard changes',
        cancelLabel: 'Keep editing',
        danger: true,
      });
      if (!ok) return;
    }
    onCancel();
  };
  const stage = useRef<CancelStage>('empty');
  stage.current = d.nickname.trim() || d.fullGoal.trim() ? 'partial' : 'empty';
  useTask(isNew ? 'add_goal' : null, 'goals', stage);

  const students = studentOptions(data);
  if (d.studentId && !students.some((o) => o.value === d.studentId))
    students.push({ value: d.studentId, label: personName(data, d.studentId) || 'Unknown student', kind: 'student' });
  const progress = isNew ? null : goalProgress(d, data.sessionLogs, todayISO);
  const recent = progress ? progress.points.slice(-5).reverse() : [];

  return (
    <FormDrawer
      title={isNew ? 'Add goal' : 'Edit goal'}
      onCancel={() => void requestCancel()}
      onSubmit={() => onSave(d)}
      submit={{ label: isNew ? 'Add goal' : 'Save goal', disabled: !valid }}
      footerStart={onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete goal</button>}
    >
      <div className="drawer-fields">
        <label className="field">
          Student
          <select required data-initial-focus={!d.studentId ? '' : undefined} value={d.studentId} onChange={(e) => set({ studentId: e.target.value })}>
            <option value="">Choose a student</option>
            {students.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <div className="drawer-field-pair">
          <label className="field">
            Goal
            <select required value={d.goal} onChange={(e) => set({ goal: e.target.value })}>
              <option value="">Choose a number</option>
              {GOAL_NUMBERS.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          <label className="field">
            Status
            <select value={d.status || 'Active'} onChange={(e) => set({ status: e.target.value })}>
              {GOAL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>
        <label className="field">
          Nickname
          <input data-initial-focus={d.studentId ? '' : undefined} value={d.nickname} placeholder="e.g. /k/ initial words" onChange={(e) => set({ nickname: e.target.value })} />
        </label>
        <label className="field">
          Full goal
          <textarea rows={4} value={d.fullGoal} onChange={(e) => set({ fullGoal: e.target.value })} />
          <span className="field-hint">Include the target, like “with 80% accuracy”, so progress can be tracked against it.</span>
        </label>
        <label className="field">
          Wording for session notes
          <input value={d.sessionWording} placeholder="e.g. producing /k/ and /g/ in the initial position of words" onChange={(e) => set({ sessionWording: e.target.value })} />
          <span className="field-hint">Notes read “{'{Name}'} worked on …”.</span>
        </label>
        <div className="drawer-field-pair">
          <label className="field">Start<input type="date" value={d.start} onChange={(e) => set({ start: e.target.value })} /></label>
          <label className="field">End<input type="date" value={d.end} onChange={(e) => set({ end: e.target.value })} /></label>
        </div>
        {!valid && <p className="field-hint">Choose a student and goal number, and give the goal a nickname or its full text.</p>}
        {progress && (
          <section className="goal-history" aria-labelledby="goal-history-title">
            <h3 id="goal-history-title">Scores so far</h3>
            {progress.points.length ? (
              <>
                <LineChart
                  points={progress.points}
                  from={d.start || progress.points[0].date}
                  to={todayISO}
                  target={progress.target}
                  height={150}
                  width={380}
                />
                <ul className="goal-history-list">
                  {recent.map((p, i) => (
                    <li key={`${p.date}-${i}`}>
                      <span>{fmtMD(p.date)}</span>
                      <strong>{p.score}</strong>
                      <span className="muted">{[p.level, p.support].filter(Boolean).join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">
                {progress.lastWorked ? `Last worked on ${fmtDate(progress.lastWorked)}, with no scores recorded.` : 'No sessions have worked on this goal yet.'}
              </p>
            )}
          </section>
        )}
      </div>
    </FormDrawer>
  );
}
