// Focused synthetic tests for src/lib/sessionDragAvailability.ts and
// src/components/SessionDragAvailabilityLayer.tsx (+ CSS invariants).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const cssPath = fileURLToPath(new URL('../src/components/SessionDragAvailabilityLayer.css', import.meta.url));

let loader, defaults, schedule, readiness, dragAvail, layerUi, weekGrid;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, schedule, readiness, dragAvail, layerUi, weekGrid] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('schedule'),
    loader.loadLib('sessionMoveReadiness'),
    loader.loadLib('sessionDragAvailability'),
    loader.load('/src/components/SessionDragAvailabilityLayer.tsx'),
    loader.load('/src/components/SessionWeekGrid.tsx'),
  ]);
});

after(() => loader?.close());

const WEEK_DAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];

function paintRange(slots, startMin, endMin, value) {
  const from = schedule.slotOf(startMin);
  const to = schedule.slotOf(endMin - 1);
  for (let i = from; i <= to; i++) {
    if (i >= 0 && i < slots.length) slots[i] = value;
  }
}

function makeFixture() {
  const data = defaults.emptyData();
  data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  data.settings.tracker = {
    ...data.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2027-05-28',
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: ['2026-12-09'], // Wednesday closed
  };
  data.availabilityCategories = [
    { id: 'cat-lunch', name: 'Lunch', color: '#4c8fd6' },
    { id: 'cat-math', name: 'Math', color: '#2ea3bd' },
    { id: 'cat-art', name: 'Art', color: '#b35cc2' },
    { id: 'cat-arrival', name: 'Arrival', color: '#7a879e' },
  ];
  data.students = [
    {
      ...defaults.newStudent(),
      id: 's1',
      firstName: 'Maya',
      lastName: 'Sample',
      grade: '3',
      enrolled: true,
      dateAdded: '2026-08-17',
    },
    {
      ...defaults.newStudent(),
      id: 's2',
      firstName: 'Owen',
      lastName: 'Tate',
      grade: '4',
      enrolled: true,
      dateAdded: '2026-08-17',
    },
    {
      ...defaults.newStudent(),
      id: 's3',
      firstName: 'Nora',
      lastName: 'Vance',
      grade: '5',
      enrolled: true,
      dateAdded: '2026-08-17',
    },
    {
      ...defaults.newStudent(),
      id: 's-unpainted',
      firstName: 'Eli',
      lastName: 'Unpainted',
      grade: '2',
      enrolled: true,
      dateAdded: '2026-08-17',
    },
  ];

  // Grade 3: Lunch 11:00–11:30 every day
  const g3Slots = schedule.blankSlots();
  paintRange(g3Slots, 11 * 60, 11 * 60 + 30, 'cat-lunch');

  // Grade 4: Art 10:00–10:30 every day
  const g4Slots = schedule.blankSlots();
  paintRange(g4Slots, 10 * 60, 10 * 60 + 30, 'cat-art');

  // Grade 5: Lunch 12:00–12:30 every day
  const g5Slots = schedule.blankSlots();
  paintRange(g5Slots, 12 * 60, 12 * 60 + 30, 'cat-lunch');

  // Student s1 overrides: Tuesday 11:00–11:30 FREE_SLOT, Thursday 9:00–9:30 Math (wait: keep Thu 9:00 clear for group plan, put Math on Mon 9:00–9:30)
  const s1Tue = schedule.blankSlots();
  paintRange(s1Tue, 11 * 60, 11 * 60 + 30, schedule.FREE_SLOT);
  const s1Mon = schedule.blankSlots();
  paintRange(s1Mon, 9 * 60, 9 * 60 + 30, 'cat-math');

  data.availability = [
    { id: 'av-g3', kind: 'grade', grade: '3', studentId: '', slots: g3Slots, days: {} },
    { id: 'av-g4', kind: 'grade', grade: '4', studentId: '', slots: g4Slots, days: {} },
    { id: 'av-g5', kind: 'grade', grade: '5', studentId: '', slots: g5Slots, days: {} },
    {
      id: 'av-s1',
      kind: 'student',
      grade: '',
      studentId: 's1',
      slots: schedule.blankSlots(),
      days: { tue: s1Tue, mon: s1Mon },
    },
  ];

  data.plannedSessions = [
    // Group plan on Thursday 9:00–9:30 with [s1, s2]
    {
      ...defaults.newPlannedSession(),
      id: 'plan-grp',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-03',
      everyWeeks: 1,
      weekdays: ['thu'],
      setting: 'Group',
    },
    // Solo plan on Friday 10:00–10:30 with [s3]
    {
      ...defaults.newPlannedSession(),
      id: 'plan-solo',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-04',
      everyWeeks: 1,
      weekdays: ['fri'],
      setting: 'Individual',
    },
    // Another clinician booking on Tuesday 13:00–13:30 with [s3]
    {
      ...defaults.newPlannedSession(),
      id: 'plan-tue-clinician',
      studentIds: ['s3'],
      start: 13 * 60,
      minutes: 30,
      date: '2026-12-08',
      everyWeeks: 0,
      weekdays: [],
      setting: 'Individual',
    },
  ];

  return data;
}

/**
 * Synthetic whole-occurrence evaluator simulating future `evaluateOccurrenceMove`:
 * removes `sourcePlanId` on `sourceDate` for hypothetical preview and runs exact-date
 * `planConflicts` on the moved occurrence.
 */
function makeSyntheticWholeOccurrenceEvaluator(data, sourcePlanId, sourceDate, asOf = '2026-12-07') {
  const sourcePlan = data.plannedSessions.find((p) => p.id === sourcePlanId);
  const participantIds = sourcePlan
    ? schedule.effectivePlanStudentIds(data, sourcePlan, sourceDate, asOf)
    : [];

  return ({ date, startMin, durationMin }) => {
    if (!sourcePlan) return { status: 'blocked', canApply: false, blockers: [{ code: 'unknown-source-plan' }] };
    if (date === sourceDate && startMin === sourcePlan.start && durationMin === sourcePlan.minutes) {
      return { status: 'blocked', canApply: false, blockers: [{ code: 'no-op' }] };
    }
    const wd = schedule.weekdayOf(date);
    if (!wd) return { status: 'blocked', canApply: false, blockers: [{ code: 'target-not-school-day' }] };

    // Remove source occurrence on sourceDate only for hypothetical preview.
    const nextPlannedSessions = data.plannedSessions.flatMap((p) => {
      if (p.id !== sourcePlanId) return [p];
      if (p.everyWeeks === 0) return [];
      return [
        {
          ...p,
          participantExceptions: {
            ...(p.participantExceptions ?? {}),
            [sourceDate]: { remove: [...participantIds] },
          },
        },
      ];
    });
    const candidatePlan = {
      ...sourcePlan,
      id: '__hypothetical_whole_move__',
      studentIds: participantIds,
      date,
      start: startMin,
      minutes: durationMin,
      everyWeeks: 0,
      weekdays: [],
      participantExceptions: undefined,
    };
    const nextData = { ...data, plannedSessions: [...nextPlannedSessions, candidatePlan] };
    const conflicts = schedule.planConflicts(nextData, candidatePlan, wd, date, asOf);
    if (conflicts.length > 0) {
      return {
        status: 'needs-confirmation',
        canApply: true,
        requiresConfirmation: true,
        overrides: conflicts.map((c) => ({
          kind: c.clinician ? 'clinician-booking' : c.categoryId ? 'availability' : 'student-booking',
          categoryId: c.categoryId,
        })),
      };
    }
    return { status: 'ready', canApply: true, requiresConfirmation: false, blockers: [], overrides: [] };
  };
}

test('single-student free parity with evaluateStudentMoveWithReadiness and per-student split clinician block', () => {
  const data = makeFixture();
  const source = {
    mode: 'student',
    studentId: 's1',
    sourcePlanId: 'plan-grp',
    sourceDate: '2026-12-10',
  };

  const map = dragAvail.computeDragAvailabilityMap(data, source, {
    dayIsos: WEEK_DAYS,
    rangeStartMin: 7 * 60,
    rangeEndMin: 16 * 60,
    asOf: '2026-12-07',
  });

  // Every cell marked 'free' must match evaluateStudentMoveWithReadiness === 'ready'
  let freeChecked = 0;
  for (const iso of WEEK_DAYS) {
    for (const cell of map.days[iso].cells) {
      const evalRes = readiness.evaluateStudentMoveWithReadiness(
        data,
        {
          studentId: source.studentId,
          sourcePlanId: source.sourcePlanId,
          sourceDate: source.sourceDate,
          destination: {
            kind: 'new-one-off',
            date: cell.date,
            start: cell.startMin,
            minutes: map.durationMin,
          },
        },
        { asOf: '2026-12-07' },
      );

      if (cell.status === 'free') {
        freeChecked += 1;
        assert.equal(evalRes.status, 'ready', `Cell ${cell.date}@${cell.startMin} marked free must be ready`);
        assert.equal(evalRes.canApply, true);
        assert.equal(evalRes.requiresConfirmation, false);
        assert.equal(evalRes.blockers.length, 0);
        assert.equal(evalRes.overrides.length, 0);
      } else if (evalRes.status !== 'ready') {
        assert.notEqual(cell.status, 'free');
      }
    }
  }
  assert.ok(freeChecked > 40, 'Expected substantial free slots across the week');

  // Per-student split: s2 remains in plan-grp on Thu 9:00–9:30, so clinician is STILL blocked on Thu 8:45, 9:00, 9:15.
  for (const startMin of [8 * 60 + 45, 9 * 60, 9 * 60 + 15]) {
    const c = dragAvail.getDragAvailabilityCell(map, '2026-12-10', startMin);
    assert.equal(c.status, 'busy', `Thu ${startMin} should be busy due to remaining group member`);
    assert.equal(c.reasonCode, 'clinician-booked');
    assert.equal(c.reasonLabel, 'Clinician booked');
  }
  // Adjacent slots Thu 8:30 (8:30–9:00) and Thu 9:30 (9:30–10:00) are free.
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-10', 8 * 60 + 30).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-10', 9 * 60 + 30).status, 'free');

  // Exact-occurrence readiness blocker (logged source participant) prevents ANY cell from being 'free'.
  const loggedData = makeFixture();
  loggedData.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-s1-thu',
    date: '2026-12-10',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Group',
    minutes: 30,
    plannedOccurrence: { planId: 'plan-grp', date: '2026-12-10' },
  });
  const blockedMap = dragAvail.computeDragAvailabilityMap(loggedData, source, {
    dayIsos: WEEK_DAYS,
    rangeStartMin: 8 * 60,
    rangeEndMin: 15 * 60,
    asOf: '2026-12-07',
  });
  assert.equal(blockedMap.counts.free, 0);
  const mon9 = dragAvail.getDragAvailabilityCell(blockedMap, '2026-12-07', 10 * 60);
  assert.equal(mon9.status, 'busy');
  assert.equal(mon9.reasonCode, 'readiness-blocked');
  assert.equal(mon9.reasonLabel, 'Session already logged');
});

test('solo student move vacates its own source slot for overlapping starts while blocking no-op', () => {
  const data = makeFixture();
  const map = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's3', sourcePlanId: 'plan-solo', sourceDate: '2026-12-11' },
    { dayIsos: WEEK_DAYS, rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );

  // Fri 10:00 is exact no-op -> busy ('Current slot'), never free
  const same = dragAvail.getDragAvailabilityCell(map, '2026-12-11', 10 * 60);
  assert.equal(same.status, 'busy');
  assert.equal(same.reasonCode, 'current-slot');
  assert.equal(same.reasonLabel, 'Current slot');

  // Fri 9:45 (9:45–10:15) and 10:15 (10:15–10:45) vacate plan-solo -> free!
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-11', 9 * 60 + 45).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-11', 10 * 60 + 15).status, 'free');
});

test('adjacent vs partial overlap across 30-min and 45-min durations', () => {
  const data = makeFixture();
  // s1 has Lunch 11:00–11:30 on Monday 2026-12-07
  const map30 = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's1', sourcePlanId: 'plan-grp', sourceDate: '2026-12-10', durationMin: 30 },
    { dayIsos: ['2026-12-07'], rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );

  assert.equal(dragAvail.getDragAvailabilityCell(map30, '2026-12-07', 10 * 60 + 30).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map30, '2026-12-07', 10 * 60 + 45).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map30, '2026-12-07', 10 * 60 + 45).reasonLabel, 'Lunch');
  assert.equal(dragAvail.getDragAvailabilityCell(map30, '2026-12-07', 11 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map30, '2026-12-07', 11 * 60 + 15).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map30, '2026-12-07', 11 * 60 + 30).status, 'free');

  const map45 = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's1', sourcePlanId: 'plan-grp', sourceDate: '2026-12-10', durationMin: 45 },
    { dayIsos: ['2026-12-07'], rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );
  assert.equal(dragAvail.getDragAvailabilityCell(map45, '2026-12-07', 10 * 60 + 15).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map45, '2026-12-07', 10 * 60 + 30).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map45, '2026-12-07', 11 * 60 + 30).status, 'free');
});

test('weekday and FREE_SLOT availability overrides are respected', () => {
  const data = makeFixture();
  const map = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's1', sourcePlanId: 'plan-grp', sourceDate: '2026-12-10' },
    { dayIsos: ['2026-12-07', '2026-12-08'], rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );

  // Monday 9:00–9:30 has student weekday override 'Math'; Tuesday 9:00–9:30 is free
  const mon9 = dragAvail.getDragAvailabilityCell(map, '2026-12-07', 9 * 60);
  assert.equal(mon9.status, 'busy');
  assert.equal(mon9.reasonLabel, 'Math');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-08', 9 * 60).status, 'free');

  // Monday 11:00–11:30 inherits grade Lunch; Tuesday 11:00–11:30 overrides with FREE_SLOT -> free!
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 11 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-08', 11 * 60).status, 'free');
});

test('unknown status is distinct from busy and free, including unpainted student and outside painted grid', () => {
  const data = makeFixture();
  // Add a solo plan for s-unpainted on Monday 8:00–8:30
  data.plannedSessions.push({
    ...defaults.newPlannedSession(),
    id: 'plan-unpainted',
    studentIds: ['s-unpainted'],
    start: 8 * 60,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
    weekdays: [],
    setting: 'Individual',
  });

  const unpaintedMap = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's-unpainted', sourcePlanId: 'plan-unpainted', sourceDate: '2026-12-07' },
    { dayIsos: WEEK_DAYS, rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );

  // Never marks unpainted student slots as 'free'
  assert.equal(unpaintedMap.counts.free, 0);
  assert.equal(unpaintedMap.missingAvailabilityCount, 1);

  // Open slot with no booking -> unknown
  const tue10 = dragAvail.getDragAvailabilityCell(unpaintedMap, '2026-12-08', 10 * 60);
  assert.equal(tue10.status, 'unknown');
  assert.equal(tue10.reasonCode, 'missing-availability');
  assert.equal(tue10.reasonLabel, 'Availability not painted');

  // Clinician booking on Tue 13:00–13:30 still wins over unknown -> busy
  const tue13 = dragAvail.getDragAvailabilityCell(unpaintedMap, '2026-12-08', 13 * 60);
  assert.equal(tue13.status, 'busy');
  assert.equal(tue13.reasonCode, 'clinician-booked');

  // Closed Wednesday still wins over unknown -> closed
  const wed10 = dragAvail.getDragAvailabilityCell(unpaintedMap, '2026-12-09', 10 * 60);
  assert.equal(wed10.status, 'closed');

  // Outside painted grid (7:00–16:00) when schoolDay is wider (6:30–16:30)
  const wideData = makeFixture();
  wideData.settings.schoolDay = { start: 6 * 60 + 30, end: 16 * 60 + 30 };
  // Paint 7:00–7:15 as Arrival on Grade 3
  const g3 = wideData.availability.find((r) => r.id === 'av-g3');
  paintRange(g3.slots, 7 * 60, 7 * 60 + 15, 'cat-arrival');

  const wideMap = dragAvail.computeDragAvailabilityMap(
    wideData,
    { mode: 'student', studentId: 's1', sourcePlanId: 'plan-grp', sourceDate: '2026-12-10', durationMin: 30 },
    { dayIsos: ['2026-12-08'], rangeStartMin: 6 * 60, rangeEndMin: 17 * 60, asOf: '2026-12-07' },
  );

  // 6:00–6:30 is outside schoolDay (6:30–16:30) -> closed
  assert.equal(dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 6 * 60).status, 'closed');
  assert.equal(dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 6 * 60).reasonCode, 'outside-school-hours');

  // 6:30–7:00 is inside schoolDay but outside painted grid (7:00–16:00) -> unknown
  const earlyUnknown = dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 6 * 60 + 30);
  assert.equal(earlyUnknown.status, 'unknown');
  assert.equal(earlyUnknown.reasonCode, 'outside-painted-grid');

  // 6:45–7:15 overlaps painted 'Arrival' at 7:00–7:15 -> busy wins over unknown!
  const partialBusy = dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 6 * 60 + 45);
  assert.equal(partialBusy.status, 'busy');
  assert.equal(partialBusy.reasonLabel, 'Arrival');

  // 7:15–7:45 is inside painted grid and free -> free
  assert.equal(dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 7 * 60 + 15).status, 'free');

  // 15:30–16:00 is at the tail of painted grid -> free
  assert.equal(dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 15 * 60 + 30).status, 'free');

  // 15:45–16:15 extends past 16:00 painted grid while still <= 16:30 schoolDay -> unknown
  const lateUnknown = dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 15 * 60 + 45);
  assert.equal(lateUnknown.status, 'unknown');
  assert.equal(lateUnknown.reasonCode, 'outside-painted-grid');

  // 16:15–16:45 extends past 16:30 schoolDay -> closed
  assert.equal(dragAvail.getDragAvailabilityCell(wideMap, '2026-12-08', 16 * 60 + 15).status, 'closed');
});

test('whole-occurrence group intersection, hypothetical source removal, and evaluator parity', () => {
  const data = makeFixture();
  const evaluator = makeSyntheticWholeOccurrenceEvaluator(data, 'plan-grp', '2026-12-10', '2026-12-07');

  const map = dragAvail.computeDragAvailabilityMap(
    data,
    {
      mode: 'occurrence',
      sourcePlanId: 'plan-grp',
      sourceDate: '2026-12-10',
      evaluateCandidate: evaluator,
    },
    { dayIsos: ['2026-12-07', '2026-12-10'], rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );

  // Monday group intersection of [s1, s2]:
  // s1 has Math 9:00–9:30 and Lunch 11:00–11:30; s2 has Art 10:00–10:30.
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 9 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 9 * 60).reasonLabel, 'Math');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 9 * 60 + 30).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 9 * 60 + 45).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 10 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 10 * 60).reasonLabel, 'Art');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 10 * 60 + 30).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 11 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-07', 11 * 60).reasonLabel, 'Lunch');

  // Thursday whole-occurrence removal: plan-grp itself at Thu 9:00–9:30 is removed for preview!
  // Thu 9:00 is no-op -> busy ('Current slot'), while Thu 9:15 (9:15–9:45) is FREE (no clinician self-block)!
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-10', 9 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-10', 9 * 60).reasonCode, 'current-slot');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-10', 9 * 60 + 15).status, 'free');

  // Mixed painted + unpainted group: busy wins where s1 is busy, unknown where s1 is free.
  const mixedMap = dragAvail.computeDragAvailabilityMap(
    data,
    {
      mode: 'occurrence',
      sourcePlanId: 'plan-grp',
      sourceDate: '2026-12-10',
      studentIds: ['s1', 's-unpainted'],
      evaluateCandidate: () => ({ status: 'ready', canApply: true, requiresConfirmation: false }),
    },
    { dayIsos: ['2026-12-07'], rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );
  assert.equal(dragAvail.getDragAvailabilityCell(mixedMap, '2026-12-07', 9 * 60).status, 'busy');
  assert.equal(dragAvail.getDragAvailabilityCell(mixedMap, '2026-12-07', 9 * 60 + 30).status, 'unknown');
  assert.equal(
    dragAvail.getDragAvailabilityCell(mixedMap, '2026-12-07', 9 * 60 + 30).reasonLabel,
    'Availability not painted (1 of 2)',
  );

  // Guard: if whole-move evaluator says blocked/needs-confirmation, NEVER mark 'free'
  const guardedMap = dragAvail.computeDragAvailabilityMap(
    data,
    {
      mode: 'occurrence',
      sourcePlanId: 'plan-grp',
      sourceDate: '2026-12-10',
      evaluateCandidate: () => ({
        status: 'blocked',
        canApply: false,
        blockers: [{ code: 'source-occurrence-draft' }],
      }),
    },
    { dayIsos: ['2026-12-07'], rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );
  assert.equal(guardedMap.counts.free, 0);
  assert.equal(dragAvail.getDragAvailabilityCell(guardedMap, '2026-12-07', 9 * 60 + 30).reasonLabel, 'Draft in progress');
});

test('closed school calendar days, no-school weeks, and outside school hours', () => {
  const data = makeFixture();
  data.settings.tracker.noSchoolWeeks = ['2026-12-14'];

  const map = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's1', sourcePlanId: 'plan-grp', sourceDate: '2026-12-10' },
    {
      dayIsos: ['2026-12-09', '2026-12-14', '2026-12-08'],
      rangeStartMin: 7 * 60,
      rangeEndMin: 16 * 60,
      asOf: '2026-12-07',
    },
  );

  // Wednesday 2026-12-09 (noSchoolDays) -> single merged closed run
  assert.equal(map.days['2026-12-09'].isSchoolDay, false);
  assert.equal(map.days['2026-12-09'].runs.length, 1);
  assert.equal(map.days['2026-12-09'].runs[0].status, 'closed');
  assert.equal(map.days['2026-12-09'].runs[0].reasonLabel, 'No school');

  // Monday 2026-12-14 (noSchoolWeeks) -> single merged closed run
  assert.equal(map.days['2026-12-14'].runs.length, 1);
  assert.equal(map.days['2026-12-14'].runs[0].status, 'closed');
  assert.equal(map.days['2026-12-14'].runs[0].reasonLabel, 'No school week');

  // Tuesday 2026-12-08: 7:00–8:00 and 14:45–16:00 (30-min session ends after 15:00) -> closed
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-08', 7 * 60).status, 'closed');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-08', 14 * 60 + 30).status, 'free');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-08', 14 * 60 + 45).status, 'closed');
  assert.equal(dragAvail.getDragAvailabilityCell(map, '2026-12-08', 14 * 60 + 45).reasonCode, 'outside-school-hours');
});

test('performance on a representative 55-student caseload week and O(1) hover lookups', () => {
  const data = defaults.emptyData();
  data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  data.settings.tracker = {
    ...data.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2027-05-28',
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  data.availabilityCategories = [
    { id: 'lunch', name: 'Lunch', color: '#4c8fd6' },
    { id: 'core', name: 'Core', color: '#2ea3bd' },
  ];

  const grades = ['KG', '1', '2', '3', '4', '5'];
  for (let i = 0; i < 55; i++) {
    data.students.push({
      ...defaults.newStudent(),
      id: `stu-${i}`,
      firstName: `Student${i}`,
      lastName: `Case${i}`,
      grade: grades[i % grades.length],
      enrolled: true,
      dateAdded: '2026-08-17',
    });
  }
  for (let g = 0; g < grades.length; g++) {
    const slots = schedule.blankSlots();
    paintRange(slots, (11 + (g % 2)) * 60, (11 + (g % 2)) * 60 + 30, 'lunch');
    paintRange(slots, 9 * 60, 9 * 60 + 30, 'core');
    data.availability.push({ id: `av-g-${g}`, kind: 'grade', grade: grades[g], studentId: '', slots, days: {} });
  }
  const wds = ['mon', 'tue', 'wed', 'thu', 'fri'];
  for (let p = 0; p < 45; p++) {
    const wd = wds[p % 5];
    const start = 8 * 60 + ((p * 30) % (6 * 60));
    data.plannedSessions.push({
      ...defaults.newPlannedSession(),
      id: `plan-${p}`,
      studentIds: [`stu-${p % 55}`, `stu-${(p + 1) % 55}`],
      start,
      minutes: 30,
      date: '2026-09-07',
      everyWeeks: 1,
      weekdays: [wd],
      setting: 'Group',
    });
  }
  for (let l = 0; l < 250; l++) {
    data.sessionLogs.push({
      ...defaults.newSessionLog(),
      id: `log-${l}`,
      date: '2026-11-30',
      studentId: `stu-${l % 55}`,
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: `plan-${l % 45}`, date: '2026-11-30' },
    });
  }

  const t0 = performance.now();
  const map = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 'stu-0', sourcePlanId: 'plan-0', sourceDate: '2026-12-07' },
    { dayIsos: WEEK_DAYS, rangeStartMin: 7 * 60, rangeEndMin: 16 * 60, asOf: '2026-12-07' },
  );
  const buildMs = performance.now() - t0;

  assert.equal(map.dayIsos.length, 5);
  assert.equal(map.days['2026-12-07'].cells.length, 36);
  assert.ok(buildMs < 200, `Expected representative week availability map < 200ms, got ${buildMs.toFixed(1)}ms`);

  // Simulate 1,000 pointer-motion lookups without recomputation
  const t1 = performance.now();
  let hits = 0;
  for (let i = 0; i < 1000; i++) {
    const c = dragAvail.getDragAvailabilityCell(map, WEEK_DAYS[i % 5], 8 * 60 + ((i % 28) * 15));
    if (c) hits += 1;
  }
  const lookupMs = performance.now() - t1;
  assert.equal(hits, 1000);
  assert.ok(lookupMs < 25, `Expected 1,000 O(1) hover lookups < 25ms, got ${lookupMs.toFixed(2)}ms`);
});

test('SSR markup, Words-Plus-Color legend, accessible live reason, zero PII, and CSS non-interception invariants', () => {
  const data = makeFixture();
  const map = dragAvail.computeDragAvailabilityMap(
    data,
    { mode: 'student', studentId: 's1', sourcePlanId: 'plan-grp', sourceDate: '2026-12-10' },
    { dayIsos: WEEK_DAYS, rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );

  const hoveredSlot = { date: '2026-12-10', startMin: 9 * 60 };
  const hoveredCell = dragAvail.getDragAvailabilityCell(map, hoveredSlot.date, hoveredSlot.startMin);

  const overlayHtml = renderToStaticMarkup(
    React.createElement(layerUi.SessionDragAvailabilityLayer, {
      map,
      dayIso: '2026-12-10',
      rangeStartMin: 8 * 60,
      hourHeightPx: 96,
      activeStartMin: 9 * 60,
    }),
  );
  const legendHtml = renderToStaticMarkup(
    React.createElement(layerUi.SessionDragAvailabilityLegend, {
      map,
      hoveredSlot,
    }),
  );
  const previewHtml = renderToStaticMarkup(
    React.createElement(layerUi.SessionDragAvailabilityPreviewReason, {
      cell: hoveredCell,
    }),
  );
  const gridWithOverlayHtml = renderToStaticMarkup(
    React.createElement(weekGrid.SessionWeekGrid, {
      days: WEEK_DAYS.map((iso) => ({ iso })),
      events: [],
      schoolStartMin: 8 * 60,
      schoolEndMin: 15 * 60,
      renderDayOverlay: layerUi.createDragAvailabilityDayOverlayRenderer(map, { activeSlot: hoveredSlot }),
    }),
  );

  // Overlay structure & merged runs
  assert.match(overlayHtml, /class="sdal-col"/);
  assert.match(overlayHtml, /aria-hidden="true"/);
  assert.match(overlayHtml, /data-drag-availability-day="2026-12-10"/);
  assert.match(overlayHtml, /data-availability-status="free"/);
  assert.match(overlayHtml, /data-availability-status="busy"/);
  assert.match(overlayHtml, /is-active-run/);

  // Words legend for all 4 states + accessible live region
  assert.match(legendHtml, />Free</);
  assert.match(legendHtml, />Busy</);
  assert.match(legendHtml, />Unknown</);
  assert.match(legendHtml, />Closed</);
  assert.match(legendHtml, /role="status"/);
  assert.match(legendHtml, /aria-live="polite"/);
  assert.match(legendHtml, /Busy · Clinician booked · 9:00–9:30/);

  // Preview pill matches
  assert.match(previewHtml, /data-preview-availability-status="busy"/);
  assert.match(previewHtml, /Busy · Clinician booked · 9:00–9:30/);

  // Integrates cleanly inside SessionWeekGrid renderDayOverlay
  assert.match(gridWithOverlayHtml, /data-drag-availability-day="2026-12-07"/);
  assert.match(gridWithOverlayHtml, /data-drag-availability-day="2026-12-09"/);
  assert.match(gridWithOverlayHtml, /data-availability-status="closed"/);

  // Zero PII invariant across overlay, legend, preview, and all cell reason labels
  const piiTokens = ['Maya', 'Sample', 'Owen', 'Tate', 'Nora', 'Vance', 'Unpainted'];
  const combinedHtml = `${overlayHtml}\n${legendHtml}\n${previewHtml}`;
  for (const token of piiTokens) {
    assert.equal(combinedHtml.includes(token), false, `Overlay/legend markup must not contain PII "${token}"`);
  }
  for (const iso of WEEK_DAYS) {
    for (const cell of map.days[iso].cells) {
      const joined = `${cell.reasonLabel} ${cell.reasons.join(' ')}`;
      for (const token of piiTokens) {
        assert.equal(joined.includes(token), false, `Cell reason must not contain PII "${token}"`);
      }
    }
  }

  // Scoped CSS invariants: non-intercepting, layered under cards/slot highlight, uses tokens only
  const css = readFileSync(cssPath, 'utf8');
  assert.match(css, /\.sdal-col\s*\{[\s\S]*z-index:\s*2;[\s\S]*pointer-events:\s*none;/);
  assert.match(css, /\.sdal-run\s*\{[\s\S]*pointer-events:\s*none;/);
  assert.match(css, /\.sdal-status-busy[\s\S]*repeating-linear-gradient/);
  assert.match(css, /\.sdal-status-unknown[\s\S]*radial-gradient/);
  assert.match(css, /\.sdal-status-closed[\s\S]*repeating-linear-gradient/);
});
