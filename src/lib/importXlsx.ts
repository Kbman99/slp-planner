// Import the user's Google Sheets planner (File → Download → .xlsx) into AppData.
// Columns are located by their header text (with the sheet's layout as the expected positions),
// so small column moves in the user's copy still import. Computed columns are ignored.
import * as XLSX from 'xlsx';
import type {
  AppData,
  AvailabilityCategory,
  Caregiver,
  DropdownLists,
  Palette,
  ProgressReportMark,
  Quarter,
  Settings,
  Staff,
} from './types';
import { QUALIFIES_OPTIONS } from './types';
import {
  defaultAvailabilityCategories,
  emptyData,
  newCaseloadEval,
  newGoal,
  newIepMeeting,
  newInitialEval,
  newSessionLog,
  slotsToGoalScores,
  newStudent,
  normalizeData,
  uid,
} from './defaults';
import { fullName } from './people';
import { parseISO } from './dates';
import { SHEET_SLOT_COUNT, migrateAvailability, type LegacyAvailabilityRow } from './schedule';

export interface ImportCount {
  label: string;
  count: number;
}

export interface ImportValidation {
  /** True when the workbook matches the SLP Planner layout and can safely be imported. */
  ok: boolean;
  /** Blocking problems that stop the import so existing data isn't wiped by a wrong/broken file. */
  errors: string[];
  /** Non-blocking issues the user should review (skipped tabs/columns, unreadable dates, unmatched names). */
  warnings: string[];
  /** Helpful adjustments made automatically during import. */
  notes: string[];
  counts: ImportCount[];
  tabsFound: string[];
  tabsMissing: string[];
}

type Cell = XLSX.CellObject | undefined;

// ---------- cell readers ----------

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function validYMD(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return ymd(y, m, d);
}

/** JS Date from SheetJS → calendar date. Works whether SheetJS built it as UTC or local midnight. */
function isoFromDate(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const t = new Date(d.getTime() + 12 * 3_600_000);
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Excel serial day number → calendar date (1900 date system). */
function isoFromSerial(n: number): string {
  if (!Number.isFinite(n) || n < 1) return '';
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000);
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function isoFromString(s: string): string {
  const t = s.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return validYMD(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) {
    let y = +m[3];
    if (m[3].length === 2) y += y < 70 ? 2000 : 1900;
    return validYMD(y, +m[1], +m[2]);
  }
  return '';
}

function dateOf(c: Cell): string {
  if (!c || c.v == null) return '';
  const v = c.v;
  if (v instanceof Date) return isoFromDate(v);
  if (typeof v === 'number') return isoFromSerial(v);
  if (typeof v === 'string') return isoFromString(v);
  return '';
}

function textOf(c: Cell): string {
  if (!c || c.v == null) return '';
  const v = c.v;
  if (v instanceof Date) return isoFromDate(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : '';
  if (typeof v === 'number') {
    // Keep percentages as the user saw them ("80%"), other numbers as typed.
    if (typeof c.z === 'string' && c.z.includes('%') && c.w) return c.w.trim();
    return String(v);
  }
  return String(v).trim();
}

function boolOf(c: Cell): boolean {
  if (!c || c.v == null) return false;
  const v = c.v;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return /^(true|yes|y|x|✓|✔|✅)$/i.test(String(v).trim());
}

function numOf(c: Cell): number | null {
  if (!c || c.v == null || c.v === '') return null;
  const v = c.v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const n = parseFloat(v.replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const multiOf = (c: Cell): string[] =>
  textOf(c)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** Hyperlink target of a cell, or its text when that already looks like a URL. */
function linkOf(c: Cell): string {
  const target = c?.l?.Target;
  // '#Sheet!A1' targets are links within the workbook, not data links.
  if (target && !target.startsWith('#')) return target;
  const t = textOf(c);
  return /^(https?:|mailto:|www\.)/i.test(t) ? t : '';
}

/** Solid fill color of a cell as '#RRGGBB' (needs cellStyles), or ''. */
function fillOf(c: Cell): string {
  const s = c?.s as { patternType?: string; fgColor?: { rgb?: string } } | undefined;
  if (!s || s.patternType === 'none') return '';
  const rgb = s.fgColor?.rgb;
  if (!rgb || !/^[0-9a-f]{6,8}$/i.test(rgb)) return '';
  return '#' + rgb.slice(-6).toUpperCase();
}

// ---------- sheet helpers ----------

const normHeader = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9%]+/g, ' ')
    .trim();

const nameKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

class Tab {
  readonly ws: XLSX.WorkSheet;
  readonly name: string;
  readonly lastRow: number; // 1-based
  readonly lastCol: number; // 0-based
  private headers = new Map<number, string>();
  headerRow = 0;

  constructor(ws: XLSX.WorkSheet, name: string) {
    this.ws = ws;
    this.name = name;
    const ref = ws['!ref'];
    const range = ref ? XLSX.utils.decode_range(ref) : { e: { r: -1, c: -1 } };
    this.lastRow = range.e.r + 1;
    this.lastCol = range.e.c;
  }

  /** Cell at a 1-based row and 0-based column. */
  at(row: number, col: number): Cell {
    return this.ws[XLSX.utils.encode_cell({ r: row - 1, c: col })] as Cell;
  }

  cell(addr: string): Cell {
    return this.ws[addr] as Cell;
  }

  /** Use `row` as the header row, or search rows 1..12 for one containing `probe`. */
  useHeader(row: number, probe: string): boolean {
    const want = normHeader(probe);
    const has = (r: number) => {
      for (let c = 0; c <= this.lastCol; c++) if (normHeader(textOf(this.at(r, c))) === want) return true;
      return false;
    };
    let found = has(row) ? row : 0;
    for (let r = 1; !found && r <= Math.min(12, this.lastRow); r++) if (has(r)) found = r;
    if (!found) return false;
    this.headerRow = found;
    this.headers.clear();
    for (let c = 0; c <= this.lastCol; c++) {
      const h = normHeader(textOf(this.at(found, c)));
      if (h) this.headers.set(c, h);
    }
    return true;
  }

  /**
   * Column index for a header: exact match first, then prefix match; ties resolved by the
   * expected column letter. Returns -1 when absent.
   */
  col(header: string, expected: string): number {
    const want = normHeader(header);
    const exp = XLSX.utils.decode_col(expected);
    const pick = (cands: number[]) =>
      cands.length ? cands.reduce((a, b) => (Math.abs(b - exp) < Math.abs(a - exp) ? b : a)) : -1;
    const exact: number[] = [];
    const prefix: number[] = [];
    for (const [c, h] of this.headers) {
      if (h === want) exact.push(c);
      else if (h.startsWith(want)) prefix.push(c);
    }
    return exact.length ? pick(exact) : pick(prefix);
  }
}

// ---------- importer ----------

const CHECK_KEYS_CASELOAD_EVAL = [
  'consent',
  'sendCaregiverInput',
  'sendTeacherInput',
  'caregiverInput',
  'teacherInput',
  'observation',
  'testing',
  'report',
  'draftIep',
] as const;

export function importFromXlsx(
  bytes: ArrayBuffer,
  settings?: Settings,
): { data: AppData; report: string[]; validation: ImportValidation } {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true, cellStyles: true });
  const base = emptyData();
  const data: AppData = { ...base, settings: settings ? normalizeData({ settings }).settings : base.settings };
  const errors: string[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  const tabsFound: string[] = [];
  const tabsMissing: string[] = [];
  const unmatched = new Map<string, Set<string>>(); // name → tabs
  const badDates = new Map<string, { count: number; sample: string }>();

  const tabNames = new Map(wb.SheetNames.map((n) => [normHeader(n), n]));
  const tab = (name: string): Tab | null => {
    const real = tabNames.get(normHeader(name));
    if (!real) {
      tabsMissing.push(name);
      warnings.push(`Tab "${name}" was not found and was skipped.`);
      return null;
    }
    tabsFound.push(real);
    return new Tab(wb.Sheets[real], real);
  };
  /** Open a tab and locate its header row; null (with a warning) when either is missing. */
  const open = (name: string, headerRow: number, probe: string): Tab | null => {
    const t = tab(name);
    if (!t) return null;
    if (!t.useHeader(headerRow, probe)) {
      warnings.push(`${t.name}: header row not found (expected "${probe}") — tab skipped.`);
      return null;
    }
    return t;
  };
  /** Resolve columns; reports missing ones. */
  const cols = <K extends string>(t: Tab, spec: Record<K, [string, string]>): Record<K, number> => {
    const out = {} as Record<K, number>;
    const missing: string[] = [];
    for (const k of Object.keys(spec) as K[]) {
      const [h, letter] = spec[k];
      out[k] = t.col(h, letter);
      if (out[k] < 0) missing.push(h);
    }
    if (missing.length) warnings.push(`${t.name}: column(s) not found: ${missing.join(', ')}.`);
    return out;
  };
  /** Read a date cell; if non-empty text cannot be parsed as a date, record a validation warning. */
  const readDate = (t: Tab, r: number, colIdx: number, colLabel: string): string => {
    if (colIdx < 0) return '';
    const c = t.at(r, colIdx);
    const iso = dateOf(c);
    if (!iso && c && c.v != null && c.v !== '') {
      const raw = textOf(c);
      if (raw && !/^[-—–n/a]+$/i.test(raw)) {
        const key = `${t.name} → ${colLabel}`;
        const cur = badDates.get(key);
        if (cur) cur.count++;
        else badDates.set(key, { count: 1, sample: `row ${r}: "${raw}"` });
      }
    }
    return iso;
  };
  const noteUnmatched = (name: string, tabName: string) => {
    const set = unmatched.get(name) ?? new Set<string>();
    set.add(tabName);
    unmatched.set(name, set);
  };
  const caregiver = (t: Tab, r: number, n: number, p: number, e: number): Caregiver => ({
    name: textOf(t.at(r, n)),
    phone: textOf(t.at(r, p)),
    email: textOf(t.at(r, e)),
  });

  // ----- 🔒CUSTOMIZE: palette + dropdown lists -----
  const cust = tab('🔒CUSTOMIZE');
  if (cust) {
    const keys: (keyof Palette)[] = ['purple', 'pink', 'green', 'yellow', 'red', 'offWhite', 'blue', 'orange'];
    const palette = { ...data.settings.palette };
    keys.forEach((k, i) => {
      const v = textOf(cust.at(5, 1 + i));
      if (/^#?[0-9a-f]{6}$/i.test(v)) palette[k] = (v.startsWith('#') ? v : '#' + v).toUpperCase();
    });
    const listCols: [keyof DropdownLists, string][] = [
      ['grade', 'B'],
      ['meetingType', 'C'],
      ['perPeriod', 'D'],
      ['eligibility', 'E'],
      ['goalAreas', 'F'],
      ['iepStatus', 'H'],
      ['caseloadEvalReason', 'K'],
      ['areasOfConcern', 'L'],
      ['contactType', 'N'],
      ['initialEvalReason', 'Q'],
    ];
    const lists = { ...data.settings.lists };
    for (const [key, letter] of listCols) {
      const c = XLSX.utils.decode_col(letter);
      const vals: string[] = [];
      for (let r = 12; r <= cust.lastRow; r++) {
        const v = textOf(cust.at(r, c));
        if (v && !vals.includes(v)) vals.push(v);
      }
      if (vals.length) lists[key] = vals;
    }
    data.settings = { ...data.settings, palette, lists };
  }

  // ----- CASELOAD -----
  const studentByName = new Map<string, string>();
  const caseload = open('CASELOAD', 4, 'FIRST NAME');
  if (caseload) {
    const t = caseload;
    const c = cols(t, {
      first: ['FIRST NAME', 'B'],
      last: ['LAST NAME', 'C'],
      idNumber: ['ID NUMBER', 'D'],
      dob: ['DOB', 'E'],
      teacher: ['TEACHER', 'F'],
      grade: ['GRADE', 'G'],
      language: ['HOME LANGUAGE', 'H'],
      interpreter: ['INTERPRETER', 'I'],
      meetingType: ['MEETING TYPE', 'J'],
      annual: ['ANNUAL IEP DUE DATE', 'K'],
      triennial: ['TRIENNIAL IEP DUE DATE', 'L'],
      minutes: ['SERVICE MINUTES', 'M'],
      perPeriod: ['PER PERIOD', 'N'],
      sessions: ['SESSIONS PER PERIOD', 'O'],
      primary: ['PRIMARY ELIGIBILITY', 'P'],
      secondary: ['SECONDARY ELIGIBILITY', 'Q'],
      speechOnly: ['SPEECH ONLY', 'R'],
      caseManager: ['CASE MANAGER', 'S'],
      services: ['SERVICES', 'T'],
      goalAreas: ['GOAL AREAS', 'U'],
      dismissed: ['DISMISSED', 'V'],
      cg1n: ['CAREGIVER NAME 1', 'W'],
      cg1p: ['CAREGIVER PHONE 1', 'X'],
      cg1e: ['CAREGIVER EMAIL 1', 'Y'],
      cg2n: ['CAREGIVER NAME 2', 'Z'],
      cg2p: ['CAREGIVER PHONE 2', 'AA'],
      cg2e: ['CAREGIVER EMAIL 2', 'AB'],
      notes: ['NOTES', 'AC'],
      howAdded: ['HOW ADDED', 'AD'],
      dateAdded: ['DATE ADDED', 'AE'],
    });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const firstName = textOf(t.at(r, c.first));
      const lastName = textOf(t.at(r, c.last));
      if (!firstName && !lastName) continue;
      const s = {
        ...newStudent(),
        firstName,
        lastName,
        idNumber: textOf(t.at(r, c.idNumber)),
        dob: readDate(t, r, c.dob, 'DOB'),
        teacher: textOf(t.at(r, c.teacher)),
        grade: textOf(t.at(r, c.grade)),
        homeLanguage: textOf(t.at(r, c.language)),
        interpreter: boolOf(t.at(r, c.interpreter)),
        meetingType: textOf(t.at(r, c.meetingType)),
        annualDue: readDate(t, r, c.annual, 'Annual IEP due date'),
        triennialDue: readDate(t, r, c.triennial, 'Triennial IEP due date'),
        serviceMinutes: numOf(t.at(r, c.minutes)),
        perPeriod: textOf(t.at(r, c.perPeriod)),
        sessionsPerPeriod: numOf(t.at(r, c.sessions)),
        primaryEligibility: textOf(t.at(r, c.primary)),
        secondaryEligibility: textOf(t.at(r, c.secondary)),
        speechOnly: boolOf(t.at(r, c.speechOnly)),
        caseManager: textOf(t.at(r, c.caseManager)),
        services: textOf(t.at(r, c.services)),
        goalAreas: multiOf(t.at(r, c.goalAreas)),
        dismissed: boolOf(t.at(r, c.dismissed)),
        caregiver1: caregiver(t, r, c.cg1n, c.cg1p, c.cg1e),
        caregiver2: caregiver(t, r, c.cg2n, c.cg2p, c.cg2e),
        notes: textOf(t.at(r, c.notes)),
        howAdded: textOf(t.at(r, c.howAdded)),
        dateAdded: readDate(t, r, c.dateAdded, 'Date added'),
      };
      data.students.push(s);
      const key = nameKey(fullName(s));
      if (studentByName.has(key)) warnings.push(`CASELOAD: duplicate name "${fullName(s)}" (row ${r}); references go to the first.`);
      else studentByName.set(key, s.id);
    }
  }

  // ----- INITIAL EVALS (before anything that references people) -----
  const evalByName = new Map<string, string>();
  const initial = open('INITIAL EVALS', 4, 'FIRST NAME');
  if (initial) {
    const t = initial;
    const c = cols(t, {
      first: ['FIRST NAME', 'D'],
      last: ['LAST NAME', 'E'],
      reason: ['REASON FOR EVALUATION', 'G'],
      dob: ['DOB', 'H'],
      teacher: ['TEACHER', 'I'],
      grade: ['GRADE', 'J'],
      referrer: ['REFERRER', 'K'],
      areas: ['AREA S OF CONCERN', 'L'],
      referral: ['REFERRAL DATE', 'M'],
      consent: ['DATE CONSENT RECEIVED', 'N'],
      peer: ['SEND FOR PEER REVIEW', 'O'],
      evalDue: ['EVAL DUE DATE', 'P'],
      assessment: ['DATE ASSESSMENT ADMINISTERED', 'Q'],
      consentCk: ['CONSENT TO EVAL', 'T'],
      sendCg: ['SEND CAREGIVER INPUT', 'U'],
      sendTe: ['SEND TEACHER INPUT', 'V'],
      caseHistory: ['CASE HISTORY', 'W'],
      cgInput: ['CAREGIVER INPUT', 'X'],
      teInput: ['TEACHER INPUT', 'Y'],
      observation: ['CLASSROOM OBSERVATION', 'Z'],
      testing: ['COMPLETE TESTING', 'AA'],
      report: ['WRITE REPORT', 'AB'],
      draftIep: ['WRITE DRAFT IEP', 'AC'],
      ready: ['I M READY', 'AD'],
      qualifies: ['QUALIFIES FOR SPEECH', 'AE'],
      cg1n: ['CAREGIVER NAME 1', 'AF'],
      cg1p: ['CAREGIVER PHONE 1', 'AG'],
      cg1e: ['CAREGIVER EMAIL 1', 'AH'],
      cg2n: ['CAREGIVER NAME 2', 'AI'],
      cg2p: ['CAREGIVER PHONE 2', 'AJ'],
      cg2e: ['CAREGIVER EMAIL 2', 'AK'],
      notes: ['NOTES', 'AL'],
    });
    const days = /(\d+)\s*DAYS/.exec(normHeader(textOf(t.at(t.headerRow, c.evalDue))));
    if (days) data.settings = { ...data.settings, initialEvalDays: +days[1] };
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const firstName = textOf(t.at(r, c.first));
      const lastName = textOf(t.at(r, c.last));
      if (!firstName && !lastName) continue;
      const dueCell = t.at(r, c.evalDue);
      let qualifies = textOf(t.at(r, c.qualifies));
      if (/^yes$/i.test(qualifies)) {
        qualifies = QUALIFIES_OPTIONS[0];
        notes.push(`INITIAL EVALS: "${firstName} ${lastName}" qualifies "Yes" mapped to "${qualifies}".`);
      }
      const ev = newInitialEval();
      const e = {
        ...ev,
        firstName,
        lastName,
        reason: textOf(t.at(r, c.reason)),
        dob: dateOf(t.at(r, c.dob)),
        teacher: textOf(t.at(r, c.teacher)),
        grade: textOf(t.at(r, c.grade)),
        referrer: textOf(t.at(r, c.referrer)),
        areasOfConcern: multiOf(t.at(r, c.areas)),
        referralDate: dateOf(t.at(r, c.referral)),
        consentDate: dateOf(t.at(r, c.consent)),
        peerReviewBy: dateOf(t.at(r, c.peer)),
        // A formula here is the sheet's default (consent + N days); only typed overrides are kept.
        evalDue: dueCell?.f ? '' : dateOf(dueCell),
        assessmentDate: dateOf(t.at(r, c.assessment)),
        checklist: {
          consent: boolOf(t.at(r, c.consentCk)),
          sendCaregiverInput: boolOf(t.at(r, c.sendCg)),
          sendTeacherInput: boolOf(t.at(r, c.sendTe)),
          caseHistory: boolOf(t.at(r, c.caseHistory)),
          caregiverInput: boolOf(t.at(r, c.cgInput)),
          teacherInput: boolOf(t.at(r, c.teInput)),
          observation: boolOf(t.at(r, c.observation)),
          testing: boolOf(t.at(r, c.testing)),
          report: boolOf(t.at(r, c.report)),
          draftIep: boolOf(t.at(r, c.draftIep)),
        },
        ready: boolOf(t.at(r, c.ready)),
        qualifies,
        caregiver1: caregiver(t, r, c.cg1n, c.cg1p, c.cg1e),
        caregiver2: caregiver(t, r, c.cg2n, c.cg2p, c.cg2e),
        notes: textOf(t.at(r, c.notes)),
        // Already on the caseload under the same name → linked, so it isn't listed twice.
        addedStudentId: studentByName.get(nameKey(`${firstName} ${lastName}`)) ?? '',
      };
      data.initialEvals.push(e);
      const key = nameKey(fullName(e));
      if (!evalByName.has(key)) evalByName.set(key, e.id);
    }
  }

  /** Caseload student id for a "First Last" cell; records unmatched names. */
  const studentRef = (name: string, tabName: string): string => {
    if (!name) return '';
    const id = studentByName.get(nameKey(name));
    if (!id) noteUnmatched(name, tabName);
    return id ?? '';
  };
  /** Student or initial-eval id (IEP meetings, caregiver contacts). */
  const personRef = (name: string, tabName: string): string => {
    if (!name) return '';
    const key = nameKey(name);
    const id = studentByName.get(key) ?? evalByName.get(key);
    if (!id) noteUnmatched(name, tabName);
    return id ?? '';
  };

  // ----- IEP MEETINGS -----
  const iep = open('IEP MEETINGS', 4, 'MEETING DATE');
  if (iep) {
    const t = iep;
    const c = cols(t, {
      done: ['DONE', 'E'],
      date: ['MEETING DATE', 'F'],
      student: ['STUDENT', 'G'],
      status: ['STATUS', 'H'],
      type: ['MEETING TYPE', 'J'],
      sentNotice: ['SENT NOTICE', 'L'],
      sendCg: ['SEND CAREGIVER INPUT FORM', 'M'],
      sendTe: ['SEND TEACHER INPUT FORM', 'N'],
      cgInput: ['CAREGIVER INPUT', 'O'],
      teInput: ['TEACHER INPUT', 'P'],
      draft: ['DRAFT IEP DONE', 'Q'],
      ready: ['I M READY', 'R'],
      notes: ['NOTES', 'S'],
    });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const date = readDate(t, r, c.date, 'Meeting date');
      const name = textOf(t.at(r, c.student));
      const status = textOf(t.at(r, c.status));
      const meetingType = textOf(t.at(r, c.type));
      const notes = textOf(t.at(r, c.notes));
      if (!date && !name && !status && !meetingType && !notes) continue;
      data.iepMeetings.push({
        ...newIepMeeting(),
        done: boolOf(t.at(r, c.done)),
        date,
        person: personRef(name, t.name),
        status,
        meetingType,
        checklist: {
          sentNotice: boolOf(t.at(r, c.sentNotice)),
          sendCaregiverInput: boolOf(t.at(r, c.sendCg)),
          sendTeacherInput: boolOf(t.at(r, c.sendTe)),
          caregiverInput: boolOf(t.at(r, c.cgInput)),
          teacherInput: boolOf(t.at(r, c.teInput)),
          draftIep: boolOf(t.at(r, c.draft)),
        },
        ready: boolOf(t.at(r, c.ready)),
        notes,
      });
    }
  }

  // ----- CASELOAD EVALS -----
  const ce = open('CASELOAD EVALS', 4, 'STUDENT NAME');
  if (ce) {
    const t = ce;
    const c = cols(t, {
      student: ['STUDENT NAME', 'D'],
      reasons: ['REASON FOR EVALUATION', 'F'],
      areas: ['AREA S OF CONCERN', 'H'],
      consent: ['DATE CONSENT RECEIVED', 'K'],
      iepDue: ['IEP DUE DATE', 'L'],
      peer: ['SEND TO PEER REVIEW BY', 'M'],
      assessment: ['DATE ASSESSMENT ADMINISTERED', 'N'],
      consentCk: ['CONSENT TO EVAL', 'Q'],
      sendCg: ['SEND CAREGIVER INPUT', 'R'],
      sendTe: ['SEND TEACHER INPUT', 'S'],
      cgInput: ['CAREGIVER INPUT', 'T'],
      teInput: ['TEACHER INPUT', 'U'],
      observation: ['CLASSROOM OBSERVATION', 'V'],
      testing: ['COMPLETE TESTING', 'W'],
      report: ['WRITE REPORT', 'X'],
      draftIep: ['WRITE DRAFT IEP', 'Y'],
      ready: ['I M READY', 'Z'],
      notes: ['NOTES', 'AA'],
    });
    const days = /(\d+)\s*DAYS/.exec(normHeader(textOf(t.at(t.headerRow, c.iepDue))));
    if (days) data.settings = { ...data.settings, caseloadEvalDays: +days[1] };
    const ckCols = [c.consentCk, c.sendCg, c.sendTe, c.cgInput, c.teInput, c.observation, c.testing, c.report, c.draftIep];
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const name = textOf(t.at(r, c.student));
      const notes = textOf(t.at(r, c.notes));
      const consentDate = dateOf(t.at(r, c.consent));
      if (!name && !notes && !consentDate) continue;
      const base = newCaseloadEval();
      const checklist = { ...base.checklist };
      CHECK_KEYS_CASELOAD_EVAL.forEach((k, i) => (checklist[k] = boolOf(t.at(r, ckCols[i]))));
      data.caseloadEvals.push({
        ...base,
        studentId: studentRef(name, t.name),
        reasons: multiOf(t.at(r, c.reasons)),
        areasOfConcern: multiOf(t.at(r, c.areas)),
        consentDate,
        peerReviewBy: dateOf(t.at(r, c.peer)),
        assessmentDate: dateOf(t.at(r, c.assessment)),
        checklist,
        ready: boolOf(t.at(r, c.ready)),
        notes,
      });
    }
  }

  // ----- DISMISSALS -----
  const dis = open('DISMISSALS', 5, 'STUDENT NAME');
  if (dis) {
    const t = dis;
    const c = cols(t, {
      student: ['STUDENT NAME', 'B'],
      date: ['DISMISSAL DATE', 'G'],
      reason: ['REASON', 'H'],
      notes: ['NOTES', 'I'],
    });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const name = textOf(t.at(r, c.student));
      const date = dateOf(t.at(r, c.date));
      const reason = textOf(t.at(r, c.reason));
      const notes = textOf(t.at(r, c.notes));
      if (!name && !date && !reason && !notes) continue;
      data.dismissals.push({ id: uid(), studentId: studentRef(name, t.name), date, reason, notes });
    }
  }

  // ----- PROGRESS REPORTS -----
  const prTab = tab('PROGRESS REPORTS');
  if (prTab) {
    const t = prTab;
    const qs: [Quarter, string][] = [
      ['q1', 'F'],
      ['q2', 'J'],
      ['q3', 'N'],
      ['q4', 'R'],
    ];
    const progressDue = { ...data.settings.progressDue };
    for (const [q, letter] of qs) {
      const d = dateOf(t.cell(`${letter}3`));
      if (d) progressDue[q] = d;
    }
    data.settings = { ...data.settings, progressDue };
    if (t.useHeader(9, 'WRITTEN')) {
      const c = cols(t, { first: ['FIRST NAME', 'B'], last: ['LAST NAME', 'C'], link: ['LINK TO DATA', 'D'] });
      const studentIdx = new Map(data.students.map((s, i) => [s.id, i]));
      for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
        const name = `${textOf(t.at(r, c.first))} ${textOf(t.at(r, c.last))}`.trim();
        if (!name) continue;
        const id = studentRef(name, t.name);
        if (!id) continue;
        const marks: Partial<Record<Quarter, ProgressReportMark>> = {};
        for (const [q, letter] of qs) {
          const col = XLSX.utils.decode_col(letter);
          const m = { written: boolOf(t.at(r, col)), sent: boolOf(t.at(r, col + 1)), notes: textOf(t.at(r, col + 2)) };
          if (m.written || m.sent || m.notes) marks[q] = m;
        }
        if (Object.keys(marks).length) data.progressReports[id] = marks;
        const link = c.link >= 0 ? linkOf(t.at(r, c.link)) : '';
        const i = studentIdx.get(id);
        if (link && i !== undefined) data.students[i] = { ...data.students[i], dataLink: link };
      }
    } else warnings.push('PROGRESS REPORTS: header row not found — only due dates imported.');
  }

  // ----- CAREGIVER CONTACT LOG -----
  const cg = open('CAREGIVER CONTACT LOG', 4, 'STUDENT NAME');
  if (cg) {
    const t = cg;
    const c = cols(t, {
      date: ['DATE', 'B'],
      student: ['STUDENT NAME', 'C'],
      type: ['CONTACT TYPE', 'E'],
      notes: ['NOTES', 'F'],
    });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const date = dateOf(t.at(r, c.date));
      const name = textOf(t.at(r, c.student));
      const contactType = textOf(t.at(r, c.type));
      const notes = textOf(t.at(r, c.notes));
      if (!date && !name && !contactType && !notes) continue;
      data.caregiverContacts.push({ id: uid(), date, person: personRef(name, t.name), contactType, notes });
    }
  }

  // ----- STAFF CONTACT INFO -----
  const staffByName = new Map<string, string>();
  const si = open('STAFF CONTACT INFO', 5, 'POSITION');
  if (si) {
    const t = si;
    const c = cols(t, {
      name: ['NAME', 'B'],
      position: ['POSITION', 'C'],
      room: ['ROOM NUMBER', 'D'],
      ext: ['PHONE EXT', 'E'],
      email: ['EMAIL', 'F'],
    });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const s: Staff = {
        id: uid(),
        name: textOf(t.at(r, c.name)),
        position: textOf(t.at(r, c.position)),
        room: textOf(t.at(r, c.room)),
        ext: textOf(t.at(r, c.ext)),
        email: textOf(t.at(r, c.email)),
      };
      if (!s.name && !s.position && !s.room && !s.ext && !s.email) continue;
      data.staff.push(s);
      if (s.name && !staffByName.has(nameKey(s.name))) staffByName.set(nameKey(s.name), s.id);
    }
  }

  // ----- STAFF CONTACT LOG -----
  const sl = open('STAFF CONTACT LOG', 4, 'CONTACT TYPE');
  if (sl) {
    const t = sl;
    const c = cols(t, {
      date: ['DATE', 'B'],
      name: ['NAME', 'C'],
      type: ['CONTACT TYPE', 'D'],
      notes: ['NOTES', 'E'],
    });
    const added: string[] = [];
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const date = dateOf(t.at(r, c.date));
      const name = textOf(t.at(r, c.name));
      const contactType = textOf(t.at(r, c.type));
      const notes = textOf(t.at(r, c.notes));
      if (!date && !name && !contactType && !notes) continue;
      let staffId = name ? staffByName.get(nameKey(name)) ?? '' : '';
      if (name && !staffId) {
        // Not on STAFF CONTACT INFO: add them so the log entry keeps its name.
        staffId = uid();
        data.staff.push({ id: staffId, name, position: '', room: '', ext: '', email: '' });
        staffByName.set(nameKey(name), staffId);
        added.push(name);
      }
      data.staffContacts.push({ id: uid(), date, staffId, contactType, notes });
    }
    if (added.length) notes.push(`Added to Staff Contact Info from the staff log: ${added.join(', ')}.`);
  }

  // ----- GOALS -----
  const gl = open('GOALS', 4, 'NICKNAME');
  if (gl) {
    const t = gl;
    const c = cols(t, {
      student: ['STUDENT', 'B'],
      goal: ['GOAL', 'C'],
      nickname: ['NICKNAME', 'D'],
      start: ['START', 'E'],
      end: ['END', 'F'],
      full: ['FULL GOAL', 'G'],
      status: ['STATUS', 'H'],
      wording: ['WORDING FOR SESSION NOTES', 'I'],
    });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const name = textOf(t.at(r, c.student));
      const g = {
        ...newGoal(),
        // The import day isn't when the goal was written; leave it unknown.
        createdAt: undefined,
        goal: textOf(t.at(r, c.goal)),
        nickname: textOf(t.at(r, c.nickname)),
        start: dateOf(t.at(r, c.start)),
        end: dateOf(t.at(r, c.end)),
        fullGoal: textOf(t.at(r, c.full)),
        sessionWording: textOf(t.at(r, c.wording)),
      };
      const status = textOf(t.at(r, c.status));
      if (!name && !g.goal && !g.nickname && !g.fullGoal && !g.sessionWording) continue;
      data.goals.push({ ...g, studentId: studentRef(name, t.name), status: status || g.status });
    }
  }

  // ----- SESSION LOGS -----
  const sess = open('SESSION LOGS', 4, 'ATTENDANCE');
  if (sess) {
    const t = sess;
    const c = cols(t, {
      billed: ['BILLED', 'A'],
      date: ['DATE', 'B'],
      student: ['STUDENT', 'C'],
      attendance: ['ATTENDANCE', 'D'],
      setting: ['SETTING', 'E'],
      minutes: ['MINUTES', 'F'],
      notes: ['NOTES', 'Y'],
    });
    const slotCols = (['A', 'B', 'C'] as const).map((s, i) => {
      const off = i * 6;
      const L = (n: number) => XLSX.utils.encode_col(XLSX.utils.decode_col('G') + off + n);
      return cols(t, {
        goal: [`GOAL ${s}`, L(0)],
        score: [`GOAL ${s}%`, L(2)],
        level: [`GOAL ${s} LEVEL`, L(3)],
        rating: [`GOAL ${s} RATING`, L(4)],
        support: [`GOAL ${s} SUPPORT`, L(5)],
      });
    });
    let unmatchedGoals = 0;
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const slots = slotCols.map((g) => ({
        goal: textOf(t.at(r, g.goal)),
        score: textOf(t.at(r, g.score)),
        level: textOf(t.at(r, g.level)),
        rating: textOf(t.at(r, g.rating)),
        support: textOf(t.at(r, g.support)),
      }));
      const date = readDate(t, r, c.date, 'Date');
      const name = textOf(t.at(r, c.student));
      const attendance = textOf(t.at(r, c.attendance));
      const setting = textOf(t.at(r, c.setting));
      const minutes = numOf(t.at(r, c.minutes));
      const notes = textOf(t.at(r, c.notes));
      const anyGoal = slots.some((g) => g.goal || g.score || g.level || g.rating || g.support);
      if (!date && !name && !attendance && !setting && minutes === null && !notes && !anyGoal) continue;
      const studentId = studentRef(name, t.name);
      const goals = slotsToGoalScores(slots, data.goals, studentId, date);
      unmatchedGoals += slots.filter((s) => s.goal).length - goals.filter((g) => g.goalId).length;
      data.sessionLogs.push({
        ...newSessionLog(),
        billed: boolOf(t.at(r, c.billed)),
        date,
        studentId,
        attendance,
        setting,
        minutes,
        goals,
        notes,
      });
    }
    if (unmatchedGoals)
      warnings.push(
        `SESSION LOGS: ${unmatchedGoals} goal pick(s) had no matching goal on the GOALS tab; their scores were kept without a goal.`,
      );
  }

  // ----- SESSION TRACKER settings -----
  const tr = tab('SESSION TRACKER');
  if (tr) {
    const dates = (letter: string) => {
      const col = XLSX.utils.decode_col(letter);
      const out: string[] = [];
      for (let r = 5; r <= tr.lastRow; r++) {
        const d = dateOf(tr.at(r, col));
        if (d && !out.includes(d)) out.push(d);
      }
      return out.sort();
    };
    const tracker = { ...data.settings.tracker };
    const firstMonday = dateOf(tr.cell('N5'));
    const lastDay = dateOf(tr.cell('O5'));
    const sessionDays = numOf(tr.cell('P5'));
    if (firstMonday) tracker.firstMonday = firstMonday;
    if (lastDay) tracker.lastDay = lastDay;
    if (sessionDays && sessionDays > 0) tracker.sessionDays = sessionDays;
    tracker.indirectWeeks = dates('L');
    tracker.noSchoolWeeks = dates('M');
    data.settings = { ...data.settings, tracker };
  }

  // ----- AGE CALCULATOR -----
  const age = open('AGE CALCULATOR', 4, 'EVALUATION DATE');
  if (age) {
    const t = age;
    const c = cols(t, { dob: ['DOB', 'B'], evalDate: ['EVALUATION DATE', 'C'] });
    for (let r = t.headerRow + 1; r <= t.lastRow; r++) {
      const dob = dateOf(t.at(r, c.dob));
      const evalDate = dateOf(t.at(r, c.evalDate));
      if (dob || evalDate) data.ageCalc.push({ id: uid(), dob, evalDate });
    }
  }

  // ----- AVAILABILITY -----
  const av = tab('AVAILABILITY');
  if (av) {
    const defaults = defaultAvailabilityCategories();
    const categories: AvailabilityCategory[] = [];
    let fillsSeen = false;
    for (let r = 6; r <= 10; r++) {
      const cell = av.at(r, 0);
      const color = fillOf(cell);
      if (color) fillsSeen = true;
      const name = textOf(cell);
      if (!name && !color) continue;
      const fallback = defaults[r - 6];
      categories.push({ id: fallback?.id ?? uid(), name: name || fallback?.name || color, color: color || fallback.color });
    }
    if (categories.length && fillsSeen) data.availabilityCategories = categories;
    const byColor = new Map(data.availabilityCategories.map((k) => [k.color.toUpperCase(), k.id]));
    const firstSlot = XLSX.utils.decode_col('D');
    const slotsOf = (r: number): string[] =>
      Array.from({ length: SHEET_SLOT_COUNT }, (_, i) => {
        const color = fillOf(av.at(r, firstSlot + i));
        if (color === '' || color === '#93C47D' || color === '#FFFFFF') return '';
        let id = byColor.get(color);
        if (!id) {
          // A color that isn't in the key: keep it as its own category.
          id = uid();
          data.availabilityCategories.push({ id, name: `Color ${color}`, color });
          byColor.set(color, id);
          notes.push(`AVAILABILITY: color ${color} isn't in the color key — added as a category.`);
        }
        return id;
      });
    const rows: LegacyAvailabilityRow[] = [];
    for (let r = 3; r <= 15; r += 2) {
      const grade = textOf(av.at(r, 2));
      if (grade) rows.push({ id: uid(), kind: 'grade', grade, slots: slotsOf(r) });
    }
    for (let r = 18; r <= av.lastRow; r++) {
      const studentName = textOf(av.at(r, 0));
      const teacher = textOf(av.at(r, 1));
      if (!studentName && !teacher) continue;
      rows.push({ id: uid(), kind: 'student', grade: textOf(av.at(r, 2)), studentName, teacher, slots: slotsOf(r) });
    }
    // Students follow their grade's row; a student row keeps only where it differs.
    if (rows.length) data.availability = migrateAvailability(rows, data.students);
    if (!fillsSeen) notes.push('AVAILABILITY: no cell colors in the file — rows imported with all slots available.');
  }

  // ----- post-import validation -----
  for (const [where, info] of badDates) {
    warnings.push(`${where}: ${info.count} date value(s) couldn't be read (e.g. ${info.sample}) — left blank.`);
  }
  for (const [name, tabs] of unmatched) {
    warnings.push(`"${name}" (${[...tabs].join(', ')}) doesn't match anyone on CASELOAD — imported without a student.`);
  }

  const trStart = parseISO(data.settings.tracker.firstMonday);
  const trEnd = parseISO(data.settings.tracker.lastDay);
  if (tr && (!trStart || trStart.getDay() !== 1 || !trEnd || trEnd < trStart)) {
    warnings.push('SESSION TRACKER: school year dates look incomplete or First Monday is not a Monday — review Session Tracker after importing.');
  }

  const unscheduled = data.students.filter(
    (s) =>
      !s.dismissed &&
      s.perPeriod !== 'Consult only' &&
      !((s.sessionsPerPeriod ?? 0) > 0 && ['Weekly', 'Monthly', 'Yearly', '3:1 Model'].includes(s.perPeriod)),
  );
  if (unscheduled.length > 0) {
    warnings.push(
      `${unscheduled.length} active student${unscheduled.length === 1 ? '' : 's'} had no session frequency set — review their Services section so weekly counts stay accurate.`,
    );
  }

  const counts: ImportCount[] = [
    { label: 'Caseload students', count: data.students.length },
    { label: 'Initial evals', count: data.initialEvals.length },
    { label: 'IEP meetings', count: data.iepMeetings.length },
    { label: 'Caseload evals', count: data.caseloadEvals.length },
    { label: 'Dismissals', count: data.dismissals.length },
    { label: 'Progress report rows', count: Object.keys(data.progressReports).length },
    { label: 'Caregiver contacts', count: data.caregiverContacts.length },
    { label: 'Staff', count: data.staff.length },
    { label: 'Staff contacts', count: data.staffContacts.length },
    { label: 'Goals', count: data.goals.length },
    { label: 'Session logs', count: data.sessionLogs.length },
    { label: 'Age calculator rows', count: data.ageCalc.length },
    { label: 'Availability rows', count: data.availability.length },
  ];
  const totalRows = counts.reduce((sum, item) => sum + item.count, 0);

  if (wb.SheetNames.length === 0) {
    errors.push('This workbook has no tabs.');
  } else if (tabsFound.length === 0) {
    const sampleTabs = wb.SheetNames.slice(0, 6).join(', ');
    errors.push(
      `This file doesn’t match the SLP Planner spreadsheet layout — none of the expected tabs (like CASELOAD, GOALS, or SESSION LOGS) were found. Tabs in file: ${sampleTabs}${wb.SheetNames.length > 6 ? '…' : ''}.`,
    );
  } else if (totalRows === 0) {
    errors.push('No rows were found to import. Check that your spreadsheet has student or session rows below the headers.');
  }

  const ok = errors.length === 0;
  const validation: ImportValidation = { ok, errors, warnings, notes, counts, tabsFound, tabsMissing };
  const report = [
    ...counts.map((c) => `${c.label}: ${c.count}`),
    ...errors.map((e) => `Error: ${e}`),
    ...warnings.map((w) => `Warning: ${w}`),
    ...notes,
  ];
  return { data, report, validation };
}
