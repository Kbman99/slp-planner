// Data model. Dates are local calendar dates stored as 'YYYY-MM-DD'; '' means unset.
// Every record has a stable `id` (see uid()). Records reference students by id.

export type ISODate = string;

export interface Caregiver {
  name: string;
  phone: string;
  email: string;
}

/** One row of the CASELOAD tab. */
export interface Student {
  /** Most recent first. Older planners have no saved IEPs. */
  ieps?: IepSnapshot[];
  iepSetting?: string;
  id: string;
  firstName: string;
  lastName: string;
  idNumber: string;
  dob: ISODate;
  teacher: string;
  grade: string;
  homeLanguage: string;
  interpreter: boolean;
  /** Meeting type this year: values from settings.lists.meetingType (Annual, Triennial, ...). */
  meetingType: string;
  annualDue: ISODate;
  triennialDue: ISODate;
  /**
   * Optional statutory annual review limit (365 days after the held annual review, 19 TAC §89.1055(b)).
   * Stored alongside the 1-day-earlier planner target in `annualDue` so reports/agenda/dashboard
   * don't treat the planner target as statutory overdue on the 365th day.
   */
  annualStatutoryDue?: ISODate;
  /**
   * Optional statutory three-year reevaluation limit (IDEA 34 CFR §300.303).
   * Stored alongside the 1-day-earlier planner target in `triennialDue` so reports/agenda/dashboard
   * don't treat the planner target as statutory overdue on the 3-year anniversary.
   */
  triennialStatutoryDue?: ISODate;
  serviceMinutes: number | null;
  /** settings.lists.perPeriod: Weekly | Monthly | Yearly | 3:1 Model | Consult only */
  perPeriod: string;
  sessionsPerPeriod: number | null;
  primaryEligibility: string;
  secondaryEligibility: string;
  speechOnly: boolean;
  caseManager: string;
  /** Optional Staff.id link when caseManager is not the SLP (non-speech-only students). */
  caseManagerStaffId?: string;
  services: string;
  goalAreas: string[];
  dismissed: boolean;
  /**
   * False when a student qualifies for speech but cannot start therapy sessions until enrolled.
   * Omitted / true means enrolled and receiving sessions. IEP/eval tracking still applies either way.
   */
  enrolled?: boolean;
  /** Optional date the student enrolled / became eligible to begin sessions. */
  enrolledDate?: ISODate;
  caregiver1: Caregiver;
  caregiver2: Caregiver;
  notes: string;
  /** HOW_ADDED_OPTIONS; '' = on caseload from start of year. */
  howAdded: string;
  dateAdded: ISODate;
  /** Transfers: day the student was verified as eligible; starts the 20-school-day IEP clock. */
  transferVerified?: ISODate;
  /** Transfers: school days absent since then (3 or more extend the deadline). */
  transferAbsences?: number | null;
  /** Transfers: day the IEP was adopted or developed; stops the clock. */
  transferIepDone?: ISODate;
  /** Link to the student's progress-report data folder/doc (PROGRESS REPORTS "LINK TO DATA"). */
  dataLink: string;
}

export type IepServices = Pick<Student, 'serviceMinutes' | 'sessionsPerPeriod' | 'perPeriod'
  | 'primaryEligibility' | 'secondaryEligibility' | 'speechOnly'> & { iepSetting: string };

export interface IepSnapshot extends IepServices {
  start: ISODate;
  end: ISODate;
  goalAreas: string[];
  goals: { id: string; goal: string; nickname: string; fullGoal: string; targets: string[] }[];
}

export const HOW_ADDED_OPTIONS = [
  'Returning',
  'My Initial Eval',
  'Transfer - In District',
  'Transfer - Out of District',
  'Other Evaluator',
  'Other',
] as const;

export interface IepChecklist {
  sentNotice: boolean;
  sendCaregiverInput: boolean;
  sendTeacherInput: boolean;
  caregiverInput: boolean;
  teacherInput: boolean;
  draftIep: boolean;
}

/** IEP MEETINGS tab. `person` is a student id or initial-eval id (see PersonRef). */
export interface IepMeeting {
  id: string;
  done: boolean;
  date: ISODate;
  person: string;
  /** settings.lists.iepStatus: Tentative | Confirmed */
  status: string;
  meetingType: string;
  checklist: IepChecklist;
  /** Prep checklist items marked "Not needed" (e.g. for Revisions or Re-evals). */
  checklistSkipped?: (keyof IepChecklist)[];
  ready: boolean;
  notes: string;
  /** Day the IEP from this meeting was finalized. */
  finalizedDate?: ISODate;
  /** Day the parent got a copy of it, and how (IEP_SENT_OPTIONS). */
  iepSentDate?: ISODate;
  iepSentHow?: string;
  /**
   * Optional local start of the meeting on `date`, minutes after midnight (0–1439). Stored only together with
   * `durationMinutes`; a meeting without both is untimed ("Time unset"). Never inferred for older records.
   */
  startMinute?: number;
  /** Optional meeting length in minutes; stored only together with `startMinute`. */
  durationMinutes?: number;
}

/** Ways a finished IEP reaches the parent, as the state asks districts to record. */
export const IEP_SENT_OPTIONS = ['Parent portal', 'Email', 'Mail', 'In person', 'Sent home with student'] as const;

export interface CaseloadEvalChecklist {
  consent: boolean;
  sendCaregiverInput: boolean;
  sendTeacherInput: boolean;
  caregiverInput: boolean;
  teacherInput: boolean;
  observation: boolean;
  testing: boolean;
  report: boolean;
  draftIep: boolean;
}

/** An additional testing date and optional time on an evaluation (when pulling a student more than once). */
export interface EvalAssessment {
  id?: string;
  date: ISODate;
  startMinute?: number;
  durationMinutes?: number;
}

/** CASELOAD EVALS tab (re-evals of students already on caseload). */
export interface CaseloadEval {
  id: string;
  studentId: string;
  reasons: string[];
  areasOfConcern: string[];
  consentDate: ISODate;
  peerReviewBy: ISODate;
  assessmentDate: ISODate;
  /** Extra testing dates & optional times beyond the primary `assessmentDate`. */
  additionalAssessments?: EvalAssessment[];
  /** Day the review of existing data (REED) was finished. */
  reedDate?: ISODate;
  /** What the REED decided (REED_OUTCOMES); '' or missing = not decided yet (treated like speech testing). */
  reedOutcome?: ReedOutcome;
  /**
   * Day the evaluation was locked (finalized). It resets the triennial (3 years − 1 day) and starts the
   * revision ARD deadline. With "other disciplines testing" it's the team's lock date, entered when known.
   */
  reportDate?: ISODate;
  /**
   * Optional local start of testing on `assessmentDate`, minutes after midnight (0–1439). Stored only together with
   * `durationMinutes`; without both the assessment is untimed. Never inferred for older records.
   */
  startMinute?: number;
  /** Optional testing length in minutes; stored only together with `startMinute`. */
  durationMinutes?: number;
  checklist: CaseloadEvalChecklist;
  ready: boolean;
  notes: string;
}

/** What a re-evaluation's REED decided. */
export type ReedOutcome = '' | 'noTesting' | 'speechTesting' | 'speechOnlyTesting' | 'otherTesting';
export const REED_OUTCOMES: { value: Exclude<ReedOutcome, ''>; label: string; hint: string }[] = [
  { value: 'noTesting', label: 'No testing needed', hint: 'The REED serves as the re-eval.' },
  { value: 'speechTesting', label: 'Speech and other testing', hint: 'You’re the support evaluator. The team’s locked report resets the triennial.' },
  { value: 'speechOnlyTesting', label: 'Speech testing only', hint: 'You’re the report manager. Locking the report resets the triennial.' },
  { value: 'otherTesting', label: 'Other testing only', hint: 'The team handles testing. You don’t need to complete a speech evaluation.' },
];

export interface InitialEvalChecklist extends CaseloadEvalChecklist {
  caseHistory: boolean;
}

/** INITIAL EVALS tab (students not yet on caseload). */
export interface InitialEval {
  id: string;
  firstName: string;
  lastName: string;
  /** District student ID for students not yet on caseload. */
  idNumber?: string;
  reason: string;
  dob: ISODate;
  teacher: string;
  grade: string;
  referrer: string;
  areasOfConcern: string[];
  referralDate: ISODate;
  consentDate: ISODate;
  peerReviewBy: ISODate;
  /** Eval due date; when '' the app uses the Texas school-day rule target. */
  evalDue: ISODate;
  assessmentDate: ISODate;
  /** Extra testing dates & optional times beyond the primary `assessmentDate`. */
  additionalAssessments?: EvalAssessment[];
  /**
   * Optional local start of testing on `assessmentDate`, minutes after midnight (0–1439). Stored only together with
   * `durationMinutes`; without both the assessment is untimed. Never inferred for older records.
   */
  startMinute?: number;
  /** Optional testing length in minutes; stored only together with `startMinute`. */
  durationMinutes?: number;
  /** Day the written report was finished; starts the 30 days to the initial ARD. */
  reportDate?: ISODate;
  /** Day the parent got a copy of the report. */
  reportSentDate?: ISODate;
  /** School days absent since consent (3 or more extend the legal deadline). */
  absences?: number | null;
  /** Private school, homeschool, or under 5 and not enrolled: absences don't extend the deadline. */
  notEnrolled?: boolean;
  /** Speech-only evaluation: the SLP is the report manager (5 school days before the legal date), else support evaluator (7). */
  speechOnly?: boolean;
  /** Eval indicates possible summer ESY need: overrides the 15th-school-day summer ARD deferral (19 TAC §89.1011). */
  summerEsy?: boolean;
  checklist: InitialEvalChecklist;
  ready: boolean;
  qualifies: string;
  caregiver1: Caregiver;
  caregiver2: Caregiver;
  notes: string;
  /** Set once "Add to caseload" created a Student from this eval. */
  addedStudentId: string;
}

export const DISMISSAL_REASONS = ['Dismissed from Speech', 'Moved / Withdrew', 'Other'] as const;

export interface Dismissal {
  id: string;
  studentId: string;
  date: ISODate;
  reason: string;
  notes: string;
}

export type Quarter = 'q1' | 'q2' | 'q3' | 'q4';
export const QUARTERS: Quarter[] = ['q1', 'q2', 'q3', 'q4'];

export interface ProgressReportMark {
  written: boolean;
  /** Put into the district system (e.g. Frontline). Undefined in older files falls back to `sent`. */
  entered?: boolean;
  /** Sent to caregiver (required only when the SLP is the case manager, i.e. speech-only students). */
  sent: boolean;
  notes: string;
}

/** PROGRESS REPORTS checkboxes, keyed by student id then quarter. */
export type ProgressReports = Record<string, Partial<Record<Quarter, ProgressReportMark>>>;

/** CAREGIVER CONTACT LOG. `person` is a student id or initial-eval id. */
export interface CaregiverContact {
  id: string;
  date: ISODate;
  person: string;
  /** Primary or comma-joined contact type string (kept in sync with `contactTypes` for compatibility). */
  contactType: string;
  /** Multiple contact types selected for the same day (e.g. Email, Phone, DocuSign). */
  contactTypes?: string[];
  notes: string;
}

export interface Staff {
  id: string;
  name: string;
  position: string;
  room: string;
  ext: string;
  email: string;
  phone?: string;
  building?: string;
}

export interface StaffContact {
  id: string;
  date: ISODate;
  staffId: string;
  /** Primary or comma-joined contact type string (kept in sync with `contactTypes` for compatibility). */
  contactType: string;
  /** Multiple contact types selected for the same day. */
  contactTypes?: string[];
  notes: string;
}

/** Contact types on a caregiver or staff contact record, handling both multi-select arrays and legacy single strings. */
export function contactTypesOf(c: { contactType?: string; contactTypes?: string[] }): string[] {
  if (Array.isArray(c.contactTypes) && c.contactTypes.length > 0) return c.contactTypes.filter(Boolean);
  if (!c.contactType) return [];
  return c.contactType
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const GOAL_NUMBERS = ['Goal 1', 'Goal 2', 'Goal 3', 'Goal 4', 'Goal 5'] as const;
export const GOAL_STATUSES = ['Active', 'Mastered', 'Discontinued'] as const;

/** One measurable sub-objective under a Goal (e.g., "/s/ initial" under a main /s/ goal). */
export interface GoalObjective {
  id: string;
  text: string;
  /** Separate notes specific to this objective (independent of the parent goal's notes). */
  notes: string;
  /** '' behaves like Active; also Mastered | Discontinued. */
  status: string;
  /** When it should be met; asked for from July 1, 2027. */
  timeframe?: string;
  /** Day it was added to the planner; missing when unknown (added before this was recorded). */
  createdAt?: ISODate;
}

export interface Goal {
  id: string;
  studentId: string;
  /** 'Goal 1'..'Goal 5' */
  goal: string;
  nickname: string;
  start: ISODate;
  end: ISODate;
  fullGoal: string;
  /** Separate notes on the goal itself (independent of each objective's notes). */
  notes?: string;
  /** Sub-objectives breaking the main goal into smaller pieces. */
  objectives?: GoalObjective[];
  /** '' behaves like Active */
  status: string;
  /** Day the status last became Mastered; '' or missing when not mastered (or mastered before this was recorded). */
  masteredOn?: ISODate;
  /** Phrase used in billing notes: "<Name> worked on <wording>". */
  sessionWording: string;
  /** True for articulation/phonology goals, where sound position (Initial/Medial/Final) applies in sessions. */
  isArticulation?: boolean;
  /** Day it was added to the planner; missing when unknown (imported, or added before this was recorded). */
  createdAt?: ISODate;
}

export const ATTENDANCE_OPTIONS = [
  'Present',
  'Makeup',
  'Student Absent',
  'SLP Absent',
  'School Event',
  'Student Unavailable',
  'Student Testing',
  'Early Release',
  'SLP Unavailable',
] as const;
export const SETTING_OPTIONS = ['Individual', 'Group', 'Push-In', 'Evaluation'] as const;
export const LEVEL_OPTIONS = [
  'Isolation',
  'Syllable',
  'Word',
  'Phrase',
  'Sentence',
  'Structured Conversation',
  'Conversation',
] as const;
/** Sound position in the word, for articulation targets. */
export const POSITION_OPTIONS = ['Initial', 'Medial', 'Final'] as const;
/** Levels where a sound position applies. */
export const POSITION_LEVELS: readonly string[] = ['Syllable', 'Word', 'Phrase', 'Sentence'];
/** A goal row's level as read in lists and exports: "Word · Initial". */
export const levelText = (g: { level: string; position?: string }) => [g.level, g.position].filter(Boolean).join(' · ');
export const RATING_OPTIONS = ['Emerging', 'Progressing', 'Nearly Mastered'] as const;
export const SUPPORT_OPTIONS = ['Independent', 'Minimal', 'Moderate', 'Maximal'] as const;

/** One objective's score and note recorded inside a session log. */
export interface ObjectiveScore {
  objectiveId: string;
  score: string;
  notes: string;
}

/** One goal worked on in a session. */
export interface GoalScore {
  /** Goal.id; '' = data recorded without picking a goal (old sheet rows). */
  goalId: string;
  /** Free text as typed: "80%", "8/10", "0.8", "42". Parse with parseScore(). */
  score: string;
  level: string;
  /** Where the target sound was (POSITION_OPTIONS); optional, only offered at POSITION_LEVELS. */
  position?: string;
  rating: string;
  support: string;
  /** Optional session note specific to this goal. */
  notes?: string;
  /** Optional per-objective scores and notes recorded in this session. */
  objectives?: ObjectiveScore[];
}

/**
 * Explicit link from a session log or draft back to the specific planned occurrence it came from.
 * Keyed by `planId` + `date` (original scheduled occurrence date, distinct from actual service date if edited).
 * `start` optionally snapshots the plan's start minute (0–1439) for display/context even if the plan later changes.
 */
export interface PlannedOccurrenceRef {
  /** PlannedSession.id */
  planId: string;
  /** Original scheduled occurrence date ('YYYY-MM-DD'). */
  date: ISODate;
  /** Optional snapshot of the plan's original start minute (0–1439, minutes after midnight). */
  start?: number;
}

/** SESSION LOGS tab. */
export interface SessionLog {
  id: string;
  billed: boolean;
  date: ISODate;
  /** Optional local start time in minutes after midnight (0–1439, e.g. 615 = 10:15 AM). Omitted when unknown/unset. */
  startMinute?: number | null;
  studentId: string;
  attendance: string;
  setting: string;
  minutes: number | null;
  /** Goals worked on, any number, in entry order. */
  goals: GoalScore[];
  notes: string;
  /** Notes shared by every student of a group session (the same text on each log of the group). */
  groupNotes: string;
  /** Shared by the per-student logs of one group session; '' for individual sessions. */
  groupId: string;
  /** Explicit planned occurrence this session fulfills, when started from a scheduled plan. */
  plannedOccurrence?: PlannedOccurrenceRef | null;
  /** The SLP's own billing note for a missed session (the Billing Log suggests one until this is written). */
  billingNote?: string;
}

export interface AgeCalcRow {
  id: string;
  dob: ISODate;
  evalDate: ISODate;
}

export interface AvailabilityCategory {
  id: string;
  name: string;
  color: string;
}

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/**
 * AVAILABILITY: one layer of the weekly schedule, a row of 15-minute slots starting at SCHEDULE_START (7:00).
 * Slot values: '' = nothing here (a grade row: free; a student row or a day: falls through to the layer below),
 * FREE_SLOT = free even where the layer below is busy, otherwise an AvailabilityCategory id (busy).
 * A student row stores only that student's differences from their grade's row.
 */
export interface AvailabilityRow {
  id: string;
  kind: 'grade' | 'student';
  /** The grade label ('' on student rows; a student's grade is read live from the caseload). */
  grade: string;
  /** Student.id on student rows; '' on grade rows and on an imported row that matched no student. */
  studentId: string;
  /** Only on a student row that matched no student: the name it came in with. */
  studentName?: string;
  /** The every-day schedule. */
  slots: string[];
  /** A weekday that differs: its own slots, '' falling through to `slots`. */
  days: Partial<Record<Weekday, string[]>>;
}

/** Per-occurrence participant overrides on a PlannedSession, keyed by occurrence ISO date ('YYYY-MM-DD'). */
export interface PlannedSessionParticipantException {
  /** Student IDs added to this single occurrence date only (does not alter the recurring template). */
  add?: string[];
  /** Student IDs removed from this single occurrence date only (does not alter the recurring template). */
  remove?: string[];
  /** True when the entire repeating occurrence on this date was moved/vacated, so later roster additions stay absent. */
  vacated?: boolean;
}

/** A session planned ahead: one date, or repeating every N weeks on the given weekdays. */
export interface PlannedSession {
  id: string;
  studentIds: string[];
  /** Start, in minutes after midnight (615 = 10:15). */
  start: number;
  minutes: number;
  /** First date; a one-off plan's only date. */
  date: ISODate;
  /** 0 = one-off, 1 = every week, 2 = every other week, … */
  everyWeeks: number;
  /** Weekdays a repeating plan falls on (empty = the first date's weekday). */
  weekdays: Weekday[];
  /** Last date a repeating plan runs ('' = through the school year's last day). */
  until: ISODate;
  setting: string;
  notes: string;
  /**
   * Optional per-occurrence participant overrides keyed by occurrence ISO date ('YYYY-MM-DD').
   * Omitted when a plan has no single-date exceptions so older data and template-only plans stay unchanged.
   */
  participantExceptions?: Record<ISODate, PlannedSessionParticipantException>;
}

export interface DropdownLists {
  grade: string[];
  meetingType: string[];
  perPeriod: string[];
  eligibility: string[];
  goalAreas: string[];
  iepStatus: string[];
  caseloadEvalReason: string[];
  areasOfConcern: string[];
  contactType: string[];
  initialEvalReason: string[];
}

export interface Palette {
  purple: string;
  pink: string;
  green: string;
  yellow: string;
  red: string;
  offWhite: string;
  blue: string;
  orange: string;
}

export interface TrackerSettings {
  /** First Monday of the school year (SESSION TRACKER "FIRST MONDAY"); weekly session counts start here. */
  firstMonday: ISODate;
  /** First instructional day of the school year, where legal school-day counts start; missing = First Monday. */
  firstDay?: ISODate;
  lastDay: ISODate;
  /** Session days per week (used to pro-rate the current week). */
  sessionDays: number;
  /** Mondays of weeks that are indirect-service weeks. */
  indirectWeeks: ISODate[];
  /** Mondays of weeks with no school. */
  noSchoolWeeks: ISODate[];
  /** Single days off inside a school week (holidays, staff days). */
  noSchoolDays: ISODate[];
  /** Weekdays with no school in any week (four-day weeks). */
  weeklyDaysOff?: Weekday[];
  /** First day of the next school year, for deadlines that carry over summer; missing = estimated. */
  nextFirstDay?: ISODate;
}

export interface Settings {
  /** The user's first name, used to greet them on the Dashboard ('' = greet without a name). */
  userName: string;
  palette: Palette;
  lists: DropdownLists;
  progressDue: Record<Quarter, ISODate>;
  tracker: TrackerSettings;
  /** Days from consent to caseload-eval IEP due date (sheet: 60). */
  caseloadEvalDays: number;
  /** District target: days from a locked initial eval to the initial ARD (AISD: 20; the legal limit is 30). */
  initialIepDays: number;
  /** District rule: days from a locked re-evaluation to the revision ARD (AISD: 30). */
  reevalArdDays: number;
  /** Color theme; 'system' follows the OS setting. */
  theme: 'light' | 'dark' | 'system';
  /**
   * Folder that receives a daily JSON backup ('' = off). Pointing it at a Google Drive /
   * OneDrive / iCloud synced folder gives off-computer backups.
   */
  backupFolder: string;
  /** With the app lock on: lock after this many idle minutes (0 = only on start). */
  autoLockMinutes: number;
  /** The school day the Availability grid shows, in minutes after midnight. */
  schoolDay: { start: number; end: number };
  /** School or district printed under the title of every report. */
  reportHeader?: string;
  /** Optional so existing planners do not automatically enter first-run setup. */
  gettingStarted?: { calendarReviewed: boolean; hidden: boolean };
  /** First-run popup tutorial has been entered or dismissed on this planner. */
  tutorialSeen?: boolean;
  lockOfferSeen?: boolean;
}

/** One student's part of a session being logged. */
export interface SessionDraftEntry {
  /** Existing log being edited; null for a new one. */
  logId: string | null;
  billed: boolean;
  studentId: string;
  attendance: string;
  goals: GoalScore[];
  notes: string;
}

export interface SessionDraftBody {
  groupId: string;
  date: ISODate;
  /** Optional local start time in minutes after midnight (0–1439). Omitted when unset. */
  startMinute?: number | null;
  setting: string;
  minutes: number | null;
  groupNotes: string;
  entries: SessionDraftEntry[];
  /** Logs being edited; any missing from entries on save are removed. */
  originalIds: string[];
  /** Explicit planned occurrence selected for this session, kept distinct from heuristic defaults and actual service date. */
  plannedOccurrence?: PlannedOccurrenceRef | null;
}

/** An unfinished session, saved as it is typed so it can be picked up again. */
export interface SessionDraft {
  id: string;
  draft: SessionDraftBody;
  activeIdx: number;
  /** Goals and objectives turned off for this session. */
  skippedGoals: string[];
  skippedObjectives: string[];
  /** Students taken out of the session, newest last, so removal can still be undone later. */
  removed: { entry: SessionDraftEntry; index: number; name: string }[];
}

export type CustomCalendarEventKind = 'testing' | 'meeting' | 'other';

/** A calendar block not tied to a therapy plan or ARD (e.g. initial-eval testing, staff meeting, consult). */
export interface CustomCalendarEvent {
  id: string;
  kind: CustomCalendarEventKind;
  title: string;
  date: ISODate;
  /** Local start, minutes after midnight (0–1439). */
  startMinute: number;
  /** Length in whole minutes. */
  durationMinutes: number;
  /** Optional caseload student or initial-eval id. */
  personId?: string;
  notes: string;
}

export interface AppData {
  version: 1;
  settings: Settings;
  students: Student[];
  iepMeetings: IepMeeting[];
  caseloadEvals: CaseloadEval[];
  initialEvals: InitialEval[];
  dismissals: Dismissal[];
  progressReports: ProgressReports;
  caregiverContacts: CaregiverContact[];
  staff: Staff[];
  staffContacts: StaffContact[];
  goals: Goal[];
  sessionLogs: SessionLog[];
  ageCalc: AgeCalcRow[];
  availabilityCategories: AvailabilityCategory[];
  availability: AvailabilityRow[];
  plannedSessions: PlannedSession[];
  /** General calendar events: testing blocks, non-ARD meetings, or other clinician blocks. */
  calendarEvents: CustomCalendarEvent[];
  /** Sessions started in the logger but not saved yet. */
  sessionDrafts: SessionDraft[];
}

/** Collections that hold arrays of records with `id`. */
export type CollectionKey = {
  [K in keyof AppData]: AppData[K] extends { id: string }[] ? K : never;
}[keyof AppData];
