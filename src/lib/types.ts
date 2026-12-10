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
  /** Link to the student's progress-report data folder/doc (PROGRESS REPORTS "LINK TO DATA"). */
  dataLink: string;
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
  ready: boolean;
  notes: string;
}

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

/** CASELOAD EVALS tab (re-evals of students already on caseload). */
export interface CaseloadEval {
  id: string;
  studentId: string;
  reasons: string[];
  areasOfConcern: string[];
  consentDate: ISODate;
  peerReviewBy: ISODate;
  assessmentDate: ISODate;
  checklist: CaseloadEvalChecklist;
  ready: boolean;
  notes: string;
}

export interface InitialEvalChecklist extends CaseloadEvalChecklist {
  caseHistory: boolean;
}

export const QUALIFIES_OPTIONS = ['Yes - my caseload', 'Yes - not mine', 'No'] as const;

/** INITIAL EVALS tab (students not yet on caseload). */
export interface InitialEval {
  id: string;
  firstName: string;
  lastName: string;
  reason: string;
  dob: ISODate;
  teacher: string;
  grade: string;
  referrer: string;
  areasOfConcern: string[];
  referralDate: ISODate;
  consentDate: ISODate;
  peerReviewBy: ISODate;
  /** Eval due date; when '' the app shows consentDate + settings.initialEvalDays. */
  evalDue: ISODate;
  assessmentDate: ISODate;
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
  contactType: string;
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
  contactType: string;
  notes: string;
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
  rating: string;
  support: string;
  /** Optional session note specific to this goal. */
  notes?: string;
  /** Optional per-objective scores and notes recorded in this session. */
  objectives?: ObjectiveScore[];
}

/** SESSION LOGS tab. */
export interface SessionLog {
  id: string;
  billed: boolean;
  date: ISODate;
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
  /** First Monday of the school year (SESSION TRACKER "FIRST MONDAY"). */
  firstMonday: ISODate;
  lastDay: ISODate;
  /** Session days per week (used to pro-rate the current week). */
  sessionDays: number;
  /** Mondays of weeks that are indirect-service weeks. */
  indirectWeeks: ISODate[];
  /** Mondays of weeks with no school. */
  noSchoolWeeks: ISODate[];
}

export interface Settings {
  /** The user's first name, used to greet them on the Dashboard ('' = greet without a name). */
  userName: string;
  palette: Palette;
  lists: DropdownLists;
  progressDue: Record<Quarter, ISODate>;
  tracker: TrackerSettings;
  /** Days from consent to initial eval due date (sheet header: 40). */
  initialEvalDays: number;
  /** Days from consent to caseload-eval IEP due date (sheet: 60). */
  caseloadEvalDays: number;
  /** Days added to initial eval due date to get the IEP due date for Initial meetings (sheet: 30). */
  initialIepDays: number;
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
  /** Optional so existing planners do not automatically enter first-run setup. */
  gettingStarted?: { calendarReviewed: boolean; hidden: boolean };
  /** First-run popup tutorial has been entered or dismissed on this planner. */
  tutorialSeen?: boolean;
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
}

/** Collections that hold arrays of records with `id`. */
export type CollectionKey = {
  [K in keyof AppData]: AppData[K] extends { id: string }[] ? K : never;
}[keyof AppData];
