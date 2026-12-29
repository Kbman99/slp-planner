import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useDiscardGuard } from './discardGuard';
import { FormDrawer } from './FormDrawer';
import { LineChart } from './charts';
import { uid } from '../lib/defaults';
import { fmtDate, fmtMD } from '../lib/dates';
import { goalProgress, isArticulationGoal } from '../lib/goalProgress';
import { personName, studentOptions } from '../lib/people';
import { RULES_2027 } from '../lib/texasRules';
import { useTask, type CancelStage } from '../lib/telemetry';
import { GOAL_NUMBERS, GOAL_STATUSES, type AppData, type Goal, type GoalObjective } from '../lib/types';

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
  const [d, setD] = useState<Goal>(() => ({ ...initial, notes: initial.notes ?? '', objectives: initial.objectives ?? [] }));
  const set = (p: Partial<Goal>) => setD((x) => ({ ...x, ...p }));
  const objectives = d.objectives ?? [];
  /** Objectives in IEPs from July 1, 2027 need all four parts. */
  const fourParts = todayISO >= RULES_2027 || d.start >= RULES_2027;
  const timeframes = objectives.map((o) => (o.timeframe ?? '').trim().toLowerCase()).filter(Boolean);
  const sameTimeframe = fourParts && new Set(timeframes).size < timeframes.length;
  const updateObjective = (id: string, patchObj: Partial<GoalObjective>) =>
    set({ objectives: objectives.map((o) => (o.id === id ? { ...o, ...patchObj } : o)) });
  const addObjective = () =>
    set({ objectives: [...objectives, { id: uid(), text: '', notes: '', status: 'Active', createdAt: todayISO }] });
  const removeObjective = (id: string) =>
    set({ objectives: objectives.filter((o) => o.id !== id) });
  const dirty =
    JSON.stringify(d) !== JSON.stringify({ ...initial, notes: initial.notes ?? '', objectives: initial.objectives ?? [] });
  const valid = Boolean(d.studentId && d.goal && (d.nickname.trim() || d.fullGoal.trim()));
  const requestCancel = useDiscardGuard(dirty, onCancel, 'goal');
  const stage = useRef<CancelStage>('empty');
  stage.current = d.nickname.trim() || d.fullGoal.trim() ? 'partial' : 'empty';
  useTask(isNew ? 'add_goal' : null, 'goals', stage);

  const students = studentOptions(data);
  if (d.studentId && !students.some((o) => o.value === d.studentId))
    students.push({ value: d.studentId, label: personName(data, d.studentId) || 'Unknown student', kind: 'student' });
  const studentRec = data.students.find((s) => s.id === d.studentId);
  const articulationOn = isArticulationGoal(d, studentRec);
  const progress = isNew ? null : goalProgress(d, data.sessionLogs, todayISO);
  const recent = progress ? progress.points.slice(-5).reverse() : [];

  return (
    <FormDrawer
      wide
      submitShortcut
      title={isNew ? 'Add goal' : 'Edit goal'}
      onCancel={requestCancel}
      onSubmit={() => onSave(d)}
      submit={{ label: isNew ? 'Add goal' : 'Save goal', disabled: !valid }}
      footerStart={
        !isNew && (
          <div className="goal-drawer-footer-actions">
            {d.status === 'Discontinued' ? (
              <button type="button" className="btn btn-quiet" onClick={() => onSave({ ...d, status: 'Active' })}>
                Restore to Active
              </button>
            ) : (
              <button type="button" className="btn btn-quiet" onClick={() => onSave({ ...d, status: 'Discontinued' })}>
                Discontinue goal
              </button>
            )}
            {onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete goal</button>}
          </div>
        )
      }
    >
      <div className="drawer-fields goal-fields">
        <div className="goal-basics">
          <label className="field">
            Student
            <select required data-initial-focus={!d.studentId ? '' : undefined} value={d.studentId} onChange={(e) => set({ studentId: e.target.value })}>
              <option value="">Choose a student</option>
              {students.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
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
        <label className="ie-ready">
          <input
            type="checkbox"
            checked={articulationOn}
            onChange={(e) => set({ isArticulation: e.target.checked })}
          />
          Articulation goal (show sound position in sessions)
        </label>
        <label className="field">
          Full goal
          <textarea className="goal-full-text" rows={5} value={d.fullGoal} onChange={(e) => set({ fullGoal: e.target.value })} />
          <span className="field-hint">
            Include the timeframe, condition, behavior and criterion. Scores are compared with the criterion, such as 80% accuracy.
          </span>
        </label>
        <label className="field">
          Goal notes
          <textarea
            rows={2}
            placeholder="General notes for this goal (separate from objective notes)…"
            value={d.notes ?? ''}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </label>
        <section className="goal-objectives" aria-label="Objectives">
          <div className="goal-objectives-head">
            <h3>Objectives ({objectives.length})</h3>
            <button type="button" className="btn btn-small" onClick={addObjective}>
              <Plus size={14} strokeWidth={2.4} aria-hidden /> Add objective
            </button>
          </div>
          {objectives.length === 0 ? (
            <p className="field-hint">
              Add smaller targets with separate notes, such as initial /s/ and medial /s/.
            </p>
          ) : (
            <ul className="goal-obj-list">
              {objectives.map((obj, idx) => (
                <li key={obj.id} className="goal-obj-item">
                  <div className="goal-obj-top">
                    <span className="goal-obj-num">Obj {idx + 1}</span>
                    <select
                      aria-label={`Objective ${idx + 1} status`}
                      value={obj.status || 'Active'}
                      onChange={(e) => updateObjective(obj.id, { status: e.target.value })}
                    >
                      {GOAL_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove objective ${idx + 1}`}
                      title="Remove objective"
                      onClick={() => removeObjective(obj.id)}
                    >
                      <Trash2 size={15} strokeWidth={2.2} aria-hidden />
                    </button>
                  </div>
                  {/* Grows to show the whole target, but stays one line of text: Enter saves, like the other short fields. */}
                  <textarea
                    rows={1}
                    aria-label={`Objective ${idx + 1} target`}
                    placeholder="Objective target (e.g. /s/ in initial words)"
                    value={obj.text}
                    onChange={(e) => updateObjective(obj.id, { text: e.target.value.replace(/\s*\n\s*/g, ' ') })}
                    onKeyDown={(e) => {
                      // Ctrl+Enter is the drawer's own.
                      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }}
                  />
                  {(fourParts || obj.timeframe) && (
                    <input
                      type="text"
                      aria-label={`Objective ${idx + 1} timeframe`}
                      placeholder="Timeframe (e.g. by the end of Q2)"
                      value={obj.timeframe ?? ''}
                      onChange={(e) => updateObjective(obj.id, { timeframe: e.target.value })}
                    />
                  )}
                  <textarea
                    rows={2}
                    aria-label={`Objective ${idx + 1} notes`}
                    placeholder="Notes for this objective…"
                    value={obj.notes}
                    onChange={(e) => updateObjective(obj.id, { notes: e.target.value })}
                  />
                  {obj.createdAt && <span className="field-hint">Added {fmtDate(obj.createdAt)}</span>}
                </li>
              ))}
            </ul>
          )}
          {objectives.length === 1 && (
            <p className="field-hint tone-warning">Add a second objective. Texas calls for at least two when you use objectives.</p>
          )}
          {fourParts && objectives.length > 0 && (
            <p className="field-hint">
              For IEPs starting July 1, 2027 or later, give each objective a timeframe, condition, behavior and criterion. Objectives must
              differ in more than timing.
            </p>
          )}
          {sameTimeframe && <p className="field-hint tone-warning">Give each objective a different timeframe.</p>}
          {objectives.length > 0 && (
            <p className="field-hint">Use the goal’s own criterion to determine mastery.</p>
          )}
        </section>
        <label className="field">
          Wording for session notes
          <input value={d.sessionWording} placeholder="e.g. producing /k/ and /g/ in the initial position of words" onChange={(e) => set({ sessionWording: e.target.value })} />
          <span className="field-hint">Notes read “{'{Name}'} worked on …”.</span>
        </label>
        <div className="drawer-field-pair">
          <label className="field">Start<input type="date" value={d.start} onChange={(e) => set({ start: e.target.value })} /></label>
          <label className="field">End<input type="date" value={d.end} onChange={(e) => set({ end: e.target.value })} /></label>
        </div>
        {!isNew && d.createdAt && <p className="field-hint">Goal added {fmtDate(d.createdAt)}</p>}
        {!valid && <p className="field-hint">Choose a student and goal number. Enter a nickname or the full goal.</p>}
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
                {progress.lastWorked ? `Last worked on ${fmtDate(progress.lastWorked)}, with no scores recorded.` : 'No sessions recorded for this goal yet.'}
              </p>
            )}
          </section>
        )}
      </div>
    </FormDrawer>
  );
}
