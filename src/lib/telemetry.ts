/**
 * Anonymous usage events. Only these fixed names (plus short code-chosen details like a page id or a
 * size bucket) are ever counted: never names, notes, dates or anything typed by the user.
 * Counting only happens after the user agrees (see electron/telemetry.cjs).
 */
export type UsageEvent =
  | 'page_view'
  | 'session_logged'
  | 'student_dismissed'
  | 'student_reactivated'
  | 'record_added'
  | 'import'
  | 'export'
  | 'restore'
  | 'undo'
  | 'lock'
  | 'view'
  | 'state'
  | 'report';

/** Recent events, kept in memory only, so a bug report can show what led up to it. */
const trail: { t: number; key: string }[] = [];
const TRAIL_MAX = 30;

const part = (p: string | number) =>
  String(p)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '_')
    .slice(0, 40);

export function track(event: UsageEvent, ...details: (string | number)[]) {
  const key = [event, ...details.slice(0, 3).map(part)].join(':');
  trail.push({ t: Date.now(), key });
  if (trail.length > TRAIL_MAX) trail.shift();
  window.desktop?.telemetry.track(key);
}

/** Trail for bug reports: event keys with seconds-ago, newest last. */
export const recentActivity = () => trail.map((e) => `${Math.round((Date.now() - e.t) / 1000)}s ago  ${e.key}`);

/** Coarse size buckets so counts never reveal exact numbers. */
export function bucket(n: number): string {
  if (n <= 1) return String(Math.max(0, n));
  if (n <= 3) return '2-3';
  if (n <= 5) return '4-5';
  if (n <= 10) return '6-10';
  if (n <= 25) return '11-25';
  if (n <= 50) return '26-50';
  return '51+';
}
