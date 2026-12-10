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

function workbookBytes(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;
}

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
