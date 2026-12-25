import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import * as XLSX from 'xlsx';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let importFromXlsx;

before(async () => {
  loader = await createTestLoader();
  ({ importFromXlsx } = await loader.load('/src/lib/importXlsx.ts'));
});

after(() => loader.close());

function workbookBytes(sheets, date1904 = false) {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { WBProps: { date1904 } };
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;
}

test('importFromXlsx honors the date system for general and date-formatted cells', () => {
  for (const date1904 of [false, true]) {
    const serial = date1904 ? 1 : 1463;
    const bytes = workbookBytes({
      CASELOAD: [
        [],
        [],
        [],
        ['', 'FIRST NAME', 'LAST NAME', 'SERVICE MINUTES', 'PER PERIOD', 'SESSIONS PER PERIOD', 'DOB'],
        ['', 'Maya', 'Lopez', 30, 'Weekly', 2, { t: 'n', v: serial, z: 'General' }],
        ['', 'Liam', 'Chen', 20, 'Weekly', 1, { t: 'n', v: serial, z: 'yyyy-mm-dd' }],
        ['', 'Ava', 'Patel', 20, 'Weekly', 1, 0],
      ],
    }, date1904);

    const result = importFromXlsx(bytes);
    assert.equal(result.validation.ok, true);
    assert.deepEqual(result.data.students.map((student) => student.dob), [
      '1904-01-02',
      '1904-01-02',
      date1904 ? '1904-01-01' : '',
    ], `date1904=${date1904}`);
  }
});

test('importFromXlsx parses caseload and goal rows with validation warnings and counts', () => {
  const bytes = workbookBytes({
    CASELOAD: [
      [],
      [],
      [],
      ['', 'FIRST NAME', 'LAST NAME', 'SERVICE MINUTES', 'PER PERIOD', 'SESSIONS PER PERIOD', 'DOB'],
      ['', 'Maya', 'Lopez', 30, 'Weekly', 2, '2018-04-12'],
      ['', 'Liam', 'Chen', 20, 'Weekly', 1, 'not-a-date'],
    ],
    GOALS: [
      [],
      [],
      [],
      ['', 'STUDENT', 'GOAL', 'NICKNAME', 'FULL GOAL', 'STATUS'],
      ['', 'Maya Lopez', 'Goal 1', '/r/ initial', 'Produce /r/ in initial position', 'Active'],
    ],
  });

  const result = importFromXlsx(bytes);
  assert.equal(result.validation.ok, true);
  assert.equal(result.validation.errors.length, 0);
  assert.equal(result.data.students.length, 2);
  assert.equal(result.data.goals.length, 1);
  assert.equal(result.data.goals[0].studentId, result.data.students[0].id);
  assert.ok(result.validation.tabsFound.includes('CASELOAD'));
  assert.ok(result.validation.tabsFound.includes('GOALS'));
  assert.ok(result.validation.warnings.some((w) => w.includes('DOB') && w.includes('not-a-date')));
  assert.equal(result.validation.counts.find((c) => c.label === 'Caseload students')?.count, 2);
  assert.equal(result.validation.counts.find((c) => c.label === 'Availability rows')?.count, 0);
  assert.equal(result.data.availability.length, 7);
});

test('importFromXlsx rejects a recognized tab with no importable rows', () => {
  const result = importFromXlsx(workbookBytes({
    'STAFF CONTACT INFO': [['Staff directory']],
  }));

  assert.deepEqual(result.validation.tabsFound, ['STAFF CONTACT INFO']);
  assert.equal(result.validation.ok, false);
  assert.match(result.validation.errors.join('\n'), /No rows were found to import/);
  assert.ok(result.validation.counts.every(({ count }) => count === 0));
  assert.equal(result.data.availability.length, 7);
});

test('importFromXlsx counts rows parsed from an availability-only workbook', () => {
  const result = importFromXlsx(workbookBytes({
    AVAILABILITY: [[], [], ['', '', 'KG']],
  }));

  assert.equal(result.validation.ok, true);
  assert.equal(result.validation.counts.find((c) => c.label === 'Availability rows')?.count, 1);
  assert.deepEqual(result.data.availability.map(({ grade }) => grade), ['KG']);
});

test('importFromXlsx blocks unrelated workbooks with validation errors', () => {
  const bytes = workbookBytes({
    UNRELATED: [['Name', 'Value'], ['A', 1]],
  });

  const result = importFromXlsx(bytes);
  assert.equal('report' in result, false);
  assert.equal(result.validation.ok, false);
  assert.equal(result.validation.tabsFound.length, 0);
  assert.ok(result.validation.errors.some((e) => e.includes('SLP Planner spreadsheet layout')));
});

test('R17-04: date-time cells with noon or afternoon times preserve their Excel calendar date', () => {
  // Serial 46000 is 2025-12-09 in the 1900 date system.
  const bytes1900 = workbookBytes({
    CASELOAD: [
      [],
      [],
      [],
      ['', 'FIRST NAME', 'LAST NAME', 'SERVICE MINUTES', 'PER PERIOD', 'SESSIONS PER PERIOD', 'DOB'],
      ['', 'Maya', 'Lopez', 30, 'Weekly', 2, { t: 'n', v: 43200.75, z: 'm/d/yyyy h:mm AM/PM' }],
    ],
    'SESSION LOGS': [
      [],
      [],
      [],
      ['BILLED', 'DATE', 'STUDENT', 'ATTENDANCE', 'SETTING', 'MINUTES'],
      [false, { t: 'n', v: 46000, z: 'm/d/yyyy' }, 'Maya Lopez', 'Present', 'Individual', 30],
      [false, { t: 'n', v: 46000.4, z: 'm/d/yyyy h:mm AM/PM' }, 'Maya Lopez', 'Present', 'Individual', 30],
      [false, { t: 'n', v: 46000.5, z: 'm/d/yyyy h:mm AM/PM' }, 'Maya Lopez', 'Present', 'Individual', 30],
      [false, { t: 'n', v: 46000.75, z: 'm/d/yyyy h:mm AM/PM' }, 'Maya Lopez', 'Present', 'Individual', 30],
      [false, { t: 'n', v: 46000.999, z: 'm/d/yyyy h:mm AM/PM' }, 'Maya Lopez', 'Present', 'Individual', 30],
    ],
  });

  const res1900 = importFromXlsx(bytes1900);
  assert.equal(res1900.validation.ok, true);
  assert.equal(res1900.data.students[0].dob, '2018-04-10');
  assert.deepEqual(
    res1900.data.sessionLogs.map((l) => l.date),
    ['2025-12-09', '2025-12-09', '2025-12-09', '2025-12-09', '2025-12-09'],
  );

  // 1904 date system: serial 1.75 is 1904-01-02 at 6:00 PM.
  const bytes1904 = workbookBytes({
    'SESSION LOGS': [
      [],
      [],
      [],
      ['BILLED', 'DATE', 'STUDENT', 'ATTENDANCE', 'SETTING', 'MINUTES'],
      [false, { t: 'n', v: 1.75, z: 'yyyy-mm-dd hh:mm' }, 'Maya Lopez', 'Present', 'Individual', 30],
    ],
  }, true);
  const res1904 = importFromXlsx(bytes1904);
  assert.equal(res1904.data.sessionLogs[0].date, '1904-01-02');
});

test('R17-02: unreadable dates across eval, dismissal, contact, goal, and age tabs warn without exposing student names', () => {
  const bytes = workbookBytes({
    CASELOAD: [
      [],
      [],
      [],
      ['', 'FIRST NAME', 'LAST NAME', 'SERVICE MINUTES', 'PER PERIOD', 'SESSIONS PER PERIOD'],
      ['', 'Maya', 'Lopez', 30, 'Weekly', 2],
    ],
    'INITIAL EVALS': [
      [],
      [],
      [],
      [
        '', '', '', 'FIRST NAME', 'LAST NAME', '', 'REASON FOR EVALUATION', 'DOB', 'TEACHER', 'GRADE',
        'REFERRER', 'AREA(S) OF CONCERN', 'REFERRAL DATE', 'DATE CONSENT RECEIVED',
        'SEND FOR PEER REVIEW', 'EVAL DUE DATE', 'DATE ASSESSMENT ADMINISTERED',
      ],
      [
        '', '', '', 'Noah', 'Rivera', '', 'Parent request', 'bad-dob', 'Ms. Hill', '2',
        'Parent', 'Speech', 'bad-ref', 'Sept 3, 2026', 'bad-peer',
        { t: 's', v: 'bad-formula-result', f: 'N5+60' }, 'bad-assess',
      ],
      [
        '', '', '', 'Zoe', 'Kim', '', 'Parent request', '2019-05-01', 'Ms. Hill', '2',
        'Parent', 'Speech', '2026-08-20', '2026-09-01', '2026-10-01', 'bad-due', '2026-10-05',
      ],
    ],
    'CASELOAD EVALS': [
      [],
      [],
      [],
      ['', '', '', 'STUDENT NAME', '', '', '', '', '', '', 'DATE CONSENT RECEIVED', 'IEP DUE DATE', 'SEND TO PEER REVIEW BY', 'DATE ASSESSMENT ADMINISTERED'],
      ['', '', '', 'Maya Lopez', '', '', '', '', '', '', 'bad-ce-consent', '', 'bad-ce-peer', 'bad-ce-assess'],
    ],
    DISMISSALS: [
      [],
      [],
      [],
      [],
      ['', 'STUDENT NAME', '', '', '', '', 'DISMISSAL DATE', 'REASON', 'NOTES'],
      ['', 'Maya Lopez', '', '', '', '', 'bad-dismiss', 'Met goals', ''],
    ],
    'CAREGIVER CONTACT LOG': [
      [],
      [],
      [],
      ['', 'DATE', 'STUDENT NAME', '', 'CONTACT TYPE', 'NOTES'],
      ['', 'bad-cg-date', 'Maya Lopez', '', 'Phone', 'Checked in'],
    ],
    'STAFF CONTACT LOG': [
      [],
      [],
      [],
      ['', 'DATE', 'NAME', 'CONTACT TYPE', 'NOTES'],
      ['', 'bad-staff-date', 'Ms. Hill', 'Email', 'Schedule'],
    ],
    GOALS: [
      [],
      [],
      [],
      ['', 'STUDENT', 'GOAL', 'NICKNAME', 'START', 'END', 'FULL GOAL', 'STATUS'],
      ['', 'Maya Lopez', 'Goal 1', '/r/', 'bad-goal-start', 'bad-goal-end', 'Produce /r/', 'Active'],
    ],
    'AGE CALCULATOR': [
      [],
      [],
      [],
      ['', 'DOB', 'EVALUATION DATE'],
      ['', 'bad-age-dob', 'bad-age-eval'],
    ],
  });

  const result = importFromXlsx(bytes);
  assert.equal(result.validation.ok, true);

  // Unreadable values are blanked on the imported records.
  assert.equal(result.data.initialEvals[0].consentDate, '');
  assert.equal(result.data.initialEvals[0].evalDue, '');
  assert.equal(result.data.initialEvals[1].evalDue, '');
  assert.equal(result.data.caseloadEvals[0].consentDate, '');
  assert.equal(result.data.dismissals[0].date, '');
  assert.equal(result.data.caregiverContacts[0].date, '');
  assert.equal(result.data.staffContacts[0].date, '');
  assert.equal(result.data.goals[0].start, '');
  assert.equal(result.data.goals[0].end, '');

  const dateWarnings = result.validation.warnings.filter((w) => w.includes("couldn't be read"));
  const joined = dateWarnings.join('\n');
  for (const token of [
    'INITIAL EVALS → DOB',
    'INITIAL EVALS → Referral date',
    'INITIAL EVALS → Date consent received',
    'INITIAL EVALS → Send for peer review',
    'INITIAL EVALS → Eval due date',
    'INITIAL EVALS → Date assessment administered',
    'CASELOAD EVALS → Date consent received',
    'CASELOAD EVALS → Send to peer review by',
    'CASELOAD EVALS → Date assessment administered',
    'DISMISSALS → Dismissal date',
    'CAREGIVER CONTACT LOG → Date',
    'STAFF CONTACT LOG → Date',
    'GOALS → Start',
    'GOALS → End',
    'AGE CALCULATOR → DOB',
    'AGE CALCULATOR → Evaluation date',
  ]) {
    assert.ok(joined.includes(token), `expected warning for ${token}`);
  }

  // Formula-driven evalDue cell is ignored without producing a false warning.
  assert.equal(joined.includes('bad-formula-result'), false);
  // Date warnings report tab/column/row without exposing student names.
  for (const name of ['Maya', 'Lopez', 'Noah', 'Rivera', 'Zoe', 'Kim']) {
    assert.equal(joined.includes(name), false, `date warnings must not leak student name ${name}`);
  }
});
