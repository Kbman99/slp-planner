// Pure unit tests for exact-occurrence readiness guard, join target listing,
// transaction re-check, pointer drag helpers, and per-participant SSR markup.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, readiness, moveUi;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, readiness, moveUi] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('sessionMoveReadiness'),
    loader.load('/src/components/SessionStudentMove.tsx'),
  ]);
});

after(() => loader?.close());

function makeBaseData() {
  const data = defaults.emptyData();
  data.settings.tracker = {
    ...data.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2027-05-28',
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: ['2026-12-09'],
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
    {
      ...defaults.newStudent(),
      id: 's2',
      firstName: 'Owen',
      lastName: 'Tate',
      grade: '3',
      enrolled: true,
      dateAdded: '2026-08-17',
      perPeriod: 'Weekly',
      sessionsPerPeriod: 2,
      serviceMinutes: 30,
    },
    {
      ...defaults.newStudent(),
      id: 's3',
      firstName: 'Nora',
      lastName: 'Vance',
      grade: '4',
      enrolled: true,
      dateAdded: '2026-08-17',
      perPeriod: 'Weekly',
      sessionsPerPeriod: 1,
      serviceMinutes: 30,
    },
  ];
  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'plan-thu',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-03',
      everyWeeks: 1,
      weekdays: ['thu'],
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'plan-fri',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-04',
      everyWeeks: 1,
      weekdays: ['fri'],
      setting: 'Individual',
    },
  ];
  return data;
}

test('exact-readiness guard blocks logged source participant only, never inferring from date alone', () => {
  const data = makeBaseData();

  // Unlinked legacy log on same date must NOT block moving s1.
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-unlinked',
    date: '2026-12-10',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Group',
    minutes: 30,
    plannedOccurrence: null,
  });

  const beforeLinked = readiness.evaluateStudentMoveWithReadiness(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'new-one-off', date: '2026-12-11', start: 11 * 60 },
    },
    { asOf: '2026-12-10' },
  );
  assert.equal(beforeLinked.status, 'ready', 'unlinked same-date log does not block');

  // Linked log for s1 on (plan-thu, 2026-12-10), even with actual service date edited to 2026-12-11.
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-linked-s1',
    date: '2026-12-11',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Group',
    minutes: 30,
    plannedOccurrence: { planId: 'plan-thu', date: '2026-12-10', start: 540 },
  });

  const s1Blocked = readiness.evaluateStudentMoveWithReadiness(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'new-one-off', date: '2026-12-11', start: 11 * 60 },
    },
    { asOf: '2026-12-10' },
  );
  assert.equal(s1Blocked.status, 'blocked');
  assert.equal(s1Blocked.blockers[0].code, 'source-participant-logged');

  // Sibling s2 in the same group occurrence CAN still be moved.
  const s2Ready = readiness.evaluateStudentMoveWithReadiness(
    data,
    {
      studentId: 's2',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'new-one-off', date: '2026-12-11', start: 11 * 60 },
    },
    { asOf: '2026-12-10' },
  );
  assert.equal(s2Ready.status, 'ready', 'sibling participant without log/draft remains movable');
});

test('exact-readiness guard blocks active draft on source participant only and ignores unlinked drafts', () => {
  const data = makeBaseData();

  // Unlinked draft on same date must not block.
  data.sessionDrafts.push({
    id: 'draft-unlinked',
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
      originalIds: [],
      plannedOccurrence: null,
      entries: [{ logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
    },
  });

  assert.equal(
    readiness.checkSourceParticipantReadiness(data, {
      studentId: 's1',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
    }).canMove,
    true,
  );

  // Linked draft containing only s1 blocks s1, not s2.
  data.sessionDrafts.push({
    id: 'draft-linked-s1',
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
      originalIds: [],
      plannedOccurrence: { planId: 'plan-thu', date: '2026-12-10', start: 540 },
      entries: [{ logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
    },
  });

  const s1Check = readiness.checkSourceParticipantReadiness(data, {
    studentId: 's1',
    sourcePlanId: 'plan-thu',
    sourceDate: '2026-12-10',
  });
  assert.equal(s1Check.canMove, false);
  assert.equal(s1Check.blockers[0].code, 'source-participant-draft');

  const s2Check = readiness.checkSourceParticipantReadiness(data, {
    studentId: 's2',
    sourcePlanId: 'plan-thu',
    sourceDate: '2026-12-10',
  });
  assert.equal(s2Check.canMove, true);
});

test('target occurrence becomes read-only once ANY log or active draft references its plannedOccurrence', () => {
  const data = makeBaseData();

  // Unlinked log on target date does NOT mark target read-only.
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-unlinked-fri',
    date: '2026-12-11',
    studentId: 's3',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 30,
    plannedOccurrence: null,
  });

  const joinClean = readiness.evaluateStudentMoveWithReadiness(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'existing-occurrence', targetPlanId: 'plan-fri', targetDate: '2026-12-11' },
    },
    { asOf: '2026-12-10' },
  );
  assert.equal(joinClean.status, 'ready');

  // Once s3 has an active draft linked to (plan-fri, 2026-12-11), target is read-only for s1.
  data.sessionDrafts.push({
    id: 'draft-fri',
    activeIdx: 0,
    skippedGoals: [],
    skippedObjectives: [],
    removed: [],
    draft: {
      groupId: '',
      date: '2026-12-11',
      setting: 'Individual',
      minutes: 30,
      groupNotes: '',
      originalIds: [],
      plannedOccurrence: { planId: 'plan-fri', date: '2026-12-11', start: 600 },
      entries: [{ logId: null, billed: false, studentId: 's3', attendance: 'Present', goals: [], notes: '' }],
    },
  });

  const joinBlockedByDraft = readiness.evaluateStudentMoveWithReadiness(
    data,
    {
      studentId: 's1',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'existing-occurrence', targetPlanId: 'plan-fri', targetDate: '2026-12-11' },
    },
    { asOf: '2026-12-10' },
  );
  assert.equal(joinBlockedByDraft.status, 'blocked');
  assert.equal(joinBlockedByDraft.blockers[0].code, 'target-occurrence-draft');

  // listEligibleJoinTargets includes the read-only target when includeBlocked is true and omits it otherwise.
  const allTargets = readiness.listEligibleJoinTargets(
    data,
    { studentId: 's1', sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' },
    '2026-12-11',
    { asOf: '2026-12-10', includeBlocked: true },
  );
  assert.equal(allTargets.length, 1);
  assert.equal(allTargets[0].evaluation.status, 'blocked');

  const onlyJoinable = readiness.listEligibleJoinTargets(
    data,
    { studentId: 's1', sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' },
    '2026-12-11',
    { asOf: '2026-12-10', includeBlocked: false },
  );
  assert.equal(onlyJoinable.length, 0);
});

test('commitStudentMoveWithStore re-checks exact readiness inside AppData transaction before mutating', () => {
  const staleData = makeBaseData();
  // Simulate latest store data having a newly-created saved log for s1 on (plan-thu, 2026-12-10)
  let storeData = {
    ...staleData,
    sessionLogs: [
      {
        ...defaults.newSessionLog(),
        id: 'log-race',
        date: '2026-12-10',
        studentId: 's1',
        attendance: 'Present',
        setting: 'Group',
        minutes: 30,
        plannedOccurrence: { planId: 'plan-thu', date: '2026-12-10', start: 540 },
      },
    ],
  };

  let undoPushed = null;
  const setData = (fn, undoLabel) => {
    const next = fn(storeData);
    if (next === storeData) return false;
    storeData = next;
    undoPushed = undoLabel;
    return true;
  };

  const blocked = readiness.commitStudentMoveWithStore(
    setData,
    staleData,
    {
      studentId: 's1',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'new-one-off', date: '2026-12-11', start: 11 * 60 },
    },
    { asOf: '2026-12-10' },
  );

  assert.equal(blocked.applied, false);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.blockers[0].code, 'source-participant-logged');
  assert.equal(undoPushed, null, 'blocked transaction must not push Undo toast');

  // Now commit s2 (not logged) cleanly.
  const committed = readiness.commitStudentMoveWithStore(
    setData,
    storeData,
    {
      studentId: 's2',
      sourcePlanId: 'plan-thu',
      sourceDate: '2026-12-10',
      destination: { kind: 'new-one-off', date: '2026-12-11', start: 11 * 60 },
    },
    { asOf: '2026-12-10' },
  );
  assert.equal(committed.applied, true);
  assert.ok(committed.createdPlanId);
  assert.match(undoPushed, /Moved Owen T\./);
  assert.equal(storeData.sessionLogs.length, 1, 'existing logs untouched');
  assert.equal(storeData.plannedSessions.find((p) => p.id === 'plan-thu').studentIds.length, 2, 'recurring template untouched');
});

test('pointer drag helpers enforce threshold, 15-min snap, and never silently join or override', () => {
  assert.equal(readiness.hasExceededDragThreshold(100, 100, 103, 103), false);
  assert.equal(readiness.hasExceededDragThreshold(100, 100, 106, 100), true);

  // 8:00 start (480), 15:00 end (900), 96px/hr -> 24px per 15-min slot
  assert.equal(readiness.snapOffsetToSlot(0, 480, 900, 96, 15), 480);
  assert.equal(readiness.snapOffsetToSlot(25, 480, 900, 96, 15), 495);
  assert.equal(readiness.snapOffsetToSlot(73, 480, 900, 96, 15), 525);

  const readyEval = { status: 'ready', canApply: true, requiresConfirmation: false, blockers: [], overrides: [] };
  const warnEval = { status: 'needs-confirmation', canApply: true, requiresConfirmation: true, blockers: [], overrides: [{ kind: 'availability', message: 'Math' }] };
  const blockedEval = { status: 'blocked', canApply: false, requiresConfirmation: false, blockers: [{ code: 'target-not-school-day', message: 'Holiday' }], overrides: [] };

  assert.deepEqual(
    readiness.decidePointerDropOutcome({ kind: 'new-one-off', date: '2026-12-11', start: 660 }, readyEval).action,
    'commit',
  );
  assert.deepEqual(
    readiness.decidePointerDropOutcome({ kind: 'existing-occurrence', targetPlanId: 'plan-fri', targetDate: '2026-12-11' }, readyEval),
    { action: 'confirm', reason: 'join-existing', evaluation: readyEval },
  );
  assert.deepEqual(
    readiness.decidePointerDropOutcome({ kind: 'new-one-off', date: '2026-12-11', start: 660 }, warnEval),
    { action: 'confirm', reason: 'override', evaluation: warnEval },
  );
  assert.deepEqual(
    readiness.decidePointerDropOutcome({ kind: 'new-one-off', date: '2026-12-09', start: 660 }, blockedEval).action,
    'block',
  );
});

test('MoveStudentActionButton renders one accessible action per participant', () => {
  const data = makeBaseData();
  const html = renderToStaticMarkup(
    React.createElement(
      'div',
      null,
      React.createElement(moveUi.MoveStudentActionButton, {
        data,
        source: { studentId: 's1', sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' },
        onOpenMove: () => {},
      }),
      React.createElement(moveUi.MoveStudentActionButton, {
        data,
        source: { studentId: 's2', sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' },
        onOpenMove: () => {},
      }),
    ),
  );
  assert.match(html, /aria-label="Move Maya Sample…"/);
  assert.match(html, /aria-label="Move Owen Tate…"/);
  assert.match(html, /Move student…/);
});
