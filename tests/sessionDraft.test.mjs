// How a session being logged starts: planned defaults, duplicate matching, goal rows and first contents.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, lib, defaults, dates, schedule;
before(async () => {
  loader = await createTestLoader();
  ({ sessionDraft: lib, defaults, dates, schedule } = await loader.loadLibs(['sessionDraft', 'defaults', 'dates', 'schedule']));
});
after(() => loader.close());

const student = (id, x = {}) => ({ ...defaults.newStudent(), id, firstName: id, lastName: 'Sample', dateAdded: '2026-08-17', ...x });
const goal = (id, studentId, x = {}) => ({ ...defaults.newGoal(), id, studentId, goal: 'Goal 1', start: '2026-08-17', end: '', status: 'Active', ...x });
const score = (goalId, x = {}) => ({ ...defaults.emptyGoalScore(goalId), ...x });
const entry = (studentId, x = {}) => ({ logId: null, billed: false, studentId, attendance: 'Present', goals: [], notes: '', ...x });
const draft = (id, entries, x = {}) => ({
  id,
  activeIdx: 0,
  draft: { groupId: '', date: '2026-12-10', setting: '', minutes: 30, groupNotes: '', originalIds: [], entries, ...x },
  skippedGoals: [],
  skippedObjectives: [],
  removed: [],
});

test('unfinished edits to valid evaluation sessions remain resumable using their original ids', () => {
  const data = defaults.emptyData();
  data.initialEvals = [{ ...defaults.newInitialEval(), id: 'eval-1' }];
  data.sessionLogs = [{ ...defaults.newSessionLog(), id: 'evaluation-log', studentId: 'eval-1' }];
  const saved = draft('evaluation-draft', [entry('eval-1', { notes: 'Synthetic evaluation note' }), entry('deleted')], {
    setting: 'Evaluation',
    originalIds: ['evaluation-log'],
  });
  data.sessionDrafts = [saved];

  assert.deepEqual(lib.liveDrafts(data), [saved]);
  assert.equal(lib.matchingDraft(data, { logId: 'evaluation-log' }), saved);
  const resumed = lib.draftFor(data, { draftId: saved.id }, saved);
  assert.deepEqual(resumed.entries.map(({ studentId, notes }) => ({ studentId, notes })), [
    { studentId: 'eval-1', notes: 'Synthetic evaluation note' },
  ]);
});

test('planned-row defaults prefill setting and minutes, honor effective participants, and exclude plan notes', () => {
  const data = defaults.emptyData();
  const s1 = {
    ...defaults.newStudent(),
    id: 's1',
    firstName: 'Maya',
    lastName: 'Lopez',
    grade: '3rd',
    dateAdded: '2026-08-17',
    serviceMinutes: 30,
  };
  const s2 = {
    ...defaults.newStudent(),
    id: 's2',
    firstName: 'Theo',
    lastName: 'Nguyen',
    grade: '3rd',
    dateAdded: '2026-08-17',
    serviceMinutes: 30,
    dismissed: true,
  };
  const s3 = {
    ...defaults.newStudent(),
    id: 's3',
    firstName: 'Zoe',
    lastName: 'Patel',
    grade: '3rd',
    dateAdded: '2026-08-17',
    serviceMinutes: 30,
    enrolled: true,
    enrolledDate: '2026-12-14',
  };
  data.students = [s1, s2, s3];
  data.dismissals = [{ id: 'dis-1', studentId: 's2', date: '2026-12-10', reason: 'Dismissed from Speech', notes: '' }];

  const g1 = { ...defaults.newGoal(), id: 'g1', studentId: 's1', goal: 'Goal 1', nickname: '/r/ words', start: '2026-08-17', status: 'Active' };
  data.goals = [g1];

  const planWithExplicit = {
    id: 'plan-1',
    studentIds: ['s1', 's2', 's3'],
    start: 9 * 60,
    minutes: 20,
    date: '2026-12-03',
    everyWeeks: 1,
    weekdays: ['thu'],
    until: '',
    setting: 'Push-In',
    notes: 'Bring board game and visual schedule',
  };
  const planBlankSetting = {
    id: 'plan-2',
    studentIds: ['s1', 's2'],
    start: 10 * 60,
    minutes: 25,
    date: '2026-12-03',
    everyWeeks: 1,
    weekdays: ['thu'],
    until: '',
    setting: '',
    notes: 'Room 204 push-in note',
  };
  const planZeroMinutes = {
    id: 'plan-3',
    studentIds: ['s1'],
    start: 11 * 60,
    minutes: 0,
    date: '2026-12-10',
    everyWeeks: 0,
    weekdays: [],
    until: '',
    setting: '',
    notes: 'Zero minutes fallback note',
  };
  data.plannedSessions = [planWithExplicit, planBlankSetting, planZeroMinutes];

  // On 2026-12-10: s2 is dismissed on 2026-12-10 (excluded) and s3 enrolls 2026-12-14 (excluded) -> only s1 is effective
  const dec10Plans = schedule.plansOn(data, '2026-12-10', '2026-12-10');
  const eff1 = dec10Plans.find((p) => p.id === 'plan-1');
  const eff2 = dec10Plans.find((p) => p.id === 'plan-2');
  const eff3 = dec10Plans.find((p) => p.id === 'plan-3');
  assert.deepEqual(eff1?.studentIds, ['s1']);
  assert.deepEqual(eff2?.studentIds, ['s1']);
  assert.deepEqual(eff3?.studentIds, ['s1']);

  // Explicit setting & minutes override student's default 30m serviceMinutes, and plan notes never enter clinical notes
  const req1 = lib.plannedOpenRequest(eff1, '2026-12-10');
  assert.deepEqual(req1, { studentIds: ['s1'], date: '2026-12-10', setting: 'Push-In', minutes: 20 });
  const d1 = lib.draftFor(data, req1, undefined);
  assert.equal(d1.date, '2026-12-10');
  assert.equal(d1.setting, 'Push-In');
  assert.equal(d1.minutes, 20);
  assert.equal(d1.groupNotes, '');
  assert.deepEqual(d1.entries.map((e) => e.studentId), ['s1']);
  assert.equal(d1.entries[0].notes, '');

  // Blank plan setting falls back to 'Individual' for 1 effective student (same as Use plan)
  const req2 = lib.plannedOpenRequest(eff2, '2026-12-10');
  assert.deepEqual(req2, { studentIds: ['s1'], date: '2026-12-10', setting: 'Individual', minutes: 25 });
  const d2 = lib.draftFor(data, req2, undefined);
  assert.equal(d2.setting, 'Individual');
  assert.equal(d2.minutes, 25);
  assert.equal(d2.groupNotes, '');
  assert.equal(d2.entries[0].notes, '');

  // Zero/invalid planned minutes falls back to student's serviceMinutes
  const req3 = lib.plannedOpenRequest(eff3, '2026-12-10');
  assert.equal(lib.plannedOpenRequest({ ...eff3, setting: undefined }, '2026-12-10').setting, 'Individual');
  assert.deepEqual(req3, { studentIds: ['s1'], date: '2026-12-10', setting: 'Individual' });
  const d3 = lib.draftFor(data, req3, undefined);
  assert.equal(d3.setting, 'Individual');
  assert.equal(d3.minutes, 30);

  // On 2026-12-03 (before s2's 2026-12-10 dismissal cutoff): both s1 and s2 are effective -> blank setting defaults to 'Group'
  const dec03Plans = schedule.plansOn(data, '2026-12-03', '2026-12-10');
  const eff2Hist = dec03Plans.find((p) => p.id === 'plan-2');
  assert.deepEqual(eff2Hist?.studentIds, ['s1', 's2']);
  const req2Hist = lib.plannedOpenRequest(eff2Hist, '2026-12-03');
  assert.deepEqual(req2Hist, { studentIds: ['s1', 's2'], date: '2026-12-03', setting: 'Group', minutes: 25 });
  const d2Hist = lib.draftFor(data, req2Hist, undefined);
  assert.equal(d2Hist.setting, 'Group');
  assert.equal(d2Hist.minutes, 25);
  assert.deepEqual(d2Hist.entries.map((e) => e.studentId), ['s1', 's2']);
  assert.equal(d2Hist.groupNotes, '');
  assert.ok(d2Hist.entries.every((e) => e.notes === ''));
});

test('planned-row launch preserves an existing matching draft and leaves unscheduled/edit flows unchanged', () => {
  const data = defaults.emptyData();
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 30 };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 25 };
  data.students = [s1, s2];

  const existingDraft = {
    id: 'draft-existing',
    activeIdx: 0,
    draft: {
      groupId: '',
      date: '2026-12-10',
      setting: 'Evaluation',
      minutes: 45,
      groupNotes: 'User group notes',
      originalIds: [],
      entries: [
        { logId: null, billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: 'User clinical note' },
      ],
    },
    skippedGoals: ['s1-g1'],
    skippedObjectives: [],
    removed: [],
  };
  data.sessionDrafts = [existingDraft];

  const savedLog = {
    ...defaults.newSessionLog(),
    id: 'log-1',
    date: '2026-12-09',
    studentId: 's1',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 15,
    notes: 'Existing saved note',
    groupNotes: '',
    groupId: '',
  };
  data.sessionLogs = [savedLog];

  // Planned row for same student + date matches existing draft and preserves its edited setting/minutes/notes exactly
  const plannedReq = lib.plannedOpenRequest(
    { studentIds: ['s1'], setting: 'Push-In', minutes: 20 },
    '2026-12-10',
  );
  const matched = lib.matchingDraft(data, plannedReq);
  assert.equal(matched?.id, 'draft-existing');
  const resumed = lib.draftFor(data, { draftId: matched.id }, matched);
  assert.equal(resumed.setting, 'Evaluation');
  assert.equal(resumed.minutes, 45);
  assert.equal(resumed.groupNotes, 'User group notes');
  assert.equal(resumed.entries[0].notes, 'User clinical note');

  // Normal unscheduled solo keeps blank setting and student's serviceMinutes
  const unscheduledSolo = lib.draftFor(data, { studentIds: ['s1'], date: '2026-12-11' }, undefined);
  assert.equal(unscheduledSolo.setting, '');
  assert.equal(unscheduledSolo.minutes, 30);

  // Normal unscheduled group keeps 'Group' setting and first student's serviceMinutes
  const unscheduledGroup = lib.draftFor(data, { studentIds: ['s2', 's1'], date: '2026-12-11' }, undefined);
  assert.equal(unscheduledGroup.setting, 'Group');
  assert.equal(unscheduledGroup.minutes, 25);

  // Editing an existing saved log keeps its saved fields untouched
  const edited = lib.draftFor(data, { logId: 'log-1' }, undefined);
  assert.equal(edited.date, '2026-12-09');
  assert.equal(edited.setting, 'Individual');
  assert.equal(edited.minutes, 15);
  assert.equal(edited.entries[0].notes, 'Existing saved note');
  assert.deepEqual(edited.originalIds, ['log-1']);
});

test('goals offered are open on the date (both ends included), in goal order', () => {
  const data = defaults.emptyData();
  data.goals = [
    goal('third', 's1', { goal: 'Goal 3' }),
    goal('ends-today', 's1', { goal: 'Goal 2', end: '2026-12-10' }),
    goal('starts-today', 's1', { start: '2026-12-10' }),
    goal('older', 's1', { start: '2026-09-01' }),
    goal('ended', 's1', { end: '2026-12-09' }),
    goal('future', 's1', { start: '2026-12-11' }),
    goal('mastered', 's1', { status: 'Mastered' }),
    goal('discontinued', 's1', { status: 'Discontinued' }),
    goal('other', 's2'),
  ];
  assert.deepEqual(lib.activeGoals(data, 's1', '2026-12-10').map((g) => g.id), ['older', 'starts-today', 'ends-today', 'third']);
});

test('syncing goals keeps anything entered, drops only blank closed rows, and adds missing open goals last', () => {
  const data = defaults.emptyData();
  data.goals = [goal('a', 's1'), goal('b', 's1', { goal: 'Goal 2' }), goal('done', 's1', { status: 'Mastered' })];
  const ids = (rows) => lib.syncGoals(data, rows, 's1', '2026-12-10').map((g) => g.goalId);
  assert.deepEqual(ids([]), ['a', 'b']);
  assert.deepEqual(ids([score('b'), score('done')]), ['b', 'a']);
  for (const entered of [
    { score: '3/4' },
    { level: 'Word' },
    { rating: 'x' },
    { support: 'x' },
    { notes: 'x' },
    { objectives: [{ objectiveId: 'o', score: '', notes: 'x' }] },
  ]) {
    assert.deepEqual(ids([score('done', entered)]), ['done', 'a', 'b'], JSON.stringify(entered));
  }
  // Whitespace is not data, and old rows may have no notes or objectives at all.
  const spaces = { score: ' ', notes: ' ', objectives: [{ objectiveId: 'o', score: ' ', notes: ' ' }] };
  assert.deepEqual(ids([score('done', spaces)]), ['a', 'b']);
  assert.deepEqual(ids([{ goalId: 'done', score: '', level: '', rating: '', support: '' }]), ['a', 'b']);
  // An entered row is passed through, not rebuilt.
  const row = score('a', { score: '7/10' });
  assert.equal(lib.syncGoals(data, [row], 's1', '2026-12-10')[0], row);
});

test('a request matches an unfinished session by saved log, or by the same students, day and attendance', () => {
  const data = defaults.emptyData();
  data.students = [student('s1'), student('s2')];
  data.sessionDrafts = [
    draft('gone', [entry('deleted')]),
    draft('edit', [entry('s1')], { originalIds: ['log-1'] }),
    draft('pair', [entry('s2'), entry('s1')]),
    draft('today', [entry('s1')], { date: dates.todayISO() }),
  ];
  const match = (r) => lib.matchingDraft(data, r)?.id;
  assert.equal(match({ logId: 'log-1' }), 'edit');
  assert.equal(match({ logId: 'log-2', studentIds: ['s1'] }), undefined);
  assert.equal(match({ studentIds: ['s1', 's2'], date: '2026-12-10' }), 'pair');
  assert.equal(match({ studentIds: ['s1', 's2'], date: '2026-12-10', attendance: 'Present' }), 'pair');
  assert.equal(match({ studentIds: ['s1', 's2'], date: '2026-12-10', attendance: 'Makeup' }), undefined);
  assert.equal(match({ studentIds: ['s1', 's2'], date: '2026-12-11' }), undefined);
  assert.equal(match({ studentIds: ['s2'], date: '2026-12-10' }), undefined);
  assert.equal(match({ studentIds: ['s1'] }), 'today');
  assert.equal(match({ studentIds: ['deleted'], date: '2026-12-10' }), undefined);
  assert.equal(match({}), undefined);
});

test('resuming drops deleted students and logs and refreshes goals, without touching the saved draft', () => {
  const data = defaults.emptyData();
  data.students = [student('s1')];
  data.goals = [goal('new', 's1'), goal('done', 's1', { status: 'Mastered' })];
  data.sessionLogs = [{ ...defaults.newSessionLog(), id: 'log-1', studentId: 's1', date: '2026-12-10' }];
  const saved = draft('d', [entry('s1', { logId: 'log-1', goals: [score('done')], notes: 'Kept' }), entry('deleted')], {
    originalIds: ['log-1', 'log-gone'],
  });
  const before = structuredClone(saved);
  const d = lib.draftFor(data, { draftId: 'd' }, saved);
  assert.deepEqual(d.originalIds, ['log-1']);
  assert.deepEqual(d.entries, [entry('s1', { logId: 'log-1', goals: [score('new')], notes: 'Kept' })]);
  assert.deepEqual(saved, before);
});

test('editing one log of a group opens the whole group; a deleted log starts an empty session', () => {
  const data = defaults.emptyData();
  data.students = [student('s1'), student('s2')];
  const log = (id, studentId, x) => ({ ...defaults.newSessionLog(), id, studentId, date: '2026-12-08', setting: 'Group', minutes: 25, ...x });
  data.sessionLogs = [
    log('l1', 's1', { groupId: 'g', groupNotes: 'Shared', billed: true, attendance: 'Present' }),
    log('alone', 's1', { groupId: '' }),
    log('l2', 's2', { groupId: 'g', groupNotes: 'Shared', billed: false, attendance: 'Student Absent', notes: 'Out sick' }),
  ];
  assert.deepEqual(lib.draftFor(data, { logId: 'l2' }, undefined), {
    groupId: 'g',
    date: '2026-12-08',
    setting: 'Group',
    minutes: 25,
    groupNotes: 'Shared',
    originalIds: ['l1', 'l2'],
    entries: [
      entry('s1', { logId: 'l1', billed: true }),
      entry('s2', { logId: 'l2', attendance: 'Student Absent', notes: 'Out sick' }),
    ],
  });
  assert.deepEqual(lib.draftFor(data, { logId: 'alone' }, undefined).originalIds, ['alone']);
  const blank = lib.draftFor(data, { logId: 'deleted' }, undefined);
  assert.deepEqual([blank.date, blank.entries, blank.originalIds, blank.minutes], [dates.todayISO(), [], [], null]);
});

test('a new session carries the requested attendance and ignores unusable minutes', () => {
  const data = defaults.emptyData();
  data.students = [student('s1', { serviceMinutes: 20 })];
  for (const minutes of [0, -5, NaN, null, undefined, '15']) {
    assert.equal(lib.draftFor(data, { studentIds: ['s1'], minutes }, undefined).minutes, 20);
  }
  assert.equal(lib.draftFor(data, { studentIds: ['s1'], attendance: 'Makeup' }, undefined).entries[0].attendance, 'Makeup');
});

test('a new session takes its setting and minutes from a plan only when it is clearly that plan', () => {
  const base = () => {
    const data = defaults.emptyData();
    data.students = [student('s1', { serviceMinutes: 30 }), student('s2', { serviceMinutes: 30 })];
    return data;
  };
  const plan = (id, studentIds, start, x = {}) => ({
    ...defaults.newPlannedSession(), id, studentIds, start, minutes: 20, date: '2026-12-10', everyWeeks: 0, weekdays: [], setting: 'Push-In', ...x,
  });
  const start = (data, studentIds, x = {}) => {
    const d = lib.draftFor(data, { studentIds, date: '2026-12-10', ...x }, undefined);
    return [d.setting, d.minutes];
  };
  const solo = { ...base(), plannedSessions: [plan('p', ['s1'], 540)] };
  const pair = { ...base(), plannedSessions: [plan('p', ['s1', 's2'], 540)] };
  assert.deepEqual(start(solo, ['s1']), ['Push-In', 20]);
  assert.deepEqual(start(pair, ['s2', 's1']), ['Push-In', 20]);
  // Not that plan: another day, other students, a makeup, or values asked for.
  assert.deepEqual(start(solo, ['s1'], { date: '2026-12-11' }), ['', 30]);
  assert.deepEqual(start(solo, ['s1', 's2']), ['Group', 30]);
  assert.deepEqual(start(pair, ['s1']), ['', 30]);
  assert.deepEqual(start(solo, ['s1'], { attendance: 'Makeup' }), ['', 30]);
  assert.deepEqual(start(solo, ['s1'], { setting: 'Evaluation', minutes: 45 }), ['Evaluation', 45]);
  // Uncertain: planned twice that day, or already logged.
  assert.deepEqual(start({ ...solo, plannedSessions: [...solo.plannedSessions, plan('q', ['s1', 's2'], 780)] }, ['s1']), ['', 30]);
  assert.deepEqual(start({ ...solo, sessionLogs: [{ ...defaults.newSessionLog(), id: 'l', studentId: 's1', date: '2026-12-10' }] }, ['s1']), ['', 30]);
  // A resumed session keeps even a blank setting.
  const saved = draft('d', [entry('s1')]);
  assert.equal(lib.draftFor(solo, { draftId: 'd' }, saved).setting, '');
});

test("the last setting offered is the student's latest one-on-one session up to the date", () => {
  const log = (id, studentId, date, setting, groupId = '') => ({ ...defaults.newSessionLog(), id, studentId, date, setting, groupId });
  const data = { sessionLogs: [
    log('1', 's1', '2026-12-01', 'Individual'),
    log('2', 's1', '2026-12-03', 'Push-In'),
    log('3', 's1', '2026-12-04', ''),
    log('4', 's1', '2026-12-07', 'Group', 'g'),
    log('5', 's1', '2026-12-15', 'Evaluation'),
    log('6', 's2', '2026-12-08', 'Individual'),
  ] };
  assert.deepEqual(lib.lastSetting(data, 's1', '2026-12-10'), { setting: 'Push-In', date: '2026-12-03' });
  assert.equal(lib.lastSetting(data, 's1', '2026-11-30'), null);
});
