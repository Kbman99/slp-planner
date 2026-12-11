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

test('importFromXlsx returns data and validation without unused report field', () => {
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
  assert.deepEqual(Object.keys(result).sort(), ['data', 'validation']);
  assert.equal('report' in result, false);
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
