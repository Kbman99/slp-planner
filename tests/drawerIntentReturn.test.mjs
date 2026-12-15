// Calendar links that open a create drawer (Schedule's createOn, a REED deadline's startReeval) open it once per visit:
// coming back to that visit from the session logger must not open a second blank drawer. And Sessions' Today says when
// the week's student filter carries over, and lets it be cleared. Drives the built app in an invisible Electron window
// with invented students; the save bridge is a stand-in.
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

/** Two invented students, both seen today; the first has a triennial close enough to need a REED. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates, caseloadEvalAgenda } = await loader.loadLibs(['defaults', 'dates', 'caseloadEvalAgenda']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    const today = dates.todayISO();
    const people = [['s1', 'Ava', 'Sample', dates.addDaysISO(today, 60)], ['s2', 'Ben', 'Invented', '']];
    for (const [id, firstName, lastName, triennialDue] of people) {
      data.students.push({ ...defaults.newStudent(), id, firstName, lastName, grade: '3', enrolled: true, dateAdded: '', triennialDue });
      data.sessionLogs.push({ ...defaults.newSessionLog(), id: `log-${id}`, date: today, studentId: id, attendance: 'Present', setting: 'Individual', minutes: 30 });
    }
    const need = caseloadEvalAgenda.buildCaseloadEvalAgenda(data, today).needs.find((n) => n.student.id === 's1');
    assert.ok(need?.reedBy, 'the fixture needs a REED');
    return { data, reedBy: need.reedBy };
  } finally {
    await loader.close();
  }
}

test('Calendar create links open their drawer once per visit; Today shows and clears the student filter', {
  timeout: 180_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-drawer-intent-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const { data, reedBy } = await fixture();
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(data));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const electron = createRequire(import.meta.url)('electron');
  const env = { ...process.env, SLP_INTENT_TEST_DIR: dir, SLP_INTENT_REED: reedBy };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'drawerIntentReturn.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
  t.diagnostic(out.trim());
});
