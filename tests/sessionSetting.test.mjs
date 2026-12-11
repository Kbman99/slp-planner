// Focused tests for effective planned-session setting behavior across:
// sessionSetting, sessionDraft, sessionWeekProjection, sessionMove, calendarEvents/AvailabilityCalendar,
// mixed partial logging, move cycles, repeating exceptions, legacy/backup records, and Undo/no-op safety.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, schedule, calendarEvents, sessionSetting, sessionDraft, sessionWeekProjection, sessionMove, undo;

before(async () => {
  loader = await createTestLoader();
  ({
    defaults,
    schedule,
    calendarEvents,
    sessionSetting,
    sessionDraft,
    sessionWeekProjection,
    sessionMove,
    undo,
  } = await loader.loadLibs([
    'defaults',
    'schedule',
    'calendarEvents',
    'sessionSetting',
    'sessionDraft',
    'sessionWeekProjection',
    'sessionMove',
    'undo',
  ]));
});

after(() => loader.close());

function makeBaseData() {
  const data = defaults.emptyData();
  data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  data.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-28',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  const mkStudent = (id, firstName, lastName, over = {}) => ({
    ...defaults.newStudent(),
    id,
    firstName,
    lastName,
    grade: '3rd',
    serviceMinutes: 30,
    dateAdded: '2026-08-17',
    ...over,
  });
  data.students = [
    mkStudent('s1', 'Maya', 'Lopez'),
    mkStudent('s2', 'Theo', 'Nguyen'),
    mkStudent('s3', 'Aria', 'Patel'),
    mkStudent('s-dismissed', 'Eli', 'Brooks', { dismissed: true }),
  ];
  data.dismissals = [
    { id: 'dis-1', studentId: 's-dismissed', date: '2026-12-07', reason: 'Dismissed from Speech', notes: '' },
  ];
  return data;
}

test('effectivePlannedSetting & effectivePlanSetting handle Group, Individual, blank, 0, and custom settings', () => {
  const { effectivePlannedSetting, effectivePlanSetting } = sessionSetting;

  // Group <-> Individual adaptation
  assert.equal(effectivePlannedSetting('Group', 1), 'Individual');
  assert.equal(effectivePlannedSetting('Group', 2), 'Group');
  assert.equal(effectivePlannedSetting('Group', 3), 'Group');
  assert.equal(effectivePlannedSetting('Individual', 1), 'Individual');
  assert.equal(effectivePlannedSetting('Individual', 2), 'Group');
  assert.equal(effectivePlannedSetting('Individual', 4), 'Group');

  // Blank defaults sensibly for 1 and 2+
  assert.equal(effectivePlannedSetting('', 1), 'Individual');
  assert.equal(effectivePlannedSetting('   ', 2), 'Group');
  assert.equal(effectivePlannedSetting(undefined, 1), 'Individual');
  assert.equal(effectivePlannedSetting(null, 2), 'Group');

  // 0 (and non-positive / non-finite) leaves setting unchanged
  assert.equal(effectivePlannedSetting('Group', 0), 'Group');
  assert.equal(effectivePlannedSetting('Individual', 0), 'Individual');
  assert.equal(effectivePlannedSetting('', 0), '');
  assert.equal(effectivePlannedSetting('Push-In', 0), 'Push-In');
  assert.equal(effectivePlannedSetting('Group', -1), 'Group');
  assert.equal(effectivePlannedSetting('Group', Number.NaN), 'Group');

  // Preserve Push-In, Evaluation, and custom settings regardless of participant count
  for (const custom of ['Push-In', 'Evaluation', 'Teletherapy', 'Consult']) {
    assert.equal(effectivePlannedSetting(custom, 0), custom);
    assert.equal(effectivePlannedSetting(custom, 1), custom);
    assert.equal(effectivePlannedSetting(custom, 2), custom);
    assert.equal(effectivePlannedSetting(`  ${custom}  `, 2), custom);
  }

  // Convenience wrapper defaults to plan.studentIds.length and accepts explicit override
  assert.equal(effectivePlanSetting({ setting: 'Group', studentIds: ['s1'] }), 'Individual');
  assert.equal(effectivePlanSetting({ setting: 'Individual', studentIds: ['s1', 's2'] }), 'Group');
  assert.equal(effectivePlanSetting({ setting: 'Group', studentIds: ['s1'] }, 2), 'Group');
});

test('single-student one-off moves update stored settings on split, surviving solo, join, and full cycle', () => {
  const data = makeBaseData();
  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-group',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-blank',
      studentIds: ['s1', 's3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-08',
      everyWeeks: 0,
      setting: '',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-pushin',
      studentIds: ['s1', 's2'],
      start: 11 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
      setting: 'Push-In',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-solo',
      studentIds: ['s3'],
      start: 13 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      setting: 'Individual',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-eval-solo',
      studentIds: ['s3'],
      start: 14 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
      setting: 'Evaluation',
    },
  ];

  // 1. Split s1 from 2-student Group one-off -> new solo is Individual, surviving solo becomes Individual
  const splitGroup = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'oneoff-group',
      sourceDate: '2026-12-07',
      destination: { kind: 'new-one-off', date: '2026-12-07', start: 10 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'split-1' },
  );
  assert.equal(splitGroup.applied, true);
  assert.equal(splitGroup.data.plannedSessions.find((p) => p.id === 'split-1')?.setting, 'Individual');
  assert.equal(splitGroup.data.plannedSessions.find((p) => p.id === 'oneoff-group')?.setting, 'Individual');

  // 2. Cycle: move s1 back from split-1 into surviving solo oneoff-group -> split-1 removed, oneoff-group becomes Group again
  const cycleBack = sessionMove.applyStudentMove(
    splitGroup.data,
    {
      studentId: 's1',
      sourcePlanId: 'split-1',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'oneoff-group', targetDate: '2026-12-07' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(cycleBack.applied, true);
  assert.equal(cycleBack.removedSourcePlan, true);
  assert.equal(cycleBack.data.plannedSessions.find((p) => p.id === 'split-1'), undefined);
  assert.equal(cycleBack.data.plannedSessions.find((p) => p.id === 'oneoff-group')?.setting, 'Group');

  // 3. Split s1 from blank-setting one-off -> both new solo and surviving solo become Individual
  const splitBlank = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'oneoff-blank',
      sourceDate: '2026-12-08',
      destination: { kind: 'new-one-off', date: '2026-12-08', start: 11 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'split-blank' },
  );
  assert.equal(splitBlank.applied, true);
  assert.equal(splitBlank.data.plannedSessions.find((p) => p.id === 'split-blank')?.setting, 'Individual');
  assert.equal(splitBlank.data.plannedSessions.find((p) => p.id === 'oneoff-blank')?.setting, 'Individual');

  // 4. Split s1 from Push-In one-off -> Push-In preserved on both new and surviving one-off
  const splitPushIn = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'oneoff-pushin',
      sourceDate: '2026-12-09',
      destination: { kind: 'new-one-off', date: '2026-12-09', start: 12 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'split-pushin' },
  );
  assert.equal(splitPushIn.applied, true);
  assert.equal(splitPushIn.data.plannedSessions.find((p) => p.id === 'split-pushin')?.setting, 'Push-In');
  assert.equal(splitPushIn.data.plannedSessions.find((p) => p.id === 'oneoff-pushin')?.setting, 'Push-In');

  // 5. Join s1 into solo Individual one-off -> target becomes Group
  const joinSolo = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'oneoff-group',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'oneoff-solo', targetDate: '2026-12-07' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(joinSolo.applied, true);
  assert.equal(joinSolo.data.plannedSessions.find((p) => p.id === 'oneoff-solo')?.setting, 'Group');
  assert.equal(joinSolo.data.plannedSessions.find((p) => p.id === 'oneoff-group')?.setting, 'Individual');

  // 6. Join s1 into solo Evaluation one-off -> Evaluation preserved
  const joinEval = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'oneoff-pushin',
      sourceDate: '2026-12-09',
      destination: { kind: 'existing-occurrence', targetPlanId: 'oneoff-eval-solo', targetDate: '2026-12-09' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(joinEval.applied, true);
  assert.equal(joinEval.data.plannedSessions.find((p) => p.id === 'oneoff-eval-solo')?.setting, 'Evaluation');
});

test('repeating plan single-date exceptions never mutate template setting and project/calendar stay date-accurate', () => {
  const data = makeBaseData();
  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'rep-group',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'rep-solo',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Individual',
    },
  ];

  // Move s1 from rep-group into rep-solo on 2026-12-07 only
  const moved = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'rep-group',
      sourceDate: '2026-12-07',
      destination: { kind: 'existing-occurrence', targetPlanId: 'rep-solo', targetDate: '2026-12-07' },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(moved.applied, true);

  // Stored templates are untouched
  assert.equal(moved.data.plannedSessions.find((p) => p.id === 'rep-group')?.setting, 'Group');
  assert.equal(moved.data.plannedSessions.find((p) => p.id === 'rep-solo')?.setting, 'Individual');

  // Week 1 (2026-12-07): rep-group has 1 student -> Individual; rep-solo has 2 students -> Group
  const week1 = sessionWeekProjection.projectSessionWeek({
    data: moved.data,
    monday: '2026-12-07',
    todayIso: '2026-12-07',
  });
  assert.equal(week1.events.find((e) => e.id === 'plan:rep-group:2026-12-07')?.settingLabel, 'Individual');
  assert.equal(week1.events.find((e) => e.id === 'plan:rep-solo:2026-12-07')?.settingLabel, 'Group');

  // Week 2 (2026-12-14): untouched recurring dates stay Group / Individual
  const week2 = sessionWeekProjection.projectSessionWeek({
    data: moved.data,
    monday: '2026-12-14',
    todayIso: '2026-12-07',
  });
  assert.equal(week2.events.find((e) => e.id === 'plan:rep-group:2026-12-14')?.settingLabel, 'Group');
  assert.equal(week2.events.find((e) => e.id === 'plan:rep-solo:2026-12-14')?.settingLabel, 'Individual');

  // AvailabilityCalendar week schedule parity
  const calWeek1 = calendarEvents.buildWeekSchedule(moved.data, '2026-12-07', new Date(2026, 11, 7));
  const mon1 = calWeek1.schoolDays.find((d) => d.iso === '2026-12-07');
  assert.equal(sessionSetting.effectivePlanSetting(mon1.sessions.find((s) => s.plan.id === 'rep-group').plan), 'Individual');
  assert.equal(sessionSetting.effectivePlanSetting(mon1.sessions.find((s) => s.plan.id === 'rep-solo').plan), 'Group');

  const calWeek2 = calendarEvents.buildWeekSchedule(moved.data, '2026-12-14', new Date(2026, 11, 7));
  const mon2 = calWeek2.schoolDays.find((d) => d.iso === '2026-12-14');
  assert.equal(sessionSetting.effectivePlanSetting(mon2.sessions.find((s) => s.plan.id === 'rep-group').plan), 'Group');
  assert.equal(sessionSetting.effectivePlanSetting(mon2.sessions.find((s) => s.plan.id === 'rep-solo').plan), 'Individual');
});

test('partial remaining group logging prefills Group from effective full occurrence roster', () => {
  const data = makeBaseData();
  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-group',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-solo-boosted',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Individual',
      participantExceptions: {
        '2026-12-07': { add: ['s1'] },
      },
    },
  ];

  // s1 already logged for both occurrences; s2 and s3 remain
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'log-1',
      date: '2026-12-07',
      startMinute: 9 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-group', date: '2026-12-07', start: 9 * 60 },
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-2',
      date: '2026-12-07',
      startMinute: 10 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-solo-boosted', date: '2026-12-07', start: 10 * 60 },
    },
  ];

  const proj = sessionWeekProjection.projectSessionWeek({
    data,
    monday: '2026-12-07',
    todayIso: '2026-12-07',
  });

  // Mixed group event shows Group and opens only s2 while prefilling Group
  const evGroup = proj.events.find((e) => e.id === 'plan:p-group:2026-12-07');
  assert.equal(evGroup?.kind, 'mixed');
  assert.equal(evGroup?.settingLabel, 'Group');
  const targetGroup = evGroup?.actionTargets['log-remaining'];
  assert.equal(targetGroup?.kind, 'log-plan');
  assert.deepEqual(targetGroup?.studentIds, ['s2']);
  assert.deepEqual(targetGroup?.plan.studentIds, ['s1', 's2']);

  const reqGroup = sessionDraft.plannedOpenRequest(targetGroup.plan, targetGroup.date, {
    studentIds: targetGroup.studentIds,
  });
  assert.deepEqual(reqGroup.studentIds, ['s2']);
  assert.equal(reqGroup.setting, 'Group');
  const draftGroup = sessionDraft.draftFor(data, reqGroup, undefined);
  assert.equal(draftGroup.setting, 'Group');
  assert.deepEqual(draftGroup.entries.map((e) => e.studentId), ['s2']);

  // Mixed boosted-individual event also shows Group and prefills Group for remaining s3
  const evBoosted = proj.events.find((e) => e.id === 'plan:p-solo-boosted:2026-12-07');
  assert.equal(evBoosted?.kind, 'mixed');
  assert.equal(evBoosted?.settingLabel, 'Group');
  const targetBoosted = evBoosted?.actionTargets['log-remaining'];
  const reqBoosted = sessionDraft.plannedOpenRequest(targetBoosted.plan, targetBoosted.date, {
    studentIds: targetBoosted.studentIds,
  });
  assert.deepEqual(reqBoosted.studentIds, ['s3']);
  assert.equal(reqBoosted.setting, 'Group');
});

test('saved logs, live drafts, and legacy/backup records keep recorded clinical settings unchanged', () => {
  const data = makeBaseData();
  data.plannedSessions = [
    // Legacy/backup plan with undefined setting and dismissed teammate
    {
      ...defaults.newPlannedSession(),
      id: 'p-legacy-dismissed',
      studentIds: ['s1', 's-dismissed'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      setting: undefined,
    },
    // Group plan reduced to 1 eligible participant because s-dismissed is dismissed on 2026-12-07
    {
      ...defaults.newPlannedSession(),
      id: 'p-group-dismissed',
      studentIds: ['s2', 's-dismissed'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Group',
    },
  ];

  // Saved solo log intentionally recorded as 'Group' (clinical history must never be rewritten)
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'log-solo-recorded-group',
      date: '2026-12-08',
      startMinute: 9 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      groupId: '',
    },
    // Saved 2-student group logs intentionally recorded as 'Individual'
    {
      ...defaults.newSessionLog(),
      id: 'log-grp-a',
      date: '2026-12-08',
      startMinute: 11 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      groupId: 'grp-1',
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-grp-b',
      date: '2026-12-08',
      startMinute: 11 * 60,
      studentId: 's2',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      groupId: 'grp-1',
    },
  ];

  // Live 1-student draft intentionally recorded as 'Group'
  data.sessionDrafts = [
    {
      id: 'draft-solo-group',
      activeIdx: 0,
      draft: {
        groupId: '',
        date: '2026-12-09',
        startMinute: 9 * 60,
        setting: 'Group',
        minutes: 30,
        groupNotes: '',
        originalIds: [],
        entries: [{ logId: null, billed: false, studentId: 's3', attendance: 'Present', goals: [], notes: '' }],
      },
      skippedGoals: [],
      skippedObjectives: [],
      removed: [],
    },
  ];

  const proj = sessionWeekProjection.projectSessionWeek({
    data,
    monday: '2026-12-07',
    todayIso: '2026-12-07',
  });

  // Planned occurrences adapt to eligible roster (1 eligible -> Individual)
  assert.equal(proj.events.find((e) => e.id === 'plan:p-legacy-dismissed:2026-12-07')?.settingLabel, 'Individual');
  assert.equal(proj.events.find((e) => e.id === 'plan:p-group-dismissed:2026-12-07')?.settingLabel, 'Individual');
  // Stored repeating template untouched
  assert.equal(data.plannedSessions.find((p) => p.id === 'p-group-dismissed')?.setting, 'Group');

  // Saved logs & live drafts preserve exact recorded setting
  assert.equal(proj.events.find((e) => e.id === 'log:log-solo-recorded-group')?.settingLabel, 'Group');
  assert.equal(proj.events.find((e) => e.id === 'group:grp-1')?.settingLabel, 'Individual');
  assert.equal(proj.events.find((e) => e.id === 'draft:draft-solo-group')?.settingLabel, 'Group');

  // Opening existing log or draft in draftFor preserves recorded setting
  assert.equal(sessionDraft.draftFor(data, { logId: 'log-solo-recorded-group' }, undefined).setting, 'Group');
  assert.equal(sessionDraft.draftFor(data, { logId: 'log-grp-a' }, undefined).setting, 'Individual');
  assert.equal(sessionDraft.draftFor(data, { draftId: 'draft-solo-group' }, data.sessionDrafts[0]).setting, 'Group');

  // Scheduled row log defaults use effective setting
  const dec7Plans = schedule.plansOn(data, '2026-12-07', '2026-12-07');
  const effGroup = dec7Plans.find((p) => p.id === 'p-group-dismissed');
  assert.equal(sessionDraft.plannedOpenRequest(effGroup, '2026-12-07').setting, 'Individual');
  assert.equal(sessionDraft.startingDefaults(data, ['s2'], effGroup).setting, 'Individual');
});

test('no-op move leaves AppData reference unchanged and Undo restores one-off setting writes', () => {
  const data = makeBaseData();
  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-group',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'oneoff-solo',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      setting: 'Individual',
    },
  ];

  // No-op move (solo student onto exact same slot) returns exact original reference
  const noop = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's3',
      sourcePlanId: 'oneoff-solo',
      sourceDate: '2026-12-07',
      destination: { kind: 'new-one-off', date: '2026-12-07', start: 10 * 60, minutes: 30 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(noop.applied, false);
  assert.equal(noop.data, data);

  // Real move reversed via applyUndo restores original 'Group' setting and removes split one-off cleanly
  const moved = sessionMove.applyStudentMove(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'oneoff-group',
      sourceDate: '2026-12-07',
      destination: { kind: 'new-one-off', date: '2026-12-07', start: 11 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'split-undo' },
  );
  assert.equal(moved.applied, true);
  assert.equal(moved.data.plannedSessions.find((p) => p.id === 'oneoff-group')?.setting, 'Individual');
  assert.equal(moved.data.plannedSessions.find((p) => p.id === 'split-undo')?.setting, 'Individual');

  const reverted = undo.applyUndo(moved.data, data, moved.data, ['plannedSessions']);
  assert.equal(reverted.plannedSessions.find((p) => p.id === 'oneoff-group')?.setting, 'Group');
  assert.equal(reverted.plannedSessions.find((p) => p.id === 'split-undo'), undefined);

  // No-op applyUndo (before === after) returns current reference unchanged
  const noopUndo = undo.applyUndo(data, data, noop.data, ['plannedSessions']);
  assert.equal(noopUndo, data);
});
