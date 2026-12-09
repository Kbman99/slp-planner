// Column builders shared by the IEP Meetings / Caseload Evals / Initial Evals tables.
import type { Column } from '../components/DataTable';
import { ProgressBar, type Opt } from '../components/cells';
import type { Caregiver } from './types';
import { checklistProgress } from './evals';

type WithChecklist<C> = { id: string; checklist: C; ready: boolean };

/** One check column per checklist item (in the given order) plus "I'm ready! 🎉", under a header band. */
export function checklistColumns<C extends object, T extends WithChecklist<C>>(
  group: string,
  items: [keyof C & string, string][],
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
    { key: 'ready', header: "I'm ready! 🎉", kind: 'check', group, width: 70 },
  ];
}

export function progressColumn<C extends object, T extends WithChecklist<C>>(header = 'Progress bar'): Column<T> {
  return {
    key: 'progress',
    header,
    kind: 'computed',
    width: 110,
    render: (r) => {
      const p = checklistProgress(r.checklist, r.ready);
      return <ProgressBar value={p.value} max={p.max} color="var(--green)" />;
    },
    sortValue: (r) => {
      const p = checklistProgress(r.checklist, r.ready);
      return p.value / p.max;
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
