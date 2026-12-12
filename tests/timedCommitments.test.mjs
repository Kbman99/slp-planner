// Optional local times on IEP meetings and eval assessments: normalization and backups, calendar events, ICS export,
// and timed commitments in plan conflicts, student/occurrence moves, drag availability and session suggestions.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, defaults, schedule, calendarEvents, ics, timed, backupFile, sessionMove, sessionOccurrenceMove, readiness, dragAvail;

before(async () => {
  loader = await createTestLoader();
  ({
    defaults,
    schedule,
    calendarEvents,
    ics,
    timedCommitments: timed,
    backupFile,
    sessionMove,
    sessionOccurrenceMove,
    sessionMoveReadiness: readiness,
    sessionDragAvailability: dragAvail,
  } = await loader.loadLibs([
    'defaults',
    'schedule',
    'calendarEvents',
    'ics',
    'timedCommitments',
    'backupFile',
    'sessionMove',
    'sessionOccurrenceMove',
    'sessionMoveReadiness',
    'sessionDragAvailability',
  ]));
});
after(() => loader.close());

const day = (y, m, d) => new Date(y, m - 1, d);
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];

function fixture() {
  const d = defaults.emptyData();
  d.settings.schoolDay = { start: 8 * 60, end: 15 * 60 };
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  d.students = [
    { ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez', grade: '3rd' },
    { ...defaults.newStudent(), id: 's2', firstName: 'Theo', lastName: 'Nguyen', grade: '3rd' },
    { ...defaults.newStudent(), id: 's3', firstName: 'Aria', lastName: 'Patel', grade: '3rd' },
    { ...defaults.newStudent(), id: 's-gone', firstName: 'Eli', lastName: 'Brooks', grade: '3rd', dismissed: true },
  ];
  // Painted (empty-but-present) availability so suggestions don't refuse to guess.
  const g3 = d.availability.find((r) => r.kind === 'grade' && r.grade === '3rd');
  g3.slots[schedule.slotOf(11 * 60 + 30)] = 'lunch';
  d.iepMeetings = [
    // Timed, confirmed: Wed 10:00–10:30.
    { ...defaults.newIepMeeting(), id: 'm-timed', date: '2026-12-09', person: 's1', status: 'Confirmed', meetingType: 'Annual', notes: 'Room 104 for Maya Lopez', startMinute: 10 * 60, durationMinutes: 30 },
    // Timed, tentative: Thu 13:00–14:00.
    { ...defaults.newIepMeeting(), id: 'm-tent', date: '2026-12-10', person: 's2', status: 'Tentative', meetingType: 'Annual', startMinute: 13 * 60, durationMinutes: 60 },
    // Dated, no time: stays untimed.
    { ...defaults.newIepMeeting(), id: 'm-untimed', date: '2026-12-08', person: 's3', status: 'Confirmed', meetingType: 'Review' },
    // A time without a date never reaches the calendar or conflicts.
    { ...defaults.newIepMeeting(), id: 'm-undated', date: '', person: 's3', status: 'Confirmed', startMinute: 9 * 60, durationMinutes: 30 },
    // Done and dismissed-student meetings hold no time.
    { ...defaults.newIepMeeting(), id: 'm-done', done: true, date: '2026-12-07', person: 's1', status: 'Confirmed', startMinute: 9 * 60, durationMinutes: 30 },
    { ...defaults.newIepMeeting(), id: 'm-gone', date: '2026-12-07', person: 's-gone', status: 'Confirmed', startMinute: 9 * 60, durationMinutes: 30 },
  ];
  d.caseloadEvals = [
    { ...defaults.newCaseloadEval(), id: 'ce-1', studentId: 's3', consentDate: '2026-11-02', assessmentDate: '2026-12-08', startMinute: 8 * 60 + 30, durationMinutes: 90 },
  ];
  d.initialEvals = [
    { ...defaults.newInitialEval(), id: 'ie-1', firstName: 'Zoe', lastName: 'Ng', consentDate: '2026-11-02', assessmentDate: '2026-12-07', startMinute: 14 * 60, durationMinutes: 45 },
  ];
  d.plannedSessions = [
    { ...defaults.newPlannedSession(), id: 'p-wed', studentIds: ['s2', 's3'], start: 10 * 60, minutes: 30, date: '2026-12-09', everyWeeks: 1, weekdays: ['wed'], setting: 'Group' },
    { ...defaults.newPlannedSession(), id: 'p-mon', studentIds: ['s1'], start: 9 * 60, minutes: 30, date: '2026-12-07', everyWeeks: 1, weekdays: ['mon'], setting: 'Individual' },
  ];
  return d;
}

// ----- normalization and backups -----

test('time pairs normalize together and never get inferred', () => {
  assert.deepEqual(timed.normalizeAppointmentTime(600, 30), { startMinute: 600, durationMinutes: 30 });
  assert.deepEqual(timed.normalizeAppointmentTime(600.4, 29.6), { startMinute: 600, durationMinutes: 30 });
  assert.equal(timed.normalizeAppointmentTime(600, undefined), null);
  assert.equal(timed.normalizeAppointmentTime(undefined, 30), null);
  assert.equal(timed.normalizeAppointmentTime('10:00', 30), null);
  assert.equal(timed.normalizeAppointmentTime(-5, 30), null);
  assert.equal(timed.normalizeAppointmentTime(1440, 30), null);
  assert.equal(timed.normalizeAppointmentTime(600, 0), null);
  assert.equal(timed.normalizeAppointmentTime(1400, 60), null, 'must end by midnight');
  assert.deepEqual(timed.normalizeAppointmentTime(1380, 60), { startMinute: 1380, durationMinutes: 60 });
  assert.equal(timed.normalizeAppointmentTime(Number.NaN, 30), null);

  const plain = defaults.newIepMeeting();
  assert.equal(timed.normalizeTimedRecord(plain), plain, 'untouched records keep their reference');
  assert.deepEqual(Object.keys(timed.normalizeTimedRecord({ ...plain, startMinute: 600 })).filter((k) => k.endsWith('Minute') || k.endsWith('Minutes')), []);
  assert.equal(timed.scheduledTime('', { startMinute: 600, durationMinutes: 30 }), null);
  assert.equal(timed.scheduledTime('2026-02-30', { startMinute: 600, durationMinutes: 30 }), null);

  const withTime = timed.withAppointmentTime(plain, { startMinute: 600, durationMinutes: 45 });
  assert.equal(withTime.startMinute, 600);
  assert.equal(timed.withAppointmentTime(withTime, { startMinute: 600, durationMinutes: 45 }), withTime);
  assert.ok(!('startMinute' in timed.withAppointmentTime(withTime, null)));
  assert.ok(!('durationMinutes' in timed.finalizeAppointmentTime(withTime, '')), 'an undated record saves untimed');
  assert.equal(timed.finalizeAppointmentTime(withTime, '2026-12-09'), withTime);

  assert.equal(timed.appointmentTimeProblem(null, null), '');
  assert.equal(timed.appointmentTimeProblem(600, 30), '');
  assert.match(timed.appointmentTimeProblem(600, null), /length/);
  assert.match(timed.appointmentTimeProblem(null, 30), /start time/);
  assert.match(timed.appointmentTimeProblem(1430, 30), /midnight/);
  assert.match(timed.appointmentTimeProblem(600, 12.5), /whole minutes/);
});

test('old backups import unchanged; valid pairs survive a backup round trip; broken pairs fall back to untimed', () => {
  const legacy = defaults.emptyData();
  legacy.students = [{ ...defaults.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' }];
  legacy.iepMeetings = [{ ...defaults.newIepMeeting(), id: 'm1', date: '2026-12-09', person: 's1' }];
  legacy.caseloadEvals = [{ ...defaults.newCaseloadEval(), id: 'ce1', studentId: 's1', assessmentDate: '2026-12-08' }];
  legacy.initialEvals = [{ ...defaults.newInitialEval(), id: 'ie1', firstName: 'Zoe', lastName: 'Ng' }];
  const legacyText = JSON.stringify(legacy);
  const restored = backupFile.readBackup(legacyText);
  assert.deepEqual(restored.iepMeetings, legacy.iepMeetings);
  assert.deepEqual(restored.caseloadEvals, legacy.caseloadEvals);
  assert.deepEqual(restored.initialEvals, legacy.initialEvals);
  for (const rec of [...restored.iepMeetings, ...restored.caseloadEvals, ...restored.initialEvals]) {
    assert.ok(!('startMinute' in rec) && !('durationMinutes' in rec), 'no time is inferred for older records');
  }

  const d = fixture();
  const again = backupFile.readBackup(JSON.stringify(d));
  assert.deepEqual(again.iepMeetings, d.iepMeetings);
  assert.deepEqual(again.caseloadEvals, d.caseloadEvals);
  assert.deepEqual(again.initialEvals, d.initialEvals);
  assert.deepEqual(defaults.normalizeData(JSON.parse(JSON.stringify(again))).iepMeetings, d.iepMeetings, 'stable across repeated saves');

  const broken = fixture();
  broken.iepMeetings[0] = { ...broken.iepMeetings[0], durationMinutes: undefined };
  delete broken.iepMeetings[0].durationMinutes;
  broken.caseloadEvals[0] = { ...broken.caseloadEvals[0], startMinute: 2000 };
  broken.initialEvals[0] = { ...broken.initialEvals[0], startMinute: null, durationMinutes: null };
  const fixed = backupFile.readBackup(JSON.stringify(broken));
  for (const rec of [fixed.iepMeetings[0], fixed.caseloadEvals[0], fixed.initialEvals[0]]) {
    assert.ok(!('startMinute' in rec) && !('durationMinutes' in rec));
  }
  assert.equal(fixed.iepMeetings[0].date, '2026-12-09', 'the date and the rest of the record are kept');
  assert.equal(fixed.iepMeetings[0].notes, 'Room 104 for Maya Lopez');
});

// ----- calendar events and ICS -----

test('calendar events expose timed meetings/assessments, keep untimed ones, and carry the source record id', () => {
  const d = fixture();
  const events = calendarEvents.collectCalendarEvents(d, day(2026, 12, 7), { initialsOnly: false, cutoff: '', includeAssessments: true });
  const byUid = new Map(events.map((e) => [e.uid, e]));

  const m = byUid.get('iep-m-timed');
  assert.equal(m.timed, true);
  assert.equal(m.startMinute, 600);
  assert.equal(m.durationMinutes, 30);
  assert.equal(m.params.calendarRecordId, 'm-timed');
  assert.equal(calendarEvents.CALENDAR_RECORD_PARAM, 'calendarRecordId');

  const u = byUid.get('iep-m-untimed');
  assert.equal(u.timed, false);
  assert.ok(!('startMinute' in u) && !('durationMinutes' in u));
  assert.equal(u.params.calendarRecordId, 'm-untimed');

  assert.equal(byUid.get('celassess-ce-1').timed, true);
  assert.equal(byUid.get('celassess-ce-1').params.evalId, 'ce-1');
  assert.equal(byUid.get('celassess-ce-1').params.calendarRecordId, 'ce-1');
  assert.equal(byUid.get('iniassess-ie-1').startMinute, 14 * 60);
  assert.equal(byUid.get('iniassess-ie-1').params.calendarRecordId, 'ie-1');

  assert.ok(!byUid.has('iep-m-undated'), 'a time without a date is not an event');
  assert.ok(!byUid.has('iep-m-done') && !byUid.has('iep-m-gone'));
  for (const e of events.filter((x) => x.kind === 'milestone')) assert.equal(e.timed, false, `${e.uid} is a due date`);

  // Every timed event matches the commitment the conflict checks use, and vice versa.
  const timedEvents = events.filter((e) => e.timed).map((e) => `${e.uid}@${e.date}:${e.startMinute}+${e.durationMinutes}`).sort();
  const commitments = WEEK.flatMap((iso) => timed.timedCommitmentsOn(d, iso)).map((c) => `${c.uid}@${c.date}:${c.start}+${c.minutes}`).sort();
  assert.deepEqual(commitments, timedEvents);

  // Week buckets keep timed items with their meetings, untimed first then by start.
  const week = calendarEvents.buildWeekSchedule(d, '2026-12-07', day(2026, 12, 7));
  const tue = week.days.find((x) => x.iso === '2026-12-08');
  assert.deepEqual(tue.meetings.map((e) => e.uid), ['iep-m-untimed', 'celassess-ce-1']);
});

test('ICS writes timed ARDs at local clock time with a stable UID, and stays private', () => {
  const d = fixture();
  const text = ics.buildCalendar(d, day(2026, 12, 7));
  const unfolded = text.replace(/\r\n /g, '');
  const vevents = unfolded.split('BEGIN:VEVENT').slice(1).map((block) => {
    const props = new Map();
    for (const line of block.split('\r\n')) {
      const i = line.indexOf(':');
      if (i > 0 && !props.has(line.slice(0, i))) props.set(line.slice(0, i), line.slice(i + 1));
    }
    return props;
  });
  const byUid = new Map(vevents.map((p) => [p.get('UID'), p]));

  const ard = byUid.get('iep-m-timed@slp-planner');
  assert.equal(ard.get('DTSTART'), '20261209T100000', 'floating local time, no zone or UTC shift');
  assert.equal(ard.get('DTEND'), '20261209T103000');
  assert.equal(ard.get('TRANSP'), 'OPAQUE');
  assert.equal(ard.get('STATUS'), 'CONFIRMED');
  assert.equal(ard.get('SUMMARY'), 'ARD (Annual) – M.L.');

  const tent = byUid.get('iep-m-tent@slp-planner');
  assert.equal(tent.get('STATUS'), 'TENTATIVE');
  assert.equal(tent.get('DTSTART'), '20261210T130000');

  const untimed = byUid.get('iep-m-untimed@slp-planner');
  assert.equal(untimed.get('DTSTART;VALUE=DATE'), '20261208');
  assert.equal(untimed.get('DTEND;VALUE=DATE'), '20261209');
  assert.equal(untimed.get('TRANSP'), 'TRANSPARENT');

  // Assessments stay out of the export; names and notes stay out of the default export.
  assert.ok(![...byUid.keys()].some((k) => k.includes('assess')));
  assert.doesNotMatch(text, /Maya|Lopez|Room 104|Theo|Zoe/);

  // Re-exporting after a time change or clearing the time keeps the same UID (calendars update, never duplicate).
  const moved = fixture();
  moved.iepMeetings[0] = timed.withAppointmentTime(moved.iepMeetings[0], null);
  const movedText = ics.buildCalendar(moved, day(2026, 12, 7)).replace(/\r\n /g, '');
  assert.match(movedText, /UID:iep-m-timed@slp-planner\r\nDTSTAMP:[^\r]+\r\nDTSTART;VALUE=DATE:20261209/);

  // An appointment ending at midnight ends on the next day.
  const late = fixture();
  late.iepMeetings[0] = { ...late.iepMeetings[0], startMinute: 23 * 60, durationMinutes: 60 };
  assert.match(ics.buildCalendar(late, day(2026, 12, 7)), /DTSTART:20261209T230000\r\nDTEND:20261210T000000/);
});

// ----- conflicts -----

test('plan conflicts include overlapping timed commitments only, worded with type and tentative status', () => {
  const d = fixture();
  const wed = d.plannedSessions.find((p) => p.id === 'p-wed');
  const conflicts = schedule.planConflicts(d, wed, 'wed', '2026-12-09', '2026-12-07');
  const c = conflicts.filter((x) => x.commitment);
  assert.equal(c.length, 1);
  assert.equal(c[0].commitment.recordId, 'm-timed');
  assert.equal(c[0].commitment.source, 'iepMeeting');
  assert.equal(c[0].studentId, '');
  assert.ok(!c[0].clinician, 'not mistaken for another group');
  assert.deepEqual(schedule.conflictLines(d, c), ['ARD (Maya L.): 10:00–10:30']);

  // Adjacent is fine; overlapping by a minute is not.
  assert.equal(schedule.commitmentConflicts(d, '2026-12-09', 10 * 60 + 30, 30).length, 0);
  assert.equal(schedule.commitmentConflicts(d, '2026-12-09', 9 * 60 + 31, 30).length, 1);

  // Tentative and assessment wording.
  assert.deepEqual(schedule.conflictLines(d, schedule.commitmentConflicts(d, '2026-12-10', 13 * 60 + 30, 60)), ['Tentative ARD (Theo N.): 1:30–2:00']);
  assert.deepEqual(schedule.conflictLines(d, schedule.commitmentConflicts(d, '2026-12-07', 14 * 60, 30)), ['Assessment (Zoe N.): 2:00–2:30']);

  // Untimed, undated, done and dismissed records never collide.
  const mon = d.plannedSessions.find((p) => p.id === 'p-mon');
  assert.equal(schedule.planConflicts(d, mon, 'mon', '2026-12-07', '2026-12-07').filter((x) => x.commitment).length, 0);
  const tue = WEEK.flatMap((iso) => timed.timedCommitmentsOn(d, iso)).map((x) => x.recordId);
  for (const id of ['m-untimed', 'm-undated', 'm-done', 'm-gone']) assert.ok(!tue.includes(id), `${id} holds no time`);
  assert.equal(schedule.commitmentConflicts(d, '2026-12-08', 8 * 60, 30).length, 0, 'before the timed testing');
  assert.equal(schedule.commitmentConflicts(d, '2026-12-08', 9 * 60 + 45, 15).length, 1, 'during the timed re-eval testing');

  // Repeating-plan preview warns on the exact dated week only.
  const warnings = schedule.recurringPlanWarnings(d, wed, '2026-12-07', '2026-12-07');
  assert.ok(warnings.some((w) => / · ARD \(Maya L\.\): 10:00–10:30$/.test(w)));
  assert.equal(warnings.filter((w) => w.includes('ARD')).length, 1);

  // The commitment index follows edits (new arrays) instead of serving stale times.
  const edited = { ...d, iepMeetings: d.iepMeetings.map((m) => (m.id === 'm-timed' ? { ...m, startMinute: 11 * 60 } : m)) };
  assert.equal(schedule.commitmentConflicts(edited, '2026-12-09', 10 * 60, 30).length, 0);
  assert.equal(schedule.commitmentConflicts(edited, '2026-12-09', 11 * 60, 30).length, 1);
});

// ----- moves -----

test('student moves warn on timed commitments (never silently) and still apply when confirmed', () => {
  const d = fixture();
  const toArd = sessionMove.evaluateStudentMove(
    d,
    { studentId: 's1', sourcePlanId: 'p-mon', sourceDate: '2026-12-07', destination: { kind: 'new-one-off', date: '2026-12-09', start: 10 * 60 + 15 } },
    { asOf: '2026-12-07' },
  );
  assert.equal(toArd.status, 'needs-confirmation');
  const ov = toArd.overrides.find((o) => o.kind === 'timed-commitment');
  assert.ok(ov);
  assert.equal(ov.conflict.commitment.recordId, 'm-timed');
  assert.match(ov.message, /^ARD \(Maya L\.\): 10:15–10:30$/);

  const applied = sessionMove.applyStudentMove(
    d,
    { studentId: 's1', sourcePlanId: 'p-mon', sourceDate: '2026-12-07', destination: { kind: 'new-one-off', date: '2026-12-09', start: 10 * 60 + 15 } },
    { asOf: '2026-12-07', allowOverrides: true, newId: () => 'p-new' },
  );
  assert.equal(applied.applied, true);
  assert.deepEqual(applied.data.iepMeetings, d.iepMeetings, 'the meeting itself is never moved');

  // Joining an existing session that overlaps a tentative ARD: tentative warning, flagged as tentative.
  const thu = { ...defaults.newPlannedSession(), id: 'p-thu', studentIds: ['s3'], start: 13 * 60 + 30, minutes: 30, date: '2026-12-10', everyWeeks: 0, weekdays: [], setting: 'Individual' };
  const withThu = { ...d, plannedSessions: [...d.plannedSessions, thu] };
  const join = sessionMove.evaluateStudentMove(
    withThu,
    { studentId: 's1', sourcePlanId: 'p-mon', sourceDate: '2026-12-07', destination: { kind: 'existing-occurrence', targetPlanId: 'p-thu', targetDate: '2026-12-10' } },
    { asOf: '2026-12-07' },
  );
  const tent = join.overrides.find((o) => o.kind === 'timed-commitment');
  assert.ok(tent, 'clinician-time conflicts matter even on an existing target');
  assert.equal(tent.conflict.commitment.tentative, true);
  assert.match(tent.message, /^Tentative ARD/);

  // Weekend one-off target (no weekday availability layer) still sees commitments.
  const sat = { ...defaults.newPlannedSession(), id: 'p-sat', studentIds: ['s3'], start: 10 * 60, minutes: 30, date: '2026-12-12', everyWeeks: 0, weekdays: [], setting: 'Individual' };
  const satArd = { ...defaults.newIepMeeting(), id: 'm-sat', date: '2026-12-12', person: 's2', status: 'Confirmed', startMinute: 10 * 60, durationMinutes: 60 };
  const weekend = { ...d, plannedSessions: [...d.plannedSessions, sat], iepMeetings: [...d.iepMeetings, satArd] };
  const satJoin = sessionMove.evaluateStudentMove(
    weekend,
    { studentId: 's1', sourcePlanId: 'p-mon', sourceDate: '2026-12-07', destination: { kind: 'existing-occurrence', targetPlanId: 'p-sat', targetDate: '2026-12-12' } },
    { asOf: '2026-12-07' },
  );
  assert.ok(satJoin.overrides.some((o) => o.kind === 'timed-commitment' && o.conflict.commitment.recordId === 'm-sat'));
});

test('whole-occurrence moves and drag availability report timed commitments without names', () => {
  const d = fixture();
  const occ = sessionOccurrenceMove.evaluateOccurrenceMove(
    d,
    { sourcePlanId: 'p-mon', sourceDate: '2026-12-07', destination: { date: '2026-12-08', start: 9 * 60 } },
    { asOf: '2026-12-07' },
  );
  assert.equal(occ.status, 'needs-confirmation');
  assert.ok(occ.overrides.some((o) => o.kind === 'timed-commitment' && o.conflict.commitment.kind === 'assessment'));

  const studentMap = dragAvail.computeDragAvailabilityMap(
    d,
    { mode: 'student', studentId: 's1', sourcePlanId: 'p-mon', sourceDate: '2026-12-07' },
    { dayIsos: WEEK, rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );
  const wed10 = dragAvail.getDragAvailabilityCell(studentMap, '2026-12-09', 10 * 60);
  assert.equal(wed10.status, 'busy');
  assert.ok(wed10.reasons.includes('ARD'), 'listed beside the group booked at the same time');
  assert.ok(wed10.reasons.includes('Clinician booked'));
  const wed1015 = dragAvail.getDragAvailabilityCell(studentMap, '2026-12-09', 10 * 60 + 15);
  assert.ok(wed1015.reasons.includes('ARD'));
  const thu1230 = dragAvail.getDragAvailabilityCell(studentMap, '2026-12-10', 12 * 60 + 45);
  assert.equal(thu1230.reasonCode, 'commitment-booked', 'a session running into the ARD');
  const thu13 = dragAvail.getDragAvailabilityCell(studentMap, '2026-12-10', 13 * 60);
  assert.equal(thu13.reasonLabel, 'Tentative ARD');
  const mon14 = dragAvail.getDragAvailabilityCell(studentMap, '2026-12-07', 14 * 60);
  assert.equal(mon14.reasonLabel, 'Assessment');
  for (const iso of WEEK) {
    for (const cell of studentMap.days[iso].cells) {
      assert.doesNotMatch(cell.reasons.join(' '), /Maya|Theo|Zoe|Lopez|Nguyen|Ng\b/, 'preview reasons stay PII-free');
    }
  }

  const occEval = readiness.createOccurrenceMoveCandidateEvaluator(d, { sourcePlanId: 'p-mon', sourceDate: '2026-12-07' }, { asOf: '2026-12-07' });
  const occMap = dragAvail.computeDragAvailabilityMap(
    d,
    { mode: 'occurrence', sourcePlanId: 'p-mon', sourceDate: '2026-12-07', evaluateCandidate: occEval },
    { dayIsos: WEEK, rangeStartMin: 8 * 60, rangeEndMin: 15 * 60, asOf: '2026-12-07' },
  );
  const tue9 = dragAvail.getDragAvailabilityCell(occMap, '2026-12-08', 9 * 60);
  assert.equal(tue9.reasonCode, 'commitment-booked');
  assert.equal(tue9.reasonLabel, 'Assessment');
});

// ----- suggestions -----

test('suggestions skip confirmed timed commitments and keep tentative ones with a warning', () => {
  const d = fixture();
  const draft = (date) => ({ ...defaults.newPlannedSession(), id: 'draft', studentIds: ['s1'], start: 8 * 60, minutes: 30, date, everyWeeks: 0, weekdays: [] });

  const wed = schedule.suggestSessionStarts(d, draft('2026-12-09'), { asOf: '2026-12-07', maxSearchDays: 0, limit: 40, maxPerDay: 40 });
  const wedStarts = wed.suggestions.map((s) => s.start);
  assert.ok(!wedStarts.includes(10 * 60) && !wedStarts.includes(9 * 60 + 45), 'confirmed ARD 10:00–10:30 rules out overlapping starts');
  assert.ok(wedStarts.includes(10 * 60 + 30), 'right after the ARD is offered');
  assert.ok(wed.suggestions.every((s) => !s.warnings));
  assert.match(wed.scope, /timed meetings/);

  const thu = schedule.suggestSessionStarts(d, draft('2026-12-10'), { asOf: '2026-12-07', maxSearchDays: 0, limit: 40, maxPerDay: 40 });
  const at13 = thu.suggestions.find((s) => s.start === 13 * 60);
  assert.ok(at13, 'a tentative ARD does not hide the time');
  assert.equal(at13.warnings.length, 1);
  assert.match(at13.warnings[0], / · Tentative ARD \(Theo N\.\): 1:00–1:30$/);
  assert.ok(!thu.suggestions.find((s) => s.start === 10 * 60).warnings);

  // Repeating drafts check commitments on each verified occurrence.
  const weekly = { ...draft('2026-12-09'), everyWeeks: 1, weekdays: ['wed'] };
  const rep = schedule.suggestSessionStarts(d, weekly, { asOf: '2026-12-07', maxSearchDays: 0, limit: 40, maxPerDay: 40 });
  assert.ok(!rep.suggestions.some((s) => s.start === 10 * 60));
});
