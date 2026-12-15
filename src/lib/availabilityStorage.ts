// How availability rows are saved so older releases of the app can still open the planner.
//
// The app paints availability in 5-minute slots (108 a day). Releases before that read `slots` and `days` as 36
// 15-minute slots and would misplace anything longer (and could scramble a row when saving it), and the live
// database carries no version for them to refuse. So every saved row keeps the 15-minute grid in `slots`/`days`,
// exactly as older releases expect, and the 5-minute grid in `fine`, which they never read but keep when they edit
// a row (they spread the row). When a row is read back, each 15-minute block of `fine` is used only while it still
// agrees with the 15-minute grid; a block an older release changed is taken from the 15-minute grid instead.

import { blankSlots, FREE_SLOT, SCHEDULE_SLOTS, toFineRow } from './schedule';
import { WEEKDAYS, type AppData, type AvailabilityRow, type Weekday } from './types';

/** 15-minute slots in the grid older releases read. */
export const LEGACY_SLOTS = 36;
/** 5-minute slots in one 15-minute slot. */
const PER = 3;

type Layers = { slots: string[]; days: Partial<Record<Weekday, string[]>> };

/** An availability row as saved: the 15-minute grid in `slots`/`days`, the 5-minute grid in `fine`. */
export type StoredAvailabilityRow = Omit<AvailabilityRow, 'slots' | 'days'> & Layers & { fine?: Layers };

const isStringList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/**
 * One 15-minute value from three 5-minute ones, leaning busy so an older release never offers time that is partly taken:
 * any busy category wins (the one covering most of the block, the earliest on a tie); otherwise '' (follow the layer
 * below, which may be busy) wins over FREE_SLOT ("free on purpose"); a block that agrees keeps its value.
 */
function coarseValue(values: string[]): string {
  const busy = values.filter((v) => v && v !== FREE_SLOT);
  if (busy.length) {
    let best = busy[0];
    for (const v of busy) if (busy.filter((x) => x === v).length > busy.filter((x) => x === best).length) best = v;
    return best;
  }
  return values.every((v) => v === FREE_SLOT) ? FREE_SLOT : '';
}

/** A 5-minute layer (108 slots) as the 15-minute layer (36 slots) older releases read. */
export function coarseLayer(fine: string[]): string[] {
  return Array.from({ length: LEGACY_SLOTS }, (_, b) => coarseValue([0, 1, 2].map((k) => fine[b * PER + k] ?? '')));
}

/** A row as it is saved: both grids, so older releases read correct 15-minute times. */
export function toStoredRow(row: AvailabilityRow): StoredAvailabilityRow {
  const { fine: _old, ...rest } = row as AvailabilityRow & { fine?: unknown };
  const fineRow = toFineRow(rest as AvailabilityRow);
  const days: Partial<Record<Weekday, string[]>> = {};
  for (const [day, layer] of Object.entries(fineRow.days ?? {}) as [Weekday, string[] | undefined][])
    if (layer) days[day] = coarseLayer(layer);
  return { ...fineRow, slots: coarseLayer(fineRow.slots ?? []), days, fine: { slots: fineRow.slots ?? blankSlots(), days: fineRow.days ?? {} } };
}

/**
 * The 5-minute layer for one saved 15-minute layer: each 15-minute block keeps the 5-minute detail from `fine` while
 * that detail still comes out to the same 15-minute value, and otherwise (an older release painted it) is the
 * 15-minute value across all three 5-minute slots.
 */
function mergeLayer(legacy: string[], fine: string[] | undefined): string[] {
  const out = blankSlots();
  for (let b = 0; b < LEGACY_SLOTS; b++) {
    const want = legacy[b] ?? '';
    const detail = [0, 1, 2].map((k) => fine?.[b * PER + k] ?? '');
    const keep = fine !== undefined && coarseValue(detail) === want;
    for (let k = 0; k < PER; k++) out[b * PER + k] = keep ? detail[k] : want;
  }
  return out;
}

const validFine = (fine: unknown): fine is Layers => {
  if (!fine || typeof fine !== 'object') return false;
  const f = fine as Partial<Layers>;
  if (!isStringList(f.slots) || f.slots.length !== SCHEDULE_SLOTS) return false;
  if (f.days === undefined) return true;
  if (!f.days || typeof f.days !== 'object' || Array.isArray(f.days)) return false;
  return Object.entries(f.days).every(([d, l]) => WEEKDAYS.includes(d as Weekday) && (l === undefined || (isStringList(l) && l.length === SCHEDULE_SLOTS)));
};

/**
 * A saved row as the app uses it (5-minute slots, no `fine`). Rows saved by older releases (15-minute only) are
 * split into 5-minute slots; rows an older release edited keep 5-minute detail only where it still agrees.
 * The 15-minute grid decides which weekday layers exist, since older releases delete a weekday layer they clear.
 */
export function fromStoredRow(row: StoredAvailabilityRow | AvailabilityRow): AvailabilityRow {
  if (!row || typeof row !== 'object' || !('fine' in row)) return toFineRow(row as AvailabilityRow);
  const { fine, ...rest } = row as StoredAvailabilityRow;
  const legacyShaped = rest.slots?.length === LEGACY_SLOTS && Object.values(rest.days ?? {}).every((l) => !l || l.length === LEGACY_SLOTS);
  if (!validFine(fine) || !legacyShaped) return toFineRow(rest as AvailabilityRow);
  const days: Partial<Record<Weekday, string[]>> = {};
  for (const [day, layer] of Object.entries(rest.days ?? {}) as [Weekday, string[] | undefined][])
    if (layer) days[day] = mergeLayer(layer, fine.days?.[day]);
  return { ...rest, slots: mergeLayer(rest.slots, fine.slots), days };
}

/** True when a saved row isn't in the shape toStoredRow() writes, or holds 5-minute detail an older release overrode. */
export function storedRowNeedsRewrite(row: unknown): boolean {
  if (!row || typeof row !== 'object' || !('days' in row)) return false; // sheet-shaped rows: normalizeData migrates them
  const r = row as StoredAvailabilityRow;
  if (!('fine' in r)) return r.slots?.length !== LEGACY_SLOTS || Object.values(r.days ?? {}).some((l) => l && l.length !== LEGACY_SLOTS);
  const back = toStoredRow(fromStoredRow(r));
  return JSON.stringify(back.fine) !== JSON.stringify(r.fine) || JSON.stringify(back.slots) !== JSON.stringify(r.slots) || JSON.stringify(back.days) !== JSON.stringify(r.days);
}

/** The planner as it is saved (database, backups, exported files): availability rows carry both grids. */
export function toStoredData<T extends Pick<AppData, 'availability'>>(d: T): T {
  return { ...d, availability: (d.availability ?? []).map(toStoredRow) as unknown as AvailabilityRow[] };
}
