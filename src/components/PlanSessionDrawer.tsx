import { AlertTriangle, Check, Clock, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useDialogs } from './Dialog';
import { FormDrawer } from './FormDrawer';
import { StudentPicker } from './StudentPicker';
import { fmtDowMD, fmtMD, todayISO } from '../lib/dates';
import { activeStudents, listName } from '../lib/people';
import {
  conflictLines,
  DEFAULT_SCHOOL_DAY,
  fmtClock,
  fmtRange,
  fromTimeInput,
  planConflicts,
  planDays,
  recurringPlanWarnings,
  suggestSessionStarts,
  toTimeInput,
  WEEKDAY_LABEL,
  weekdayOf,
} from '../lib/schedule';
import { SETTING_OPTIONS, WEEKDAYS, type AppData, type PlannedSession } from '../lib/types';
import './PlanSessionDrawer.css';

const QUICK_MINUTES = [15, 20, 30, 45];
const REPEATS = [
  { value: 0, label: 'Does not repeat' },
  { value: 1, label: 'Every week' },
  { value: 2, label: 'Every 2 weeks' },
  { value: 3, label: 'Every 3 weeks' },
  { value: 4, label: 'Every 4 weeks' },
];

/** What a save would change, so undoing an edit by hand counts as unchanged. */
const meaning = (p: PlannedSession) =>
  JSON.stringify([
    [...p.studentIds].sort(), p.start, p.minutes, p.date, p.everyWeeks, p.everyWeeks > 0 ? planDays(p) : [], p.everyWeeks > 0 ? p.until : '', p.setting, p.notes,
  ]);

/**
 * Plan a session ahead (one date, or every N weeks on chosen weekdays).
 * Conflicts with the students' schedules or other plans are amber warnings; they never block saving.
 * Closing with changes asks first; an untouched plan just closes.
 * `data` should carry display names for categories (warnings read them).
 */
export function PlanSessionDrawer({ data, initial, isNew, onSwitchToEvent, onSave, onDelete, onCancel, occurrence }: {
  data: AppData;
  initial: PlannedSession;
  isNew: boolean;
  /** Optional quick switch to schedule a testing block or non-ARD meeting at the same slot. */
  onSwitchToEvent?: (kind: 'testing' | 'meeting', date: string, start: number) => void;
  onSave: (plan: PlannedSession) => void;
  onDelete?: () => void;
  onCancel: () => void;
  occurrence?: { label: string; onLog: () => void; onDetails?: () => void };
}) {
  const { confirm } = useDialogs();
  const [d, setD] = useState(initial);
  const set = (p: Partial<PlannedSession>) => setD((x) => ({ ...x, ...p }));
  const day = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;

  const byId = new Map(data.students.map((s) => [s.id, s]));
  const addable = activeStudents(data).filter((s) => !d.studentIds.includes(s.id));
  const days = planDays(d);
  const repeating = d.everyWeeks > 0;

  const warnings = useMemo(() => {
    if (!d.studentIds.length || d.minutes <= 0) return [];
    if (d.everyWeeks > 0) return recurringPlanWarnings(data, d, todayISO());
    const day = weekdayOf(d.date);
    return day ? conflictLines(data, planConflicts(data, d, day, d.date)) : [];
  }, [data, d]);

  const valid = d.studentIds.length > 0 && !!d.date && d.minutes > 0 && days.length > 0;
  const outsideSchoolHours =
    d.minutes > 0 && (d.start < day.start || d.start + d.minutes > day.end)
      ? `Outside school hours · ${fmtClock(day.start)}–${fmtClock(day.end)}.`
      : '';

  const suggestionResult = useMemo(() => suggestSessionStarts(data, d, { notBefore: new Date() }), [data, d]);

  const setRepeat = (everyWeeks: number) => {
    const first = weekdayOf(d.date);
    set({ everyWeeks, weekdays: everyWeeks > 0 && !d.weekdays.length && first ? [first] : d.weekdays });
  };

  const requestCancel = async () => {
    if (
      meaning(d) !== meaning(initial) &&
      !(await confirm({
        title: isNew ? 'Discard this plan?' : 'Discard unsaved changes?',
        message: isNew ? 'This session won’t be added to the schedule.' : 'Your changes to this planned session will be lost.',
        confirmLabel: isNew ? 'Discard plan' : 'Discard changes',
        cancelLabel: 'Keep editing',
        danger: true,
      }))
    )
      return;
    onCancel();
  };

  return (
    <FormDrawer
      title={isNew ? 'Plan session' : 'Edit planned session'}
      onCancel={() => void requestCancel()}
      onSubmit={() => onSave({ ...d, weekdays: repeating ? d.weekdays : [], until: repeating ? d.until : '' })}
      submit={{ label: isNew ? 'Plan session' : 'Save plan', disabled: !valid }}
      footerStart={onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete plan</button>}
    >
      <div className="drawer-fields">
        {isNew && onSwitchToEvent && (
          <div className="seg" role="group" aria-label="Calendar item type">
            <button type="button" className="on" aria-pressed="true">
              Therapy session
            </button>
            <button type="button" onClick={() => onSwitchToEvent('testing', d.date, d.start)}>
              Testing
            </button>
            <button type="button" onClick={() => onSwitchToEvent('meeting', d.date, d.start)}>
              Meeting / Event
            </button>
          </div>
        )}
        {occurrence && (
          <div className="field">
            <strong>{occurrence.label}{repeating && ' · Editing the series'}</strong>
            {meaning(d) !== meaning(initial) ? <span>Save or discard changes before logging.</span> : (
              <div className="swg-detail-actions">
                <button type="button" className="btn btn-small" onClick={occurrence.onLog}>Log session</button>
                {occurrence.onDetails && <button type="button" className="btn btn-quiet btn-small" onClick={occurrence.onDetails}>Details &amp; moves</button>}
              </div>
            )}
          </div>
        )}
        <div className="field ls-students">
          <label htmlFor="plan-student">Students</label>
          <StudentPicker
            id="plan-student"
            className="ls-student-pick"
            initialFocus={!d.studentIds.length}
            options={addable.map((s) => ({ value: s.id, label: listName(data, s) }))}
            placeholder={d.studentIds.length ? 'Add another student…' : 'Choose a student…'}
            onPick={(id) => set({ studentIds: [...d.studentIds, id] })}
          />
          {d.studentIds.length > 0 && (
            <ul className="ls-chips" aria-label="Students in this plan">
              {d.studentIds.map((id) => {
                const name = byId.get(id) ? listName(data, byId.get(id)!) : 'Unknown student';
                return (
                  <li key={id} className="ls-chip">
                    {name}
                    <button
                      type="button"
                      className="ls-chip-x"
                      aria-label={`Remove ${name}`}
                      title="Remove student"
                      onClick={() => set({ studentIds: d.studentIds.filter((x) => x !== id) })}
                    >
                      <X size={14} strokeWidth={2.4} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="drawer-field-pair">
          <label className="field">
            Start time
            <input
              type="time"
              step={60}
              data-initial-focus={d.studentIds.length ? '' : undefined}
              value={toTimeInput(d.start)}
              onChange={(e) => {
                const m = fromTimeInput(e.target.value);
                if (m !== null) set({ start: m });
              }}
            />
          </label>
          <label className="field">
            Length (minutes)
            <input
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={d.minutes || ''}
              onChange={(e) => set({ minutes: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
            />
          </label>
        </div>
        {outsideSchoolHours && <p className="field-hint tone-warning">{outsideSchoolHours}</p>}
        <div className="plan-quick" role="group" aria-label="Quick lengths">
          {QUICK_MINUTES.map((m) => (
            <button key={m} type="button" className="btn btn-small" aria-pressed={d.minutes === m} onClick={() => set({ minutes: m })}>
              {m} min
            </button>
          ))}
        </div>

        <div className="drawer-field-pair">
          <label className="field">
            Repeat
            <select value={d.everyWeeks} onChange={(e) => setRepeat(Number(e.target.value))}>
              {REPEATS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
          <label className="field">
            {repeating ? 'First date' : 'Date'}
            <input type="date" required value={d.date} onChange={(e) => set({ date: e.target.value })} />
          </label>
        </div>

        {repeating && (
          <div className="field">
            <span id="plan-days">On</span>
            <div className="plan-days" role="group" aria-labelledby="plan-days">
              {WEEKDAYS.map((wd) => {
                const on = d.weekdays.includes(wd);
                return (
                  <button
                    key={wd}
                    type="button"
                    className="btn btn-small"
                    aria-pressed={on}
                    onClick={() => set({ weekdays: on ? d.weekdays.filter((x) => x !== wd) : WEEKDAYS.filter((x) => x === wd || d.weekdays.includes(x)) })}
                  >
                    {WEEKDAY_LABEL[wd]}
                  </button>
                );
              })}
            </div>
            {!d.weekdays.length && <span className="field-hint">Leave blank to repeat on the same weekday as the first session.</span>}
          </div>
        )}
        {!days.length && d.date && <p className="field-hint">Choose a school day instead of a weekend.</p>}

        {repeating && (
          <label className="field">
            Ends
            <input type="date" min={d.date} value={d.until} onChange={(e) => set({ until: e.target.value })} />
            <span className="field-hint">Leave blank to repeat through the end of the school year.</span>
          </label>
        )}

        {d.studentIds.length > 0 && (
          <div className="plan-sug" data-area="plan_suggestions">
            <p className="plan-sug-head">
              <Clock size={14} strokeWidth={2.3} aria-hidden />
              Suggested start times
            </p>
            <p className="plan-sug-scope">{suggestionResult.scope}</p>
            {suggestionResult.blockedReason ? (
              <p className="plan-sug-note">{suggestionResult.blockedReason}</p>
            ) : suggestionResult.suggestions.length > 0 ? (
              <ul className="plan-sug-list" aria-label="Suggested open start times">
                {suggestionResult.suggestions.map((s) => {
                  const isCurrent = s.date === d.date && s.start === d.start;
                  const rangeLabel =
                    s.repeating && s.checkedDates.length > 1
                      ? `${s.checkedDates.length} dates (${fmtMD(s.checkedDates[0]!)}–${fmtMD(s.checkedDates[s.checkedDates.length - 1]!)})`
                      : s.repeating
                        ? `1 checked date (${fmtMD(s.checkedDates[0]!)})`
                        : 'Single occurrence';
                  return (
                    <li key={`${s.date}-${s.start}`}>
                      <button
                        type="button"
                        className={`plan-sug-btn${isCurrent ? ' is-current' : ''}`}
                        aria-pressed={isCurrent}
                        onClick={() => set({ date: s.date, start: s.start })}
                      >
                        <span className="plan-sug-when">
                          <span>{fmtDowMD(s.date)}</span>
                          <span>{fmtRange(s.start, s.minutes)}</span>
                        </span>
                        <span className="plan-sug-meta">
                          {isCurrent && <Check size={14} strokeWidth={2.5} aria-hidden />}
                          {s.warnings?.length ? <span className="tempo-warning">{s.warnings.join(' · ')}</span> : null}
                          <span>{isCurrent ? 'Selected' : rangeLabel}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="plan-sug-note">
                No fully open {d.minutes}-minute slot found in this window. Try a shorter length, a later date, or set a time manually.
              </p>
            )}
          </div>
        )}

        <label className="field">
          Setting
          <select value={d.setting} onChange={(e) => set({ setting: e.target.value })}>
            <option value="">Not set</option>
            {SETTING_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="field">
          Notes
          <textarea rows={3} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>

        {warnings.length > 0 && (
          <div className="plan-warn" role="status">
            <p className="plan-warn-title">
              <AlertTriangle size={16} strokeWidth={2.2} aria-hidden />
              {repeating ? 'Scheduling conflicts in the next 8 weeks. You can still save.' : 'This time has conflicts. You can still save.'}
            </p>
            <ul>
              {warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          </div>
        )}
      </div>
    </FormDrawer>
  );
}
