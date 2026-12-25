// Pure unit tests for SessionOccurrenceMove dialog helpers, preflight/confirmation states,
// PII selector coverage, and atomic commit revalidation.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { moveMathBase } from './fixtures.mjs';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, schedule, ui;

before(async () => {
  loader = await createTestLoader({ react: true });
  ({ defaults, schedule } = await loader.loadLibs(['defaults', 'schedule']));
  ui = await loader.load('/src/components/SessionOccurrenceMove.tsx');
});

after(() => loader?.close());

function makeFixture() {
  const d = moveMathBase(defaults, schedule, { students: { s1: { lastName: 'Lopez' } }, count: 3 });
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

test('resolveOccurrenceMoveDialogContext resolves all effective participants, preserved minutes, and setting', () => {
  const d = makeFixture();
  const ctx = ui.resolveOccurrenceMoveDialogContext(
    d,
    { sourcePlanId: 'plan-thu-group', sourceDate: '2026-12-10' },
    '2026-12-10',
  );
  assert.equal(ctx.preservedMinutes, 30);
  assert.equal(ctx.sourceSetting, 'Group');
  assert.equal(ctx.isRepeating, true);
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
  assert.equal(unconfirmed.pillLabel, 'Confirm conflicts');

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
