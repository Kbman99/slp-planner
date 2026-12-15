// What Settings → Restore accepts. Everything here is invented.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { loadTestData } from '../scripts/testData.mjs';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let defaults;
let backupFile;
let sessionDraft;
before(async () => {
  loader = await createTestLoader();
  ({ defaults, backupFile, sessionDraft } = await loader.loadLibs(['defaults', 'backupFile', 'sessionDraft']));
});
after(() => loader.close());

const read = (value) => backupFile.readBackup(typeof value === 'string' ? value : JSON.stringify(value));
const refuses = (value, pattern) =>
  assert.throws(
    () => read(value),
    (e) => e instanceof backupFile.BackupFileError && pattern.test(e.message),
  );

/** One record in each list, as the first released version wrote them. */
function firstVersionBackup() {
  const { plannedSessions, sessionDrafts, ...d } = defaults.emptyData();
  const { howAdded, enrolled, enrolledDate, ...student } = defaults.newStudent();
  const { objectives, notes, createdAt, ...goal } = defaults.newGoal();
  const { groupId, groupNotes, ...log } = defaults.newSessionLog();
  delete d.settings.schoolDay;
  d.settings.lists.evalStatus = ['Completed'];
  d.students = [{ ...student, id: 's1', firstName: 'Invented', lastName: 'Student' }];
  d.goals = [{ ...goal, id: 'g1', studentId: 's1', goal: 'Goal 1', start: '2026-01-01' }];
  d.sessionLogs = [
    { ...log, id: 'l1', studentId: 's1', date: '2026-02-01', goals: [{ goal: 'Goal 1', score: '80%', level: '', rating: '', support: '' }] },
  ];
  d.initialEvals = [{ ...defaults.newInitialEval(), id: 'i1', status: 'In Progress' }];
  d.availability = [{ id: 'a1', kind: 'grade', grade: 'K', studentName: '', teacher: '', slots: ['lunch', ''] }];
  return d;
}

function unfinishedSession(data) {
  const draft = sessionDraft.draftFor(defaults.normalizeData(data), { studentIds: ['s1'], date: '2026-02-01' });
  return { id: 'unfinished', draft, activeIdx: 0, skippedGoals: [], skippedObjectives: [], removed: [] };
}

test('JSON that is not a planner backup is refused', () => {
  for (const other of [{}, [], null, 3, 'text', { foo: 1 }, { students: [] }, { settings: {} }, { settings: {}, students: 'none' }, { name: 'x', version: '1.0.0', settings: {}, students: [] }])
    refuses(JSON.stringify(other), /isn't an SLP Planner backup/);
  refuses('{"version":1,"students":[', /can't be read/);
  refuses('', /can't be read/);
  refuses({ ...defaults.emptyData(), version: 2 }, /newer version/);
});

test('a damaged backup is refused, naming the record but nothing in it', () => {
  const base = firstVersionBackup();
  const { goals: _goals, ...noGoals } = base;
  refuses(noGoals, /goal list is missing/);
  refuses({ ...base, students: [null] }, /student 1 of 1 can't be read/);
  refuses({ ...base, students: [{ firstName: 'A', lastName: 'B' }] }, /has no ID/);
  refuses({ ...base, students: [...base.students, base.students[0]] }, /student 2 of 2 has the same ID/);
  const { goals: _g, ...logWithoutGoals } = base.sessionLogs[0];
  refuses({ ...base, sessionLogs: [logWithoutGoals] }, /session log 1 of 1 is missing its “goals”/);
  refuses({ ...base, sessionLogs: [{ ...base.sessionLogs[0], goals: [null] }] }, /“goals” value that can't be read/);
  refuses({ ...base, progressReports: { s1: null } }, /progress report marks/);
  refuses({ ...base, settings: { ...base.settings, lists: { grade: 'K' } } }, /“lists.grade” setting/);
  assert.throws(
    () => read({ ...base, students: [{ ...base.students[0], lastName: 'Synthetic-Secret', notes: 5 }] }),
    (e) => /“notes”/.test(e.message) && !/Synthetic-Secret/.test(e.message),
  );
});

test('availability restores weekday slots and migrates rows without days', () => {
  const base = firstVersionBackup();
  const [legacy] = base.availability;
  const days = { mon: ['lunch', ''], fri: [] };
  const current = { ...legacy, days };
  assert.deepEqual(read({ ...base, availability: [current] }).availability[0].days, days);
  const [migrated] = read(base).availability;
  assert.deepEqual(migrated.days, {});
  // Sheet slots are 15 minutes; the stored grid is 5, so each painted slot becomes three.
  assert.deepEqual(migrated.slots.filter(Boolean), legacy.slots.filter(Boolean).flatMap((v) => [v, v, v]));
});

test('availability saved with 15-minute slots moves onto the 5-minute grid on load', () => {
  const base = firstVersionBackup();
  const old = Array(36).fill('');
  old[4] = 'lunch'; // 8:00–8:15
  const dayOld = Array(36).fill('');
  dayOld[0] = 'recess'; // 7:00–7:15
  const row = { ...base.availability[0], slots: old, days: { mon: dayOld } };
  const [fine] = read({ ...base, availability: [row] }).availability;
  assert.equal(fine.slots.length, 108);
  assert.deepEqual(fine.slots.slice(12, 15), ['lunch', 'lunch', 'lunch']);
  assert.equal(fine.slots[15], '');
  assert.deepEqual(fine.days.mon.slice(0, 4), ['recess', 'recess', 'recess', '']);
  // Already fine: left alone.
  assert.deepEqual(read({ ...base, availability: [fine] }).availability[0].slots, fine.slots);
});

test('availability rejects malformed weekday slots and unsupported weekday keys', () => {
  const base = firstVersionBackup();
  const withDays = (days) => ({ ...base, availability: [{ ...base.availability[0], days }] });
  for (const slots of ['bad', 42, null, {}, ['lunch', 42]]) {
    refuses(withDays({ mon: slots }), /availability row 1 of 1.*“days\.mon” value that can't be read/);
  }
  for (const days of [null, [], { sat: ['lunch'] }]) {
    refuses(withDays(days), /availability row 1 of 1.*“days” value that can't be read/);
  }
});

test('unfinished sessions require entries and session metadata', () => {
  const base = firstVersionBackup();
  const current = unfinishedSession(base);
  const refusesDraft = (draft, field) =>
    refuses({ ...base, sessionDrafts: [{ ...current, draft }] }, new RegExp(`unfinished session 1 of 1.*${field}`));
  refuses({ ...base, sessionDrafts: [{ id: 'incomplete', draft: {} }] }, /unfinished session 1 of 1.*draft\.entries/);
  refusesDraft({ ...current.draft, entries: undefined }, 'draft\\.entries');
  refusesDraft({ ...current.draft, entries: 'x' }, 'draft\\.entries');
  for (const field of ['date', 'groupId', 'setting', 'groupNotes', 'minutes', 'originalIds']) {
    refusesDraft({ ...current.draft, [field]: undefined }, `draft\\.${field}`);
  }
  refusesDraft({ ...current.draft, originalIds: [123] }, 'draft\\.originalIds');
  refuses({ ...base, sessionDrafts: [{ ...current, skippedObjectives: undefined }] }, /unfinished session 1 of 1.*skippedObjectives/);
});

test('unfinished sessions validate student entries, removed students and nested scores', () => {
  const base = firstVersionBackup();
  const current = unfinishedSession(base);
  const entry = current.draft.entries[0];
  const goal = entry.goals[0];
  for (const [malformed, field] of [
    [null, /draft\.entries/],
    [{}, /draft\.entries\.studentId/],
    [{ ...entry, logId: 12 }, /draft\.entries\.logId/],
    [{ ...entry, goals: undefined }, /draft\.entries\.goals/],
    [{ ...entry, goals: [null] }, /draft\.entries\.goals/],
    [{ ...entry, goals: [{ ...goal, score: undefined }] }, /draft\.entries\.goals\.score/],
    [{ ...entry, goals: [{ ...goal, objectives: [{ objectiveId: 'o1', score: '' }] }] }, /draft\.entries\.goals\.objectives\.notes/],
  ]) {
    refuses({ ...base, sessionDrafts: [{ ...current, draft: { ...current.draft, entries: [malformed] } }] }, field);
  }
  refuses({ ...base, sessionDrafts: [{ ...current, removed: [{ entry: {}, index: 0, name: '' }] }] }, /removed\.entry\.studentId/);
});

test('current and legacy unfinished sessions restore and can be resumed', () => {
  const base = firstVersionBackup();
  const legacy = unfinishedSession(base);
  const current = unfinishedSession(base);
  current.id = 'current';
  current.draft.startMinute = 615;
  current.draft.plannedOccurrence = { planId: 'plan-1', date: '2026-02-01' };
  current.draft.originalIds = ['l1'];
  const entry = current.draft.entries[0];
  entry.logId = 'l1';
  entry.goals[0].objectives = [{ objectiveId: 'o1', score: '8/10', notes: '' }];
  current.removed = [{ entry: { ...entry, studentId: 's2', logId: null }, index: 1, name: 'Invented Student' }];
  const restored = read({ ...base, sessionDrafts: [legacy, current] });
  assert.deepEqual(sessionDraft.liveDrafts(restored), [legacy, current]);
  for (const saved of restored.sessionDrafts) assert.deepEqual(sessionDraft.draftFor(restored, {}, saved), saved.draft);
});

test('genuine backups restore: empty, sample and first-version ones', async () => {
  const empty = defaults.emptyData();
  assert.deepEqual(read(empty), empty);
  assert.equal(backupFile.countsText(read(empty), 'nothing'), 'nothing');
  for (const edge of [false, true]) {
    const data = JSON.parse(JSON.stringify(await loadTestData(undefined, { edge })));
    const restored = read(data);
    for (const key of ['students', 'goals', 'sessionLogs', 'plannedSessions', 'sessionDrafts', 'iepMeetings', 'availability', 'progressReports'])
      assert.deepEqual(restored[key], data[key], key);
  }
  const old = read(firstVersionBackup());
  assert.equal(old.sessionLogs[0].goals[0].goalId, 'g1');
  assert.equal('status' in old.initialEvals[0], false);
  assert.ok(old.availability[0].days);
  assert.deepEqual(old.plannedSessions, []);
  assert.equal(backupFile.countsText(old, 'nothing'), '1 student, 1 goal, 1 session log, 1 evaluation');
  // The desktop side's own copies leave out nothing but may carry a blank number.
  const { version: _v, ...noVersion } = old;
  noVersion.settings.initialEvalDays = null;
  assert.equal(read(noVersion).students.length, 1);
});

test('only a sealed backup asks for a password', () => {
  assert.equal(backupFile.isSealedBackup('{"slpPlanner":"encrypted-backup"}'), true);
  for (const text of ['{}', 'null', '[]', 'not json']) assert.equal(backupFile.isSealedBackup(text), false);
});
