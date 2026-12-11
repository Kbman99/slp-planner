// Pure exact-date whole-occurrence move rules: in-place one-off moves, repeating splits,
// vacated-occurrence permanence for legacy/pending/dismissed members, exact-occurrence log/draft/edit blocks,
// setting preservation, target eligibility/closures, conflict overrides, store commit, and Undo.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, schedule, sessionDraft, sessionOccurrenceMove, sessionWeekProjection, undo, reports;

before(async () => {
  loader = await createTestLoader();
  const mods = await loader.loadLibs([
    'defaults',
    'schedule',
    'sessionDraft',
    'sessionOccurrenceMove',
    'sessionWeekProjection',
    'undo',
    'reports',
  ]);
  ({ defaults, schedule, sessionDraft, sessionOccurrenceMove, sessionWeekProjection, undo, reports } = mods);
});

after(() => loader.close());

const day = (y, m, d) => new Date(y, m - 1, d);
const reportOpts = () => ({
  who: [],
  from: '2026-08-01',
  to: '2027-06-30',
  initials: false,
  details: true,
  summary: true,
  chart: true,
  scores: true,
  groupNotes: false,
  contactType: '',
  rows: 6,
});

const paint = (row, from, to, value, weekday = null) => {
  if (weekday) {
    if (!row.days[weekday]) row.days[weekday] = schedule.blankSlots();
    for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) row.days[weekday][i] = value;
  } else {
    for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) row.slots[i] = value;
  }
};

function makeFixture() {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: ['2026-12-21'],
    noSchoolDays: ['2026-12-11'],
  };

  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', teacher: 'Ms. Rivera' };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', teacher: 'Ms. Rivera' };
  const s3 = { ...defaults.newStudent(), id: 's3', firstName: 'Aria', lastName: 'Patel', grade: '4th', teacher: 'Mr. Chen' };
  const sPending = {
    ...defaults.newStudent(),
    id: 's-pending',
    firstName: 'Noah',
    lastName: 'Kim',
    grade: '3rd',
    enrolledDate: '2026-12-15',
  };
  const sDismissed = {
    ...defaults.newStudent(),
    id: 's-dismissed',
    firstName: 'Eli',
    lastName: 'Brooks',
    grade: '4th',
    dismissed: true,
  };
  d.students = [s1, s2, s3, sPending, sDismissed];
  d.dismissals = [
    { id: 'dis-1', studentId: 's-dismissed', date: '2026-12-10', reason: 'Dismissed from Speech', notes: '' },
  ];

  const g3 = d.availability.find((r) => r.kind === 'grade' && r.grade === '3rd');
  const g4 = d.availability.find((r) => r.kind === 'grade' && r.grade === '4th');
  paint(g3, 11 * 60 + 30, 12 * 60, 'lunch');
  paint(g4, 12 * 60, 12 * 60 + 30, 'lunch');

  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-group-mon',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Group',
      notes: 'Articulation group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-pushin-tue',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 45,
      date: '2026-12-08',
      everyWeeks: 1,
      weekdays: ['tue'],
      setting: 'Push-In',
      notes: 'Classroom push-in',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-oneoff-wed',
      studentIds: ['s1', 's2'],
      start: 13 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
      weekdays: [],
      until: '',
      setting: 'Group',
      notes: 'Makeup check-in',
      participantExceptions: {
        '2026-12-09': { add: ['s3'], remove: ['s2'] },
      },
    },
  ];

  return d;
}

test('single dated one-off moves in place keeping plan id, resolves original-date exceptions, and repeat moves update in place', () => {
  const before = makeFixture();

  const first = sessionOccurrenceMove.applyOccurrenceMove(
    before,
    {
      sourcePlanId: 'p-oneoff-wed',
      sourceDate: '2026-12-09',
      destination: { date: '2026-12-10', start: 14 * 60 },
    },
    { asOf: '2026-12-07' },
  );

  assert.equal(first.applied, true);
  assert.equal(first.status, 'ready');
  assert.equal(first.movedInPlace, true);
  assert.equal(first.createdPlanId, undefined);
  assert.equal(first.targetPlanId, 'p-oneoff-wed');
  assert.equal(first.target.isNewOneOff, false);
  assert.equal(first.target.movedInPlace, true);

  const moved = first.data.plannedSessions.find((p) => p.id === 'p-oneoff-wed');
  assert.deepEqual(moved, {
    id: 'p-oneoff-wed',
    studentIds: ['s1', 's3'], // original-date exception resolved: s2 removed, s3 added
    start: 14 * 60,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
    weekdays: [],
    until: '',
    setting: 'Group',
    notes: 'Makeup check-in',
  });
  assert.equal(moved.participantExceptions, undefined);
  assert.equal(first.data.plannedSessions.length, before.plannedSessions.length);

  // Unrelated plans and clinical collections keep exact references.
  assert.equal(first.data.plannedSessions[0], before.plannedSessions[0]);
  assert.equal(first.data.plannedSessions[1], before.plannedSessions[1]);
  assert.equal(first.data.sessionLogs, before.sessionLogs);
  assert.equal(first.data.sessionDrafts, before.sessionDrafts);

  // Repeat move of the same one-off updates in place again keeping plan id.
  const second = sessionOccurrenceMove.applyOccurrenceMove(
    first.data,
    {
      sourcePlanId: 'p-oneoff-wed',
      sourceDate: '2026-12-10',
      destination: { date: '2026-12-15', start: 13 * 60 + 30 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(second.applied, true);
  assert.equal(second.movedInPlace, true);
  assert.equal(second.targetPlanId, 'p-oneoff-wed');
  assert.equal(second.data.plannedSessions.length, before.plannedSessions.length);
  const movedAgain = second.data.plannedSessions.find((p) => p.id === 'p-oneoff-wed');
  assert.equal(movedAgain.date, '2026-12-15');
  assert.equal(movedAgain.start, 13 * 60 + 30);
  assert.deepEqual(movedAgain.studentIds, ['s1', 's3']);

  // Starting a session on the moved one-off builds the matching plannedOccurrence ref.
  const openReq = sessionDraft.plannedOpenRequest(movedAgain, '2026-12-15');
  assert.deepEqual(openReq.plannedOccurrence, {
    planId: 'p-oneoff-wed',
    date: '2026-12-15',
    start: 13 * 60 + 30,
  });
});

test('repeating occurrence moves only selected date into one-off preserving roster/notes/setting/duration, and repeat moves update one-off in place', () => {
  const before = makeFixture();
  // Add an exception on 2026-12-07 (add s3) and another on 2026-12-14 (remove s2) to verify isolation.
  before.plannedSessions[0] = {
    ...before.plannedSessions[0],
    participantExceptions: {
      '2026-12-07': { add: ['s3'] },
      '2026-12-14': { remove: ['s2'] },
    },
  };

  const res = sessionOccurrenceMove.applyOccurrenceMove(
    before,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-moved-1' },
  );

  assert.equal(res.applied, true);
  assert.equal(res.status, 'ready');
  assert.equal(res.movedInPlace, false);
  assert.equal(res.createdPlanId, 'oneoff-moved-1');
  assert.equal(res.targetPlanId, 'oneoff-moved-1');

  const src = res.data.plannedSessions.find((p) => p.id === 'p-group-mon');
  const created = res.data.plannedSessions.find((p) => p.id === 'oneoff-moved-1');
  assert.deepEqual(src.studentIds, ['s1', 's2']); // template untouched
  assert.deepEqual(src.participantExceptions, {
    '2026-12-07': { remove: ['s1', 's2'] },
    '2026-12-14': { remove: ['s2'] }, // other-date exception preserved
  });
  assert.deepEqual(created, {
    id: 'oneoff-moved-1',
    studentIds: ['s1', 's2', 's3'], // effective eligible roster on 2026-12-07
    start: 10 * 60,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
    weekdays: [],
    until: '',
    setting: 'Group',
    notes: 'Articulation group',
  });

  // 2026-12-07 is absent; 2026-12-14 keeps its own exception; 2026-12-28 keeps full template; 2026-12-10 has the new one-off.
  assert.deepEqual(schedule.plansOn(res.data, '2026-12-07', '2026-12-07'), []);
  assert.deepEqual(
    schedule.plansOn(res.data, '2026-12-14', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-group-mon', ['s1']]],
  );
  assert.deepEqual(
    schedule.plansOn(res.data, '2026-12-28', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-group-mon', ['s1', 's2']]],
  );
  assert.deepEqual(
    schedule.plansOn(res.data, '2026-12-10', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['oneoff-moved-1', ['s1', 's2', 's3']]],
  );

  // Weekly template report still reflects recurring Monday template.
  const report = reports.buildReport(res.data, 'schedule', reportOpts(), day(2026, 12, 7));
  assert.ok(report.csv.rows.some((r) => r[1] === 'Monday' && r[3] === 'Maya Lopez'));
  assert.ok(report.csv.rows.some((r) => r[1] === 'Monday' && r[3] === 'Theo Nguyen'));

  // Repeat move of the created one-off updates it in place (does NOT create another record).
  const repeat = sessionOccurrenceMove.applyOccurrenceMove(
    res.data,
    {
      sourcePlanId: 'oneoff-moved-1',
      sourceDate: '2026-12-10',
      destination: { date: '2026-12-16', start: 11 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'should-not-be-used' },
  );
  assert.equal(repeat.applied, true);
  assert.equal(repeat.movedInPlace, true);
  assert.equal(repeat.createdPlanId, undefined);
  assert.equal(repeat.targetPlanId, 'oneoff-moved-1');
  assert.equal(repeat.data.plannedSessions.length, res.data.plannedSessions.length);
  assert.equal(repeat.data.plannedSessions.find((p) => p.id === 'oneoff-moved-1').date, '2026-12-16');
});

test('vacated repeating occurrence stays absent even if legacy/pending/dismissed template members later become eligible', () => {
  const before = makeFixture();
  before.plannedSessions[0] = {
    ...before.plannedSessions[0],
    studentIds: ['s1', 's-pending', 's-dismissed'],
  };

  // On 2026-12-07: s1 is eligible, s-pending has enrolledDate 2026-12-15, s-dismissed is dismissed as of 2026-12-10 -> Wait:
  // s-dismissed IS eligible on 2026-12-07 (< 2026-12-10)! Set dismissal date earlier so s-dismissed is already ineligible on 2026-12-07.
  before.dismissals = [
    { id: 'dis-1', studentId: 's-dismissed', date: '2026-12-01', reason: 'Dismissed from Speech', notes: '' },
  ];

  const moved = sessionOccurrenceMove.applyOccurrenceMove(
    before,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-16', start: 10 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-legacy-check' },
  );
  assert.equal(moved.applied, true);

  const created = moved.data.plannedSessions.find((p) => p.id === 'oneoff-legacy-check');
  assert.deepEqual(created.studentIds, ['s1']);
  assert.equal(created.setting, 'Individual'); // Group reduced to 1 effective student

  // Simulate s-pending later becoming enrolled earlier AND s-dismissed being un-dismissed.
  const later = {
    ...moved.data,
    students: moved.data.students.map((s) => {
      if (s.id === 's-pending') return { ...s, enrolledDate: '2026-12-01' };
      if (s.id === 's-dismissed') return { ...s, dismissed: false };
      return s;
    }),
  };

  // Vacated 2026-12-07 occurrence MUST remain absent!
  assert.deepEqual(schedule.plansOn(later, '2026-12-07', '2026-12-07'), []);

  // Recurrence is NOT corrupted: 2026-12-14 includes all three now-eligible template students.
  assert.deepEqual(
    schedule.plansOn(later, '2026-12-14', '2026-12-07').map((p) => [p.id, p.studentIds]),
    [['p-group-mon', ['s1', 's-pending', 's-dismissed']]],
  );
});

test('exact-occurrence readiness: partial linked log, active draft, and edit draft block whole move; unrelated same-day records do not', () => {
  const base = makeFixture();

  // Unrelated same-day log (plannedOccurrence: null) + log on a DIFFERENT date of p-group-mon + unrelated same-day draft.
  base.sessionLogs.push(
    {
      ...defaults.newSessionLog(),
      id: 'log-unlinked-same-day',
      date: '2026-12-07',
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: null,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-other-date-same-plan',
      date: '2026-12-14',
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-group-mon', date: '2026-12-14', start: 9 * 60 },
    },
  );
  base.sessionDrafts.push({
    id: 'draft-unlinked-same-day',
    activeIdx: 0,
    skippedGoals: [],
    skippedObjectives: [],
    removed: [],
    draft: {
      groupId: '',
      date: '2026-12-07',
      setting: 'Group',
      minutes: 30,
      groupNotes: '',
      originalIds: [],
      plannedOccurrence: null,
      entries: [{ logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
    },
  });

  const clean = sessionOccurrenceMove.evaluateOccurrenceMove(
    base,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(clean.status, 'ready');
  assert.equal(
    sessionOccurrenceMove.checkSourceOccurrenceReadiness(base, {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
    }).canMove,
    true,
  );

  // 1) Partial block: saved log for ONLY s1 of [s1, s2], even with actual service date edited to 2026-12-08.
  const withPartialLog = {
    ...base,
    sessionLogs: [
      ...base.sessionLogs,
      {
        ...defaults.newSessionLog(),
        id: 'log-linked-s1',
        date: '2026-12-08',
        studentId: 's1',
        attendance: 'Present',
        setting: 'Group',
        minutes: 30,
        plannedOccurrence: { planId: 'p-group-mon', date: '2026-12-07', start: 9 * 60 },
      },
    ],
  };
  const blockedByLog = sessionOccurrenceMove.applyOccurrenceMove(
    withPartialLog,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(blockedByLog.applied, false);
  assert.equal(blockedByLog.status, 'blocked');
  assert.equal(blockedByLog.data, withPartialLog);
  assert.equal(blockedByLog.blockers[0].code, 'source-occurrence-logged');
  assert.equal(blockedByLog.blockers[0].recordId, 'log-linked-s1');

  // 2) Partial block: active draft for ONLY s2 linked to (p-group-mon, 2026-12-07) preserves draft resume reference.
  const withPartialDraft = {
    ...base,
    sessionDrafts: [
      ...base.sessionDrafts,
      {
        id: 'draft-linked-s2',
        activeIdx: 0,
        skippedGoals: [],
        skippedObjectives: [],
        removed: [],
        draft: {
          groupId: '',
          date: '2026-12-07',
          setting: 'Group',
          minutes: 30,
          groupNotes: '',
          originalIds: [],
          plannedOccurrence: { planId: 'p-group-mon', date: '2026-12-07', start: 9 * 60 },
          entries: [{ logId: null, billed: false, studentId: 's2', attendance: 'Present', goals: [], notes: '' }],
        },
      },
    ],
  };
  const blockedByDraft = sessionOccurrenceMove.applyOccurrenceMove(
    withPartialDraft,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(blockedByDraft.applied, false);
  assert.equal(blockedByDraft.status, 'blocked');
  assert.equal(blockedByDraft.data, withPartialDraft);
  assert.equal(blockedByDraft.blockers[0].code, 'source-occurrence-draft');
  assert.equal(blockedByDraft.blockers[0].recordId, 'draft-linked-s2');
  // Resuming that draft still matches the exact occurrence.
  const resumed = sessionDraft.matchingDraft(blockedByDraft.data, {
    studentIds: ['s1', 's2'],
    date: '2026-12-07',
    plannedOccurrence: { planId: 'p-group-mon', date: '2026-12-07', start: 9 * 60 },
  });
  assert.equal(resumed?.id, 'draft-linked-s2');

  // 3) Edit draft referencing saved log (even if draft.date was changed and draft.plannedOccurrence cleared).
  const withEditDraft = {
    ...withPartialLog,
    sessionDrafts: [
      ...withPartialLog.sessionDrafts,
      {
        id: 'draft-edit-log',
        activeIdx: 0,
        skippedGoals: [],
        skippedObjectives: [],
        removed: [],
        draft: {
          groupId: '',
          date: '2026-12-10',
          setting: 'Group',
          minutes: 30,
          groupNotes: '',
          originalIds: ['log-linked-s1'],
          plannedOccurrence: null,
          entries: [{ logId: 'log-linked-s1', billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
        },
      },
    ],
  };
  const editReadiness = sessionOccurrenceMove.checkSourceOccurrenceReadiness(withEditDraft, {
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
  });
  assert.equal(editReadiness.canMove, false);
  assert.deepEqual(
    editReadiness.blockers.map((b) => [b.code, b.recordId]),
    [
      ['source-occurrence-logged', 'log-linked-s1'],
      ['source-occurrence-draft', 'draft-edit-log'],
    ],
  );
  assert.equal(sessionDraft.matchingDraft(withEditDraft, { logId: 'log-linked-s1' })?.id, 'draft-edit-log');
});

test('preserves non-Group/Individual settings and aligns Group/Individual to effective participant count', () => {
  const d = makeFixture();
  d.plannedSessions.push(
    {
      ...defaults.newPlannedSession(),
      id: 'p-eval-thu',
      studentIds: ['s1'],
      start: 14 * 60,
      minutes: 60,
      date: '2026-12-10',
      everyWeeks: 0,
      setting: 'Evaluation',
      notes: 'Initial speech eval',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-indiv-joined',
      studentIds: ['s1'],
      start: 8 * 60 + 30,
      minutes: 30,
      date: '2026-12-08',
      everyWeeks: 1,
      weekdays: ['tue'],
      setting: 'Individual',
      notes: 'Expanded for today',
      participantExceptions: {
        '2026-12-08': { add: ['s2'] },
      },
    },
  );

  // Push-In preserved.
  const pushIn = sessionOccurrenceMove.applyOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-pushin-tue',
      sourceDate: '2026-12-08',
      destination: { date: '2026-12-10', start: 9 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-pushin' },
  );
  assert.equal(pushIn.applied, true);
  assert.equal(pushIn.data.plannedSessions.find((p) => p.id === 'oneoff-pushin').setting, 'Push-In');

  // Evaluation preserved in place.
  const evalMove = sessionOccurrenceMove.applyOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-eval-thu',
      sourceDate: '2026-12-10',
      destination: { date: '2026-12-15', start: 13 * 60 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(evalMove.applied, true);
  assert.equal(evalMove.data.plannedSessions.find((p) => p.id === 'p-eval-thu').setting, 'Evaluation');

  // Individual with 2 effective participants aligns to Group.
  const expanded = sessionOccurrenceMove.applyOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-indiv-joined',
      sourceDate: '2026-12-08',
      destination: { date: '2026-12-10', start: 11 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-expanded' },
  );
  assert.equal(expanded.applied, true);
  const expandedPlan = expanded.data.plannedSessions.find((p) => p.id === 'oneoff-expanded');
  assert.deepEqual(expandedPlan.studentIds, ['s1', 's2']);
  assert.equal(expandedPlan.setting, 'Group');
});

test('target rejections: invalid dates/times, closures, missing occurrence, dismissals, unenrolled, no-op return unchanged', () => {
  const d = makeFixture();
  d.plannedSessions.push(
    {
      ...defaults.newPlannedSession(),
      id: 'p-with-dismissed',
      studentIds: ['s1', 's-dismissed'],
      start: 8 * 60,
      minutes: 30,
      date: '2026-12-08',
      everyWeeks: 0,
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-with-pending',
      studentIds: ['s1', 's-pending'],
      start: 8 * 60,
      minutes: 30,
      date: '2026-12-15',
      everyWeeks: 0,
      setting: 'Group',
    },
  );

  const cases = [
    [
      'invalid-source-date',
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-02-30', destination: { date: '2026-12-10', start: 9 * 60 } },
    ],
    [
      'invalid-target-date',
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-07', destination: { date: 'not-a-date', start: 9 * 60 } },
    ],
    [
      'invalid-time',
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-07', destination: { date: '2026-12-10', start: 24 * 60 } },
    ],
    [
      'unknown-source-plan',
      { sourcePlanId: 'missing', sourceDate: '2026-12-07', destination: { date: '2026-12-10', start: 9 * 60 } },
    ],
    [
      'source-occurrence-missing',
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-08', destination: { date: '2026-12-10', start: 9 * 60 } },
    ],
    [
      'target-not-school-day', // noSchoolDays: 2026-12-11
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-07', destination: { date: '2026-12-11', start: 9 * 60 } },
    ],
    [
      'target-not-school-day', // noSchoolWeeks: 2026-12-21
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-07', destination: { date: '2026-12-22', start: 9 * 60 } },
    ],
    [
      'target-not-school-day', // weekend
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-07', destination: { date: '2026-12-12', start: 9 * 60 } },
    ],
    [
      'student-dismissed-on-target', // s-dismissed cutoff 2026-12-10
      { sourcePlanId: 'p-with-dismissed', sourceDate: '2026-12-08', destination: { date: '2026-12-10', start: 9 * 60 } },
    ],
    [
      'student-unenrolled-on-target', // s-pending enrolledDate 2026-12-15
      { sourcePlanId: 'p-with-pending', sourceDate: '2026-12-15', destination: { date: '2026-12-14', start: 9 * 60 } },
    ],
    [
      'no-op',
      { sourcePlanId: 'p-group-mon', sourceDate: '2026-12-07', destination: { date: '2026-12-07', start: 9 * 60 } },
    ],
  ];

  for (const [expectedCode, request] of cases) {
    const res = sessionOccurrenceMove.applyOccurrenceMove(d, request, { asOf: '2026-12-07' });
    assert.equal(res.applied, false, `expected ${expectedCode} not to apply`);
    assert.equal(res.status, 'blocked', `expected ${expectedCode} to be blocked`);
    assert.equal(res.data, d, `expected ${expectedCode} to return original data reference unchanged`);
    assert.ok(
      res.blockers.some((b) => b.code === expectedCode),
      `expected blocker ${expectedCode}, got ${JSON.stringify(res.blockers)}`,
    );
  }
});

test('conflict overrides: overlapping clinician/student bookings and availability require explicit confirmation and never silently join', () => {
  const d = makeFixture();

  // 1) Move p-group-mon (s1, s2) onto 2026-12-08 10:15 (overlaps p-pushin-tue 10:00-10:45 with s3 -> clinician-booking).
  const reqOverlap = {
    sourcePlanId: 'p-group-mon',
    sourceDate: '2026-12-07',
    destination: { date: '2026-12-08', start: 10 * 60 + 15 },
  };
  const needsConfirm = sessionOccurrenceMove.applyOccurrenceMove(d, reqOverlap, {
    asOf: '2026-12-07',
    newId: () => 'oneoff-overlap',
  });
  assert.equal(needsConfirm.applied, false);
  assert.equal(needsConfirm.status, 'needs-confirmation');
  assert.equal(needsConfirm.requiresConfirmation, true);
  assert.equal(needsConfirm.data, d);
  assert.ok(needsConfirm.overrides.some((o) => o.kind === 'clinician-booking'));

  // Confirming override applies move without silently merging into p-pushin-tue.
  const confirmed = sessionOccurrenceMove.applyOccurrenceMove(d, reqOverlap, {
    asOf: '2026-12-07',
    newId: () => 'oneoff-overlap',
    allowOverrides: true,
  });
  assert.equal(confirmed.applied, true);
  assert.equal(confirmed.status, 'needs-confirmation');
  const tuePlans = schedule.plansOn(confirmed.data, '2026-12-08', '2026-12-07');
  assert.deepEqual(
    tuePlans.map((p) => [p.id, p.studentIds]),
    [
      ['p-pushin-tue', ['s3']], // untouched, not joined
      ['oneoff-overlap', ['s1', 's2']],
    ],
  );

  // 2) Overlapping another session sharing a student (s1 is in p-oneoff-wed on 2026-12-09 13:00-13:30) -> student-booking.
  const studentBookingEval = sessionOccurrenceMove.evaluateOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-09', start: 13 * 60 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(studentBookingEval.status, 'needs-confirmation');
  assert.ok(studentBookingEval.overrides.some((o) => o.kind === 'student-booking' && o.conflict.studentId === 's1'));

  // 3) Overlapping busy availability (3rd grade lunch 11:30-12:00).
  const lunchEval = sessionOccurrenceMove.evaluateOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 11 * 60 + 30 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(lunchEval.status, 'needs-confirmation');
  assert.ok(lunchEval.overrides.some((o) => o.kind === 'availability'));

  // 4) Shifting a session on the SAME day to overlap its own old slot (9:00-9:30 -> 9:15-9:45) does NOT self-conflict.
  const selfShift = sessionOccurrenceMove.evaluateOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-07', start: 9 * 60 + 15 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(selfShift.status, 'ready');
  assert.deepEqual(selfShift.overrides, []);
});

test('Undo restores both repeating split moves and in-place one-off moves, and commitOccurrenceMoveWithStore re-checks readiness', () => {
  const before = makeFixture();

  // 1) Repeating split + Undo.
  const split = sessionOccurrenceMove.applyOccurrenceMove(
    before,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-undo-1' },
  );
  assert.equal(split.applied, true);
  const undoneSplit = undo.applyUndo(split.data, before, split.data, ['plannedSessions']);
  assert.deepEqual(undoneSplit.plannedSessions, before.plannedSessions);

  // 2) In-place one-off move + Undo.
  const inPlace = sessionOccurrenceMove.applyOccurrenceMove(
    before,
    {
      sourcePlanId: 'p-oneoff-wed',
      sourceDate: '2026-12-09',
      destination: { date: '2026-12-10', start: 14 * 60 },
    },
    { asOf: '2026-12-07' },
  );
  assert.equal(inPlace.applied, true);
  const undoneInPlace = undo.applyUndo(inPlace.data, before, inPlace.data, ['plannedSessions']);
  assert.deepEqual(undoneInPlace.plannedSessions, before.plannedSessions);

  // 3) commitOccurrenceMoveWithStore pushes undo label on clean commit and refuses stale commit if a log appeared.
  let liveData = before;
  let capturedLabel = '';
  const setData = (fn, label) => {
    const next = fn(liveData);
    if (next === liveData) return false;
    liveData = next;
    capturedLabel = label ?? '';
    return true;
  };

  const committed = sessionOccurrenceMove.commitOccurrenceMoveWithStore(
    setData,
    before,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-committed' },
  );
  assert.equal(committed.applied, true);
  assert.ok(committed.undoLabel.includes('Maya L. & Theo N.'));
  assert.equal(capturedLabel, committed.undoLabel);

  // Projecting the week shows the moved occurrence on 2026-12-10 and not on 2026-12-07.
  const week = sessionWeekProjection.projectSessionWeek({
    data: liveData,
    monday: '2026-12-07',
    todayIso: '2026-12-07',
  });
  assert.ok(!week.events.some((e) => e.planId === 'p-group-mon' && e.date === '2026-12-07'));
  assert.ok(week.events.some((e) => e.planId === 'oneoff-committed' && e.date === '2026-12-10'));

  // Stale commit: currentData looks clean, but latestData inside setData now has a linked log.
  const staleCurrent = before;
  liveData = {
    ...before,
    sessionLogs: [
      ...before.sessionLogs,
      {
        ...defaults.newSessionLog(),
        id: 'log-raced',
        date: '2026-12-07',
        studentId: 's1',
        attendance: 'Present',
        setting: 'Group',
        minutes: 30,
        plannedOccurrence: { planId: 'p-group-mon', date: '2026-12-07', start: 9 * 60 },
      },
    ],
  };
  const racedBefore = liveData;
  const racedRes = sessionOccurrenceMove.commitOccurrenceMoveWithStore(
    setData,
    staleCurrent,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07', newId: () => 'oneoff-raced' },
  );
  assert.equal(racedRes.applied, false);
  assert.equal(racedRes.status, 'blocked');
  assert.equal(racedRes.blockers[0].code, 'source-occurrence-logged');
  assert.equal(liveData, racedBefore);
});

test('composeOccurrenceReadinessGuards supports caller-supplied extra readiness checks', () => {
  const d = makeFixture();
  const guard = sessionOccurrenceMove.composeOccurrenceReadinessGuards(
    null,
    () => ({ code: 'custom-lock', message: 'Locked by parent controller.' }),
  );
  const res = sessionOccurrenceMove.applyOccurrenceMove(
    d,
    {
      sourcePlanId: 'p-group-mon',
      sourceDate: '2026-12-07',
      destination: { date: '2026-12-10', start: 10 * 60 },
    },
    { asOf: '2026-12-07', readinessGuard: guard },
  );
  assert.equal(res.applied, false);
  assert.equal(res.status, 'blocked');
  assert.equal(res.data, d);
  assert.equal(res.blockers[0].code, 'custom-lock');
  assert.equal(res.blockers[0].fromReadinessGuard, true);
});
