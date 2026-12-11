// Leaving a page and coming back to the same visit: filters, tabs, table pages, scroll position, focus, and where Back goes.
// Drives the built app in an invisible Electron window with invented students; the save bridge is a stand-in.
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

/** 60 students, half in grade 3 and half in grade 4, each with a goal; three sessions apiece, so the table has pages. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates } = await loader.loadLibs(['defaults', 'dates']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    const n = (i) => String(i).padStart(2, '0');
    for (let i = 0; i < 60; i++) {
      const id = `s${n(i)}`;
      data.students.push({ ...defaults.newStudent(), id, firstName: `Kid${n(i)}`, lastName: `Sample${n(i)}`, grade: i % 2 ? '3' : '4', enrolled: true, dateAdded: '' });
      data.goals.push({ ...defaults.newGoal(), id: `g${n(i)}`, studentId: id, goal: 'Goal 1', nickname: 'Invented', status: 'Active' });
      for (let k = 0; k < 3; k++) {
        data.sessionLogs.push({
          ...defaults.newSessionLog(),
          id: `log-${n(i)}-${k}`,
          date: dates.addDaysISO(dates.todayISO(), -30 - i - k),
          studentId: id,
          attendance: 'Present',
          setting: 'Individual',
          minutes: 30,
        });
      }
    }
    return data;
  } finally {
    await loader.close();
  }
}

test('a visit is returned to only through its own params, and students remember where they were opened from', async (t) => {
  const loader = await createTestLoader({ react: true });
  t.after(() => loader.close());
  const nav = await loader.load('/src/lib/nav.tsx');
  const open = (from, page, params) => ({ page, params: nav.enterVisit(from, page, params) });

  const shared = { quarter: 'Q1' };
  const reports = open(null, 'progressReports', shared);
  assert.deepEqual(reports.params, shared);
  assert.notEqual(reports.params, shared, 'a link used twice opens two visits');
  assert.equal(nav.enterVisit(null, 'progressReports', reports.params), reports.params);
  assert.equal(nav.leftAt(reports.params), null);
  nav.leaveVisit(reports.params, 120, null);
  assert.deepEqual(nav.leftAt(reports.params), { scroll: 120, focus: [] });

  const one = open(reports, 'caseload', { studentId: 'a' });
  assert.deepEqual(nav.studentOrigin(one.params), reports);
  const two = open(one, 'caseload', { studentId: 'b' });
  assert.deepEqual(nav.studentOrigin(two.params), reports, 'stepping between students keeps it');
  const logger = open(two, 'logSession', {});
  const again = open(logger, 'caseload', two.params);
  assert.equal(again.params, two.params);
  assert.deepEqual(nav.studentOrigin(again.params), reports, 'and so does logging a session');

  assert.equal(nav.studentOrigin(open(logger, 'caseload', { studentId: 'a' }).params), null);
  const tour = open(null, 'caseload', { tour: 'caseload' });
  assert.deepEqual(nav.studentOrigin(open(tour, 'caseload', { studentId: 'a' }).params), { page: 'caseload', params: {} }, 'Back does not reopen a tour');
  nav.focusOnReturn(reports.params, 'b');
  nav.focusOnReturn(reports.params, 'a');
  assert.deepEqual(nav.leftAt(reports.params).focus, ['a', 'b']);
});

test('Leaving a page and returning to it keeps its filters, tab, page, scroll position and focus', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-visit-state-'));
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
  const env = { ...process.env, SLP_VISIT_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'visitState.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
