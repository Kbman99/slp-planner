// Calendar links that open a create drawer (Schedule's createOn, a REED deadline's startReeval) open it once per visit:
// coming back to that visit from the session logger must not open a second blank drawer. And Sessions' Today says when
// the week's student filter carries over, and lets it be cleared. Drives the built app in an invisible Electron window
// with invented students; the save bridge is a stand-in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

/** Two invented students, both seen today; the first has a triennial close enough to need a REED. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates, caseloadEvalAgenda } = await loader.loadLibs(['defaults', 'dates', 'caseloadEvalAgenda']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    const today = dates.todayISO();
    const people = [['s1', 'Ava', 'Sample', dates.addDaysISO(today, 60)], ['s2', 'Ben', 'Invented', '']];
    for (const [id, firstName, lastName, triennialDue] of people) {
      data.students.push({ ...defaults.newStudent(), id, firstName, lastName, grade: '3', enrolled: true, dateAdded: '', triennialDue });
      data.sessionLogs.push({ ...defaults.newSessionLog(), id: `log-${id}`, date: today, studentId: id, attendance: 'Present', setting: 'Individual', minutes: 30 });
    }
    const need = caseloadEvalAgenda.buildCaseloadEvalAgenda(data, today).needs.find((n) => n.student.id === 's1');
    assert.ok(need?.reedBy, 'the fixture needs a REED');
    return { data, reedBy: need.reedBy };
  } finally {
    await loader.close();
  }
}

test('Calendar create links open their drawer once per visit; Today shows and clears the student filter', {
  timeout: 180_000,
  skip: electronSkip,
}, async (t) => {
  const { data, reedBy } = await fixture();
  const { out } = await runElectron(t, 'drawerIntentReturn', {
    envVar: 'SLP_INTENT_TEST_DIR',
    env: { SLP_INTENT_REED: reedBy },
    prefix: 'slp-drawer-intent-',
    data,
  });
  t.diagnostic(out.trim());
});
