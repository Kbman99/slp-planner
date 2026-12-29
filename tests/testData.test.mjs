// The made-up caseload builds at any time of year, hangs together, and still shows the cases it is there for.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';
import { buildTestData } from '../scripts/testData.mjs';

let loader, mods;
const cache = new Map();

before(async () => {
  loader = await createTestLoader();
  const names = ['defaults', 'dates', 'schoolDays', 'schedule', 'tracker', 'initialEvalAgenda', 'caseloadEvalAgenda', 'iepAgenda', 'goalProgress', 'sessionDraft', 'sessionWeekProjection', 'sessionWeekGridGeometry'];
  mods = await loader.loadLibs(names);
});

after(() => loader.close());

function datasetFor(when, options) {
  const key = JSON.stringify([when, options]);
  if (cache.has(key)) return cache.get(key);
  mock.timers.enable({ apis: ['Date'], now: new Date(`${when}T12:00:00`) });
  try {
    const data = buildTestData(mods, options);
    cache.set(key, data);
    return data;
  } finally {
    mock.timers.reset();
  }
}

// Pre-year summer, early fall, mid-year, winter break (weekend), spring, end of year, and post-year summer.
const REFERENTIAL_DATES = ['2026-08-03', '2026-09-08', '2026-12-10', '2026-12-26', '2027-03-04', '2027-05-25', '2027-06-30'];
const SCENARIO_DATES = ['2026-12-10', '2027-03-04'];

test('every record points at something real across the school year', () => {
  for (const when of REFERENTIAL_DATES) {
    const d = datasetFor(when);
    const people = new Set([...d.students, ...d.initialEvals].map((p) => p.id));
    const goals = new Set(d.goals.map((g) => g.id));
    const known = (ids, set, what) => assert.deepEqual(ids.filter((id) => id && !set.has(id)), [], `${when}: ${what}`);
    known([...d.iepMeetings, ...d.caregiverContacts].map((x) => x.person), people, 'person');
    known([...d.goals, ...d.caseloadEvals, ...d.dismissals, ...d.sessionLogs].map((x) => x.studentId), people, 'student');
    known(d.sessionLogs.flatMap((l) => l.goals.map((g) => g.goalId)), goals, 'goal');
    known(d.staffContacts.map((c) => c.staffId), new Set(d.staff.map((s) => s.id)), 'staff');
    for (const [name, list] of Object.entries(d)) {
      if (Array.isArray(list)) assert.equal(new Set(list.map((x) => x.id)).size, list.length, `${when}: ${name} ids`);
    }
    const assertClean = (val, path) => {
      assert.notEqual(val, undefined, `${when}: undefined at ${path}`);
      if (typeof val === 'number') assert.ok(Number.isFinite(val), `${when}: non-finite number ${val} at ${path}`);
      else if (typeof val === 'string') assert.doesNotMatch(val, /NaN|undefined|Invalid Date/, `${when}: bad string at ${path}`);
      else if (val instanceof Date) assert.ok(Number.isFinite(val.getTime()), `${when}: invalid Date at ${path}`);
      else if (Array.isArray(val)) val.forEach((item, i) => assertClean(item, `${path}[${i}]`));
      else if (val && typeof val === 'object') {
        for (const [k, v] of Object.entries(val)) assertClean(v, `${path}.${k}`);
      }
    };
    assertClean(d, 'data');
  }
});

test('mostly on track, with every kind of case, in fall and spring', () => {
  const { tracker, initialEvalAgenda, caseloadEvalAgenda, iepAgenda, goalProgress } = mods;
  for (const when of SCENARIO_DATES) {
    const d = datasetFor(when);
    const now = new Date(`${when}T00:00:00`);
    const owed = tracker.computeTracker(d, now).rows.filter((r) => r.owed > 0);
    assert.ok(owed.length >= 1 && owed.length <= 5 && owed.every((r) => r.owed <= 8), `${when}: ${JSON.stringify(owed.map((r) => [r.name, r.owed]))}`);
    const a = initialEvalAgenda.buildInitialEvalAgenda(d.initialEvals, d.settings, when);
    const b = caseloadEvalAgenda.buildCaseloadEvalAgenda(d, when);
    const c = iepAgenda.buildIepAgenda(d, when);
    for (const [name, list] of Object.entries({ urgent: a.urgent, consent: a.consent, active: a.active, decision: a.decision, decided: a.decided, reOverdue: b.overdue, reSoon: b.soon, reConsent: b.consent, reActive: b.active, reDone: b.done, reNeeds: b.needs, scheduling: c.scheduling, attention: c.attention, copies: c.copies })) {
      assert.ok(list.length, `${when}: nothing under ${name}`);
    }
    const trends = new Set(d.goals.map((g) => goalProgress.goalProgress(g, d.sessionLogs.filter((l) => l.studentId === g.studentId), when).trend));
    assert.deepEqual([...trends].sort(), ['atTarget', 'climbing', 'dipping', 'early', 'stale', 'steady', 'unscored'], when);
  }
});

// Every weekday, a holiday and the day after it, both sides of the breaks, an indirect week, and both summers.
const TIMETABLE_DATES = [
  ...REFERENTIAL_DATES, '2026-08-17', '2026-09-07', '2026-09-11', '2026-10-13', '2026-11-25', '2026-12-07', '2027-01-06', '2027-01-19', '2027-01-22', '2027-02-17', '2027-03-18', '2027-04-16', '2027-05-28',
];
const LUNCH = [11 * 60 + 30, 12 * 60 + 15];

/** The Sessions week view's own projection and layout, for every week from `from` to the end of the school year. */
function weekViews(d, when, from = d.settings.tracker.firstMonday) {
  const views = [];
  for (let monday = from; monday <= d.settings.tracker.lastDay; monday = mods.dates.addDaysISO(monday, 7)) {
    const week = mods.sessionWeekProjection.projectSessionWeek({ data: d, monday, todayIso: when });
    views.push({ week, layout: mods.sessionWeekGridGeometry.computeWeekGridLayout({ days: week.days, events: week.events }) });
  }
  return views;
}
const placements = ({ layout }) => Object.values(layout.days).flatMap((day) => day.timed);

test('the week view never overlaps, keeps lunch clear and stays in school hours, all year', () => {
  for (const when of TIMETABLE_DATES) {
    const d = datasetFor(when);
    const { start, end } = d.settings.schoolDay;
    const untimed = [];
    for (const view of weekViews(d, when)) {
      const { week, layout } = view;
      assert.equal(week.weekendEvents.length + week.undatedEvents.length, 0, `${when}: ${week.monday}`);
      for (const p of placements(view)) {
        const what = `${when}: ${p.event.title} on ${p.event.date} at ${p.startMin}`;
        const endMin = p.startMin + p.durationMin;
        assert.equal(p.laneCount, 1, `${what} overlaps`);
        assert.ok(p.startMin >= start && endMin <= end, `${what} is outside school hours`);
        assert.ok(endMin <= LUNCH[0] || p.startMin >= LUNCH[1], `${what} runs into the SLP's lunch`);
        assert.ok(
          mods.schoolDays.isSchoolDay(d.settings.tracker, p.event.date) || p.event.id.startsWith('dayoff:'),
          `${what} is on a day off`,
        );
      }
      untimed.push(...Object.values(layout.days).flatMap((day) => day.untimed));
    }
    // A row left blank and a makeup written down afterwards; nothing else is missing its time.
    assert.ok(untimed.length <= 2 && untimed.every((e) => !e.planId), `${when}: ${untimed.map((e) => e.title)}`);
  }
});

test('nobody is booked while their class or their own schedule is busy', () => {
  const { schedule, dates } = mods;
  for (const when of TIMETABLE_DATES) {
    const d = datasetFor(when);
    const { firstMonday, lastDay } = d.settings.tracker;
    for (let date = firstMonday; date <= lastDay; date = dates.addDaysISO(date, 1)) {
      for (const p of schedule.plansOn(d, date, when)) {
        assert.deepEqual(schedule.planConflicts(d, p, schedule.weekdayOf(date), date, when), [], `${when}: ${p.id} on ${date}`);
      }
    }
    const people = new Map([...d.students, ...d.initialEvals].map((p) => [p.id, p]));
    for (const l of d.sessionLogs.filter((x) => x.startMinute !== undefined)) {
      const { slots } = schedule.studentDay(d, people.get(l.studentId), schedule.weekdayOf(l.date));
      assert.ok(!slots.slice(schedule.slotOf(l.startMinute), schedule.slotOf(l.startMinute + l.minutes - 1) + 1).some(Boolean), `${when}: ${l.studentId} on ${l.date} at ${l.startMinute}`);
    }
  }
  // Emma's 8:00 session sits in class time that her own schedule marks as free.
  const d = datasetFor('2026-12-10');
  const i = schedule.slotOf(d.plannedSessions.find((p) => p.id === 'plan-emma2').start);
  assert.ok(schedule.gradeDay(schedule.gradeRowFor(d.availability, '2nd'), 'wed')[i]);
  assert.equal(schedule.studentRowFor(d.availability, 'emma2').slots[i], schedule.FREE_SLOT);
});

test('each log belongs to the exact planned session it came from, and every past one is accounted for', () => {
  const { schedule, dates, sessionDraft } = mods;
  for (const when of TIMETABLE_DATES) {
    const d = datasetFor(when);
    const t = d.settings.tracker;
    const linked = new Map();
    const groups = new Map();
    for (const l of d.sessionLogs) {
      const what = `${when}: ${l.id} (${l.studentId || 'blank'} on ${l.date})`;
      assert.ok(l.date >= t.firstMonday && l.date < when && mods.schoolDays.isSchoolDay(t, l.date), `${what} is on a day off`);
      if (!l.plannedOccurrence) {
        assert.ok(l.attendance === 'Makeup' || l.setting === 'Evaluation' || !l.studentId, `${what} has no plan`);
        assert.equal(l.groupId, '', what);
        continue;
      }
      const ref = l.plannedOccurrence;
      assert.deepEqual([ref.date, ref.start], [l.date, l.startMinute], what);
      const key = sessionDraft.plannedOccurrenceKey(ref);
      linked.set(key, [...(linked.get(key) ?? []), l]);
      if (l.groupId) groups.set(l.groupId, new Set([...(groups.get(l.groupId) ?? []), key]));
    }
    for (const [id, keys] of groups) assert.equal(keys.size, 1, `${when}: ${id} is one session`);
    const drafted = new Set(d.sessionDrafts.map((x) => sessionDraft.plannedOccurrenceKey(x.draft.plannedOccurrence)));
    const open = [];
    for (let date = t.firstMonday; date <= t.lastDay; date = dates.addDaysISO(date, 1)) {
      for (const p of schedule.plansOn(d, date, when)) {
        const key = sessionDraft.plannedOccurrenceKey({ planId: p.id, date });
        const logs = linked.get(key) ?? [];
        linked.delete(key);
        if (drafted.delete(key)) {
          assert.equal(logs.length, 0, `${when}: ${p.id} on ${date} is drafted and logged`);
          assert.ok(date <= when);
        } else if (logs.length) {
          assert.deepEqual(logs.map((l) => l.studentId), p.studentIds, `${when}: ${p.id} on ${date}`);
          assert.ok(logs.every((l) => l.startMinute === p.start && l.minutes === p.minutes));
          assert.deepEqual([new Set(logs.map((l) => l.groupId)).size, Boolean(logs[0].groupId)], [1, p.studentIds.length > 1]);
        } else if (date < when) open.push(p.id);
      }
    }
    assert.deepEqual([...linked.keys()], [], `${when}: logs for sessions that were never planned`);
    assert.deepEqual([...drafted], [], `${when}: drafts for sessions that were never planned`);
    // Only Jonah's and Zoë's forgotten sessions read "Not logged".
    assert.ok(open.length <= 4 && open.every((id) => id === 'plan-jonah' || id === 'plan-zoe'), `${when}: ${open}`);
  }
});

test('the timetable covers everyone with direct services, one bigger group, holidays and indirect weeks', () => {
  for (const when of SCENARIO_DATES) {
    const d = datasetFor(when);
    const t = d.settings.tracker;
    const planned = new Set(d.plannedSessions.flatMap((p) => p.studentIds));
    assert.deepEqual(d.sessionLogs.map((l) => l.studentId).filter((id) => id && id !== 'ie-target' && !planned.has(id)), [], when);
    assert.deepEqual(mods.tracker.computeTracker(d, new Date(`${when}T00:00:00`)).rows.filter((r) => r.expected && !planned.has(r.studentId)), [], when);
    assert.deepEqual(d.plannedSessions.filter((p) => p.studentIds.length >= 4).map((p) => p.id), ['plan-third-grade'], when);

    const seen = (id) => d.sessionLogs.filter((l) => l.studentId === id);
    assert.ok(seen('max').every((l) => !t.indirectWeeks.includes(mods.dates.toISO(mods.dates.mondayOf(mods.dates.parseISO(l.date))))), when);
    assert.equal(seen('caleb').length, 0, `${when}: not enrolled yet`);
    // Labor Day's sessions were made up that week, and Ibrahim's missed one later on.
    const laborWeek = d.sessionLogs.filter((l) => l.date > '2026-09-07' && l.date <= '2026-09-11' && l.attendance === 'Makeup').map((l) => l.studentId);
    assert.deepEqual(laborWeek.sort(), ['aiden', 'ezra', 'ibrahim', 'jonah', 'jose', 'theo'], when);
    const missed = seen('ibrahim').find((l) => l.attendance === 'SLP Unavailable');
    assert.ok(seen('ibrahim').some((l) => l.attendance === 'Makeup' && l.date > missed.date), when);
  }
  for (const when of TIMETABLE_DATES) {
    const { rows } = mods.tracker.computeTracker(datasetFor(when), new Date(`${when}T00:00:00`));
    const owed = rows.filter((r) => r.owed > 0);
    assert.ok(owed.length <= 7 && owed.every((r) => r.owed <= (r.studentId === 'jonah' ? 6 : 2)), `${when}: ${JSON.stringify(owed.map((r) => [r.name, r.owed]))}`);
  }
});

test('the edge scenario adds the clashes, and only those', () => {
  const { schedule } = mods;
  const when = '2026-12-10';
  const plain = datasetFor(when);
  const d = datasetFor(when, { edge: true });
  const added = d.plannedSessions.filter((p) => p.id.startsWith('edge-'));
  assert.ok(added.length && !plain.plannedSessions.some((p) => p.id.startsWith('edge-')));
  assert.deepEqual(d.plannedSessions.filter((p) => !added.includes(p)), plain.plannedSessions);
  assert.deepEqual([d.sessionLogs, d.sessionDrafts], [plain.sessionLogs, plain.sessionDrafts]);

  const lanes = (data) => Math.max(...weekViews(data, when, '2026-12-14').flatMap(placements).map((p) => p.laneCount));
  assert.equal(lanes(plain), 1);
  assert.ok(lanes(d) >= 3, 'three sessions side by side');
  const conflicts = (id, date) => schedule.planConflicts(d, d.plannedSessions.find((p) => p.id === id), schedule.weekdayOf(date), date, when);
  assert.ok(conflicts('edge-booked-bella', '2026-12-14').filter((c) => c.clinician).length >= 2);
  assert.ok(conflicts('edge-lunch', '2026-12-14').some((c) => c.categoryId === 'lunch'));
  assert.ok(conflicts('edge-overlap', '2026-12-16').some((c) => c.studentId === 'jonah' && c.planId === 'edge-lunch'));
});
