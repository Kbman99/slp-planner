import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';

let loader, marks, defaults, cal, reports, ics, component;
before(async () => {
  loader = await createTestLoader({ react: true });
  [marks, defaults, cal, reports, ics, component] = await Promise.all([
    ...['dueMarks', 'defaults', 'calendarEvents', 'reports', 'ics'].map(loader.loadLib),
    loader.load('/src/components/DueDate.tsx'),
  ]);
});
after(() => loader.close());

function fixture() {
  const data = defaults.emptyData();
  Object.assign(data.settings.tracker, {
    firstMonday: '2026-08-17', firstDay: '2026-08-17', lastDay: '2027-05-27',
    noSchoolDays: ['2026-09-07'], noSchoolWeeks: [],
  });
  const s = { ...defaults.newStudent(), firstName: 'Sam', lastName: 'Vale', speechOnly: true,
    annualDue: '2027-02-05', annualStatutoryDue: '2027-02-06',
    triennialDue: '2027-02-11', triennialStatutoryDue: '2027-02-12' };
  data.students.push(s);
  const ev = { ...defaults.newCaseloadEval(), studentId: s.id, consentDate: '2026-12-20' };
  const ie = { ...defaults.newInitialEval(), consentDate: '2026-09-01', speechOnly: true };
  return { data, s, ev, ie };
}

test('a paired cycle advances only after its target, and is overdue only after its limit', () => {
  const { data, s } = fixture();
  for (const cycle of ['annual', 'triennial']) {
    const target = s[cycle + 'Due'], limit = s[cycle + 'StatutoryDue'];
    const on = marks.cycleMark(s, cycle, target);
    const next = marks.cycleMark(s, cycle, limit);
    assert.deepEqual([on.kind, on.shown, next.kind, next.shown, next.overdue], ['target', target, 'targetPassed', limit, false]);
    assert.equal(marks.cycleMark(s, cycle, '2027-02-13').overdue, true);
    assert.equal(marks.cycleMark({ ...s, [cycle + 'StatutoryDue']: '2027-04-01' }, cycle, target).kind, 'plain');
  }
  const m = { ...defaults.newIepMeeting(), person: s.id, meetingType: 'Annual' };
  assert.deepEqual(marks.meetingMark(data, m, '2027-02-06'), marks.cycleMark(s, 'annual', '2027-02-06'));
});

test('report roles, the triennial cap, peer requests and suppression when speech is not tested', () => {
  const { data, ev } = fixture();
  const first = marks.reevalMark(ev, data, '2027-02-05');
  assert.deepEqual([first.role, first.target, first.legal], ['reportManager', '2027-02-05', '2027-02-12']);
  assert.match(first.legalRule, /triennial/);
  assert.equal(marks.reevalMark(ev, data, '2027-02-06').kind, 'targetPassed');
  const peer = marks.peerMark(ev, data, '2027-02-06');
  assert.deepEqual([peer.target, peer.legal, peer.passed, peer.overdue], ['2027-02-03', '', true, false]);
  ev.reedOutcome = 'speechTesting';
  const support = marks.reevalMark(ev, data, '2027-02-01');
  assert.deepEqual([support.target, support.role], ['2027-02-03', 'supportEvaluator']);
  ev.reedOutcome = 'noTesting';
  assert.equal(marks.reevalMark(ev, data).shown, '');
  assert.equal(marks.peerMark(ev, data).shown, '');
});

test('a typed initial date on the rule target is the target; another typed date keeps its own label', () => {
  const { data, ie } = fixture();
  const report = day => marks.initialMark(ie, data.settings, day);
  assert.equal(report('2026-10-28').kind, 'target');
  assert.equal(report('2026-10-29').kind, 'targetPassed');
  ie.evalDue = '2026-10-28';
  assert.equal(report('2026-10-29').kind, 'targetPassed');
  assert.equal(report('2026-10-29').typed, false);
  assert.equal(report('2026-10-29').overdue, false);
  assert.equal(report('2026-11-05').overdue, true);
  ie.evalDue = '2026-12-01';
  assert.equal(report('2026-10-29').kind, 'legal');
  assert.match(marks.dueText(report('2026-10-29')), /Legal 11\/4\/2026 · Your date 12\/1\/2026/);
  ie.peerReviewBy = '2026-10-15';
  assert.equal(marks.peerMark(ie, data).ruleTarget, '2026-10-26');
  assert.equal(marks.peerMark(ie, data).kind, 'yourDate');
  data.settings.tracker.noSchoolDays.push('2026-09-08');
  assert.equal(report('2026-10-29').legal, '2026-11-05');
  ie.evalDue = '';
  ie.speechOnly = false;
  assert.match(report('2026-10-01').rule, /7 school days/);
});

test('initial ARD switches from a district target to the limit, revision has a single date', () => {
  const { ie, data, ev, s } = fixture();
  data.settings.initialIepDays = 20;
  ie.checklist.report = true;
  ie.reportDate = '2026-10-01';
  assert.equal(marks.ardMark(ie, data.settings, '2026-10-21').kind, 'target');
  const after = marks.ardMark(ie, data.settings, '2026-10-22');
  assert.deepEqual([after.shown, after.kind], ['2026-10-31', 'targetPassed']);
  ev.reportDate = '2027-02-03';
  ev.checklist.report = true;
  data.caseloadEvals.push(ev);
  const m = { ...defaults.newIepMeeting(), person: s.id, meetingType: 'Revision', date: '2027-02-15' };
  data.iepMeetings.push(m);
  const revision = marks.meetingMark(data, m, '2027-02-08');
  assert.deepEqual([revision.kind, revision.shown, revision.target], ['plain', '2027-03-05', '']);
});

test('missing or malformed dates never produce a label or a fabricated deadline', () => {
  const { ie, data, ev, s } = fixture();
  for (const bad of ['', '2026-02-30', 'invalid']) {
    ie.consentDate = ie.evalDue = ev.consentDate = s.triennialDue = bad;
    for (const m of [marks.initialMark(ie, data.settings), marks.reevalMark(ev, data), marks.cycleMark(s, 'triennial')]) {
      assert.deepEqual([m.shown, m.kind, marks.dueText(m)], ['', 'plain', '']);
    }
  }
});

test('calendar and report export use the same effective cycle day and preserve both dates', () => {
  const { data, s } = fixture();
  const today = new Date(2027, 1, 6);
  const event = cal.collectCalendarEvents(data, today).find(e => e.uid === 'annual-' + s.id);
  assert.equal(event.date, '2027-02-06');
  const calendar = ics.buildCalendar(data, today).replace(/\r\n /g, '');
  assert.match(calendar, /Legal 2027-02-06 · Target 2027-02-05/);
  assert.doesNotMatch(calendar, /Sam Vale/);
  const report = reports.buildReport(data, 'dates', { who: [] }, today);
  assert.equal(report.csv.rows[0].length, report.csv.columns.length);
  assert.deepEqual(report.csv.rows[0].slice(7, 11), ['2027-02-06', 'legal', '2027-02-06', '2027-02-05']);
  assert.match(reports.toCsv(report.csv), /Legal 2\/6\/2027 · Target 2\/5\/2027 · Target passed/);
});

test('date markup, structured tooltip, closed status and accessible names', () => {
  const { data, ev } = fixture();
  const mark = marks.reevalMark(ev, data, '2027-02-08');
  const chip = renderToStaticMarkup(createElement(component.DueDate, { mark }));
  assert.match(chip, /aria-label="Legal 2\/12\/2027 · Target 2\/5\/2027 · Target passed"/);
  assert.match(chip, /<em>Legal<\/em><time dateTime="2027-02-12">2\/12\/2027<\/time>/);
  assert.doesNotMatch(chip, /title=|<button/);
  const details = closed => renderToStaticMarkup(createElement(component.DueDetails, { mark, id: 'tip', closed }));
  assert.match(details(false), /id="tip" role="tooltip"/);
  assert.match(details(false), /Evaluation report · report manager/);
  assert.match(details(false), /5 school days before the legal deadline/);
  assert.match(details(false), /Target passed\. Use the legal deadline now\./);
  assert.doesNotMatch(details(true), /Target passed/);
  const late = marks.reevalMark(ev, data, '2027-02-13');
  const overdue = renderToStaticMarkup(createElement(component.DueDate, { mark: late }));
  assert.match(overdue, /<small class="tone-danger">Overdue<\/small>/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(component.DueDate, { mark: late, closed: true })), /Overdue/);
});
