import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, sorting, defaults;
before(async () => {
  loader = await createTestLoader();
  [sorting, defaults] = await Promise.all([loader.load('/src/lib/rosterSort.ts'), loader.loadLib('defaults')]);
});
after(() => loader?.close());

const TODAY = '2026-12-15';
const grades = ['PK', 'K', '1st', '2nd', '3rd'];
const student = (firstName, lastName, more = {}) => ({ ...defaults.newStudent(), id: `${firstName}-${lastName}`, firstName, lastName, ...more });
const names = (list) => list.map((s) => s.firstName);
const sort = (list, key, dir = 1) => names(sorting.sortRoster(list, { key, dir }, grades, TODAY));

test('the next due date is whichever of the annual and triennial comes first', () => {
  assert.equal(sorting.nextCycleDue(student('A', 'A', { annualDue: '2027-04-01', triennialDue: '2027-02-01' }), TODAY), '2027-02-01');
  assert.equal(sorting.nextCycleDue(student('A', 'A', { annualDue: '2027-03-01', triennialDue: '2028-02-01' }), TODAY), '2027-03-01');
  assert.equal(sorting.nextCycleDue(student('A', 'A', { annualDue: '', triennialDue: '2028-02-01' }), TODAY), '2028-02-01');
  assert.equal(sorting.nextCycleDue(student('A', 'A', { annualDue: '', triennialDue: '' }), TODAY), '');
});

test('the caseload sorts by name, grade, teacher and next due date, with blanks last either way', () => {
  const list = [
    student('Ava', 'Zeller', { grade: '2nd', teacher: 'Moss', annualDue: '2027-05-01', triennialDue: '2029-01-01' }),
    student('Ben', 'Adams', { grade: 'K', teacher: '', annualDue: '2027-09-01', triennialDue: '2027-01-10' }),
    student('Cy', 'Mora', { grade: '', teacher: 'baker', annualDue: '', triennialDue: '' }),
    student('Dee', 'Lin', { grade: 'Life Skills', teacher: 'Cruz', annualDue: '2027-02-01', triennialDue: '2028-01-01' }),
    student('Eli', 'Adams', { grade: 'K', teacher: 'Moss', annualDue: '2027-03-01', triennialDue: '2029-03-01' }),
  ];
  assert.deepEqual(sort(list, 'name'), ['Ben', 'Eli', 'Dee', 'Cy', 'Ava']);
  assert.deepEqual(sort(list, 'name', -1), ['Ava', 'Cy', 'Dee', 'Eli', 'Ben']);
  // Grades follow the grade list; one not on it comes after; no grade is last.
  assert.deepEqual(sort(list, 'grade'), ['Ben', 'Eli', 'Ava', 'Dee', 'Cy']);
  assert.deepEqual(sort(list, 'grade', -1), ['Dee', 'Ava', 'Ben', 'Eli', 'Cy']);
  // Teacher ignores case; ties keep name order; no teacher is last.
  assert.deepEqual(sort(list, 'teacher'), ['Cy', 'Dee', 'Eli', 'Ava', 'Ben']);
  assert.deepEqual(sort(list, 'teacher', -1), ['Eli', 'Ava', 'Dee', 'Cy', 'Ben']);
  // Ben's triennial (1/10) is due before Dee's annual (2/1) and Eli's annual (3/1).
  assert.deepEqual(sort(list, 'due'), ['Ben', 'Dee', 'Eli', 'Ava', 'Cy']);
  assert.deepEqual(sort(list, 'due', -1), ['Ava', 'Eli', 'Dee', 'Ben', 'Cy']);
});
