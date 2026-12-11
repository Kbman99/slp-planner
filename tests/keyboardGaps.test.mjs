// Keyboard paths through lists, tabs and the goal drawer, with real key presses.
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

/** Five students in two grades and one dismissed, all expecting reports, with a goal and a session each. */
async function fixture() {
  const loader = await createTestLoader();
  try {
    const { defaults, dates } = await loader.loadLibs(['defaults', 'dates']);
    const data = defaults.emptyData();
    data.settings.tutorialSeen = true;
    data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
    ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Zed'].forEach((firstName, i) => {
      const id = `s${i}`;
      data.students.push({
        ...defaults.newStudent(), id, firstName, lastName: `Sample${i}`, grade: i % 2 ? '3' : '4', enrolled: true, dateAdded: '', dismissed: firstName === 'Zed',
      });
      data.goals.push({ ...defaults.newGoal(), id: `g${i}`, studentId: id, goal: 'Goal 1', nickname: 'Invented', status: 'Active' });
      data.sessionLogs.push({
        ...defaults.newSessionLog(), id: `log${i}`, date: dates.addDaysISO(dates.todayISO(), -30 - i), studentId: id, attendance: 'Present', setting: 'Individual', minutes: 30,
      });
    });
    return data;
  } finally {
    await loader.close();
  }
}

test('Search, tabs, report checkboxes and the goal drawer work from the keyboard', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-keyboard-'));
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
  const env = { ...process.env, SLP_KEYBOARD_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'keyboardGaps.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
