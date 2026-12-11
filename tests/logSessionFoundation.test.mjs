// End-to-end synthetic Electron check for LogSession foundation: optional Start time, explicit plannedOccurrence,
// Load plan, draft save/resume, date edit preserving original occurrence, and Save & next across same-day plans.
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

async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults } = await loader.loadLibs(['defaults']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    data.settings.tracker = {
      ...data.settings.tracker,
      firstMonday: '2026-08-17',
      lastDay: '2027-05-28',
      indirectWeeks: [],
      noSchoolWeeks: [],
      noSchoolDays: [],
    };
    data.students = [
      {
        ...defaults.newStudent(),
        id: 's1',
        firstName: 'Maya',
        lastName: 'Sample',
        grade: '3',
        enrolled: true,
        dateAdded: '2026-08-17',
        perPeriod: 'Weekly',
        sessionsPerPeriod: 2,
        serviceMinutes: 30,
      },
    ];
    data.goals = [
      {
        ...defaults.newGoal(),
        id: 'g1',
        studentId: 's1',
        goal: 'Goal 1',
        nickname: '/r/ words',
        start: '2026-08-17',
        status: 'Active',
      },
    ];
    data.plannedSessions = [
      {
        ...defaults.newPlannedSession(),
        id: 'plan-am1',
        studentIds: ['s1'],
        start: 9 * 60,
        minutes: 20,
        date: '2026-12-10',
        everyWeeks: 0,
        weekdays: [],
        setting: 'Push-In',
      },
      {
        ...defaults.newPlannedSession(),
        id: 'plan-am2',
        studentIds: ['s1'],
        start: 9 * 60,
        minutes: 30,
        date: '2026-12-10',
        everyWeeks: 0,
        weekdays: [],
        setting: 'Individual',
      },
    ];
    return data;
  } finally {
    await loader.close();
  }
}

test('LogSession carries optional Start time and plannedOccurrence through Load plan, draft resume, date edit, and Save & next', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-log-foundation-'));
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
  const env = { ...process.env, SLP_LOG_FOUNDATION_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'logSessionFoundation.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
