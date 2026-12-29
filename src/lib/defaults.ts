import type {
  AppData,
  AvailabilityCategory,
  Caregiver,
  CaseloadEval,
  CustomCalendarEvent,
  DropdownLists,
  Goal,
  GoalScore,
  IepMeeting,
  InitialEval,
  Palette,
  PlannedOccurrenceRef,
  PlannedSession,
  SessionDraft,
  Settings,
  SessionLog,
  Student,
} from './types';
import { addDays, schoolYearStart, toISO, today, validISO } from './dates';
import { DEFAULT_SCHOOL_DAY, defaultGradeRows, isLegacyAvailability, migrateAvailability, type LegacyAvailabilityRow } from './schedule';
import { fromStoredRow, storedRowNeedsRewrite } from './availabilityStorage';
import { normalizeTimedRecord } from './timedCommitments';

export function uid(): string {
  return crypto.randomUUID();
}

export const emptyCaregiver = (): Caregiver => ({ name: '', phone: '', email: '' });

/** Colors of the current design; Customize can change them. */
export const DEFAULT_PALETTE: Palette = {
  purple: '#7C5CFA',
  pink: '#E5679B',
  green: '#2FA36B',
  yellow: '#F2C14E',
  red: '#D9435B',
  offWhite: '#FBFAFF',
  blue: '#4C8FD6',
  orange: '#E59A1A',
};

/**
 * Accent choices offered in Customize. Each keeps white button text at 4.5:1 or better on the darkened primary
 * fill, and none reads as the green, amber or red that mean done, owed and danger.
 */
export const ACCENT_PRESETS: { name: string; color: string; wash: string }[] = [
  { name: 'Violet', color: DEFAULT_PALETTE.purple, wash: '#E5679B' },
  { name: 'Ocean', color: '#2F7BC8', wash: '#8B6CF0' },
  { name: 'Berry', color: '#C2408A', wash: '#E88A6E' },
  { name: 'Coral', color: '#C9603E', wash: '#D65A9B' },
  { name: 'Plum', color: '#8E44AD', wash: '#E5679B' },
  { name: 'Slate', color: '#56677F', wash: '#8B7FD0' },
];

/** Hue in degrees and saturation (0–1) of a #rrggbb color. */
function hueOf(hex: string): { hue: number; sat: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const c = max - Math.min(r, g, b);
  if (!c) return { hue: 0, sat: 0 };
  const h = max === r ? ((g - b) / c) % 6 : max === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return { hue: (h * 60 + 360) % 360, sat: c / max };
}

/**
 * The second color of the soft gradient, chosen to sit well beside the accent. A custom accent borrows from the
 * preset nearest in hue; a greyish one borrows Slate's.
 */
export function washPartner(accent: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(accent)) return ACCENT_PRESETS[0].wash;
  const { hue, sat } = hueOf(accent);
  if (sat < 0.15) return ACCENT_PRESETS.find((p) => p.name === 'Slate')!.wash;
  const gap = (hex: string) => {
    const d = Math.abs(hueOf(hex).hue - hue);
    return Math.min(d, 360 - d);
  };
  const exact = ACCENT_PRESETS.find((p) => p.color.toUpperCase() === accent.toUpperCase());
  return (exact ?? [...ACCENT_PRESETS].filter((p) => p.name !== 'Slate').sort((a, b) => gap(a.color) - gap(b.color))[0]).wash;
}

/** Defaults of the first design, still saved in most files because they were written out with the data. */
const FIRST_PALETTE: Palette = {
  purple: '#8683CB',
  pink: '#FD83B9',
  green: '#52B788',
  yellow: '#FFD95A',
  red: '#FF5C77',
  offWhite: '#F7F9FB',
  blue: '#4EA8DE',
  orange: '#FF9F43',
};

/**
 * The palette to draw with: colors still at the first design's defaults show as the current defaults,
 * while colors the user picked stay. The saved file is not changed.
 */
export function effectivePalette(p: Palette): Palette {
  const out = { ...p };
  for (const k of Object.keys(out) as (keyof Palette)[]) {
    if (out[k].toUpperCase() === FIRST_PALETTE[k]) out[k] = DEFAULT_PALETTE[k];
  }
  return out;
}

export function defaultSettings(): Settings {
  const sy = schoolYearStart(today());
  const year = sy.getFullYear();
  // First Monday on/after Aug 15 of the school year.
  let firstMonday = new Date(year, 7, 15);
  while (firstMonday.getDay() !== 1) firstMonday = addDays(firstMonday, 1);
  return {
    palette: { ...DEFAULT_PALETTE },
    lists: {
      grade: ['Preschool', 'TK', 'K', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'],
      meetingType: ['Annual', 'Triennial', 'Initial', 'REED', 'Revision'],
      perPeriod: ['Weekly', 'Monthly', 'Yearly', '3:1 Model', 'Consult only'],
      eligibility: ['SI', 'SLD', 'OHI', 'AU', 'ID', 'ED', 'VI', 'HI', 'OI', 'TBI', 'MD', 'DD'],
      goalAreas: ['Artic/Phono', 'Language', 'Pragmatics', 'Fluency', 'AAC', 'Voice', 'Hearing'],
      iepStatus: ['Tentative', 'Confirmed'],
      caseloadEvalReason: ['Triennial', 'Dismissal', 'Caregiver Request'],
      areasOfConcern: ['Artic/Phono', 'Language', 'Pragmatics', 'Fluency', 'AAC', 'Voice', 'Hearing'],
      contactType: ['Phone', 'Email', 'In-Person', 'Class Dojo', 'DocuSign', 'Text', 'Google chat', 'Sent in backpack'],
      initialEvalReason: ['Caregiver Request', 'CST Request'],
    },
    progressDue: {
      q1: toISO(new Date(year, 9, 9)),
      q2: toISO(new Date(year, 11, 18)),
      q3: toISO(new Date(year + 1, 2, 5)),
      q4: toISO(new Date(year + 1, 5, 11)),
    },
    tracker: {
      firstMonday: toISO(firstMonday),
      lastDay: toISO(new Date(year + 1, 4, 27)),
      sessionDays: 3,
      indirectWeeks: [],
      noSchoolWeeks: [],
      noSchoolDays: [],
    },
    caseloadEvalDays: 60,
    initialIepDays: 20,
    reevalArdDays: 30,
    userName: '',
    theme: 'light',
    backupFolder: '',
    autoLockMinutes: 15,
    schoolDay: { ...DEFAULT_SCHOOL_DAY },
  };
}

export function defaultAvailabilityCategories(): AvailabilityCategory[] {
  return [
    { id: 'essential', name: 'Essential areas', color: '#E6B8AF' },
    { id: 'lunch', name: 'Lunch', color: '#FFF2CC' },
    { id: 'recess', name: 'Recess', color: '#CFE2F3' },
    { id: 'nap', name: 'Nap time', color: '#EAD1DC' },
    { id: 'intervention', name: 'Intervention / resource', color: '#D9D2E9' },
  ];
}

export function emptyData(): AppData {
  return {
    version: 1,
    settings: defaultSettings(),
    students: [],
    iepMeetings: [],
    caseloadEvals: [],
    initialEvals: [],
    dismissals: [],
    progressReports: {},
    caregiverContacts: [],
    staff: [],
    staffContacts: [],
    goals: [],
    sessionLogs: [],
    ageCalc: [],
    availabilityCategories: defaultAvailabilityCategories(),
    availability: defaultGradeRows(uid),
    plannedSessions: [],
    calendarEvents: [],
    sessionDrafts: [],
  };
}

export function newStudent(): Student {
  return {
    id: uid(),
    firstName: '',
    lastName: '',
    idNumber: '',
    dob: '',
    teacher: '',
    grade: '',
    homeLanguage: '',
    interpreter: false,
    meetingType: '',
    annualDue: '',
    triennialDue: '',
    serviceMinutes: null,
    perPeriod: '',
    sessionsPerPeriod: null,
    primaryEligibility: '',
    secondaryEligibility: '',
    speechOnly: false,
    caseManager: '',
    caseManagerStaffId: '',
    services: '',
    goalAreas: [],
    dismissed: false,
    enrolled: true,
    enrolledDate: '',
    caregiver1: emptyCaregiver(),
    caregiver2: emptyCaregiver(),
    notes: '',
    howAdded: '',
    dateAdded: '',
    dataLink: '',
  };
}

export function newIepMeeting(): IepMeeting {
  return {
    id: uid(),
    done: false,
    date: '',
    person: '',
    status: '',
    meetingType: '',
    checklist: {
      sentNotice: false,
      sendCaregiverInput: false,
      sendTeacherInput: false,
      caregiverInput: false,
      teacherInput: false,
      draftIep: false,
    },
    ready: false,
    notes: '',
  };
}

const evalChecklist = () => ({
  consent: false,
  sendCaregiverInput: false,
  sendTeacherInput: false,
  caregiverInput: false,
  teacherInput: false,
  observation: false,
  testing: false,
  report: false,
  draftIep: false,
});

export function newCaseloadEval(): CaseloadEval {
  return {
    id: uid(),
    studentId: '',
    reasons: [],
    areasOfConcern: [],
    consentDate: '',
    peerReviewBy: '',
    assessmentDate: '',
    checklist: evalChecklist(),
    ready: false,
    notes: '',
  };
}

export function newInitialEval(): InitialEval {
  return {
    id: uid(),
    firstName: '',
    lastName: '',
    idNumber: '',
    reason: '',
    dob: '',
    teacher: '',
    grade: '',
    referrer: '',
    areasOfConcern: [],
    referralDate: '',
    consentDate: '',
    peerReviewBy: '',
    evalDue: '',
    assessmentDate: '',
    checklist: { ...evalChecklist(), caseHistory: false },
    ready: false,
    qualifies: '',
    caregiver1: emptyCaregiver(),
    caregiver2: emptyCaregiver(),
    notes: '',
    addedStudentId: '',
  };
}

export const emptyGoalScore = (goalId = ''): GoalScore => ({ goalId, score: '', level: '', rating: '', support: '' });

export function newSessionLog(): SessionLog {
  return {
    id: uid(),
    billed: false,
    date: toISO(today()),
    studentId: '',
    attendance: '',
    setting: '',
    minutes: null,
    goals: [],
    notes: '',
    groupNotes: '',
    groupId: '',
  };
}

/**
 * The student's goal that a sheet-style "Goal N" refers to on `date`:
 * the one active that day (start ≤ date, end blank or ≥ date), else the latest-starting one with that number.
 */
export function resolveGoalNumber(goals: Goal[], studentId: string, goalNum: string, date: string): Goal | undefined {
  const mine = goals.filter((g) => g.studentId === studentId && g.goal === goalNum);
  return (
    mine.find((g) => g.start <= date && (g.end === '' || g.end >= date)) ??
    [...mine].sort((a, b) => b.start.localeCompare(a.start))[0]
  );
}

/** Pre-v2 session logs stored exactly three slots keyed by goal number. */
interface LegacySlot {
  goal: string;
  score: string;
  level: string;
  rating: string;
  support: string;
}

/** Turn three "Goal N" slots into the goal list, dropping empty slots. */
export function slotsToGoalScores(slots: LegacySlot[], goals: Goal[], studentId: string, date: string): GoalScore[] {
  return slots
    .filter((s) => s.goal || s.score || s.level || s.rating || s.support)
    .map((s) => ({
      goalId: (s.goal && resolveGoalNumber(goals, studentId, s.goal, date)?.id) || '',
      score: s.score,
      level: s.level,
      rating: s.rating,
      support: s.support,
    }));
}

const isLegacyLog = (l: SessionLog) => l.groupId === undefined || l.goals.some((g) => 'goal' in g);

/** True when `raw` holds data in an older shape that normalizeData() rewrites (so it should be saved back). */
export function needsMigration(raw: Partial<AppData>): boolean {
  return (
    (raw.sessionLogs ?? []).some(isLegacyLog) ||
    isLegacyAvailability(raw.availability ?? []) ||
    (raw.availability ?? []).some(storedRowNeedsRewrite)
  );
}

export function newPlannedSession(): PlannedSession {
  return {
    id: uid(),
    studentIds: [],
    start: 9 * 60,
    minutes: 30,
    date: toISO(today()),
    everyWeeks: 1,
    weekdays: [],
    until: '',
    setting: '',
    notes: '',
  };
}

export function newCalendarEvent(overrides: Partial<CustomCalendarEvent> = {}): CustomCalendarEvent {
  return {
    id: uid(),
    kind: 'meeting',
    title: '',
    date: toISO(today()),
    startMinute: 9 * 60,
    durationMinutes: 30,
    notes: '',
    ...overrides,
  };
}

export function newGoal(): Goal {
  return {
    id: uid(),
    studentId: '',
    goal: '',
    nickname: '',
    start: '',
    end: '',
    fullGoal: '',
    notes: '',
    objectives: [],
    status: 'Active',
    sessionWording: '',
    createdAt: toISO(today()),
  };
}

/** Valid local start time in minutes after midnight (0–1439); null when unset or invalid. */
export function normalizeStartMinute(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 0 && rounded < 1440 ? rounded : null;
}

/** Valid explicit planned occurrence ref (planId + original ISO date + optional start snapshot); null when absent or invalid. */
export function normalizePlannedOccurrence(value: unknown): PlannedOccurrenceRef | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { planId?: unknown; date?: unknown; start?: unknown };
  const planId = typeof raw.planId === 'string' ? raw.planId.trim() : '';
  const date = typeof raw.date === 'string' ? validISO(raw.date.trim()) : '';
  if (!planId || !date) return null;
  const start = normalizeStartMinute(raw.start);
  return start !== null ? { planId, date, start } : { planId, date };
}

function normalizeSessionMeta<T extends { startMinute?: number | null; plannedOccurrence?: PlannedOccurrenceRef | null }>(rec: T): T {
  const hasStart = 'startMinute' in rec;
  const hasRef = 'plannedOccurrence' in rec;
  if (!hasStart && !hasRef) return rec;
  const startMinute = normalizeStartMinute(rec.startMinute);
  const plannedOccurrence = normalizePlannedOccurrence(rec.plannedOccurrence);
  const { startMinute: _s, plannedOccurrence: _p, ...rest } = rec;
  const out = rest as T;
  if (startMinute !== null) out.startMinute = startMinute;
  if (plannedOccurrence) out.plannedOccurrence = plannedOccurrence;
  return out;
}

function normalizeSessionDraft(rec: SessionDraft): SessionDraft {
  if (!rec?.draft || (!('startMinute' in rec.draft) && !('plannedOccurrence' in rec.draft))) return rec;
  return { ...rec, draft: normalizeSessionMeta(rec.draft) };
}

/**
 * Fill in anything missing from older saved files (new settings keys, new list names).
 * Saved values always win over defaults.
 */
export function normalizeData(raw: Partial<AppData>): AppData {
  const base = emptyData();
  const s = raw.settings ?? ({} as Partial<Settings>);
  const goals = raw.goals ?? [];
  // Evals used to carry a typed status (now derived) and Settings had its list: drop them from old files.
  const { evalStatus: _evalStatus, ...lists } = (s.lists ?? {}) as Partial<DropdownLists> & { evalStatus?: unknown };
  const dropStatus = <E extends object>(list: E[] | undefined): E[] =>
    (list ?? []).map((e) => {
      if (!('status' in e)) return e;
      const { status: _status, ...rest } = e as E & { status: unknown };
      return rest as E;
    });
  return {
    ...base,
    ...raw,
    version: 1,
    // Optional meeting/assessment times: a valid start + length pair is kept, a broken or half pair is dropped (untimed).
    iepMeetings: (raw.iepMeetings ?? []).map(normalizeTimedRecord),
    caseloadEvals: dropStatus(raw.caseloadEvals).map(normalizeTimedRecord),
    initialEvals: dropStatus(raw.initialEvals).map(normalizeTimedRecord),
    settings: {
      ...base.settings,
      ...s,
      palette: { ...base.settings.palette, ...s.palette },
      lists: { ...base.settings.lists, ...lists },
      progressDue: { ...base.settings.progressDue, ...s.progressDue },
      tracker: { ...base.settings.tracker, ...s.tracker },
      schoolDay: { ...base.settings.schoolDay, ...s.schoolDay },
      userName: typeof s.userName === 'string' ? s.userName : '',
      // Files from before the AISD ARD rules (no reevalArdDays yet) kept the old 30-day initial ARD default: AISD's is 20.
      ...(s.reevalArdDays === undefined && (s.initialIepDays === undefined || s.initialIepDays === 30) ? { initialIepDays: 20 } : {}),
    },
    availability: !raw.availability
      ? base.availability
      : isLegacyAvailability(raw.availability)
        ? migrateAvailability(raw.availability as unknown as LegacyAvailabilityRow[], raw.students ?? [])
        : // Saved rows carry a 15-minute grid for older releases and the 5-minute one in `fine` (availabilityStorage.ts).
          raw.availability.map(fromStoredRow),
    plannedSessions: raw.plannedSessions ?? [],
    calendarEvents: raw.calendarEvents ?? [],
    sessionDrafts: (raw.sessionDrafts ?? []).map(normalizeSessionDraft),
    sessionLogs: (raw.sessionLogs ?? []).map((l) => {
      const migrated = isLegacyLog(l)
        ? {
            ...l,
            groupId: l.groupId ?? '',
            groupNotes: l.groupNotes ?? '',
            goals: l.goals.some((g) => 'goal' in g)
              ? slotsToGoalScores(l.goals as unknown as LegacySlot[], goals, l.studentId, l.date)
              : l.goals,
          }
        : l.groupNotes === undefined
          ? { ...l, groupNotes: '' }
          : l;
      return normalizeSessionMeta(migrated);
    }),
  };
}
