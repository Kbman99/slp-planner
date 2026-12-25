// Focused regression tests for Settings import handling (R07-03, R07-04) and SessionLogs midnight rollover (R07-05).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import * as XLSX from 'xlsx';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, settingsMod, importXlsxMod, defaultsMod, datesMod, sessionLogsMod, logSessionMod, navMod, dialogMod;

before(async () => {
  globalThis.__TEST_SL_STORE__ = {
    data: null,
    add: () => {},
    patch: () => {},
    remove: () => {},
    setData: () => {},
    setSettings: () => {},
    replaceAll: async () => null,
    loadFailed: false,
    localBackupFailed: false,
  };
  loader = await createTestLoader({
    react: true,
    plugins: [
      {
        name: 'test-mock-settings-sessions-store',
        enforce: 'pre',
        resolveId(source) {
          if (source === '../lib/store' || source === './store') {
            return '\0test-sl-store';
          }
          return null;
        },
        load(id) {
          if (id === '\0test-sl-store') {
            return `export function useStore() { return globalThis.__TEST_SL_STORE__; }\nexport function openLink() {}\nexport function commitFocusedField() {}\n`;
          }
          return null;
        },
      },
    ],
  });
  [settingsMod, importXlsxMod, defaultsMod, datesMod, sessionLogsMod, logSessionMod, navMod, dialogMod] = await Promise.all([
    loader.load('/src/pages/Settings.tsx'),
    loader.load('/src/lib/importXlsx.ts'),
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.load('/src/pages/SessionLogs.tsx'),
    loader.load('/src/components/LogSession.tsx'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_SL_STORE__;
  await loader?.close();
});

function workbookBytes(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return out instanceof ArrayBuffer ? out : new Uint8Array(out).buffer;
}

test('R07-03: readPickedXlsx catches unreadable file errors and routes cancel vs file cleanly', async () => {
  const events = [];
  const boom = new Error('EBUSY: resource busy or locked');
  await settingsMod.readPickedXlsx(
    async () => { throw boom; },
    {
      onFile: async () => events.push('file'),
      onCancel: () => events.push('cancel'),
      onError: (e) => events.push(['error', e]),
    },
  );
  assert.deepEqual(events, [['error', boom]]);
  assert.match(settingsMod.UNREADABLE_XLSX_MSG, /couldn't be opened/i);

  const cancelEvents = [];
  await settingsMod.readPickedXlsx(
    async () => null,
    {
      onFile: async () => cancelEvents.push('file'),
      onCancel: () => cancelEvents.push('cancel'),
      onError: () => cancelEvents.push('error'),
    },
  );
  assert.deepEqual(cancelEvents, ['cancel']);
});

test('R07-04: commitPendingImport re-parses with current settings and preserves non-sheet edits', async () => {
  const bytes = workbookBytes({
    CASELOAD: [
      [],
      [],
      [],
      ['', 'FIRST NAME', 'LAST NAME', 'SERVICE MINUTES', 'PER PERIOD', 'SESSIONS PER PERIOD'],
      ['', 'Maya', 'Lopez', 30, 'Weekly', 2],
    ],
    'SESSION TRACKER': [
      [],
      [],
      [],
      [],
      ['', '', '', '', '', '', '', '', '', '', '', '', '', '2026-08-17', '2027-05-28', 5],
    ],
  });

  const beforeReview = { ...defaultsMod.defaultSettings(), userName: '', backupFolder: '' };
  const initial = await settingsMod.parseImportWorkbook('caseload.xlsx', bytes, beforeReview);
  assert.equal(initial.ok, true);

  // User edits name, backup folder, and no-school days while review panel stays open, then confirms.
  const atConfirm = {
    ...beforeReview,
    userName: 'Jordan',
    backupFolder: 'C:/Users/example/Backups',
    tracker: { ...beforeReview.tracker, noSchoolDays: ['2026-09-07'] },
  };
  let replacedWith = null;
  let finalPending = null;
  const outcomes = [];
  const ok = await settingsMod.commitPendingImport({
    pendingImport: initial.pending,
    hasExisting: true,
    confirmReplace: async () => true,
    getSettings: () => atConfirm,
    replace: async (all) => {
      replacedWith = all;
      return true;
    },
    onPending: (p) => { finalPending = p; },
    onMessage: () => {},
    onTaskEnd: (o) => outcomes.push(o),
  });

  assert.equal(ok, true);
  assert.ok(replacedWith);
  assert.equal(replacedWith.settings.userName, 'Jordan');
  assert.equal(replacedWith.settings.backupFolder, 'C:/Users/example/Backups');
  assert.deepEqual(replacedWith.settings.tracker.noSchoolDays, ['2026-09-07']);
  // Workbook-provided settings still apply.
  assert.equal(replacedWith.settings.tracker.firstMonday, '2026-08-17');
  assert.equal(replacedWith.settings.tracker.lastDay, '2027-05-28');
  assert.equal(finalPending.imported, true);
  assert.equal(finalPending.bytes, null);
  assert.deepEqual(outcomes, ['done']);
});

test('Settings confirmPendingImport hardening: throwing or invalid re-parse never calls replaceWith and allows recovery', async () => {
  const bytes = new ArrayBuffer(8);
  const validPending = {
    name: 'caseload.xlsx',
    bytes,
    validation: { ok: true, errors: [], warnings: [], notes: [], counts: [], tabsFound: ['CASELOAD'], tabsMissing: [] },
  };

  // Case 1: re-parse throws (unreadable/corrupt workbook)
  let replaceCalled = false;
  let unreadableErr = null;
  let pendingAfterThrow = null;
  let msgAfterThrow = '';
  const throwOutcomes = [];
  const boom = new Error('corrupt zip header');

  const okThrow = await settingsMod.commitPendingImport({
    pendingImport: validPending,
    hasExisting: false,
    confirmReplace: async () => true,
    getSettings: () => defaultsMod.defaultSettings(),
    parse: () => { throw boom; },
    replace: async () => {
      replaceCalled = true;
      return true;
    },
    onPending: (p) => { pendingAfterThrow = p; },
    onMessage: (m) => { msgAfterThrow = m; },
    onUnreadable: (e) => { unreadableErr = e; },
    onTaskEnd: (o) => throwOutcomes.push(o),
  });

  assert.equal(okThrow, false);
  assert.equal(replaceCalled, false);
  assert.equal(unreadableErr, boom);
  assert.equal(pendingAfterThrow.bytes, null);
  assert.equal(pendingAfterThrow.validation.ok, false);
  assert.match(pendingAfterThrow.validation.errors[0], /corrupt zip header/);
  assert.match(msgAfterThrow, /Nothing was changed/);
  assert.deepEqual(throwOutcomes, ['error_unreadable']);

  // Case 2: re-parse returns validation.ok === false
  replaceCalled = false;
  let pendingAfterInvalid = null;
  let msgAfterInvalid = '';
  const invalidOutcomes = [];
  const invalidValidation = {
    ok: false,
    errors: ['Missing required CASELOAD tab.'],
    warnings: [],
    notes: [],
    counts: [],
    tabsFound: [],
    tabsMissing: ['CASELOAD'],
  };

  const okInvalid = await settingsMod.commitPendingImport({
    pendingImport: validPending,
    hasExisting: true,
    confirmReplace: async () => true,
    getSettings: () => defaultsMod.defaultSettings(),
    parse: () => ({ data: defaultsMod.emptyData(), validation: invalidValidation }),
    replace: async () => {
      replaceCalled = true;
      return true;
    },
    onPending: (p) => { pendingAfterInvalid = p; },
    onMessage: (m) => { msgAfterInvalid = m; },
    onTaskEnd: (o) => invalidOutcomes.push(o),
  });

  assert.equal(okInvalid, false);
  assert.equal(replaceCalled, false);
  assert.equal(pendingAfterInvalid.bytes, null);
  assert.equal(pendingAfterInvalid.validation.ok, false);
  assert.deepEqual(pendingAfterInvalid.validation.errors, ['Missing required CASELOAD tab.']);
  assert.match(msgAfterInvalid, /Nothing was changed/);
  assert.deepEqual(invalidOutcomes, ['error_invalid']);

  // Case 3: user cancels confirmation dialog -> no re-parse and no replace
  let parseCalled = false;
  const okCancel = await settingsMod.commitPendingImport({
    pendingImport: validPending,
    hasExisting: true,
    confirmReplace: async () => false,
    getSettings: () => defaultsMod.defaultSettings(),
    parse: () => {
      parseCalled = true;
      return { data: defaultsMod.emptyData(), validation: validPending.validation };
    },
    replace: async () => {
      replaceCalled = true;
      return true;
    },
    onPending: () => {},
    onMessage: () => {},
    onTaskEnd: () => {},
  });
  assert.equal(okCancel, false);
  assert.equal(parseCalled, false);
  assert.equal(replaceCalled, false);

  // Case 4: replace fails -> leaves review open for retry
  let pendingChangedOnReplaceFail = false;
  const okReplaceFail = await settingsMod.commitPendingImport({
    pendingImport: validPending,
    hasExisting: false,
    confirmReplace: async () => true,
    getSettings: () => defaultsMod.defaultSettings(),
    parse: () => ({ data: defaultsMod.emptyData(), validation: validPending.validation }),
    replace: async () => false,
    onPending: () => { pendingChangedOnReplaceFail = true; },
    onMessage: () => {},
    onTaskEnd: () => {},
  });
  assert.equal(okReplaceFail, false);
  assert.equal(pendingChangedOnReplaceFail, false);
});

test('R07-05: SessionLogs memoizes tracker and weekStreak on todayKey and subscribes to day rollover', () => {
  const src = fs.readFileSync(new URL('../src/pages/SessionLogs.tsx', import.meta.url), 'utf8');
  assert.match(src, /computeTracker\(data,\s*now\),\s*\[data,\s*todayKey\]/);
  assert.match(src, /weekStreak\(data,\s*now\),\s*\[data,\s*todayKey\]/);
  assert.match(src, /function useTodayKey\(\)/);

  // Smoke-render SessionLogs with synthetic data to verify it renders cleanly with useTodayKey.
  const td = datesMod.today();
  const mon = datesMod.mondayOf(td);
  const student = {
    ...defaultsMod.newStudent(),
    id: 's1',
    firstName: 'Maya',
    lastName: 'Lopez',
    serviceMinutes: 30,
    perPeriod: 'Weekly',
    sessionsPerPeriod: 1,
  };
  globalThis.__TEST_SL_STORE__.data = {
    ...defaultsMod.emptyData(),
    students: [student],
    settings: {
      ...defaultsMod.defaultSettings(),
      tracker: {
        ...defaultsMod.defaultSettings().tracker,
        firstMonday: datesMod.toISO(mon),
        lastDay: datesMod.toISO(datesMod.addDays(mon, 30)),
      },
    },
  };
  const html = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'sessionLogs', params: {}, go: () => {} } },
        React.createElement(
          logSessionMod.LogSessionProvider,
          null,
          React.createElement(sessionLogsMod.default),
        ),
      ),
    ),
  );
  assert.match(html, /Sessions/);
  assert.match(html, /Maya Lopez/);
});
