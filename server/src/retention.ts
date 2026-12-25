// How long sessions and reports are kept, and deleting reports.

/** Raw session rows (sessions + session_events) are deleted once their day is older than this. */
export const SESSION_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 3650;

/**
 * REPORT_RETENTION_DAYS as a number of days, or null when automatic deletion is off: "0" pauses it on
 * purpose (a legal hold), and anything missing or unreadable pauses it too, since deleting can't be undone.
 */
export function retentionDays(value: string | undefined): number | null {
  if (value === undefined || !/^\d{1,4}$/.test(value)) return null;
  const days = Number(value);
  return days >= 1 && days <= MAX_DAYS ? days : null;
}

/** When a report received now may be deleted; null = not automatically. */
export function deleteAfter(now: number, days: number | null): number | null {
  return days === null ? null : now + days * DAY_MS;
}

/** Deletes reports past their date. Reports without one (received before dates were set) are never touched. */
export async function purgeReports(db: D1Database, now: number): Promise<number> {
  const [, reports] = await db.batch([
    db.prepare("DELETE FROM report_screenshots WHERE id IN (SELECT id FROM reports WHERE delete_after <= ?1)").bind(now),
    db.prepare("DELETE FROM reports WHERE delete_after <= ?1").bind(now),
  ]);
  return reports.meta.changes;
}

/** Deletes one report and its screenshot; false when there is no such report. */
export async function deleteReport(db: D1Database, id: string): Promise<boolean> {
  const [, reports] = await db.batch([
    db.prepare("DELETE FROM report_screenshots WHERE id = ?1").bind(id),
    db.prepare("DELETE FROM reports WHERE id = ?1").bind(id),
  ]);
  return reports.meta.changes > 0;
}
