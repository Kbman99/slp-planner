const { app, BrowserWindow, ipcMain, dialog, shell, Menu, net, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { open } = require('./db.cjs');
const lockCrypto = require('./crypto.cjs');
const updates = require('./updates.cjs');
const telemetry = require('./telemetry.cjs');
// Before any handler is registered, so every one is covered.
telemetry.watchCalls(ipcMain);

let db;
// Lets tests and portable setups point the app at another data folder.
if (process.env.SLP_DATA_DIR) app.setPath('userData', process.env.SLP_DATA_DIR);
const dataDir = () => app.getPath('userData');
const backupDir = () => path.join(dataDir(), 'backups');

// ----- App lock (password + encrypted data) -----
// lock.json holds the salt and a check value; the key itself only lives in memory while unlocked.
const LOCK_FILE = () => path.join(dataDir(), 'lock.json');
let lockRecord = null; // parsed lock.json, or null when the lock is off
let lockCodec = null; // set while unlocked

const lockEnabled = () => lockRecord !== null;
const isLocked = () => lockEnabled() && !lockCodec;
const assertUnlocked = () => {
  if (isLocked()) throw new Error('LOCKED');
};

function readLock() {
  lockRecord = fs.existsSync(LOCK_FILE()) ? JSON.parse(fs.readFileSync(LOCK_FILE(), 'utf8')) : null;
}

/** Rewrite every record with the given codec (null = plain), then scrub old pages and plain backups. */
function rewriteAll(all, codec) {
  db.setCodec(codec);
  db.replaceAll(all);
  db.vacuum();
  // Automatic .db snapshots from before would still hold the old (e.g. unencrypted) data.
  if (fs.existsSync(backupDir())) {
    for (const f of fs.readdirSync(backupDir())) if (/^slp-.*\.db$/.test(f)) fs.rmSync(path.join(backupDir(), f));
  }
  db.backupDaily(backupDir());
}

ipcMain.handle('lock:status', () => ({ enabled: lockEnabled(), unlocked: !isLocked() }));

ipcMain.handle('lock:unlock', async (_e, password) => {
  if (!lockEnabled()) return true;
  const codec = lockCrypto.openLock(lockRecord, password);
  if (!codec) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return false;
  }
  lockCodec = codec;
  db.setCodec(codec);
  return true;
});

ipcMain.handle('lock:lock', () => {
  if (!lockEnabled()) return;
  lockCodec = null;
  db.setCodec(null);
});

ipcMain.handle('lock:enable', (_e, password) => {
  if (lockEnabled()) throw new Error('The lock is already on.');
  const all = db.load() ?? {};
  const { record, codec } = lockCrypto.createLock(password);
  rewriteAll(all, codec);
  fs.writeFileSync(LOCK_FILE(), JSON.stringify(record), 'utf8');
  lockRecord = record;
  lockCodec = codec;
});

ipcMain.handle('lock:change', (_e, oldPassword, newPassword) => {
  if (!lockEnabled()) throw new Error('The lock is off.');
  const current = lockCrypto.openLock(lockRecord, oldPassword);
  if (!current) return false;
  db.setCodec(current);
  const all = db.load() ?? {};
  const { record, codec } = lockCrypto.createLock(newPassword);
  rewriteAll(all, codec);
  fs.writeFileSync(LOCK_FILE(), JSON.stringify(record), 'utf8');
  lockRecord = record;
  lockCodec = codec;
  return true;
});

ipcMain.handle('lock:disable', (_e, password) => {
  if (!lockEnabled()) return true;
  const codec = lockCrypto.openLock(lockRecord, password);
  if (!codec) return false;
  db.setCodec(codec);
  const all = db.load() ?? {};
  rewriteAll(all, null);
  fs.rmSync(LOCK_FILE());
  lockRecord = null;
  lockCodec = null;
  return true;
});

/** Backup files are encrypted with the lock password while the lock is on. */
const sealIfLocked = (text) => (lockEnabled() && lockCodec ? lockCrypto.sealBackup(lockRecord, lockCodec, text) : text);

/** Plain JSON of an encrypted backup file, or null for a wrong password. */
ipcMain.handle('lock:openBackup', (_e, sealedText, password) => lockCrypto.openBackup(sealedText, password));

// ----- Data -----
ipcMain.handle('data:load', () => {
  assertUnlocked();
  return db.load();
});

ipcMain.handle('data:apply', (_e, ops) => {
  assertUnlocked();
  db.backupDaily(backupDir());
  db.apply(ops);
});

ipcMain.handle('data:replace', (_e, all) => {
  assertUnlocked();
  db.backupDaily(backupDir());
  db.replaceAll(all);
});

const printPdf = (contents) =>
  contents.printToPDF({
    pageSize: 'Letter',
    printBackground: true,
    margins: { top: 0.6, bottom: 0.7, left: 0.6, right: 0.6 },
  });

ipcMain.handle('file:save', async (e, { defaultName, text }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const ext = path.extname(defaultName).slice(1) || 'json';
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: defaultName,
    filters: [{ name: { ics: 'Calendar', csv: 'Spreadsheet' }[ext] ?? 'Backup', extensions: [ext] }],
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, ext === 'json' ? sealIfLocked(text) : text, 'utf8');
  return true;
});

// The page's print styles decide what is in it, page numbers included, so a PDF, the preview and paper all match.
ipcMain.handle('file:previewPdf', (e) => {
  assertUnlocked();
  return printPdf(e.sender);
});

ipcMain.handle('file:savePdf', async (e, defaultName) => {
  assertUnlocked();
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: defaultName,
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (canceled || !filePath) return false;
  fs.writeFileSync(filePath, await printPdf(win.webContents));
  return true;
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
  const m = /docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(String(url));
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
const FOLDER_BACKUP_PREFIX = 'slp-planner-backup-';
const FOLDER_BACKUP_KEEP = 30;
const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const folderBackups = (folder) =>
  fs
    .readdirSync(folder)
    .filter((f) => f.startsWith(FOLDER_BACKUP_PREFIX) && f.endsWith('.json'))
    .sort();

ipcMain.handle('backup:chooseFolder', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a backup folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return canceled || !filePaths[0] ? null : filePaths[0];
});

/** { ok, hasToday, latest: { name, time } | null }; ok=false when the folder is missing (e.g. Drive not running). */
ipcMain.handle('backup:status', (_e, folder) => {
  if (!folder || !fs.existsSync(folder)) return { ok: false, hasToday: false, latest: null };
  const files = folderBackups(folder);
  const last = files[files.length - 1];
  return {
    ok: true,
    hasToday: files.includes(`${FOLDER_BACKUP_PREFIX}${localDate()}.json`),
    latest: last ? { name: last, time: fs.statSync(path.join(folder, last)).mtimeMs } : null,
  };
});

/** Write today's backup (replacing an earlier one from today) and keep the newest 30. */
ipcMain.handle('backup:write', (_e, folder, text) => {
  assertUnlocked();
  if (!folder || !fs.existsSync(folder)) throw new Error(`Backup folder not found: ${folder}`);
  const name = `${FOLDER_BACKUP_PREFIX}${localDate()}.json`;
  writeAtomicSync(path.join(folder, name), sealIfLocked(text));
  const files = folderBackups(folder);
  for (const f of files.slice(0, Math.max(0, files.length - FOLDER_BACKUP_KEEP))) fs.rmSync(path.join(folder, f));
  return { name, time: Date.now() };
});

ipcMain.handle('backup:openFolder', (_e, folder) => folder && shell.openPath(folder));

function writeAtomicSync(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

ipcMain.handle('link:open', (_e, url) => {
  if (/^(https?:|mailto:|tel:)/i.test(url)) return shell.openExternal(url);
});

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('app:isDev', () => !app.isPackaged);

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
  return win;
}

app.whenReady().then(() => {
  db = open(path.join(dataDir(), 'slp-planner.db'));
  readLock();
  Menu.setApplicationMenu(null);
  if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(path.join(__dirname, '..', 'build', 'icon-dev.png'));
  createWindow();
  updates.start();
  telemetry.start();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
app.on('will-quit', () => db?.close());
