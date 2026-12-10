// Pure painting rules for Availability rows: brush resolution and immutable layer edits.

import { blankSlots, FREE_SLOT, hasPaint } from './schedule';
import type { AppData, AvailabilityRow, Weekday } from './types';

export { hasPaint };

/** The reset brush id: clear the active layer and follow the layer below. */
export const RESET_BRUSH = 'reset';

export type AvailabilityDay = Weekday | 'all';

/** Who a stroke writes to: a grade row, or a student's exception row (its id made up front when it doesn't exist yet). */
export type PaintTarget = { kind: 'grade'; rowId: string } | { kind: 'student'; rowId: string; studentId: string };

/** Write `value` into slots [from, to] of the target's layer for `day`. Returns `d` itself when nothing changes. */
export function applyPaint(
  d: AppData,
  target: PaintTarget,
  from: number,
  to: number,
  value: string,
  day: AvailabilityDay,
): AppData {
  const existing = d.availability.find((r) => r.id === target.rowId);
  if (!existing && (target.kind !== 'student' || value === '')) return d;
  const row: AvailabilityRow = existing ?? {
    id: target.rowId,
    kind: 'student',
    grade: '',
    studentId: target.kind === 'student' ? target.studentId : '',
    slots: blankSlots(),
    days: {},
  };
  const layer = (day === 'all' ? row.slots : row.days[day]) ?? blankSlots();
  const next = blankSlots().map((_, i) => layer[i] ?? '');
  let changed = false;
  for (let i = from; i <= to; i++) {
    if (next[i] === value) continue;
    next[i] = value;
    changed = true;
  }
  if (!changed) return d;
  let updated: AvailabilityRow;
  if (day === 'all') updated = { ...row, slots: next };
  else {
    const days = { ...row.days };
    if (next.some(Boolean)) days[day] = next;
    else delete days[day];
    updated = { ...row, days };
  }
  if (!existing) return { ...d, availability: [...d.availability, updated] };
  // A student back to following their grade everywhere keeps no exception row.
  if (updated.kind === 'student' && updated.studentId && !hasPaint(updated))
    return { ...d, availability: d.availability.filter((r) => r !== existing) };
  return { ...d, availability: d.availability.map((r) => (r === existing ? updated : r)) };
}

/** What the active brush writes on a row: Free is '' on a grade's every-day layer (the bottom), else "free on purpose". */
export function brushValue(brush: string, kind: AvailabilityRow['kind'], day: AvailabilityDay): string {
  if (brush === RESET_BRUSH) return '';
  if (brush === FREE_SLOT) return kind === 'grade' && day === 'all' ? '' : FREE_SLOT;
  return brush;
}
