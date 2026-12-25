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

  // Explicit setting & minutes override student's default 30m serviceMinutes, carry startMinute & plannedOccurrence, and exclude plan notes
  const req1 = lib.plannedOpenRequest(eff1, '2026-12-10');
  assert.deepEqual(req1, {
    studentIds: ['s1'],
    date: '2026-12-10',
    startMinute: 540,
    setting: 'Push-In',
    minutes: 20,
    plannedOccurrence: { planId: 'plan-1', date: '2026-12-10', start: 540 },
  });
  const d1 = lib.draftFor(data, req1, undefined);
  assert.equal(d1.date, '2026-12-10');
  assert.equal(d1.startMinute, 540);
  assert.deepEqual(d1.plannedOccurrence, { planId: 'plan-1', date: '2026-12-10', start: 540 });
  assert.equal(d1.setting, 'Push-In');
  assert.equal(d1.minutes, 20);
  assert.equal(d1.groupNotes, '');
  assert.deepEqual(d1.entries.map((e) => e.studentId), ['s1']);
  assert.equal(d1.entries[0].notes, '');

  // Blank plan setting falls back to 'Individual' for 1 effective student (same as Use plan)
  const req2 = lib.plannedOpenRequest(eff2, '2026-12-10');
  assert.deepEqual(req2, {
    studentIds: ['s1'],
    date: '2026-12-10',
    startMinute: 600,
    setting: 'Individual',
    minutes: 25,
    plannedOccurrence: { planId: 'plan-2', date: '2026-12-10', start: 600 },
  });
  const d2 = lib.draftFor(data, req2, undefined);
  assert.equal(d2.startMinute, 600);
  assert.deepEqual(d2.plannedOccurrence, { planId: 'plan-2', date: '2026-12-10', start: 600 });
  assert.equal(d2.setting, 'Individual');
  assert.equal(d2.minutes, 25);
  assert.equal(d2.groupNotes, '');
  assert.equal(d2.entries[0].notes, '');

  // Zero/invalid planned minutes falls back to student's serviceMinutes
  const req3 = lib.plannedOpenRequest(eff3, '2026-12-10');
  assert.equal(lib.plannedOpenRequest({ ...eff3, setting: undefined }, '2026-12-10').setting, 'Individual');
  assert.deepEqual(req3, {
    studentIds: ['s1'],
    date: '2026-12-10',
    startMinute: 660,
    setting: 'Individual',
    plannedOccurrence: { planId: 'plan-3', date: '2026-12-10', start: 660 },
  });
  const d3 = lib.draftFor(data, req3, undefined);
  assert.equal(d3.startMinute, 660);
  assert.deepEqual(d3.plannedOccurrence, { planId: 'plan-3', date: '2026-12-10', start: 660 });
  assert.equal(d3.setting, 'Individual');
  assert.equal(d3.minutes, 30);

  // On 2026-12-03 (before s2's 2026-12-10 dismissal cutoff): both s1 and s2 are effective -> blank setting defaults to 'Group'
  const dec03Plans = schedule.plansOn(data, '2026-12-03', '2026-12-10');
  const eff2Hist = dec03Plans.find((p) => p.id === 'plan-2');
  assert.deepEqual(eff2Hist?.studentIds, ['s1', 's2']);
  const req2Hist = lib.plannedOpenRequest(eff2Hist, '2026-12-03');
  assert.deepEqual(req2Hist, {
    studentIds: ['s1', 's2'],
    date: '2026-12-03',
    startMinute: 600,
    setting: 'Group',
    minutes: 25,
    plannedOccurrence: { planId: 'plan-2', date: '2026-12-03', start: 600 },
  });
  const d2Hist = lib.draftFor(data, req2Hist, undefined);
  assert.equal(d2Hist.setting, 'Group');
  assert.equal(d2Hist.minutes, 25);
  assert.deepEqual(d2Hist.entries.map((e) => e.studentId), ['s1', 's2']);
  assert.equal(d2Hist.groupNotes, '');
  assert.ok(d2Hist.entries.every((e) => e.notes === ''));
});

test('unscheduled and edit flows keep default or saved fields unchanged', () => {
  const data = defaults.emptyData();
  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 30 };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd', dateAdded: '2026-08-17', serviceMinutes: 25 };
  data.students = [s1, s2];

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

test('normalizeData preserves valid startMinute and plannedOccurrence, strips malformed ones, and leaves legacy logs timeless', () => {
  const legacyLog = { ...defaults.newSessionLog(), id: 'legacy-1', studentId: 's1', date: '2026-12-10' };
  const validLog = {
    ...defaults.newSessionLog(),
    id: 'timed-1',
    studentId: 's1',
    date: '2026-12-11',
    startMinute: 555,
    plannedOccurrence: { planId: 'plan-1', date: '2026-12-10', start: 540 },
  };
  const badLog = {
    ...defaults.newSessionLog(),
    id: 'bad-1',
    studentId: 's1',
    date: '2026-12-10',
    startMinute: 1500,
    plannedOccurrence: { planId: '   ', date: 'not-a-date', start: -5 },
  };
  const raw = {
    sessionLogs: [legacyLog, validLog, badLog],
    sessionDrafts: [
      draft('d-valid', [entry('s1')], { startMinute: 615, plannedOccurrence: { planId: 'plan-1', date: '2026-12-10', start: 600 } }),
      draft('d-bad', [entry('s1')], { startMinute: Number.NaN, plannedOccurrence: { planId: 'plan-1', date: '2026-99-99' } }),
    ],
  };

  assert.equal(defaults.needsMigration(raw), false);
  const norm = defaults.normalizeData(raw);
  assert.equal('startMinute' in norm.sessionLogs[0], false);
  assert.equal('plannedOccurrence' in norm.sessionLogs[0], false);
  assert.equal(norm.sessionLogs[1].startMinute, 555);
  assert.deepEqual(norm.sessionLogs[1].plannedOccurrence, { planId: 'plan-1', date: '2026-12-10', start: 540 });
  assert.equal('startMinute' in norm.sessionLogs[2], false);
  assert.equal('plannedOccurrence' in norm.sessionLogs[2], false);
  assert.equal(norm.sessionDrafts[0].draft.startMinute, 615);
  assert.deepEqual(norm.sessionDrafts[0].draft.plannedOccurrence, { planId: 'plan-1', date: '2026-12-10', start: 600 });
  assert.equal('startMinute' in norm.sessionDrafts[1].draft, false);
  assert.equal('plannedOccurrence' in norm.sessionDrafts[1].draft, false);
});

test('two same-day plans for same student/time and same-day makeups never conflate drafts or completion', () => {
  const data = defaults.emptyData();
  data.students = [student('s1', { serviceMinutes: 30 }), student('s2', { serviceMinutes: 30 })];
  const planA = {
    ...defaults.newPlannedSession(),
    id: 'plan-a',
    studentIds: ['s1'],
    start: 540,
    minutes: 20,
    date: '2026-12-10',
    everyWeeks: 0,
    setting: 'Individual',
  };
  const planB = {
    ...defaults.newPlannedSession(),
    id: 'plan-b',
    studentIds: ['s1'],
    start: 540,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
    setting: 'Push-In',
  };
  data.plannedSessions = [planA, planB];

  // Explicit draft for planA must not match planB, ad-hoc, or same-day makeup requests
  const draftA = draft('draft-a', [entry('s1', { notes: 'Plan A notes' })], {
    startMinute: 540,
    plannedOccurrence: { planId: 'plan-a', date: '2026-12-10', start: 540 },
  });
  const makeupDraft = draft('draft-makeup', [entry('s1', { attendance: 'Makeup', notes: 'Makeup notes' })]);
  data.sessionDrafts = [draftA, makeupDraft];

  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planA, '2026-12-10'))?.id, 'draft-a');
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planB, '2026-12-10')), undefined);
  assert.equal(lib.matchingDraft(data, { studentIds: ['s1'], date: '2026-12-10', attendance: 'Makeup' })?.id, 'draft-makeup');
  assert.equal(lib.matchingDraft(data, { studentIds: ['s1'], date: '2026-12-10' }), undefined);

  // Ambiguous legacy draft (no plannedOccurrence) when two same-day plans exist must NOT be stolen by either plan
  data.sessionDrafts = [draft('legacy-ambiguous', [entry('s1')])];
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planA, '2026-12-10')), undefined);
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planB, '2026-12-10')), undefined);

  // Completion: logging planA explicitly marks only planA complete, never planB; a same-day makeup marks neither complete
  data.sessionLogs = [
    { ...defaults.newSessionLog(), id: 'log-makeup', studentId: 's1', date: '2026-12-10', attendance: 'Makeup' },
  ];
  assert.equal(lib.isPlannedOccurrenceLogged(data, planA, '2026-12-10', [planA, planB]), false);
  assert.equal(lib.isPlannedOccurrenceLogged(data, planB, '2026-12-10', [planA, planB]), false);

  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'log-a',
    studentId: 's1',
    date: '2026-12-10',
    attendance: 'Present',
    startMinute: 540,
    plannedOccurrence: { planId: 'plan-a', date: '2026-12-10', start: 540 },
  });
  assert.equal(lib.isPlannedOccurrenceLogged(data, planA, '2026-12-10', [planA, planB]), true);
  assert.equal(lib.isPlannedOccurrenceLogged(data, planB, '2026-12-10', [planA, planB]), false);
});

test('safe legacy draft resume works when unambiguous and rejects makeup or conflicting-time drafts', () => {
  const data = defaults.emptyData();
  data.students = [student('s1', { serviceMinutes: 30 })];
  const planA = {
    ...defaults.newPlannedSession(),
    id: 'plan-a',
    studentIds: ['s1'],
    start: 540,
    minutes: 20,
    date: '2026-12-10',
    everyWeeks: 0,
    setting: 'Push-In',
  };
  data.plannedSessions = [planA];

  // Unambiguous legacy draft resumes when launching the single plan on that day
  data.sessionDrafts = [draft('legacy-ok', [entry('s1', { notes: 'Saved earlier' })])];
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planA, '2026-12-10'))?.id, 'legacy-ok');

  // Same-day makeup draft is never resumed by a planned launch
  data.sessionDrafts = [draft('makeup', [entry('s1', { attendance: 'Makeup' })])];
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planA, '2026-12-10')), undefined);

  // Conflicting startMinute on an unlinked draft is never resumed by a different-time plan
  data.sessionDrafts = [draft('other-time', [entry('s1')], { startMinute: 840 })];
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(planA, '2026-12-10')), undefined);
});

test('date edits keep plannedOccurrence anchored to its original date and never mark another occurrence complete', () => {
  const data = defaults.emptyData();
  data.students = [student('s1', { serviceMinutes: 30 })];
  const repeating = {
    ...defaults.newPlannedSession(),
    id: 'plan-rep',
    studentIds: ['s1'],
    start: 540,
    minutes: 20,
    date: '2026-12-07',
    everyWeeks: 1,
    weekdays: ['thu', 'fri'],
    setting: 'Individual',
  };
  data.plannedSessions = [repeating];

  // Logged on actual service date Friday 12/11 for Thursday 12/10's planned occurrence
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'log-moved',
      studentId: 's1',
      date: '2026-12-11',
      attendance: 'Present',
      startMinute: 570,
      plannedOccurrence: { planId: 'plan-rep', date: '2026-12-10', start: 540 },
    },
  ];
  assert.equal(lib.isPlannedOccurrenceLogged(data, repeating, '2026-12-10', [repeating]), true);
  assert.equal(lib.isPlannedOccurrenceLogged(data, repeating, '2026-12-11', [repeating]), false);

  // Editing that saved log restores both edited startMinute and original plannedOccurrence
  const edited = lib.draftFor(data, { logId: 'log-moved' }, undefined);
  assert.equal(edited.date, '2026-12-11');
  assert.equal(edited.startMinute, 570);
  assert.deepEqual(edited.plannedOccurrence, { planId: 'plan-rep', date: '2026-12-10', start: 540 });

  // Ad-hoc session never invents startMinute or plannedOccurrence even when planFor supplies heuristic defaults
  const adhoc = lib.draftFor(data, { studentIds: ['s1'], date: '2026-12-11' }, undefined);
  assert.equal(adhoc.setting, 'Individual');
  assert.equal(adhoc.minutes, 20);
  assert.equal('startMinute' in adhoc, false);
  assert.equal('plannedOccurrence' in adhoc, false);
});

test('R20-01: partial group draft resume only matches when the draft includes a requested student', () => {
  const data = defaults.emptyData();
  data.students = [
    student('s1', { serviceMinutes: 30 }),
    student('s2', { serviceMinutes: 30 }),
    student('s3', { serviceMinutes: 30 }),
  ];
  const groupPlan = {
    ...defaults.newPlannedSession(),
    id: 'plan-grp',
    studentIds: ['s1', 's2', 's3'],
    start: 600,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
    setting: 'Group',
  };
  data.plannedSessions = [groupPlan];

  const draftA = draft('draft-a', [entry('s1', { notes: 's1 work' })], {
    startMinute: 600,
    plannedOccurrence: { planId: 'plan-grp', date: '2026-12-10', start: 600 },
  });
  data.sessionDrafts = [draftA];

  // "Log remaining" for s2 must NOT reopen s1's draft
  const logRemainingB = lib.plannedOpenRequest(groupPlan, '2026-12-10', {
    studentIds: ['s2'],
  });
  assert.equal(lib.matchingDraft(data, logRemainingB), undefined);

  // Opening the full plan or a subset including s1 still resumes s1's draft
  assert.equal(lib.matchingDraft(data, lib.plannedOpenRequest(groupPlan, '2026-12-10'))?.id, 'draft-a');
  assert.equal(
    lib.matchingDraft(data, lib.plannedOpenRequest(groupPlan, '2026-12-10', { studentIds: ['s1'] }))?.id,
    'draft-a',
  );
  // Request without studentIds still matches by plannedOccurrence
  assert.equal(
    lib.matchingDraft(data, { plannedOccurrence: { planId: 'plan-grp', date: '2026-12-10', start: 600 } })?.id,
    'draft-a',
  );

  // With two partial drafts (s1 and s2), requesting s2 matches draft-b and requesting s3 returns undefined
  const draftB = draft('draft-b', [entry('s2', { notes: 's2 work' })], {
    startMinute: 600,
    plannedOccurrence: { planId: 'plan-grp', date: '2026-12-10', start: 600 },
  });
  data.sessionDrafts = [draftA, draftB];
  assert.equal(lib.matchingDraft(data, logRemainingB)?.id, 'draft-b');
  assert.equal(
    lib.matchingDraft(
      data,
      lib.plannedOpenRequest(groupPlan, '2026-12-10', { studentIds: ['s3'] }),
    ),
    undefined,
  );
});

test('R20-02: lastSetting breaks same-day ties deterministically by startMinute then log order, not random id', () => {
  const log = (id, setting, extra = {}) => ({
    ...defaults.newSessionLog(),
    id,
    studentId: 's1',
    date: '2026-12-10',
    setting,
    groupId: '',
    ...extra,
  });

  // Later startMinute wins even when its UUID sorts lower and regardless of array order
  const early = log('zzz-early', 'Push-In', { startMinute: 540 });
  const late = log('aaa-late', 'Individual', { startMinute: 780 });
  assert.deepEqual(lib.lastSetting({ sessionLogs: [early, late] }, 's1', '2026-12-10'), {
    setting: 'Individual',
    date: '2026-12-10',
  });
  assert.deepEqual(lib.lastSetting({ sessionLogs: [late, early] }, 's1', '2026-12-10'), {
    setting: 'Individual',
    date: '2026-12-10',
  });

  // Equal startMinute or both untimed: later position in sessionLogs wins regardless of id
  const firstUntimed = log('zzz-first', 'Push-In');
  const secondUntimed = log('aaa-second', 'Evaluation');
  assert.deepEqual(lib.lastSetting({ sessionLogs: [firstUntimed, secondUntimed] }, 's1', '2026-12-10'), {
    setting: 'Evaluation',
    date: '2026-12-10',
  });

  const firstSameTime = log('zzz-9am-1', 'Push-In', { startMinute: 540 });
  const secondSameTime = log('aaa-9am-2', 'Individual', { startMinute: 540 });
  assert.deepEqual(lib.lastSetting({ sessionLogs: [firstSameTime, secondSameTime] }, 's1', '2026-12-10'), {
    setting: 'Individual',
    date: '2026-12-10',
  });

  // Timed same-day session beats untimed session deterministically in either order
  assert.deepEqual(lib.lastSetting({ sessionLogs: [early, secondUntimed] }, 's1', '2026-12-10'), {
    setting: 'Push-In',
    date: '2026-12-10',
  });
  assert.deepEqual(lib.lastSetting({ sessionLogs: [secondUntimed, early] }, 's1', '2026-12-10'), {
    setting: 'Push-In',
    date: '2026-12-10',
  });
});
