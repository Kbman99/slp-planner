import {
  defaultSettings,
  emptyGoalScore,
  newCaseloadEval,
  newCalendarEvent,
  newGoal,
  newIepMeeting,
  newInitialEval,
  newPlannedSession,
  newSessionLog,
  newStudent,
  normalizeData,
} from './defaults';
import { UNSAVED_EDITS } from './saver';
import { toStoredData } from './availabilityStorage';
import { validISO } from './dates';
import { WEEKDAYS, type AppData, type CollectionKey } from './types';

/**
 * Reading a backup file. Everything is checked before the user is asked to confirm, because a restore replaces the
 * whole planner: a file that isn't a backup, or is damaged, must never get as far as "this will replace your data".
 * Files from every released version pass, including older record shapes, which normalizeData() converts.
 */

/** Why a file can't be restored, worded for the SLP. Never contains anything from the file itself. */
export class BackupFileError extends Error {}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => v !== null && typeof v === 'object' && !Array.isArray(v);

interface RecordCheck {
  /** What one record is called in a message. */
  label: string;
  /** Every version has written this list, even when empty, so a file without it isn't whole. */
  sinceFirstVersion: boolean;
  /** A blank record: fields that are present must hold the same kind of value. */
  shape: object;
  /** Fields the planner can't work without. */
  required: string[];
}

const contact = { date: '', contactType: '', contactTypes: [''], notes: '' };

const RECORDS: Record<CollectionKey, RecordCheck> = {
  students: { label: 'student', sinceFirstVersion: true, shape: newStudent(), required: ['firstName', 'lastName'] },
  iepMeetings: { label: 'meeting', sinceFirstVersion: true, shape: { ...newIepMeeting(), checklistSkipped: [''] }, required: ['date', 'person', 'checklist'] },
  caseloadEvals: { label: 'caseload evaluation', sinceFirstVersion: true, shape: { ...newCaseloadEval(), additionalAssessments: [{ date: '' }] }, required: ['studentId', 'checklist'] },
  initialEvals: { label: 'initial evaluation', sinceFirstVersion: true, shape: { ...newInitialEval(), additionalAssessments: [{ date: '' }] }, required: ['firstName', 'lastName', 'checklist'] },
  dismissals: { label: 'dismissal', sinceFirstVersion: true, shape: { studentId: '', date: '', reason: '', notes: '' }, required: ['studentId', 'date'] },
  caregiverContacts: { label: 'caregiver contact', sinceFirstVersion: true, shape: { ...contact, person: '' }, required: ['date', 'person'] },
  staff: { label: 'staff member', sinceFirstVersion: true, shape: { name: '', position: '', room: '', ext: '', email: '' }, required: ['name'] },
  staffContacts: { label: 'staff contact', sinceFirstVersion: true, shape: { ...contact, staffId: '' }, required: ['date', 'staffId'] },
  goals: { label: 'goal', sinceFirstVersion: true, shape: { ...newGoal(), objectives: [{ text: '', notes: '', status: '' }] }, required: ['studentId', 'goal'] },
  sessionLogs: { label: 'session log', sinceFirstVersion: true, shape: { ...newSessionLog(), goals: [{ ...emptyGoalScore(), goal: '', notes: '' }] }, required: ['studentId', 'date', 'goals'] },
  ageCalc: { label: 'age calculation', sinceFirstVersion: true, shape: { dob: '', evalDate: '' }, required: [] },
  availabilityCategories: { label: 'availability category', sinceFirstVersion: true, shape: { name: '', color: '' }, required: ['name', 'color'] },
  availability: { label: 'availability row', sinceFirstVersion: true, shape: { kind: '', grade: '', studentId: '', slots: [''] }, required: ['kind', 'slots'] },
  plannedSessions: { label: 'planned session', sinceFirstVersion: false, shape: newPlannedSession(), required: ['studentIds', 'start', 'minutes', 'date'] },
  calendarEvents: { label: 'calendar event', sinceFirstVersion: false, shape: newCalendarEvent(), required: ['kind', 'title', 'date', 'startMinute', 'durationMinutes'] },
  sessionDrafts: { label: 'unfinished session', sinceFirstVersion: false, shape: {}, required: ['draft'] },
};
const COLLECTIONS = Object.keys(RECORDS) as CollectionKey[];

/** The first field whose value isn't the kind the shape holds ('' when all fit). Fields missing from `value` are fine. */
function wrongField(shape: object, value: Json): string {
  for (const [key, want] of Object.entries(shape)) {
    const got = value[key];
    if (got === undefined) continue;
    if (Array.isArray(want)) {
      const ok = Array.isArray(got) && got.every((v) => (isObject(want[0]) ? isObject(v) && !wrongField(want[0], v) : typeof v === 'string'));
      if (!ok) return key;
    } else if (want === null || typeof want === 'number') {
      // A number left blank is stored as null.
      if (got !== null && typeof got !== 'number') return key;
    } else if (isObject(want)) {
      if (!isObject(got)) return key;
      const inner = wrongField(want, got);
      if (inner) return `${key}.${inner}`;
    } else if (typeof got !== typeof want) return key;
  }
  return '';
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isStringList = (v: unknown) => Array.isArray(v) && v.every(isString);

function validIeps(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  let newerStart = '';
  for (const iep of value) {
    if (!isObject(iep) || !isString(iep.start) || !isString(iep.end) ||
        !validISO(iep.start) || !validISO(iep.end) || iep.start >= iep.end ||
        (newerStart && iep.end > newerStart) ||
        ![iep.serviceMinutes, iep.sessionsPerPeriod].every(n => n === null || (typeof n === 'number' && Number.isFinite(n) && n >= 0)) ||
        ![iep.perPeriod, iep.iepSetting, iep.primaryEligibility, iep.secondaryEligibility].every(isString) ||
        typeof iep.speechOnly !== 'boolean' || !isStringList(iep.goalAreas) ||
        !Array.isArray(iep.goals) || !iep.goals.every(g => isObject(g) &&
          [g.id, g.goal, g.nickname, g.fullGoal].every(isString) && isStringList(g.targets))) return false;
    newerStart = iep.start;
  }
  return true;
}
const isIndex = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function wrongAvailabilityDaysField(days: unknown): string {
  if (days === undefined) return '';
  // Backup data comes from JSON.parse, so a non-array object here is a plain object.
  if (!isObject(days)) return 'days';
  for (const [day, slots] of Object.entries(days)) {
    if (!WEEKDAYS.some((weekday) => weekday === day)) return 'days';
    if (slots !== undefined && !isStringList(slots)) return `days.${day}`;
  }
  return '';
}

function wrongDraftEntryField(entry: unknown, path: string): string {
  if (!isObject(entry)) return path;
  if (!isString(entry.studentId) || !entry.studentId) return `${path}.studentId`;
  if (entry.logId !== null && !isString(entry.logId)) return `${path}.logId`;
  if (typeof entry.billed !== 'boolean') return `${path}.billed`;
  if (!isString(entry.attendance)) return `${path}.attendance`;
  if (!isString(entry.notes)) return `${path}.notes`;
  if (!Array.isArray(entry.goals)) return `${path}.goals`;
  for (const goal of entry.goals) {
    const goalPath = `${path}.goals`;
    if (!isObject(goal)) return goalPath;
    for (const field of ['goalId', 'score', 'level', 'rating', 'support']) {
      if (!isString(goal[field])) return `${goalPath}.${field}`;
    }
    if (goal.notes !== undefined && !isString(goal.notes)) return `${goalPath}.notes`;
    if (goal.objectives === undefined) continue;
    const objectivePath = `${goalPath}.objectives`;
    if (!Array.isArray(goal.objectives)) return objectivePath;
    for (const objective of goal.objectives) {
      if (!isObject(objective)) return objectivePath;
      for (const field of ['objectiveId', 'score', 'notes']) {
        if (!isString(objective[field])) return `${objectivePath}.${field}`;
      }
    }
  }
  return '';
}

function wrongSessionDraftField(rec: Json): string {
  const { draft } = rec;
  if (!isObject(draft)) return 'draft';
  if (!Array.isArray(draft.entries)) return 'draft.entries';
  for (const field of ['date', 'groupId', 'setting', 'groupNotes']) {
    if (!isString(draft[field])) return `draft.${field}`;
  }
  if (draft.minutes !== null && (typeof draft.minutes !== 'number' || !Number.isFinite(draft.minutes))) return 'draft.minutes';
  if (!isStringList(draft.originalIds)) return 'draft.originalIds';
  // Optional start time and planned occurrence metadata are handled by normalizeData().
  for (const entry of draft.entries) {
    const wrong = wrongDraftEntryField(entry, 'draft.entries');
    if (wrong) return wrong;
  }
  if (!isIndex(rec.activeIdx)) return 'activeIdx';
  if (!isStringList(rec.skippedGoals)) return 'skippedGoals';
  if (!isStringList(rec.skippedObjectives)) return 'skippedObjectives';
  if (!Array.isArray(rec.removed)) return 'removed';
  for (const removed of rec.removed) {
    if (!isObject(removed)) return 'removed';
    if (!isIndex(removed.index)) return 'removed.index';
    if (!isString(removed.name)) return 'removed.name';
    const wrong = wrongDraftEntryField(removed.entry, 'removed.entry');
    if (wrong) return wrong;
  }
  return '';
}

function checkRecords(key: CollectionKey, list: unknown[]) {
  const { label, shape, required } = RECORDS[key];
  const damaged = (i: number, what: string) =>
    new BackupFileError(`This backup is damaged: ${label} ${i + 1} of ${list.length} ${what}.`);
  const ids = new Set<string>();
  list.forEach((rec, i) => {
    if (!isObject(rec)) throw damaged(i, "can't be read");
    if (typeof rec.id !== 'string' || !rec.id) throw damaged(i, 'has no ID');
    if (ids.has(rec.id)) throw damaged(i, 'has the same ID as another one');
    ids.add(rec.id);
    const missing = required.find((field) => rec[field] === undefined);
    if (missing) throw damaged(i, `is missing its “${missing}”`);
    let wrong = key === 'sessionDrafts' ? wrongSessionDraftField(rec) : wrongField(shape, rec);
    if (!wrong && key === 'availability') wrong = wrongAvailabilityDaysField(rec.days);
    if (!wrong && key === 'students' && !validIeps(rec.ieps)) wrong = 'ieps';
    if (!wrong && key === 'students' && rec.iepSetting !== undefined && !isString(rec.iepSetting)) wrong = 'iepSetting';
    if (wrong) throw damaged(i, `has a “${wrong}” value that can't be read`);
  });
}

const NOT_A_BACKUP = "This file isn't an SLP Planner backup. Choose a .json file made with Export backup or by automatic backups.";

/** The planner data in a backup's JSON (already unsealed). Throws BackupFileError. */
export function readBackup(text: string): AppData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BackupFileError("This file can't be read. It may not be a backup, or it may not have finished copying or downloading.");
  }
  if (!isObject(raw) || !isObject(raw.settings) || !(['students', 'goals', 'sessionLogs'] as const).some((c) => Array.isArray(raw[c])))
    throw new BackupFileError(NOT_A_BACKUP);
  if (typeof raw.version === 'number' && raw.version > 1)
    throw new BackupFileError('This backup was made by a newer version of SLP Planner. Update the app, then restore it.');
  if (raw.version !== undefined && raw.version !== 1) throw new BackupFileError(NOT_A_BACKUP);
  for (const c of COLLECTIONS) {
    const list = raw[c];
    if (list === undefined && !RECORDS[c].sinceFirstVersion) continue;
    if (!Array.isArray(list)) throw new BackupFileError(`This backup is damaged: its ${RECORDS[c].label} list is missing or can't be read.`);
    checkRecords(c, list);
  }
  const marks = raw.progressReports;
  if (marks !== undefined && !(isObject(marks) && Object.values(marks).every((m) => isObject(m) && Object.values(m).every(isObject))))
    throw new BackupFileError("This backup is damaged: its progress report marks can't be read.");
  const setting = wrongField(defaultSettings(), raw.settings);
  if (setting) throw new BackupFileError(`This backup is damaged: the “${setting}” setting can't be read.`);
  try {
    return normalizeData(raw as Partial<AppData>);
  } catch {
    throw new BackupFileError("This backup is damaged: its records can't be read.");
  }
}

/**
 * The planner as backup file text. Availability rows carry the 15-minute grid older releases read alongside the
 * 5-minute one (availabilityStorage.ts), and `version` stays 1, so an older release can still restore the file.
 */
export const backupText = (d: AppData, space?: number): string => JSON.stringify(toStoredData(d), null, space);

/** True for a backup made with the app lock on, which needs its password before readBackup(). */
export function isSealedBackup(text: string): boolean {
  try {
    const raw: unknown = JSON.parse(text);
    return isObject(raw) && raw.slpPlanner === 'encrypted-backup';
  } catch {
    return false;
  }
}

/** What a dataset holds, leaving out anything there is none of; empty for a planner with no records yet. */
export function recordCounts(d: AppData): { label: string; count: number }[] {
  const n = (count: number, one: string, many = `${one}s`) => ({ label: count === 1 ? one : many, count });
  return [
    n(d.students.length, 'student'),
    n(d.goals.length, 'goal'),
    n(d.sessionLogs.length, 'session log'),
    n(d.plannedSessions.length, 'planned session'),
    n(d.sessionDrafts.length, 'unfinished session'),
    n(d.iepMeetings.length, 'meeting'),
    n(d.caseloadEvals.length + d.initialEvals.length, 'evaluation'),
    n(d.dismissals.length, 'dismissal'),
    n(Object.values(d.progressReports).reduce((sum, marks) => sum + Object.keys(marks).length, 0), 'progress report mark'),
    n(d.caregiverContacts.length + d.staffContacts.length, 'contact log entry', 'contact log entries'),
    n(d.staff.length, 'staff member'),
    n(d.ageCalc.length, 'age calculation'),
  ].filter((c) => c.count > 0);
}

export const countsText = (d: AppData, none: string) =>
  recordCounts(d)
    .map((c) => `${c.count.toLocaleString()} ${c.label}`)
    .join(', ') || none;

/** Why a restore, import or erase didn't happen. Each of these leaves the current planner as it was. */
export function replaceFailureMessage(e: unknown): string {
  const text = String(e);
  if (text.includes(UNSAVED_EDITS))
    return "Nothing was replaced, because your latest changes couldn't be saved first. They are still here. Use Try again at the top of the page, then repeat this.";
  if (text.includes('RECOVERY_COPY_FAILED'))
    return "Nothing was replaced, because a safety copy of your current planner couldn't be made. Check that this computer has free space, then try again.";
  return "That didn't work, and nothing was replaced. Your current planner is as it was. Please try again.";
}
