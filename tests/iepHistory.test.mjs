import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, history, backup, ui, cycle;
before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, history, backup, ui, cycle] = await Promise.all([
    loader.loadLib('defaults'), loader.loadLib('iepHistory'), loader.loadLib('backupFile'),
    loader.load('/src/components/IepHistory.tsx'), loader.load('/src/components/MeetingCycleUpdate.tsx'),
  ]);
});
after(() => loader.close());

const today = '2026-12-10';
function fixture() {
  const data = defaults.emptyData();
  data.students.push({ ...defaults.newStudent(), id: 'a', firstName: 'Sky', lastName: 'Birch',
    annualDue: '2027-05-01', serviceMinutes: 25, goalAreas: ['Language'] });
  data.goals.push({ ...defaults.newGoal(), studentId: 'a', goal: 'Goal 1', fullGoal: 'Retell a story',
    objectives: [{ id: 'o', text: 'Sequence events', notes: '', status: '' }] });
  return data;
}
const capture = data => history.saveIep(data, 'a', history.iepDraft(data.students[0], undefined, '2026-05-01'), today);

test('old backups need no history and dated snapshots survive restore', () => {
  const data = backup.readBackup(JSON.stringify(fixture()));
  assert.equal(data.students[0].ieps, undefined);
  const saved = capture(data);
  assert.deepEqual(backup.readBackup(JSON.stringify(saved)).students, saved.students);
  saved.students[0].ieps[0].goals[0].targets = [42];
  assert.throws(() => backup.readBackup(JSON.stringify(saved)), backup.BackupFileError);
});

test('revision preserves the original targets, updates services and leaves live goals and deadlines alone', () => {
  const data = capture(fixture());
  data.goals[0].objectives[0].text = 'Use transitions';
  data.goals[0].fullGoal = 'Tell a new story';
  data.students[0].goalAreas.push('Voice');
  data.goals.push({ ...defaults.newGoal(), studentId: 'a', status: 'Mastered' },
    { ...defaults.newGoal(), studentId: 'a', start: '2027-03-12' }, { ...defaults.newGoal(), studentId: 'b' });
  const draft = history.iepDraft(data.students[0], { date: today, meetingType: 'Revision' });
  assert.equal(draft.end, '2027-05-01');
  const next = history.saveIep(data, 'a', { ...draft, serviceMinutes: 40, iepSetting: 'Push-In' }, today);
  const student = next.students[0];
  const [current, old] = student.ieps;
  assert.equal(student.serviceMinutes, 40);
  assert.equal(student.iepSetting, 'Push-In');
  assert.equal(student.annualDue, '2027-05-01');
  assert.equal(old.end, today);
  assert.equal(data.students[0].ieps[0].end, '2027-05-01');
  assert.equal(old.serviceMinutes, 25);
  assert.deepEqual(old.goalAreas, ['Language']);
  assert.deepEqual(old.goals[0].targets, ['Sequence events']);
  assert.equal(current.goals.length, 1);
  assert.deepEqual(current.goals[0].targets, ['Use transitions']);
  assert.equal(next.goals, data.goals);
  const html = renderToStaticMarkup(React.createElement(ui.IepHistory, { student }));
  assert.match(html, /Past IEPs \(1\)/);
  assert.match(html, /Retell a story/);
  assert.match(html, /Sequence events/);
  assert.doesNotMatch(html, /<input|<select|<textarea/);
});

test('annual defaults to the planner target and blocks invalid or non-chronological updates', () => {
  const data = capture(fixture());
  const draft = history.iepDraft(data.students[0], { date: today, meetingType: 'Annual' });
  assert.equal(draft.end, '2027-12-09');
  for (const patch of [{ start: '2026-05-01' }, { start: '2026-12-11' }, { end: today },
    { end: '2027-02-30' }, { serviceMinutes: -5 }, { sessionsPerPeriod: Infinity }]) {
    assert.equal(history.saveIep(data, 'a', { ...draft, ...patch }, today), data);
  }
});

test('first use and completed annual and revision meetings offer Update IEP', () => {
  const data = fixture();
  const html = renderToStaticMarkup(React.createElement(ui.IepHistory, { student: data.students[0] }));
  assert.match(html, /No saved IEPs/);
  assert.match(html, /Update IEP/);
  for (const meetingType of ['Annual', 'Revision', 'REED']) {
    const meeting = { ...defaults.newIepMeeting(), person: 'a', date: today, done: true, meetingType };
    const panel = renderToStaticMarkup(React.createElement(cycle.MeetingCycleUpdate, { data, meeting, today }));
    assert.equal(panel.includes('Update IEP'), meetingType !== 'REED');
  }
});

test('recording the original IEP changes only history, even with different services and eligibility', () => {
  const data = fixture();
  const student = data.students[0];
  const draft = { ...history.iepDraft(student, undefined, today), serviceMinutes: 45, sessionsPerPeriod: 4,
    perPeriod: 'Monthly', primaryEligibility: 'SI', secondaryEligibility: 'AU', speechOnly: true };
  const saved = history.saveIep(data, 'a', draft, today, 'record');
  const { ieps, ...profile } = saved.students[0];
  assert.deepEqual(profile, student);
  assert.deepEqual(ieps, [{ ...draft, ...history.snapshotGoals(data, student, today) }]);
  assert.equal(history.saveIep(saved, 'a', { ...draft, start: '2026-12-11' }, '2026-12-11', 'record'), saved);
});

test('Speech only updates the report and staff link together, then clears the self assignment', async () => {
  const reports = await loader.loadLib('reports');
  const data = fixture();
  data.settings.userName = '  Taylor Lee  ';
  Object.assign(data.students[0], { speechOnly: false, caseManager: 'Jordan West', caseManagerStaffId: 'west' });
  const save = (d, start, speechOnly) => history.saveIep(d, 'a',
    { ...history.iepDraft(d.students[0], undefined, start), speechOnly }, today);
  const manager = d => reports.buildReport(d, 'glance', { who: ['a'] }, new Date(2026, 11, 10))
    .sheets[0].facts.find(([label]) => label === 'Case manager')?.[1];
  const unchanged = save(data, '2026-05-01', false);
  assert.equal(unchanged.students[0].caseManagerStaffId, 'west');
  const speech = save(unchanged, '2026-06-01', true);
  assert.equal(manager(speech), 'Taylor Lee');
  assert.equal(speech.students[0].caseManagerStaffId, '');
  assert.equal(manager(unchanged), 'Jordan West');
  assert.equal(unchanged.students[0].caseManagerStaffId, 'west');
  assert.equal(speech.staff, data.staff);
  const off = save(speech, '2026-07-01', false);
  assert.equal(off.students[0].caseManager, '');
  assert.equal(off.students[0].caseManagerStaffId, '');
  data.settings.userName = ' ';
  assert.equal(save(data, today, true).students[0].caseManager, 'Me');
});
