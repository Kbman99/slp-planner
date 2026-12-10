// Focused synthetic tests for IEP table responsibility/controls (F8) and Transfer IEP agenda scheduling/late flags (F15b).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, evals, iepAgenda, evalColumns, iepPage;

before(async () => {
  loader = await createTestLoader({ react: true });
  [defaults, evals, iepAgenda, evalColumns, iepPage] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('evals'),
    loader.loadLib('iepAgenda'),
    loader.load('/src/lib/evalColumns.tsx'),
    loader.load('/src/pages/IepMeetings.tsx'),
  ]);
});

after(() => loader.close());

function baseData() {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 4,
    indirectWeeks: [],
    noSchoolWeeks: ['2026-11-23', '2026-12-21', '2026-12-28', '2027-03-15'],
    noSchoolDays: ['2026-09-07', '2027-01-18'],
  };
  return d;
}

test('IEP table progress and sentNotice column follow SLP notice responsibility while preserving controls', () => {
  const data = baseData();
  const speechOnly = {
    ...defaults.newStudent(),
    id: 'stu-speech',
    firstName: 'Avery',
    lastName: 'Park',
    speechOnly: true,
  };
  const caseManaged = {
    ...defaults.newStudent(),
    id: 'stu-cm',
    firstName: 'Riley',
    lastName: 'Diaz',
    speechOnly: false,
    caseManager: 'Ms. Rivera',
  };
  const initEval = {
    ...defaults.newInitialEval(),
    id: 'ie-1',
    firstName: 'Morgan',
    lastName: 'Cho',
  };
  data.students = [speechOnly, caseManaged];
  data.initialEvals = [initEval];

  const mSpeech = {
    ...defaults.newIepMeeting(),
    id: 'm-speech',
    person: speechOnly.id,
    meetingType: 'Annual',
    date: '2026-10-15',
    checklist: {
      sentNotice: true,
      sendCaregiverInput: true,
      sendTeacherInput: false,
      caregiverInput: false,
      teacherInput: false,
      draftIep: false,
    },
  };
  const mCaseManaged = {
    ...defaults.newIepMeeting(),
    id: 'm-cm',
    person: caseManaged.id,
    meetingType: 'Annual',
    date: '2026-10-16',
    checklist: {
      sentNotice: true, // ignored because case manager sends notice
      sendCaregiverInput: true,
      sendTeacherInput: true,
      caregiverInput: true,
      teacherInput: true,
      draftIep: true,
    },
  };
  const mInitial = {
    ...defaults.newIepMeeting(),
    id: 'm-init',
    person: initEval.id,
    meetingType: 'Initial',
    date: '2026-10-20',
    checklist: {
      sentNotice: false,
      sendCaregiverInput: true,
      sendTeacherInput: false,
      caregiverInput: false,
      teacherInput: false,
      draftIep: false,
    },
  };
  data.iepMeetings = [mSpeech, mCaseManaged, mInitial];

  const patches = [];
  const cols = iepPage.iepMeetingColumns(
    data,
    (id, patch) => patches.push({ id, patch }),
    () => {},
    '2026-10-01',
  );

  const progressCol = cols.find((c) => c.key === 'progress');
  const sentNoticeCol = cols.find((c) => c.key === 'cl_sentNotice');
  const otherChecklistKeys = ['cl_sendCaregiverInput', 'cl_sendTeacherInput', 'cl_caregiverInput', 'cl_teacherInput', 'cl_draftIep', 'ready'];

  assert.ok(progressCol);
  assert.ok(sentNoticeCol);

  // Progress matches iepChecklistProgress (6 items for SLP-noticed, 5 items for case-managed)
  assert.match(renderToStaticMarkup(progressCol.render(mSpeech)), /<b>2<\/b> of 6/);
  assert.equal(progressCol.sortValue(mSpeech), 2 / 6);

  assert.match(renderToStaticMarkup(progressCol.render(mCaseManaged)), /<b>5<\/b> of 5/);
  assert.equal(progressCol.sortValue(mCaseManaged), 1);

  assert.match(renderToStaticMarkup(progressCol.render(mInitial)), /<b>1<\/b> of 6/);
  assert.equal(progressCol.sortValue(mInitial), 1 / 6);

  // Case-managed student: sentNotice renders muted dash with case-manager label and no checkbox
  const cmNoticeHtml = renderToStaticMarkup(sentNoticeCol.render(mCaseManaged));
  assert.doesNotMatch(cmNoticeHtml, /type="checkbox"/);
  assert.match(cmNoticeHtml, /ARD notice handled by Ms\. Rivera/);
  assert.equal(sentNoticeCol.sortValue(mCaseManaged), -1);

  // Speech-only student & initial eval: sentNotice renders checkbox and commits patch
  const speechNoticeEl = sentNoticeCol.render(mSpeech);
  const speechNoticeHtml = renderToStaticMarkup(speechNoticeEl);
  assert.match(speechNoticeHtml, /type="checkbox"/);
  assert.match(speechNoticeHtml, /checked=""/);
  assert.equal(sentNoticeCol.sortValue(mSpeech), 1);
  speechNoticeEl.props.onCommit(false);
  assert.deepEqual(patches, [{ id: 'm-speech', patch: { checklist: { ...mSpeech.checklist, sentNotice: false } } }]);

  const initNoticeHtml = renderToStaticMarkup(sentNoticeCol.render(mInitial));
  assert.match(initNoticeHtml, /type="checkbox"/);
  assert.doesNotMatch(initNoticeHtml, /checked=""/);
  assert.equal(sentNoticeCol.sortValue(mInitial), 0);

  // Other checklist columns and Ready stay interactive 'check' columns
  for (const key of otherChecklistKeys) {
    const col = cols.find((c) => c.key === key);
    assert.ok(col, `missing column ${key}`);
    assert.equal(col.kind, 'check');
  }

  // progressColumn default behavior without custom measure still counts all checklist keys
  const defaultProgress = evalColumns.progressColumn();
  assert.match(renderToStaticMarkup(defaultProgress.render(mCaseManaged)), /<b>6<\/b> of 6/);
});

test('Transfer IEP scheduled late does not also show in Needs scheduling while staying flagged late', () => {
  const data = baseData();
  // Verified 2026-09-01 -> 20 school days is 2026-09-30 (verified in texasRules.test.mjs).
  const student = {
    ...defaults.newStudent(),
    id: 'stu-t1',
    firstName: 'Devon',
    lastName: 'Cruz',
    howAdded: 'Transfer - in-state',
    transferVerified: '2026-09-01',
    transferIepDone: '',
    annualDue: '2027-04-15',
  };
  data.students = [student];
  const transferDue = evals.transferIepDue(student, data.settings);
  assert.equal(transferDue, '2026-09-30');

  // Unscheduled: shows in scheduling
  const unscheduled = iepAgenda.buildIepAgenda(data, '2026-09-15');
  assert.equal(unscheduled.scheduling.length, 1);
  assert.equal(unscheduled.scheduling[0].person, student.id);
  assert.equal(unscheduled.scheduling[0].due, '2026-09-30');
  assert.equal(unscheduled.attention.length, 0);

  // Scheduled late (2026-10-05 > 2026-09-30, before annualDue 2027-04-15):
  // NOT in scheduling, IS in attention with late: true and transfer due date
  data.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-late', person: student.id, meetingType: '', date: '2026-10-05', done: false },
  ];
  const scheduledLate = iepAgenda.buildIepAgenda(data, '2026-09-15');
  assert.equal(scheduledLate.scheduling.length, 0);
  assert.equal(scheduledLate.upcoming.size, 0);
  assert.equal(scheduledLate.attention.length, 1);
  assert.equal(scheduledLate.attention[0].meeting.id, 'm-late');
  assert.equal(scheduledLate.attention[0].due, '2026-09-30');
  assert.equal(scheduledLate.attention[0].late, true);
  assert.equal(scheduledLate.attention[0].past, false);

  // Blank annualDue behaves the same
  student.annualDue = '';
  const scheduledLateNoAnnual = iepAgenda.buildIepAgenda(data, '2026-09-15');
  assert.equal(scheduledLateNoAnnual.scheduling.length, 0);
  assert.equal(scheduledLateNoAnnual.attention.length, 1);
  assert.equal(scheduledLateNoAnnual.attention[0].due, '2026-09-30');
  assert.equal(scheduledLateNoAnnual.attention[0].late, true);

  // Stricter annualDue (< transferDue) is preserved as the actual due date
  student.annualDue = '2026-09-20';
  data.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-annual', person: student.id, meetingType: 'Annual', date: '2026-09-25', done: false },
  ];
  const stricterAnnual = iepAgenda.buildIepAgenda(data, '2026-09-15');
  assert.equal(stricterAnnual.scheduling.length, 0);
  assert.equal(stricterAnnual.attention.length, 1);
  assert.equal(stricterAnnual.attention[0].due, '2026-09-20');
  assert.equal(stricterAnnual.attention[0].late, true);
});

test('Transfer IEP handles on-time + follow-up meetings, completed meetings, repeated transfers, and undated drafts', () => {
  const data = baseData();
  const student = {
    ...defaults.newStudent(),
    id: 'stu-t2',
    firstName: 'Taylor',
    lastName: 'Kim',
    howAdded: 'Transfer - out-of-state',
    transferVerified: '2026-09-01',
    transferIepDone: '',
    annualDue: '2027-04-15',
  };
  data.students = [student];

  // On-time transfer meeting + later follow-up meeting: neither shows in scheduling nor flags follow-up late
  data.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-ontime', person: student.id, meetingType: '', date: '2026-09-22', done: false },
    { ...defaults.newIepMeeting(), id: 'm-followup', person: student.id, meetingType: 'Revision', date: '2026-10-15', done: false },
  ];
  const onTimeAndFollowUp = iepAgenda.buildIepAgenda(data, '2026-09-15');
  assert.equal(onTimeAndFollowUp.scheduling.length, 0);
  assert.equal(onTimeAndFollowUp.attention.length, 0);
  assert.equal([...onTimeAndFollowUp.upcoming.values()].flat().length, 2);

  // Completed meeting after transferVerified (even if transferIepDone wasn't set): satisfies transfer & doesn't flag later meeting
  data.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-done', person: student.id, meetingType: '', date: '2026-09-22', done: true },
    { ...defaults.newIepMeeting(), id: 'm-later', person: student.id, meetingType: 'Revision', date: '2026-10-15', done: false },
  ];
  const completedTransfer = iepAgenda.buildIepAgenda(data, '2026-09-25');
  assert.equal(completedTransfer.scheduling.length, 0);
  assert.equal(completedTransfer.attention.length, 0);
  assert.equal(completedTransfer.completed.length, 1);

  // Repeated transfer: new transferVerified after earlier completed meeting requires a new transfer meeting
  student.transferVerified = '2026-11-02';
  const secondTransferDue = evals.transferIepDue(student, data.settings);
  assert.ok(secondTransferDue > '2026-11-02');
  data.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-old-done', person: student.id, meetingType: '', date: '2026-09-22', done: true },
  ];
  const repeatedUnscheduled = iepAgenda.buildIepAgenda(data, '2026-11-05');
  assert.equal(repeatedUnscheduled.scheduling.length, 1);
  assert.equal(repeatedUnscheduled.scheduling[0].due, secondTransferDue);

  // Scheduling a late meeting for the repeated transfer clears scheduling and flags late with the new due date
  data.iepMeetings.push({
    ...defaults.newIepMeeting(),
    id: 'm-second-late',
    person: student.id,
    meetingType: '',
    date: '2027-01-10',
    done: false,
  });
  const repeatedLate = iepAgenda.buildIepAgenda(data, '2026-11-05');
  assert.equal(repeatedLate.scheduling.length, 0);
  assert.equal(repeatedLate.attention.length, 1);
  assert.equal(repeatedLate.attention[0].meeting.id, 'm-second-late');
  assert.equal(repeatedLate.attention[0].due, secondTransferDue);
  assert.equal(repeatedLate.attention[0].late, true);

  // Undated draft for open transfer attaches to the transfer scheduling item instead of duplicating it
  data.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-draft', person: student.id, meetingType: '', date: '', done: false },
  ];
  const withDraft = iepAgenda.buildIepAgenda(data, '2026-11-05');
  assert.equal(withDraft.scheduling.length, 1);
  assert.equal(withDraft.scheduling[0].draft?.id, 'm-draft');
  assert.equal(withDraft.scheduling[0].due, secondTransferDue);
});
