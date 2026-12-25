// End-to-end synthetic Electron check for LogSession foundation: optional Start time, explicit plannedOccurrence,
// Load plan, draft save/resume, date edit preserving original occurrence, and Save & next across same-day plans.
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults } = await loader.loadLibs(['defaults']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    data.settings.tracker = {
      ...data.settings.tracker,
      firstMonday: '2026-08-17',
      lastDay: '2027-05-28',
      indirectWeeks: [],
      noSchoolWeeks: [],
      noSchoolDays: [],
    };
    data.students = [
      {
        ...defaults.newStudent(),
        id: 's1',
        firstName: 'Maya',
        lastName: 'Sample',
        grade: '3',
        enrolled: true,
        dateAdded: '2026-08-17',
        perPeriod: 'Weekly',
        sessionsPerPeriod: 2,
        serviceMinutes: 30,
      },
    ];
    data.goals = [
      {
        ...defaults.newGoal(),
        id: 'g1',
        studentId: 's1',
        goal: 'Goal 1',
        nickname: '/r/ words',
        start: '2026-08-17',
        status: 'Active',
      },
    ];
    data.plannedSessions = [
      {
        ...defaults.newPlannedSession(),
        id: 'plan-am1',
        studentIds: ['s1'],
        start: 9 * 60,
        minutes: 20,
        date: '2026-12-10',
        everyWeeks: 0,
        weekdays: [],
        setting: 'Push-In',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'plan-am2',
        studentIds: ['s1'],
        start: 9 * 60,
        minutes: 30,
        date: '2026-12-10',
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
    ];
    return data;
  } finally {
    await loader.close();
  }
}

test('LogSession carries optional Start time and plannedOccurrence through Load plan, draft resume, date edit, and Save & next', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'logSessionFoundation', { envVar: 'SLP_LOG_FOUNDATION_DIR', prefix: 'slp-log-foundation-', data: await fixture() });
});
