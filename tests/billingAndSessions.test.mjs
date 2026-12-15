// Regression tests for second-neon audit F7 (Billing July gap, billable predicate, score phrasing)
// and F9 (initial-eval & promoted student resolution, Billing navigation, SessionLogs views/filters).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, billing, dashboard, defaults, dates, navMod, dialogMod, logSessionMod, billingPageMod, sessionLogsPageMod;

before(async () => {
  globalThis.__TEST_BS_STORE__ = {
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
        name: 'test-mock-store-bs',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === '../lib/store' && importer) return '\0test-bs-store';
          return null;
        },
        load(id) {
          if (id === '\0test-bs-store') {
            return `export function useStore() { return globalThis.__TEST_BS_STORE__; }\nexport function openLink() {}\n`;
          }
          return null;
        },
      },
    ],
  });
  [billing, dashboard, defaults, dates, navMod, dialogMod, logSessionMod, billingPageMod, sessionLogsPageMod] =
    await Promise.all([
      loader.loadLib('billing'),
      loader.loadLib('dashboard'),
      loader.loadLib('defaults'),
      loader.loadLib('dates'),
      loader.load('/src/lib/nav.tsx'),
      loader.load('/src/components/Dialog.tsx'),
      loader.load('/src/components/LogSession.tsx'),
      loader.load('/src/pages/Billing.tsx'),
      loader.load('/src/pages/SessionLogs.tsx'),
    ]);
});

after(async () => {
  delete globalThis.__TEST_BS_STORE__;
  await loader.close();
});

function buildFixture(todayIso = '2026-07-15') {
  const data = defaults.emptyData();

  const activeStudent = {
    ...defaults.newStudent(),
    id: 's-active',
    firstName: 'Maya',
    lastName: 'Lopez',
    idNumber: '1001',
    grade: '1st',
    enrolled: true,
    dismissed: false,
  };
  const dismissedStudent = {
    ...defaults.newStudent(),
    id: 's-dismissed',
    firstName: 'Owen',
    lastName: 'Brooks',
    idNumber: '1002',
    grade: '4th',
    enrolled: true,
    dismissed: true,
  };
  const promotedStudent = {
    ...defaults.newStudent(),
    id: 's-promoted',
    firstName: 'Elena',
    lastName: 'Cruz',
    idNumber: '4455',
    grade: '3rd',
    enrolled: true,
    dismissed: false,
    howAdded: 'My Initial Eval',
  };
  const pendingEval = {
    ...defaults.newInitialEval(),
    id: 'ie-pending',
    firstName: 'Noah',
    lastName: 'Patel',
    grade: '2nd',
    addedStudentId: '',
  };
  const promotedEval = {
    ...defaults.newInitialEval(),
    id: 'ie-promoted',
    firstName: 'Elena',
    lastName: 'Cruz',
    grade: '3rd',
    addedStudentId: 's-promoted',
  };

  data.students.push(activeStudent, dismissedStudent, promotedStudent);
  data.initialEvals.push(pendingEval, promotedEval);

  data.sessionLogs.push(
    {
      ...defaults.newSessionLog(),
      id: 'log-july-active',
      date: todayIso,
      studentId: 's-active',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      billed: false,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-july-eval-pending',
      date: todayIso,
      studentId: 'ie-pending',
      attendance: '',
      setting: 'Evaluation',
      minutes: 45,
      billed: false,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-pre-promotion',
      date: todayIso,
      studentId: 'ie-promoted',
      attendance: '',
      setting: 'Evaluation',
      minutes: 40,
      billed: false,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-post-promotion',
      date: todayIso,
      studentId: 's-promoted',
      attendance: 'Makeup',
      setting: 'Individual',
      minutes: 30,
      billed: false,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-orphan',
      date: todayIso,
      studentId: 'orphan-deleted-id',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 20,
      billed: false,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-absent',
      date: todayIso,
      studentId: 's-active',
      attendance: 'Student Absent',
      setting: 'Individual',
      minutes: 0,
      billed: false,
    },
    {
      ...defaults.newSessionLog(),
      id: 'log-already-billed',
      date: todayIso,
      studentId: 's-dismissed',
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      billed: true,
    },
  );

  return data;
}

test('F7: Billing covers Aug–Jul with August rollover and preserves Aug–Jun behavior', () => {
  // July 15, 2026 belongs to the 2025-08 .. 2026-07 billing year (no July gap)
  const july = new Date(2026, 6, 15);
  const julyOpts = billing.monthOptions(july);
  assert.equal(julyOpts.length, 12);
  assert.equal(julyOpts[0].value, '2025-08');
  assert.equal(julyOpts[0].label, 'Aug 2025');
  assert.equal(julyOpts[10].value, '2026-06');
  assert.equal(julyOpts[11].value, '2026-07');
  assert.equal(julyOpts[11].label, 'Jul 2026');
  assert.deepEqual(billing.monthRange(billing.WHOLE_YEAR, july), ['2025-08-01', '2026-07-31']);
  assert.deepEqual(billing.monthRange('2026-07', july), ['2026-07-01', '2026-07-31']);

  // Aug–Jun behavior preserved (same Aug start, plus Jul as 12th month)
  const oct = new Date(2025, 9, 15);
  const jun = new Date(2026, 5, 30);
  assert.deepEqual(billing.monthRange(billing.WHOLE_YEAR, oct), ['2025-08-01', '2026-07-31']);
  assert.deepEqual(billing.monthRange(billing.WHOLE_YEAR, jun), ['2025-08-01', '2026-07-31']);
  assert.equal(billing.monthOptions(oct)[0].value, '2025-08');
  assert.equal(billing.monthOptions(jun)[11].value, '2026-07');

  // August 1 rolls over to the new billing year
  const aug1 = new Date(2026, 7, 1);
  const augOpts = billing.monthOptions(aug1);
  assert.equal(augOpts.length, 12);
  assert.equal(augOpts[0].value, '2026-08');
  assert.equal(augOpts[11].value, '2027-07');
  assert.deepEqual(billing.monthRange(billing.WHOLE_YEAR, aug1), ['2026-08-01', '2027-07-31']);

  // July sessions appear in Billing whole-year, Billing July month, and Dashboard notBilled (absences included: they're billed too)
  const data = buildFixture('2026-07-15');
  const wholeRows = billing.billingRows(data, billing.WHOLE_YEAR, true, july);
  const julyRows = billing.billingRows(data, '2026-07', true, july);
  assert.equal(wholeRows.length, 6);
  assert.equal(julyRows.length, 6);
  assert.deepEqual(wholeRows.filter((r) => r.missed).map((r) => r.id), ['log-absent']);
  assert.equal(dashboard.computeDashboard(data, july).notBilled, wholeRows.length);

  // After August 1 rollover, prior-year July logs fall outside the new billing year
  assert.equal(billing.billingRows(data, billing.WHOLE_YEAR, true, aug1).length, 0);
  assert.equal(dashboard.computeDashboard(data, aug1).notBilled, 0);
});

test('F7: isBillableLog keeps Billing and Dashboard consistent across attendance/setting cases', () => {
  assert.equal(billing.isBillableLog({ studentId: 's1', attendance: 'Present', setting: 'Individual' }), true);
  assert.equal(billing.isBillableLog({ studentId: 's1', attendance: 'Makeup', setting: 'Group' }), true);
  assert.equal(billing.isBillableLog({ studentId: 'ie1', attendance: '', setting: 'Evaluation' }), true);
  assert.equal(billing.isBillableLog({ studentId: 's1', attendance: 'Student Absent', setting: 'Individual' }), false);
  assert.equal(billing.isBillableLog({ studentId: '', attendance: 'Present', setting: 'Individual' }), false);
});

test('F7: scorePhrase handles negative values, decimal fractions, and preserves raw/rich text', () => {
  // Negative values stay raw (never "-500% accuracy" or "-10% accuracy")
  assert.equal(billing.scorePhrase('-5'), '-5');
  assert.equal(billing.scorePhrase('-0.5'), '-0.5');
  assert.equal(billing.scorePhrase('-10%'), '-10%');
  assert.equal(billing.scorePhrase('-1/5'), '-1/5');
  assert.equal(billing.scorePhrase('-0'), '-0');

  // Decimal fractions
  assert.equal(billing.scorePhrase('7.5/10'), '75% accuracy (7.5 of 10 opportunities)');
  assert.equal(billing.scorePhrase('3.5 / 5'), '70% accuracy (3.5 of 5 opportunities)');
  assert.equal(billing.scorePhrase('.5/1'), '50% accuracy (.5 of 1 opportunities)');
  assert.equal(billing.scorePhrase('5/0'), '5/0');
  assert.equal(billing.scorePhrase('5/0.0'), '5/0.0');

  // Existing standard inputs preserved
  assert.equal(billing.scorePhrase('0'), '0% accuracy');
  assert.equal(billing.scorePhrase('0.8'), '80% accuracy');
  assert.equal(billing.scorePhrase('1'), '100% accuracy');
  assert.equal(billing.scorePhrase('80'), '80% accuracy');
  assert.equal(billing.scorePhrase('80%'), '80% accuracy');
  assert.equal(billing.scorePhrase('+80%'), '80% accuracy');
  assert.equal(billing.scorePhrase('80.'), '80% accuracy');
  const tooLarge = '9'.repeat(400);
  assert.equal(billing.scorePhrase(tooLarge), tooLarge);
  assert.equal(billing.scorePhrase(`1/${tooLarge}`), `1/${tooLarge}`);
  assert.equal(billing.scorePhrase('6/8'), '75% accuracy (6 of 8 opportunities)');
  assert.equal(billing.scorePhrase(''), '');

  // Rich text / raw scores preserved unchanged
  assert.equal(billing.scorePhrase('80% with moderate cues'), '80% with moderate cues');
  assert.equal(billing.scorePhrase('3/4 trials with visual cues'), '3/4 trials with visual cues');
  assert.equal(billing.scorePhrase('emerging'), 'emerging');
});

test('F9: Billing resolves initial-eval, promoted student, and orphan rows, filters, and nav contracts', () => {
  const july = new Date(2026, 6, 15);
  const data = buildFixture('2026-07-15');
  const rows = billing.billingRows(data, billing.WHOLE_YEAR, false, july);
  const byId = new Map(rows.map((r) => [r.id, r]));

  // Active caseload student -> caseload { studentId }
  const activeRow = byId.get('log-july-active');
  assert.equal(activeRow.student, 'Maya Lopez');
  assert.equal(activeRow.idNumber, '1001');
  assert.equal(activeRow.grade, '1st');
  assert.deepEqual(activeRow.nav, { page: 'caseload', params: { studentId: 's-active' } });

  // Pending initial eval -> initialEvals { evalId }
  const pendingRow = byId.get('log-july-eval-pending');
  assert.equal(pendingRow.student, 'Noah Patel');
  assert.equal(pendingRow.idNumber, '');
  assert.equal(pendingRow.grade, '2nd');
  assert.deepEqual(pendingRow.nav, { page: 'initialEvals', params: { evalId: 'ie-pending' } });

  // Promoted initial eval log -> resolves to promoted caseload student { studentId: 's-promoted' }
  const promotedPreRow = byId.get('log-pre-promotion');
  assert.equal(promotedPreRow.student, 'Elena Cruz');
  assert.equal(promotedPreRow.idNumber, '4455');
  assert.equal(promotedPreRow.grade, '3rd');
  assert.deepEqual(promotedPreRow.nav, { page: 'caseload', params: { studentId: 's-promoted' } });

  // Orphan ID -> unresolved, nav is null (no broken link)
  const orphanRow = byId.get('log-orphan');
  assert.equal(orphanRow.student, '');
  assert.equal(orphanRow.nav, null);

  // Filter matching handles pending evals, promoted student unifying old+new logs, and excludes orphans
  assert.equal(billing.matchesPersonFilter(data, 'ie-pending', 'ie-pending'), true);
  assert.equal(billing.matchesPersonFilter(data, 'ie-promoted', 's-promoted'), true);
  assert.equal(billing.matchesPersonFilter(data, 's-promoted', 's-promoted'), true);
  assert.equal(billing.matchesPersonFilter(data, 'orphan-deleted-id', 'orphan-deleted-id'), false);
  assert.equal(billing.matchesPersonFilter(data, 'orphan-deleted-id', 's-active'), false);
});

test('F9: SessionLogs options, labels, and rendered views resolve pending/promoted evals without exposing orphans', () => {
  const todayIso = dates.todayISO();
  const data = buildFixture(todayIso);

  // Options order: active students -> dismissed students -> pending initial evals (no promoted duplicate, no orphan)
  const opts = sessionLogsPageMod.sessionPersonOptions(data);
  const values = opts.map((o) => o.value);
  assert.deepEqual(values, ['s-promoted', 's-active', 's-dismissed', 'ie-pending']);
  assert.ok(opts.find((o) => o.value === 's-dismissed').label.includes('dismissed'));
  assert.ok(opts.find((o) => o.value === 'ie-pending').label.includes('initial eval'));
  assert.equal(values.includes('ie-promoted'), false);
  assert.equal(values.includes('orphan-deleted-id'), false);

  // Labels resolve pending & promoted evals in full and short forms, and leave orphans empty
  assert.equal(sessionLogsPageMod.sessionPersonLabel(data, 'ie-pending', false), 'Noah Patel');
  assert.equal(sessionLogsPageMod.sessionPersonLabel(data, 'ie-pending', true), 'Noah P.');
  assert.equal(sessionLogsPageMod.sessionPersonLabel(data, 'ie-promoted', false), 'Elena Cruz');
  assert.equal(sessionLogsPageMod.sessionPersonLabel(data, 'ie-promoted', true), 'Elena C.');
  assert.equal(sessionLogsPageMod.sessionPersonLabel(data, 'orphan-deleted-id', false), '');

  // Render Billing and SessionLogs with mocked store/nav/dialog/logSession contexts
  globalThis.__TEST_BS_STORE__ = {
    data,
    setData: () => {},
    add: () => {},
    patch: () => {},
    remove: () => {},
  };

  const navValue = { page: 'billing', params: {}, go: () => {} };
  const billingHtml = renderToStaticMarkup(
    React.createElement(
      navMod.NavCtx.Provider,
      { value: navValue },
      React.createElement(
        dialogMod.DialogProvider,
        null,
        React.createElement(
          logSessionMod.LogSessionProvider,
          { onOpen: () => {} },
          React.createElement(billingPageMod.default),
        ),
      ),
    ),
  );
  assert.ok(billingHtml.includes('Noah Patel'));
  assert.ok(billingHtml.includes('Elena Cruz'));
  assert.ok(billingHtml.includes('Noah Patel (initial eval)'));
  assert.ok(billingHtml.includes('Owen Brooks (dismissed)'));
  assert.equal(billingHtml.includes('orphan-deleted-id'), false);

  const sessionsHtml = renderToStaticMarkup(
    React.createElement(
      navMod.NavCtx.Provider,
      { value: { page: 'sessionLogs', params: {}, go: () => {} } },
      React.createElement(
        dialogMod.DialogProvider,
        null,
        React.createElement(
          logSessionMod.LogSessionProvider,
          { onOpen: () => {} },
          React.createElement(sessionLogsPageMod.default),
        ),
      ),
    ),
  );
  assert.ok(sessionsHtml.includes('Noah Patel'));
  assert.ok(sessionsHtml.includes('Elena Cruz'));
  assert.ok(sessionsHtml.includes('Noah Patel (initial eval)'));
  assert.ok(sessionsHtml.includes('Owen Brooks (dismissed)'));
  assert.equal(sessionsHtml.includes('orphan-deleted-id'), false);
});

test('Sessions lists unfinished sessions that can be resumed, without their notes, and nothing when there are none', () => {
  const todayIso = dates.todayISO();
  const data = buildFixture(todayIso);
  const render = () => {
    globalThis.__TEST_BS_STORE__ = { data, setData: () => {}, add: () => {}, patch: () => {}, remove: () => {} };
    return renderToStaticMarkup(
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'sessionLogs', params: {}, go: () => {} } },
        React.createElement(
          dialogMod.DialogProvider,
          null,
          React.createElement(logSessionMod.LogSessionProvider, null, React.createElement(sessionLogsPageMod.default)),
        ),
      ),
    );
  };
  const draft = (id, studentIds, over = {}, attendance = 'Present') => ({
    id, activeIdx: 0, skippedGoals: [], skippedObjectives: [], removed: [],
    draft: {
      groupId: '', date: todayIso, setting: '', minutes: null, groupNotes: 'PRIVATE group note', originalIds: [],
      entries: studentIds.map((studentId) => ({ logId: null, billed: false, studentId, attendance, goals: [], notes: 'PRIVATE note' })),
      ...over,
    },
  });
  const resumes = (html) => [...html.matchAll(/aria-label="Resume ([^"]*)"/g)].map((m) => m[1]);

  // No drafts, or only drafts whose students are gone: no module.
  assert.equal(render().includes('data-area="drafts"'), false);
  data.sessionDrafts = [draft('gone', ['deleted'])];
  assert.equal(render().includes('data-area="drafts"'), false);

  data.sessionDrafts = [draft('one', ['s-active', 'ie-pending', 'deleted'], { setting: 'Group' })];
  let html = render();
  assert.ok(html.includes('Unfinished session<'));
  assert.deepEqual(resumes(html), ['Maya L., Noah P., Today · Group']);
  assert.equal(html.includes('PRIVATE'), false);

  data.sessionDrafts = [
    draft('a', ['s-active'], { date: '2026-03-03' }, 'Makeup'),
    draft('b', ['ie-promoted'], { date: '' }),
    draft('c', ['s-active'], { date: '2026-03-04', originalIds: ['log-x'] }),
    draft('d', ['ie-pending']),
    draft('e', ['s-promoted']),
  ];
  html = render();
  assert.ok(html.includes('5 unfinished sessions'));
  assert.deepEqual(resumes(html), [
    'Maya L., Tue 3/3 · Makeup',
    'Elena C., No date',
    'Maya L., Wed 3/4 · Editing a logged session',
    'Noah P., Today',
  ]);
  assert.ok(html.includes('Show all (5)'));
});
