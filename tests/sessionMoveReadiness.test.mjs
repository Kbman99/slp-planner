// Pure unit tests for exact-occurrence readiness guard, join target listing,
// transaction re-check, pointer drag helpers, and per-participant SSR markup.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, readiness, moveUi, availability, schedule;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, readiness, moveUi, availability, schedule] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('sessionMoveReadiness'),
    loader.load('/src/components/SessionStudentMove.tsx'),
    loader.loadLib('sessionDragAvailability'),
    loader.loadLib('schedule'),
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

test('snapCardOffsetToSlot preserves source card top without subpixel floor shift', () => {
  // 8:00 start (480), 15:00 end (900), 72px/hr -> 18px per 15-min slot; 9:00 is at 72px.
  assert.equal(readiness.snapCardOffsetToSlot(72, 480, 900, 72, 15), 540);
  // Subpixel negative jitter (-0.5px) or small vertical hand jitter (-6px / +6px) stays on 9:00!
  assert.equal(readiness.snapCardOffsetToSlot(71.5, 480, 900, 72, 15), 540);
  assert.equal(readiness.snapCardOffsetToSlot(66, 480, 900, 72, 15), 540);
  assert.equal(readiness.snapCardOffsetToSlot(78, 480, 900, 72, 15), 540);
  // +15 min (+18px -> 90px) snaps to 9:15; -15 min (-18px -> 54px) snaps to 8:45.
  assert.equal(readiness.snapCardOffsetToSlot(90, 480, 900, 72, 15), 555);
  assert.equal(readiness.snapCardOffsetToSlot(54, 480, 900, 72, 15), 525);
  // Clamps cleanly at start and end boundaries.
  assert.equal(readiness.snapCardOffsetToSlot(-20, 480, 900, 72, 15), 480);
  assert.equal(readiness.snapCardOffsetToSlot(999, 480, 900, 72, 15), 885);
});

test('decideOccurrencePointerDropOutcome blocks occupied merge and confirms blank overlap conflicts', () => {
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
  const occupied = readiness.decideOccurrencePointerDropOutcome(
    { kind: 'existing-occurrence', targetPlanId: 'plan-fri', targetDate: '2026-12-11' },
    readyEval,
  );
  assert.equal(occupied.action, 'block');
  assert.equal(occupied.evaluation.status, 'blocked');
  assert.equal(occupied.evaluation.blockers[0].code, readiness.OCCUPIED_OCCURRENCE_MERGE_BLOCK_CODE);
  assert.match(occupied.evaluation.blockers[0].message, /cannot be merged/i);

  // Blank drop with allowed overlap conflicts opens explicit confirmation.
  const confirm = readiness.decideOccurrencePointerDropOutcome(
    { kind: 'new-one-off', date: '2026-12-11', start: 780, minutes: 30 },
    warnEval,
  );
  assert.deepEqual(confirm, { action: 'confirm', reason: 'override', evaluation: warnEval });

  // Clean blank drop commits directly.
  const commit = readiness.decideOccurrencePointerDropOutcome(
    { kind: 'new-one-off', date: '2026-12-11', start: 660, minutes: 30 },
    readyEval,
  );
  assert.equal(commit.action, 'commit');

  // Blocked blank drop stays blocked.
  const blocked = readiness.decideOccurrencePointerDropOutcome(
    { kind: 'new-one-off', date: '2026-12-09', start: 660, minutes: 30 },
    blockedEval,
  );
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

test('SessionOccurrenceDragHandle renders non-button grip with occurrence data attributes', () => {
  const html = renderToStaticMarkup(
    React.createElement(moveUi.SessionOccurrenceDragHandle, {
      source: { sourcePlanId: 'plan-thu', sourceDate: '2026-12-10' },
      label: 'Maya S. & Owen T.',
      bindProps: {
        onPointerDown: () => {},
        'data-drag-mode': 'occurrence',
        'data-drag-session-id': 'plan:plan-thu:2026-12-10',
        'data-drag-plan-id': 'plan-thu',
        'data-drag-date': '2026-12-10',
        'data-drag-blocked': 'false',
      },
    }),
  );
  assert.doesNotMatch(html, /<button/i, 'occurrence drag handle must never render a nested button');
  assert.match(html, /role="presentation"/);
  assert.match(html, /data-drag-mode="occurrence"/);
  assert.match(html, /data-drag-plan-id="plan-thu"/);
});
