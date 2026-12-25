// Billing: the search, the counts, the copied notes and "Mark as billed" cover the same sessions, on every page.
// Drives the built app in an invisible Electron window with invented data; the clipboard and the save bridge are stand-ins.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { electronSkip, runElectron } from './electronRunner.mjs';
import { createTestLoader } from './viteLoader.mjs';

/** 130 unbilled sessions and 2 billed: 3 + 1 billed for Zinnia, 60 for Quillon, 67 + 1 billed for Bodhi. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates, billing } = await loader.loadLibs(['defaults', 'dates', 'billing']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    const [start] = billing.monthRange(billing.WHOLE_YEAR, dates.today());
    const add = (id, firstName, count, billed = 0) => {
      data.students.push({ ...defaults.newStudent(), id, firstName, lastName: 'Sample', enrolled: true });
      for (let i = 0; i < count + billed; i++) {
        data.sessionLogs.push({
          ...defaults.newSessionLog(),
          id: `${id}-${i}`,
          // Spread out, so each student's sessions fall on several pages.
          date: dates.addDaysISO(start, Math.floor((i * 200) / (count + billed))),
          studentId: id,
          attendance: 'Present',
          setting: 'Individual',
          minutes: 30,
          billed: i >= count,
        });
      }
    };
    add('zinnia', 'Zinnia', 3, 1);
    add('quillon', 'Quillon', 60);
    add('bodhi', 'Bodhi', 67, 1);
    return data;
  } finally {
    await loader.close();
  }
}

test('searchRows matches visible text only and keeps every row for a blank search', async (t) => {
  const loader = await createTestLoader({ react: true });
  t.after(() => loader.close());
  const { searchRows } = await loader.load('/src/components/DataTable.tsx');
  const rows = [
    { id: '1', name: 'Zinnia', done: false },
    { id: '2', name: 'Bodhi', done: true },
    { id: '3', name: null, done: false },
  ];
  const columns = [
    { key: 'name', header: 'Name', kind: 'text' },
    { key: 'done', header: 'Done', kind: 'check', searchText: () => '' },
  ];
  const ids = (q) => searchRows(rows, columns, q).map((r) => r.id);
  assert.equal(searchRows(rows, columns, '  '), rows);
  assert.deepEqual(ids(' zINN '), ['1']);
  assert.deepEqual(ids('false'), []);
});

test('Billing counts, copies, bills and undoes exactly the sessions the search and filters leave', {
  timeout: 120_000,
  skip: electronSkip,
}, async (t) => {
  await runElectron(t, 'billingScope', { envVar: 'SLP_BILLING_TEST_DIR', prefix: 'slp-billing-scope-', data: await fixture() });
});
