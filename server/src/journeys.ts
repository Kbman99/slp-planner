// Turns raw session event streams (POST /v1/session) into the dashboard's Sessions metrics:
// lengths, paths, in-session task funnels, what precedes giving up, exit pages.
// Pure functions so they can be unit-tested under plain Node.

import { add, entry, type Counts } from "./metrics.ts";

export interface SessionRow {
  session_id: string;
  day: string;
  events: number;
  duration: number;
}

/** [key, seconds since session start], in seq order. */
export type SessionEvent = readonly [key: string, t: number];

export interface TaskFunnel {
  /** Sessions that opened the task at least once. */
  opened: number;
  /** Of those, sessions with a done (or save_next) / cancel / error_* after the first open. */
  done: number;
  cancelled: number;
  errored: number;
  /** Seconds from the first open to the first done or save_next after it, one per finishing session. */
  times: number[];
}

export interface JourneyStats {
  sessions: number;
  lengths: Counts;
  medianLength: number | null;
  eventCounts: Counts;
  medianEvents: number | null;
  /** Sessions with at least one page view. */
  pathSessions: number;
  /** Paths seen in at least PATH_MIN_SESSIONS sessions, most common first; the rest are counted in pathsOther. */
  paths: [path: string, n: number][];
  pathsOther: number;
  pathsOtherDistinct: number;
  tasks: Map<string, TaskFunnel>;
  /** Target key (a task cancel or rage click) → counts of the event right before it. */
  beforeGiveUp: Map<string, Counts>;
  /** Sessions old enough to have ended that have a page view. */
  endedSessions: number;
  exitPages: Counts;
  /** Seconds to the first session_logged:* event, bucketed, for sessions that have one. */
  firstLogged: Counts;
  firstLoggedSessions: number;
  medianFirstLogged: number | null;
}

/** Small-count suppression: a path shown on its own must come from at least this many sessions. */
export const PATH_MIN_SESSIONS = 3;
/** Pages in a path (after collapsing repeats). */
export const PATH_LENGTH = 4;
/** Label of the event before a give-up when it was the session's first event. */
export const SESSION_START = "(session start)";

type Bounds = readonly (readonly [label: string, below: number])[];

export const LENGTH_BUCKETS: Bounds = [
  ["lt1m", 60], ["1-5m", 300], ["5-15m", 900], ["15-30m", 1800], ["30-60m", 3600], ["1h_plus", Infinity],
];
export const EVENT_BUCKETS: Bounds = [
  ["1-10", 11], ["11-25", 26], ["26-50", 51], ["51-100", 101], ["101-250", 251], ["251_plus", Infinity],
];
export const FIRST_LOGGED_BUCKETS: Bounds = [
  ["lt30s", 30], ["30s-1m", 60], ["1-2m", 120], ["2-5m", 300], ["5-15m", 900], ["15-30m", 1800], ["30m_plus", Infinity],
];

/** task:<task>:<step>[:<detail>], e.g. the cancel stage in task:add_goal:cancel:partial. */
const TASK_RE = /^task:([^:]+):([^:]+)(?::[^:]+)?$/;

function bucket(value: number, bounds: Bounds): string {
  return (bounds.find(([, below]) => value < below) ?? bounds[bounds.length - 1])[0];
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * @param events Each session's events in seq order (sessions without events may be missing).
 * @param lastEndedDay Sessions whose day is on or before this count as ended (for exit pages).
 */
export function analyzeSessions(sessions: readonly SessionRow[], events: ReadonlyMap<string, readonly SessionEvent[]>, lastEndedDay: string): JourneyStats {
  const stats: JourneyStats = {
    sessions: sessions.length,
    lengths: new Map(),
    medianLength: median(sessions.map((s) => s.duration)),
    eventCounts: new Map(),
    medianEvents: median(sessions.map((s) => s.events)),
    pathSessions: 0,
    paths: [],
    pathsOther: 0,
    pathsOtherDistinct: 0,
    tasks: new Map(),
    beforeGiveUp: new Map(),
    endedSessions: 0,
    exitPages: new Map(),
    firstLogged: new Map(),
    firstLoggedSessions: 0,
    medianFirstLogged: null,
  };
  const pathCounts: Counts = new Map();
  const firstLoggedTimes: number[] = [];

  for (const session of sessions) {
    add(stats.lengths, bucket(session.duration, LENGTH_BUCKETS), 1);
    add(stats.eventCounts, bucket(session.events, EVENT_BUCKETS), 1);
    const list = events.get(session.session_id) ?? [];

    const path: string[] = [];
    let lastPage: string | null = null;
    let firstLogged: number | null = null;
    /** Per task: t of the first open, and the steps seen after it. */
    const open = new Map<string, { t: number; done: boolean; cancelled: boolean; errored: boolean }>();

    for (const [i, [key, t]] of list.entries()) {
      const parts = key.split(":");
      if (parts[0] === "page_view" && parts.length > 1) {
        const page = parts[1];
        if (path.length < PATH_LENGTH && path[path.length - 1] !== page) path.push(page);
        lastPage = page;
      } else if (parts[0] === "session_logged" && firstLogged === null) {
        firstLogged = t;
      }

      const task = TASK_RE.exec(key);
      if (task) {
        const [, name, step] = task;
        const state = open.get(name);
        if (step === "open") {
          if (!state) open.set(name, { t, done: false, cancelled: false, errored: false });
        } else if (state) {
          if ((step === "done" || step === "save_next") && !state.done) {
            state.done = true;
            entry(stats.tasks, name, newFunnel).times.push(t - state.t);
          } else if (step === "cancel") {
            state.cancelled = true;
          } else if (step.startsWith("error_")) {
            state.errored = true;
          }
        }
      }

      // Cancels are grouped per task (any stage); rage clicks per page and area.
      const giveUp = task?.[2] === "cancel" ? `task:${task[1]}:cancel` : key.startsWith("friction:rage_click:") ? key : null;
      if (giveUp) add(entry(stats.beforeGiveUp, giveUp, () => new Map()), i ? list[i - 1][0] : SESSION_START, 1);
    }

    for (const [name, state] of open) {
      const f = entry(stats.tasks, name, newFunnel);
      f.opened++;
      if (state.done) f.done++;
      if (state.cancelled) f.cancelled++;
      if (state.errored) f.errored++;
    }
    if (path.length) {
      stats.pathSessions++;
      add(pathCounts, path.join(" → "), 1);
    }
    if (lastPage !== null && session.day <= lastEndedDay) {
      stats.endedSessions++;
      add(stats.exitPages, lastPage, 1);
    }
    if (firstLogged !== null) {
      stats.firstLoggedSessions++;
      firstLoggedTimes.push(firstLogged);
      add(stats.firstLogged, bucket(firstLogged, FIRST_LOGGED_BUCKETS), 1);
    }
  }

  for (const [path, n] of pathCounts) {
    if (n >= PATH_MIN_SESSIONS) {
      stats.paths.push([path, n]);
    } else {
      stats.pathsOther += n;
      stats.pathsOtherDistinct++;
    }
  }
  stats.paths.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  stats.medianFirstLogged = median(firstLoggedTimes);
  return stats;
}

function newFunnel(): TaskFunnel {
  return { opened: 0, done: 0, cancelled: 0, errored: 0, times: [] };
}
