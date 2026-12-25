// Reports and spreadsheet export: who and what is included, what initials mode hides, and safe CSV.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, reports, defaults;
before(async () => {
  loader = await createTestLoader();
  [reports, defaults] = await Promise.all([loader.loadLib('reports'), loader.loadLib('defaults')]);
});
after(() => loader.close());

const NOW = new Date(2026, 11, 10);
function sample() {
  const d = defaults.emptyData();
  const s = (id, firstName, lastName, x = {}) => ({ ...defaults.newStudent(), id, firstName, lastName, dob: '2018-04-09', idNumber: '55512', teacher: 'Ms. Alder', ...x });
  d.students = [s('s1', 'Ana', 'Reyes', { caregiver1: { name: 'Rosa Reyes', phone: '', email: '' } }), s('s2', 'Leo', 'Marsh'), s('s3', 'Old', 'Student', { dismissed: true })];
  d.goals = [{ id: 'g1', studentId: 's1', goal: 'Goal 1', nickname: '/s/', start: '', end: '', fullGoal: '80% accuracy', status: 'Active', sessionWording: '', objectives: [{ id: 'o1', text: 'Start of words', notes: '', status: 'Active' }] }];
  const log = (id, studentId, date, x = {}) => ({ id, billed: false, date, studentId, attendance: 'Present', setting: 'Group', minutes: 30, goals: [], notes: '', groupNotes: '', groupId: `grp-${date}`, ...x });
  d.sessionLogs = [
    log('l1', 's1', '2026-10-01', { goals: [{ goalId: 'g1', score: '8/10', level: 'Word', rating: '', support: '', objectives: [{ objectiveId: 'o1', score: '50%', notes: '' }] }], groupNotes: 'Ana and Leo played a game' }),
    log('l2', 's2', '2026-10-01'),
    log('l3', 's1', '2026-11-01', { attendance: 'Student Absent' }),
    log('l4', 's1', '2026-03-01'),
  ];
  d.initialEvals = [{ ...defaults.newInitialEval(), id: 'e1', firstName: 'Ana', lastName: 'Reyes', addedStudentId: 's1' }];
  d.caregiverContacts = [
    { id: 'c1', date: '2026-10-02', person: 's1', contactType: 'Phone', notes: '=SUM(A1)' },
    { id: 'c2', date: '2026-10-03', person: 'e1', contactType: 'Email', notes: 'Before the caseload' },
    { id: 'c3', date: '2026-10-04', person: 's2', contactType: 'Phone', notes: '- said "yes", twice' },
  ];
  d.staff = [{ id: 't1', name: 'Dana Fox', position: 'Teacher', room: '', ext: '', email: '' }];
  d.staffContacts = [{ id: 'k1', date: '2026-10-05', staffId: 't1', contactType: 'Email', notes: 'Hi' }];
  return d;
}
const opts = (over = {}) => ({ who: [], from: '2026-08-01', to: '2027-06-30', initials: false, details: true, summary: true, chart: true, scores: true, groupNotes: false, contactType: '', rows: 6, ...over });
const build = (id, over) => reports.buildReport(sample(), id, opts(over), NOW);

test('every report builds, empty and with data, and student reports ask for a student first', () => {
  for (const g of reports.REPORT_GROUPS)
    for (const def of g.reports) {
      const none = reports.buildReport(defaults.emptyData(), def.id, opts(), NOW);
      assert.ok(none.empty, def.id);
      assert.equal(none.csv, null, def.id);
      const r = build(def.id);
      if (def.who === 'student') assert.match(r.empty, /Choose one or more students/);
      assert.ok(def.id === 'schedule' || build(def.id, { who: [def.who === 'staff' ? 't1' : 's1'] }).sheets.length, def.id);
    }
});

test('contact logs filter by person, type and date, and keep contacts from before the caseload', () => {
  assert.equal(build('caregiverContacts').csv.rows.length, 3);
  assert.deepEqual(build('caregiverContacts', { who: ['s1'] }).csv.rows.map((r) => r[0]), ['2026-10-02', '2026-10-03']);
  assert.equal(build('caregiverContacts', { contactType: 'Phone' }).csv.rows.length, 2);
  assert.equal(build('caregiverContacts', { from: '2026-10-04' }).csv.rows.length, 1);
  assert.deepEqual(build('staffContacts').csv.rows[0].slice(1, 4), ['Dana Fox', 'Teacher', 'Email']);
});

test('initials mode leaves names, birthdays, ID numbers and family off every student report', () => {
  for (const id of ['progress', 'attendance', 'glance', 'dates', 'sessionData', 'caregiverContacts', 'dataSheet', 'sessions']) {
    const r = build(id, { who: ['s1'], initials: true });
    const text = JSON.stringify([r.sheets, r.csv]);
    assert.ok(text.includes('A.R.'), id);
    assert.doesNotMatch(text, /Ana|Reyes|Rosa|55512|4\/9\/2018|2018-04-09|Ms\. Alder/, id);
  }
});

test('group notes, which can name other students, stay out unless asked for', () => {
  assert.doesNotMatch(JSON.stringify(build('sessions', { who: ['s1'] })), /played a game/);
  assert.match(JSON.stringify(build('sessions', { who: ['s1'], groupNotes: true })), /played a game/);
  assert.doesNotMatch(JSON.stringify(build('sessionData')), /played a game/);
  assert.match(JSON.stringify(build('sessionData', { groupNotes: true })), /played a game/);
});

test('attendance and progress count only the dates asked for', () => {
  const a = build('attendance', { who: ['s1'] });
  assert.deepEqual(Object.fromEntries(a.sheets[0].blocks[0].items), { Attended: '1 session', 'Of those, makeups': '0', Missed: 'Student Absent 1', 'Minutes served': '30' });
  // R18-01: Attendance CSV leaves Minutes blank for missed sessions, matching the printed table and Minutes served total
  assert.deepEqual(a.csv.rows, [
    ['2026-10-01', 'Ana Reyes', 'Present', 'Group', '30'],
    ['2026-11-01', 'Ana Reyes', 'Student Absent', 'Group', ''],
  ]);
  const p = JSON.stringify(build('progress', { who: ['s1'] }));
  assert.match(p, /80% from 1 score/);
  assert.match(p, /"Start of words","Active","50%","1"/);
});

test('session data: one row per goal, group size counted, all columns filled', () => {
  const { columns, rows } = build('sessionData').csv;
  assert.equal(rows.length, 3);
  for (const r of rows) assert.equal(r.length, columns.length);
  const at = (l) => columns.findIndex((c) => c.label === l);
  const ana = rows.find((r) => r[at('Goal')]);
  assert.deepEqual([ana[at('Percent')], ana[at('Score')]], ['80', '8/10']);
  assert.equal(ana[at('Group size')], '2');
  assert.match(ana[at('Progress note')], /^Ana participated/);
  const absent = rows.find((r) => r[at('Attendance')] === 'Student Absent');
  assert.deepEqual([absent[at('Minutes')], absent[at('Group size')], absent[at('Progress note')]], ['', '', '']);
  assert.equal(build('sessionData', { who: ['s2'] }).csv.rows.length, 1);
});

test('CSV quotes text and never hands a spreadsheet a formula', () => {
  const csv = reports.toCsv({ columns: [{ label: 'A' }, { label: 'B' }], rows: [['=SUM(A1)', '-5'], ['- said "yes", twice', 'two\nlines']] });
  assert.equal(csv, '﻿A,B\r\n\'=SUM(A1),-5\r\n"\'- said ""yes"", twice","two\nlines"\r\n');
});

test('the gradient partner suits any accent, including custom and malformed ones', () => {
  const { washPartner, ACCENT_PRESETS } = defaults;
  for (const p of ACCENT_PRESETS) assert.equal(washPartner(p.color.toLowerCase()), p.wash, p.name);
  const of = (name) => ACCENT_PRESETS.find((p) => p.name === name).wash;
  assert.equal(washPartner('#1e6fd0'), of('Ocean'));
  assert.equal(washPartner('#808080'), of('Slate'));
  assert.equal(washPartner(''), of('Violet'));
});

test('who-picker helpers format short, wide, and duplicate labels and selection summaries', () => {
  assert.deepEqual(reports.splitPersonLabel('Li Wu'), { name: 'Li Wu', tag: '' });
  assert.deepEqual(reports.splitPersonLabel('Emma Garcia (5th)'), { name: 'Emma Garcia', tag: '(5th)' });
  assert.deepEqual(reports.splitPersonLabel('Alexandria Montgomery-Vasquez (5th, dismissed)'), {
    name: 'Alexandria Montgomery-Vasquez',
    tag: '(5th, dismissed)',
  });
  assert.deepEqual(reports.splitPersonLabel('Dana Fox (Teacher)'), { name: 'Dana Fox', tag: '(Teacher)' });

  assert.equal(reports.whoSummary('student', []), 'Nobody picked yet');
  assert.equal(reports.whoSummary('caseload', []), 'All active students');
  assert.equal(reports.whoSummary('person', []), 'All students');
  assert.equal(reports.whoSummary('staff', []), 'All staff');
  assert.equal(reports.whoSummary('student', ['Li Wu', 'Bo Kim']), 'Li Wu, Bo Kim');
  assert.equal(
    reports.whoSummary('student', ['Li Wu', 'Bo Kim', 'Emma Garcia (3rd)', 'Emma Garcia (5th)']),
    '4 selected · Li Wu, Bo Kim and 2 more',
  );

  // Selecting shown preserves existing picks; repeating deselects only the shown subset.
  assert.deepEqual(reports.toggleShownIds(['s1'], ['s2', 's3']), ['s1', 's2', 's3']);
  assert.deepEqual(reports.toggleShownIds(['s1', 's2', 's3'], ['s2', 's3']), ['s1']);
  assert.deepEqual(reports.toggleShownIds(['s1'], []), ['s1']);
});

test('multi-student reports preserve same-date log order, goal date windows, enrollment, and privacy', () => {
  const d = sample();
  d.students.push({
    ...defaults.newStudent(),
    id: 's4',
    firstName: 'Maya',
    lastName: 'Zuniga',
    dob: '2019-02-14',
    idNumber: '88899',
    teacher: 'Mr. Birch',
    enrolled: true,
    enrolledDate: '2027-01-15',
    serviceMinutes: 30,
    sessionsPerPeriod: 2,
    perPeriod: 'Week',
  });
  d.goals.push({
    id: 'g2',
    studentId: 's1',
    goal: 'Goal 2',
    nickname: '/r/',
    start: '2026-10-15',
    end: '2026-10-31',
    fullGoal: '80% accuracy',
    status: 'Active',
    sessionWording: '',
    objectives: [{ id: 'o2', text: 'Vocalic /r/', notes: '', status: 'Active' }],
  });
  // Deliberately unsorted, with multiple same-date sessions for s1 and s2 plus an out-of-range log.
  const log = (id, studentId, date, x = {}) => ({
    id, billed: false, date, studentId, attendance: 'Present', setting: 'Individual', minutes: 20, goals: [], notes: '', groupNotes: '', groupId: '', ...x,
  });
  d.sessionLogs = [
    log('late', 's1', '2026-10-20', { notes: 'Late Oct', goals: [{ goalId: 'g2', score: '9/10', level: 'Word', rating: '', support: '', objectives: [{ objectiveId: 'o2', score: '90%', notes: 'Strong' }] }] }),
    log('same-1', 's1', '2026-10-10', { notes: 'Morning slot', minutes: 25, groupNotes: 'With Leo Marsh' }),
    log('s2-same-1', 's2', '2026-10-10', { notes: 'First slot', minutes: 15 }),
    log('same-2', 's1', '2026-10-10', { attendance: 'Makeup', notes: 'Afternoon makeup', minutes: 15 }),
    log('early', 's1', '2026-10-01', { notes: 'Early Oct', goals: [{ goalId: 'g2', score: '2/10', level: 'Word', rating: '', support: '', objectives: [{ objectiveId: 'o2', score: '20%', notes: 'Before goal start' }] }] }),
    log('s2-same-2', 's2', '2026-10-10', { attendance: 'Student Absent', notes: 'Second slot', minutes: null }),
    log('s4-pre', 's4', '2026-10-12', { notes: 'Pre-enrollment check', minutes: 30 }),
    log('blank-date', 's1', '', { notes: 'No date' }),
  ];

  const multi = opts({ who: ['s1', 's2', 's4'] });

  // Sessions: students sorted by last name (Leo Marsh, Ana Reyes, Maya Zuniga); same-date logs keep original order.
  const ses = reports.buildReport(d, 'sessions', multi, NOW);
  assert.deepEqual(ses.sheets.map((sh) => sh.subject), ['Leo Marsh', 'Ana Reyes', 'Maya Zuniga']);
  const anaCsv = ses.csv.rows.filter((r) => r[1] === 'Ana Reyes');
  assert.deepEqual(anaCsv.map((r) => [r[0], r[6]]), [
    ['2026-10-01', 'Early Oct'],
    ['2026-10-10', 'Morning slot'],
    ['2026-10-10', 'Afternoon makeup'],
    ['2026-10-20', 'Late Oct'],
  ]);
  const leoCsv = ses.csv.rows.filter((r) => r[1] === 'Leo Marsh');
  assert.deepEqual(leoCsv.map((r) => [r[0], r[6]]), [
    ['2026-10-10', 'First slot'],
    ['2026-10-10', 'Second slot'],
  ]);

  // Attendance: same-date ordering and makeup/absent totals match per student.
  const att = reports.buildReport(d, 'attendance', multi, NOW);
  const anaAttRows = att.csv.rows.filter((r) => r[1] === 'Ana Reyes');
  assert.deepEqual(anaAttRows.map((r) => [r[0], r[2], r[4]]), [
    ['2026-10-01', 'Present', '20'],
    ['2026-10-10', 'Present', '25'],
    ['2026-10-10', 'Makeup', '15'],
    ['2026-10-20', 'Present', '20'],
  ]);
  const leoAttSheet = att.sheets.find((sh) => sh.subject === 'Leo Marsh');
  assert.deepEqual(Object.fromEntries(leoAttSheet.blocks[0].items), {
    Attended: '1 session',
    'Of those, makeups': '0',
    Missed: 'Student Absent 1',
    'Minutes served': '15',
  });

  // Progress: goal start/end window filters both goal scores and objective averages (only 2026-10-20 counts for g2).
  const prog = reports.buildReport(d, 'progress', multi, NOW);
  const anaProgText = JSON.stringify(prog.sheets.find((sh) => sh.subject === 'Ana Reyes'));
  assert.match(anaProgText, /"Vocalic \/r\/","Active","90%","1"/);
  assert.doesNotMatch(anaProgText, /20%/);

  // Session data: sorted by date, then student name, with same-date order preserved for the same student.
  const sd = reports.buildReport(d, 'sessionData', opts(), NOW);
  assert.deepEqual(sd.csv.rows.map((r) => [r[0], r[1], r[17]]), [
    ['2026-10-01', 'Ana Reyes', 'Early Oct'],
    ['2026-10-10', 'Ana Reyes', 'Morning slot'],
    ['2026-10-10', 'Ana Reyes', 'Afternoon makeup'],
    ['2026-10-10', 'Leo Marsh', 'First slot'],
    ['2026-10-10', 'Leo Marsh', 'Second slot'],
    ['2026-10-12', 'Maya Zuniga', 'Pre-enrollment check'],
    ['2026-10-20', 'Ana Reyes', 'Late Oct'],
  ]);

  // Enrollment: future-enrolled s4 is excluded from serviceTime owed rows as of NOW (2026-12-10).
  const st = reports.buildReport(d, 'serviceTime', opts(), NOW);
  assert.ok(!st.csv || !st.csv.rows.some((r) => r[0] === 'Maya Zuniga'));

  // Privacy across multiple students: initials + groupNotes=false hides names, DOB, ID, teacher, and group notes.
  for (const id of ['sessions', 'attendance', 'progress', 'sessionData']) {
    const priv = reports.buildReport(d, id, { ...multi, initials: true, groupNotes: false }, NOW);
    const blob = JSON.stringify([priv.sheets, priv.csv]);
    assert.ok(blob.includes('A.R.'), id);
    assert.ok(blob.includes('L.M.'), id);
    assert.ok(blob.includes('M.Z.'), id);
    assert.doesNotMatch(blob, /Ana|Reyes|Leo|Marsh|Maya|Zuniga|55512|88899|2018-04-09|2019-02-14|Ms\. Alder|Mr\. Birch|With Leo Marsh/, id);
  }
});
