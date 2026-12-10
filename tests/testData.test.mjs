// The made-up caseload builds at any time of year, hangs together, and still shows the cases it is there for.
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import { createServer } from 'vite';
import { buildTestData } from '../scripts/testData.mjs';

let server, mods;
const cache = new Map();

before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  const names = ['defaults', 'dates', 'schoolDays', 'schedule', 'tracker', 'initialEvalAgenda', 'caseloadEvalAgenda', 'iepAgenda', 'goalProgress'];
  mods = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await load(n)])));
});

after(() => server.close());

function datasetFor(when) {
  if (cache.has(when)) return cache.get(when);
  mock.timers.enable({ apis: ['Date'], now: new Date(`${when}T12:00:00`) });
  try {
    const data = buildTestData(mods);
    cache.set(when, data);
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
    assert.equal(JSON.stringify(d).match(/NaN|undefined/), null, when);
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
