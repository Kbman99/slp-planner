// Unit and rendered smoke tests for opt-in DataTable pagination and Sessions table scaling.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, dataTableMod, dialogMod, navMod, defaults, peopleMod, cellsMod, typesMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  [dataTableMod, dialogMod, navMod, defaults, peopleMod, cellsMod, typesMod] = await Promise.all([
    loader.load('/src/components/DataTable.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/lib/nav.tsx'),
    loader.loadLib('defaults'),
    loader.loadLib('people'),
    loader.load('/src/components/cells.tsx'),
    loader.loadLib('types'),
  ]);
});

after(() => loader.close());

function renderTable(props) {
  const { DataTable } = dataTableMod;
  const { DialogProvider } = dialogMod;
  const { NavCtx } = navMod;
  return renderToStaticMarkup(
    React.createElement(
      NavCtx.Provider,
      { value: { page: 'sessions', params: {}, go: () => {} } },
      React.createElement(DialogProvider, null, React.createElement(DataTable, props)),
    ),
  );
}

test('computePagination stays disabled when pageSize is omitted or non-positive', () => {
  assert.deepEqual(dataTableMod.computePagination(120, 2, undefined), {
    enabled: false,
    pageSize: 120,
    totalRows: 120,
    pageCount: 1,
    pageIndex: 0,
    startIndex: 0,
    endIndex: 120,
    from: 1,
    to: 120,
  });
  assert.deepEqual(dataTableMod.computePagination(0, 0, 0), {
    enabled: false,
    pageSize: 0,
    totalRows: 0,
    pageCount: 1,
    pageIndex: 0,
    startIndex: 0,
    endIndex: 0,
    from: 0,
    to: 0,
  });
});

test('computePagination slices pages and clamps out-of-range indices after shrink/delete', () => {
  // Middle page
  assert.deepEqual(dataTableMod.computePagination(125, 1, 50), {
    enabled: true,
    pageSize: 50,
    totalRows: 125,
    pageCount: 3,
    pageIndex: 1,
    startIndex: 50,
    endIndex: 100,
    from: 51,
    to: 100,
  });

  // Last partial page
  assert.deepEqual(dataTableMod.computePagination(125, 2, 50), {
    enabled: true,
    pageSize: 50,
    totalRows: 125,
    pageCount: 3,
    pageIndex: 2,
    startIndex: 100,
    endIndex: 125,
    from: 101,
    to: 125,
  });

  // Deleting the last row on page 3 (101 -> 100 rows) clamps pageIndex 2 -> 1
  assert.deepEqual(dataTableMod.computePagination(100, 2, 50), {
    enabled: true,
    pageSize: 50,
    totalRows: 100,
    pageCount: 2,
    pageIndex: 1,
    startIndex: 50,
    endIndex: 100,
    from: 51,
    to: 100,
  });

  // Negative page index clamps to 0
  assert.equal(dataTableMod.computePagination(100, -5, 50).pageIndex, 0);

  // Empty dataset
  assert.deepEqual(dataTableMod.computePagination(0, 3, 50), {
    enabled: true,
    pageSize: 50,
    totalRows: 0,
    pageCount: 1,
    pageIndex: 0,
    startIndex: 0,
    endIndex: 0,
    from: 0,
    to: 0,
  });
});

test('resolvePageSizeOptions normalizes, deduplicates, and includes default pageSize', () => {
  assert.deepEqual(dataTableMod.resolvePageSizeOptions(undefined, [50, 100]), []);
  assert.deepEqual(dataTableMod.resolvePageSizeOptions(50, [200, 50, 100, -10]), [50, 100, 200]);
  assert.deepEqual(dataTableMod.resolvePageSizeOptions(25, [50, 100]), [25, 50, 100]);
});

test('DataTable leaves unrelated tables unpaginated by default', () => {
  const rows = Array.from({ length: 80 }, (_, i) => ({ id: `r-${i}`, name: `Row ${i}` }));
  const html = renderTable({
    rows,
    columns: [{ key: 'name', header: 'Name', kind: 'text' }],
    onPatch: () => {},
  });
  const tbody = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  const trCount = (tbody.match(/<tr\b/g) || []).length;
  assert.equal(trCount, 80);
  assert.doesNotMatch(html, /class="table-pager/);
});

test('DataTable opt-in pagination bounds DOM on synthetic 2,000-row Sessions history and sorts full dataset first', () => {
  const data = defaults.emptyData();
  for (let i = 0; i < 40; i++) {
    data.students.push({
      ...defaults.newStudent(),
      id: `stu-${i}`,
      firstName: `Student${i}`,
      lastName: `Case${i}`,
    });
  }
  const rows = [];
  for (let i = 0; i < 2000; i++) {
    const dayOffset = i % 180;
    const d = new Date(2026, 7, 17 + dayOffset);
    rows.push({
      ...defaults.newSessionLog(),
      id: `log-${i}`,
      date: d.toISOString().slice(0, 10),
      studentId: `stu-${i % 40}`,
      attendance: 'Present',
      setting: 'Individual',
      minutes: 30,
      notes: `Note ${i}`,
    });
  }
  // Put the single newest session at the very end of the unsorted input array.
  rows.push({
    ...defaults.newSessionLog(),
    id: 'log-newest',
    date: '2027-06-01',
    studentId: 'stu-0',
    attendance: 'Present',
    setting: 'Individual',
    minutes: 30,
    notes: 'Newest session sentinel',
  });

  const studentOpts = peopleMod.studentOptions(data, true);
  const columns = [
    { key: 'date', header: 'Date', kind: 'date', sticky: true },
    { key: 'studentId', header: 'Student', kind: 'select', width: 200, sticky: true, options: studentOpts },
    { key: 'attendance', header: 'Attendance', kind: 'select', options: cellsMod.toOpts(typesMod.ATTENDANCE_OPTIONS) },
    { key: 'setting', header: 'Setting', kind: 'select', options: cellsMod.toOpts(typesMod.SETTING_OPTIONS) },
    { key: 'minutes', header: 'Minutes', kind: 'number' },
    { key: 'notes', header: 'Notes', kind: 'longtext' },
  ];

  const html = renderTable({
    rows,
    columns,
    onPatch: () => {},
    onDelete: () => {},
    defaultSort: { key: 'date', dir: -1 },
    pageSize: 50,
    pageSizeOptions: [50, 100, 200],
    resetPageKey: '',
  });

  const tbody = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
  const trCount = (tbody.match(/<tr\b/g) || []).length;
  assert.equal(trCount, 50, 'only 50 rows should render on page 1');
  assert.equal((tbody.match(/contain:size/g) || []).length, 50, 'only the fixed-width student column uses containment');
  assert.match(tbody, /Newest session sentinel/, 'full-dataset sort should bring the newest row onto page 1');
  assert.match(html, /aria-label="Table pagination"/);
  assert.match(html, /role="status"/);
  assert.match(html, /Showing 1–50 of 2,001/);
  assert.match(html, /Page 1 of 41/);
  assert.match(html, /aria-label="Rows per page"/);
  assert.match(html, /aria-label="Previous page"[^>]*disabled/);
  assert.doesNotMatch(html, /aria-label="Next page"[^>]*disabled/);
});

test('DataTable hides pagination bar for small and empty datasets', () => {
  const smallRows = Array.from({ length: 12 }, (_, i) => ({ id: `s-${i}`, name: `Small ${i}` }));
  const smallHtml = renderTable({
    rows: smallRows,
    columns: [{ key: 'name', header: 'Name', kind: 'text' }],
    onPatch: () => {},
    pageSize: 50,
    pageSizeOptions: [50, 100, 200],
  });
  assert.doesNotMatch(smallHtml, /class="table-pager/);

  const emptyHtml = renderTable({
    rows: [],
    columns: [{ key: 'name', header: 'Name', kind: 'text' }],
    onPatch: () => {},
    pageSize: 50,
    pageSizeOptions: [50, 100, 200],
  });
  assert.doesNotMatch(emptyHtml, /class="table-pager/);
});

test('tableFit: a fitNarrow table turns compact below 1000px and drops hideBelow columns under their width', () => {
  const { tableFit, COMPACT_TABLE_BELOW } = dataTableMod;
  const cols = [
    { key: 'name', header: 'Name', kind: 'computed' },
    { key: 'grade', header: 'Grade', kind: 'computed', hideBelow: COMPACT_TABLE_BELOW },
    { key: 'id', header: 'ID', kind: 'computed', hideBelow: 880 },
  ];
  assert.deepEqual(tableFit(1200, cols), { compact: false, hidden: [] });
  assert.deepEqual(tableFit(COMPACT_TABLE_BELOW, cols), { compact: false, hidden: [] });
  assert.deepEqual(tableFit(950, cols), { compact: true, hidden: ['grade'] });
  assert.deepEqual(tableFit(850, cols), { compact: true, hidden: ['grade', 'id'] });
  // Not measured yet (hidden or not laid out): leave the table as it is.
  assert.deepEqual(tableFit(0, cols), { compact: false, hidden: [] });
});
