// Texas deadlines, checked against dates counted by hand on a 2026-27 calendar:
// first Monday 8/17/2026, last day 5/27/2027, off 11/23-27, 12/21-1/1, Labor Day, MLK Day, 3/15-19.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, rules, days, evals, agenda, defaults;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  [rules, days, evals, agenda, defaults] = [await load('texasRules'), await load('schoolDays'), await load('evals'), await load('caseloadEvalAgenda'), await load('defaults')];
});
after(() => server.close());

const cal = (over = {}) => ({
  firstMonday: '2026-08-17', lastDay: '2027-05-27', sessionDays: 4, indirectWeeks: [],
  noSchoolWeeks: ['2026-11-23', '2026-12-21', '2026-12-28', '2027-03-15'],
  noSchoolDays: ['2026-09-07', '2027-01-18'], ...over,
});
const dataWith = (tracker = cal()) => {
  const d = defaults.emptyData();
  d.settings.tracker = tracker;
  return d;
};

test('school days skip weekends, breaks, single days off and summer', () => {
  const t = cal();
  assert.equal(days.isSchoolDay(t, '2026-09-07'), false);
  assert.equal(days.isSchoolDay(t, '2026-09-08'), true);
  assert.equal(days.isSchoolDay(t, '2026-12-25'), false);
  assert.equal(days.isSchoolDay(t, '2026-09-12'), false);
  assert.equal(days.isSchoolDay(t, '2027-06-10'), false);
  // Next year is projected, or uses the first day that was entered.
  assert.equal(days.isSchoolDay(t, '2027-08-16'), true);
  assert.equal(days.isSchoolDay(cal({ nextFirstDay: '2027-08-18' }), '2027-08-16'), false);
  // Last year is projected too.
  assert.equal(days.isSchoolDay(t, '2026-05-20'), true);
  assert.equal(days.isSchoolDay(t, '2026-07-01'), false);
});

test('a calendar with no school at all ends instead of hanging', () => {
  assert.equal(days.addSchoolDays(cal({ firstMonday: '', lastDay: '' }), '2026-12-10', 1), '2026-12-11');
  const off = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2026, 7, 17 + i * 7)).toISOString().slice(0, 10));
  assert.equal(days.addSchoolDays(cal({ noSchoolWeeks: off }), '2026-09-01', 1), '');
});

test('ARD notice: 5 school days over winter break, then 10 calendar days from July 2027', () => {
  assert.equal(rules.noticeDue(cal(), '2027-01-07').date, '2026-12-17');
  assert.equal(rules.noticeDue(cal(), '2026-10-16').date, '2026-10-09');
  assert.equal(rules.noticeDue(cal(), '2027-09-20').date, '2027-09-10');
});

test('initial report: 45 school days, absences from 3, and the not-enrolled exception', () => {
  // Consent Tue 9/8: the 45th school day is Tue 11/10.
  assert.equal(rules.evalReportDue(cal(), '2026-09-08').date, '2026-11-10');
  assert.equal(rules.evalReportDue(cal(), '2026-09-08', 2).date, '2026-11-10');
  assert.equal(rules.evalReportDue(cal(), '2026-09-08', 3).date, '2026-11-13');
  assert.equal(rules.evalReportDue(cal(), '2026-09-08', 3, true).date, '2026-11-10');
});

test('initial report near the end of the year: June 30, or into next year', () => {
  const t = cal();
  // 35-44 school days left. 4/6 leaves 37.
  assert.equal(days.schoolDaysBetween(t, '2027-04-06', t.lastDay), 37);
  assert.deepEqual([rules.evalReportDue(t, '2027-04-06').date, rules.evalReportDue(t, '2027-04-06').june30], ['2027-06-30', true]);
  // Three absences cancel June 30: 48 school days, 37 of them this year, so the 11th of next year.
  const late = rules.evalReportDue(t, '2027-04-06', 3);
  assert.equal(late.date, '2027-08-30');
  assert.equal(late.estimated, true);
  assert.equal(rules.evalReportDue(cal({ nextFirstDay: '2027-08-16' }), '2027-04-06', 3).estimated, false);
  // Fewer than 35 left carries over: 5/3 leaves 18, so the 27th of next year.
  assert.equal(days.schoolDaysBetween(t, '2027-05-03', t.lastDay), 18);
  assert.equal(rules.evalReportDue(t, '2027-05-03').june30, false);
  assert.ok(rules.evalReportDue(t, '2027-05-03').date > '2027-09-01');
});

test('initial ARD: 30 calendar days, or the 15th school day after summer', () => {
  const t = cal({ nextFirstDay: '2027-08-16' });
  assert.equal(rules.initialArdLimit(t, '2026-11-10'), '2026-12-10');
  assert.equal(rules.initialArdLimit(t, '2027-06-30'), '2027-09-03');
  assert.equal(rules.initialArdLimit(t, '2026-11-10', 20), '2026-11-30');
  assert.equal(rules.initialArdLimit(t, '2026-11-10', 60), '2026-12-10');
});

test('report copy, REED, transfer, IEP copy and the next annual', () => {
  const t = cal();
  const normal = rules.evalReportDue(t, '2026-09-08');
  assert.equal(rules.reportCopyDue(t, '2026-12-08', normal), '2026-12-01');
  assert.equal(rules.reportCopyDue(t, '', normal), '');
  assert.equal(rules.reportCopyDue(t, '', rules.evalReportDue(t, '2027-04-06')), '2027-06-30');
  assert.equal(days.schoolDaysBetween(t, rules.reedBy(t, '2027-02-26'), '2027-02-26'), 45);
  assert.equal(rules.transferIepLimit(t, '2026-09-01'), '2026-09-30');
  assert.equal(rules.transferIepLimit(t, '2026-09-01', 3), '2026-10-05');
  assert.equal(rules.iepCopyDue(t, '2027-05-01'), '');
  assert.equal(rules.iepCopyDue(t, '2027-09-01'), '2027-09-15');
  assert.equal(rules.nextAnnualDue('2026-12-10'), '2027-12-10');
});

test('a missed district target falls back to the legal limit instead of reading overdue', () => {
  const { settings } = dataWith();
  const ev = { ...defaults.newInitialEval(), consentDate: '2026-09-08' };
  assert.equal(evals.initialEvalDue(ev, settings, '2026-10-01'), '2026-10-18');
  assert.equal(evals.initialEvalDue(ev, settings, '2026-10-25'), '2026-11-10');
  assert.equal(evals.pastInitialTarget(ev, settings, '2026-10-25'), true);
  assert.equal(evals.initialEvalDue(ev, settings, '2026-12-01'), '2026-11-10');
  assert.equal(evals.pastInitialTarget(ev, settings, '2026-12-01'), false);
  assert.equal(evals.initialEvalDue({ ...ev, evalDue: '2026-10-20' }, settings, '2026-12-01'), '2026-10-20');
});

test('a re-eval is held to the triennial when that comes first', () => {
  const d = dataWith();
  const s = { ...defaults.newStudent(), firstName: 'A', lastName: 'B', triennialDue: '2027-01-20' };
  d.students = [s];
  const ev = { ...defaults.newCaseloadEval(), studentId: s.id, reasons: ['Triennial'], consentDate: '2026-12-01' };
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2026-12-10'), '2027-01-20');
  // Target first, triennial later: the target, then the triennial.
  s.triennialDue = '2027-03-30';
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2026-12-10'), '2027-01-30');
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2027-02-05'), '2027-03-30');
  // Already moved to the next cycle: only the target applies.
  s.triennialDue = '2030-01-20';
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2027-02-05'), '2027-01-30');
  d.caseloadEvals = [];
  s.triennialDue = '2027-03-30';
  assert.equal(agenda.buildCaseloadEvalAgenda(d, '2026-12-10').needs[0].reedBy, rules.reedBy(d.settings.tracker, '2027-03-30'));
});

test('older files without the new calendar fields still load', () => {
  const old = defaults.emptyData();
  delete old.settings.tracker.noSchoolDays;
  assert.deepEqual(defaults.normalizeData(old).settings.tracker.noSchoolDays, []);
});
