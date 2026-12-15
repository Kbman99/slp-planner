import { effectiveAnnualDue, effectiveTriennialDue } from './evals';
import { sortStudents } from './people';
import type { Student } from './types';

export type RosterSortKey = 'name' | 'grade' | 'teacher' | 'due';
export interface RosterSort {
  key: RosterSortKey;
  dir: 1 | -1;
}
export const DEFAULT_ROSTER_SORT: RosterSort = { key: 'name', dir: 1 };

/** Whichever of the annual and triennial comes first; '' when neither is set. */
export function nextCycleDue(s: Student, today?: string): string {
  const dates = [effectiveAnnualDue(s, today), effectiveTriennialDue(s, today)].filter(Boolean);
  return dates.length ? dates.reduce((a, b) => (b < a ? b : a)) : '';
}

/**
 * Caseload rows in the chosen order. Blank values (no grade, teacher or dates) stay at the bottom in
 * either direction, and ties fall back to last name, then first name.
 */
export function sortRoster(list: Student[], sort: RosterSort, gradeOrder: string[], today?: string): Student[] {
  const byName = sortStudents(list);
  if (sort.key === 'name') return sort.dir === 1 ? byName : byName.reverse();
  const value = (s: Student): string | number => {
    if (sort.key === 'grade') {
      if (!s.grade) return '';
      const i = gradeOrder.indexOf(s.grade);
      return i < 0 ? 1000 : i;
    }
    if (sort.key === 'teacher') return s.teacher.trim().toLowerCase();
    return nextCycleDue(s, today);
  };
  const rank = new Map(byName.map((s, i) => [s, i]));
  const keyed = byName.map((s) => ({ s, v: value(s) }));
  return keyed
    .sort((a, b) => {
      const blankA = a.v === '';
      const blankB = b.v === '';
      if (blankA || blankB) return blankA === blankB ? rank.get(a.s)! - rank.get(b.s)! : blankA ? 1 : -1;
      // Grades follow the grade list in Customize; ones not on it come after, alphabetically.
      const cmp = typeof a.v === 'number' && typeof b.v === 'number'
        ? a.v - b.v || a.s.grade.localeCompare(b.s.grade)
        : String(a.v).localeCompare(String(b.v));
      return cmp * sort.dir || rank.get(a.s)! - rank.get(b.s)!;
    })
    .map((k) => k.s);
}
