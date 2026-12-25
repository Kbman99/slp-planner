// Anonymous usage data, bug reports and feedback, sent to the SLP Planner API (server/).
//
// Two kinds of usage data, both only after the user agrees (and agrees again whenever what we collect
// changes: CONSENT_VERSION):
// - Daily counts of named events (e.g. "page_view:sessions" → 12), with a random code per upload
//   used only to ignore retries of that same batch.
// - Session steps: the order of those same named events within one sitting, tagged with a random
//   session code that is made fresh for every session and never reused, so two sessions can't be
//   linked. Seconds are relative to the session start and rounded to 5; no clock times are sent.
// Bug reports and feedback are only sent when the user submits one.
const { app, ipcMain, net, BrowserWindow, screen } = require('electron');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { writeFileAtomic } = require('./atomicFile.cjs');
const { scrub } = require('./scrub.cjs');
const { piiPattern, replacePiiTerms } = require('./piiMatch.mjs');
const { localDate: localDay } = require('./dates.cjs');

const API = process.env.SLP_API_URL || 'https://slpplanner.kbdot.dev';
const KEY = /^[a-z0-9_]{1,40}(:[a-z0-9_.-]{1,40}){0,3}$/;
// The server takes 200 keys per request; leave room for the 3 daily buckets added at the end of the day.
const MAX_KEYS_PER_DAY = 190;
const KEEP_DAYS = 30;
const SEND_EVERY_MS = 15 * 60 * 1000;

const file = (name) => path.join(app.getPath('userData'), name);
const PREFS = () => file('telemetry.json');
const USAGE_STATE = () => file('usage-state.json');
const PENDING = () => file('usage-pending.json');
/** Per day, the counts already sent as in-progress updates. */
const SENT = () => file('usage-sent.json');
/** Queued session chunks kept on disk until sent or permanently rejected. */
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
function writeJsonAtomic(f, value) {
  try {
    writeFileAtomic(f, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeFiles(...files) {
  let removed = true;
  for (const f of files) {
    try {
      fs.rmSync(f, { force: true });
    } catch {
      removed = false;
    }
  }
  return removed;
}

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
/** The exact request and, for a partial update, the cumulative counts it covers. */
let outgoing = null;
let dirty = false;
let prefsDirty = false;
let cleanupLegacy = false;
function savePrefs() {
  if (!prefsDirty) return true;
  if (!writeJsonAtomic(PREFS(), prefs)) return false;
  prefsDirty = false;
  return true;
}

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
  if (kind === 'task' && b === 'open') return `reach:task_open:${a}`;
  if (kind === 'task' && (b === 'done' || b === 'save_next')) return `reach:task_done:${a}`;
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

/** Environment and settings snapshots are sampled at most once per install-day (per env:<name> / state:<name>). */
function dailySamplePrefix(key) {
  const parts = key.split(':');
  if ((parts[0] === 'env' || parts[0] === 'state') && parts.length >= 3) {
    return `${parts[0]}:${parts[1]}:`;
  }
  return null;
}

const hasPrefix = (counts, prefix) => Object.keys(counts).some((k) => k.startsWith(prefix));
const daysUsed7 = (day) => {
  const d = dayNum(day);
  return prefs.activeDays.filter((a) => d - dayNum(a) >= 0 && d - dayNum(a) < 7).length || 1;
};

function track(key) {
  if (consent !== true || typeof key !== 'string' || !KEY.test(key)) return;
  const today = localDay();
  if (!prefs.activeDays.includes(today)) {
    prefs.activeDays = [...prefs.activeDays, today].slice(-30);
    prefsDirty = true;
    savePrefs();
  }
  const day = (pending[today] ??= {});
  const sentToday = sent[today] ?? {};
  // Record install-day retention markers on the first event of the day so partial uploads carry
  // the same denominator as their reach, activation, and event counts.
  if (!hasPrefix(day, 'retention:install_age:') && !hasPrefix(sentToday, 'retention:install_age:')) {
    count(day, `retention:install_age:${ageBucket(today)}`, true);
    dirty = true;
  }
  if (!hasPrefix(day, 'retention:active_days_7:') && !hasPrefix(sentToday, 'retention:active_days_7:')) {
    count(day, `retention:active_days_7:${daysUsed7(today)}`, true);
    dirty = true;
  }
  const samplePrefix = dailySamplePrefix(key);
  if (samplePrefix) {
    if (hasPrefix(day, samplePrefix) || hasPrefix(sentToday, samplePrefix)) return;
    count(day, key, true);
  } else {
    count(day, key, false);
  }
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

/** { id, day, last, elapsedMs, lastT, seq (next step number), buffer: [[key, t]], bufferSeq } — memory only. */
let session = null;
/** Chunks ready to send: { session, day, seq, events }. */
let sessionQueue = [];
let sessionQueueDirty = false;

function saveSessionQueue() {
  if (!sessionQueueDirty) return true;
  const saved = sessionQueue.length
    ? writeJsonAtomic(SESSION_PENDING(), sessionQueue)
    : removeFiles(SESSION_PENDING());
  if (saved) sessionQueueDirty = false;
  return saved;
}

function newSession(now) {
  queueSessionBuffer();
  session = {
    id: crypto.randomBytes(16).toString('base64url'),
    day: localDay(),
    last: now,
    elapsedMs: 0,
    lastT: 0,
    seq: 0,
    buffer: [],
    bufferSeq: 0,
  };
}

function sessionStep(key) {
  if (!SESSION_KINDS.has(key.split(':')[0])) return;
  const now = Date.now();
  if (!session) {
    newSession(now);
  } else {
    const deltaMs = now - session.last;
    const nextElapsedMs = deltaMs > 0 ? session.elapsedMs + deltaMs : session.elapsedMs;
    if (deltaMs > SESSION_IDLE_MS || nextElapsedMs > SESSION_MAX_SECONDS * 1000 || session.seq >= SESSION_MAX_STEPS) {
      newSession(now);
    } else {
      session.elapsedMs = nextElapsedMs;
      session.last = now;
    }
  }
  const t = Math.min(SESSION_MAX_SECONDS, Math.max(session.lastT, Math.round(session.elapsedMs / 5000) * 5));
  session.lastT = t;
  session.buffer.push([key, t]);
  session.seq++;
}

/** Move the current session's unsent steps into the send queue, in chunks the server accepts. */
function queueSessionBuffer() {
  if (session?.buffer.length) {
    for (let i = 0; i < session.buffer.length; i += CHUNK_MAX) {
      sessionQueue.push({ session: session.id, day: session.day, seq: session.bufferSeq + i, events: session.buffer.slice(i, i + CHUNK_MAX) });
    }
    session.bufferSeq += session.buffer.length;
    session.buffer = [];
    sessionQueueDirty = true;
  }
  return saveSessionQueue();
}

let sendingSessions = false;
async function sendSessions() {
  if (consent !== true || sendingSessions || (!app.isPackaged && !process.env.SLP_API_URL)) return;
  if (!queueSessionBuffer()) return;
  sendingSessions = true;
  try {
    while (sessionQueue.length) {
      const chunk = sessionQueue[0];
      const res = await post('/v1/session', { v: 1, ...chunk, app: appInfo() });
      // Opting out while the request was in flight discards the queue.
      if (chunk !== sessionQueue[0]) break;
      const accepted = res.status >= 200 && res.status < 300;
      const rejected = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
      if (!accepted && !rejected) break;
      sessionQueue.shift();
      sessionQueueDirty = true;
      if (!saveSessionQueue()) break;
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
  const minutes = counts['engagement:active_min'] ?? 0;
  return {
    ...counts,
    ...(hasPrefix(counts, 'retention:install_age:') ? {} : { [`retention:install_age:${ageBucket(day)}`]: 1 }),
    ...(hasPrefix(counts, 'retention:active_days_7:') ? {} : { [`retention:active_days_7:${daysUsed7(day)}`]: 1 }),
    [`engagement:day_active:${pickBucket(minutes, [[5, '0-5m'], [15, '5-15m'], [30, '15-30m'], [60, '30-60m'], [120, '1-2h']], '2h_plus')}`]: 1,
  };
}

function save() {
  const prefsSaved = savePrefs();
  saveSessionQueue();
  if (dirty) {
    const saved = consent === false
      ? removeFiles(USAGE_STATE(), PENDING(), SENT())
      : writeJsonAtomic(USAGE_STATE(), { pending, sent, outgoing });
    if (!saved) return false;
    dirty = false;
  }
  if (cleanupLegacy && removeFiles(PENDING(), SENT())) cleanupLegacy = false;
  return prefsSaved;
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

async function sendOutgoing() {
  if (!save()) return false;
  const batch = outgoing;
  const res = await post('/v1/usage', batch.payload);
  // Opting out while the request was in flight discards the batch.
  if (batch !== outgoing || res.status >= 500 || res.status === 429) return false;
  const { day, partial } = batch.payload;
  if (partial) {
    // Counts added while the request was in flight stay unsent for the next round.
    sent[day] = batch.snapshot;
  } else {
    delete pending[day];
    delete sent[day];
  }
  outgoing = null;
  dirty = true;
  return true;
}

/**
 * Today's new counts go out every 15 minutes as an in-progress ("partial") update so the dashboard
 * stays current. Once a day is over, the rest is sent along with the once-per-day buckets
 * (active time, days used, install age). Unsent days are kept for a retry when offline.
 */
async function sendUsage() {
  if (consent !== true || sending || (!app.isPackaged && !process.env.SLP_API_URL)) return;
  sending = true;
  try {
    if (outgoing && !(await sendOutgoing())) return;
    const today = localDay();
    const oldest = localDay(new Date(Date.now() - KEEP_DAYS * DAY_MS));
    for (const day of Object.keys(pending).sort()) {
      if (day < oldest) {
        delete pending[day];
        delete sent[day];
        dirty = true;
        continue;
      }
      const partial = day >= today;
      const counts = unsent(day);
      if (partial && !Object.keys(counts).length) continue;
      if (!partial) {
        // Buckets use the whole day's numbers; only the not-yet-sent part of the counts goes along.
        for (const [key, value] of Object.entries(withDerived(day, pending[day]))) {
          if (!Object.hasOwn(pending[day], key)) counts[key] = value;
        }
      }
      outgoing = {
        payload: { v: 1, day, app: appInfo(), counts, ...(partial ? { partial } : {}), uploadId: crypto.randomUUID() },
        snapshot: partial ? { ...pending[day] } : null,
      };
      dirty = true;
      if (!(await sendOutgoing())) break;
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
  prefsDirty = true;
  if (value) {
    track('app:open');
  } else {
    pending = {};
    sent = {};
    outgoing = null;
    dirty = true;
    session = null;
    sessionQueue = [];
    sessionQueueDirty = true;
    prefs = { ...prefs, activeDays: [] };
  }
  save();
  // The caller needs the preference write result even if saving queued data failed.
  return !prefsDirty;
}

// ----- Diagnostics for bug reports -----
// Warnings and errors, with personal details stripped before they are kept (scrub.cjs). Errors are also
// written to error-log.json in the data folder so a report can explain a crash from before a restart.
// The file never leaves this computer except as the technical details of a report the user sends.
const ERROR_LOG = () => file('error-log.json');
const LOG_MAX = 150;
const LOG_KEEP_DAYS = 14;
let logs = [];
let logTimer = null;
function saveLogs() {
  clearTimeout(logTimer);
  logTimer = null;
  // The data folder may be the very thing that's failing.
  writeJsonAtomic(ERROR_LOG(), logs);
}
/** Names, IDs and contacts in the planner, handed over by the window once the data is open. Kept in memory only. */
let names = null;
const clean = (text) => (names ? replacePiiTerms(text, names, '[private]') : text);
function setNames(terms) {
  const list = (Array.isArray(terms) ? terms : []).filter((t) => typeof t === 'string' && t.length > 1);
  names = piiPattern(list, 'giu');
  // Anything logged before the names were known.
  let changed = false;
  for (const l of logs) {
    const message = clean(l.message);
    changed ||= message !== l.message;
    l.message = message;
  }
  // The file on disk was written without knowing them too.
  if (changed) saveLogs();
}
function log(level, message, source) {
  const text = clean(scrub(message)).slice(0, 2000);
  const last = logs[logs.length - 1];
  const t = new Date().toISOString();
  // A repeating error is one entry with a count, so it can't push everything else out.
  if (last && last.level === level && last.message === text) {
    last.times = (last.times ?? 1) + 1;
    last.t = t;
  } else {
    logs.push({ t, level, message: text, source });
    if (logs.length > LOG_MAX) logs.shift();
  }
  if (level === 'error') logTimer ??= setTimeout(saveLogs, 1000);
}
/** Earlier runs' errors, then a line marking where this run starts. */
function loadLogs() {
  const oldest = new Date(Date.now() - LOG_KEEP_DAYS * 86400000).toISOString();
  const earlier = readJson(ERROR_LOG(), []);
  const kept = Array.isArray(earlier) ? earlier.filter((l) => typeof l?.t === 'string' && l.t > oldest) : [];
  // Whatever was logged while starting up comes after this run's marker.
  logs = [...kept, { t: new Date().toISOString(), level: 'info', message: `App started (version ${app.getVersion()})` }, ...logs].slice(-LOG_MAX);
}

/** Log what a desktop call failed with: the window only sees the message, without where it came from. */
function watchCalls(ipc) {
  const handle = ipc.handle.bind(ipc);
  ipc.handle = (channel, fn) =>
    handle(channel, async (...args) => {
      try {
        return await fn(...args);
      } catch (err) {
        if (err?.message !== 'LOCKED') log('error', `${channel}: ${err?.stack ?? err}`, 'main');
        throw err;
      }
    });
}

/** Why the window last crashed, until the reopened window has asked. */
let crash = '';
let crashedAt = 0;

/** Record renderer warnings/errors and crashes for bug reports. */
function watchWindow(win) {
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? 'info';
    if (level === 'warning' || level === 'error') log(level, e.message, e.sourceId ? `${path.basename(e.sourceId)}:${e.lineNumber}` : undefined);
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    log('error', `Window crashed: ${d.reason} (${d.exitCode})`, 'main');
    saveLogs();
    crash = d.reason;
    // Bring the window back instead of leaving it blank, unless it crashes again straight away.
    if (Date.now() - crashedAt > 60_000 && !win.isDestroyed()) win.webContents.reload();
    crashedAt = Date.now();
  });
  win.on('unresponsive', () => log('warning', 'Window became unresponsive'));
}
process.on('uncaughtException', (err) => log('error', err?.stack ?? err, 'main'));
process.on('unhandledRejection', (err) => log('error', err?.stack ?? err, 'main'));

/** Only what has helped find a bug: no locale, clock times, memory or warnings. */
function diagnostics(win) {
  const [w, h] = win?.getSize() ?? [0, 0];
  return {
    app: { version: app.getVersion(), packaged: app.isPackaged },
    versions: { electron: process.versions.electron },
    os: { platform: process.platform, release: os.release(), arch: process.arch },
    display: { scale: screen.getPrimaryDisplay().scaleFactor, window: `${w}x${h}` },
    logs: logs
      .filter((l) => l.level !== 'warning')
      .slice(-20)
      .map(({ t, level, message, source, times }) => ({
        minutesAgo: Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60000)),
        level,
        message: message.slice(0, 1000),
        source,
        times,
      })),
  };
}

/** The only fields a report may carry. Anything else the window hands over, such as a picture, is left behind. */
const REPORT_TEXT = ['title', 'message', 'expected', 'steps'];
const REPORT_FACTS = ['kind', 'page', 'category', 'rating', 'contact'];
const DIAGNOSTIC_FIELDS = ['reportedError', 'app', 'versions', 'os', 'display', 'logs', 'page', 'settings', 'saveError', 'data', 'recentActivity'];
const pick = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
const cleanDeep = (v) => {
  if (typeof v === 'string') return clean(v);
  if (Array.isArray(v)) return v.map(cleanDeep);
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanDeep(x)])) : v;
};

/** The dialog already stops known names; this is the last look before anything leaves the computer. */
function outgoingReport(report) {
  const from = report && typeof report === 'object' ? report : {};
  const out = { ...pick(from, REPORT_FACTS), ...cleanDeep(pick(from, REPORT_TEXT)) };
  const diag = from.diagnostics;
  if (diag && typeof diag === 'object' && !Array.isArray(diag)) {
    out.diagnostics = cleanDeep(pick(diag, DIAGNOSTIC_FIELDS));
    if (typeof diag.reportedError === 'string') out.diagnostics.reportedError = clean(scrub(diag.reportedError));
  }
  return out;
}

function start() {
  loadLogs();
  const saved = readJson(PREFS(), {});
  prefs = {
    consent: saved.consent ?? null,
    consentVersion: saved.consentVersion ?? 1,
    firstSeen: saved.firstSeen || localDay(),
    activeDays: saved.activeDays ?? [],
  };
  if (!saved.firstSeen) {
    prefsDirty = true;
    savePrefs();
  }
  // A "yes" to an older version doesn't cover what's collected now: ask again (nothing is recorded meanwhile).
  consent = prefs.consent === true && prefs.consentVersion < CONSENT_VERSION ? null : prefs.consent;
  if (consent === true) {
    const usage = readJson(USAGE_STATE(), null);
    pending = usage?.pending ?? readJson(PENDING(), {});
    sent = usage?.sent ?? readJson(SENT(), {});
    outgoing = usage?.outgoing ?? null;
    cleanupLegacy = true;
    const queued = readJson(SESSION_PENDING(), []);
    if (Array.isArray(queued)) sessionQueue = queued;
  } else if (consent === false) {
    // Finish an opt-out if the previous run could only save the preferences.
    dirty = true;
    sessionQueueDirty = true;
    save();
  }
  track('app:open');
  setInterval(save, 30000);
  setTimeout(sendUsage, 20000);
  setInterval(sendUsage, SEND_EVERY_MS);
  setTimeout(sendSessions, 25000);
  setInterval(sendSessions, 5 * 60 * 1000);
  app.on('before-quit', () => {
    if (logTimer) saveLogs();
    queueSessionBuffer();
    save();
  });

  // changed: the user agreed to an older version of what's collected and is being asked again.
  ipcMain.handle('telemetry:consent', () => ({ value: consent, changed: consent === null && prefs.consent === true }));
  ipcMain.handle('telemetry:setConsent', (_e, v) => setConsent(v === true));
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
  ipcMain.on('report:names', (_e, terms) => setNames(terms));
  ipcMain.handle('report:lastCrash', () => {
    const reason = crash;
    crash = '';
    return reason;
  });
  ipcMain.handle('report:send', async (_e, report) => {
    let res;
    try {
      res = await post('/v1/report', { v: 1, ...outgoingReport(report), app: appInfo() });
    } catch {
      throw new Error("Couldn't reach the server. Check the internet connection and try again.");
    }
    if (res.status === 429) throw new Error('Too many reports in a short time. Please wait a minute and try again.');
    if (!res.ok) throw new Error(`The server didn't accept the report (${res.status}).`);
    return res.json();
  });
}

module.exports = { start, watchWindow, watchCalls, track };
