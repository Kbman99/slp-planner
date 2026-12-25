// Pure unit tests for exact-occurrence readiness guard, join target listing,
// transaction re-check, pointer drag helpers, and per-participant SSR markup.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { moveStudents, schoolYear } from './fixtures.mjs';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, readiness, moveUi, availability, schedule, geom;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, readiness, moveUi, availability, schedule, geom] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('sessionMoveReadiness'),
    loader.load('/src/components/SessionStudentMove.tsx'),
    loader.loadLib('sessionDragAvailability'),
    loader.loadLib('schedule'),
    loader.loadLib('sessionWeekGridGeometry'),
  ]);
});

after(() => loader?.close());

function makeBaseData() {
  const data = defaults.emptyData();
  data.settings.tracker = schoolYear({ lastDay: '2027-05-28', noSchoolDays: ['2026-12-09'] });
  data.students = moveStudents(defaults, {}, 3);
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

  // listEligibleJoinTargets includes the read-only target with its blocked evaluation.
  const allTargets = readiness.listEligibleJoinTargets(
    data,
    { studentId: 's1', sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' },
    '2026-12-11',
    { asOf: '2026-12-10' },
  );
  assert.equal(allTargets.length, 1);
  assert.equal(allTargets[0].evaluation.status, 'blocked');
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
  assert.ok(committed.target?.planId);
  assert.match(undoPushed, /Moved Owen T\./);
  assert.equal(storeData.sessionLogs.length, 1, 'existing logs untouched');
  assert.equal(storeData.plannedSessions.find((p) => p.id === 'plan-thu').studentIds.length, 2, 'recurring template untouched');
});

test('pointer drag helpers enforce threshold, 15-min snap, and never silently join or override', () => {
  assert.equal(readiness.hasExceededDragThreshold(100, 100, 103, 103), false);
  assert.equal(readiness.hasExceededDragThreshold(100, 100, 106, 100), true);

  // 8:00 start (480), 15:00 end (900), 96px/hr -> 24px per 15-min slot
  const scale96 = geom.createWeekTimeScale({ startMin: 480, endMin: 900 }, 96, null);
  assert.equal(geom.snapOffsetPxToSlot(scale96, 0, 15, 'floor'), 480);
  assert.equal(geom.snapOffsetPxToSlot(scale96, 25, 15, 'floor'), 495);
  assert.equal(geom.snapOffsetPxToSlot(scale96, 73, 15, 'floor'), 525);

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

test('snapOffsetPxToSlot round mode preserves source card top without subpixel floor shift', () => {
  // 8:00 start (480), 15:00 end (900), 72px/hr -> 18px per 15-min slot; 9:00 is at 72px.
  const scale72 = geom.createWeekTimeScale({ startMin: 480, endMin: 900 }, 72, null);
  assert.equal(geom.snapOffsetPxToSlot(scale72, 72, 15, 'round'), 540);
  // Subpixel negative jitter (-0.5px) or small vertical hand jitter (-6px / +6px) stays on 9:00!
  assert.equal(geom.snapOffsetPxToSlot(scale72, 71.5, 15, 'round'), 540);
  assert.equal(geom.snapOffsetPxToSlot(scale72, 66, 15, 'round'), 540);
  assert.equal(geom.snapOffsetPxToSlot(scale72, 78, 15, 'round'), 540);
  // +15 min (+18px -> 90px) snaps to 9:15; -15 min (-18px -> 54px) snaps to 8:45.
  assert.equal(geom.snapOffsetPxToSlot(scale72, 90, 15, 'round'), 555);
  assert.equal(geom.snapOffsetPxToSlot(scale72, 54, 15, 'round'), 525);
  // Clamps cleanly at start and end boundaries.
  assert.equal(geom.snapOffsetPxToSlot(scale72, -20, 15, 'round'), 480);
  assert.equal(geom.snapOffsetPxToSlot(scale72, 999, 15, 'round'), 885);
});

test('decideOccurrencePointerDropOutcome confirms blank overlap conflicts and buildOccupiedOccurrenceBlockResult blocks merge', () => {
  const readyEval = { status: 'ready', canApply: true, requiresConfirmation: false, blockers: [], overrides: [] };
  const warnEval = {
    status: 'needs-confirmation',
    canApply: true,
    requiresConfirmation: true,
    blockers: [],
    overrides: [{ kind: 'availability', message: 'Owen T. has Math', conflict: { kind: 'availability' } }],
  };
  const blockedEval = {
    status: 'blocked',
    canApply: false,
    requiresConfirmation: false,
    blockers: [{ code: 'target-not-school-day', message: 'Holiday' }],
    overrides: [],
  };

  // Occupied destination for whole occurrence ALWAYS blocks merge with clear reason.
  const occupiedEval = readiness.buildOccupiedOccurrenceBlockResult();
  assert.equal(occupiedEval.status, 'blocked');
  assert.equal(occupiedEval.blockers[0].code, readiness.OCCUPIED_OCCURRENCE_MERGE_BLOCK_CODE);
  assert.match(occupiedEval.blockers[0].message, /cannot be merged/i);
  assert.equal(readiness.decideOccurrencePointerDropOutcome(occupiedEval).action, 'block');

  // Blank drop with allowed overlap conflicts opens explicit confirmation.
  const confirm = readiness.decideOccurrencePointerDropOutcome(warnEval);
  assert.deepEqual(confirm, { action: 'confirm', reason: 'override', evaluation: warnEval });

  // Clean blank drop commits directly.
  const commit = readiness.decideOccurrencePointerDropOutcome(readyEval);
  assert.equal(commit.action, 'commit');

  // Blocked blank drop stays blocked.
  const blocked = readiness.decideOccurrencePointerDropOutcome(blockedEval);
  assert.equal(blocked.action, 'block');
});

test('createOccurrenceMoveCandidateEvaluator integrates with computeDragAvailabilityMap and multi-member clinical guards', () => {
  const data = makeBaseData();
  // Paint availability for BOTH s1 and s2 so hasAvailabilityInfo is true for both.
  // Give s1 a Math block at 14:30 and s2 a Math conflict on Fri 13:00–13:30 while s1 is free at 13:00.
  data.availabilityCategories = [{ id: 'cat-math', name: 'Math', color: '#4c8fd6' }];
  const s1Slots = schedule.blankSlots();
  s1Slots[schedule.slotOf(14 * 60 + 30)] = 'cat-math';
  const s2FriSlots = schedule.blankSlots();
  s2FriSlots[schedule.slotOf(13 * 60)] = 'cat-math';
  s2FriSlots[schedule.slotOf(13 * 60 + 15)] = 'cat-math';
  data.availability = [
    { id: 'av-s1', kind: 'student', grade: '', studentId: 's1', slots: s1Slots, days: {} },
    { id: 'av-s2', kind: 'student', grade: '', studentId: 's2', slots: schedule.blankSlots(), days: { fri: s2FriSlots } },
  ];
  // Add an UNLINKED same-day log for s1 on Thu 2026-12-10 (must NOT block whole-occurrence drag!).
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-unlinked-same-day',
    date: '2026-12-10',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 20,
  });

  const source = { sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' };
  const map = availability.computeDragAvailabilityMap(
    data,
    {
      mode: 'occurrence',
      ...source,
      durationMin: 30,
      evaluateCandidate: readiness.createOccurrenceMoveCandidateEvaluator(data, source, { asOf: '2026-12-10' }),
    },
    {
      dayIsos: ['2026-12-10', '2026-12-11'],
      rangeStartMin: 8 * 60,
      rangeEndMin: 15 * 60,
      asOf: '2026-12-10',
    },
  );

  // Clean Fri 11:00 is free for both members (unlinked log did not falsely block).
  const fri11 = availability.getDragAvailabilityCell(map, '2026-12-11', 11 * 60);
  assert.equal(fri11?.status, 'free');

  // Fri 13:00 is busy because s2 has Math (even though s1 is free).
  const fri13 = availability.getDragAvailabilityCell(map, '2026-12-11', 13 * 60);
  assert.equal(fri13?.status, 'busy');

  // Thu 9:00 is busy (current slot / no-op), while Thu 9:15 vacates source cleanly -> free.
  const thu900 = availability.getDragAvailabilityCell(map, '2026-12-10', 9 * 60);
  const thu915 = availability.getDragAvailabilityCell(map, '2026-12-10', 9 * 60 + 15);
  assert.equal(thu900?.status, 'busy');
  assert.equal(thu915?.status, 'free');

  // Now link a saved log for ONLY s1 to exact { planId: 'plan-thu', date: '2026-12-10' } -> blocks whole occurrence everywhere!
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-exact-s1',
    date: '2026-12-10',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Group',
    minutes: 30,
    plannedOccurrence: { planId: 'plan-thu', date: '2026-12-10', start: 9 * 60 },
  });
  const blockedMap = availability.computeDragAvailabilityMap(
    data,
    {
      mode: 'occurrence',
      ...source,
      durationMin: 30,
      evaluateCandidate: readiness.createOccurrenceMoveCandidateEvaluator(data, source, { asOf: '2026-12-10' }),
    },
    {
      dayIsos: ['2026-12-10', '2026-12-11'],
      rangeStartMin: 8 * 60,
      rangeEndMin: 15 * 60,
      asOf: '2026-12-10',
    },
  );
  assert.equal(blockedMap.counts.free, 0, 'linked log on any member blocks whole-occurrence availability');
  assert.equal(availability.getDragAvailabilityCell(blockedMap, '2026-12-11', 11 * 60)?.reasonCode, 'readiness-blocked');
});
