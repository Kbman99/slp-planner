import { collectPiiTerms, piiPattern, PRIVATE } from './knownPii';
import type { AppData } from './types';

/** Something that went wrong and can be sent in as a bug report. */
export interface Problem {
  /** What failed, said plainly: shown to the user and used as the report's title. */
  title: string;
  /** The technical error, when there is one. */
  error?: unknown;
}

/** Errors that aren't a fault worth reporting: layout notices, and calls that landed just as the app locked. */
const IGNORE = /ResizeObserver loop|\bLOCKED\b/;

export const describeError = (e: unknown): string => {
  if (e instanceof Error) return e.stack?.includes(e.message) ? e.stack : `${e.name}: ${e.message}\n${e.stack ?? ''}`;
  return e === undefined || e === null ? '' : String(e);
};

export const worthReporting = (e: unknown) => !IGNORE.test(describeError(e));

/** Keep an error for the next bug report. The desktop side strips personal details before storing it. */
export function logProblem(what: string, error: unknown) {
  console.error(`${what}: ${describeError(error)}`);
}

/** Replace every name, ID and contact the planner knows with [private], in any nested text. */
export function removeKnownNames<T>(value: T, data: AppData): T {
  const pattern = piiPattern(collectPiiTerms(data), 'giu');
  if (!pattern) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return v.normalize('NFC').replace(pattern, PRIVATE);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
