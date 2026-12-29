import { useMemo, useState } from 'react';
import { FormDrawer } from './FormDrawer';
import { useDiscardGuard } from './discardGuard';
import { personOptions } from '../lib/people';
import { DEFAULT_SCHOOL_DAY, fmtClock, fromTimeInput, toTimeInput } from '../lib/schedule';
import type { AppData, CustomCalendarEvent, CustomCalendarEventKind } from '../lib/types';

const KINDS: { value: CustomCalendarEventKind; label: string; placeholder: string }[] = [
  { value: 'testing', label: 'Testing / Eval', placeholder: 'e.g. Initial speech testing, CELF-5' },
  { value: 'meeting', label: 'Meeting (non-ARD)', placeholder: 'e.g. Staff meeting, CST, team consult' },
  { value: 'other', label: 'Other block', placeholder: 'e.g. Report writing, classroom observation' },
];
const QUICK_MINUTES = [15, 30, 45, 60];

/** Add or edit a calendar testing block, non-ARD meeting, or general block (no student required). */
export function CustomEventDrawer({
  data,
  initial,
  isNew,
  onSwitchToSession,
  onSave,
  onDelete,
  onCancel,
}: {
  data: AppData;
  initial: CustomCalendarEvent;
  isNew: boolean;
  /** Optional quick switch back to PlanSessionDrawer when opened from an empty calendar slot. */
  onSwitchToSession?: (date: string, start: number) => void;
  onSave: (event: CustomCalendarEvent) => void;
  onDelete?: () => void;
  onCancel: () => void;
}) {
  const [ev, setEv] = useState<CustomCalendarEvent>(initial);
  const set = (patch: Partial<CustomCalendarEvent>) => setEv((x) => ({ ...x, ...patch }));
  const day = data.settings.schoolDay ?? DEFAULT_SCHOOL_DAY;
  const people = useMemo(() => personOptions(data), [data]);
  const kindMeta = KINDS.find((k) => k.value === ev.kind) ?? KINDS[1]!;

  const dirty = JSON.stringify(ev) !== JSON.stringify(initial);
  const requestCancel = useDiscardGuard(dirty, onCancel, 'event');
  const valid = Boolean(
    ev.date &&
    ev.durationMinutes > 0 &&
    ev.startMinute >= 0 &&
    ev.startMinute + ev.durationMinutes <= 1440 &&
    (ev.title.trim() || ev.personId),
  );
  const outsideSchoolHours =
    ev.durationMinutes > 0 && (ev.startMinute < day.start || ev.startMinute + ev.durationMinutes > day.end)
      ? `Outside school hours · ${fmtClock(day.start)}–${fmtClock(day.end)}.`
      : '';

  const save = () => {
    const title = ev.title.trim() || (ev.kind === 'testing' ? 'Testing' : ev.kind === 'meeting' ? 'Meeting' : 'Calendar block');
    const out: CustomCalendarEvent = { ...ev, title };
    if (!out.personId) delete out.personId;
    onSave(out);
  };

  return (
    <FormDrawer
      title={isNew ? 'Add to calendar' : 'Edit calendar event'}
      onCancel={requestCancel}
      onSubmit={save}
      submit={{ label: isNew ? 'Add to calendar' : 'Save event', disabled: !valid }}
      footerStart={onDelete && <button type="button" className="btn btn-danger" onClick={onDelete}>Delete event</button>}
    >
      <div className="drawer-fields">
        {isNew && onSwitchToSession && (
          <div className="seg" role="group" aria-label="Calendar item type">
            <button type="button" onClick={() => onSwitchToSession(ev.date, ev.startMinute)}>
              Therapy session
            </button>
            <button type="button" className={ev.kind === 'testing' ? 'on' : ''} aria-pressed={ev.kind === 'testing'} onClick={() => set({ kind: 'testing' })}>
              Testing
            </button>
            <button type="button" className={ev.kind !== 'testing' ? 'on' : ''} aria-pressed={ev.kind !== 'testing'} onClick={() => set({ kind: 'meeting' })}>
              Meeting / Event
            </button>
          </div>
        )}
        {(!isNew || !onSwitchToSession) && (
          <div className="seg" role="group" aria-label="Event category">
            {KINDS.map((k) => (
              <button key={k.value} type="button" className={ev.kind === k.value ? 'on' : ''} aria-pressed={ev.kind === k.value} onClick={() => set({ kind: k.value })}>
                {k.label}
              </button>
            ))}
          </div>
        )}

        <label className="field">
          Title
          <input
            data-initial-focus=""
            value={ev.title}
            placeholder={kindMeta.placeholder}
            onChange={(e) => set({ title: e.target.value })}
          />
        </label>

        <label className="field">
          Student or initial eval (optional)
          <select value={ev.personId ?? ''} onChange={(e) => set({ personId: e.target.value || undefined })}>
            <option value="">None (not tied to a student)</option>
            {people.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
          <span className="field-hint">Includes both caseload students and initial evaluations not yet on caseload.</span>
        </label>

        <label className="field">
          Date
          <input type="date" required value={ev.date} onChange={(e) => set({ date: e.target.value })} />
        </label>

        <div className="drawer-field-pair">
          <label className="field">
            Start time
            <input
              type="time"
              step={60}
              value={toTimeInput(ev.startMinute)}
              onChange={(e) => {
                const m = fromTimeInput(e.target.value);
                if (m !== null) set({ startMinute: m });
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
              value={ev.durationMinutes || ''}
              onChange={(e) => set({ durationMinutes: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
            />
          </label>
        </div>
        {outsideSchoolHours && <p className="field-hint tone-warning">{outsideSchoolHours}</p>}
        <div className="plan-quick" role="group" aria-label="Quick lengths">
          {QUICK_MINUTES.map((m) => (
            <button key={m} type="button" className="btn btn-small" aria-pressed={ev.durationMinutes === m} onClick={() => set({ durationMinutes: m })}>
              {m} min
            </button>
          ))}
        </div>

        <label className="field">
          Notes
          <textarea rows={3} value={ev.notes} onChange={(e) => set({ notes: e.target.value })} />
        </label>
      </div>
    </FormDrawer>
  );
}
