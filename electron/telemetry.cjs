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
const SEND_EVERY_MS = 15 * 60 * 1000;

const file = (name) => path.join(app.getPath('userData'), name);
const PREFS = () => file('telemetry.json');
const PENDING = () => file('usage-pending.json');
/** Per day, the counts already sent as in-progress updates. */
const SENT = () => file('usage-sent.json');

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v));

/**
 * telemetry.json: { consent, firstSeen, activeDays }. consent is null until asked. firstSeen and
 * activeDays (local dates) never leave this computer: they only turn into coarse buckets
 * ("installed 8-30 days ago", "used 3 of the last 7 days") added to each day's counts.
 */
let prefs = { consent: null, firstSeen: '', activeDays: [] };
let consent = null;
/** { 'YYYY-MM-DD': { key: count } } — local days, written to disk so counts survive restarts. */
let pending = {};
let sent = {};
let dirty = false;
const savePrefs = () => writeJson(PREFS(), prefs);

const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const platform = () => ({ win32: 'win', darwin: 'mac' })[process.platform] ?? 'linux';
const appInfo = () => ({ version: app.getVersion(), platform: platform() });

function track(key) {
  if (consent !== true || typeof key !== 'string' || !KEY.test(key)) return;
  const today = localDay();
  if (!prefs.activeDays.includes(today)) {
    prefs.activeDays = [...prefs.activeDays, today].slice(-30);
    savePrefs();
  }
  const day = (pending[today] ??= {});
  if (!(key in day) && Object.keys(day).length >= MAX_KEYS_PER_DAY) return;
  day[key] = Math.min((day[key] ?? 0) + 1, 100000);
  dirty = true;
}

const DAY_MS = 86400000;
const dayNum = (iso) => Math.round(Date.parse(`${iso}T12:00:00Z`) / DAY_MS);
const pickBucket = (n, steps, last) => steps.find(([max]) => n < max)?.[1] ?? last;

/** The day's counts plus derived engagement/retention buckets (one of each per install-day). */
function withDerived(day, counts) {
  const d = dayNum(day);
  const age = prefs.firstSeen ? d - dayNum(prefs.firstSeen) : 0;
  const daysUsed7 = prefs.activeDays.filter((a) => d - dayNum(a) >= 0 && d - dayNum(a) < 7).length || 1;
  const minutes = counts['engagement:active_min'] ?? 0;
  return {
    ...counts,
    [`retention:install_age:${pickBucket(age, [[1, '0d'], [8, '1-7d'], [31, '8-30d'], [91, '31-90d'], [366, '91-365d']], '365d_plus')}`]: 1,
    [`retention:active_days_7:${daysUsed7}`]: 1,
    [`engagement:day_active:${pickBucket(minutes, [[5, '0-5m'], [15, '5-15m'], [30, '15-30m'], [60, '30-60m'], [120, '1-2h']], '2h_plus')}`]: 1,
  };
}

function save() {
  if (!dirty) return;
  dirty = false;
  writeJson(PENDING(), pending);
  writeJson(SENT(), sent);
}

/** What hasn't been sent yet for a day: its counts minus what earlier partial updates already sent. */
function unsent(day) {
  const done = sent[day] ?? {};
  const out = {};
  for (const [key, n] of Object.entries(pending[day] ?? {})) if (n > (done[key] ?? 0)) out[key] = n - (done[key] ?? 0);
  return out;
}

const post = (route, body) =>
  net.fetch(`${API}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SLP-Client': `desktop/${app.getVersion()}` },
    body: JSON.stringify(body),
  });

let sending = false;
/**
 * Today's new counts go out every 15 minutes as an in-progress ("partial") update so the dashboard
 * stays current. Once a day is over, the rest is sent along with the once-per-day buckets
 * (active time, days used, install age). Unsent days are kept for a retry when offline.
 */
async function sendUsage() {
  if (consent !== true || sending || (!app.isPackaged && !process.env.SLP_API_URL)) return;
  sending = true;
  try {
    const today = localDay();
    const oldest = localDay(new Date(Date.now() - KEEP_DAYS * DAY_MS));
    for (const day of Object.keys(pending).sort()) {
      const snapshot = { ...pending[day] };
      const counts = unsent(day);
      if (day >= today) {
        if (!Object.keys(counts).length) continue;
        const res = await post('/v1/usage', { v: 1, day, app: appInfo(), counts, partial: true });
        if (res.status >= 500 || res.status === 429) break;
        // Counts added while the request was in flight stay unsent for the next round.
        sent[day] = snapshot;
        dirty = true;
        continue;
      }
      if (day >= oldest) {
        // Buckets use the whole day's numbers; only the not-yet-sent part of the counts goes along.
        const derived = withDerived(day, pending[day]);
        for (const key of Object.keys(pending[day])) delete derived[key];
        const res = await post('/v1/usage', { v: 1, day, app: appInfo(), counts: { ...counts, ...derived } });
        // 4xx means the server will never accept this batch: drop it rather than retry forever.
        if (res.status >= 500 || res.status === 429) break;
      }
      delete pending[day];
      delete sent[day];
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
  prefs = { ...prefs, consent };
  savePrefs();
  if (!value) {
    pending = {};
    dirty = false;
    prefs = { ...prefs, activeDays: [] };
    savePrefs();
    sent = {};
    fs.rmSync(PENDING(), { force: true });
    fs.rmSync(SENT(), { force: true });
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
  const saved = readJson(PREFS(), {});
  prefs = { consent: saved.consent ?? null, firstSeen: saved.firstSeen || localDay(), activeDays: saved.activeDays ?? [] };
  if (!saved.firstSeen) savePrefs();
  consent = prefs.consent;
  if (consent === true) {
    pending = readJson(PENDING(), {});
    sent = readJson(SENT(), {});
  }
  track('app:open');
  setInterval(save, 30000);
  setTimeout(sendUsage, 20000);
  setInterval(sendUsage, SEND_EVERY_MS);
  app.on('before-quit', save);

  ipcMain.handle('telemetry:consent', () => consent);
  ipcMain.handle('telemetry:setConsent', (_e, v) => {
    setConsent(v === true);
    if (v === true) track('app:open');
  });
  ipcMain.on('telemetry:track', (_e, key) => track(key));
  // Only what hasn't been sent yet, which is what the user is asking about.
  ipcMain.handle('telemetry:pending', () => Object.fromEntries(Object.keys(pending).map((d) => [d, unsent(d)]).filter(([, c]) => Object.keys(c).length)));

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
