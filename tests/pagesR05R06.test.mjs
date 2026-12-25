// Focused behavioral regression tests for R05-03..06 and R06-01..08.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader;
let customizeMod, availabilityMod, billingMod, progressReportsMod, goalsMod, initialEvalsMod, iepMeetingsMod, reportsMod;
let pageMod, navMod, dialogMod, logSessionMod, defaultsMod, datesMod;

function renderWithProviders(element, navValue = { page: 'dashboard', params: {}, go: () => {} }) {
  return renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: navValue },
        React.createElement(logSessionMod.LogSessionProvider, null, element),
      ),
    ),
  );
}

before(async () => {
  globalThis.__TEST_R05_R06_STORE__ = {
    data: null,
    add: () => {},
    patch: () => {},
    remove: () => {},
    setData: () => true,
    setSettings: () => {},
    replaceAll: async () => null,
    loadFailed: false,
    localBackupFailed: false,
  };
  // Per-params visit state map so SSR tests can simulate returning to a visit with saved useVisitState entries.
  globalThis.__TEST_VISIT_STATE__ = new WeakMap();
  if (typeof globalThis.window === 'undefined') globalThis.window = {};
  loader = await createTestLoader({
    react: true,
    plugins: [
      {
        name: 'test-mock-r05-r06-store-and-nav',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === '../lib/store' || source === './store') {
            return '\0test-r05-r06-store';
          }
          if (source === '../lib/nav' && importer && !importer.includes('test-r05-r06-nav')) {
            return '\0test-r05-r06-nav';
          }
          return null;
        },
        load(id) {
          if (id === '\0test-r05-r06-store') {
            return `export function useStore() { return globalThis.__TEST_R05_R06_STORE__; }\nexport function openLink() {}\nexport function commitFocusedField() {}\n`;
          }
          if (id === '\0test-r05-r06-nav') {
            return `
              import { useContext, useState } from 'react';
              export * from '/src/lib/nav.tsx';
              import { NavCtx } from '/src/lib/nav.tsx';
              export function useVisitState(key, initial) {
                const params = useContext(NavCtx)?.params;
                const [val, setVal] = useState(() => {
                  const map = params && key !== undefined ? globalThis.__TEST_VISIT_STATE__.get(params) : undefined;
                  if (map?.has(key)) return map.get(key);
                  return typeof initial === 'function' ? initial() : initial;
                });
                return [val, setVal];
              }
            `;
          }
          return null;
        },
      },
    ],
  });
  [
    customizeMod,
    availabilityMod,
    billingMod,
    progressReportsMod,
    goalsMod,
    initialEvalsMod,
    iepMeetingsMod,
    reportsMod,
    pageMod,
    navMod,
    dialogMod,
    logSessionMod,
    defaultsMod,
    datesMod,
  ] = await Promise.all([
    loader.load('/src/pages/Customize.tsx'),
    loader.load('/src/pages/Availability.tsx'),
    loader.load('/src/pages/Billing.tsx'),
    loader.load('/src/pages/ProgressReports.tsx'),
    loader.load('/src/pages/Goals.tsx'),
    loader.load('/src/pages/InitialEvals.tsx'),
    loader.load('/src/pages/IepMeetings.tsx'),
    loader.load('/src/pages/Reports.tsx'),
    loader.load('/src/components/Page.tsx'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/components/LogSession.tsx'),
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_R05_R06_STORE__;
  delete globalThis.__TEST_VISIT_STATE__;
  if (globalThis.window && Object.keys(globalThis.window).length === 0) delete globalThis.window;
  await loader?.close();
});

function seedVisit(params, entries) {
  const map = new Map(Object.entries(entries));
  globalThis.__TEST_VISIT_STATE__.set(params, map);
  return params;
}

test('R05-03: normalizeDayCount restores defaults on blank and rejects zero or negative values', () => {
  const defs = defaultsMod.defaultSettings();
  assert.equal(customizeMod.normalizeDayCount('caseloadEvalDays', null, 45), defs.caseloadEvalDays);
  assert.equal(customizeMod.normalizeDayCount('initialIepDays', null, 15), defs.initialIepDays);
  assert.equal(customizeMod.normalizeDayCount('reevalArdDays', null, 25), defs.reevalArdDays);

  assert.equal(customizeMod.normalizeDayCount('caseloadEvalDays', 0, 60), 60);
  assert.equal(customizeMod.normalizeDayCount('initialIepDays', -5, 20), 20);
  assert.equal(customizeMod.normalizeDayCount('reevalArdDays', 0.4, 30), 30);
  assert.equal(customizeMod.normalizeDayCount('caseloadEvalDays', 45, 60), 45);
});

test('R05-04: renameListItem blocks duplicate, blank, and unchanged dropdown renames', () => {
  const items = ['Phone', 'Email', 'In-person'];
  assert.equal(customizeMod.renameListItem(items, 0, 'Email'), null);
  assert.equal(customizeMod.renameListItem(items, 0, '  Email  '), null);
  assert.equal(customizeMod.renameListItem(items, 0, '   '), null);
  assert.equal(customizeMod.renameListItem(items, 0, 'Phone'), null);
  assert.deepEqual(customizeMod.renameListItem(items, 0, '  Text  '), ['Text', 'Email', 'In-person']);
});

test('R05-05 & R06-06: Availability and Goals search inputs use MOD and ARIA_MOD', () => {
  globalThis.__TEST_R05_R06_STORE__.data = defaultsMod.emptyData();
  const availHtml = renderWithProviders(
    React.createElement(availabilityMod.default),
    { page: 'availability', params: {}, go: () => {} },
  );
  assert.ok(availHtml.includes(`(${pageMod.MOD}+F)`));
  assert.ok(availHtml.includes(`aria-keyshortcuts="${pageMod.ARIA_MOD}+F"`));

  const goalsHtml = renderWithProviders(
    React.createElement(goalsMod.default),
    { page: 'goals', params: {}, go: () => {} },
  );
  assert.ok(goalsHtml.includes(`(${pageMod.MOD}+F)`));
  assert.ok(goalsHtml.includes(`aria-keyshortcuts="${pageMod.ARIA_MOD}+F"`));
});

test('R05-06: Billing does not celebrate all caught up when only prior-year unbilled logs exist', () => {
  const aug15 = datesMod.parseISO('2026-08-15');
  const priorUnbilled = {
    ...defaultsMod.newSessionLog(),
    id: 'l1',
    studentId: 's1',
    date: '2026-05-12',
    attendance: 'Present',
    setting: 'Individual',
    billed: false,
  };
  const thisYearBilled = {
    ...defaultsMod.newSessionLog(),
    id: 'l2',
    studentId: 's1',
    date: '2026-08-10',
    attendance: 'Present',
    setting: 'Individual',
    billed: true,
  };

  assert.deepEqual(billingMod.billingYearStatus([priorUnbilled], aug15), {
    thisYearLogs: 0,
    priorYearUnbilled: 1,
  });
  assert.deepEqual(billingMod.billingYearStatus([priorUnbilled, thisYearBilled], aug15), {
    thisYearLogs: 1,
    priorYearUnbilled: 1,
  });

  // Render Billing with a prior-year unbilled session and zero sessions in the current billing year.
  const today = datesMod.today();
  const prevYearDate = datesMod.toISO(datesMod.addDays(today, -400));
  const student = { ...defaultsMod.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' };
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [student],
    sessionLogs: [{ ...priorUnbilled, date: prevYearDate }],
  };
  const html = renderWithProviders(
    React.createElement(billingMod.default),
    { page: 'billing', params: {}, go: () => {} },
  );
  assert.doesNotMatch(html, /Every session.*is billed/);
  assert.match(html, /1 session from an earlier school year is still unbilled/);

  // With a billed session in the current year and a prior-year unbilled session, wording scopes to this school year and notes the older one.
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [student],
    sessionLogs: [
      { ...priorUnbilled, date: prevYearDate },
      { ...thisYearBilled, date: datesMod.toISO(today) },
    ],
  };
  const caughtUpHtml = renderWithProviders(
    React.createElement(billingMod.default),
    { page: 'billing', params: {}, go: () => {} },
  );
  assert.match(caughtUpHtml, /Every session this school year is billed\./);
  assert.match(caughtUpHtml, /1 session from an earlier school year is still unbilled/);
});

test('R06-01: ProgressReports keeps the quarter due-date field visible when no reports are expected', () => {
  const lateStudent = {
    ...defaultsMod.newStudent(),
    id: 's1',
    firstName: 'Maya',
    lastName: 'Lopez',
    dateAdded: '2026-12-01',
  };
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [lateStudent],
    settings: {
      ...defaultsMod.defaultSettings(),
      progressDue: { q1: '2026-10-09', q2: '2026-12-18', q3: '2027-03-12', q4: '2027-05-21' },
    },
  };
  const html = renderWithProviders(
    React.createElement(progressReportsMod.default),
    { page: 'progressReports', params: { quarter: 'q1' }, go: () => {} },
  );
  assert.match(html, /Q1 due date/);
  assert.match(html, /type="date"[^>]*value="2026-10-09"/);
  assert.match(html, /No progress reports expected for Q1\./);
  assert.doesNotMatch(html, /Add students on Caseload/);
});

test('R06-02: Goals Needs a look excludes dismissed students while keeping active stale students', () => {
  const staleDate = datesMod.toISO(datesMod.addDays(datesMod.today(), -30));
  const activeStudent = { ...defaultsMod.newStudent(), id: 's-active', firstName: 'Active', lastName: 'Kid', dismissed: false };
  const dismissedStudent = { ...defaultsMod.newStudent(), id: 's-dismissed', firstName: 'Dismissed', lastName: 'Kid', dismissed: true };
  const activeGoal = { ...defaultsMod.newGoal(), id: 'g1', studentId: 's-active', goal: 'Goal 1', nickname: 'Active target', status: 'Active' };
  const dismissedGoal = { ...defaultsMod.newGoal(), id: 'g2', studentId: 's-dismissed', goal: 'Goal 1', nickname: 'Dismissed target', status: 'Active' };
  const log = (id, studentId, goalId) => ({
    ...defaultsMod.newSessionLog(),
    id,
    studentId,
    date: staleDate,
    attendance: 'Present',
    goals: [{ goalId, score: '60%', level: '', rating: '', support: '', notes: '' }],
  });
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [activeStudent, dismissedStudent],
    goals: [activeGoal, dismissedGoal],
    sessionLogs: [log('l1', 's-active', 'g1'), log('l2', 's-dismissed', 'g2')],
  };
  const html = renderWithProviders(
    React.createElement(goalsMod.default),
    { page: 'goals', params: {}, go: () => {} },
  );
  const lookSection = /data-area="needs_a_look"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  assert.ok(lookSection.includes('Active Kid'), 'active student with stale goal should appear in Needs a look');
  assert.ok(!lookSection.includes('Dismissed Kid'), 'dismissed student should not appear in Needs a look');
});

test('R06-03: InitialEvals opens linked eval on first visit and does not reopen it on return', () => {
  const ev = { ...defaultsMod.newInitialEval(), id: 'ev1', firstName: 'Maya', lastName: 'Lopez' };
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    initialEvals: [ev],
  };

  const freshParams = navMod.enterVisit(null, 'initialEvals', { evalId: 'ev1' });
  const firstHtml = renderWithProviders(
    React.createElement(initialEvalsMod.default),
    { page: 'initialEvals', params: freshParams, go: () => {} },
  );
  assert.match(firstHtml, /<dialog/, 'fresh link visit opens the eval drawer');

  seedVisit(freshParams, { 'initialEvals.linkOpen': true });
  const returnHtml = renderWithProviders(
    React.createElement(initialEvalsMod.default),
    { page: 'initialEvals', params: freshParams, go: () => {} },
  );
  assert.doesNotMatch(returnHtml, /<dialog/, 'returning to the same visit does not reopen the eval drawer');
});

test('R06-04: IepMeetings opens calendarRecordId on first visit and does not reopen it on return', () => {
  const student = { ...defaultsMod.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' };
  const meeting = {
    ...defaultsMod.newIepMeeting(),
    id: 'm1',
    person: 's1',
    date: datesMod.toISO(datesMod.today()),
    meetingType: 'Annual',
    status: 'Scheduled',
  };
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [student],
    iepMeetings: [meeting],
  };

  const freshParams = navMod.enterVisit(null, 'iep', { calendarRecordId: 'm1' });
  const firstHtml = renderWithProviders(
    React.createElement(iepMeetingsMod.default),
    { page: 'iep', params: freshParams, go: () => {} },
  );
  assert.match(firstHtml, /<dialog/, 'fresh Calendar link visit opens the meeting drawer');

  seedVisit(freshParams, { 'iep.linkOpen': true });
  const returnHtml = renderWithProviders(
    React.createElement(iepMeetingsMod.default),
    { page: 'iep', params: freshParams, go: () => {} },
  );
  assert.doesNotMatch(returnHtml, /<dialog/, 'returning to the same visit does not reopen the meeting drawer');
});

test('R06-05: InitialEvals, IepMeetings, and Reports preserve view and picks across visit return', () => {
  const student = { ...defaultsMod.newStudent(), id: 's1', firstName: 'Maya', lastName: 'Lopez' };
  globalThis.__TEST_R05_R06_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [student],
  };

  const ieParams = seedVisit(navMod.enterVisit(null, 'initialEvals', {}), { view: 'table' });
  const ieHtml = renderWithProviders(
    React.createElement(initialEvalsMod.default),
    { page: 'initialEvals', params: ieParams, go: () => {} },
  );
  assert.match(ieHtml, /aria-pressed="true"[^>]*>Table<\/button>/);

  const iepParams = seedVisit(navMod.enterVisit(null, 'iep', {}), { view: 'table', query: 'Maya' });
  const iepHtml = renderWithProviders(
    React.createElement(iepMeetingsMod.default),
    { page: 'iep', params: iepParams, go: () => {} },
  );
  assert.match(iepHtml, /aria-pressed="true"[^>]*>Table<\/button>/);

  const repParams = seedVisit(navMod.enterVisit(null, 'reports', {}), {
    'reports.id': 'dates',
    'reports.initials': true,
  });
  const repHtml = renderWithProviders(
    React.createElement(reportsMod.default),
    { page: 'reports', params: repParams, go: () => {} },
  );
  assert.match(repHtml, /aria-pressed="true"[^>]*>IEP and eval dates<\/button>/);
  assert.match(repHtml, /checked=""[^>]*\/>\s*Initials instead of names/);
});

test('R06-07: Reports save feedback clears status and problem together', () => {
  assert.deepEqual(reportsMod.EMPTY_SAVE_FEEDBACK, { status: '', problem: null });
});

test('R06-08: contactFormTitle uses whole phrases so nameless evals never say "the family\'s family"', () => {
  assert.equal(initialEvalsMod.contactFormTitle({ firstName: '', lastName: '' }), 'Log contact with the family');
  assert.equal(initialEvalsMod.contactFormTitle({ firstName: 'Maya', lastName: 'Lopez' }), "Log contact with Maya Lopez's family");
  assert.equal(initialEvalsMod.contactFormTitle({ firstName: '', lastName: 'Lopez' }), "Log contact with Lopez's family");
});
