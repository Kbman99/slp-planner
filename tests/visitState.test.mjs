// Leaving a page and coming back to the same visit: filters, tabs, table pages, scroll position, focus, and where Back goes.
// Drives the built app in an invisible Electron window with invented students; the save bridge is a stand-in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

/** 60 students, half in grade 3 and half in grade 4, each with a goal; three sessions apiece, so the table has pages. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates } = await loader.loadLibs(['defaults', 'dates']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    const n = (i) => String(i).padStart(2, '0');
    for (let i = 0; i < 60; i++) {
      const id = `s${n(i)}`;
      data.students.push({ ...defaults.newStudent(), id, firstName: `Kid${n(i)}`, lastName: `Sample${n(i)}`, grade: i % 2 ? '3' : '4', enrolled: true, dateAdded: '' });
      data.goals.push({ ...defaults.newGoal(), id: `g${n(i)}`, studentId: id, goal: 'Goal 1', nickname: 'Invented', status: 'Active' });
      for (let k = 0; k < 3; k++) {
        data.sessionLogs.push({
          ...defaults.newSessionLog(),
          id: `log-${n(i)}-${k}`,
          date: dates.addDaysISO(dates.todayISO(), -30 - i - k),
          studentId: id,
          attendance: 'Present',
          setting: 'Individual',
          minutes: 30,
        });
      }
    }
    return data;
  } finally {
    await loader.close();
  }
}

test('a visit is returned to only through its own params, and students remember where they were opened from', async (t) => {
  const loader = await createTestLoader({ react: true });
  t.after(() => loader.close());
  const nav = await loader.load('/src/lib/nav.tsx');
  const open = (from, page, params) => ({ page, params: nav.enterVisit(from, page, params) });

  const shared = { quarter: 'Q1' };
  const reports = open(null, 'progressReports', shared);
  assert.deepEqual(reports.params, shared);
  assert.notEqual(reports.params, shared, 'a link used twice opens two visits');
  assert.equal(nav.enterVisit(null, 'progressReports', reports.params), reports.params);
  assert.equal(nav.leftAt(reports.params), null);
  nav.leaveVisit(reports.params, 120, null);
  assert.deepEqual(nav.leftAt(reports.params), { scroll: 120, focus: [] });

  const one = open(reports, 'caseload', { studentId: 'a' });
  assert.deepEqual(nav.studentOrigin(one.params), reports);
  const two = open(one, 'caseload', { studentId: 'b' });
  assert.deepEqual(nav.studentOrigin(two.params), reports, 'stepping between students keeps it');
  const logger = open(two, 'logSession', {});
  const again = open(logger, 'caseload', two.params);
  assert.equal(again.params, two.params);
  assert.deepEqual(nav.studentOrigin(again.params), reports, 'and so does logging a session');

  assert.equal(nav.studentOrigin(open(logger, 'caseload', { studentId: 'a' }).params), null);
  const tour = open(null, 'caseload', { tour: 'caseload' });
  assert.deepEqual(nav.studentOrigin(open(tour, 'caseload', { studentId: 'a' }).params), { page: 'caseload', params: {} }, 'Back does not reopen a tour');
  nav.focusOnReturn(reports.params, 'b');
  nav.focusOnReturn(reports.params, 'a');
  assert.deepEqual(nav.leftAt(reports.params).focus, ['a', 'b']);
});

test('Leaving a page and returning to it keeps its filters, tab, page, scroll position and focus', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'visitState', { envVar: 'SLP_VISIT_TEST_DIR', prefix: 'slp-visit-state-', data: await fixture() });
});
