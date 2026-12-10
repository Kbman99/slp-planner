// The made-up caseload builds at any time of year, hangs together, and still shows the cases it is there for.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { loadTestData } from '../scripts/testData.mjs';

const build = async (when, use) => {
  mock.timers.enable({ apis: ['Date'], now: new Date(`${when}T12:00:00`) });
  try {
    return await loadTestData(use);
  } finally {
    mock.timers.reset();
  }
};

for (const when of ['2026-08-03', '2026-09-08', '2026-12-10', '2026-12-26', '2027-03-06', '2027-05-25', '2027-06-30']) {
  test(`every record points at something real on ${when}`, async () => {
    await build(when, (d) => {
      const people = new Set([...d.students, ...d.initialEvals].map((p) => p.id));
      const goals = new Set(d.goals.map((g) => g.id));
      const known = (ids, set, what) => assert.deepEqual(ids.filter((id) => id && !set.has(id)), [], what);
      known([...d.iepMeetings, ...d.caregiverContacts].map((x) => x.person), people, 'person');
      known([...d.goals, ...d.caseloadEvals, ...d.dismissals, ...d.sessionLogs].map((x) => x.studentId), people, 'student');
      known(d.sessionLogs.flatMap((l) => l.goals.map((g) => g.goalId)), goals, 'goal');
      known(d.staffContacts.map((c) => c.staffId), new Set(d.staff.map((s) => s.id)), 'staff');
      for (const [name, list] of Object.entries(d)) {
        if (Array.isArray(list)) assert.equal(new Set(list.map((x) => x.id)).size, list.length, `${name} ids`);
      }
      assert.equal(JSON.stringify(d).match(/NaN|undefined/), null);
    });
  });
}

for (const when of ['2026-12-10', '2027-03-04']) {
  test(`mostly on track, with every kind of case, on ${when}`, async () => {
    await build(when, async (d, load) => {
      const now = new Date(`${when}T00:00:00`);
      const [tracker, initial, reevals, iep, progress] = await Promise.all(['tracker', 'initialEvalAgenda', 'caseloadEvalAgenda', 'iepAgenda', 'goalProgress'].map(load));
      const owed = tracker.computeTracker(d, now).rows.filter((r) => r.owed > 0);
      assert.ok(owed.length >= 1 && owed.length <= 5 && owed.every((r) => r.owed <= 8), JSON.stringify(owed.map((r) => [r.name, r.owed])));
      const a = initial.buildInitialEvalAgenda(d.initialEvals, d.settings, when);
      const b = reevals.buildCaseloadEvalAgenda(d, when);
      const c = iep.buildIepAgenda(d, when);
      for (const [name, list] of Object.entries({ urgent: a.urgent, consent: a.consent, active: a.active, decision: a.decision, decided: a.decided, reOverdue: b.overdue, reSoon: b.soon, reConsent: b.consent, reActive: b.active, reDone: b.done, reNeeds: b.needs, scheduling: c.scheduling, attention: c.attention, copies: c.copies })) {
        assert.ok(list.length, `nothing under ${name}`);
      }
      const trends = new Set(d.goals.map((g) => progress.goalProgress(g, d.sessionLogs.filter((l) => l.studentId === g.studentId), when).trend));
      assert.deepEqual([...trends].sort(), ['atTarget', 'climbing', 'dipping', 'early', 'stale', 'steady', 'unscored']);
    });
  });
}
