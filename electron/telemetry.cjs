// Anonymous usage data, bug reports and feedback, sent to the SLP Planner API (server/).
//
// Two kinds of usage data, both only after the user agrees (and agrees again whenever what we collect
// changes: CONSENT_VERSION):
// - Daily counts of named events (e.g. "page_view:sessions" → 12), with no identifier at all.
// - Session steps: the order of those same named events within one sitting, tagged with a random
//   session code that is made fresh for every session and never reused, so two sessions can't be
//   linked. Seconds are relative to the session start and rounded to 5; no clock times are sent.
// Bug reports and feedback are only sent when the user submits one.
const { app, ipcMain, net, BrowserWindow, screen } = require('electron');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const API = process.env.SLP_API_URL || 'https://slpplanner.kbdot.dev';
const KEY = /^[a-z0-9_]{1,40}(:[a-z0-9_.-]{1,40}){0,3}$/;
// The server takes 200 keys per request; leave room for the 3 daily buckets added at the end of the day.
const MAX_KEYS_PER_DAY = 190;
const KEEP_DAYS = 30;
const SEND_EVERY_MS = 15 * 60 * 1000;

const file = (name) => path.join(app.getPath('userData'), name);
const PREFS = () => file('telemetry.json');
const PENDING = () => file('usage-pending.json');
/** Per day, the counts already sent as in-progress updates. */
const SENT = () => file('usage-sent.json');
/** Session steps not sent before the app quit; sent and deleted on the next launch. */
const SESSION_PENDING = () => file('session-pending.json');

/** Bump when what's collected changes: everyone who agreed to an older version is asked again. */
const CONSENT_VERSION = 2;

const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (f, v) => fs.writeFileSync(f, JSON.stringify(v));

/**
 * telemetry.json: { consent, consentVersion, firstSeen, activeDays }. consent is null until asked.
 * firstSeen and activeDays (local dates) never leave this computer: they only turn into coarse
 * buckets ("installed 8-30 days ago", "used 3 of the last 7 days") added to each day's counts.
 */
let prefs = { consent: null, consentVersion: 0, firstSeen: '', activeDays: [] };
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

/**
 * "Reach" flags: set once per day (value stays 1), so summed across installs they say how many
 * install-days used a page or feature, instead of how many times it was used.
 */
function reachKey(key) {
  const [kind, a, b] = key.split(':');
  if (kind === 'page_view') return `reach:page:${a}`;
  if (kind === 'feature') return `reach:feature:${a}`;
  if (kind === 'task' && (b === 'open' || b === 'done')) return `reach:task_${b}:${a}`;
  if (kind === 'session_logged') return 'reach:session_logged';
  return null;
}

function count(day, key, set) {
  if (!(key in day) && Object.keys(day).length >= MAX_KEYS_PER_DAY) return;
  day[key] = set ? 1 : Math.min((day[key] ?? 0) + 1, 100000);
}

/** First-week milestones, keyed by install age (activation:<milestone>:<age>) so the dashboard can tell how quickly new users get going. */
function milestone(key) {
  if (key === 'feature:record_added:students') return 'student_added';
  if (key === 'feature:record_added:goals' || key === 'task:add_goal:done') return 'goal_added';
  if (key.startsWith('session_logged:')) return 'session_logged';
  if (key === 'task:import:done') return 'imported';
  return null;
}
const ageBucket = (day) => {
  const age = prefs.firstSeen ? dayNum(day) - dayNum(prefs.firstSeen) : 0;
  return pickBucket(age, [[1, '0d'], [8, '1-7d'], [31, '8-30d'], [91, '31-90d'], [366, '91-365d']], '365d_plus');
};

function track(key) {
  if (consent !== true || typeof key !== 'string' || !KEY.test(key)) return;
  const today = localDay();
  if (!prefs.activeDays.includes(today)) {
    prefs.activeDays = [...prefs.activeDays, today].slice(-30);
    savePrefs();
  }
  const day = (pending[today] ??= {});
  count(day, key, false);
  const reach = reachKey(key);
  if (reach) count(day, reach, true);
  const m = milestone(key);
  if (m) count(day, `activation:${m}:${ageBucket(today)}`, true);
  dirty = true;
  sessionStep(key);
}

// ----- Sessions -----
const SESSION_IDLE_MS = 30 * 60 * 1000; // a new session starts after 30 minutes without events
const SESSION_MAX_SECONDS = 48 * 3600;
const SESSION_MAX_STEPS = 20000;
const CHUNK_MAX = 300;
/** Event kinds that describe what the user did; setup facts (env, state, perf) stay counts-only. */
const SESSION_KINDS = new Set(['page_view', 'task', 'session_logged', 'feature', 'confirm', 'friction', 'error', 'report', 'empty', 'ease']);

/** { id, day, start, last, seq (next step number), buffer: [[key, t]], bufferSeq } — memory only. */
let session = null;
/** Chunks ready to send: { session, day, seq, events }. */
let sessionQueue = [];

function newSession(now) {
  queueSessionBuffer();
  session = { id: crypto.randomBytes(16).toString('base64url'), day: localDay(), start: now, last: now, seq: 0, buffer: [], bufferSeq: 0 };
}

function sessionStep(key) {
  if (!SESSION_KINDS.has(key.split(':')[0])) return;
  const now = Date.now();
  if (!session || now - session.last > SESSION_IDLE_MS || now - session.start > SESSION_MAX_SECONDS * 1000 || session.seq >= SESSION_MAX_STEPS) {
    newSession(now);
  }
  session.last = now;
  session.buffer.push([key, Math.round((now - session.start) / 5000) * 5]);
  session.seq++;
}

/** Move the current session's unsent steps into the send queue, in chunks the server accepts. */
function queueSessionBuffer() {
  if (!session?.buffer.length) return;
  for (let i = 0; i < session.buffer.length; i += CHUNK_MAX) {
    sessionQueue.push({ session: session.id, day: session.day, seq: session.bufferSeq + i, events: session.buffer.slice(i, i + CHUNK_MAX) });
  }
  session.bufferSeq += session.buffer.length;
  session.buffer = [];
}

let sendingSessions = false;
async function sendSessions() {
  if (consent !== true || sendingSessions || (!app.isPackaged && !process.env.SLP_API_URL)) return;
  sendingSessions = true;
  queueSessionBuffer();
  try {
    while (sessionQueue.length) {
      const chunk = sessionQueue[0];
      const res = await post('/v1/session', { v: 1, ...chunk, app: appInfo() });
      if (res.status >= 500 || res.status === 429) break;
      sessionQueue.shift(); // sent, or rejected for good (4xx)
    }
  } catch {
    // Offline: keep the queue for the next try.
  } finally {
    sendingSessions = false;
  }
}

const DAY_MS = 86400000;
const dayNum = (iso) => Math.round(Date.parse(`${iso}T12:00:00Z`) / DAY_MS);
const pickBucket = (n, steps, last) => steps.find(([max]) => n < max)?.[1] ?? last;

/** The day's counts plus derived engagement/retention buckets (one of each per install-day). */
function withDerived(day, counts) {
  const d = dayNum(day);
  const daysUsed7 = prefs.activeDays.filter((a) => d - dayNum(a) >= 0 && d - dayNum(a) < 7).length || 1;
  const minutes = counts['engagement:active_min'] ?? 0;
  return {
    ...counts,
    [`retention:install_age:${ageBucket(day)}`]: 1,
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
  prefs = { ...prefs, consent, consentVersion: CONSENT_VERSION };
  savePrefs();
  if (!value) {
    pending = {};
    sent = {};
    dirty = false;
    session = null;
    sessionQueue = [];
    prefs = { ...prefs, activeDays: [] };
    savePrefs();
    for (const f of [PENDING(), SENT(), SESSION_PENDING()]) fs.rmSync(f, { force: true });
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
  prefs = {
    consent: saved.consent ?? null,
    consentVersion: saved.consentVersion ?? 1,
    firstSeen: saved.firstSeen || localDay(),
    activeDays: saved.activeDays ?? [],
  };
  if (!saved.firstSeen) savePrefs();
  // A "yes" to an older version doesn't cover what's collected now: ask again (nothing is recorded meanwhile).
  consent = prefs.consent === true && prefs.consentVersion < CONSENT_VERSION ? null : prefs.consent;
  if (consent === true) {
    pending = readJson(PENDING(), {});
    sent = readJson(SENT(), {});
    sessionQueue = readJson(SESSION_PENDING(), []);
    fs.rmSync(SESSION_PENDING(), { force: true });
  }
  track('app:open');
  setInterval(save, 30000);
  setTimeout(sendUsage, 20000);
  setInterval(sendUsage, SEND_EVERY_MS);
  setTimeout(sendSessions, 25000);
  setInterval(sendSessions, 5 * 60 * 1000);
  app.on('before-quit', () => {
    save();
    // Steps not sent yet wait on disk for the next launch (with their throwaway session code).
    queueSessionBuffer();
    if (consent === true && sessionQueue.length) writeJson(SESSION_PENDING(), sessionQueue);
  });

  // changed: the user agreed to an older version of what's collected and is being asked again.
  ipcMain.handle('telemetry:consent', () => ({ value: consent, changed: consent === null && prefs.consent === true }));
  ipcMain.handle('telemetry:setConsent', (_e, v) => {
    setConsent(v === true);
    if (v === true) track('app:open');
  });
  ipcMain.on('telemetry:track', (_e, key) => track(key));
  // Exactly what hasn't been sent yet, which is what the user is asking about.
  ipcMain.handle('telemetry:pending', () => {
    queueSessionBuffer();
    return {
      counts: Object.fromEntries(Object.keys(pending).map((d) => [d, unsent(d)]).filter(([, c]) => Object.keys(c).length)),
      sessionSteps: sessionQueue.map(({ session: id, day, events }) => ({ session: id, day, events })),
    };
  });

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
