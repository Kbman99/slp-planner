import { useEffect } from 'react';
import type { PageId } from './nav';

/**
 * Anonymous, UX-focused usage counts (see server/README.md for the full key catalog).
 *
 * Everything is a count of a code-chosen key like "task:log_session:done" or "page_time:goals:30s-2m".
 * Keys are built only from fixed names, page ids and coarse buckets: never names, notes, dates or
 * anything typed. Counts are summed per day on this computer and sent once a day without any install
 * ID, and only after the user agrees (electron/telemetry.cjs).
 *
 * The metrics follow Google's HEART framework:
 *   Happiness   report:rating:*, report:category:*
 *   Engagement  engagement:active_min, page_view, page_time
 *   Adoption    feature:*, state:*
 *   Retention   retention:* (computed locally from dates that never leave the computer)
 *   Task success task:*, task_time:*, task_source:*, confirm:*, friction:*, error:*
 */
export type UsageEvent =
  | 'page_view'
  | 'page_time'
  | 'task'
  | 'task_time'
  | 'task_source'
  | 'session_logged'
  | 'feature'
  | 'confirm'
  | 'friction'
  | 'error'
  | 'perf'
  | 'env'
  | 'state'
  | 'engagement'
  | 'report'
  | 'empty'
  | 'ease';

/** User goals whose start, finish and abandonment are counted. */
export type Task =
  | 'log_session'
  | 'add_student'
  | 'add_goal'
  | 'dismiss'
  | 'import'
  | 'calendar_export'
  | 'bug_report'
  | 'feedback';

/** Recent events, kept in memory only, so a bug report can show what led up to it. */
const trail: { t: number; key: string }[] = [];
const TRAIL_MAX = 30;

const part = (p: string | number) =>
  String(p)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '_')
    .slice(0, 40);

/** Canonical snake_case page key used in usage events (`page_view:<page>`) and report submissions. */
export const telemetryPageId = (page: PageId): string => part(page);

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
  return '51_plus';
}

const S = 1000;
const M = 60 * S;
const pick = (ms: number, steps: [number, string][], last: string) => steps.find(([max]) => ms < max)?.[1] ?? last;

/** Time spent on a page per visit. */
export const pageTimeBucket = (ms: number) =>
  pick(ms, [[10 * S, 'lt10s'], [30 * S, '10-30s'], [2 * M, '30s-2m'], [10 * M, '2-10m']], '10m_plus');

/** Time from starting a task to finishing it. */
const taskTimeBucket = (ms: number) =>
  pick(ms, [[10 * S, 'lt10s'], [30 * S, '10-30s'], [M, '30s-1m'], [2 * M, '1-2m'], [5 * M, '2-5m']], '5m_plus');

export function trackSessionPeek(action: 'open' | 'next' | 'prev') {
  track('feature', 'session_peek', action);
}

// ----- Tasks: open → done / cancel (or a task-specific outcome) -----
const openTasks = new Map<Task, number>();

/** A task was started; `source` is where (usually the current page). */
export function taskOpen(task: Task, source?: string) {
  openTasks.set(task, Date.now());
  track('task', task, 'open');
  if (source) track('task_source', task, source);
}

/** How far a cancelled task got, e.g. 'empty' (nothing entered) or 'partial' (some data entered). */
export type CancelStage = 'empty' | 'partial' | 'filled';

/**
 * A task ended. 'done' (and 'save_next') record how long it took. Only the first end after an open
 * counts, so "close" after "done" is not also counted as a cancel. Cancels can say how far the task got.
 */
export function taskEnd(task: Task, outcome: 'done' | 'cancel' | 'save_next' | 'delete' | `error_${string}`, stage?: CancelStage) {
  const start = openTasks.get(task);
  if (start === undefined) return;
  openTasks.delete(task);
  if (outcome === 'cancel' && stage) track('task', task, outcome, stage);
  else track('task', task, outcome);
  if (outcome === 'done' || outcome === 'save_next') track('task_time', task, taskTimeBucket(Date.now() - start));
}

/** Counted with the page it happened on (the message stays on this computer, in bug-report diagnostics). */
export function trackError(kind: 'uncaught' | 'rejection' | 'render' | 'save_failed' | 'load_failed') {
  track('error', kind, currentPage);
}

/** A save was attempted while required input was missing; `missing` names the first missing field. */
export const trackBlockedSave = (form: string, missing: string) => track('friction', 'blocked_save', form, missing);

// ----- Background signals: active minutes, rage clicks, errors -----
let started = false;
let currentPage = 'dashboard';
export const setTelemetryPage = (page: string) => {
  currentPage = page;
};

/** Install the app-wide listeners once (called from the app shell). */
export function startUsageSignals() {
  if (started) return;
  started = true;

  // Engagement: count minutes in which the user actually used the app.
  let active = false;
  const mark = () => {
    active = true;
  };
  for (const e of ['mousedown', 'keydown', 'wheel', 'mousemove'] as const) window.addEventListener(e, mark, { passive: true });
  window.setInterval(() => {
    if (active && document.hasFocus()) track('engagement', 'active_min');
    active = false;
  }, M);

  // Friction: 3+ clicks within a short time on (nearly) the same spot.
  let burst = { x: 0, y: 0, t: 0, n: 0 };
  window.addEventListener(
    'click',
    (e) => {
      // Double/triple-clicks to select text or edit a field aren't frustration.
      if ((e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable]') || window.getSelection()?.toString()) return;
      // Keyboard-activated and scripted clicks have no pointer position (detail 0): not rage clicks.
      if (e.detail === 0) return;
      const near = Math.abs(e.clientX - burst.x) < 24 && Math.abs(e.clientY - burst.y) < 24;
      burst = near && e.timeStamp - burst.t < 700 ? { ...burst, t: e.timeStamp, n: burst.n + 1 } : { x: e.clientX, y: e.clientY, t: e.timeStamp, n: 1 };
      // The area is a fixed name from a data-area attribute in the code (e.g. "table", "sidebar").
      const area = (e.target as Element | null)?.closest?.<HTMLElement>('[data-area]')?.dataset.area ?? 'other';
      if (burst.n === 3) track('friction', 'rage_click', currentPage, area);
    },
    { capture: true, passive: true },
  );

  // Slow interactions: a click or key press that took over 200 ms to show its result.
  let lastSlow = 0;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration >= 200 && entry.startTime - lastSlow > 5000) {
          lastSlow = entry.startTime;
          track('perf', 'slow_interaction', currentPage);
        }
      }
    }).observe({ type: 'event', durationThreshold: 200, buffered: false } as PerformanceObserverInit);
  } catch {
    // Event timing isn't available: skip.
  }

  window.addEventListener('error', () => trackError('uncaught'));
  window.addEventListener('unhandledrejection', () => trackError('rejection'));
}

/** Screen and setup facts that shape layout decisions, once per launch. */
export function trackEnvironment(dark: boolean) {
  const w = window.innerWidth;
  track('env', 'width', w < 1280 ? 'lt1280' : w < 1600 ? '1280-1599' : w < 1920 ? '1600-1919' : '1920_plus');
  track('env', 'theme', dark ? 'dark' : 'light');
  track('env', 'lang', (navigator.language || 'xx').slice(0, 2));
}

/** Window-open to first screen, when no password screen was in between. */
export function trackStartup() {
  const ms = performance.now();
  track('perf', 'startup', pick(ms, [[S, 'lt1s'], [2 * S, '1-2s'], [5 * S, '2-5s']], '5s_plus'));
}

/**
 * Counts a dialog/panel as a task: opened on mount, 'cancel' on unmount unless it ended first.
 * `stage` (read at close) says how far a cancelled task got.
 */
export function useTask(task: Task | null, source?: string, stage?: { current: CancelStage }) {
  useEffect(() => {
    if (!task) return;
    // Strict Mode can mount, clean up and mount again in a single turn.
    // Only count a logger that survived that turn, without merging separate visits.
    let disposed = false;
    let started = false;
    const start = () => {
      if (disposed) return;
      taskOpen(task, source);
      started = true;
    };
    if (task === 'log_session') queueMicrotask(start);
    else start();
    return () => {
      disposed = true;
      if (started) taskEnd(task, 'cancel', stage?.current);
    };
    // Opened once per mount; the source is read at open time.
  }, [task]);
}

// ----- Ease question (single ease question, 1-7) -----
const EASE_KEY = 'slp-ease-asked';
const EASE_EVERY_MS = 7 * 24 * 3600 * 1000;

/** About 1 in 10 completions, at most once a week, and only when the user shares usage data. */
export async function shouldAskEase(): Promise<boolean> {
  if (!window.desktop || Math.random() > 0.1) return false;
  const last = Number(localStorage.getItem(EASE_KEY) ?? 0);
  if (Date.now() - last < EASE_EVERY_MS) return false;
  if ((await window.desktop.telemetry.consent()).value !== true) return false;
  localStorage.setItem(EASE_KEY, String(Date.now()));
  return true;
}
