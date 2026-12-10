// Texas deadlines, checked against dates counted by hand on a 2026-27 calendar:
// first Monday 8/17/2026, last day 5/27/2027, off 11/23-27, 12/21-1/1, Labor Day, MLK Day, 3/15-19.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, rules, days, evals, agenda, iepAgenda, dashboard, dates, defaults;
before(async () => {
  server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  [rules, days, evals, agenda, iepAgenda, dashboard, dates, defaults] = await Promise.all([
    load('texasRules'), load('schoolDays'), load('evals'), load('caseloadEvalAgenda'),
    load('iepAgenda'), load('dashboard'), load('dates'), load('defaults'),
  ]);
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
  assert.equal(rules.initialArdRule(t, '2026-11-10').date, '2026-12-10');
  assert.equal(rules.initialArdRule(t, '2027-06-30').date, '2027-09-03');

  const { settings } = dataWith(t);
  const ev = defaults.newInitialEval();
  ev.reportDate = '2026-11-10';
  ev.checklist.report = true;
  assert.equal(evals.initialArdDue(ev, { ...settings, initialIepDays: 20 }, '2026-11-10'), '2026-11-30');
  assert.equal(evals.initialArdDue(ev, { ...settings, initialIepDays: 60 }, '2026-11-10'), '2026-12-10');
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

test('19 TAC 89.1011(e)(1) June 30 special case gets 15th school day of next year even if written early', () => {
  const t = cal({ nextFirstDay: '2027-08-16' });
  const reportRule = rules.evalReportDue(t, '2027-04-06');
  assert.equal(reportRule.june30, true);
  // Written early on 4/20: +30 calendar days would be 5/20 (before school ends), but June 30 rule still gets 15th school day.
  const ard = rules.initialArdRule(t, '2027-04-20', reportRule);
  assert.equal(ard.date, '2027-09-03');
  assert.equal(ard.afterSummer, true);
  assert.equal(ard.june30, true);
  assert.equal(ard.estimated, false);
  // Without nextFirstDay entered, the 15th school day is flagged as estimated.
  assert.equal(rules.initialArdRule(cal(), '2027-04-20', reportRule).estimated, true);

  const d = dataWith(t);
  const ev = {
    ...defaults.newInitialEval(),
    firstName: 'Sam', lastName: 'Rivera',
    consentDate: '2027-04-06',
    reportDate: '2027-04-20',
    checklist: { ...defaults.newInitialEval().checklist, consent: true, report: true },
  };
  assert.equal(evals.initialArdDue(ev, d.settings, '2027-04-25'), '2027-09-03');
  // Even before the report is finished, a 40-day district eval target does not pull the ARD into May.
  const unfinished = { ...defaults.newInitialEval(), consentDate: '2027-04-06' };
  assert.equal(evals.initialArdDue(unfinished, d.settings, '2027-04-10'), '2027-09-03');
});

test('shorter district ARD target never triggers the summer 15th-school-day fallback', () => {
  const t = cal({ nextFirstDay: '2027-08-16' });
  const d = dataWith(t);
  d.settings.initialIepDays = 20;
  // Report written 7/25: legal 30th day is 8/24 (school in session), while 20-day target is 8/14 (in summer).
  const summerReport = {
    ...defaults.newInitialEval(),
    consentDate: '2027-05-03',
    reportDate: '2027-07-25',
    checklist: { ...defaults.newInitialEval().checklist, consent: true, report: true },
  };
  assert.equal(evals.initialArdLegal(summerReport, d.settings, '2027-07-26').date, '2027-08-24');
  assert.equal(evals.initialArdLegal(summerReport, d.settings, '2027-07-26').afterSummer, false);
  assert.equal(evals.initialArdDue(summerReport, d.settings, '2027-07-26'), '2027-08-14');
  // Once the 20-day district target passes, fall back to the legal 30th day (8/24), never 9/03.
  assert.equal(evals.initialArdDue(summerReport, d.settings, '2027-08-15'), '2027-08-24');
  assert.equal(evals.pastInitialArdTarget(summerReport, d.settings, '2027-08-15'), true);

  // Report written 5/05 (not June 30 case): legal 30th day 6/04 IS in summer -> 9/03; 20-day target 5/25 falls back to 9/03 after 5/25.
  const mayReport = {
    ...defaults.newInitialEval(),
    consentDate: '2027-02-15',
    reportDate: '2027-05-05',
    checklist: { ...defaults.newInitialEval().checklist, consent: true, report: true },
  };
  assert.equal(evals.initialArdLegal(mayReport, d.settings, '2027-05-10').date, '2027-09-03');
  assert.equal(evals.initialArdDue(mayReport, d.settings, '2027-05-10'), '2027-05-25');
  assert.equal(evals.initialArdDue(mayReport, d.settings, '2027-05-26'), '2027-09-03');
  assert.equal(evals.pastInitialArdTarget(mayReport, d.settings, '2027-05-26'), true);
});

test('summer ESY exception surfaces as urgent without inventing a deadline', () => {
  const d = dataWith(cal({ nextFirstDay: '2027-08-16' }));
  const ev = {
    ...defaults.newInitialEval(),
    id: 'ev-esy',
    firstName: 'Jordan', lastName: 'Lee',
    consentDate: '2027-04-06',
    reportDate: '2027-05-15',
    summerEsy: true,
    checklist: { ...defaults.newInitialEval().checklist, consent: true, report: true },
  };
  d.initialEvals = [ev];
  const legal = evals.initialArdLegal(ev, d.settings, '2027-05-16');
  assert.equal(legal.afterSummer, true);
  assert.equal(legal.summerEsy, true);
  assert.equal(legal.date, '');
  assert.equal(evals.initialArdDue(ev, d.settings, '2027-05-16'), '');

  const sched = iepAgenda.buildIepAgenda(d, '2027-05-16').scheduling;
  assert.equal(sched.length, 1);
  assert.equal(sched[0].urgent, true);
  assert.equal(sched[0].due, '');
  assert.match(sched[0].note, /summer ESY/i);

  const dash = dashboard.computeDashboard(d, new Date(2027, 4, 16));
  assert.ok(dash.attention.some((item) => item.dateLabel === 'ASAP' && /summer ESY/i.test(item.text)));

  // Once an Initial ARD is scheduled, the urgent unscheduled alert clears.
  d.iepMeetings = [{ ...defaults.newIepMeeting(), person: ev.id, meetingType: 'Initial', date: '2027-05-24' }];
  assert.equal(iepAgenda.buildIepAgenda(d, '2027-05-16').scheduling.length, 0);
  assert.equal(dashboard.computeDashboard(d, new Date(2027, 4, 16)).attention.some((item) => item.dateLabel === 'ASAP'), false);
});

test('strict ISO date parsing rejects rollover dates and prevents school-day infinite loops', () => {
  assert.equal(dates.parseISO('2026-02-30'), null);
  assert.equal(dates.parseISO('2026-04-31'), null);
  assert.equal(dates.parseISO('2027-02-29'), null);
  assert.equal(dates.parseISO('2026-13-01'), null);
  assert.ok(dates.parseISO('2024-02-29'));
  assert.equal(rules.threeYearsAfter('2024-02-29'), '2027-02-28');
  assert.equal(days.hasSchoolYear(cal({ firstMonday: '2026-02-30' })), false);
  assert.equal(days.summerEnds(cal(), ''), '');
  assert.equal(days.lastDayFor(cal(), '2026-02-30'), '');
  assert.equal(days.isEstimatedSchoolDate(cal({ nextFirstDay: '2027-08-16' }), '2027-09-03'), false);
  assert.equal(days.isEstimatedSchoolDate(cal({ nextFirstDay: '2027-08-16' }), '2028-09-03'), true);
});
