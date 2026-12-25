// Keyboard paths through lists, tabs and the goal drawer, with real key presses.
// Drives the built app in an invisible Electron window with invented students; the save bridge is a stand-in.
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

/** Five students in two grades and one dismissed, all expecting reports, with a goal and a session each. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates } = await loader.loadLibs(['defaults', 'dates']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Zed'].forEach((firstName, i) => {
      const id = `s${i}`;
      data.students.push({
        ...defaults.newStudent(), id, firstName, lastName: `Sample${i}`, grade: i % 2 ? '3' : '4', enrolled: true, dateAdded: '', dismissed: firstName === 'Zed',
      });
      data.goals.push({ ...defaults.newGoal(), id: `g${i}`, studentId: id, goal: 'Goal 1', nickname: 'Invented', status: 'Active' });
      data.sessionLogs.push({
        ...defaults.newSessionLog(), id: `log${i}`, date: dates.addDaysISO(dates.todayISO(), -30 - i), studentId: id, attendance: 'Present', setting: 'Individual', minutes: 30,
      });
    });
    return data;
  } finally {
    await loader.close();
  }
}

test('Search, tabs, report checkboxes and the goal drawer work from the keyboard', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'keyboardGaps', { envVar: 'SLP_KEYBOARD_TEST_DIR', prefix: 'slp-keyboard-', data: await fixture() });
});
