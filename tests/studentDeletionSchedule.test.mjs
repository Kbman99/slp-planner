// Student deletion cleanup (availability, planned sessions, drafts, undo) and dangling-ID robustness in scheduling.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server, defaults, people, schedule, undo;
before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
  });
  const load = (f) => server.ssrLoadModule(`/src/lib/${f}.ts`);
  [defaults, people, schedule, undo] = await Promise.all([
    load('defaults'),
    load('people'),
    load('schedule'),
    load('undo'),
  ]);
});
after(() => server.close());

const ALL_COLLECTIONS = [
  'students',
  'iepMeetings',
  'caseloadEvals',
  'initialEvals',
  'dismissals',
  'caregiverContacts',
  'staff',
  'staffContacts',
  'goals',
  'sessionLogs',
  'ageCalc',
  'availabilityCategories',
  'availability',
  'plannedSessions',
  'sessionDrafts',
];

const paint = (row, from, to, value) => {
  for (let i = schedule.slotOf(from); i < schedule.slotOf(to); i++) row.slots[i] = value;
};

function makeFixture() {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 12 * 60 };
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };

  const s1 = { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd' };
  const s10 = { ...defaults.newStudent(), id: 's10', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd' };
  const s2 = { ...defaults.newStudent(), id: 's2', firstName: 'Aria', lastName: 'Patel', grade: '4th' };
  d.students = [s1, s10, s2];

  const g3 = d.availability.find((r) => r.kind === 'grade' && r.grade === '3rd');
  paint(g3, 8 * 60, 8 * 60 + 30, 'essential');

  d.availability.push(
    { id: 'av-s1', kind: 'student', grade: '', studentId: 's1', slots: schedule.blankSlots(), days: {} },
    { id: 'av-s10', kind: 'student', grade: '', studentId: 's10', slots: schedule.blankSlots(), days: {} },
    { id: 'av-unmatched', kind: 'student', grade: '', studentId: '', studentName: 'Legacy Import', slots: schedule.blankSlots(), days: {} },
  );

  d.sessionLogs = [
    { id: 'log-s1', billed: false, date: '2026-12-07', studentId: 's1', attendance: 'Present', setting: 'Group', minutes: 30, goals: [], notes: '', groupNotes: 'shared', groupId: 'grp-1' },
    { id: 'log-s10', billed: false, date: '2026-12-07', studentId: 's10', attendance: 'Present', setting: 'Group', minutes: 30, goals: [], notes: '', groupNotes: 'shared', groupId: 'grp-1' },
  ];

  d.goals = [
    { ...defaults.newGoal(), id: 'g-s1', studentId: 's1' },
    { ...defaults.newGoal(), id: 'g-s10', studentId: 's10' },
  ];
  d.iepMeetings = [
    { ...defaults.newIepMeeting(), id: 'm-s1', person: 's1', date: '2026-12-10' },
    { ...defaults.newIepMeeting(), id: 'm-s10', person: 's10', date: '2026-12-11' },
  ];
  d.caseloadEvals = [
    { ...defaults.newCaseloadEval(), id: 'ce-s1', studentId: 's1' },
    { ...defaults.newCaseloadEval(), id: 'ce-s10', studentId: 's10' },
  ];
  d.caregiverContacts = [
    { id: 'cc-s1', date: '2026-12-07', person: 's1', contactType: 'Phone', notes: '' },
    { id: 'cc-s10', date: '2026-12-07', person: 's10', contactType: 'Email', notes: '' },
  ];
  d.dismissals = [
    { id: 'dis-s1', studentId: 's1', date: '2026-12-09', reason: 'Moved / Withdrew', notes: '' },
    { id: 'dis-s2', studentId: 's2', date: '2026-12-09', reason: 'Dismissed from Speech', notes: '' },
  ];
  d.initialEvals = [
    { ...defaults.newInitialEval(), id: 'ie-1', addedStudentId: 's1' },
    { ...defaults.newInitialEval(), id: 'ie-2', addedStudentId: 's10' },
  ];
  d.progressReports = {
    s1: { q1: { written: true, sent: true, notes: '' } },
    s10: { q1: { written: true, sent: false, notes: '' } },
  };

  d.plannedSessions = [
    { ...defaults.newPlannedSession(), id: 'p-solo', studentIds: ['s1'], start: 9 * 60, minutes: 30, date: '2026-12-07', everyWeeks: 1, weekdays: ['mon'] },
    { ...defaults.newPlannedSession(), id: 'p-group', studentIds: ['s1', 's10'], start: 10 * 60, minutes: 30, date: '2026-12-07', everyWeeks: 1, weekdays: ['mon'], setting: 'Group' },
    { ...defaults.newPlannedSession(), id: 'p-other', studentIds: ['s2'], start: 11 * 60, minutes: 30, date: '2026-12-07', everyWeeks: 1, weekdays: ['mon'] },
  ];

  const entry = (studentId, logId = null) => ({
    logId,
    billed: false,
    studentId,
    attendance: 'Present',
    goals: [],
    notes: `note-${studentId}`,
  });

  d.sessionDrafts = [
    {
      id: 'draft-solo',
      activeIdx: 0,
      draft: {
        groupId: '',
        date: '2026-12-07',
        setting: 'Individual',
        minutes: 30,
        groupNotes: '',
        entries: [entry('s1')],
        originalIds: [],
      },
      skippedGoals: ['s1-g-s1'],
      skippedObjectives: ['s1-g-s1-o1'],
      removed: [],
    },
    {
      id: 'draft-group',
      activeIdx: 1, // currently focused on s10
      draft: {
        groupId: 'grp-1',
        date: '2026-12-07',
        setting: 'Group',
        minutes: 30,
        groupNotes: 'group note',
        entries: [entry('s1', 'log-s1'), entry('s10', 'log-s10')],
        originalIds: ['log-s1', 'log-s10'],
      },
      skippedGoals: ['s1-g-s1', 's10-g-s10'],
      skippedObjectives: ['s1-g-s1-o1', 's10-g-s10-o1'],
      removed: [
        { entry: entry('s1'), index: 0, name: 'Maya Lopez' },
        { entry: entry('s2'), index: 2, name: 'Aria Patel' },
      ],
    },
    {
      id: 'draft-other',
      activeIdx: 0,
      draft: {
        groupId: '',
        date: '2026-12-08',
        setting: 'Individual',
        minutes: 20,
        groupNotes: '',
        entries: [entry('s2')],
        originalIds: [],
      },
      skippedGoals: [],
      skippedObjectives: [],
      removed: [],
    },
  ];

  return d;
}

test('deleteStudentData removes target student references while preserving unrelated records, group members, and reference equality', () => {
  const before = makeFixture();
  const after = people.deleteStudentData(before, 's1');

  // Target student & direct records removed; unrelated records preserved
  assert.deepEqual(after.students.map((s) => s.id), ['s10', 's2']);
  assert.deepEqual(after.sessionLogs.map((l) => l.id), ['log-s10']);
  assert.deepEqual(after.goals.map((g) => g.id), ['g-s10']);
  assert.deepEqual(after.iepMeetings.map((m) => m.id), ['m-s10']);
  assert.deepEqual(after.caseloadEvals.map((e) => e.id), ['ce-s10']);
  assert.deepEqual(after.caregiverContacts.map((c) => c.id), ['cc-s10']);
  assert.deepEqual(after.dismissals.map((x) => x.id), ['dis-s2']);
  assert.equal(after.initialEvals[0].addedStudentId, '');
  assert.equal(after.initialEvals[1], before.initialEvals[1]);
  assert.equal('s1' in after.progressReports, false);
  assert.equal(after.progressReports.s10, before.progressReports.s10);

  // Availability: s1 removed; grade rows, s10, and unmatched import row kept at exact references
  assert.equal(after.availability.some((r) => r.id === 'av-s1'), false);
  assert.equal(after.availability.find((r) => r.id === 'av-s10'), before.availability.find((r) => r.id === 'av-s10'));
  assert.equal(
    after.availability.find((r) => r.id === 'av-unmatched'),
    before.availability.find((r) => r.id === 'av-unmatched'),
  );

  // Planned sessions: solo removed, group trimmed to s10, unrelated kept by reference
  assert.deepEqual(after.plannedSessions.map((p) => [p.id, p.studentIds]), [
    ['p-group', ['s10']],
    ['p-other', ['s2']],
  ]);
  assert.equal(after.plannedSessions[1], before.plannedSessions[2]);

  // Session drafts: solo removed, group updated cleanly, unrelated kept by reference
  assert.deepEqual(after.sessionDrafts.map((x) => x.id), ['draft-group', 'draft-other']);
  const grp = after.sessionDrafts[0];
  assert.deepEqual(grp.draft.entries.map((e) => e.studentId), ['s10']);
  assert.equal(grp.activeIdx, 0); // shifted from 1 -> 0 since entry 0 was removed
  assert.deepEqual(grp.draft.originalIds, ['log-s10']);
  assert.deepEqual(grp.skippedGoals, ['s10-g-s10']); // s1- prefix didn't strip s10-
  assert.deepEqual(grp.skippedObjectives, ['s10-g-s10-o1']);
  assert.deepEqual(grp.removed.map((r) => r.entry.studentId), ['s2']);
  assert.equal(after.sessionDrafts[1], before.sessionDrafts[2]);

  // Input fixture was not mutated
  assert.deepEqual(before.plannedSessions[1].studentIds, ['s1', 's10']);
  assert.equal(before.sessionDrafts.length, 3);
});

test('applyUndo cleanly reverses deleteStudentData for availability, planned sessions, and drafts without clobbering unrelated edits', () => {
  const before = makeFixture();
  const after = people.deleteStudentData(before, 's1');

  // Simulate an unrelated edit happening after the deletion
  const editedOtherPlan = { ...after.plannedSessions[1], notes: 'updated later' };
  const current = {
    ...after,
    plannedSessions: [after.plannedSessions[0], editedOtherPlan],
  };

  const undone = undo.applyUndo(current, before, after, ALL_COLLECTIONS);

  assert.deepEqual(undone.students.map((s) => s.id), ['s1', 's10', 's2']);
  assert.equal(undone.availability.some((r) => r.id === 'av-s1'), true);
  assert.deepEqual(undone.plannedSessions.map((p) => [p.id, p.studentIds]), [
    ['p-solo', ['s1']],
    ['p-group', ['s1', 's10']],
    ['p-other', ['s2']],
  ]);
  // Unrelated edit after deletion stays intact
  assert.equal(undone.plannedSessions[2].notes, 'updated later');
  // Drafts restored completely
  assert.deepEqual(undone.sessionDrafts.map((x) => x.id), ['draft-solo', 'draft-group', 'draft-other']);
  assert.deepEqual(undone.sessionDrafts[1].draft.entries.map((e) => e.studentId), ['s1', 's10']);
  assert.equal(undone.sessionDrafts[1].activeIdx, 1);
  assert.deepEqual(undone.sessionDrafts[1].draft.originalIds, ['log-s1', 'log-s10']);
});

test('dated scheduling ignores dangling IDs without mutating stored plans', () => {
  const d = makeFixture();
  d.students[1] = { ...d.students[1], enrolledDate: '2026-12-14' }; // s10 enrolls later
  d.students[2] = { ...d.students[2], dismissed: true }; // s2 dismissed (behavior preserved)

  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-dangling-only',
      studentIds: ['ghost-1'],
      start: 8 * 60 + 30,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-empty',
      studentIds: [],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-mixed',
      studentIds: ['ghost-1', 's1', 's10'],
      start: 9 * 60 + 30,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-dismissed',
      studentIds: ['s2'],
      start: 10 * 60 + 30,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon'],
    },
  ];

  // plansOn drops dangling-only & empty plans, trims ghost-1 & unenrolled s10 from mixed,
  // and keeps s2's plan before their 2026-12-09 dismissal date
  const onDec7 = schedule.plansOn(d, '2026-12-07', '2026-12-10');
  assert.deepEqual(
    onDec7.map((p) => [p.id, p.studentIds]),
    [
      ['p-mixed', ['s1']],
      ['p-dismissed', ['s2']],
    ],
  );
  // Once s10 enrolls on 12/14, s10 joins p-mixed; ghost-1 stays excluded and s2 is suppressed after 12/9 dismissal
  const onDec14 = schedule.plansOn(d, '2026-12-14', '2026-12-10');
  assert.deepEqual(
    onDec14.map((p) => [p.id, p.studentIds]),
    [
      ['p-mixed', ['s1', 's10']],
    ],
  );

  // Stored records are never deleted or mutated automatically
  assert.equal(d.plannedSessions.length, 4);
  assert.deepEqual(d.plannedSessions[0].studentIds, ['ghost-1']);
  assert.deepEqual(d.plannedSessions[2].studentIds, ['ghost-1', 's1', 's10']);

  // Overlapping with p-dangling-only (8:30–9:00) causes no conflict.
  const probeAtDangling = {
    ...defaults.newPlannedSession(),
    id: 'probe-1',
    studentIds: ['s1'],
    start: 8 * 60 + 30,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
  };
  assert.deepEqual(schedule.planConflicts(d, probeAtDangling, 'mon', '2026-12-07'), []);

  // suggestSessionStarts does NOT treat p-dangling-only (8:30) or p-empty (9:00) as booked clinician time
  const suggested = schedule.suggestSessionStarts(d, probeAtDangling, { limit: 2 });
  assert.equal(suggested.suggestions[0].date, '2026-12-07');
  assert.equal(suggested.suggestions[0].start, 8 * 60 + 30);

  // Overlapping with p-mixed (9:30–10:00) for another student still reports clinician booked, without "Unknown student"
  const probeAtMixed = {
    ...defaults.newPlannedSession(),
    id: 'probe-2',
    studentIds: ['s2'],
    start: 9 * 60 + 30,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
  };
  const mixedConflicts = schedule.planConflicts(d, probeAtMixed, 'mon', '2026-12-07', '2026-12-10');
  assert.equal(mixedConflicts.length, 1);
  assert.equal(mixedConflicts[0].clinician, true);
  const lines = schedule.conflictLines(d, mixedConflicts);
  assert.doesNotMatch(lines[0], /Unknown student/);
  assert.match(lines[0], /Clinician booked \(Maya L\.\): 9:30–10:00/);
});

test('dismissed student scheduling boundary: dated, undated, reactivated, and one-off preservation', () => {
  const d = makeFixture();
  d.settings.tracker.noSchoolDays = ['2026-12-11'];

  // s1 is reactivated (dismissed: false) despite having a stale dismissal record (dis-s1 on 2026-12-09)
  // s2 is dismissed with multiple records: older valid, invalid rollover, and most-recent valid (2026-12-09)
  d.students[2] = { ...d.students[2], dismissed: true };
  d.dismissals.push(
    { id: 'dis-s2-old', studentId: 's2', date: '2026-11-01', reason: 'Other', notes: '' },
    { id: 'dis-s2-bad', studentId: 's2', date: '2026-02-30', reason: 'Other', notes: '' },
  );
  // s10 is dismissed with NO valid dated dismissal record
  d.students[1] = { ...d.students[1], dismissed: true };
  d.dismissals.push({ id: 'dis-s10-blank', studentId: 's10', date: '', reason: 'Other', notes: '' });

  d.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-s2-recurring',
      studentIds: ['s2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon', 'tue', 'wed', 'thu'],
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-group-mixed',
      studentIds: ['s1', 's2', 's10'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 1,
      weekdays: ['mon', 'tue', 'wed', 'thu'],
      setting: 'Group',
    },
    {
      ...defaults.newPlannedSession(),
      id: 'p-s1-closure-oneoff',
      studentIds: ['s1'],
      start: 11 * 60,
      minutes: 30,
      date: '2026-12-11', // closed school day
      everyWeeks: 0,
    },
  ];

  const asOf = '2026-12-10';
  assert.equal(schedule.dismissalCutoff(d, d.students[0], asOf), ''); // s1 reactivated -> ignores dis-s1
  assert.equal(schedule.dismissalCutoff(d, d.students[2], asOf), '2026-12-09'); // s2 -> latest valid date
  assert.equal(schedule.dismissalCutoff(d, d.students[1], asOf), '2026-12-10'); // s10 -> undated fallback to asOf

  // 2026-12-08 (before s2's 12/9 dismissal and before s10's 12/10 asOf): all three participate
  assert.deepEqual(
    schedule.plansOn(d, '2026-12-08', asOf).map((p) => [p.id, p.studentIds]),
    [
      ['p-s2-recurring', ['s2']],
      ['p-group-mixed', ['s1', 's2', 's10']],
    ],
  );

  // 2026-12-09 (on s2's dismissal date, before s10's 12/10 asOf): s2 suppressed, s10 still preserved
  assert.deepEqual(
    schedule.plansOn(d, '2026-12-09', asOf).map((p) => [p.id, p.studentIds]),
    [
      ['p-group-mixed', ['s1', 's10']],
    ],
  );

  // 2026-12-10 (on asOf): both s2 and undated s10 suppressed; reactivated s1 stays active
  assert.deepEqual(
    schedule.plansOn(d, '2026-12-10', asOf).map((p) => [p.id, p.studentIds]),
    [
      ['p-group-mixed', ['s1']],
    ],
  );

  // One-off on a closed school day is still preserved for reactivated s1
  assert.deepEqual(
    schedule.plansOn(d, '2026-12-11', asOf).map((p) => [p.id, p.studentIds]),
    [
      ['p-s1-closure-oneoff', ['s1']],
    ],
  );

  // Orphaned p-s2-recurring at 9:00 does NOT reserve clinician time on/after 12/9
  const probeAt9 = {
    ...defaults.newPlannedSession(),
    id: 'probe-9',
    studentIds: ['s1'],
    start: 9 * 60,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
  };
  assert.deepEqual(schedule.planConflicts(d, probeAt9, 'thu', '2026-12-10', asOf), []);

  // Stored plans and session logs remain untouched
  assert.deepEqual(d.plannedSessions[0].studentIds, ['s2']);
  assert.deepEqual(d.plannedSessions[1].studentIds, ['s1', 's2', 's10']);
  assert.equal(d.sessionLogs.length, 2);
});
