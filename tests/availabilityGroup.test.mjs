// Drives Availability in an invisible Electron window with invented data: finding students, picking a group across
// filters, planning it, and closing the plan drawer with and without changes.
// Everything lives in a temp folder, the desktop bridge is a stand-in, and web requests are blocked.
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
import { loadTestData } from '../scripts/testData.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

test('Availability finds students, keeps a picked group and guards unsaved plans', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-availability-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const data = await loadTestData();
  // Every weekday is open, whatever day the test runs.
  Object.assign(data.settings.tracker, { noSchoolWeeks: [], noSchoolDays: [], firstMonday: '2020-01-06', lastDay: '2099-12-31' });
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(data));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const env = { ...process.env, SLP_AVAILABILITY_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(createRequire(import.meta.url)('electron'), [path.join(root, 'tests', 'availabilityGroup.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
