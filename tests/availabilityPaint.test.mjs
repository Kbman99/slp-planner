// Pure Availability painting rules: brush resolution, immutable layer edits, range bounds, and row cleanup.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, paint, schedule, defaults;
before(async () => {
  loader = await createTestLoader();
  ({ availabilityPaint: paint, schedule, defaults } = await loader.loadLibs(['availabilityPaint', 'schedule', 'defaults']));
});
after(() => loader.close());

const gradeRow = (id, grade, overrides = {}) => ({
  id,
  kind: 'grade',
  grade,
  studentId: '',
  slots: schedule.blankSlots(),
  days: {},
  ...overrides,
});

const studentRow = (id, studentId, overrides = {}) => ({
  id,
  kind: 'student',
  grade: '',
  studentId,
  slots: schedule.blankSlots(),
  days: {},
  ...overrides,
});

const makeData = (rows = [], students = []) => ({
  ...defaults.emptyData(),
  availability: rows,
  students,
});

test('brushValue resolves RESET_BRUSH, FREE_SLOT on bottom vs override layers, and custom brushes', () => {
  const { brushValue, RESET_BRUSH } = paint;
  const { FREE_SLOT } = schedule;

  // Reset always writes blank '' (follow the layer below).
  assert.equal(brushValue(RESET_BRUSH, 'grade', 'all'), '');
  assert.equal(brushValue(RESET_BRUSH, 'grade', 'mon'), '');
  assert.equal(brushValue(RESET_BRUSH, 'student', 'all'), '');
  assert.equal(brushValue(RESET_BRUSH, 'student', 'fri'), '');

  // Free is '' only on a grade's every-day layer (the bottom); everywhere else it is explicit FREE_SLOT.
  assert.equal(brushValue(FREE_SLOT, 'grade', 'all'), '');
  assert.equal(brushValue(FREE_SLOT, 'grade', 'mon'), FREE_SLOT);
  assert.equal(brushValue(FREE_SLOT, 'grade', 'wed'), FREE_SLOT);
  assert.equal(brushValue(FREE_SLOT, 'student', 'all'), FREE_SLOT);
  assert.equal(brushValue(FREE_SLOT, 'student', 'thu'), FREE_SLOT);

  // Built-in and custom category ids pass through unchanged.
  assert.equal(brushValue('lunch', 'grade', 'all'), 'lunch');
  assert.equal(brushValue('cat-custom-ot', 'grade', 'tue'), 'cat-custom-ot');
  assert.equal(brushValue('cat-custom-ot', 'student', 'all'), 'cat-custom-ot');
  assert.equal(brushValue('cat-custom-ot', 'student', 'fri'), 'cat-custom-ot');
});

test('hasPaint detects slots, weekday overrides, FREE_SLOT, and consolidates with schedule.hasPaint', () => {
  assert.equal(paint.hasPaint, schedule.hasPaint);
  assert.equal(paint.hasPaint(undefined), false);
  assert.equal(paint.hasPaint(gradeRow('g1', '3rd')), false);

  const blankDay = gradeRow('g2', '3rd', { days: { mon: schedule.blankSlots() } });
  assert.equal(paint.hasPaint(blankDay), false);

  const slots = schedule.blankSlots();
  slots[4] = schedule.FREE_SLOT;
  assert.equal(paint.hasPaint(studentRow('sr1', 's1', { slots })), true);

  const wed = schedule.blankSlots();
  wed[10] = 'cat-custom';
  assert.equal(paint.hasPaint(gradeRow('g3', '3rd', { days: { wed } })), true);
});

test('applyPaint preserves readonly/ref semantics on no-ops and immutable updates', () => {
  const g1Slots = schedule.blankSlots();
  g1Slots[6] = 'lunch';
  const g1Tue = schedule.blankSlots();
  g1Tue[8] = 'recess';
  const g1 = gradeRow('g1', '3rd', { slots: g1Slots, days: { tue: g1Tue } });
  const g2 = gradeRow('g2', '4th');
  const data = makeData([g1, g2]);

  // No-op: painting same value already present returns exact same AppData ref.
  assert.equal(paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 6, 6, 'lunch', 'all'), data);
  assert.equal(paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 8, 8, 'recess', 'tue'), data);

  // No-op: erasing/resetting a student with no existing exception row returns exact same ref.
  assert.equal(paint.applyPaint(data, { kind: 'student', rowId: 'new-s1', studentId: 's1' }, 4, 6, '', 'all'), data);
  assert.equal(paint.applyPaint(data, { kind: 'student', rowId: 'new-s1', studentId: 's1' }, 4, 6, '', 'mon'), data);

  // No-op: non-existent grade row returns exact same ref.
  assert.equal(paint.applyPaint(data, { kind: 'grade', rowId: 'missing' }, 4, 6, 'lunch', 'all'), data);

  // No-op: inverted range (from > to) returns exact same ref.
  assert.equal(paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 7, 5, 'specials', 'all'), data);

  // Painting 'all' creates new AppData + row + slots, keeps g1.days and untouched g2 refs, and never mutates input.
  const nextAll = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 7, 7, 'lunch', 'all');
  assert.notEqual(nextAll, data);
  assert.notEqual(nextAll.availability, data.availability);
  assert.equal(nextAll.availability[1], g2);
  assert.equal(nextAll.availability[0].days, g1.days);
  assert.equal(g1.slots[7], '');
  assert.equal(nextAll.availability[0].slots[7], 'lunch');

  // Painting a weekday creates new days map + new weekday array, preserves slots and other weekday array refs.
  const nextMon = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 10, 11, 'cat-custom', 'mon');
  assert.notEqual(nextMon, data);
  assert.equal(nextMon.availability[1], g2);
  assert.equal(nextMon.availability[0].slots, g1.slots);
  assert.equal(nextMon.availability[0].days.tue, g1Tue);
  assert.equal(g1.days.mon, undefined);
  assert.equal(nextMon.availability[0].days.mon[10], 'cat-custom');
  assert.equal(nextMon.availability[0].days.mon[11], 'cat-custom');
});

test('recurring all vs weekday overrides and blank/inherited vs explicit FREE_SLOT', () => {
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd' };
  let data = makeData([gradeRow('g1', '3rd')], [s1]);

  // Paint grade 'all' lunch on slots 8..9 (9:00-9:30).
  const lunchVal = paint.brushValue('lunch', 'grade', 'all');
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 8, 9, lunchVal, 'all');
  assert.equal(schedule.gradeDay(data.availability[0], 'all')[8], 'lunch');
  assert.equal(schedule.gradeDay(data.availability[0], 'mon')[8], 'lunch');

  // Override grade Tuesday slot 8 with FREE_SLOT: stores 'free' on days.tue, resolves to '' on Tue, keeps lunch on Mon.
  const gradeTueFree = paint.brushValue(schedule.FREE_SLOT, 'grade', 'tue');
  assert.equal(gradeTueFree, schedule.FREE_SLOT);
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 8, 8, gradeTueFree, 'tue');
  assert.equal(data.availability[0].days.tue[8], schedule.FREE_SLOT);
  assert.equal(schedule.gradeDay(data.availability[0], 'tue')[8], '');
  assert.equal(schedule.gradeDay(data.availability[0], 'tue')[9], 'lunch');
  assert.equal(schedule.gradeDay(data.availability[0], 'mon')[8], 'lunch');

  // Student inherits grade schedule before any exception row exists.
  const beforeEx = schedule.studentDay(data, s1, 'mon');
  assert.equal(beforeEx.slots[8], 'lunch');
  assert.equal(beforeEx.from[8], 'grade');

  // Paint student 'all' slot 9 with FREE_SLOT: creates exception row with explicit 'free', overriding grade lunch.
  const studentAllFree = paint.brushValue(schedule.FREE_SLOT, 'student', 'all');
  assert.equal(studentAllFree, schedule.FREE_SLOT);
  data = paint.applyPaint(data, { kind: 'student', rowId: 'sr-s1', studentId: 's1' }, 9, 9, studentAllFree, 'all');
  assert.equal(data.availability.length, 2);
  assert.equal(data.availability[1].slots[9], schedule.FREE_SLOT);
  const afterFree = schedule.studentDay(data, s1, 'mon');
  assert.equal(afterFree.slots[9], '');
  assert.equal(afterFree.from[9], 'student');

  // Paint student Wednesday slot 9 with a custom brush: overrides student 'all' FREE_SLOT on Wed only.
  const customVal = paint.brushValue('cat-pt', 'student', 'wed');
  data = paint.applyPaint(data, { kind: 'student', rowId: 'sr-s1', studentId: 's1' }, 9, 9, customVal, 'wed');
  const wedView = schedule.studentDay(data, s1, 'wed');
  assert.equal(wedView.slots[9], 'cat-pt');
  assert.equal(wedView.from[9], 'studentDay');
  assert.equal(schedule.studentDay(data, s1, 'mon').slots[9], '');

  // Paint grade 'all' slot 9 with FREE_SLOT brush: on bottom layer it writes '' (not 'free').
  const gradeAllFree = paint.brushValue(schedule.FREE_SLOT, 'grade', 'all');
  assert.equal(gradeAllFree, '');
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 9, 9, gradeAllFree, 'all');
  assert.equal(data.availability[0].slots[9], '');
});

test('erase removes empty weekday keys and empty student rows, while keeping grade and orphan rows', () => {
  const g1 = gradeRow('g1', '3rd');
  const orphanSlots = schedule.blankSlots();
  orphanSlots[5] = 'lunch';
  const orphan = studentRow('orphan-1', '', { studentName: 'Unmatched Kid', slots: orphanSlots });
  let data = makeData([g1, orphan]);

  // Paint a new student row on both 'all' and 'mon'.
  data = paint.applyPaint(data, { kind: 'student', rowId: 'sr-1', studentId: 's1' }, 4, 5, 'specials', 'all');
  data = paint.applyPaint(data, { kind: 'student', rowId: 'sr-1', studentId: 's1' }, 6, 7, 'cat-custom', 'mon');
  assert.equal(data.availability.length, 3);
  assert.ok('mon' in data.availability[2].days);

  // Erase 'mon' slots -> deletes days.mon key, but keeps student row because 'all' still has paint.
  const erase = paint.brushValue(paint.RESET_BRUSH, 'student', 'mon');
  assert.equal(erase, '');
  data = paint.applyPaint(data, { kind: 'student', rowId: 'sr-1', studentId: 's1' }, 6, 7, erase, 'mon');
  assert.equal(data.availability.length, 3);
  assert.equal('mon' in data.availability[2].days, false);

  // Erase 'all' slots -> student row has no paint left anywhere, so it is removed.
  data = paint.applyPaint(data, { kind: 'student', rowId: 'sr-1', studentId: 's1' }, 4, 5, '', 'all');
  assert.equal(data.availability.length, 2);
  assert.equal(data.availability.find((r) => r.id === 'sr-1'), undefined);

  // Paint and erase a grade row (both 'all' and weekday) -> weekday key is deleted, grade row is kept.
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 2, 3, 'lunch', 'all');
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 2, 3, 'recess', 'fri');
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 2, 3, '', 'fri');
  assert.equal('fri' in data.availability[0].days, false);
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 2, 3, '', 'all');
  assert.equal(data.availability.length, 2);
  assert.equal(data.availability[0].id, 'g1');
  assert.equal(paint.hasPaint(data.availability[0]), false);

  // Erase an orphan student row (studentId === '') -> kept in availability (not auto-removed).
  data = paint.applyPaint(data, { kind: 'student', rowId: 'orphan-1', studentId: '' }, 5, 5, '', 'all');
  assert.equal(data.availability.length, 2);
  assert.equal(data.availability[1].id, 'orphan-1');
  assert.equal(paint.hasPaint(data.availability[1]), false);
});

test('range boundaries: first slot, last slot, single slot, interior bounds, and short layer normalization', () => {
  const last = schedule.SCHEDULE_SLOTS - 1;
  // Intentionally short existing slots array to verify normalization to SCHEDULE_SLOTS.
  const g1 = gradeRow('g1', '1st', { slots: ['lunch'] });
  let data = makeData([g1]);

  // Paint interior range [4, 6]: leaves 3 and 7 blank, keeps existing slot 0, normalizes length.
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 4, 6, 'cat-1', 'all');
  assert.equal(data.availability[0].slots.length, schedule.SCHEDULE_SLOTS);
  assert.equal(data.availability[0].slots[0], 'lunch');
  assert.equal(data.availability[0].slots[3], '');
  assert.equal(data.availability[0].slots[4], 'cat-1');
  assert.equal(data.availability[0].slots[5], 'cat-1');
  assert.equal(data.availability[0].slots[6], 'cat-1');
  assert.equal(data.availability[0].slots[7], '');

  // Paint first slot [0, 0] and last slot [last, last].
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 0, 0, 'cat-start', 'all');
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, last, last, 'cat-end', 'all');
  assert.equal(data.availability[0].slots[0], 'cat-start');
  assert.equal(data.availability[0].slots[1], '');
  assert.equal(data.availability[0].slots[last - 1], '');
  assert.equal(data.availability[0].slots[last], 'cat-end');

  // Full-day paint [0, last] fills every slot on a weekday override.
  data = paint.applyPaint(data, { kind: 'grade', rowId: 'g1' }, 0, last, 'cat-full', 'thu');
  assert.equal(data.availability[0].days.thu.length, schedule.SCHEDULE_SLOTS);
  assert.ok(data.availability[0].days.thu.every((v) => v === 'cat-full'));
});
