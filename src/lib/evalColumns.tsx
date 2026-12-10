// Column builders shared by the IEP Meetings / Caseload Evals / Initial Evals tables.
import type { Column } from '../components/DataTable';
import { ProgressBar, type Opt } from '../components/cells';
import type { Caregiver } from './types';
import { checklistProgress } from './evals';

type WithChecklist<C> = { id: string; checklist: C; ready: boolean };

/**
 * One check column per checklist item (in the given order) under a header band, then the "ready"
 * flag as its own column (it is a separate judgement, never progress).
 */
export function checklistColumns<C extends object, T extends WithChecklist<C>>(
  group: string,
  items: [keyof C & string, string][],
  readyLabel = 'Ready',
): Column<T>[] {
  return [
    ...items.map(
      ([k, header]): Column<T> => ({
        key: `cl_${k}`,
        header,
        kind: 'check',
        group,
        width: 70,
        get: (r) => r.checklist[k],
        set: (v: boolean, r) => ({ checklist: { ...r.checklist, [k]: v } }) as Partial<T>,
      }),
    ),
    { key: 'ready', header: readyLabel, kind: 'check', width: 90 },
  ];
}

/** Checklist progress: "6 of 9" beside a bar (accent while under way, green when complete). */
export function progressColumn<C extends object, T extends WithChecklist<C>>(
  header = 'Progress',
  measure: (row: T) => { value: number; max: number } = (r) => checklistProgress(r.checklist),
): Column<T> {
  return {
    key: 'progress',
    header,
    kind: 'computed',
    width: 160,
    render: (r) => {
      const p = measure(r);
      return (
        <span className="progress-cell">
          <span className="progress-count">
            <b>{p.value}</b> of {p.max}
          </span>
          <ProgressBar value={p.value} max={p.max} label={header} />
        </span>
      );
    },
    sortValue: (r) => {
      const p = measure(r);
      return p.max > 0 ? p.value / p.max : 0;
    },
  };
}

/** Name / phone / email columns for caregiver1 or caregiver2. */
export function caregiverColumns<T extends { id: string; caregiver1: Caregiver; caregiver2: Caregiver }>(
  which: 'caregiver1' | 'caregiver2',
  n: 1 | 2,
): Column<T>[] {
  const field = (f: keyof Caregiver, header: string, kind: 'text' | 'phone' | 'email', width: number): Column<T> => ({
    key: `${which}_${f}`,
    header,
    kind,
    width,
    get: (r) => r[which][f],
    set: (v: string, r) => ({ [which]: { ...r[which], [f]: v } }) as Partial<T>,
  });
  return [
    field('name', `Caregiver name (${n})`, 'text', 140),
    field('phone', `Caregiver phone (${n})`, 'phone', 120),
    field('email', `Caregiver email (${n})`, 'email', 180),
  ];
}

/** Options for a person select, keeping a value that left the list (e.g. an eval added to caseload) readable. */
export function withCurrent(opts: Opt[], value: string, label: (id: string) => string): Opt[] {
  return !value || opts.some((o) => o.value === value) ? opts : [{ value, label: label(value) || value }, ...opts];
}
