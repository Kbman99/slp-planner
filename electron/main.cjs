const { app, BrowserWindow, ipcMain, dialog, shell, Menu, net, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { open } = require('./db.cjs');
const lockCrypto = require('./crypto.cjs');
const { createLockSession } = require('./lockSession.cjs');
const { readLockRecord, finishLockMaintenance } = require('./lockState.cjs');
const { createFolderBackups } = require('./folderBackups.cjs');
const { createCloseGuard } = require('./closeGuard.cjs');
const { applyEdits, replaceEverything } = require('./dataWrites.cjs');
const updates = require('./updates.cjs');
const telemetry = require('./telemetry.cjs');

// Lets tests and portable setups point the app at another data folder.
if (process.env.SLP_DATA_DIR) app.setPath('userData', process.env.SLP_DATA_DIR);
const dataDir = () => app.getPath('userData');
// Resolve aliases before Electron uses userData to identify the owning instance.
fs.mkdirSync(dataDir(), { recursive: true });
app.setPath('userData', fs.realpathSync.native(dataDir()));
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

// Before any handler is registered, so every one is covered.
telemetry.watchCalls(ipcMain);

let db;
const backupDir = () => path.join(dataDir(), 'backups');

// ----- App lock (password + encrypted data) -----
// The database holds the salt and check value. Older databases may still read these from lock.json.
const legacyLockFile = () => path.join(dataDir(), 'lock.json');
const lock = createLockSession();
const { assertUnlocked } = lock;

function finishLockCleanup() {
  try {
    finishLockMaintenance(db, legacyLockFile(), backupDir());
  } catch {
    // The change is already committed. Leave pending cleanup marked for the next startup.
    console.warn('App lock maintenance did not finish.');
  }
}

function changeLock(all, record, codec) {
  db.rewriteLock(all, record, codec);
  lock.set(record, codec);
  finishLockCleanup();
}

ipcMain.handle('lock:status', () => ({
  enabled: lock.enabled(),
  unlocked: !lock.isLocked(),
  cleanupPending: db.lockState()?.cleanupPending ?? false,
}));

ipcMain.handle('lock:unlock', async (_e, password) => {
  if (!lock.enabled()) return true;
  const codec = lockCrypto.openLock(lock.record(), password);
  if (!codec) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return false;
  }
  lock.unlock(codec);
  db.setCodec(codec);
  return true;
});

ipcMain.handle('lock:lock', () => {
  if (!lock.enabled()) return;
  lock.lock();
  db.setCodec(null);
});

/**
 * Encrypt the backups in the user's backup folder with the lock as it is now. `oldPassword` opens backups made
 * with the previous password. Never fails the lock change: the backups are counted instead.
 */
function resealFolderBackups(folder, oldPassword) {
  try {
    return folderBackups.reseal(folder, (text) => (oldPassword ? lockCrypto.openBackup(text, oldPassword) : null));
  } catch {
    console.warn('Backup folder not re-encrypted.');
    return { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 0, failed: true };
  }
}

ipcMain.handle('lock:enable', (_e, password, folder) => {
  if (lock.enabled()) throw new Error('The lock is already on.');
  const all = db.load() ?? {};
  const { record, codec } = lockCrypto.createLock(password);
  changeLock(all, record, codec);
  return { backups: resealFolderBackups(folder) };
});

ipcMain.handle('lock:change', (_e, oldPassword, newPassword, folder) => {
  if (!lock.enabled()) throw new Error('The lock is off.');
  const current = lockCrypto.openLock(lock.record(), oldPassword);
  if (!current) return false;
  const { record, codec } = lockCrypto.createLock(newPassword);
  changeLock(loadWithCodec(current), record, codec);
  return { backups: resealFolderBackups(folder, oldPassword) };
});

ipcMain.handle('lock:disable', (_e, password) => {
  if (!lock.enabled()) return true;
  const codec = lockCrypto.openLock(lock.record(), password);
  if (!codec) return false;
  changeLock(loadWithCodec(codec), null, null);
  return true;
});

function loadWithCodec(codec) {
  db.setCodec(codec);
  try {
    return db.load() ?? {};
  } finally {
    db.setCodec(lock.codec());
  }
}

/** Plain JSON of an encrypted backup file, or null for a wrong password. */
ipcMain.handle('lock:openBackup', (_e, sealedText, password) => lockCrypto.openBackup(sealedText, password));

// ----- Data -----
ipcMain.handle('data:load', () => {
  assertUnlocked();
  return db.load();
});

ipcMain.handle('data:apply', (_e, ops) => {
  assertUnlocked();
  return applyEdits(db, backupDir(), ops);
});

ipcMain.handle('data:replace', (_e, all, reason) => {
  assertUnlocked();
  return replaceEverything(db, backupDir(), all, reason, lock.seal);
});

const printPdf = (contents) =>
  contents.printToPDF({
    pageSize: 'Letter',
    printBackground: true,
    margins: { top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 },
  });

/** Ask where to save planner data and write it there. The page is gone if the app locked meanwhile, so say so from here. */
async function saveToPickedFile(win, options, makeContent) {
  const pickFile = async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, options);
    return canceled ? null : filePath;
  };
  try {
    return await lock.saveToPickedFile(pickFile, makeContent);
  } catch (e) {
    if (e.message === 'LOCKED' && !win.isDestroyed()) {
      void dialog.showMessageBox(win, {
        type: 'warning',
        message: "The file wasn't saved",
        detail: 'The planner locked itself before the file could be saved. Unlock it and save the file again.',
      });
    }
    throw e;
  }
}

ipcMain.handle('file:save', (e, { defaultName, text }) => {
  const ext = path.extname(defaultName).slice(1) || 'json';
  const options = {
    defaultPath: defaultName,
    filters: [{ name: { ics: 'Calendar', csv: 'Spreadsheet' }[ext] ?? 'Backup', extensions: [ext] }],
  };
  return saveToPickedFile(BrowserWindow.fromWebContents(e.sender), options, () => (ext === 'json' ? lock.seal(text) : text));
});

// The page's print styles decide what is in it, page numbers included, so a PDF, the preview and paper all match.
ipcMain.handle('file:previewPdf', (e) => {
  assertUnlocked();
  return printPdf(e.sender);
});

ipcMain.handle('file:savePdf', (e, defaultName) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  return saveToPickedFile(win, { defaultPath: defaultName, filters: [{ name: 'PDF', extensions: ['pdf'] }] }, () => printPdf(win.webContents));
});

ipcMain.handle('file:open', async (e, { extensions }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: 'File', extensions }],
  });
  if (canceled || !filePaths[0]) return null;
  const buf = fs.readFileSync(filePaths[0]);
  return { name: path.basename(filePaths[0]), bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
});

/**
 * Download a Google Sheet as .xlsx from its share link. Works when the sheet is shared as
 * "Anyone with the link can view"; otherwise Google answers with a sign-in page.
 */
ipcMain.handle('sheet:download', async (_e, url) => {
  const m = /docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/.exec(String(url));
  if (!m) throw new Error("That doesn't look like a Google Sheets link.");
  const res = await net.fetch(`https://docs.google.com/spreadsheets/d/${m[1]}/export?format=xlsx`);
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.includes('spreadsheetml')) {
    throw new Error(
      'Google did not return the spreadsheet. Share it as "Anyone with the link can view", or use File → Download → Microsoft Excel and import the file instead.',
    );
  }
  return { name: 'Google Sheet.xlsx', bytes: await res.arrayBuffer() };
});

ipcMain.handle('data:folder', () => shell.openPath(dataDir()));

// ----- Backups to a user-chosen folder (e.g. a Google Drive / OneDrive synced folder) -----
const folderBackups = createFolderBackups(dataDir(), lock.seal);

ipcMain.handle('backup:chooseFolder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a backup folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return canceled || !filePaths[0] ? null : filePaths[0];
});

ipcMain.handle('backup:status', (_e, folder) => folderBackups.status(folder));

ipcMain.handle('backup:write', (_e, folder, text) => {
  assertUnlocked();
  return folderBackups.write(folder, text);
});

ipcMain.handle('backup:openFolder', (_e, folder) => folder && shell.openPath(folder));

ipcMain.handle('link:open', (_e, url) => {
  if (/^(https?:|mailto:|tel:)/i.test(url)) return shell.openExternal(url);
});

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:isDev', () => !app.isPackaged);

// ----- Closing -----
let quitting = false;
let saveRequests = 0;

/** Have the page save what it still holds. A page that isn't running the planner has nothing to save. */
function requestSave(win, signal) {
  const contents = win.webContents;
  if (contents.isDestroyed() || contents.isCrashed() || contents.isLoadingMainFrame()) return true;
  return new Promise((resolve) => {
    const id = ++saveRequests;
    const finish = (ok) => {
      ipcMain.off('window:saved', answer);
      signal.removeEventListener('abort', cancel);
      resolve(ok);
    };
    const cancel = () => finish(false);
    const answer = (e, answered, ok) => {
      if (e.sender !== contents || answered !== id) return;
      finish(ok === true);
    };
    ipcMain.on('window:saved', answer);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      contents.send('window:save', id);
    } catch {
      cancel();
    }
  });
}

async function askAboutUnsaved(win, why) {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    message: why === 'failed' ? "Your last changes aren't saved" : 'Your last changes are still being saved',
    detail:
      (why === 'failed' ? "They couldn't be written to this computer. " : '') +
      'If you close the planner now, they will be lost. Everything saved before them is safe.',
    buttons: ['Keep planner open', 'Try again', 'Close without saving'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return ['stay', 'retry', 'discard'][response];
}

const closeGuard = createCloseGuard({ requestSave, ask: askAboutUnsaved });

// ----- Window -----
function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    title: app.isPackaged ? 'SLP Planner' : 'SLP Planner (DEV)',
    // Development runs get a "DEV" badge so they're easy to tell apart from the installed app.
    icon: app.isPackaged ? path.join(__dirname, '..', 'dist', 'icon.png') : path.join(__dirname, '..', 'build', 'icon-dev.png'),
    autoHideMenuBar: true,
    // Shown once the first frame (the loading screen) is painted, so the window never flashes blank white.
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#19151f' : '#fffcfa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Chromium's PDF viewer, for the print preview.
      plugins: true,
    },
  });
  // Links never navigate the app window; they open in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:|tel:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (ev, url) => {
    if (url !== win.webContents.getURL()) {
      ev.preventDefault();
      if (/^(https?:|mailto:|tel:)/i.test(url)) shell.openExternal(url);
    }
  });
  const reveal = () => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  };
  win.once('ready-to-show', reveal);
  win.webContents.once('dom-ready', reveal);
  // Show promptly on the themed loading screen rather than leaving the user waiting on the JS bundle.
  setTimeout(reveal, 350);
  if (process.env.VITE_DEV_URL) win.loadURL(process.env.VITE_DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const reload = input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r');
      if (reload) {
        event.preventDefault();
        win.webContents.reloadIgnoringCache();
      }
    });
  }
  telemetry.watchWindow(win);
  closeGuard.watch(win, {
    resume: () => win.close(),
    cancelled: () => {
      quitting = false;
    },
  });
  return win;
}

let startupFailed = false;
const ready = app.whenReady().then(() => {
  try {
    db = open(path.join(dataDir(), 'slp-planner.db'));
    lock.set(readLockRecord(db, legacyLockFile()), null);
    finishLockCleanup();
    Menu.setApplicationMenu(null);
    if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(path.join(__dirname, '..', 'build', 'icon-dev.png'));
    createWindow();
    updates.start(closeGuard.prepare);
    telemetry.start();
    app.on('activate', () => !startupFailed && db && BrowserWindow.getAllWindows().length === 0 && createWindow());
  } catch (err) {
    startupFailed = true;
    console.error('SLP Planner failed to start:', err);
    const reason = err instanceof Error ? err.message : String(err);
    dialog.showErrorBox(
      'SLP Planner could not open your data',
      'The planner database or lock settings could not be read.\n\n' +
        `Data folder: ${dataDir()}\n` +
        `Local backups folder: ${backupDir()}\n\n` +
        `Details: ${reason}`,
    );
    quitting = true;
    app.quit();
  }
});
app.on('second-instance', () => {
  // A launch during startup must wait until the database and first window are ready.
  void ready.then(() => {
    if (startupFailed || !db) return;
    const win = BrowserWindow.getAllWindows()[0] ?? createWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
});
app.on('before-quit', () => {
  quitting = true;
});
app.on('window-all-closed', () => {
  if (quitting || process.platform !== 'darwin') app.quit();
});
app.on('will-quit', () => db?.close());
