import { useId } from 'react';
import { fmtClock, fromTimeInput, toTimeInput } from '../lib/schedule';
import { appointmentTimeProblem, DEFAULT_APPOINTMENT_MINUTES } from '../lib/timedCommitments';

/** The optional start time and length a meeting or assessment form edits; both blank means "Time unset". */
export interface AppointmentTimeValue {
  startMinute?: number;
  durationMinutes?: number;
}

/** Form check for the pair as typed; '' when it can be saved (blank is fine). */
export function appointmentTimeError(value: AppointmentTimeValue): string {
  return appointmentTimeProblem(value.startMinute ?? null, value.durationMinutes ?? null);
}

/**
 * Optional local start time + length for a dated meeting or assessment, in the drawer's usual field pair.
 * Entering a start fills a default length (editable); clearing the start clears both, leaving the record untimed.
 * Disabled until the record has a date, since a time only means something on a day.
 */
export function AppointmentTimeFields({ what, date, dateLabel, value, schoolDay, onChange }: {
  /** "Meeting" or "Testing": names both fields. */
  what: string;
  /** The record's date for this time; '' disables the fields. */
  date: string;
  /** Name of the date field, for the hint shown while it is blank. */
  dateLabel: string;
  value: AppointmentTimeValue;
  /** Configured school hours, for a gentle out-of-hours note. */
  schoolDay?: { start: number; end: number };
  onChange: (next: { startMinute: number | undefined; durationMinutes: number | undefined }) => void;
}) {
  const hintId = useId();
  const start = value.startMinute;
  const minutes = value.durationMinutes;
  const error = date ? appointmentTimeError(value) : '';
  const outside =
    !error && date && schoolDay && start !== undefined && minutes !== undefined && (start < schoolDay.start || start + minutes > schoolDay.end)
      ? `Outside school hours (${fmtClock(schoolDay.start)}–${fmtClock(schoolDay.end)}).`
      : '';
  const hint = !date
    ? `Add the ${dateLabel.toLowerCase()} to set a time.`
    : error || outside || (start === undefined ? 'Optional. Leave blank to show it as “Time unset” on the calendar.' : '');
  const tone = error ? ' tone-danger' : outside ? ' tone-warning' : '';

  return (
    <>
      <div className="drawer-field-pair">
        <label className="field">
          {what} start (optional)
          <input
            type="time"
            step={60}
            disabled={!date}
            value={start !== undefined ? toTimeInput(start) : ''}
            aria-describedby={hint ? hintId : undefined}
            onChange={(e) => {
              const m = fromTimeInput(e.target.value);
              if (m === null) onChange({ startMinute: undefined, durationMinutes: undefined });
              else onChange({ startMinute: m, durationMinutes: minutes ?? DEFAULT_APPOINTMENT_MINUTES });
            }}
          />
        </label>
        <label className="field">
          Length (minutes)
          <input
            type="number"
            min={5}
            step={5}
            inputMode="numeric"
            disabled={!date || start === undefined}
            value={minutes ?? ''}
            aria-invalid={error ? true : undefined}
            aria-describedby={hint ? hintId : undefined}
            onChange={(e) => {
              const raw = e.target.value.trim();
              const n = Number(raw);
              onChange({ startMinute: start, durationMinutes: raw === '' || !Number.isFinite(n) ? undefined : n });
            }}
          />
        </label>
      </div>
      {hint && (
        <p id={hintId} className={`field-hint${tone}`}>
          {hint}
        </p>
      )}
    </>
  );
}
