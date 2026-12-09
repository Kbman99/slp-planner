import { useRef, useState } from 'react';
import { GOAL_NUMBERS, GOAL_STATUSES, type Goal } from '../lib/types';
import { useTask, type CancelStage } from '../lib/telemetry';
import { SaveGate } from './SaveGate';

/** Inline add/edit form for one IEP goal. Changes apply on Save. */
export function GoalForm({
  goal,
  isNew,
  onSave,
  onCancel,
  onDelete,
  source = 'student',
}: {
  goal: Goal;
  isNew: boolean;
  onSave: (g: Goal) => void;
  onCancel: () => void;
  onDelete?: () => void;
  /** Where the form was opened, for the add_goal task telemetry. */
  source?: string;
}) {
  const [d, setD] = useState<Goal>(goal);
  const set = (p: Partial<Goal>) => setD((x) => ({ ...x, ...p }));
  const valid = Boolean(d.goal && (d.nickname.trim() || d.fullGoal.trim()));
  const stage = useRef<CancelStage>('empty');
  stage.current = d.nickname.trim() || d.fullGoal.trim() ? 'partial' : 'empty';
  useTask(isNew ? 'add_goal' : null, source, stage);

  return (
    <form
      className="gf"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave(d);
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <div className="gf-row">
        <label className="field">
          Goal
          <select value={d.goal} onChange={(e) => set({ goal: e.target.value })}>
            <option value="" />
            {GOAL_NUMBERS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </label>
        <label className="field gf-grow">
          Nickname
          <input autoFocus value={d.nickname} placeholder="e.g. /k/ initial words" onChange={(e) => set({ nickname: e.target.value })} />
        </label>
        <label className="field">
          Start
          <input type="date" value={d.start} onChange={(e) => set({ start: e.target.value })} />
        </label>
        <label className="field">
          End
          <input type="date" value={d.end} onChange={(e) => set({ end: e.target.value })} />
        </label>
        <label className="field">
          Status
          <select value={d.status} onChange={(e) => set({ status: e.target.value })}>
            {GOAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        Full goal <span className="gf-tip">include the criterion, e.g. “with 80% accuracy”, so progress can be checked</span>
        <textarea rows={2} value={d.fullGoal} onChange={(e) => set({ fullGoal: e.target.value })} />
      </label>
      <label className="field">
        Wording for session notes <span className="gf-tip">“{'{Name}'} worked on …”</span>
        <input
          value={d.sessionWording}
          placeholder="e.g. producing /k/ and /g/ in the initial position of words"
          onChange={(e) => set({ sessionWording: e.target.value })}
        />
      </label>
      <div className="gf-actions">
        {onDelete && !isNew && (
          <button type="button" className="btn btn-danger" onClick={onDelete}>
            Delete goal
          </button>
        )}
        <span className="spacer" />
        {!valid && <span className="muted">Pick a goal number and give it a nickname.</span>}
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <SaveGate form="goal" missing={!d.goal ? 'goal_number' : !valid ? 'goal_text' : null}>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            {isNew ? 'Add goal' : 'Save goal'}
          </button>
        </SaveGate>
      </div>
    </form>
  );
}
