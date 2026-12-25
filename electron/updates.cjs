// Automatic updates from GitHub Releases (electron-updater; feed configured by "build.publish" in package.json).
// Downloads in the background, then tells the window an update is ready; installing happens on
// "Restart to update" or the next time the app quits. If a Mac can't download or install a release
// it found (for example an unsigned build that macOS won't swap in), the window offers the download page.

const { app, BrowserWindow, ipcMain } = require('electron');

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let state = { status: 'idle', version: '', error: '' };

function send() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update:state', state);
}

function supported() {
  // Dev runs and the Windows "portable" exe can't self-update.
  return app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR;
}

/** prepareToClose(win) resolves false when edits couldn't be saved and the user chose to keep the planner open. */
function start(prepareToClose) {
  state = { ...state, supported: supported(), manualMac: false };
  ipcMain.handle('update:state', () => state);
  if (!supported()) return;

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let downloading = ''; // the release currently being downloaded after update-available
  let downloaded = ''; // the release already downloaded and ready to install

  const set = (s) => {
    state = { ...state, error: '', manualMac: false, ...s };
    send();
  };
  autoUpdater.on('checking-for-update', () => {
    downloading = '';
    if (!downloaded) set({ status: 'checking' });
  });
  autoUpdater.on('update-not-available', () => {
    downloading = '';
    if (downloaded) set({ status: 'ready', version: downloaded });
    else set({ status: 'current' });
  });
  autoUpdater.on('update-available', (info) => {
    downloading = info.version;
    if (downloaded && info.version === downloaded) set({ status: 'ready', version: downloaded });
    else set({ status: 'downloading', version: info.version });
  });
  autoUpdater.on('update-downloaded', (info) => {
    downloading = '';
    downloaded = info.version;
    set({ status: 'ready', version: info.version });
  });
  autoUpdater.on('error', (err) => {
    const failedDownload = downloading;
    downloading = '';
    if (downloaded) {
      set({ status: 'ready', version: downloaded });
      return;
    }
    const error = friendlyError(err);
    // A Mac that found a release but couldn't download or install it: point to the download page instead.
    if (process.platform === 'darwin' && failedDownload && error !== 'no internet connection')
      set({ status: 'available', version: failedDownload, manualMac: true });
    else set({ status: 'error', error });
  });

  const check = () => autoUpdater.checkForUpdates().catch(() => undefined);
  ipcMain.handle('update:check', async () => { await check(); });
  // Silent, then reopen: without these Windows shows the whole setup wizard again. (Mac ignores both.)
  // The installer closes the app itself, so the last edits have to be saved before it starts.
  ipcMain.handle('update:install', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win && !(await prepareToClose(win))) return;
    autoUpdater.quitAndInstall(true, true);
  });

  setTimeout(check, 10_000);
  setInterval(check, CHECK_EVERY_MS);
}

module.exports = { start };

/** electron-updater errors embed full HTTP dumps; keep the first line and translate the common cases. */
function friendlyError(err) {
  const text = String(err?.message ?? err);
  if (/ENOTFOUND|ENETUNREACH|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_NETWORK_IO_SUSPENDED|ERR_TIMED_OUT|ETIMEDOUT/.test(text))
    return 'no internet connection';
  if (/^\s*404\b/.test(text) || /latest(-mac)?\.yml/.test(text)) return 'no published release found';
  return text.split('\n')[0].slice(0, 160);
}
