import { isBirthday } from './dates';
import type { AppData, InitialEval, Student } from './types';

export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

export const firstNameOf = (name: string) => name.split(' ')[0] ?? '';

/** Caseload students that are not dismissed, sorted by last then first name. */
export function activeStudents(data: AppData): Student[] {
  return sortStudents(data.students.filter((s) => !s.dismissed && (s.firstName || s.lastName)));
}

export function sortStudents<T extends { firstName: string; lastName: string }>(list: T[]): T[] {
  return [...list].sort(
    (a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName),
  );
}

/** Caseload students (not dismissed) whose birthday is `iso`. */
export function birthdaysOn(data: AppData, iso: string): Student[] {
  return activeStudents(data).filter((s) => isBirthday(s.dob, iso));
}

export interface PersonOption {
  value: string;
  label: string;
  kind: 'student' | 'initialEval';
}

/**
 * Everyone who can appear in a "student" dropdown on IEP Meetings / Caregiver Contact Log:
 * caseload students plus initial-eval students not yet added to the caseload
 * (the sheet's 🔒HELPER L column).
 */
export function personOptions(data: AppData): PersonOption[] {
  const studs: PersonOption[] = sortStudents(data.students).map((s) => ({
    value: s.id,
    label: fullName(s) + (s.dismissed ? ' (dismissed)' : ''),
    kind: 'student',
  }));
  const evals: PersonOption[] = sortStudents(data.initialEvals.filter((e) => !e.addedStudentId)).map((e) => ({
    value: e.id,
    label: `${fullName(e)} (initial eval)`,
    kind: 'initialEval',
  }));
  return [...studs, ...evals];
}

export function studentOptions(data: AppData, includeDismissed = true): PersonOption[] {
  return sortStudents(data.students.filter((s) => includeDismissed || !s.dismissed)).map((s) => ({
    value: s.id,
    label: fullName(s) + (s.dismissed ? ' (dismissed)' : ''),
    kind: 'student',
  }));
}

export type Person = { kind: 'student'; rec: Student } | { kind: 'initialEval'; rec: InitialEval };

/** Resolve a person id (student or initial eval). Initial evals already added resolve to their student. */
export function findPerson(data: AppData, id: string): Person | null {
  const s = data.students.find((x) => x.id === id);
  if (s) return { kind: 'student', rec: s };
  const e = data.initialEvals.find((x) => x.id === id);
  if (!e) return null;
  const added = e.addedStudentId && data.students.find((x) => x.id === e.addedStudentId);
  return added ? { kind: 'student', rec: added } : { kind: 'initialEval', rec: e };
}

export function personName(data: AppData, id: string): string {
  const p = findPerson(data, id);
  return p ? fullName(p.rec) : '';
}

/** "José O'Neil" → "jose o neil": lower case, accents dropped, punctuation as spaces. */
export const slugName = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Forgiving name search: every typed word starts a word of the name ("may lo"), the letters run together
 * anywhere in it ("alop"), or they start its initials ("ml"). Case, accents and punctuation are ignored.
 */
export function nameMatches(name: string, query: string): boolean {
  const q = slugName(query);
  if (!q) return true;
  const words = slugName(name).split(' ').filter(Boolean);
  const packed = q.replace(/ /g, '');
  return (
    q.split(' ').every((part) => words.some((w) => w.startsWith(part))) ||
    words.join('').includes(packed) ||
    (packed.length > 1 && words.map((w) => w[0]).join('').startsWith(packed))
  );
}

/** "Rhoe or Evalin" — the caregiver-name lookup from the Caregiver Contact Log. */
export function caregiverNames(data: AppData, id: string): string {
  const p = findPerson(data, id);
  if (!p) return '';
  const a = p.rec.caregiver1.name;
  const b = p.rec.caregiver2.name;
  if (!a && !b) return 'No caregiver found';
  return a && b ? `${a} or ${b}` : a || b;
}

/**
 * Parse a score as typed in Session Logs into a 0–100 percentage, matching the sheet:
 * "8/10" → 80, "80%" → 80, "0.8" → 80 (values in (0,1] are fractions), "42" → 42.
 */
export function parseScore(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (frac) {
    const den = Number(frac[2]);
    return den ? (Number(frac[1]) / den) * 100 : null;
  }
  const n = Number(s.replace('%', ''));
  if (!Number.isFinite(n)) return null;
  return n > 0 && n <= 1 && !s.includes('%') ? n * 100 : n;
}
