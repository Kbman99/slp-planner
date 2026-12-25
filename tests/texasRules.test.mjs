// Texas deadlines, checked against dates counted by hand on a 2026-27 calendar:
// first Monday 8/17/2026, last day 5/27/2027, off 11/23-27, 12/21-1/1, Labor Day, MLK Day, 3/15-19.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, rules, days, evals, dueMarks, agenda, iepAgenda, dashboard, dates, defaults;
before(async () => {
  loader = await createTestLoader();
  [rules, days, evals, dueMarks, agenda, iepAgenda, dashboard, dates, defaults] = await Promise.all([
    loader.loadLib('texasRules'), loader.loadLib('schoolDays'), loader.loadLib('evals'), loader.loadLib('dueMarks'), loader.loadLib('caseloadEvalAgenda'),
    loader.loadLib('iepAgenda'), loader.loadLib('dashboard'), loader.loadLib('dates'), loader.loadLib('defaults'),
  ]);
});
after(() => loader.close());

const cal = (over = {}) => ({
  firstMonday: '2026-08-17', lastDay: '2027-05-27', sessionDays: 4, indirectWeeks: [],
  noSchoolWeeks: ['2026-11-23', '2026-12-21', '2026-12-28', '2027-03-15'],
  noSchoolDays: ['2026-09-07', '2027-01-18'], ...over,
});
const dataWith = (tracker = cal()) => {
  const d = defaults.emptyData();
  d.settings.tracker = tracker;
  // These tests check the 30-day state rule; the AISD 20-day district target is set where a test needs it.
  d.settings.initialIepDays = 30;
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

test('a missed internal date falls back to the legal limit instead of reading overdue', () => {
  const { settings } = dataWith();
  const ev = { ...defaults.newInitialEval(), consentDate: '2026-09-08' };
  // Legal limit Tue 11/10. Support evaluator: 7 school days before (10/30); speech only, report manager: 5 (11/3).
  assert.equal(evals.initialEvalDue(ev, settings, '2026-10-01'), '2026-10-30');
  assert.equal(evals.initialEvalDue({ ...ev, speechOnly: true }, settings, '2026-10-01'), '2026-11-03');
  assert.equal(evals.initialEvalDue(ev, settings, '2026-11-02'), '2026-11-10');
  assert.equal(evals.pastInitialTarget(ev, settings, '2026-11-02'), true);
  assert.equal(evals.initialEvalDue(ev, settings, '2026-12-01'), '2026-11-10');
  assert.equal(evals.pastInitialTarget(ev, settings, '2026-12-01'), false);
  assert.equal(evals.initialEvalDue({ ...ev, evalDue: '2026-10-20' }, settings, '2026-12-01'), '2026-10-20');
});

test('a re-eval is held to the triennial when that comes first', () => {
  const d = dataWith();
  const s = { ...defaults.newStudent(), firstName: 'A', lastName: 'B', triennialDue: '2027-01-20' };
  d.students = [s];
  const ev = { ...defaults.newCaseloadEval(), studentId: s.id, reasons: ['Triennial'], consentDate: '2026-12-01' };
  // Federal date is the triennial (1/20); internal is 7 school days earlier, skipping MLK day: 1/8.
  assert.equal(evals.reevalFederalDue(ev, d, '2026-12-10'), '2027-01-20');
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2026-12-10'), '2027-01-08');
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2027-01-12'), '2027-01-20');
  // Speech only on the REED: report manager, 5 school days before (1/12).
  assert.equal(evals.caseloadEvalIepDue({ ...ev, reedOutcome: 'speechOnlyTesting' }, d, '2026-12-10'), '2027-01-12');
  // 60 days after consent (Sat 1/30) comes first: the federal date; internal 7 school days before it (1/21).
  s.triennialDue = '2027-03-30';
  assert.equal(evals.reevalFederalDue(ev, d, '2026-12-10'), '2027-01-30');
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2026-12-10'), '2027-01-21');
  assert.equal(evals.caseloadEvalIepDue(ev, d, '2027-02-05'), '2027-01-30');
  // Already moved to the next cycle: only the 60-day federal date applies.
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
  assert.equal(dueMarks.ardMark(summerReport, d.settings, '2027-08-15').passed, true);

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
  assert.equal(dueMarks.ardMark(mayReport, d.settings, '2027-05-26').passed, true);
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

test('school days start on the first instructional day, not First Monday', () => {
  // Classes start Wed 8/12; First Monday stays 8/17 for weekly session counts. Both clocks start Mon 8/3.
  const t = cal({ firstDay: '2026-08-12' });
  assert.equal(rules.evalReportDue(cal(), '2026-08-03').date, '2026-10-19');
  assert.equal(rules.evalReportDue(t, '2026-08-03').date, '2026-10-14');
  assert.equal(rules.transferIepLimit(cal(), '2026-08-03'), '2026-09-14');
  assert.equal(rules.transferIepLimit(t, '2026-08-03'), '2026-09-09');
  assert.equal(days.isSchoolDay(t, '2026-08-11'), false);
  assert.equal(days.isSchoolDay(t, '2026-08-12'), true);
  // Next year is projected from the same day: Wed 8/11/2027.
  assert.deepEqual(days.nextYearStart(t), { date: '2027-08-11', estimated: true });
  // Without it, the count is marked estimated and says which way it is off. Later counts don't need it.
  assert.equal(rules.evalReportDue(cal(), '2026-08-03').estimated, true);
  assert.match(rules.evalReportDue(cal(), '2026-08-03').note, /First Monday \(8\/17\/2026\)\. The real date may be earlier/);
  assert.deepEqual([rules.evalReportDue(t, '2026-08-03').estimated, rules.evalReportDue(t, '2026-08-03').note], [false, '']);
  assert.equal(rules.evalReportDue(cal(), '2026-09-01').estimated, false);
});

test('a first day that does not fit the school year falls back to First Monday', () => {
  for (const firstDay of [undefined, '', '2026-02-30', '2025-08-13', '2027-06-01']) {
    assert.deepEqual(days.firstSchoolDay(cal({ firstDay })), { date: '2026-08-17', entered: false }, String(firstDay));
  }
  // Weekly counting may start before or after the first day of class.
  assert.equal(days.firstSchoolDay(cal({ firstMonday: '2026-08-10', firstDay: '2026-08-12' })).entered, true);
  assert.equal(days.hasSchoolYear(cal({ firstMonday: '', firstDay: '2026-08-12' })), true);
});

test('weekly days off are skipped, and a pattern with no school days is ignored', () => {
  const t = cal({ weeklyDaysOff: ['fri'] });
  assert.equal(days.isSchoolDay(t, '2026-09-11'), false);
  assert.equal(days.addSchoolDays(t, '2026-09-10', 1), '2026-09-14');
  assert.equal(rules.noticeDue(t, '2026-10-16').date, '2026-10-08');
  assert.ok(rules.evalReportDue(t, '2026-09-01').date > rules.evalReportDue(cal(), '2026-09-01').date);
  assert.equal(rules.evalReportDue(cal({ weeklyDaysOff: ['mon', 'tue', 'wed', 'thu', 'fri'] }), '2026-09-01').date, '2026-11-04');
});

test('a later typed target cannot hide a missed legal deadline', async () => {
  const initialAgenda = await loader.loadLib('initialEvalAgenda');
  const d = dataWith();
  const ev = { ...defaults.newInitialEval(), id: 'late', firstName: 'Sam', lastName: 'Rivera', consentDate: '2026-09-01', evalDue: '2026-12-18' };
  d.initialEvals = [ev];
  assert.equal(evals.initialEvalLimit(ev, d.settings).date, '2026-11-04');
  assert.equal(evals.initialEvalDue(ev, d.settings, '2026-11-20'), '2026-11-04');
  const item = initialAgenda.agendaItem(ev, d.settings, '2026-11-20');
  assert.deepEqual([item.tone, item.due, item.basis], ['overdue', '2026-11-04', 'Legal 11/4 · Your date 12/18']);
  assert.equal(initialAgenda.buildInitialEvalAgenda([ev], d.settings, '2026-11-20').overdue, 1);
  const dash = dashboard.computeDashboard(d, new Date(2026, 10, 20));
  assert.ok(dash.attention.some((i) => i.date === '2026-11-04' && /Initial eval due/.test(i.text) && i.tone === 'past'));
  // The projected ARD counts from the report's legal limit, not from the typed target.
  assert.equal(evals.initialArdLegal(ev, d.settings, '2026-11-20').date, '2026-12-04');
  assert.equal(evals.initialArdDue(ev, d.settings, '2026-11-20'), '2026-12-04');
  assert.equal(ev.evalDue, '2026-12-18');

  // Once the report is finished, the ARD counts from its date, late or not.
  const done = { ...ev, reportDate: '2026-11-20', checklist: { ...ev.checklist, report: true } };
  assert.equal(evals.initialArdLegal(done, d.settings, '2026-11-21').date, '2026-12-20');
  assert.equal(initialAgenda.agendaItem(done, d.settings, '2026-11-21').tone, '');
});

test('planning targets set the planned ARD but never the legal one', async () => {
  const initialAgenda = await loader.loadLib('initialEvalAgenda');
  const { settings } = dataWith();
  // Internal date 10/30, legal limit 11/10: plan 11/29, legal 12/10.
  const ev = { ...defaults.newInitialEval(), consentDate: '2026-09-08' };
  assert.equal(evals.initialArdDue(ev, settings, '2026-10-01'), '2026-11-29');
  assert.equal(evals.initialArdLegal(ev, settings, '2026-10-01').date, '2026-12-10');
  // An earlier typed target still wins and is named as one.
  const early = { ...ev, evalDue: '2026-10-20' };
  assert.equal(initialAgenda.agendaItem(early, settings, '2026-10-15').basis, 'Your date 10/20 · Legal 11/10');
  assert.equal(evals.initialArdLegal(early, settings, '2026-10-15').date, '2026-12-10');
  // An ARD projected from an estimated report date is estimated, until the report is finished.
  const summer = { ...defaults.newInitialEval(), consentDate: '2026-08-03' };
  assert.equal(evals.initialArdLegal(summer, settings, '2026-10-01').estimated, true);
  const written = { ...summer, reportDate: '2026-10-01', checklist: { ...summer.checklist, report: true } };
  assert.equal(evals.initialArdLegal(written, settings, '2026-10-02').estimated, false);
  // Without consent there is no legal date; a typed target still plans one.
  const noConsent = { ...defaults.newInitialEval(), evalDue: '2026-10-20' };
  assert.equal(evals.initialEvalDue(noConsent, settings, '2026-10-01'), '2026-10-20');
  assert.equal(evals.initialArdLegal(noConsent, settings, '2026-10-01').date, '');
  assert.equal(evals.initialArdDue(noConsent, settings, '2026-10-01'), '2026-11-19');
});

test('deadline notes name what the calendar is missing', () => {
  const gaps = (over, a, b) => days.calendarGaps(cal(over), a, b);
  assert.deepEqual(gaps({}, '2026-09-01', '2026-11-04'), []);
  assert.deepEqual(gaps({ firstMonday: '' }, '2026-09-01', '2026-11-04'), ['no-calendar']);
  assert.deepEqual(gaps({ noSchoolWeeks: [], noSchoolDays: [] }, '2027-01-07', '2026-12-31'), ['no-days-off']);
  assert.deepEqual(gaps({}, '2027-05-03', '2027-09-23'), ['next-start']);
  assert.deepEqual(gaps({ nextFirstDay: '2027-08-11' }, '2027-05-03', '2027-09-20'), ['next-days-off']);
  assert.deepEqual(gaps({ nextFirstDay: '2027-08-11', noSchoolDays: ['2026-09-07', '2027-09-06'] }, '2027-05-03', '2027-09-21'), []);
  assert.deepEqual(gaps({ firstDay: '2026-08-12' }, '2026-04-20', '2026-09-01'), ['past-year']);
  assert.deepEqual(gaps({}, '', '2026-09-01'), []);
  // A June 30 date in a projected school year is an estimate; in the entered year it isn't.
  assert.equal(rules.evalReportDue(cal(), '2027-04-06').estimated, false);
  const projected = rules.evalReportDue(cal({ nextFirstDay: '2027-08-16' }), '2028-04-04');
  assert.deepEqual([projected.date, projected.june30, projected.estimated], ['2028-06-30', true, true]);
});

test('weekly session counts keep starting on First Monday', async () => {
  const tracker = await loader.loadLib('tracker');
  const before = tracker.trackerWeeks(dataWith());
  assert.deepEqual(tracker.trackerWeeks(dataWith(cal({ firstDay: '2026-08-12', weeklyDaysOff: ['fri'] }))), before);
  assert.equal(before[0].monday, '2026-08-17');
  // Old files load without the new fields and keep their dates.
  const loaded = defaults.normalizeData(dataWith()).settings.tracker;
  assert.equal('firstDay' in loaded || 'weeklyDaysOff' in loaded, false);
  assert.equal(rules.evalReportDue(loaded, '2026-09-01').date, '2026-11-04');
});
