// Focused regression tests for F4 (promoted initial-eval caregiver contact resolution across
// people, Dashboard, Snapshot pure derivations, Reports, and CaregiverLog) and F15a
// (same-date session log ordering and supported latest rating/support selection).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, defaults, people, dashboard, snapshot, reports, undo, navMod, dialogMod, caregiverLogMod, snapshotPage, logger;

before(async () => {
  globalThis.__TEST_CG_STORE__ = {
    data: null,
    setData: () => {},
    add: () => {},
    patch: () => {},
    remove: () => {},
  };
  loader = await createTestLoader({
    react: true,
    plugins: [
      {
        name: 'test-mock-store-cg',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === '../lib/store' && importer) return '\0test-cg-store';
          return null;
        },
        load(id) {
          if (id === '\0test-cg-store') {
            return `export function useStore() { return globalThis.__TEST_CG_STORE__; }\nexport function openLink() {}\n`;
          }
          return null;
        },
      },
    ],
  });
  [defaults, people, dashboard, snapshot, reports, undo, navMod, dialogMod, caregiverLogMod, snapshotPage, logger] = await Promise.all([
    loader.loadLib('defaults'),
    loader.loadLib('people'),
    loader.loadLib('dashboard'),
    loader.loadLib('snapshot'),
    loader.loadLib('reports'),
    loader.loadLib('undo'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/pages/CaregiverLog.tsx'),
    loader.load('/src/pages/Snapshot.tsx'),
    loader.load('/src/components/LogSession.tsx'),
  ]);
});

after(() => loader.close());

const day = (m, d, y = 2026) => new Date(y, m - 1, d);
const NOW = day(11, 20); // Inside Q2 (2026-10-10 .. 2026-12-18)

function baseData() {
  const d = defaults.emptyData();
  d.settings.tracker = {
    firstMonday: '2026-08-17',
    lastDay: '2027-05-27',
    sessionDays: 5,
    indirectWeeks: [],
    noSchoolWeeks: [],
    noSchoolDays: [],
  };
  d.settings.progressDue = {
    q1: '2026-10-09',
    q2: '2026-12-18',
    q3: '2027-03-05',
    q4: '2027-05-27',
  };
  return d;
}

function makeStudent(id, firstName, lastName, over = {}) {
  return {
    ...defaults.newStudent(),
    id,
    firstName,
    lastName,
    serviceMinutes: 30,
    perPeriod: 'Weekly',
    sessionsPerPeriod: 1,
    caregiver1: { name: 'Parent One', phone: '', email: '' },
    ...over,
  };
}

function makeEval(id, firstName, lastName, over = {}) {
  return {
    ...defaults.newInitialEval(),
    id,
    firstName,
    lastName,
    caregiver1: { name: 'Eval Parent', phone: '', email: '' },
    ...over,
  };
}

function makeContact(id, date, person, contactType = 'Phone Call', notes = '') {
  return { id, date, person, contactType, notes };
}

function renderCaregiverLog(data) {
  globalThis.__TEST_CG_STORE__.data = data;
  const navValue = {
    page: 'caregiverLog',
    params: {},
    go: () => {},
    back: () => {},
    canBack: false,
  };
  return renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: navValue },
        React.createElement(caregiverLogMod.default),
      ),
    ),
  );
}

test('F4: promoted initial-eval caregiver contacts resolve across Dashboard, Snapshot, Reports, and CaregiverLog without mutating raw IDs', () => {
  const d = baseData();
  const ev = makeEval('ev-maya', 'Maya', 'Lopez', {
    grade: '2nd',
    caregiver1: { name: 'Old Eval Name', phone: '', email: '' },
  });
  const otherStu = makeStudent('stu-noah', 'Noah', 'Kim', { grade: '3rd' });
  const preContact = makeContact('c-eval', '2026-10-20', 'ev-maya', 'Phone Call', 'Consent follow-up');
  d.initialEvals = [ev];
  d.students = [otherStu];
  d.caregiverContacts = [preContact];

  // Before promotion: evaluation-only contact
  const preIdx = people.createPersonIndex(d);
  assert.equal(preIdx.canonicalId('ev-maya'), 'ev-maya');
  assert.equal(preIdx.studentId('ev-maya'), null);
  assert.equal(preIdx.samePerson('ev-maya', 'ev-maya'), true);
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(d, { who: 'ev-maya', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    ['c-eval'],
  );

  // Promote Maya from initial eval to caseload student
  const mayaStu = makeStudent('stu-maya', 'Maya', 'Lopez', {
    grade: '2nd',
    caregiver1: { name: 'Elena Lopez', phone: '555-0100', email: '' },
    howAdded: 'My Initial Eval',
    dateAdded: '2026-11-01',
  });
  d.students = [otherStu, mayaStu];
  d.initialEvals = [{ ...ev, addedStudentId: 'stu-maya' }];
  const postContact = makeContact('c-direct', '2026-11-10', 'stu-maya', 'Email', 'Schedule update');
  d.caregiverContacts = [preContact, postContact];

  // Raw persisted contact ID is untouched
  assert.equal(d.caregiverContacts[0].person, 'ev-maya');

  // Unified index resolves promoted eval ID to active student ID
  const idx = people.createPersonIndex(d);
  assert.equal(idx.canonicalId('ev-maya'), 'stu-maya');
  assert.equal(idx.studentId('ev-maya'), 'stu-maya');
  assert.equal(idx.samePerson('ev-maya', 'stu-maya'), true);

  // Dashboard: Maya has Q2 contact via promoted ev-maya even if direct contact is removed
  const dashOnlyEvalContact = dashboard.computeDashboard(
    { ...d, caregiverContacts: [preContact] },
    NOW,
  );
  assert.deepEqual(
    dashOnlyEvalContact.noContact.map((x) => x.studentId),
    ['stu-noah'],
  );

  // Snapshot pure derivations: studentCaregiverContacts and computeSnapshot include both contacts
  const allMayaContacts = snapshot.studentCaregiverContacts(d, 'stu-maya');
  assert.deepEqual(
    allMayaContacts.map((c) => c.id),
    ['c-direct', 'c-eval'],
  );
  const snap = snapshot.computeSnapshot(d, 'stu-maya', 'q2', NOW);
  assert.equal(snap.contactsInRange, 2);
  assert.equal(snap.recentContacts.length, 2);
  assert.match(snap.recentContacts[1], /Elena Lopez/);

  globalThis.__TEST_CG_STORE__.data = d;
  for (const tab of ['overview', 'contacts']) {
    const snapshotHtml = renderToStaticMarkup(
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'caseload', params: { tab, period: 'q2' }, go: () => {} } },
        React.createElement(
          dialogMod.DialogProvider,
          null,
          React.createElement(logger.LogSessionProvider, null, React.createElement(snapshotPage.StudentSnapshot, { studentId: 'stu-maya' })),
        ),
      ),
    );
    assert.match(snapshotHtml, /Consent follow-up/);
    assert.match(snapshotHtml, /Schedule update/);
  }

  // Reports: caregiverContacts filtered by stu-maya includes both promoted and direct contacts
  const rep = reports.buildReport(
    d,
    'caregiverContacts',
    { who: ['stu-maya'], from: '2026-08-17', to: '2026-12-18', initials: false, contactType: '', rows: 10, details: false, summary: false, chart: false, scores: false, groupNotes: false },
    NOW,
  );
  assert.equal(rep.csv.rows.length, 2);

  // CaregiverLog: filtering by stu-maya returns both promoted ev-maya and direct stu-maya contacts
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(d, { who: 'stu-maya', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    ['c-direct', 'c-eval'],
  );
  // Feed search matches resolved caregiver name from student record
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(d, { who: '', typeFilter: '', query: 'elena lopez', view: 'feed' }).map((c) => c.id),
    ['c-direct', 'c-eval'],
  );

  // CaregiverLog SSR render: table select displays resolved student option (not raw ev-maya ID) + accessible labels
  const html = renderCaregiverLog(d);
  assert.doesNotMatch(html, /<option value="ev-maya">ev-maya<\/option>/);
  assert.match(html, /aria-label="Filter by student"/);
  assert.match(html, /aria-label="Filter by contact type"/);
  assert.match(html, /aria-label="Student for Maya Lopez"/);
  assert.match(html, /aria-label="Delete Maya Lopez&#x27;s caregiver contact"/);
  // Persisted contact still untouched after render
  assert.equal(d.caregiverContacts[0].person, 'ev-maya');
});

test('F4: preserves duplicate same-name IDs, evaluation-only contacts, dangling addedStudentId, and legacy unmapped IDs', () => {
  const d = baseData();
  const stuA = makeStudent('stu-emma-2', 'Emma', 'Garcia', { grade: '2nd', caregiver1: { name: 'Caregiver 2nd', phone: '', email: '' } });
  const stuB = makeStudent('stu-emma-5', 'Emma', 'Garcia', { grade: '5th', caregiver1: { name: 'Caregiver 5th', phone: '', email: '' } });
  const evPromoted = makeEval('ev-emma-2', 'Emma', 'Garcia', { grade: '2nd', addedStudentId: 'stu-emma-2' });
  const evPending = makeEval('ev-emma-k', 'Emma', 'Garcia', { grade: 'K', addedStudentId: '' });
  const evDangling = makeEval('ev-dangling', 'Sam', 'Lee', { grade: '1st', addedStudentId: 'stu-missing' });

  d.students = [stuA, stuB];
  d.initialEvals = [evPromoted, evPending, evDangling];
  d.caregiverContacts = [
    makeContact('c-promoted', '2026-10-22', 'ev-emma-2', 'Phone Call', '2nd grade Emma'),
    makeContact('c-pending', '2026-10-23', 'ev-emma-k', 'Email', 'K eval Emma'),
    makeContact('c-dangling', '2026-10-24', 'ev-dangling', 'Email', 'Dangling eval'),
    makeContact('c-legacy', '2026-10-25', 'legacy-orphan-id', 'Note', 'Old unmapped record'),
    makeContact('c-blank', '2026-10-26', '', 'Note', 'Blank person'),
  ];

  const idx = people.createPersonIndex(d);
  assert.equal(idx.studentId('ev-emma-2'), 'stu-emma-2');
  assert.equal(idx.samePerson('ev-emma-2', 'stu-emma-2'), true);
  assert.equal(idx.samePerson('ev-emma-2', 'stu-emma-5'), false);
  assert.equal(idx.samePerson('ev-emma-k', 'stu-emma-2'), false);
  assert.equal(idx.studentId('ev-emma-k'), null);
  assert.equal(idx.canonicalId('ev-emma-k'), 'ev-emma-k');
  assert.equal(idx.studentId('ev-dangling'), null);
  assert.equal(idx.canonicalId('ev-dangling'), 'ev-dangling');
  assert.equal(idx.studentId('legacy-orphan-id'), null);
  assert.equal(idx.canonicalId('legacy-orphan-id'), 'legacy-orphan-id');
  assert.equal(idx.samePerson('legacy-orphan-id', 'stu-emma-2'), false);
  assert.equal(idx.samePerson('', 'stu-emma-2'), false);

  // Dashboard: 5th-grade Emma is STILL in noContact even though 2nd-grade Emma was contacted
  const dash = dashboard.computeDashboard(d, NOW);
  assert.deepEqual(
    dash.noContact.map((x) => x.studentId),
    ['stu-emma-5'],
  );

  // Snapshot pure derivations stay strictly scoped by ID
  assert.deepEqual(snapshot.studentCaregiverContacts(d, 'stu-emma-2').map((c) => c.id), ['c-promoted']);
  assert.deepEqual(snapshot.studentCaregiverContacts(d, 'stu-emma-5').map((c) => c.id), []);

  // CaregiverLog filter isolates each duplicate same-name person
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(d, { who: 'stu-emma-2', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    ['c-promoted'],
  );
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(d, { who: 'stu-emma-5', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    [],
  );
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(d, { who: 'ev-emma-k', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    ['c-pending'],
  );

  // CaregiverLog SSR render preserves legacy unmapped ID option without mutating it
  const html = renderCaregiverLog(d);
  assert.match(html, /<option value="legacy-orphan-id" selected="">legacy-orphan-id<\/option>/);
  assert.equal(d.caregiverContacts.find((c) => c.id === 'c-legacy').person, 'legacy-orphan-id');
});

test('F4: preserves dismissal, deletion, and undo semantics for promoted initial-eval contacts', () => {
  const beforeData = baseData();
  const stu = makeStudent('stu-1', 'Liam', 'Chen', { grade: '4th' });
  const ev = makeEval('ev-1', 'Liam', 'Chen', { grade: '4th', addedStudentId: 'stu-1' });
  beforeData.students = [stu];
  beforeData.initialEvals = [ev];
  beforeData.caregiverContacts = [
    makeContact('c-ev', '2026-10-15', 'ev-1', 'Phone Call', 'Pre-caseload'),
    makeContact('c-stu', '2026-11-05', 'stu-1', 'Email', 'On caseload'),
  ];

  // Dismissed student: still resolves ev-1 -> stu-1 in Snapshot/CaregiverLog, excluded from active Dashboard noContact
  const dismissedData = {
    ...beforeData,
    students: [{ ...stu, dismissed: true }],
  };
  assert.deepEqual(snapshot.studentCaregiverContacts(dismissedData, 'stu-1').map((c) => c.id), ['c-stu', 'c-ev']);
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(dismissedData, { who: 'stu-1', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    ['c-stu', 'c-ev'],
  );
  assert.deepEqual(dashboard.computeDashboard(dismissedData, NOW).noContact, []);

  // Delete student: clears ev.addedStudentId, deletes direct c-stu, preserves raw c-ev on initial eval
  const afterDelete = people.deleteStudentData(beforeData, 'stu-1');
  assert.equal(afterDelete.students.length, 0);
  assert.equal(afterDelete.initialEvals[0].addedStudentId, '');
  assert.deepEqual(afterDelete.caregiverContacts.map((c) => c.id), ['c-ev']);
  assert.equal(afterDelete.caregiverContacts[0].person, 'ev-1');
  const delIdx = people.createPersonIndex(afterDelete);
  assert.equal(delIdx.studentId('ev-1'), null);
  assert.equal(delIdx.canonicalId('ev-1'), 'ev-1');
  assert.deepEqual(
    caregiverLogMod.filterCaregiverContacts(afterDelete, { who: 'ev-1', typeFilter: '', query: '', view: 'table' }).map((c) => c.id),
    ['c-ev'],
  );

  // Undo deletion: restores stu-1, ev.addedStudentId, and direct c-stu; c-ev resolves to stu-1 again
  const collections = [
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
  const afterUndo = undo.applyUndo(afterDelete, beforeData, afterDelete, collections);
  assert.equal(afterUndo.students.length, 1);
  assert.equal(afterUndo.initialEvals[0].addedStudentId, 'stu-1');
  assert.deepEqual(snapshot.studentCaregiverContacts(afterUndo, 'stu-1').map((c) => c.id), ['c-stu', 'c-ev']);
  assert.deepEqual(
    dashboard.computeDashboard({ ...afterUndo, caregiverContacts: [afterUndo.caregiverContacts.find((c) => c.id === 'c-ev')] }, NOW).noContact,
    [],
  );
});

test('F15a: selects latest supported rating and support consistently with same-date log ordering without invalid/blank shadowing', () => {
  const d = baseData();
  d.students = [makeStudent('stu-1', 'Maya', 'Lopez')];
  d.goals = [
    {
      ...defaults.newGoal(),
      id: 'g-1',
      studentId: 'stu-1',
      goal: 'Goal 1',
      nickname: '/r/ words',
      fullGoal: 'Produce /r/ in words with 80% accuracy.',
      status: 'Active',
    },
  ];

  const makeLog = (id, date, goals) => ({
    id,
    billed: false,
    date,
    studentId: 'stu-1',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 30,
    goals: goals.map((g) => ({
      goalId: 'g-1',
      score: g.score ?? '80%',
      level: g.level ?? 'Word',
      rating: g.rating ?? '',
      support: g.support ?? '',
    })),
    notes: '',
    groupNotes: '',
    groupId: '',
  });

  // 1. Same-date logs follow established array/appended order (later same-day log wins)
  d.sessionLogs = [
    makeLog('l-morning', '2026-10-15', [{ score: '60%', rating: 'Emerging', support: 'Maximal' }]),
    makeLog('l-afternoon', '2026-10-15', [{ score: '80%', rating: 'Progressing', support: 'Minimal' }]),
  ];
  let [g] = snapshot.goalSummaries(d, 'stu-1', 'Maya', { from: '2026-10-10', to: '2026-12-18' });
  assert.equal(g.latestRating, 'Progressing');
  assert.equal(g.latestSupport, 'Minimal');
  assert.match(g.comment, /Most recent data reflect minimal support\./);

  // 2. Partial metadata on later same-date log updates only the populated supported field
  d.sessionLogs = [
    makeLog('l-1', '2026-10-15', [{ score: '70%', rating: 'Progressing', support: 'Moderate' }]),
    makeLog('l-2', '2026-10-15', [{ score: '90%', rating: '', support: 'Independent' }]),
  ];
  [g] = snapshot.goalSummaries(d, 'stu-1', 'Maya', { from: '2026-10-10', to: '2026-12-18' });
  assert.equal(g.latestRating, 'Progressing');
  assert.equal(g.latestSupport, 'Independent');
  assert.match(g.comment, /Most recent data reflect independent performance\./);

  // 3. Invalid, whitespace-only, blank, or malformed-date records do NOT shadow a valid prior record
  d.sessionLogs = [
    makeLog('l-valid', '2026-10-15', [{ score: '85%', rating: ' nearly mastered ', support: ' minimal ' }]),
    makeLog('l-same-day-bad', '2026-10-15', [{ score: '85%', rating: '   ', support: 'N/A' }]),
    makeLog('l-later-bad', '2026-10-20', [{ score: '90%', rating: 'Bogus Rating', support: '   ' }]),
    makeLog('l-malformed-date', '2026-10-32', [{ score: '50%', rating: 'Emerging', support: 'Maximal' }]),
  ];
  [g] = snapshot.goalSummaries(d, 'stu-1', 'Maya', { from: '2026-10-10', to: '2026-12-18' });
  assert.equal(g.latestRating, 'Nearly Mastered');
  assert.equal(g.latestSupport, 'Minimal');

  // 4. Out-of-order calendar dates still pick the chronologically latest date (and latest same-date slot)
  d.sessionLogs = [
    makeLog('l-late', '2026-11-01', [
      { score: '80%', rating: 'Progressing', support: 'Moderate' },
      { score: '90%', rating: 'Nearly Mastered', support: 'Independent' },
    ]),
    makeLog('l-early', '2026-10-12', [{ score: '50%', rating: 'Emerging', support: 'Maximal' }]),
  ];
  [g] = snapshot.goalSummaries(d, 'stu-1', 'Maya', { from: '2026-10-10', to: '2026-12-18' });
  assert.equal(g.latestRating, 'Nearly Mastered');
  assert.equal(g.latestSupport, 'Independent');
});
