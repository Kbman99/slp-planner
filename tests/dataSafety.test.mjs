// Restoring, locking, exporting and closing in the real app, when saving or copying goes wrong. Invented students only.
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
import { openLock } from '../electron/crypto.cjs';
import { open } from '../electron/db.cjs';
import { createTestLoader } from './viteLoader.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

async function fixture(dir) {
  const loader = await createTestLoader();
  try {
    const { defaults } = await loader.loadLibs(['defaults']);
    const planner = (count) => {
      const data = defaults.emptyData();
      data.settings.tutorialSeen = true;
      data.settings.gettingStarted = { calendarReviewed: true, hidden: true };
      for (let i = 0; i < count; i++) data.students.push({ ...defaults.newStudent(), id: `s${i}`, firstName: `Kid${i}`, lastName: 'Sample' });
      return data;
    };
    const db = open(path.join(dir, 'data', 'slp-planner.db'));
    db.replaceAll(defaults.emptyData());
    await writeFile(path.join(dir, 'upgrade.json'), JSON.stringify(planner(3)));
    db.close();
    await writeFile(path.join(dir, 'data', 'telemetry.json'), JSON.stringify({ consent: false, consentVersion: 99 }));
    await writeFile(path.join(dir, 'backup.json'), JSON.stringify(planner(1)));
  } finally {
    await loader.close();
  }
}

test('Edits and the current planner survive failed saves, wrong files, locking and closing', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-data-safety-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await fixture(dir);
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const electron = createRequire(import.meta.url)('electron');
  const env = { ...process.env, SLP_SAFETY_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'dataSafety.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /quitting straight after typing saves first/, out);

  const db = open(path.join(dir, 'data', 'slp-planner.db'));
  try {
    db.setCodec(openLock(db.lockState().record, 'synthetic password'));
    assert.equal(db.load().settings.userName, 'Last edit');
  } finally {
    db.close();
  }
});
