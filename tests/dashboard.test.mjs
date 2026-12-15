import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, dashboard, marks, defaults;
before(async () => {
  loader = await createTestLoader();
  [dashboard, marks, defaults] = await Promise.all(['dashboard', 'dueMarks', 'defaults'].map(loader.loadLib));
});
after(() => loader.close());

const plan = (startMin, date = '2026-12-15', kind = 'log-plan') => ({
  date, startMin, durationMin: 30, actionTargets: { primary: { kind } },
});
const tuesday = (h, m) => new Date(2026, 11, 15, h, m);

test('Dashboard selects an outstanding occurrence through its last minute, skipping saved sessions and drafts', () => {
  const first = plan(540), second = plan(585);
  const rows = [second, plan(510, undefined, 'edit-log'), plan(510, undefined, 'resume-draft'), first, plan(null)];
  const at = (h, m) => dashboard.nextSession(rows, tuesday(h, m));
  assert.equal(at(8, 40).message, 'Next · In 20 minutes');
  assert.equal(at(8, 59).message, 'Next · In 1 minute');
  assert.equal(at(9, 0).event, first);
  assert.equal(at(9, 29).message, 'In progress');
  assert.equal(at(9, 30).event, second);
  assert.equal(at(10, 15).event, null);
});

test('Dashboard obeys local midnight, empty days, closure and weekend even with stray timed records', () => {
  const rows = [plan(1430), plan(0, '2026-12-16')];
  assert.equal(dashboard.nextSession(rows, tuesday(23, 59)).event, rows[0]);
  assert.equal(dashboard.nextSession(rows, new Date(2026, 11, 16)).event, rows[1]);
  assert.deepEqual(dashboard.nextSession([], tuesday(8, 0)), { message: 'No sessions today', event: null });
  assert.deepEqual(dashboard.nextSession(rows, tuesday(8, 0), 'No school'), { message: 'No school', event: null });
  for (const day of [19, 20]) {
    assert.deepEqual(dashboard.nextSession([plan(540, `2026-12-${day}`)], new Date(2026, 11, day)), { message: 'Weekend', event: null });
  }
});

test('Dashboard pairs retain the original target after it passes and leave absent counterparts empty', () => {
  const mark = marks.cycleMark({ annualDue: '2026-12-14', annualStatutoryDue: '2026-12-15' }, 'annual', '2026-12-15');
  assert.deepEqual(dashboard.deadlinePair(mark), [{ label: 'Target', date: '2026-12-14' }, { label: 'Legal', date: '2026-12-15' }]);
  assert.deepEqual(dashboard.deadlinePair(marks.reedMark('2026-12-14', '2026-12-15')), [{ label: 'Target', date: '2026-12-14' }, null]);
  assert.deepEqual(dashboard.deadlinePair(marks.transferMark('2026-12-18', true, '2026-12-15', 0)), [null, { label: 'Est. legal', date: '2026-12-18' }]);
});

test('Dashboard uses the due rules for typed target, legal and distinct dates', () => {
  const { settings } = defaults.emptyData();
  Object.assign(settings.tracker, { firstMonday: '2026-08-17', firstDay: '2026-08-17', lastDay: '2027-05-27', noSchoolDays: ['2026-09-07'], noSchoolWeeks: [] });
  const ev = { ...defaults.newInitialEval(), consentDate: '2026-09-01', speechOnly: true };
  const mark = () => marks.initialMark(ev, settings, '2026-09-02');
  const { target, legal } = mark();
  for (const evalDue of [target, legal]) {
    ev.evalDue = evalDue;
    assert.deepEqual(dashboard.deadlinePair(mark()), [{ label: 'Target', date: target }, { label: 'Legal', date: legal }]);
  }
  ev.evalDue = '2026-10-01';
  assert.equal(dashboard.deadlinePair(mark())[0].label, 'Your date');
});
