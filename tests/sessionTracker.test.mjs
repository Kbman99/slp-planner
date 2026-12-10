// Regression and parity tests for src/pages/SessionTracker.tsx view derivations and rendering.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import reactPlugin from '@vitejs/plugin-react';
import { buildTestData } from '../scripts/testData.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let server, tracker, defaults, dates, schoolDays, schedule, navMod, dialogMod, pageMod;

before(async () => {
  globalThis.__TEST_TRACKER_STORE__ = { data: null, setSettings: () => {} };
  server = await createServer({
    configFile: false,
    plugins: [
      reactPlugin(),
      {
        name: 'test-mock-store',
        enforce: 'pre',
        resolveId(source, importer) {
          if (source === '../lib/store' && importer?.includes('SessionTracker')) return '\0test-tracker-store';
          return null;
        },
        load(id) {
          if (id === '\0test-tracker-store') {
            return `export function useStore() { return globalThis.__TEST_TRACKER_STORE__; }\nexport function openLink() {}\n`;
          }
          return null;
        },
      },
    ],
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
  });
  [tracker, defaults, dates, schoolDays, schedule, navMod, dialogMod, pageMod] = await Promise.all([
    server.ssrLoadModule('/src/lib/tracker.ts'),
    server.ssrLoadModule('/src/lib/defaults.ts'),
    server.ssrLoadModule('/src/lib/dates.ts'),
    server.ssrLoadModule('/src/lib/schoolDays.ts'),
    server.ssrLoadModule('/src/lib/schedule.ts'),
    server.ssrLoadModule('/src/lib/nav.tsx'),
    server.ssrLoadModule('/src/components/Dialog.tsx'),
    server.ssrLoadModule('/src/pages/SessionTracker.tsx'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_TRACKER_STORE__;
  await server.close();
});

test('deriveTrackerRows preserves caseload order, filter semantics, and totalOwed across edge cases', () => {
  const sample = [
    { studentId: 's1', name: 'Alpha', sessions: 2, perPeriod: 'Weekly', expected: 10, done: 10, pctDone: 1, excused: 0, makeupsDone: 0, owed: 0, weekExpected: 2, weekLogged: 2 },
    { studentId: 's2', name: 'Beta', sessions: 1, perPeriod: 'Weekly', expected: 5, done: 4, pctDone: 0.8, excused: 0, makeupsDone: 0, owed: 1, weekExpected: 1, weekLogged: 0 },
    { studentId: 's3', name: 'Gamma', sessions: 2, perPeriod: '3:1 Model', expected: 10, done: 7, pctDone: 0.7, excused: 0, makeupsDone: 1, owed: 3, weekExpected: 2, weekLogged: 1 },
    { studentId: 's4', name: 'Delta', sessions: null, perPeriod: 'Consult only', expected: 0, done: 0, pctDone: null, excused: 0, makeupsDone: 0, owed: 0, weekExpected: 0, weekLogged: 0 },
    { studentId: 's5', name: 'Epsilon', sessions: 1, perPeriod: 'Monthly', expected: 4, done: 3, pctDone: 0.75, excused: 1, makeupsDone: 0, owed: 0, weekExpected: 0, weekLogged: 0 },
  ];

  const derived = pageMod.deriveTrackerRows(sample);
  assert.deepEqual(
    derived.all.map((r) => [r.id, r.studentId, r.name]),
    sample.map((r) => [r.studentId, r.studentId, r.name]),
  );
  assert.deepEqual(derived.owed.map((r) => r.id), ['s2', 's3']);
  assert.deepEqual(derived.behind.map((r) => r.id), ['s3', 's5']);
  assert.equal(derived.totalOwed, 4);
  // Filter subsets share the exact Row instances from `all`
  assert.strictEqual(derived.owed[0], derived.all[1]);
  assert.strictEqual(derived.behind[0], derived.all[2]);
});

test('deriveTrackerRows and summarizeWeeks match reference calculations on synthetic test data', () => {
  const data = buildTestData({ defaults, dates, schoolDays, schedule, tracker });
  const td = dates.today();
  const cm = dates.toISO(dates.mondayOf(td));
  const res = tracker.computeTracker(data, td);

  const derived = pageMod.deriveTrackerRows(res.rows);
  const refAll = res.rows.map((r) => ({ ...r, id: r.studentId }));
  assert.deepEqual(derived.all, refAll);
  assert.deepEqual(derived.owed, refAll.filter((r) => r.owed > 0));
  assert.deepEqual(derived.behind, refAll.filter((r) => r.pctDone !== null && r.pctDone < 0.8));
  assert.equal(derived.totalOwed, res.rows.reduce((a, r) => a + r.owed, 0));

  const summary = pageMod.summarizeWeeks(res.weeks, cm);
  assert.deepEqual(summary, {
    total: res.weeks.length,
    direct: res.weeks.filter((w) => w.type === 'Direct').length,
    indirect: res.weeks.filter((w) => w.type === 'Indirect').length,
    noSchool: res.weeks.filter((w) => w.type === 'No School').length,
    hasCurrentWeek: res.weeks.some((w) => w.monday === cm),
  });

  assert.deepEqual(pageMod.summarizeWeeks([], cm), {
    total: 0,
    direct: 0,
    indirect: 0,
    noSchool: 0,
    hasCurrentWeek: false,
  });
});

test('pickDaysOff skips weekends, existing days off, and No School weeks, and caps at 60 days', () => {
  // 2026-10-05 is Monday; 2026-10-12 is a No School week; 2026-10-07 is already a day off.
  const picked = pageMod.pickDaysOff(
    '2026-10-05',
    '2026-10-16',
    ['2026-10-07'],
    ['2026-10-12'],
  );
  assert.deepEqual(picked, ['2026-10-05', '2026-10-06', '2026-10-08', '2026-10-09']);

  // Single day when `to` is empty or earlier than `from`
  assert.deepEqual(pageMod.pickDaysOff('2026-10-05', '', [], []), ['2026-10-05']);
  assert.deepEqual(pageMod.pickDaysOff('2026-10-05', '2026-10-01', [], []), ['2026-10-05']);
  assert.deepEqual(pageMod.pickDaysOff('2026-10-10', '', [], []), []); // Saturday
  assert.deepEqual(pageMod.pickDaysOff('', '2026-10-10', [], []), []);

  // 60-day cap across a long range
  const capped = pageMod.pickDaysOff('2026-09-01', '2027-05-01', [], []);
  assert.equal(capped.length, 60);
});

test('SessionTracker renders stats, filter toolbar, week summary, and students in caseload order', () => {
  const data = buildTestData({ defaults, dates, schoolDays, schedule, tracker });
  const td = dates.today();
  const res = tracker.computeTracker(data, td);
  const summary = pageMod.summarizeWeeks(res.weeks, dates.toISO(dates.mondayOf(td)));

  globalThis.__TEST_TRACKER_STORE__.data = data;
  const html = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'tracker', params: {}, go: () => {} } },
        React.createElement(pageMod.default),
      ),
    ),
  );

  assert.match(html, new RegExp(`All \\(${res.rows.length}\\)`));
  assert.match(html, /Makeups owed/);
  assert.match(html, /Under 80%/);
  assert.match(html, new RegExp(`<b>${summary.total}</b> weeks`));
  assert.match(html, new RegExp(`<b>${summary.direct}</b> direct`));
  assert.match(html, new RegExp(`<b>${summary.indirect}</b> indirect`));
  assert.match(html, new RegExp(`<b>${summary.noSchool}</b> no school`));
  if (summary.hasCurrentWeek) assert.match(html, /This week/);

  // Verify first few tracked student names appear in exact caseload order
  let lastPos = -1;
  for (const row of res.rows.slice(0, 10)) {
    const pos = html.indexOf(row.name);
    assert.ok(pos > lastPos, `Expected "${row.name}" after index ${lastPos}`);
    lastPos = pos;
  }

  // Empty caseload renders empty state without error
  globalThis.__TEST_TRACKER_STORE__.data = defaults.emptyData();
  const emptyHtml = renderToStaticMarkup(
    React.createElement(
      dialogMod.DialogProvider,
      null,
      React.createElement(
        navMod.NavCtx.Provider,
        { value: { page: 'tracker', params: {}, go: () => {} } },
        React.createElement(pageMod.default),
      ),
    ),
  );
  assert.match(emptyHtml, /No active students yet/);
});
