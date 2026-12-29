import { Plus, Trash2 } from 'lucide-react';
import { AppointmentTimeFields, appointmentTimeError } from './AppointmentTimeFields';
import { uid } from '../lib/defaults';
import { finalizeAppointmentTime } from '../lib/timedCommitments';
import type { EvalAssessment, Settings } from '../lib/types';

/** First time-validation error among additional testing dates, or '' when all are valid. */
export function additionalAssessmentsError(list: readonly EvalAssessment[] | undefined): string {
  for (const item of list ?? []) {
    if (!item.date) continue;
    const err = appointmentTimeError(item);
    if (err) return err;
  }
  return '';
}

/** Drop blank rows and normalize optional start/duration pairs before saving an eval. */
export function finalizeAdditionalAssessments(list: readonly EvalAssessment[] | undefined): EvalAssessment[] | undefined {
  const cleaned = (list ?? [])
    .filter((a) => Boolean(a.date))
    .map((a) => finalizeAppointmentTime(a, a.date));
  return cleaned.length ? cleaned : undefined;
}

/** Extra testing dates & optional times for evaluations where a student is pulled more than once. */
export function AdditionalTestingDates({
  value,
  schoolDay,
  onChange,
}: {
  value: EvalAssessment[] | undefined;
  schoolDay: Settings['schoolDay'];
  onChange: (next: EvalAssessment[] | undefined) => void;
}) {
  const list = value ?? [];
  const add = () => onChange([...list, { id: uid(), date: '' }]);
  const update = (idx: number, patch: Partial<EvalAssessment>) =>
    onChange(list.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  const remove = (idx: number) => {
    const next = list.filter((_, i) => i !== idx);
    onChange(next.length ? next : undefined);
  };

  return (
    <div className="eval-extra-testing">
      {list.map((item, idx) => (
        <div key={item.id ?? idx} className="eval-extra-testing-row">
          <div className="eval-extra-testing-head">
            <label className="field">
              Additional testing date {idx + 2}
              <input
                type="date"
                value={item.date}
                onChange={(e) => update(idx, { date: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove additional testing date ${idx + 2}`}
              title="Remove testing date"
              onClick={() => remove(idx)}
            >
              <Trash2 size={15} strokeWidth={2.2} aria-hidden />
            </button>
          </div>
          <AppointmentTimeFields
            what={`Testing ${idx + 2}`}
            date={item.date}
            dateLabel={`Additional testing date ${idx + 2}`}
            value={item}
            schoolDay={schoolDay}
            onChange={(time) => update(idx, time)}
          />
        </div>
      ))}
      <button type="button" className="link-btn eval-add-testing-btn" onClick={add}>
        <Plus size={14} strokeWidth={2.4} aria-hidden /> Add another testing date
      </button>
    </div>
  );
}
