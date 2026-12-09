// Anonymous usage counts, bug reports and feedback, sent to the SLP Planner API (server/).
//
// Usage data is counts of named events per day (e.g. "page_view:sessions" → 12). There is no install
// ID: each finished day is sent once as one anonymous batch, and nothing is recorded or sent until the
// user agrees. Bug reports and feedback are only sent when the user submits one.
const { app, ipcMain, net, BrowserWindow, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const API = process.env.SLP_API_URL || 'https://slpplanner.kbdot.dev';
const KEY = /^[a-z0-9_]{1,40}(:[a-z0-9_.-]{1,40}){0,3}$/;
const MAX_KEYS_PER_DAY = 200;
const KEEP_DAYS = 30;
const SEND_EVERY_MS = 60 * 60 * 1000;

const file = (name) => path.join(app.getPath('userData'), name);
const PREFS = () => file('telemetry.json');
const PENDING = () => file('usage-pending.json');

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v));

/** null = not asked yet, true/false = the user's answer. */
let consent = null;
/** { 'YYYY-MM-DD': { key: count } } — local days, written to disk so counts survive restarts. */
let pending = {};
let dirty = false;

const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const platform = () => ({ win32: 'win', darwin: 'mac' })[process.platform] ?? 'linux';
const appInfo = () => ({ version: app.getVersion(), platform: platform() });

function track(key) {
  if (consent !== true || typeof key !== 'string' || !KEY.test(key)) return;
  const day = (pending[localDay()] ??= {});
  if (!(key in day) && Object.keys(day).length >= MAX_KEYS_PER_DAY) return;
  day[key] = Math.min((day[key] ?? 0) + 1, 100000);
  dirty = true;
}

function save() {
  if (!dirty) return;
  dirty = false;
  writeJson(PENDING(), pending);
}

const post = (route, body) =>
  net.fetch(`${API}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SLP-Client': `desktop/${app.getVersion()}` },
    body: JSON.stringify(body),
  });

let sending = false;
/** Send every finished day (never today, which is still counting). Kept for a retry when offline. */
async function sendFinishedDays() {
  if (consent !== true || sending || !app.isPackaged && !process.env.SLP_API_URL) return;
  sending = true;
  try {
    const today = localDay();
    const oldest = localDay(new Date(Date.now() - KEEP_DAYS * 86400000));
    for (const day of Object.keys(pending).sort()) {
      if (day >= today) continue;
      if (day >= oldest && Object.keys(pending[day]).length) {
        const res = await post('/v1/usage', { v: 1, day, app: appInfo(), counts: pending[day] });
        // 4xx means the server will never accept this batch: drop it rather than retry forever.
        if (res.status >= 500 || res.status === 429) break;
      }
      delete pending[day];
      dirty = true;
    }
  } catch {
    // Offline: try again next time.
  } finally {
    sending = false;
    save();
  }
}

function setConsent(value) {
  consent = value;
  writeJson(PREFS(), { consent });
  if (!value) {
    pending = {};
    dirty = false;
    fs.rmSync(PENDING(), { force: true });
  }
}

// ----- Diagnostics for bug reports -----
const LOG_MAX = 150;
const logs = [];
function log(level, message, source) {
  logs.push({ t: new Date().toISOString(), level, message: String(message).slice(0, 2000), source });
  if (logs.length > LOG_MAX) logs.shift();
}

/** Record renderer warnings/errors and crashes for bug reports. */
function watchWindow(win) {
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? 'info';
    if (level === 'warning' || level === 'error') log(level, e.message, e.sourceId ? `${path.basename(e.sourceId)}:${e.lineNumber}` : undefined);
  });
  win.webContents.on('render-process-gone', (_e, d) => log('error', `Renderer gone: ${d.reason} (${d.exitCode})`));
  win.on('unresponsive', () => log('warning', 'Window became unresponsive'));
}
process.on('uncaughtException', (err) => log('error', err?.stack ?? err, 'main'));
process.on('unhandledRejection', (err) => log('error', err?.stack ?? err, 'main'));

function diagnostics(win) {
  const [w, h] = win?.getSize() ?? [0, 0];
  const d = screen.getPrimaryDisplay();
  return {
    app: { version: app.getVersion(), packaged: app.isPackaged },
    versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    os: { platform: process.platform, release: os.release(), arch: process.arch, locale: app.getLocale() },
    display: { width: d.size.width, height: d.size.height, scale: d.scaleFactor, window: `${w}x${h}` },
    memoryMB: Math.round(process.memoryUsage().rss / 1048576),
    uptimeMin: Math.round(process.uptime() / 60),
    logs: logs.slice(-60),
  };
}

function start() {
  consent = readJson(PREFS(), { consent: null }).consent ?? null;
  if (consent === true) pending = readJson(PENDING(), {});
  track('app:open');
  setInterval(save, 30000);
  setTimeout(sendFinishedDays, 20000);
  setInterval(sendFinishedDays, SEND_EVERY_MS);
  app.on('before-quit', save);

  ipcMain.handle('telemetry:consent', () => consent);
  ipcMain.handle('telemetry:setConsent', (_e, v) => {
    setConsent(v === true);
    if (v === true) track('app:open');
  });
  ipcMain.on('telemetry:track', (_e, key) => track(key));
  ipcMain.handle('telemetry:pending', () => pending);

  ipcMain.handle('report:diagnostics', (e) => diagnostics(BrowserWindow.fromWebContents(e.sender)));
  ipcMain.handle('report:screenshot', async (e) => {
    const img = await e.sender.capturePage();
    const { width } = img.getSize();
    const small = width > 1440 ? img.resize({ width: 1440, quality: 'good' }) : img;
    return `data:image/jpeg;base64,${small.toJPEG(70).toString('base64')}`;
  });
  ipcMain.handle('report:send', async (_e, report) => {
    let res;
    try {
      res = await post('/v1/report', { v: 1, ...report, app: appInfo() });
    } catch {
      throw new Error("Couldn't reach the server. Check the internet connection and try again.");
    }
    if (res.status === 429) throw new Error('Too many reports in a short time. Please wait a minute and try again.');
    if (!res.ok) throw new Error(`The server didn't accept the report (${res.status}).`);
    return res.json();
  });
}

module.exports = { start, watchWindow, track };
