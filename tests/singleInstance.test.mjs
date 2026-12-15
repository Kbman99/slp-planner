import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
const main = fileURLToPath(new URL('../electron/main.cjs', import.meta.url));
const database = fileURLToPath(new URL('../electron/db.cjs', import.meta.url));

test('Only one Electron instance opens a planner database, while another data directory can start', {
  timeout: 90_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-single-instance-'));
  const processes = [];
  t.after(async () => {
    for (const { child } of processes) child.kill();
    await Promise.allSettled(processes.map(({ closed }) => closed));
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const ownerDir = path.join(dir, 'owner');
  const alias = path.join(dir, 'alias');
  const entry = path.join(dir, 'entry.cjs');
  await mkdir(ownerDir);
  await symlink(ownerDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(entry, `
    const { watch } = require('node:fs');
    const { app, BrowserWindow } = require('electron');
    const owner = process.env.SLP_TEST_OWNER_DIR;
    if (owner) app.setPath('userData', owner);
    process.env.VITE_DEV_URL = 'data:text/html,<title>Singleton test</title>';

    const database = require(${JSON.stringify(database)});
    const { open } = database;
    database.open = (file) => {
      console.log('opening planner database', file);
      return open(file);
    };
    require(${JSON.stringify(main)});

    app.whenReady().then(() => {
      const [win] = BrowserWindow.getAllWindows();
      if (!win) return;
      win.webContents.once('dom-ready', () => {
        if (!owner) {
          win.destroy();
          app.quit();
          return;
        }
        // macOS minimizes with an animation: report once the window has actually gone down (or after 5s).
        let reported = false;
        const report = () => {
          if (reported) return;
          reported = true;
          console.log('owner minimized:', win.isMinimized());
        };
        win.once('minimize', report);
        setTimeout(report, 5000);
        win.minimize();
        const focus = win.focus.bind(win);
        win.focus = () => {
          focus();
          console.log('owner focused');
        };
        app.once('second-instance', async () => {
          await app.whenReady();
          // Restoring animates on macOS too: give it until the restore event or 5s.
          if (win.isMinimized()) await Promise.race([new Promise((r) => win.once('restore', r)), new Promise((r) => setTimeout(r, 5000))]);
          console.log('owner restored:', !win.isMinimized());
        });
        const watcher = watch(owner, (_event, file) => {
          if (file !== 'quit-test') return;
          watcher.close();
          win.destroy();
          app.quit();
        });
      });
    });
  `);

  const electron = createRequire(import.meta.url)('electron');
  function launch(dataDir, owner = false) {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.SLP_DATA_DIR;
    delete env.SLP_TEST_OWNER_DIR;
    env[owner ? 'SLP_TEST_OWNER_DIR' : 'SLP_DATA_DIR'] = dataDir;
    const child = spawn(electron, [entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = once(child, 'close');
    const run = { child, closed, output: '' };
    child.stdout.on('data', (chunk) => { run.output += chunk; });
    child.stderr.on('data', (chunk) => { run.output += chunk; });
    processes.push(run);
    return run;
  }

  // A stuck step fails with every process's output instead of a bare timeout.
  const within = (promise, label) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} took over 25s\n${processes.map((p, i) => `--- process ${i}\n${p.output}`).join('\n')}`)), 25_000).unref()),
  ]);

  async function waitForOutput(run, message) {
    if (run.output.includes(message)) return;
    await within(Promise.race([
      new Promise((resolve) => {
        const check = () => {
          if (!run.output.includes(message)) return;
          run.child.stdout.off('data', check);
          resolve();
        };
        run.child.stdout.on('data', check);
      }),
      run.closed.then(() => assert.fail(`Expected ${message}\n${run.output}`)),
    ]), `waiting for "${message}"`);
  }

  const owner = launch(ownerDir, true);
  await waitForOutput(owner, 'owner minimized: true');

  const isolated = launch(path.join(dir, 'isolated'));
  assert.equal((await within(isolated.closed, 'isolated exit'))[0], 0, isolated.output);
  assert.match(isolated.output, /opening planner database/);

  const duplicate = launch(alias);
  assert.equal((await within(duplicate.closed, 'duplicate exit'))[0], 0, duplicate.output);
  assert.doesNotMatch(duplicate.output, /opening planner database/, `${owner.output}\n${duplicate.output}`);
  await waitForOutput(owner, 'owner restored: true');
  assert.match(owner.output, /owner focused/);
  await writeFile(path.join(ownerDir, 'quit-test'), '');
  assert.equal((await within(owner.closed, 'owner exit'))[0], 0, owner.output);

  const reopened = launch(ownerDir);
  assert.equal((await within(reopened.closed, 'reopened exit'))[0], 0, reopened.output);
  assert.match(reopened.output, /opening planner database/);
});
