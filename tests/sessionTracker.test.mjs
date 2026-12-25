// Regression and parity tests for src/pages/SessionTracker.tsx view derivations and rendering.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader, storeStub } from './viteLoader.mjs';
import { buildTestData } from '../scripts/testData.mjs';

let loader, tracker, defaults, dates, schoolDays, schedule, navMod, dialogMod, pageMod;

before(async () => {
  globalThis.__TEST_STORE__ = { data: null, setSettings: () => {} };
  loader = await createTestLoader({ react: true, plugins: [storeStub('SessionTracker')] });
  [tracker, defaults, dates, schoolDays, schedule, navMod, dialogMod, pageMod] = await Promise.all([
    loader.loadLib('tracker'),
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.loadLib('schoolDays'),
    loader.loadLib('schedule'),
    loader.load('/src/lib/nav.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/pages/SessionTracker.tsx'),
  ]);
});

after(async () => {
  delete globalThis.__TEST_STORE__;
  await loader.close();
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

test('summarizeWeeks counts week types and detects the current week', () => {
  const weeks = [
    { monday: '2026-10-05', type: 'Direct' },
    { monday: '2026-10-12', type: 'Indirect' },
    { monday: '2026-10-19', type: 'Direct' },
    { monday: '2026-10-26', type: 'No School' },
  ];

  assert.deepEqual(pageMod.summarizeWeeks(weeks, '2026-10-19'), {
    total: 4,
    direct: 2,
    indirect: 1,
    noSchool: 1,
    hasCurrentWeek: true,
  });

  assert.deepEqual(pageMod.summarizeWeeks(weeks, '2026-11-02'), {
    total: 4,
    direct: 2,
    indirect: 1,
    noSchool: 1,
    hasCurrentWeek: false,
  });

  assert.deepEqual(pageMod.summarizeWeeks([], '2026-10-19'), {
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

  const renderPage = (d) => {
    globalThis.__TEST_STORE__.data = d;
    return renderToStaticMarkup(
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
  };

  const html = renderPage(data);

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

  assert.match(html, /First day of school/);
  assert.match(html, /count from First Monday and can show too late/);
  assert.match(html, /No school every week on/);

  // Empty caseload renders empty state without error
  const emptyHtml = renderPage(defaults.emptyData());
  assert.match(emptyHtml, /No active students yet/);
});

test('R07-02: commitTimeDraft resets display to stored time even when onCommit clamps back to the same value', () => {
  const committed = [];
  // Clamped value (6:00 when 7:00 is stored): onCommit is invoked, and draft snaps back to 07:00.
  assert.equal(pageMod.commitTimeDraft('06:00', 420, (v) => committed.push(v)), '07:00');
  assert.deepEqual(committed, [360]);

  // Unchanged 15-min snap (8:05 when 8:00 is stored): onCommit receives 485, draft returns to 08:00.
  assert.equal(pageMod.commitTimeDraft('08:05', 480, (v) => committed.push(v)), '08:00');
  assert.deepEqual(committed, [360, 485]);

  // Invalid or identical text does not call onCommit and restores stored time.
  assert.equal(pageMod.commitTimeDraft('', 480, (v) => committed.push(v)), '08:00');
  assert.equal(pageMod.commitTimeDraft('08:00', 480, (v) => committed.push(v)), '08:00');
  assert.deepEqual(committed, [360, 485]);
});

test('R07-01: SessionTracker reflects added single days off and planned sessions in excused/owed counts', () => {
  const td = dates.today();
  const thisMon = dates.mondayOf(td);
  const prevMon = dates.addDays(thisMon, -7);
  const prevTueIso = dates.toISO(dates.addDays(prevMon, 1));
  const student = {
    ...defaults.newStudent(),
    id: 's-dayoff',
    firstName: 'Maya',
    lastName: 'Lopez',
    serviceMinutes: 30,
    perPeriod: 'Weekly',
    sessionsPerPeriod: 1,
    dateAdded: dates.toISO(prevMon),
  };
  const baseData = {
    ...defaults.emptyData(),
    students: [student],
    plannedSessions: [
      {
        id: 'p1',
        studentIds: [student.id],
        start: 540,
        minutes: 30,
        date: prevTueIso,
        everyWeeks: 1,
        weekdays: ['tue'],
        until: '',
        setting: 'Individual',
        notes: '',
      },
    ],
    settings: {
      ...defaults.defaultSettings(),
      tracker: {
        ...defaults.defaultSettings().tracker,
        firstMonday: dates.toISO(prevMon),
        lastDay: dates.toISO(dates.addDays(thisMon, 30)),
        noSchoolDays: [],
      },
    },
  };

  const renderTracker = (d) => {
    globalThis.__TEST_STORE__.data = d;
    return renderToStaticMarkup(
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
  };

  // Before adding prevTueIso as a single day off: 0 excused misses.
  const beforeTracker = tracker.computeTracker(baseData, td);
  const beforeOwed = beforeTracker.rows[0].owed;
  assert.equal(beforeTracker.rows[0].excused, 0);
  assert.ok(beforeOwed >= 1);
  assert.match(renderTracker(baseData), new RegExp(`class="stat-value[^"]*">${beforeOwed}<\\/span><span class="stat-label">makeups owed`));

  // After adding prevTueIso to noSchoolDays (without changing students/logs/weeks): 1 excused miss, 1 fewer owed.
  const withDayOff = {
    ...baseData,
    settings: {
      ...baseData.settings,
      tracker: { ...baseData.settings.tracker, noSchoolDays: [prevTueIso] },
    },
  };
  const afterTracker = tracker.computeTracker(withDayOff, td);
  assert.equal(afterTracker.rows[0].excused, 1);
  assert.equal(afterTracker.rows[0].owed, beforeOwed - 1);
  assert.match(renderTracker(withDayOff), new RegExp(`class="stat-value[^"]*">${beforeOwed - 1}<\\/span><span class="stat-label">makeups owed`));

  // Ensure SessionTracker memoizes computeTracker on [data, todayKey] rather than an incomplete subset.
  const src = fs.readFileSync(new URL('../src/pages/SessionTracker.tsx', import.meta.url), 'utf8');
  assert.match(src, /useMemo\(\(\) => computeTracker\(data, td\), \[data, todayKey\]\)/);
});
