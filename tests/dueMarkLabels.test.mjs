import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';

let loader, marks, defaults, evals, cal, component;
before(async () => {
  loader = await createTestLoader({ react: true });
  [marks, defaults, evals, cal, component] = await Promise.all([
    ...['dueMarks', 'defaults', 'evals', 'calendarEvents'].map(loader.loadLib),
    loader.load('/src/components/DueDate.tsx'),
  ]);
});
after(() => loader.close());

// Synthetic: consent 9/1/2026, speech only. Rule target 10/28/2026, legal 11/4/2026, peer request 10/26/2026.
function fixture() {
  const data = defaults.emptyData();
  Object.assign(data.settings.tracker, {
    firstMonday: '2026-08-17', firstDay: '2026-08-17', lastDay: '2027-05-27',
    noSchoolDays: ['2026-09-07'], noSchoolWeeks: [],
  });
  const ie = { ...defaults.newInitialEval(), consentDate: '2026-09-01', speechOnly: true };
  return { data, ie };
}
const tip = (mark) => renderToStaticMarkup(createElement(component.DueDetails, { mark, id: 't' }));

test('typed date equal to the legal deadline is labeled Legal, with the rule target alongside', () => {
  const { data, ie } = fixture();
  ie.evalDue = '2026-11-04';
  const m = marks.initialMark(ie, data.settings, '2026-10-20');
  assert.deepEqual([m.shown, m.kind, m.typed, m.target, m.legal], ['2026-11-04', 'legal', false, '2026-10-28', '2026-11-04']);
  assert.equal(marks.dueLabel(m), 'Legal');
  assert.equal(marks.dueText(m), 'Legal 11/4/2026 · Target 10/28/2026');
  assert.doesNotMatch(tip(m), /Your date/);
  const later = marks.initialMark(ie, data.settings, '2026-10-29');
  assert.equal(later.kind, 'targetPassed');
  assert.equal(marks.passedLabel(later), 'Target passed');
});

test('typed date equal to the rule target behaves exactly like no typed date', () => {
  const { data, ie } = fixture();
  for (const day of ['2026-10-20', '2026-10-29', '2026-11-05']) {
    const auto = marks.initialMark(ie, data.settings, day);
    const typed = marks.initialMark({ ...ie, evalDue: '2026-10-28' }, data.settings, day);
    assert.deepEqual(typed, auto, day);
    assert.equal(evals.initialEvalDue({ ...ie, evalDue: '2026-10-28' }, data.settings, day), auto.shown);
  }
  const m = marks.initialMark({ ...ie, evalDue: '2026-10-28' }, data.settings, '2026-10-20');
  assert.deepEqual([m.kind, m.typed, marks.dueLabel(m)], ['target', false, 'Target']);
  assert.match(tip(m), /Target 10\/28\/2026/);
  assert.doesNotMatch(tip(m), /Your date/);
});

test('any other typed date is Your date, and the tooltip explains it and shows the rule dates', () => {
  const { data, ie } = fixture();
  ie.evalDue = '2026-10-20';
  const m = marks.initialMark(ie, data.settings, '2026-10-15');
  assert.deepEqual([m.kind, m.typed, m.target, m.ruleTarget], ['yourDate', true, '2026-10-20', '2026-10-28']);
  assert.equal(marks.dueText(m), 'Your date 10/20/2026 · Legal 11/4/2026');
  const t = tip(m);
  assert.match(t, /Your date 10\/20\/2026<\/b>A date you entered/);
  assert.match(t, /Target 10\/28\/2026<\/b>5 school days before the legal deadline/);
  assert.match(t, /Legal 11\/4\/2026/);
  const passed = marks.initialMark(ie, data.settings, '2026-10-21');
  assert.equal(marks.dueText(passed), 'Your date 10/20/2026 · Legal 11/4/2026 · Your date passed');
});

test('peer request: the rule date reads as Target, another typed date as Your date', () => {
  const { data, ie } = fixture();
  ie.peerReviewBy = '2026-10-26';
  const onRule = marks.initialPeerMark(ie, data.settings, '2026-10-01');
  assert.deepEqual([onRule.kind, onRule.typed, onRule.ruleTarget], ['target', false, '']);
  assert.deepEqual(marks.peerMark(ie, data, '2026-10-01'), onRule);
  ie.peerReviewBy = '2026-10-22';
  const own = marks.initialPeerMark(ie, data.settings, '2026-10-01');
  assert.deepEqual([own.kind, own.typed, own.ruleTarget], ['yourDate', true, '2026-10-26']);
  assert.match(tip(own), /Target 10\/26\/2026<\/b>2 school days before the report target/);
});

test('a revision meeting with no locked re-eval is a Revision ARD, not the annual rule', () => {
  const data = defaults.emptyData();
  const s = { ...defaults.newStudent(), id: 's1', firstName: 'Ana', lastName: 'Zed',
    annualDue: '2027-02-05', annualStatutoryDue: '2027-02-06' };
  data.students.push(s);
  const m = { ...defaults.newIepMeeting(), id: 'm1', person: 's1', meetingType: 'Revision', date: '2027-01-20' };
  data.iepMeetings.push(m);
  const mark = marks.meetingMark(data, m, '2027-01-10');
  assert.equal(mark.heading, 'Revision ARD');
  assert.match(mark.rule, /no deadline of its own/);
  assert.doesNotMatch(mark.rule, /One day before/);
  assert.match(tip(mark), /<b>Revision ARD<\/b>/);
  assert.doesNotMatch(tip(mark), /Annual IEP<\/b>/);
  const ev = cal.collectCalendarEvents(data, new Date(2027, 0, 10), { cutoff: '' }).find((e) => e.uid === 'iep-m1');
  assert.match(ev.description, /Revision ARD due: Target 2027-02-05 · Legal 2027-02-06/);
  assert.doesNotMatch(ev.description, /IEP due/);
});
