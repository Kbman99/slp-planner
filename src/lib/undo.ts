import type { AppData, CollectionKey } from './types';

type Row = { id: string };

/** "Deleted Julie Smith's session", or "Deleted session" when there's no name. */
export const deletedLabel = (what: string, name?: string) => `Deleted ${name ? `${name}'s ` : ''}${what}`;

/**
 * Reverse the change `before → after` on top of `current`, leaving anything edited since untouched.
 * Records are immutable, so "still the `after` version" is a reference check.
 * - records removed by the change come back (next to their old neighbours) unless already present;
 * - records changed by the change go back to `before` if nobody has edited them since;
 * - records added by the change are removed if nobody has edited them since.
 */
export function applyUndo(
  current: AppData,
  before: AppData,
  after: AppData,
  collections: readonly CollectionKey[],
): AppData {
  let out = current;
  const set = <K extends keyof AppData>(key: K, value: AppData[K]) => {
    if (out === current) out = { ...current };
    out[key] = value;
  };

  for (const c of collections) {
    const b = before[c] as Row[];
    const a = after[c] as Row[];
    if (a === b) continue;
    const reverted = undoRows(current[c] as Row[], b, a);
    if (reverted !== current[c]) set(c, reverted as AppData[typeof c]);
  }

  const reports = undoRecord(current.progressReports, before.progressReports, after.progressReports);
  if (reports !== current.progressReports) set('progressReports', reports);

  if (before.settings !== after.settings && current.settings === after.settings) set('settings', before.settings);

  return out;
}

function undoRows(cur: Row[], before: Row[], after: Row[]): Row[] {
  const beforeById = new Map(before.map((r) => [r.id, r]));
  const afterById = new Map(after.map((r) => [r.id, r]));
  let changed = false;

  // Revert edits and drop additions, but only where the current row is still exactly what the change produced.
  const rows: Row[] = [];
  for (const r of cur) {
    const was = beforeById.get(r.id);
    if (afterById.get(r.id) !== r || was === r) rows.push(r);
    else if (was) {
      rows.push(was);
      changed = true;
    } else changed = true; // added by the change: drop it
  }

  // Re-insert removed rows after their nearest earlier neighbour from `before` (in order, so runs stay together).
  const present = new Set(rows.map((r) => r.id));
  before.forEach((r, i) => {
    if (afterById.has(r.id) || present.has(r.id)) return;
    present.add(r.id);
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      if (!present.has(before[j].id)) continue;
      const k = rows.findIndex((x) => x.id === before[j].id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    rows.splice(at, 0, r);
    changed = true;
  });

  return changed ? rows : cur;
}

function undoRecord<T>(cur: Record<string, T>, before: Record<string, T>, after: Record<string, T>): Record<string, T> {
  if (before === after) return cur;
  let out = cur;
  const write = (k: string, v: T | undefined) => {
    if (out === cur) out = { ...cur };
    if (v === undefined) delete out[k];
    else out[k] = v;
  };
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const was = before[k];
    const now = after[k];
    if (was === now) continue;
    if (now === undefined) {
      if (!(k in cur)) write(k, was); // removed by the change: restore unless re-created since
    } else if (cur[k] === now) write(k, was); // changed/added by the change and untouched since
  }
  return out;
}
