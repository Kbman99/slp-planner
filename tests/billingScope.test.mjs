// Billing: the search, the counts, the copied notes and "Mark as billed" cover the same sessions, on every page.
// Drives the built app in an invisible Electron window with invented data; the clipboard and the save bridge are stand-ins.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { createTestLoader } from './viteLoader.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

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
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-billing-scope-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(await fixture()));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const electron = createRequire(import.meta.url)('electron');
  const env = { ...process.env, SLP_BILLING_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'billingScope.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
