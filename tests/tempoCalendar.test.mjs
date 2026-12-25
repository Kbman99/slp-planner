import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, calendar;
before(async () => {
  loader = await createTestLoader();
  calendar = await loader.load('/src/lib/tempoCalendar.ts');
});
after(() => loader?.close());

const monday = '2026-12-07';
const session = { date: monday, id: 'group', title: 'Maya and Alex', participants: [], startMin: 540, durationMin: 30, statusLabel: 'Planned', statusTone: 'neutral' };
const meeting = { date: monday, uid: 'iep-m', kind: 'meeting', summary: 'ARD', timed: true,
  startMinute: 550, durationMinutes: 25, page: 'iep', params: { calendarRecordId: 'm' } };

test('a hidden appointment still flags the group without changing the projection', () => {
  const { events, sources } = calendar.composeWeek([meeting], [session], monday, 'therapy');
  assert.equal(events.length, 1);
  assert.match(events[0].statusLabel, /Conflict/);
  assert.match(events[0].conflictReasons.join(' '), /ARD/);
  assert.equal(session.statusLabel, 'Planned');
  assert.equal(sources.get('calendar:iep-m'), meeting);
});

test('the end of one event may touch the start of another', () => {
  const { events } = calendar.composeWeek([{ ...meeting, startMinute: 570 }], [session], monday, 'all');
  assert.equal(events.length, 2);
  assert.equal(events[0].statusLabel, 'Planned');
  assert.equal(events[1].calendarKind, 'meeting');
  assert.equal(events[1].actions[0].id, 'record');
});

test('untimed, weekend and due items stay reachable without reserving time', () => {
  const due = { date: monday, uid: 'annual', kind: 'milestone', summary: 'Annual due' };
  const unset = { ...meeting, timed: false, startMinute: undefined };
  const weekend = { ...meeting, uid: 'sat', date: '2026-12-12' };
  const records = [due, unset, weekend, { ...meeting, date: '2026-12-14' }];
  const week = calendar.composeWeek(records, [session], monday, 'all');
  assert.deepEqual(week.dates, [due, unset, weekend]);
  assert.deepEqual(week.events, [session]);
  assert.deepEqual(calendar.composeWeek(records, [session], monday, 'due').dates, [due]);
  assert.deepEqual(calendar.composeWeek(records, [session], monday, 'appointments').dates, [unset, weekend]);
});

test('week totals count whole groups once and keep due dates separate from appointments', () => {
  const events = [{ ...session, kind: 'logged' }, { ...session, kind: 'mixed' }, { calendarKind: 'meeting' }];
  assert.deepEqual(calendar.weekTotals(events, [{ kind: 'appointment' }, { kind: 'milestone' }]), {
    therapy: 2, logged: 1, meetings: 1, assessments: 1, deadlines: 1,
  });
});

test('a grade restriction is explained even without another visible event, and respects the exact date', async () => {
  const defaults = await loader.load('/src/lib/defaults.ts');
  const { slotOf } = await loader.load('/src/lib/schedule.ts');
  const data = defaults.emptyData();
  data.students = [{ ...defaults.newStudent(), id: 'a', firstName: 'Owen', lastName: 'Lee', grade: '3rd' }];
  const grade = data.availability.find(r => r.kind === 'grade' && r.grade === '3rd');
  grade.slots[slotOf(555)] = 'lunch';
  data.availabilityCategories = [{ id: 'lunch', name: 'Lunch' }];
  data.plannedSessions = [{ ...defaults.newPlannedSession(), id: 'a1', date: monday, studentIds: ['a'],
    weekdays: ['mon'], start: 540, minutes: 30, everyWeeks: 0 }];
  const plan = { ...session, id: 'plan:a1:' + monday, planId: 'a1', planDate: monday, note: 'Keep my note' };
  const warnings = calendar.calendarPlanWarnings(data, [plan], monday);
  const [event] = calendar.composeWeek([], [plan], monday, 'therapy', undefined, warnings).events;
  assert.match(event.conflictReasons[0], /Owen.*Lunch.*9:15/);
  assert.equal(event.note, plan.note);
  assert.equal(calendar.calendarPlanWarnings(data, [{ ...plan, planDate: '2026-12-08' }], monday).size, 0);
});
