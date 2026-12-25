// Synthetic Electron integration test for Sessions Week projection + non-drag integration:
// statuses, partial/mixed group details, legacy untimed tray, edit draft deduplication, weekend/undated extras,
// exact-date entry from Availability, Plan drawer, save/draft/return focus & scroll, workbench jumps, Month & Table flows.
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { thisWeekPlanner } from './fixtures.mjs';
import { createTestLoader } from './viteLoader.mjs';

async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates } = await loader.loadLibs(['defaults', 'dates']);
    const { data, monday, tue, wed, thu, fri, mkStudent } = thisWeekPlanner(defaults, dates);
    const sat = dates.addDaysISO(monday, 5);
    const prevMon = dates.addDaysISO(monday, -7);
    const nextWed = dates.addDaysISO(monday, 9);

    data.students = [
      mkStudent('s1', 'Maya', 'Lopez', '3rd'),
      mkStudent('s2', 'Maya', 'Lin', '4th'),
      mkStudent('s3', 'Theo', 'Nguyen', '2nd'),
      mkStudent('s4', 'Noah', 'Patel', '5th'),
    ];
    data.goals = data.students.map((s, i) => ({
      ...defaults.newGoal(),
      id: `g${i + 1}`,
      studentId: s.id,
      goal: 'Goal 1',
      nickname: 'Speech goal',
      start: data.settings.tracker.firstMonday,
      status: 'Active',
    }));

    data.iepMeetings = [
      { ...defaults.newIepMeeting(), id: 'timed', person: 's2', date: monday, status: 'Confirmed', startMinute: 540, durationMinutes: 45 },
      { ...defaults.newIepMeeting(), id: 'unset', person: 's3', date: wed, status: 'Tentative' },
    ];
    data.students[0].annualDue = fri;

    // Plans:
    // 1. Partial group on Monday (s1 logged Present, s2 unlogged) -> tests partial group + Log remaining
    // 2. Past unlinked plan on previous Monday (s3) -> tests Not logged status
    // 3. Same-day plan on Tuesday (s3) alongside legacy untimed log -> tests never claiming plan by date alone
    // 4. Plan on next Wednesday (s4) -> tests exact-date navigation from Availability Calendar
    data.plannedSessions = [
      {
        ...defaults.newPlannedSession(),
        id: 'p-partial',
        studentIds: ['s1', 's2'],
        start: 9 * 60,
        minutes: 30,
        date: monday,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Group',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'p-past',
        studentIds: ['s3'],
        start: 10 * 60,
        minutes: 30,
        date: prevMon,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'p-tue',
        studentIds: ['s3'],
        start: 11 * 60,
        minutes: 30,
        date: tue,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'p-next-week',
        studentIds: ['s4'],
        start: 10 * 60,
        minutes: 30,
        date: nextWed,
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
    ];

    data.sessionLogs = [
      // Partial group member s1 logged with exact plannedOccurrence
      {
        ...defaults.newSessionLog(),
        id: 'l-part-1',
        groupNotes: 'Group review',
        notes: 'Individual review',
        goals: [{ goalId: 'g1', score: '8/10', level: 'Word', position: 'Initial', rating: '', support: '' }],
        date: monday,
        startMinute: 9 * 60,
        studentId: 's1',
        attendance: 'Present',
        setting: 'Group',
        minutes: 30,
        plannedOccurrence: { planId: 'p-partial', date: monday, start: 9 * 60 },
      },
      // Legacy untimed log on Tuesday for s3 (no startMinute, no plannedOccurrence -> must NOT claim p-tue)
      {
        ...defaults.newSessionLog(),
        id: 'l-legacy-tue',
        date: tue,
        studentId: 's3',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 30,
      },
      // Saved log on Wednesday that is superseded by an edit draft (no duplicate!)
      {
        ...defaults.newSessionLog(),
        id: 'l-edited-orig',
        notes: 'Old saved version',
        date: wed,
        startMinute: 13 * 60,
        studentId: 's4',
        attendance: 'SLP Absent',
        setting: 'Individual',
        minutes: 30,
      },
      // Weekend log on Saturday -> discoverable in Weekend strip
      {
        ...defaults.newSessionLog(),
        id: 'l-weekend',
        date: sat,
        startMinute: 10 * 60,
        studentId: 's1',
        attendance: 'Makeup',
        setting: 'Individual',
        minutes: 30,
      },
      // Undated log -> discoverable in Undated strip
      {
        ...defaults.newSessionLog(),
        id: 'l-undated',
        date: '',
        studentId: 's2',
        attendance: 'Present',
        setting: 'Individual',
        minutes: 30,
      },
    ];

    data.sessionDrafts = [
      {
        id: 'd-edit-wed',
        activeIdx: 0,
        skippedGoals: [],
        skippedObjectives: [],
        removed: [],
        draft: {
          groupId: '',
          date: wed,
          startMinute: 13 * 60 + 15,
          setting: 'Individual',
          minutes: 30,
          groupNotes: '',
          originalIds: ['l-edited-orig'],
          entries: [
            { logId: 'l-edited-orig', billed: false, studentId: 's4', attendance: 'Present', goals: [], notes: 'Current draft version' },
          ],
        },
      },
    ];

    return { data, meta: { monday, tue, wed, thu, fri, sat, prevMon, nextWed } };
  } finally {
    await loader.close();
  }
}

test('Sessions Week timeline integration: statuses, partial group, draft return focus, Plan drawer, exact-date nav, Month & Table', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  const { data, meta } = await fixture();
  await runElectron(t, 'sessionWeekIntegration', { envVar: 'SLP_WEEK_INT_DIR', prefix: 'slp-week-int-', data, meta });
});
