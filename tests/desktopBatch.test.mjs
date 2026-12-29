// Focused tests for R01-04 (startup error dialog + quit), R02-04 (Google Sheets /u/N/ links), and R01-05 (CI publish guard).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const mainPath = path.resolve(new URL('../electron/main.cjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const mainSource = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');

function loadMainHarness(t, { openImpl, fetchImpl } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-main-test-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));

  const app = new EventEmitter();
  let currentUserData = userData;
  let quitCalls = 0;
  let windowCount = 0;
  const errorBoxes = [];
  const handlers = {};

  app.getPath = (name) => {
    assert.equal(name, 'userData');
    return currentUserData;
  };
  app.setPath = (name, value) => {
    if (name === 'userData') currentUserData = value;
  };
  app.requestSingleInstanceLock = () => true;
  app.quit = () => { quitCalls++; };
  app.whenReady = () => Promise.resolve();
  app.isPackaged = false;
  app.getVersion = () => '1.7.1';

  class BrowserWindow {
    constructor() {
      windowCount++;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => 'http://localhost';
      this.webContents.isDestroyed = () => false;
      this.webContents.isCrashed = () => false;
      this.webContents.isLoadingMainFrame = () => false;
    }
    once() {}
    on() {}
    loadURL() {}
    loadFile() {}
    isDestroyed() { return false; }
    isVisible() { return false; }
    isMinimized() { return false; }
    show() {}
    focus() {}
    restore() {}
    static getAllWindows() { return []; }
  }

  const electron = {
    app,
    BrowserWindow,
    ipcMain: {
      handle: (channel, fn) => { handlers[channel] = fn; },
      on: () => {},
      off: () => {},
    },
    dialog: {
      showErrorBox: (title, content) => errorBoxes.push({ title, content }),
      showMessageBox: async () => ({ response: 0 }),
      showSaveDialog: async () => ({ canceled: true }),
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    },
    shell: { openPath: async () => '', openExternal: async () => {} },
    Menu: { setApplicationMenu: () => {} },
    net: {
      fetch: fetchImpl ?? (async () => ({
        ok: true,
        headers: new Headers({ 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      })),
    },
    nativeTheme: { shouldUseDarkColors: false },
  };

  const stubs = {
    electron,
    './db.cjs': { open: openImpl ?? (() => ({ lockState: () => ({ cleanupPending: false }), close: () => {} })) },
    './updates.cjs': { start: () => {} },
    './telemetry.cjs': { watchCalls: () => {}, watchWindow: () => {}, start: () => {} },
  };

  const customRequire = (spec) => {
    if (spec in stubs) return stubs[spec];
    if (spec.startsWith('./')) return require(path.resolve(path.dirname(mainPath), spec));
    return require(spec);
  };

  const wrapped = `(function(require, module, exports, __filename, __dirname) {\n${mainSource}\n})`;
  const fn = runInNewContext(wrapped, { console, process: { ...process, env: { ...process.env, SLP_DATA_DIR: '' } }, setTimeout, clearTimeout });
  const mod = { exports: {} };
  fn(customRequire, mod, mod.exports, mainPath, path.dirname(mainPath));

  return {
    app,
    handlers,
    errorBoxes,
    getQuitCalls: () => quitCalls,
    getWindowCount: () => windowCount,
    getUserData: () => fs.realpathSync.native(currentUserData),
  };
}

test('R01-04: startup database failure shows error dialog with data and backups folders, quits, and ignores second-instance', async (t) => {
  const origError = console.error;
  t.after(() => { console.error = origError; });
  console.error = () => {};

  const h = loadMainHarness(t, {
    openImpl: () => { throw new Error('SQLITE_CORRUPT: database disk image is malformed'); },
  });

  // Flush the app.whenReady() promise chain.
  await new Promise((r) => setImmediate(r));

  assert.equal(h.errorBoxes.length, 1);
  assert.match(h.errorBoxes[0].title, /could not open/i);
  assert.ok(h.errorBoxes[0].content.includes(h.getUserData()), 'dialog should include data folder');
  assert.ok(h.errorBoxes[0].content.includes(path.join(h.getUserData(), 'backups')), 'dialog should include backups folder');
  assert.match(h.errorBoxes[0].content, /SQLITE_CORRUPT/);
  assert.equal(h.getQuitCalls(), 1);
  assert.equal(h.getWindowCount(), 0);

  // A second-instance event after startup failure must not open a window against undefined db.
  h.app.emit('second-instance');
  await new Promise((r) => setImmediate(r));
  assert.equal(h.getWindowCount(), 0);
});

test('R02-04: Google Sheets import accepts /spreadsheets/u/<n>/d/<id> account-scoped URLs', async (t) => {
  const fetched = [];
  const h = loadMainHarness(t, {
    fetchImpl: async (url) => {
      fetched.push(url);
      return {
        ok: true,
        headers: new Headers({ 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        arrayBuffer: async () => new Uint8Array([80, 75]).buffer,
      };
    },
  });

  await h.handlers['sheet:download'](null, 'https://docs.google.com/spreadsheets/d/abc123_DEF-9/edit');
  await h.handlers['sheet:download'](null, 'https://docs.google.com/spreadsheets/u/0/d/acct0_ID-42/edit#gid=0');
  await h.handlers['sheet:download'](null, 'https://docs.google.com/spreadsheets/u/12/d/acct12_ID/edit?usp=sharing');

  assert.deepEqual(fetched, [
    'https://docs.google.com/spreadsheets/d/abc123_DEF-9/export?format=xlsx',
    'https://docs.google.com/spreadsheets/d/acct0_ID-42/export?format=xlsx',
    'https://docs.google.com/spreadsheets/d/acct12_ID/export?format=xlsx',
  ]);

  await assert.rejects(
    () => h.handlers['sheet:download'](null, 'https://example.com/spreadsheets/u/0/d/abc/edit'),
    /Google Sheets link/,
  );
  await assert.rejects(
    () => h.handlers['sheet:download'](null, 'https://docs.google.com/spreadsheets/u/abc/d/xyz/edit'),
    /Google Sheets link/,
  );
});

const readGithub = (path) => fs.readFileSync(new URL('../.github/' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** The text of each job in a workflow, by job name. */
function jobsOf(yml) {
  const parts = yml.slice(yml.indexOf('\njobs:\n') + 7).split(/^ {2}(\w+):\n/m).slice(1);
  return Object.fromEntries(parts.flatMap((name, i) => (i % 2 ? [] : [[name, parts[i + 1]]])));
}

test('R01-05: build.yml only publishes a release when dispatched with publish on', () => {
  const yml = readGithub('workflows/build.yml');
  const { draft, build, publish } = jobsOf(yml);
  assert.match(yml, /\non:\n {2}workflow_dispatch:\n {4}inputs:\n {6}publish:\n[^\n]*\n {8}type: boolean\n {8}default: false\n\n/);
  assert.doesNotMatch(yml, /^\s+(push|tags|pull_request|schedule):/m);

  assert.match(draft, /needs: server\n {4}if: inputs\.publish == true\n/);
  assert.match(draft, /refs\/heads\/main[\s\S]*exit 1/);
  assert.match(draft, /already published[\s\S]*exit 1[\s\S]*already exists on another commit[\s\S]*exit 1[\s\S]*-X DELETE[\s\S]*gh release create "v\$\{VERSION\}" --draft --target "\$GITHUB_SHA"/);

  assert.match(build, /electron-builder \$\{\{ matrix\.target \}\} --publish never/);
  assert.match(build, /if: inputs\.publish == true\n[\s\S]*latest\*\.yml\)\n\s+gh release upload "v\$\{VERSION\}" "\$\{files\[@\]\}" --clobber/);
  assert.match(build, /upload-artifact@v5\n {8}if: inputs\.publish == false\n[\s\S]*if-no-files-found: error\n {10}retention-days: 3\n {10}compression-level: 0/);
  const order = ['Build installers', 'Verify packaged outputs', 'Smoke-launch', 'Upload to the draft release', 'upload-artifact'].map((s) => build.indexOf(s));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)), 'nothing is uploaded before it is checked');

  assert.match(publish, /needs: \[server, draft, build\]\n {4}if: inputs\.publish == true\n/);
  const check = publish.slice(0, publish.indexOf('gh release edit "v${VERSION}" --draft=false --latest'));
  for (const asset of ['latest.yml', 'latest-mac.yml', '-mac.zip', '-mac.dmg', 'SLP-Planner-Setup-${VERSION}.exe']) {
    assert.ok(check.includes(asset), `${asset} is checked before publishing`);
  }
});

test('CI and packaging share the same server and desktop checks', () => {
  const ci = readGithub('workflows/ci.yml');
  const build = readGithub('workflows/build.yml');
  const action = readGithub('actions/checks/action.yml');
  for (const workflow of [ci, build]) {
    assert.match(workflow, /server:[\s\S]*runs-on: ubuntu-latest[\s\S]*uses: .\/\.github\/actions\/checks\s+with:\s+directory: 'server'/);
    assert.match(workflow, /windows-latest[\s\S]*macos-latest[\s\S]*uses: .\/\.github\/actions\/checks\s+with:\s+directory: '\.'/);
  }
  assert.match(ci, /push:\s+branches: \[main\]\s+pull_request:\s+workflow_dispatch:/);
  assert.match(ci, /group: .*pull_request.number \|\| github.ref.*\s+cancel-in-progress: true/);
  for (const job of Object.values(jobsOf(ci))) {
    assert.match(job, /^ {4}if: github\.event_name != 'push' \|\| !startsWith\(github\.event\.head_commit\.message, 'Release v'\)$/m);
  }
  assert.match(action, /skip-typecheck:\n[^\n]*\n {4}default: 'false'/);
  assert.match(action, /npm ci\s+if \[\[ "\$\{\{ inputs\.skip-typecheck \}\}" != true \]\]; then npm run typecheck; fi\s+npm test/);
  assert.match(action, /if: inputs.directory == '\.'[\s\S]*npm run build/);
  assert.match(action, /if: failure\(\)\s+uses: actions\/upload-artifact/);
  assert.match(action, /screenshots\//);
  assert.match(action, /\*\.log/);
  assert.match(build, /skip-typecheck: \$\{\{ runner\.os == 'macOS' \}\}/);
  assert.match(build, /::warning::.*unsigned/);
});
