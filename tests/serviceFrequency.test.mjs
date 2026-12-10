// Service-frequency predicates and weeklyMinutes across people, dashboard, snapshot, and XLSX import.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import * as XLSX from 'xlsx';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, people, dashboard, snapshot, importXlsx;
before(async () => {
  loader = await createTestLoader();
  ({ defaults, people, dashboard, snapshot, importXlsx } = await loader.loadLibs([
    'defaults',
    'people',
    'dashboard',
    'snapshot',
    'importXlsx',
  ]));
});
after(() => loader.close());

const day = (m, d, y = 2026) => new Date(y, m - 1, d);

function makeStudent(id, firstName, over = {}) {
  return {
    ...defaults.newStudent(),
    id,
    firstName,
    lastName: 'Student',
    ...over,
  };
}

function makePlanner(students) {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  d.students = students;
  return d;
}

function buildCaseloadXlsx(rows) {
  const wb = XLSX.utils.book_new();
  const aoa = [
    [],
    [],
    [],
    ['', 'FIRST NAME', 'LAST NAME', 'SERVICE MINUTES', 'PER PERIOD', 'SESSIONS PER PERIOD', 'DISMISSED'],
    ...rows.map((r) => ['', r.firstName, r.lastName, r.serviceMinutes ?? '', r.perPeriod ?? '', r.sessionsPerPeriod ?? '', r.dismissed ?? false]),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'CASELOAD');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

test('service-frequency helpers distinguish direct schedules, consult-only, incomplete, and unknown/legacy values', () => {
  for (const period of ['Weekly', 'Monthly', 'Yearly', '3:1 Model']) {
    const direct = makeStudent('d', 'Direct', { perPeriod: period, sessionsPerPeriod: 2 });
    assert.equal(people.isConsultOnly(direct), false);
    assert.equal(people.hasDirectServiceFrequency(direct), true);
    assert.equal(people.hasServiceFrequency(direct), true);

    for (const badCount of [null, 0, -1]) {
      const incomplete = makeStudent('i', 'Incomplete', { perPeriod: period, sessionsPerPeriod: badCount });
      assert.equal(people.isConsultOnly(incomplete), false);
      assert.equal(people.hasDirectServiceFrequency(incomplete), false);
      assert.equal(people.hasServiceFrequency(incomplete), false);
    }
  }

  for (const sessionsPerPeriod of [null, 0, 2]) {
    const consult = makeStudent('c', 'Consult', { perPeriod: 'Consult only', sessionsPerPeriod });
    assert.equal(people.isConsultOnly(consult), true);
    assert.equal(people.hasDirectServiceFrequency(consult), false);
    assert.equal(people.hasServiceFrequency(consult), true);
  }

  for (const legacy of ['', 'Biweekly', 'weekly', 'Consult', 'Other']) {
    const s = makeStudent('l', 'Legacy', { perPeriod: legacy, sessionsPerPeriod: 2 });
    assert.equal(people.isConsultOnly(s), false);
    assert.equal(people.hasDirectServiceFrequency(s), false);
    assert.equal(people.hasServiceFrequency(s), false);
  }
});

test('weeklyMinutes is consolidated in people and re-exported by dashboard with identical formulas', () => {
  assert.equal(dashboard.weeklyMinutes, people.weeklyMinutes);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 30, perPeriod: 'Weekly' }), 30);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 30, perPeriod: '3:1 Model' }), 30);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 120, perPeriod: 'Monthly' }), 30);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 400, perPeriod: 'Yearly' }), 10);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 30, perPeriod: 'Consult only' }), 0);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 30, perPeriod: '' }), 0);
  assert.equal(people.weeklyMinutes({ serviceMinutes: 30, perPeriod: 'Biweekly' }), 0);
  assert.equal(people.weeklyMinutes({ serviceMinutes: null, perPeriod: 'Weekly' }), 0);
});

test('dashboard and snapshot agree on direct, consult-only, incomplete, and unknown/legacy students', () => {
  const students = [
    makeStudent('s-weekly', 'Avery', { serviceMinutes: 30, perPeriod: 'Weekly', sessionsPerPeriod: 2 }),
    makeStudent('s-monthly', 'Blake', { serviceMinutes: 100, perPeriod: 'Monthly', sessionsPerPeriod: 4 }),
    makeStudent('s-yearly', 'Casey', { serviceMinutes: 200, perPeriod: 'Yearly', sessionsPerPeriod: 10 }),
    makeStudent('s-31', 'Drew', { serviceMinutes: 45, perPeriod: '3:1 Model', sessionsPerPeriod: 1 }),
    makeStudent('s-consult', 'Ellis', { serviceMinutes: 15, perPeriod: 'Consult only', sessionsPerPeriod: null }),
    makeStudent('s-missing-count', 'Finley', { serviceMinutes: 30, perPeriod: 'Weekly', sessionsPerPeriod: 0 }),
    makeStudent('s-missing-period', 'Gray', { serviceMinutes: 30, perPeriod: '', sessionsPerPeriod: 2 }),
    makeStudent('s-legacy', 'Harper', { serviceMinutes: 30, perPeriod: 'Biweekly', sessionsPerPeriod: 2 }),
    makeStudent('s-pending', 'Indigo', { enrolled: false, serviceMinutes: 30, perPeriod: '', sessionsPerPeriod: null }),
    makeStudent('s-dismissed', 'Jules', { dismissed: true, serviceMinutes: 30, perPeriod: '', sessionsPerPeriod: null }),
  ];
  const d = makePlanner(students);
  const now = day(12, 10);

  const dash = dashboard.computeDashboard(d, now);
  assert.equal(dash.scheduledCount, 5);
  assert.deepEqual(
    dash.unscheduledStudents.map((u) => u.studentId),
    ['s-missing-count', 's-missing-period', 's-legacy'],
  );
  // Weekly 30 + Monthly 100/4 (25) + Yearly 200/40 (5) + 3:1 Model 45 + Weekly-with-0-sessions 30 = 135;
  // consult, blank period, unknown/legacy, pending, and dismissed contribute 0
  assert.equal(dash.minutesWeek, 135);

  // Snapshot distinguishes consult-only from direct active schedules and marks incomplete/legacy as unscheduled
  assert.equal(snapshot.computeSnapshot(d, 's-weekly', 'year', now).serviceCoverage.status, 'active');
  assert.equal(snapshot.computeSnapshot(d, 's-31', 'year', now).serviceCoverage.status, 'active');
  assert.equal(snapshot.computeSnapshot(d, 's-consult', 'year', now).serviceCoverage.status, 'consult');
  assert.equal(snapshot.computeSnapshot(d, 's-missing-count', 'year', now).serviceCoverage.status, 'unscheduled');
  assert.equal(snapshot.computeSnapshot(d, 's-missing-period', 'year', now).serviceCoverage.status, 'unscheduled');
  assert.equal(snapshot.computeSnapshot(d, 's-legacy', 'year', now).serviceCoverage.status, 'unscheduled');
  assert.equal(snapshot.computeSnapshot(d, 's-pending', 'year', now).serviceCoverage.status, 'pending_enrollment');
  assert.equal(snapshot.computeSnapshot(d, 's-dismissed', 'year', now).serviceCoverage.status, 'dismissed');
});

test('importFromXlsx flags only active students missing a direct or consult-only service frequency', () => {
  const bytesWithGaps = buildCaseloadXlsx([
    { firstName: 'Avery', lastName: 'One', serviceMinutes: 30, perPeriod: 'Weekly', sessionsPerPeriod: 2 },
    { firstName: 'Blake', lastName: 'Two', serviceMinutes: '', perPeriod: 'Consult only', sessionsPerPeriod: '' },
    { firstName: 'Casey', lastName: 'Three', serviceMinutes: '', perPeriod: '', sessionsPerPeriod: '', dismissed: true },
    { firstName: 'Drew', lastName: 'Four', serviceMinutes: 60, perPeriod: 'Monthly', sessionsPerPeriod: 0 },
    { firstName: 'Ellis', lastName: 'Five', serviceMinutes: 30, perPeriod: 'Biweekly', sessionsPerPeriod: 2 },
  ]);
  const resWithGaps = importXlsx.importFromXlsx(bytesWithGaps);
  assert.equal(resWithGaps.validation.ok, true);
  assert.ok(
    resWithGaps.validation.warnings.includes(
      '2 active students had no session frequency set — review their Services section so weekly counts stay accurate.',
    ),
  );

  const bytesComplete = buildCaseloadXlsx([
    { firstName: 'Avery', lastName: 'One', serviceMinutes: 30, perPeriod: '3:1 Model', sessionsPerPeriod: 1 },
    { firstName: 'Blake', lastName: 'Two', serviceMinutes: '', perPeriod: 'Consult only', sessionsPerPeriod: '' },
    { firstName: 'Casey', lastName: 'Three', serviceMinutes: '', perPeriod: '', sessionsPerPeriod: '', dismissed: true },
  ]);
  const resComplete = importXlsx.importFromXlsx(bytesComplete);
  assert.equal(resComplete.validation.ok, true);
  assert.equal(
    resComplete.validation.warnings.some((w) => w.includes('had no session frequency set')),
    false,
  );
});
