import type { Column } from './DataTable';
import { todayISO } from '../lib/dates';

/**
 * "One truth" for the dated checklist items shared across eval forms, tables, and the
 * Snapshot paperwork card: the consent and report dates drive their ticks, and ticking
 * either item stamps today (keeping a date already set). Deadlines, ESY and the rest of
 * each surface's rules stay where they live.
 */
type DatedChecklist = { consent: boolean; report: boolean };
type DatedEval<C extends DatedChecklist> = { consentDate: string; reportDate?: string; checklist: C };
type ChecklistPatch<C extends DatedChecklist> = { checklist: C; consentDate?: string; reportDate?: string };

const DATE_FIELD = { consent: 'consentDate', report: 'reportDate' } as const;
type DatedItem = keyof typeof DATE_FIELD;

/** Patch that sets the consent or report date and ticks or clears its checklist item to match. */
export function datedItemPatch<C extends DatedChecklist>(ev: DatedEval<C>, item: DatedItem, date: string): ChecklistPatch<C> {
  return { [DATE_FIELD[item]]: date, checklist: { ...ev.checklist, [item]: Boolean(date) } };
}

/** Patch for ticking any checklist item; consent and report go through their dates. */
export function tickPatch<C extends DatedChecklist>(
  ev: DatedEval<C>,
  key: keyof C,
  on: boolean,
  today = todayISO(),
): ChecklistPatch<C> {
  if (key === 'consent') return datedItemPatch(ev, 'consent', on ? ev.consentDate || today : '');
  if (key === 'report') return datedItemPatch(ev, 'report', on ? ev.reportDate || today : '');
  return { checklist: { ...ev.checklist, [key]: on } };
}

const DATED_COLUMN_ITEM: Partial<Record<string, DatedItem>> = {
  cl_consent: 'consent',
  cl_report: 'report',
};

/** Wire dated checklist columns (consent, report) through `tickPatch` so table edits stay in sync with dates. */
export function syncEvalChecklistColumns<C extends DatedChecklist, T extends DatedEval<C>>(
  columns: Column<T>[],
  today?: string,
): Column<T>[] {
  return columns.map((c) => {
    const item = DATED_COLUMN_ITEM[c.key];
    if (!item) return c;
    return {
      ...c,
      set: ((v: boolean, r: T) => tickPatch(r, item, v, today) as Partial<T>) as Column<T>['set'],
    };
  });
}
