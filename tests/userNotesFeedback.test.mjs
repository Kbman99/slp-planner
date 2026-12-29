import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestLoader } from './viteLoader.mjs';

const loader = await createTestLoader();
after(() => loader.close());

const {
  defaults: { emptyData, newCalendarEvent, newCaseloadEval, newGoal, newIepMeeting, newInitialEval, newPlannedSession, newStudent },
  schedule: { plansOn, occurrences },
  schoolDays: { schoolDayBreakdown, schoolDayBreakdownText },
  evals: { iepChecklistProgress, quarterSummary },
  progressReports: { progressReportStep, nextStudentProgressAction },
  timedCommitments: { timedCommitmentsOn },
  calendarEvents: { collectCalendarEvents },
  goalProgress: { goalDataNudge, goalProgress, isArticulationGoal },
  types: { contactTypesOf },
  sessionWeekProjection: { projectSessionWeek },
} = await loader.loadLibs([
  'defaults',
  'schedule',
  'schoolDays',
  'evals',
  'progressReports',
  'timedCommitments',
  'calendarEvents',
  'goalProgress',
  'types',
  'sessionWeekProjection',
]);

test('indirect weeks hide repeating sessions for 3:1 Model students only', () => {
  const data = emptyData();
  data.settings.tracker.firstMonday = '2026-08-17';
  data.settings.tracker.lastDay = '2027-05-27';
  data.settings.tracker.indirectWeeks = ['2026-10-12'];

  const s31 = { ...newStudent(), id: 's31', firstName: 'Three', lastName: 'One', perPeriod: '3:1 Model', sessionsPerPeriod: 2 };
  const sWk = { ...newStudent(), id: 'swk', firstName: 'Week', lastName: 'Ly', perPeriod: 'Weekly', sessionsPerPeriod: 2 };
  data.students = [s31, sWk];

  const repeatingGroup = {
    ...newPlannedSession(),
    id: 'p-rep',
    studentIds: ['s31', 'swk'],
    date: '2026-10-05',
    everyWeeks: 1,
    weekdays: ['mon'],
    start: 540,
    minutes: 30,
  };
  const oneOff31 = {
    ...newPlannedSession(),
    id: 'p-one',
    studentIds: ['s31'],
    date: '2026-10-12',
    everyWeeks: 0,
    start: 600,
    minutes: 30,
  };
  data.plannedSessions = [repeatingGroup, oneOff31];

  // Direct week: both students appear in repeating group
  const directPlans = plansOn(data, '2026-10-05', '2026-10-05');
  assert.equal(directPlans.length, 1);
  assert.deepEqual(directPlans[0].studentIds, ['s31', 'swk']);

  // Indirect week: repeating group drops 3:1 student (keeps Weekly), one-off 3:1 still appears
  const indirectPlans = plansOn(data, '2026-10-12', '2026-10-12');
  assert.equal(indirectPlans.length, 2);
  assert.deepEqual(indirectPlans[0].studentIds, ['swk']);
  assert.deepEqual(indirectPlans[1].studentIds, ['s31']);

  // Repeating plan with only 3:1 students does not occur on indirect week
  const only31 = { ...repeatingGroup, id: 'p-only31', studentIds: ['s31'] };
  const occs = occurrences(data, only31, '2026-10-05', '2026-10-19');
  assert.deepEqual(occs, ['2026-10-05', '2026-10-19']);
});

test('schoolDayBreakdown explains skipped break weeks, single days off, and weekly days off', () => {
  const data = emptyData();
  const t = {
    ...data.settings.tracker,
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    noSchoolWeeks: ['2026-11-23'],
    noSchoolDays: ['2026-10-16'],
    weeklyDaysOff: ['fri'],
  };
  const b = schoolDayBreakdown(t, '2026-10-13', '2026-11-30');
  assert.equal(b.breakWeeks, 1);
  assert.ok(b.weeklyDaysOff >= 5);
  const text = schoolDayBreakdownText(t, '2026-10-13', '2026-11-30');
  assert.match(text, /1 break week/);
  assert.match(text, /weekly days off/);
});

test('progress reports track written, entered, and sent (required only for case-managed speech-only students)', () => {
  const data = emptyData();
  data.settings.progressDue.q1 = '2026-10-09';
  const speechOnly = { ...newStudent(), id: 's1', firstName: 'Speech', lastName: 'Only', speechOnly: true, dateAdded: '2026-08-17' };
  const nonCaseMgr = { ...newStudent(), id: 's2', firstName: 'Other', lastName: 'CM', speechOnly: false, dateAdded: '2026-08-17' };
  data.students = [speechOnly, nonCaseMgr];

  // Written + entered finishes non-case-managed student, but speech-only student still needs Send
  data.progressReports = {
    s1: { q1: { written: true, entered: true, sent: false, notes: '' } },
    s2: { q1: { written: true, entered: true, sent: false, notes: '' } },
  };
  assert.equal(progressReportStep(speechOnly, '2026-10-09', data.progressReports.s1.q1), 'send');
  assert.equal(progressReportStep(nonCaseMgr, '2026-10-09', data.progressReports.s2.q1), 'done');

  const qs = quarterSummary(data, 'q1');
  assert.equal(qs.expected, 2);
  assert.equal(qs.written, 2);
  assert.equal(qs.entered, 2);
  assert.equal(qs.sendExpected, 1);
  assert.equal(qs.sent, 0);

  // Legacy data: sent=true with entered=undefined counts as entered
  data.progressReports.s1.q1 = { written: true, sent: true, notes: '' };
  assert.equal(progressReportStep(speechOnly, '2026-10-09', data.progressReports.s1.q1), 'done');
  const action = nextStudentProgressAction(data, nonCaseMgr, new Date(2026, 9, 5));
  assert.equal(action.status, 'action'); // Q2 still open
});

test('contactTypesOf supports both multi-select arrays and legacy single strings', () => {
  assert.deepEqual(contactTypesOf({ contactType: 'Email, Phone, DocuSign', contactTypes: ['Email', 'Phone', 'DocuSign'] }), [
    'Email',
    'Phone',
    'DocuSign',
  ]);
  assert.deepEqual(contactTypesOf({ contactType: 'Phone' }), ['Phone']);
  assert.deepEqual(contactTypesOf({ contactType: '' }), []);
});

test('meeting prep checklistSkipped excludes Not needed items from progress', () => {
  const data = emptyData();
  const s = { ...newStudent(), id: 's1', firstName: 'Sam', lastName: 'Lee', speechOnly: true };
  data.students = [s];
  const m = {
    ...newIepMeeting(),
    id: 'm1',
    person: 's1',
    meetingType: 'Revision',
    checklist: {
      sentNotice: true,
      sendCaregiverInput: false,
      sendTeacherInput: false,
      caregiverInput: false,
      teacherInput: false,
      draftIep: true,
    },
    checklistSkipped: ['sendCaregiverInput', 'sendTeacherInput', 'caregiverInput', 'teacherInput'],
  };
  assert.deepEqual(iepChecklistProgress(data, m), { value: 2, max: 2 });
});

test('additional testing dates and custom calendar events project into commitments and calendar', () => {
  const data = emptyData();
  const ie = {
    ...newInitialEval(),
    id: 'ie1',
    firstName: 'Nova',
    lastName: 'Kim',
    idNumber: '900123',
    assessmentDate: '2026-10-14',
    startMinute: 540,
    durationMinutes: 45,
    additionalAssessments: [{ id: 'a2', date: '2026-10-15', startMinute: 600, durationMinutes: 30 }],
  };
  const ce = {
    ...newCaseloadEval(),
    id: 'ce1',
    studentId: 's1',
    assessmentDate: '2026-10-14',
    startMinute: 660,
    durationMinutes: 30,
    additionalAssessments: [{ id: 'a3', date: '2026-10-16', startMinute: 540, durationMinutes: 30 }],
  };
  const s1 = { ...newStudent(), id: 's1', firstName: 'Mia', lastName: 'Chen' };
  const staffMtg = newCalendarEvent({
    id: 'cal1',
    kind: 'meeting',
    title: 'SLP Team Meeting',
    date: '2026-10-15',
    startMinute: 720,
    durationMinutes: 60,
  });
  data.students = [s1];
  data.initialEvals = [ie];
  data.caseloadEvals = [ce];
  data.calendarEvents = [staffMtg];

  const oct15 = timedCommitmentsOn(data, '2026-10-15');
  assert.equal(oct15.length, 2);
  assert.ok(oct15.some((c) => c.source === 'initialEval' && c.start === 600));
  assert.ok(oct15.some((c) => c.source === 'calendarEvent' && c.label === 'SLP Team Meeting'));

  const events = collectCalendarEvents(data, new Date(2026, 9, 14), { initialsOnly: false, cutoff: '', inApp: true });
  assert.ok(events.some((e) => e.uid === 'iniassess-ie1-a2'));
  assert.ok(events.some((e) => e.uid === 'celassess-ce1-a3'));
  assert.ok(events.some((e) => e.uid === 'cal-cal1' && e.summary === 'SLP Team Meeting'));
});

test('single days off show excused missed sessions on week grid while break weeks stay empty', () => {
  const data = emptyData();
  data.settings.tracker.firstMonday = '2026-08-17';
  data.settings.tracker.lastDay = '2027-05-27';
  data.settings.tracker.noSchoolDays = ['2026-10-12'];
  data.settings.tracker.noSchoolWeeks = ['2026-11-23'];
  const s = { ...newStudent(), id: 's1', firstName: 'Leo', lastName: 'Park', perPeriod: 'Weekly', sessionsPerPeriod: 1 };
  data.students = [s];
  data.plannedSessions = [
    { ...newPlannedSession(), id: 'p1', studentIds: ['s1'], date: '2026-10-05', everyWeeks: 1, weekdays: ['mon'], start: 540, minutes: 30 },
  ];

  const dayOffWeek = projectSessionWeek({ data, monday: '2026-10-12', todayIso: '2026-10-14' });
  const excused = dayOffWeek.events.find((e) => e.id === 'dayoff:p1:2026-10-12');
  assert.ok(excused);
  assert.equal(excused.statusLabel, 'No school · Excused');

  const breakWeek = projectSessionWeek({ data, monday: '2026-11-23', todayIso: '2026-11-25' });
  assert.equal(breakWeek.events.length, 0);
});

test('isArticulationGoal and goalDataNudge work as expected', () => {
  const artic = { ...newGoal(), id: 'g1', nickname: '/r/ words', fullGoal: 'Produce /r/ in words with 80% accuracy', createdAt: '2026-09-01' };
  const lang = { ...newGoal(), id: 'g2', nickname: 'Inferencing', fullGoal: 'Answer wh-questions after a story with 80% accuracy', createdAt: '2026-09-01' };
  assert.equal(isArticulationGoal(artic), true);
  assert.equal(isArticulationGoal(lang), false);
  assert.equal(isArticulationGoal({ ...lang, isArticulation: true }), true);
  assert.equal(isArticulationGoal({ ...artic, isArticulation: false }), false);

  const prog = goalProgress(artic, [], '2026-10-15');
  assert.match(goalDataNudge(prog, '2026-10-15'), /good time to check in/i);
});
