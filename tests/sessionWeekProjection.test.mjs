import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let defaults;
let projection;
let peek;

before(async () => {
  loader = await createTestLoader();
  peek = await loader.load('/src/lib/sessionPeek.ts');
  [defaults, projection] = await Promise.all([
    loader.load('/src/lib/defaults.ts'),
    loader.load('/src/lib/sessionWeekProjection.ts'),
  ]);
});

after(async () => {
  await loader?.close();
});

function makeData() {
  const data = defaults.emptyData();
  data.settings.tracker.firstMonday = '2026-08-17';
  data.settings.tracker.lastDay = '2027-05-28';
  data.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };

  const mkStudent = (id, firstName, lastName, over = {}) => ({
    ...defaults.newStudent(),
    id,
    firstName,
    lastName,
    grade: '3rd',
    perPeriod: 'Weekly',
    sessionsPerPeriod: 2,
    serviceMinutes: 30,
    ...over,
  });

  data.students = [
    mkStudent('s1', 'Maya', 'Lopez', { grade: '3rd' }),
    mkStudent('s2', 'Maya', 'Lin', { grade: '4th' }), // Same first name + initial -> disambiguation test
    mkStudent('s3', 'Theo', 'Nguyen'),
    mkStudent('s4', 'Elena', 'Cruz'),
    mkStudent('s-dismissed', 'Owen', 'Brooks', { dismissed: true }),
  ];
  data.dismissals = [
    { id: 'dis-1', studentId: 's-dismissed', date: '2026-12-01', reason: 'Dismissed from Speech', notes: '' },
  ];
  data.initialEvals = [
    {
      ...defaults.newInitialEval(),
      id: 'ie-promoted',
      firstName: 'Elena',
      lastName: 'Cruz',
      addedStudentId: 's4',
    },
  ];
  return data;
}

test('projectSessionWeek: exact plannedOccurrence preserves actual logged date/start and planned time label when different', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-09'; // Wednesday

  const planSameSlot = {
    ...defaults.newPlannedSession(),
    id: 'p-same',
    studentIds: ['s1'],
    start: 9 * 60,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
    setting: 'Individual',
  };
  const planMovedTime = {
    ...defaults.newPlannedSession(),
    id: 'p-moved-time',
    studentIds: ['s2'],
    start: 10 * 60,
    minutes: 30,
    date: '2026-12-08',
    everyWeeks: 0,
    setting: 'Individual',
  };
  const planMovedDate = {
    ...defaults.newPlannedSession(),
    id: 'p-moved-date',
    studentIds: ['s3'],
    start: 11 * 60,
    minutes: 30,
    date: '2026-12-07',
    everyWeeks: 0,
    setting: 'Individual',
  };
  const planPastUnlogged = {
    ...defaults.newPlannedSession(),
    id: 'p-past-unlogged',
    studentIds: ['s4'],
    start: 13 * 60,
    minutes: 30,
    date: '2026-12-08',
    everyWeeks: 0,
    setting: 'Individual',
  };
  const planFuture = {
    ...defaults.newPlannedSession(),
    id: 'p-future',
    studentIds: ['s1'],
    start: 14 * 60,
    minutes: 30,
    date: '2026-12-10',
    everyWeeks: 0,
    setting: 'Individual',
  };
  data.plannedSessions = [planSameSlot, planMovedTime, planMovedDate, planPastUnlogged, planFuture];

  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-same',
      date: '2026-12-07',
      startMinute: 9 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      notes: 'PRIVATE clinical note must not leak',
      plannedOccurrence: { planId: 'p-same', date: '2026-12-07', start: 9 * 60 },
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-moved-time',
      date: '2026-12-08',
      startMinute: 10 * 60 + 20, // Actual 10:20 vs planned 10:00
      studentId: 's2',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      plannedOccurrence: { planId: 'p-moved-time', date: '2026-12-08', start: 10 * 60 },
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-moved-date',
      date: '2026-12-09', // Logged Wednesday instead of Monday
      startMinute: 11 * 60 + 15,
      studentId: 's3',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      plannedOccurrence: { planId: 'p-moved-date', date: '2026-12-07', start: 11 * 60 },
    },
  ];

  const out = projection.projectSessionWeek({ data, monday, todayIso });

  // Same slot merges with stable plan id and no redundant planned note, and never leaks clinical notes.
  const sameEv = out.events.find((e) => e.id === 'plan:p-same:2026-12-07');
  assert.ok(sameEv);
  assert.equal(sameEv.startMin, 540);
  assert.equal(sameEv.statusLabel, 'Logged');
  assert.equal(sameEv.statusTone, 'done');
  assert.equal(sameEv.note, undefined);
  assert.equal(JSON.stringify(sameEv).includes('PRIVATE'), false);

  // Moved start time appears at actual 10:20, preserves planned 10:00–10:30 note, and does not leave a ghost at 10:00.
  assert.equal(out.events.some((e) => e.id === 'plan:p-moved-time:2026-12-08'), false);
  const movedTimeEv = out.events.find((e) => e.logIds.includes('l-moved-time'));
  assert.ok(movedTimeEv);
  assert.equal(movedTimeEv.date, '2026-12-08');
  assert.equal(movedTimeEv.startMin, 620);
  assert.equal(movedTimeEv.note, 'Planned 10:00–10:30');

  // Moved date appears on Wed 12/9 at 11:15 with original Mon 12/7 planned label, and leaves no ghost on Mon 12/7.
  assert.equal(out.events.some((e) => e.id === 'plan:p-moved-date:2026-12-07'), false);
  const movedDateEv = out.events.find((e) => e.logIds.includes('l-moved-date'));
  assert.ok(movedDateEv);
  assert.equal(movedDateEv.date, '2026-12-09');
  assert.equal(movedDateEv.startMin, 675);
  assert.match(movedDateEv.note, /^Planned Mon 12\/7 · 11:00–11:30$/);

  // Past unlinked plan clearly shows Not logged (owed).
  const pastEv = out.events.find((e) => e.id === 'plan:p-past-unlogged:2026-12-08');
  assert.ok(pastEv);
  assert.equal(pastEv.statusLabel, 'Not logged');
  assert.equal(pastEv.statusTone, 'owed');
  assert.equal(pastEv.kind, 'missed');

  // Future unlinked plan shows Planned (neutral).
  const futureEv = out.events.find((e) => e.id === 'plan:p-future:2026-12-10');
  assert.ok(futureEv);
  assert.equal(futureEv.statusLabel, 'Planned');
  assert.equal(futureEv.statusTone, 'neutral');
  assert.equal(futureEv.kind, 'planned');
  assert.equal(peek.opensPlan(futureEv, todayIso), true);
  assert.equal(peek.opensPlan(futureEv, futureEv.date), false);
  assert.equal(peek.opensPlan(pastEv, todayIso), false);
  assert.equal(peek.opensPlan(sameEv, '2026-12-01'), false);
  assert.equal(peek.sessionDetails(data, sameEv).entries.get('s1').notes, data.sessionLogs[0].notes);
});

test('projectSessionWeek: legacy untimed logs use untimed tray and never claim a plan by date alone', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-09';

  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-mon',
      studentIds: ['s1'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-07',
      everyWeeks: 0,
      setting: 'Individual',
    },
  ];
  // Legacy log on same date with NO startMinute and NO plannedOccurrence.
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-legacy',
      date: '2026-12-07',
      studentId: 's1',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
    },
  ];

  const out = projection.projectSessionWeek({ data, monday, todayIso });

  // Plan remains unlinked ("Not logged" because Mon < Wed) — legacy log never claimed it!
  const planEv = out.events.find((e) => e.id === 'plan:p-mon:2026-12-07');
  assert.ok(planEv);
  assert.equal(planEv.statusLabel, 'Not logged');
  assert.equal(planEv.startMin, 540);

  // Legacy log appears in Monday's untimed tray (startMin === null).
  const legacyEv = out.events.find((e) => e.logIds.includes('l-legacy'));
  assert.ok(legacyEv);
  assert.equal(legacyEv.date, '2026-12-07');
  assert.equal(legacyEv.startMin, null);
  assert.equal(legacyEv.statusLabel, 'Logged');
});

test('projectSessionWeek: partial group plans target only unlogged appropriate members and preserve mixed statuses', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-09';

  // Group plan includes s1, s2, s3, and dismissed s-dismissed (filtered out by plansOn).
  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-grp',
      studentIds: ['s1', 's2', 's3', 's-dismissed'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
      setting: 'Group',
    },
  ];
  // Only s1 (Present) and s2 (SLP Absent -> makeup owed) were logged; s3 is still unlogged.
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-g1',
      groupId: 'grp-1',
      date: '2026-12-09',
      startMinute: 10 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-grp', date: '2026-12-09', start: 10 * 60 },
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-g2',
      groupId: 'grp-1',
      date: '2026-12-09',
      startMinute: 10 * 60,
      studentId: 's2',
      attendance: 'SLP Absent',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-grp', date: '2026-12-09', start: 10 * 60 },
    },
  ];

  const out = projection.projectSessionWeek({ data, monday, todayIso });
  const ev = out.events.find((e) => e.id === 'plan:p-grp:2026-12-09');
  assert.ok(ev);
  // Dismissed student is not in eligible participants.
  assert.deepEqual(ev.participants.map((p) => p.id), ['s1', 's2', 's3']);
  // Same-name disambiguation retained (Maya Lopez vs Maya Lin).
  assert.notEqual(ev.participants[0].shortName, ev.participants[1].shortName);
  assert.equal(ev.participants[0].status.label, 'Present');
  assert.equal(ev.participants[0].status.tone, 'done');
  assert.equal(ev.participants[1].status.label, 'SLP Absent');
  assert.equal(ev.participants[1].status.tone, 'owed');
  assert.equal(ev.participants[1].status.detail, 'Makeup owed');
  assert.equal(ev.participants[2].status.label, 'Planned');
  assert.equal(ev.participants[2].status.tone, 'neutral');

  // Primary action targets ONLY s3 (not s1/s2 and not dismissed student).
  const target = ev.actionTargets['log-remaining'];
  assert.ok(target);
  assert.equal(target.kind, 'log-plan');
  assert.deepEqual(target.studentIds, ['s3']);
  assert.equal(ev.actionTargets['edit:l-g1'].kind, 'edit-log');
});

test('projectSessionWeek: edit drafts replace saved logs without duplication, and explicit attendance rules match Tracker', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-09';

  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-orig',
      date: '2026-12-09',
      startMinute: 9 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-excused',
      date: '2026-12-09',
      startMinute: 11 * 60,
      studentId: 's2',
      attendance: 'Student Absent',
      setting: 'Individual',
      minutes: 30,
      goals: [], // Clinical skip: blank goals must NOT trigger incomplete flag
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-makeup',
      date: '2026-12-09',
      startMinute: 13 * 60,
      studentId: 's3',
      attendance: 'Makeup',
      setting: 'Individual',
      minutes: 30,
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-no-att',
      date: '2026-12-10',
      startMinute: 9 * 60,
      studentId: 's4',
      attendance: '',
      setting: 'Individual',
      minutes: 30,
    },
  ];
  data.sessionDrafts = [
    {
      id: 'd-edit',
      activeIdx: 0,
      skippedGoals: [],
      skippedObjectives: [],
      removed: [],
      draft: {
        groupId: '',
        date: '2026-12-09',
        startMinute: 9 * 60 + 15,
        setting: 'Individual',
        minutes: 30,
        groupNotes: 'PRIVATE draft note',
        originalIds: ['l-orig'],
        entries: [{ logId: 'l-orig', billed: false, studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
      },
    },
  ];

  const out = projection.projectSessionWeek({ data, monday, todayIso });

  // Superseded saved log 'l-orig' must not appear separately.
  assert.equal(out.events.filter((e) => e.logIds.includes('l-orig')).length, 1);
  const editEv = out.events.find((e) => e.draftId === 'd-edit');
  assert.ok(editEv);
  assert.equal(editEv.startMin, 555);
  assert.equal(editEv.statusLabel, 'Edit draft');
  assert.equal(editEv.statusTone, 'accent');
  assert.equal(JSON.stringify(editEv).includes('PRIVATE'), false);

  // Excused absence is neutral with Excused detail, not owed/danger and not flagged for blank goals.
  const excusedEv = out.events.find((e) => e.logIds.includes('l-excused'));
  assert.equal(excusedEv.statusLabel, 'Student Absent');
  assert.equal(excusedEv.statusTone, 'neutral');
  assert.equal(excusedEv.participants[0].status.detail, 'Excused');

  // Makeup is done with explicit Makeup label.
  const makeupEv = out.events.find((e) => e.logIds.includes('l-makeup'));
  assert.equal(makeupEv.statusLabel, 'Makeup');
  assert.equal(makeupEv.statusTone, 'done');

  // Blank attendance on non-eval is clearly distinguished as No attendance / Incomplete.
  const noAttEv = out.events.find((e) => e.logIds.includes('l-no-att'));
  assert.equal(noAttEv.statusLabel, 'No attendance');
  assert.equal(noAttEv.statusTone, 'owed');
});

test('projectSessionWeek: weekend and undated items stay discoverable with real labels, and student filter matches promoted evals', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-09';

  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-sat',
      date: '2026-12-12', // Saturday
      startMinute: 10 * 60,
      studentId: 'ie-promoted',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-undated',
      date: '',
      studentId: 's1',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
    },
  ];

  const all = projection.projectSessionWeek({ data, monday, todayIso });
  assert.equal(all.events.length, 0);
  assert.equal(all.weekendEvents.length, 1);
  assert.equal(all.weekendEvents[0].extraDateLabel, 'Sat 12/12');
  assert.equal(all.weekendEvents[0].participants[0].name, 'Elena Cruz');
  assert.equal(all.undatedEvents.length, 1);
  assert.equal(all.undatedEvents[0].extraDateLabel, 'No date');
  assert.equal(all.undatedEvents[0].startMin, null);

  // Filtering by promoted student id 's4' still finds the log saved under 'ie-promoted'.
  const filtered = projection.projectSessionWeek({ data, monday, todayIso, who: 's4' });
  assert.equal(filtered.weekendEvents.length, 1);
  assert.equal(filtered.undatedEvents.length, 0);
});

test('remainingPlanStudents removes unsafe same-day suppression for Month view and patchGroupSessionLogs keeps group metadata consistent', () => {
  const data = makeData();
  const planA = {
    ...defaults.newPlannedSession(),
    id: 'p-a',
    studentIds: ['s1', 's2'],
    start: 9 * 60,
    minutes: 30,
    date: '2026-12-09',
    everyWeeks: 0,
  };
  data.plannedSessions = [planA];

  // Unlinked makeup on the same day must NOT suppress planA.
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-mk',
      date: '2026-12-09',
      studentId: 's1',
      attendance: 'Makeup',
    },
  ];
  assert.deepEqual(projection.remainingPlanStudents(data, planA, '2026-12-09'), ['s1', 's2']);

  // Exact plannedOccurrence for s1 leaves only s2 remaining.
  data.sessionLogs.push({
    ...defaults.newSessionLog(),
    id: 'l-p1',
    groupId: 'g-sync',
    date: '2026-12-09',
    startMinute: 9 * 60,
    studentId: 's1',
    attendance: 'Present',
    setting: 'Group',
    minutes: 30,
    plannedOccurrence: { planId: 'p-a', date: '2026-12-09', start: 9 * 60 },
  });
  assert.deepEqual(projection.remainingPlanStudents(data, planA, '2026-12-09'), ['s2']);

  // Table group date edit propagates date while keeping startMinute and plannedOccurrence consistent across the group.
  const siblingLogs = [
    data.sessionLogs[1],
    {
      ...defaults.newSessionLog(),
      id: 'l-p2',
      groupId: 'g-sync',
      date: '2026-12-09',
      studentId: 's2',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      // Missing startMinute & plannedOccurrence before sync
    },
  ];
  const updated = projection.patchGroupSessionLogs(siblingLogs, 'l-p2', { date: '2026-12-10' });
  assert.deepEqual(updated.map((l) => l.date), ['2026-12-10', '2026-12-10']);
  assert.deepEqual(updated.map((l) => l.startMinute), [540, 540]);
  assert.deepEqual(updated[0].plannedOccurrence, { planId: 'p-a', date: '2026-12-09', start: 540 });
  assert.deepEqual(updated[1].plannedOccurrence, { planId: 'p-a', date: '2026-12-09', start: 540 });
});

test('R21-01: day header counts a draft-only partial planned group as draft, not logged', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-09';

  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-partial-draft',
      studentIds: ['s1', 's2'],
      start: 9 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
      setting: 'Group',
    },
  ];
  data.sessionDrafts = [
    {
      id: 'd-partial-1',
      updatedAt: 1000,
      removed: [],
      draft: {
        originalIds: [],
        groupId: 'grp-draft-1',
        date: '2026-12-09',
        startMinute: 9 * 60,
        plannedOccurrence: { planId: 'p-partial-draft', date: '2026-12-09', start: 9 * 60 },
        setting: 'Group',
        minutes: 30,
        groupNotes: '',
        entries: [{ studentId: 's1', attendance: 'Present', goals: [], notes: '' }],
      },
    },
  ];

  const out = projection.projectSessionWeek({ data, monday, todayIso });
  const ev = out.events.find((e) => e.id === 'plan:p-partial-draft:2026-12-09');
  assert.ok(ev);
  assert.equal(ev.kind, 'mixed');
  assert.equal(ev.statusLabel, '1 draft · 1 left');
  assert.deepEqual(ev.logIds, []);

  const wed = out.days.find((d) => d.iso === '2026-12-09');
  assert.ok(wed);
  assert.equal(wed.summaryLabel, '1 draft');
});

test('R21-02: partial group card counts only planned students toward n/m logged, excluding walk-ins', () => {
  const data = makeData();
  const monday = '2026-12-07';
  const todayIso = '2026-12-10';

  data.plannedSessions = [
    {
      ...defaults.newPlannedSession(),
      id: 'p-walkin',
      studentIds: ['s1', 's2'],
      start: 10 * 60,
      minutes: 30,
      date: '2026-12-09',
      everyWeeks: 0,
      setting: 'Group',
    },
  ];
  // Planned student s1 logged along with unplanned walk-in s3; planned student s2 remains unlogged.
  data.sessionLogs = [
    {
      ...defaults.newSessionLog(),
      id: 'l-planned-s1',
      groupId: 'grp-walkin',
      date: '2026-12-09',
      startMinute: 10 * 60,
      studentId: 's1',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-walkin', date: '2026-12-09', start: 10 * 60 },
    },
    {
      ...defaults.newSessionLog(),
      id: 'l-walkin-s3',
      groupId: 'grp-walkin',
      date: '2026-12-09',
      startMinute: 10 * 60,
      studentId: 's3',
      attendance: 'Present',
      setting: 'Group',
      minutes: 30,
      plannedOccurrence: { planId: 'p-walkin', date: '2026-12-09', start: 10 * 60 },
    },
  ];

  const out = projection.projectSessionWeek({ data, monday, todayIso });
  const ev = out.events.find((e) => e.id === 'plan:p-walkin:2026-12-09');
  assert.ok(ev);
  assert.equal(ev.statusLabel, '1/2 logged');
  assert.deepEqual(ev.participants.map((p) => p.id), ['s1', 's2', 's3']);
  assert.equal(ev.participants[1].status.label, 'Not logged');
  assert.deepEqual(ev.actionTargets['log-remaining'].studentIds, ['s2']);
});
