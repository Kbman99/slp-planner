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

test('R01-05: build.yml guards draft, electron-builder publish, and publish job on push events', () => {
  const yml = fs.readFileSync(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8');
  const draftBlock = yml.slice(yml.indexOf('  draft:'), yml.indexOf('  build:'));
  const buildBlock = yml.slice(yml.indexOf('  build:'), yml.indexOf('  publish:'));
  const publishBlock = yml.slice(yml.indexOf('  publish:'));

  assert.match(draftBlock, /if:\s*github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(buildBlock, /\$GITHUB_EVENT_NAME"\s*==\s*"push"\s*&&\s*"\$GITHUB_REF"\s*==\s*refs\/tags\/v\*/);
  assert.match(publishBlock, /if:\s*github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)/);
});
