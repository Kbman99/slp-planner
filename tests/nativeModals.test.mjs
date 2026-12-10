// Drives the built app in an invisible Electron window with invented data, to check what only a browser can show: which
// dialog is on top, where focus goes, what Esc and page shortcuts reach, and when preview PDFs are let go.
// Everything lives in a temp folder, the desktop bridge is a stand-in, and web requests are blocked.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { loadTestData } from '../scripts/testData.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
let dir;

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'slp-native-modals-'));
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(await loadTestData()));
  await build({
    root,
    configFile: false,
    plugins: [react()],
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
});

after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

test('reports, the usage question, dismissals and print previews behave as native modals', { timeout: 120_000 }, async () => {
  const electron = createRequire(import.meta.url)('electron');
  const env = { ...process.env, SLP_MODAL_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [path.join(root, 'tests', 'nativeModals.electron.cjs')], { env });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('exit', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
