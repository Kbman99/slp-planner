import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../electron/updates.cjs', import.meta.url), 'utf8');

function setup(platform, { portable = false, packaged = true } = {}) {
  const handlers = {};
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => updater.emit('update-available', { version: '2.0.0' });
  const electron = {
    app: { isPackaged: packaged },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: (key, fn) => { handlers[key] = fn; } },
  };
  const module = {};
  const modules = { electron, 'electron-updater': { autoUpdater: updater } };
  runInNewContext(source, { module, require: name => modules[name], setTimeout() {}, setInterval() {},
    process: { platform, env: { PORTABLE_EXECUTABLE_DIR: portable ? 'portable' : '' } } });
  module.exports.start();
  return { handlers, updater, state: handlers['update:state'] };
}

test('Macs and installed Windows update automatically', async () => {
  for (const platform of ['darwin', 'win32']) {
    const { handlers, updater, state } = setup(platform);
    assert.equal(state().manualMac, false);
    assert.equal(updater.autoDownload, true);
    assert.equal(updater.autoInstallOnAppQuit, true);
    assert.equal(typeof handlers['update:install'], 'function');
    await handlers['update:check']();
    assert.equal(state().status, 'downloading');
    updater.emit('update-downloaded', { version: '2.0.0' });
    assert.equal(state().status, 'ready');
  }
});

test('a Mac that finds a release but cannot download or install it offers the download page', async () => {
  const { handlers, updater, state } = setup('darwin');
  await handlers['update:check']();
  updater.emit('error', new Error('Code signature at URL did not pass validation'));
  assert.equal(state().status, 'available');
  assert.equal(state().version, '2.0.0');
  assert.equal(state().manualMac, true);
});

test('a lost connection stays an error, and Windows never switches to manual updates', async () => {
  const mac = setup('darwin');
  await mac.handlers['update:check']();
  mac.updater.emit('error', new Error('getaddrinfo ENOTFOUND github.com'));
  assert.equal(mac.state().status, 'error');
  assert.equal(mac.state().error, 'no internet connection');

  const win = setup('win32');
  await win.handlers['update:check']();
  win.updater.emit('error', new Error('Code signature at URL did not pass validation'));
  assert.equal(win.state().status, 'error');
  assert.equal(win.state().manualMac, false);

  // An error with no release found (e.g. no published release yet) is reported, not turned into a download.
  const fresh = setup('darwin');
  fresh.updater.emit('error', new Error('404 latest-mac.yml'));
  assert.equal(fresh.state().status, 'error');
});

test('R02-02: a failed periodic check keeps a downloaded ready update and does not trigger manualMac', async () => {
  for (const platform of ['darwin', 'win32']) {
    const { handlers, updater, state } = setup(platform);
    await handlers['update:check']();
    updater.emit('update-downloaded', { version: '2.0.0' });
    assert.equal(state().status, 'ready');

    // Simulate a later 6-hour check that fails on wake (network changed / timed out / arbitrary error).
    updater.emit('checking-for-update');
    assert.equal(state().status, 'ready');
    updater.emit('error', new Error('net::ERR_NETWORK_CHANGED'));
    assert.equal(state().status, 'ready');
    assert.equal(state().version, '2.0.0');
    assert.equal(state().error, '');
    assert.equal(state().manualMac, false);

    updater.emit('checking-for-update');
    updater.emit('error', new Error('502 Bad Gateway'));
    assert.equal(state().status, 'ready');
    assert.equal(state().manualMac, false);
  }
});

test('R02-02: transient network errors during Mac download stay error instead of manualMac', async () => {
  for (const msg of ['net::ERR_NETWORK_CHANGED', 'net::ERR_NETWORK_IO_SUSPENDED', 'net::ERR_TIMED_OUT']) {
    const mac = setup('darwin');
    await mac.handlers['update:check']();
    mac.updater.emit('error', new Error(msg));
    assert.equal(mac.state().status, 'error', msg);
    assert.equal(mac.state().error, 'no internet connection', msg);
    assert.equal(mac.state().manualMac, false, msg);
  }
});

test('R02-03: manualMac clears once a later check succeeds or reaches ready/current', async () => {
  const mac = setup('darwin');
  await mac.handlers['update:check']();
  mac.updater.emit('error', new Error('Code signature at URL did not pass validation'));
  assert.equal(mac.state().status, 'available');
  assert.equal(mac.state().manualMac, true);

  // Later check succeeds and downloads -> manualMac must be cleared.
  mac.updater.emit('checking-for-update');
  assert.equal(mac.state().manualMac, false);
  await mac.handlers['update:check']();
  mac.updater.emit('update-downloaded', { version: '2.0.1' });
  assert.equal(mac.state().status, 'ready');
  assert.equal(mac.state().version, '2.0.1');
  assert.equal(mac.state().manualMac, false);

  // Also clears when a later check finds no update (current).
  const mac2 = setup('darwin');
  await mac2.handlers['update:check']();
  mac2.updater.emit('error', new Error('Code signature at URL did not pass validation'));
  assert.equal(mac2.state().manualMac, true);
  mac2.updater.emit('update-not-available');
  assert.equal(mac2.state().status, 'current');
  assert.equal(mac2.state().manualMac, false);
});

test('portable and development builds still skip checks', () => {
  for (const { handlers, state } of [setup('win32', { portable: true }), setup('darwin', { packaged: false })]) {
    assert.equal(state().supported, false);
    assert.equal(state().manualMac, false);
    assert.equal(handlers['update:check'], undefined);
  }
});
