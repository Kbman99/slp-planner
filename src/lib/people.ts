import { fmtDate, isBirthday, validISO } from './dates';
import type { AppData, InitialEval, PlannedSession, SessionDraft, Student } from './types';

export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

/** "M.L.", for privacy-safe calendar exports and reports. */
export function initials(p: { firstName: string; lastName: string }): string {
  return [p.firstName, p.lastName]
    .map((n) => n.trim()[0])
    .filter(Boolean)
    .map((c) => `${c!.toUpperCase()}.`)
    .join('');
}

/** "Maya L.", for lines that name several students. */
const shortName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName ? `${p.lastName[0]}.` : ''}`.trim();

const namesakes = new WeakMap<Student[], { evals: InitialEval[]; byName: Map<string, (Student | InitialEval)[]> }>();

/** Everyone whose full or short name reads like `name`: students, and initial evals not on the caseload yet. */
function sharing(data: AppData, name: string): (Student | InitialEval)[] {
  let hit = namesakes.get(data.students);
  if (!hit || hit.evals !== data.initialEvals) {
    hit = { evals: data.initialEvals, byName: new Map() };
    for (const p of [...data.students, ...data.initialEvals.filter((e) => !e.addedStudentId)]) {
      for (const key of new Set([slugName(fullName(p)), `short ${slugName(shortName(p))}`])) {
        const list = hit.byName.get(key);
        if (list) list.push(p);
        else hit.byName.set(key, [p]);
      }
    }
    namesakes.set(data.students, hit);
  }
  return hit.byName.get(name) ?? [];
}

/** What sets this person apart from others with the same name: their grade, else teacher, else ID number; '' when nobody shares it. */
function nameTag(data: AppData, p: Student | InitialEval, key: string): string {
  const others = sharing(data, key).filter((o) => o.id !== p.id);
  if (!others.length) return '';
  const traits: ((x: Student | InitialEval) => string)[] = [(x) => x.grade, (x) => x.teacher, (x) => ('idNumber' in x && x.idNumber ? `ID ${x.idNumber}` : '')];
  const trait = traits.find((of) => of(p) && others.every((o) => of(o) !== of(p)));
  return trait ? trait(p) : '';
}

/** Full name, with the grade added when someone else has the same one: "Emma Garcia (5th)". Use wherever people are listed or picked. */
export function listName(data: AppData, p: Student | InitialEval, ...notes: string[]): string {
  const extra = [nameTag(data, p, slugName(fullName(p))), ...notes].filter(Boolean).join(', ');
  return fullName(p) + (extra ? ` (${extra})` : '');
}

/** The same for short names: "Emma G. (5th)". */
export function listShortName(data: AppData, p: Student | InitialEval): string {
  const tag = nameTag(data, p, `short ${slugName(shortName(p))}`);
  return shortName(p) + (tag ? ` (${tag})` : '');
}

export const firstNameOf = (name: string) => name.split(' ')[0] ?? '';

/** Caseload students that are not dismissed, sorted by last then first name. */
export function activeStudents(data: AppData): Student[] {
  return sortStudents(data.students.filter((s) => !s.dismissed && (s.firstName || s.lastName)));
}

/**
 * True when the student can have speech sessions on `iso`: marked as enrolled, and past their enrollment date if one is set.
 * Until then nothing about therapy is expected of them; IEP and evaluation deadlines apply either way.
 */
export const canHaveSessions = (s: Pick<Student, 'enrolled' | 'enrolledDate'>, iso: string) =>
  s.enrolled !== false && validISO(s.enrolledDate) <= iso;

/** "Enrolls 1/12/2027" when the day is known, else "Pending enrollment"; '' once they can have sessions. */
export function pendingEnrollment(s: Student, iso: string): string {
  if (canHaveSessions(s, iso)) return '';
  return s.enrolled !== false && s.enrolledDate ? `Enrolls ${fmtDate(s.enrolledDate)}` : 'Pending enrollment';
}

const DIRECT_SERVICE_PERIODS = new Set(['Weekly', 'Monthly', 'Yearly', '3:1 Model']);

/** True when a student is on a consult-only plan (no direct session count expected). */
export const isConsultOnly = (s: Pick<Student, 'perPeriod'>) => s.perPeriod === 'Consult only';

/** True when a student has a direct session schedule (Weekly, Monthly, Yearly, or 3:1 Model with > 0 sessions). */
export const hasDirectServiceFrequency = (s: Pick<Student, 'perPeriod' | 'sessionsPerPeriod'>) =>
  (s.sessionsPerPeriod ?? 0) > 0 && DIRECT_SERVICE_PERIODS.has(s.perPeriod);

/** True when a student's service frequency is configured (either Consult only or a direct schedule). */
export const hasServiceFrequency = (s: Pick<Student, 'perPeriod' | 'sessionsPerPeriod'>) =>
  isConsultOnly(s) || hasDirectServiceFrequency(s);

/** Weekly-equivalent service minutes for one student (Monthly ÷ 4, Yearly ÷ 40). */
export function weeklyMinutes(s: Pick<Student, 'serviceMinutes' | 'perPeriod'>): number {
  const m = s.serviceMinutes ?? 0;
  switch (s.perPeriod) {
    case 'Weekly':
    case '3:1 Model':
      return m;
    case 'Monthly':
      return m / 4;
    case 'Yearly':
      return m / 40;
    default:
      return 0;
  }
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
    label: listName(data, s, s.dismissed ? 'dismissed' : ''),
    kind: 'student',
  }));
  const evals: PersonOption[] = sortStudents(data.initialEvals.filter((e) => !e.addedStudentId)).map((e) => ({
    value: e.id,
    label: listName(data, e, 'initial eval'),
    kind: 'initialEval',
  }));
  return [...studs, ...evals];
}

export function studentOptions(data: AppData, includeDismissed = true): PersonOption[] {
  return sortStudents(data.students.filter((s) => includeDismissed || !s.dismissed)).map((s) => ({
    value: s.id,
    label: listName(data, s, s.dismissed ? 'dismissed' : ''),
    kind: 'student',
  }));
}

export type Person = { kind: 'student'; rec: Student } | { kind: 'initialEval'; rec: InitialEval };

/** Indexed person lookup for hot paths (Dashboard, Snapshot, Caregiver Log). */
export interface PersonIndex {
  /** Resolve a person id (student or initial eval). Promoted initial evals resolve to their caseload student. */
  find(id: string): Person | null;
  /** Canonical id for display/filtering: promoted initial evals map to their existing student id; others keep raw id. */
  canonicalId(id: string): string;
  /** Resolved caseload student id for `id`, or null when `id` is an evaluation-only eval or unmapped/blank. */
  studentId(id: string): string | null;
  /** True when two person ids resolve to the same person (accounting for promoted initial evals). */
  samePerson(a: string, b: string): boolean;
}

/** Build an O(1) lookup index resolving students and promoted initial evals without mutating persisted IDs. */
export function createPersonIndex(data: Pick<AppData, 'students' | 'initialEvals'>): PersonIndex {
  const studentsById = new Map<string, Student>();
  for (const s of data.students) studentsById.set(s.id, s);

  const evalsById = new Map<string, InitialEval>();
  for (const e of data.initialEvals) evalsById.set(e.id, e);

  const find = (id: string): Person | null => {
    if (!id) return null;
    const s = studentsById.get(id);
    if (s) return { kind: 'student', rec: s };
    const e = evalsById.get(id);
    if (!e) return null;
    const added = e.addedStudentId ? studentsById.get(e.addedStudentId) : undefined;
    return added ? { kind: 'student', rec: added } : { kind: 'initialEval', rec: e };
  };

  const canonicalId = (id: string): string => find(id)?.rec.id ?? id;

  const studentId = (id: string): string | null => {
    const p = find(id);
    return p?.kind === 'student' ? p.rec.id : null;
  };

  const samePerson = (a: string, b: string): boolean => {
    if (!a || !b) return false;
    return canonicalId(a) === canonicalId(b);
  };

  return { find, canonicalId, studentId, samePerson };
}

/** Resolve a person id (student or initial eval). Initial evals already added resolve to their student. */
export function findPerson(data: AppData, id: string): Person | null {
  if (!id) return null;
  const s = data.students.find((x) => x.id === id);
  if (s) return { kind: 'student', rec: s };
  const e = data.initialEvals.find((x) => x.id === id);
  if (!e) return null;
  const added = e.addedStudentId && data.students.find((x) => x.id === e.addedStudentId);
  return added ? { kind: 'student', rec: added } : { kind: 'initialEval', rec: e };
}

/** A person's name as lists show it (see listName). */
export function personName(data: AppData, id: string): string {
  const p = findPerson(data, id);
  return p ? listName(data, p.rec) : '';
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

/** A score as read in a list: "0.8" and "80" both read "80%"; "8/10" and words stay as typed. */
export function scoreLabel(raw: string): string {
  const v = parseScore(raw);
  return v === null || raw.includes('/') ? raw : `${Math.round(v)}%`;
}

/**
 * Remove a student and all references to them from `data`, preserving unrelated records and group members.
 * Untouched records keep their original object references so incremental saves and `applyUndo` stay exact.
 */
export function deleteStudentData(data: AppData, studentId: string): AppData {
  const deletedLogIds = new Set(data.sessionLogs.filter((l) => l.studentId === studentId).map((l) => l.id));

  let progressReports = data.progressReports;
  if (Object.prototype.hasOwnProperty.call(data.progressReports, studentId)) {
    const { [studentId]: _gone, ...rest } = data.progressReports;
    progressReports = rest;
  }

  let initialEvalsChanged = false;
  const nextInitialEvals = data.initialEvals.map((e) => {
    if (e.addedStudentId !== studentId) return e;
    initialEvalsChanged = true;
    return { ...e, addedStudentId: '' };
  });

  const nextAvailability = data.availability.filter((r) => !(r.kind === 'student' && r.studentId === studentId));

  let plannedChanged = false;
  const nextPlannedSessions: PlannedSession[] = [];
  for (const p of data.plannedSessions) {
    const inTemplate = p.studentIds.includes(studentId);
    let inExceptions = false;
    if (p.participantExceptions) {
      for (const ex of Object.values(p.participantExceptions)) {
        if (ex.add?.includes(studentId) || ex.remove?.includes(studentId)) {
          inExceptions = true;
          break;
        }
      }
    }
    if (!inTemplate && !inExceptions) {
      nextPlannedSessions.push(p);
      continue;
    }
    plannedChanged = true;
    const studentIds = inTemplate ? p.studentIds.filter((id) => id !== studentId) : p.studentIds;
    let nextExceptions = p.participantExceptions;
    let hasAddedExceptions = false;
    if (p.participantExceptions) {
      const cleaned: NonNullable<PlannedSession['participantExceptions']> = {};
      for (const [iso, ex] of Object.entries(p.participantExceptions)) {
        const add = ex.add?.filter((id) => id !== studentId);
        const remove = ex.remove?.filter((id) => id !== studentId);
        const hasAdd = !!add?.length;
        const hasRemove = !!remove?.length;
        if (!hasAdd && !hasRemove) continue;
        if (hasAdd) hasAddedExceptions = true;
        cleaned[iso] = {
          ...(hasAdd ? { add } : {}),
          ...(hasRemove ? { remove } : {}),
        };
      }
      nextExceptions = Object.keys(cleaned).length > 0 ? cleaned : undefined;
    }
    if (studentIds.length > 0 || hasAddedExceptions) {
      if (nextExceptions) {
        nextPlannedSessions.push({ ...p, studentIds, participantExceptions: nextExceptions });
      } else {
        const { participantExceptions: _dropped, ...rest } = p;
        nextPlannedSessions.push({ ...rest, studentIds });
      }
    }
  }

  let draftsChanged = false;
  const skipPrefix = `${studentId}-`;
  const nextSessionDrafts: SessionDraft[] = [];
  for (const sd of data.sessionDrafts) {
    const { draft } = sd;
    const hasEntry = draft.entries.some((e) => e.studentId === studentId);
    const hasRemoved = sd.removed.some((r) => r.entry.studentId === studentId);
    const entryLogIds = new Set(
      draft.entries.filter((e) => e.studentId === studentId && e.logId).map((e) => e.logId!),
    );
    const hasOriginalId = draft.originalIds.some((id) => deletedLogIds.has(id) || entryLogIds.has(id));
    const hasSkippedGoal = sd.skippedGoals.some((k) => k.startsWith(skipPrefix));
    const hasSkippedObj = sd.skippedObjectives.some((k) => k.startsWith(skipPrefix));

    if (!hasEntry && !hasRemoved && !hasOriginalId && !hasSkippedGoal && !hasSkippedObj) {
      nextSessionDrafts.push(sd);
      continue;
    }
    draftsChanged = true;

    const entries = hasEntry ? draft.entries.filter((e) => e.studentId !== studentId) : draft.entries;
    if (entries.length === 0) continue;

    const removedBefore = hasEntry
      ? draft.entries.slice(0, Math.min(sd.activeIdx, draft.entries.length)).filter((e) => e.studentId === studentId).length
      : 0;
    const activeIdx = Math.max(0, Math.min(sd.activeIdx - removedBefore, entries.length - 1));
    const originalIds = hasOriginalId
      ? draft.originalIds.filter((id) => !deletedLogIds.has(id) && !entryLogIds.has(id))
      : draft.originalIds;
    const removed = hasRemoved
      ? sd.removed.filter((r) => r.entry.studentId !== studentId)
      : sd.removed;
    const skippedGoals = hasSkippedGoal
      ? sd.skippedGoals.filter((k) => !k.startsWith(skipPrefix))
      : sd.skippedGoals;
    const skippedObjectives = hasSkippedObj
      ? sd.skippedObjectives.filter((k) => !k.startsWith(skipPrefix))
      : sd.skippedObjectives;

    nextSessionDrafts.push({
      ...sd,
      activeIdx,
      draft:
        entries === draft.entries && originalIds === draft.originalIds
          ? draft
          : { ...draft, entries, originalIds },
      skippedGoals,
      skippedObjectives,
      removed,
    });
  }

  return {
    ...data,
    students: data.students.filter((x) => x.id !== studentId),
    sessionLogs: data.sessionLogs.filter((l) => l.studentId !== studentId),
    goals: data.goals.filter((g) => g.studentId !== studentId),
    iepMeetings: data.iepMeetings.filter((m) => m.person !== studentId),
    caseloadEvals: data.caseloadEvals.filter((e) => e.studentId !== studentId),
    caregiverContacts: data.caregiverContacts.filter((c) => c.person !== studentId),
    dismissals: data.dismissals.filter((x) => x.studentId !== studentId),
    initialEvals: initialEvalsChanged ? nextInitialEvals : data.initialEvals,
    progressReports,
    availability: nextAvailability.length === data.availability.length ? data.availability : nextAvailability,
    plannedSessions: plannedChanged ? nextPlannedSessions : data.plannedSessions,
    sessionDrafts: draftsChanged ? nextSessionDrafts : data.sessionDrafts,
  };
}
