import { todayISO } from '../lib/dates';

/**
 * "One truth" for the dated checklist items both eval drawers share: the consent and report
 * dates drive their ticks, and ticking either item stamps today (keeping a date already set).
 * Deadlines, ESY and the rest of each form's rules stay in the form.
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
export function tickPatch<C extends DatedChecklist>(ev: DatedEval<C>, key: keyof C, on: boolean): ChecklistPatch<C> {
  if (key === 'consent') return datedItemPatch(ev, 'consent', on ? ev.consentDate || todayISO() : '');
  if (key === 'report') return datedItemPatch(ev, 'report', on ? ev.reportDate || todayISO() : '');
  return { checklist: { ...ev.checklist, [key]: on } };
}
