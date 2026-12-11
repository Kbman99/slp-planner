// Pure unit tests for SessionOccurrenceMove dialog helpers, preflight/confirmation states,
// PII selector coverage, and atomic commit revalidation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, schedule, sessionOccurrenceMove, ui;

before(async () => {
  loader = await createTestLoader({ react: true });
  ({ defaults, schedule, sessionOccurrenceMove } = await loader.loadLibs([
    'defaults',
    'schedule',
    'sessionOccurrenceMove',
  ]));
  ui = await loader.load('/src/components/SessionOccurrenceMove.tsx');
});

after(() => loader?.close());

function makeFixture() {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  d.settings.tracker = {
    ...d.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2027-05-28',
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: ['2026-12-09'],
  };
  d.availabilityCategories = [{ id: 'cat-math', name: 'Math', color: '#4c8fd6' }];
  const friSlots = schedule.blankSlots();
  friSlots[schedule.slotOf(13 * 60)] = 'cat-math';
  friSlots[schedule.slotOf(13 * 60 + 15)] = 'cat-math';
  d.availability = [
    {
      id: 'av-s1',
      kind: 'student',
      grade: '',
      studentId: 's1',
      slots: schedule.blankSlots(),
      days: { fri: friSlots },
    },
  ];
  d.students = [
    {
      ...defaults.newStudent(),
      id: 's1',
      firstName: 'Maya',
      lastName: 'Lopez',
      grade: '3',
      dateAdded: '2026-08-17',
    },
    {
      ...defaults.newStudent(),
      id: 's2',
      firstName: 'Owen',
      lastName: 'Tate',
      grade: '3',
      dateAdded: '2026-08-17',
    },
    {
      ...defaults.newStudent(),
      id: 's3',
      firstName: 'Nora',
      lastName: 'Vance',
      grade: '4',
      dateAdded: '2026-08-17',
    },
  ];
  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'plan-thu-group',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-03',
      everyWeeks: 1,
      weekdays: ['thu'],
      setting: 'Group',
      participantExceptions: {
        '2026-12-10': { add: ['s3'] },
      },
    },
    {
      ...defaults.newPlannedSession(),
      id: 'plan-fri-other',
      studentIds: ['s3'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-04',
      everyWeeks: 1,
      weekdays: ['fri'],
      setting: 'Individual',
    },
  ];
  return d;
}

test('OCCURRENCE_MOVE_PII_SELECTORS names every rendered PII class in SessionOccurrenceMove.tsx', () => {
  const source = readFileSync(new URL('../src/components/SessionOccurrenceMove.tsx', import.meta.url), 'utf8');
  assert.ok(ui.OCCURRENCE_MOVE_PII_SELECTORS.includes('.som-participant-name'));
  assert.ok(ui.OCCURRENCE_MOVE_PII_SELECTORS.includes('.som-blocked-item'));
  assert.ok(ui.OCCURRENCE_MOVE_PII_SELECTORS.includes('.som-override-item'));
  for (const sel of ui.OCCURRENCE_MOVE_PII_SELECTORS) {
    const cls = sel.replace(/^\./, '');
    assert.match(source, new RegExp(`["'\`\\s]${cls}["'\`\\s]`), `${sel} should be rendered in SessionOccurrenceMove.tsx`);
  }
});

test('resolveOccurrenceMoveDialogContext resolves all effective participants, preserved minutes, setting, and readiness', () => {
  const d = makeFixture();
  const ctx = ui.resolveOccurrenceMoveDialogContext(
    d,
    { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' },
    '2026-12-10',
  );
  assert.equal(ctx.preservedMinutes, 30);
  assert.equal(ctx.sourceSetting, 'Group');
  assert.equal(ctx.isRepeating, true);
  assert.equal(ctx.sourceReadiness.canMove, true);
  assert.deepEqual(
    ctx.participants.map((p) => p.id),
    ['s1', 's2', 's3'],
    'includes effective date-exception participant on 2026-12-10',
  );
  assert.deepEqual(
    ctx.participants.map((p) => p.fullName),
    ['Maya Lopez', 'Owen Tate', 'Nora Vance'],
  );
});

test('evaluateOccurrenceMoveWithPreflight surfaces exact logged/draft blockers immediately even on initial no-op slot', () => {
  const d = makeFixture();
  const source = { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' };
  const noOpReq = ui.buildOccurrenceMoveRequest(source, '2026-12-10', 9 * 60, 30);

  // Clean occurrence at same slot -> no-op blocker.
  const cleanNoOp = ui.evaluateOccurrenceMoveWithPreflight(d, noOpReq, { asOf: '2026-12-10' });
  assert.equal(cleanNoOp.status, 'blocked');
  assert.deepEqual(cleanNoOp.blockers.map((b) => b.code), ['no-op']);

  // Unrelated same-day log (different planId) does NOT trigger preflight block.
  d.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-unrelated',
    date: '2026-12-10',
    startMinute: 14 * 60,
    studentId: 's1',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 30,
    plannedOccurrence: { planId: 'some-other-plan', date: '2026-12-10', start: 14 * 60 },
  });
  const stillNoOp = ui.evaluateOccurrenceMoveWithPreflight(d, noOpReq, { asOf: '2026-12-10' });
  assert.deepEqual(stillNoOp.blockers.map((b) => b.code), ['no-op']);

  // Exact saved log on source occurrence -> immediately surfaces source-occurrence-logged ahead of no-op.
  d.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-exact',
    date: '2026-12-10',
    startMinute: 9 * 60,
    studentId: 's1',
    attendance: 'Present',
    setting: 'Group',
    minutes: 30,
    plannedOccurrence: { planId: 'plan-thu-group', date: '2026-12-10', start: 9 * 60 },
  });
  const loggedPreflight = ui.evaluateOccurrenceMoveWithPreflight(d, noOpReq, { asOf: '2026-12-10' });
  assert.equal(loggedPreflight.status, 'blocked');
  assert.equal(loggedPreflight.blockers[0].code, 'source-occurrence-logged');
  assert.ok(!loggedPreflight.blockers.some((b) => b.code === 'no-op'));

  // Active draft on source occurrence -> immediately surfaces source-occurrence-draft.
  d.sessionLogs = [];
  d.sessionDrafts.push({
    id: 'draft-exact',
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
      plannedOccurrence: { planId: 'plan-thu-group', date: '2026-12-10', start: 9 * 60 },
      entries: [{ logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
    },
  });
  const draftPreflight = ui.evaluateOccurrenceMoveWithPreflight(d, noOpReq, { asOf: '2026-12-10' });
  assert.equal(draftPreflight.status, 'blocked');
  assert.equal(draftPreflight.blockers[0].code, 'source-occurrence-draft');
});

test('resolveOccurrenceMoveDialogState enforces blocked and explicit conflict confirmation gates', () => {
  const d = makeFixture();
  const source = { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' };

  // Clean destination -> ready.
  const readyEval = ui.evaluateOccurrenceMoveWithPreflight(
    d,
    ui.buildOccurrenceMoveRequest(source, '2026-12-11', 14 * 60, 30),
    { asOf: '2026-12-10' },
  );
  const readyCtrl = ui.resolveOccurrenceMoveDialogState(readyEval, false);
  assert.equal(readyCtrl.status, 'ready');
  assert.equal(readyCtrl.submitDisabled, false);
  assert.equal(readyCtrl.submitLabel, 'Move session');
  assert.equal(readyCtrl.pillLabel, 'Ready');

  // Holiday -> blocked.
  const holidayEval = ui.evaluateOccurrenceMoveWithPreflight(
    d,
    ui.buildOccurrenceMoveRequest(source, '2026-12-09', 14 * 60, 30),
    { asOf: '2026-12-10' },
  );
  const blockedCtrl = ui.resolveOccurrenceMoveDialogState(holidayEval, true);
  assert.equal(blockedCtrl.status, 'blocked');
  assert.equal(blockedCtrl.submitDisabled, true);
  assert.equal(blockedCtrl.pillLabel, 'Blocked');

  // Availability conflict (Fri 13:00 Math for Maya) -> requires explicit confirmation checkbox.
  const conflictEval = ui.evaluateOccurrenceMoveWithPreflight(
    d,
    ui.buildOccurrenceMoveRequest(source, '2026-12-11', 13 * 60, 30),
    { asOf: '2026-12-10' },
  );
  const unconfirmed = ui.resolveOccurrenceMoveDialogState(conflictEval, false);
  assert.equal(unconfirmed.status, 'needs-confirmation');
  assert.equal(unconfirmed.submitDisabled, true);
  assert.equal(unconfirmed.submitLabel, 'Move session anyway');
  assert.equal(unconfirmed.pillLabel, 'Needs confirmation');

  const confirmed = ui.resolveOccurrenceMoveDialogState(conflictEval, true);
  assert.equal(confirmed.submitDisabled, false);
  assert.equal(confirmed.canSubmit, true);
  assert.equal(confirmed.submitLabel, 'Move session anyway');
});

test('formatOccurrenceDestinationSummary formats date, time range, and setting cleanly', () => {
  assert.equal(
    ui.formatOccurrenceDestinationSummary('2026-12-11', 13 * 60, 30, 'Group'),
    'Fri 12/11 · 1:00–1:30 · Group',
  );
  assert.equal(ui.formatOccurrenceDestinationSummary('', 13 * 60, 30), 'Pick a date · 1:00–1:30');
});

test('commitOccurrenceMoveWithStore revalidates against latest store snapshot at atomic commit', () => {
  const initial = makeFixture();
  const source = { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' };
  const req = ui.buildOccurrenceMoveRequest(source, '2026-12-11', 14 * 60, 30);

  // Preflight looks clean on `initial`.
  const pre = ui.evaluateOccurrenceMoveWithPreflight(initial, req, { asOf: '2026-12-10' });
  assert.equal(pre.status, 'ready');

  // Simulate a concurrent saved log landing in store before atomic commit runs.
  let latest = {
    ...initial,
    sessionLogs: [
      ...initial.sessionLogs,
      {
        ...defaults.newSessionLog(),
        id: 'log-race',
        date: '2026-12-10',
        startMinute: 9 * 60,
        studentId: 's1',
        attendance: 'Present',
        setting: 'Group',
        minutes: 30,
        plannedOccurrence: { planId: 'plan-thu-group', date: '2026-12-10', start: 9 * 60 },
      },
    ],
  };

  let mutated = false;
  const setData = (fn) => {
    const next = fn(latest);
    if (next === latest) return false;
    latest = next;
    mutated = true;
    return true;
  };

  const commit = sessionOccurrenceMove.commitOccurrenceMoveWithStore(setData, initial, req, {
    asOf: '2026-12-10',
    allowOverrides: false,
  });
  assert.equal(commit.applied, false);
  assert.equal(commit.status, 'blocked');
  assert.equal(commit.blockers[0].code, 'source-occurrence-logged');
  assert.equal(mutated, false, 'store snapshot remained untouched');
});
