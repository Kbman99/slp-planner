// Privacy guarantees of electron/telemetry.cjs: nothing is recorded or sent without (current) consent,
// opting out stops everything and deletes what's waiting, and session steps carry only a throwaway code.
// Run: node --test electron/
const { test, mock, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let dir;
let fetches;
let handlers;
let appEvents;
let respond;
const processEvents = ['uncaughtException', 'unhandledRejection'];
const removeListeners = [];

/** Load a fresh copy of telemetry.cjs against a fake `electron` module. */
function load(prefs, { restart = false, seed = {} } = {}) {
  if (!restart) {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-telemetry-'));
  }
  if (prefs) fs.writeFileSync(path.join(dir, 'telemetry.json'), JSON.stringify(prefs));
  for (const [name, data] of Object.entries(seed)) {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
  }
  fetches = [];
  respond = () => ({ status: 204, ok: true, json: async () => ({ id: 'rpt_synthetic' }) });
  handlers = {};
  appEvents = {};
  const electron = {
    app: {
      isPackaged: true,
      getVersion: () => '1.2.0',
      getPath: () => dir,
      getLocale: () => 'en-US',
      on: (name, fn) => ((appEvents[name] ??= []).push(fn)),
    },
    ipcMain: { handle: (ch, fn) => (handlers[ch] = fn), on: (ch, fn) => (handlers[ch] = fn) },
    net: {
      fetch: async (url, init) => {
        fetches.push({ url, body: JSON.parse(init.body) });
        return respond(url, init);
      },
    },
    BrowserWindow: { fromWebContents: () => null },
    screen: { getPrimaryDisplay: () => ({ size: { width: 1, height: 1 }, scaleFactor: 1 }) },
  };
  const file = require.resolve('./telemetry.cjs');
  delete require.cache[file];
  const realLoad = Module._load;
  Module._load = (request, ...rest) => (request === 'electron' ? electron : realLoad(request, ...rest));
  const listeners = processEvents.map((event) => new Set(process.listeners(event)));
  try {
    const t = require(file);
    t.start();
    return t;
  } finally {
    Module._load = realLoad;
    processEvents.forEach((event, index) => {
      for (const listener of process.listeners(event)) {
        if (!listeners[index].has(listener)) removeListeners.push(() => process.off(event, listener));
      }
    });
  }
}

const files = () => fs.readdirSync(dir).sort();
const ipc = (ch, ...args) => handlers[ch]({}, ...args);
const usageState = () => JSON.parse(fs.readFileSync(path.join(dir, 'usage-state.json'), 'utf8'));
const sessionState = () => JSON.parse(fs.readFileSync(path.join(dir, 'session-pending.json'), 'utf8'));
const consented = { consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] };
const today = '2026-12-09';
const yesterday = '2026-12-08';
const usagePosts = () => fetches.filter((f) => f.url.endsWith('/v1/usage')).map((f) => f.body);
const sessionPosts = () => fetches.filter((f) => f.url.endsWith('/v1/session')).map((f) => f.body);

function resetTimers() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date('2026-12-09T15:00:00').getTime() });
}
beforeEach(resetTimers);
afterEach(() => {
  for (const remove of removeListeners.splice(0)) remove();
});

async function runTimers(ms) {
  mock.timers.tick(ms);
  // let the async senders finish their awaits
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

test('nothing is recorded or sent before the user is asked', async () => {
  const t = load();
  t.track('page_view:goals:sidebar');
  await runTimers(30 * 60 * 1000);
  appEvents['before-quit'].forEach((f) => f());
  assert.equal(fetches.length, 0);
  assert.deepEqual(files(), ['telemetry.json']);
  assert.deepEqual(await ipc('telemetry:consent'), { value: null, changed: false });
});

test('a yes to an older version of what is collected does not count: ask again, send nothing', async () => {
  const t = load({ consent: true, consentVersion: 1, firstSeen: '2026-12-01', activeDays: [] });
  t.track('page_view:goals:sidebar');
  await runTimers(30 * 60 * 1000);
  assert.equal(fetches.length, 0);
  assert.deepEqual(await ipc('telemetry:consent'), { value: null, changed: true });
});

test('with consent: counts and session steps are sent; steps use a throwaway code and rounded seconds', async () => {
  const t = load();
  await ipc('telemetry:setConsent', true);
  t.track('page_view:session_logs:sidebar');
  mock.timers.tick(12_000);
  t.track('task:log_session:open');
  t.track('env:width:1920_plus'); // setup facts stay counts-only
  await runTimers(30 * 60 * 1000);

  const usage = fetches.filter((f) => f.url.endsWith('/v1/usage'));
  const sessions = fetches.filter((f) => f.url.endsWith('/v1/session'));
  assert.ok(usage.length >= 1 && usage[0].body.partial === true);
  assert.equal(sessions.length, 1);
  const s = sessions[0].body;
  assert.match(s.session, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(Object.keys(s).sort(), ['app', 'day', 'events', 'seq', 'session', 'v']);
  assert.deepEqual(s.events.map(([k]) => k), ['page_view:session_logs:sidebar', 'task:log_session:open']);
  for (const [, sec] of s.events) assert.equal(sec % 5, 0);
});

test('legacy pending and sent counts migrate together and keep only their difference unsent', async () => {
  const pending = { [today]: { 'env:width:1920_plus': 3 } };
  const sent = { [today]: { 'env:width:1920_plus': 2 } };
  load(consented, { seed: { 'usage-pending.json': pending, 'usage-sent.json': sent } });
  appEvents['before-quit'][0]();
  const dailyRetention = { 'retention:install_age:8-30d': 1, 'retention:active_days_7:1': 1 };
  assert.deepEqual(usageState(), {
    pending: { [today]: { ...pending[today], ...dailyRetention, 'app:open': 1 } }, sent, outgoing: null,
  });
  assert.deepEqual(files(), ['telemetry.json', 'usage-state.json']);
  assert.deepEqual((await ipc('telemetry:pending')).counts, {
    [today]: { 'env:width:1920_plus': 1, ...dailyRetention, 'app:open': 1 },
  });
});

test('a failed atomic rename preserves the old snapshot, blocks posting and leaves changes dirty', async (t) => {
  const telemetry = load(consented);
  appEvents['before-quit'][0]();
  const original = usageState();
  telemetry.track('env:width:1920_plus');
  const rename = fs.renameSync;
  const blocked = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === path.join(dir, 'usage-state.json')) throw new Error('disk unavailable');
    return rename(from, to);
  });

  await runTimers(30_000); // Both the send and save timers attempt to save.
  assert.doesNotThrow(appEvents['before-quit'][0]);
  assert.deepEqual(usageState(), original);
  assert.deepEqual(usagePosts(), []);
  assert.deepEqual(files(), ['telemetry.json', 'usage-state.json']);

  blocked.mock.restore();
  await runTimers(30_000);
  const recovered = usageState();
  assert.equal(recovered.pending[today]['env:width:1920_plus'], 1);
  assert.equal(recovered.outgoing.payload.counts['env:width:1920_plus'], 1);
  assert.deepEqual(recovered.sent, {});
});

test('a final batch is durable before sending and survives a lost response and restart unchanged', async () => {
  load(consented, { seed: { 'usage-pending.json': { [yesterday]: { 'app:open': 2 } } } });
  let persistedAtPost;
  respond = () => {
    persistedAtPost ??= usageState().outgoing.payload;
    throw new Error('response lost');
  };
  await runTimers(20_000);
  const [original] = usagePosts();
  assert.deepEqual(persistedAtPost, original);
  assert.equal(original.day, yesterday);
  assert.equal(original.partial, undefined);
  assert.match(original.uploadId, /^[a-f0-9-]{36}$/);

  resetTimers();
  load(undefined, { restart: true });
  await runTimers(20_000);
  const [retry, next] = usagePosts();
  assert.deepEqual(retry, original);
  assert.equal(next.partial, true);
  assert.notEqual(next.uploadId, original.uploadId);
  const saved = usageState();
  assert.equal(saved.outgoing, null);
  assert.equal(saved.pending[yesterday], undefined);
  assert.equal(saved.sent[yesterday], undefined);
});

test('a partial retry keeps its original payload after 429 and 5xx and preserves newer counts', async () => {
  const telemetry = load(consented);
  respond = () => ({ status: 429 });
  await runTimers(20_000);
  telemetry.track('app:open');
  respond = () => ({ status: 503 });
  await runTimers(15 * 60_000);
  respond = () => ({ status: 400 });
  await runTimers(15 * 60_000);

  const [original, rateLimitedRetry, unavailableRetry, next] = usagePosts();
  assert.equal(original.partial, true);
  assert.deepEqual(rateLimitedRetry, original);
  assert.deepEqual(unavailableRetry, original);
  assert.notEqual(next.uploadId, original.uploadId);
  assert.deepEqual(next.counts, { 'app:open': 1 });
  assert.equal(usageState().outgoing, null);
  assert.deepEqual(usageState().sent[today], {
    'retention:install_age:8-30d': 1,
    'retention:active_days_7:1': 1,
    'app:open': 2,
  });
});

test('a new launch never reuses the session code', async () => {
  const a = load({ consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] });
  a.track('page_view:goals:sidebar');
  await runTimers(30 * 60 * 1000);
  const first = fetches.find((f) => f.url.endsWith('/v1/session')).body.session;
  const b = load({ consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] });
  b.track('page_view:goals:sidebar');
  await runTimers(30 * 60 * 1000);
  const second = fetches.find((f) => f.url.endsWith('/v1/session')).body.session;
  assert.notEqual(first, second);
});

test('turning it off stops sending and deletes everything waiting, including steps saved at quit', async () => {
  const t = load({ consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] });
  t.track('page_view:goals:sidebar');
  appEvents['before-quit'].forEach((f) => f()); // writes counts + unsent session steps to disk
  assert.ok(files().includes('session-pending.json'));
  assert.equal(await ipc('telemetry:setConsent', false), true);
  assert.deepEqual(files(), ['telemetry.json']);
  t.track('page_view:goals:sidebar');
  await runTimers(60 * 60 * 1000);
  assert.equal(fetches.length, 0);
});

test('a failed opt-out write reports failure, stops collection and retries until preferences are saved', async (t) => {
  const telemetry = load(consented);
  telemetry.track('page_view:goals:sidebar');
  appEvents['before-quit'][0]();
  assert.ok(files().includes('session-pending.json'));
  const prefsPath = path.join(dir, 'telemetry.json');
  const savedConsent = () => JSON.parse(fs.readFileSync(prefsPath, 'utf8')).consent;
  const rename = fs.renameSync;
  let attempts = 0;
  const blocked = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === prefsPath) {
      attempts++;
      throw new Error('disk unavailable');
    }
    return rename(from, to);
  });

  assert.equal(await ipc('telemetry:setConsent', false), false);
  assert.equal(savedConsent(), true);
  assert.deepEqual(await ipc('telemetry:consent'), { value: false, changed: false });
  assert.deepEqual(files(), ['telemetry.json']);
  telemetry.track('page_view:goals:sidebar');
  assert.deepEqual(await ipc('telemetry:pending'), { counts: {}, sessionSteps: [] });

  await runTimers(30_000);
  assert.equal(attempts, 2);
  appEvents['before-quit'][0]();
  assert.equal(attempts, 3);
  assert.deepEqual(fetches, []);

  blocked.mock.restore();
  await runTimers(30_000);
  assert.equal(savedConsent(), false);
  assert.deepEqual(files(), ['telemetry.json']);
  resetTimers();
  load(undefined, { restart: true });
  assert.deepEqual(await ipc('telemetry:consent'), { value: false, changed: false });
});

test('startup preserves queued session chunks and checkpoints each accepted or permanently rejected chunk', async () => {
  const chunks = ['page_view:goals:sidebar', 'task:log_session:open', 'task:log_session:done'].map((key, seq) => ({
    session: 'abcdefghijklmnopqrstuv', day: today, seq, events: [[key, seq * 5]],
  }));
  load(consented, { seed: { 'session-pending.json': chunks } });
  await runTimers(24_999);
  assert.deepEqual(sessionState(), chunks);
  assert.deepEqual(sessionPosts(), []);

  resetTimers(); // Simulate an exit without before-quit, followed by a new launch.
  load(undefined, { restart: true });
  const snapshots = [];
  const statuses = [204, 400, 429];
  respond = (url) => {
    if (!url.endsWith('/v1/session')) return { status: 204 };
    snapshots.push(sessionState());
    return { status: statuses.shift() };
  };
  await runTimers(25_000);
  const attempts = sessionPosts();
  assert.deepEqual(attempts.map(({ v, app, ...chunk }) => chunk), chunks);
  assert.deepEqual(snapshots, [chunks, chunks.slice(1), chunks.slice(2)]);
  assert.deepEqual(sessionState(), chunks.slice(2));

  respond = () => ({ status: 204 });
  await runTimers(5 * 60_000 - 25_000);
  assert.deepEqual(sessionPosts(), [...attempts, attempts[2]]);
  assert.ok(!files().includes('session-pending.json'));
});

test('new session chunks are durable before upload and survive a lost response', async () => {
  const telemetry = load(consented);
  telemetry.track('page_view:goals:sidebar');
  let checkpoint;
  respond = (url) => {
    if (!url.endsWith('/v1/session')) return { status: 204 };
    checkpoint = sessionState();
    throw new Error('response lost');
  };
  await runTimers(25_000);
  const [original] = sessionPosts();
  const { v, app, ...chunk } = original;
  assert.deepEqual(checkpoint, [chunk]);

  resetTimers();
  load(undefined, { restart: true });
  await runTimers(25_000);
  assert.deepEqual(sessionPosts(), [original]);
  assert.ok(!files().includes('session-pending.json'));
});

test('errors are kept across a restart with personal details stripped, and nothing is sent by itself', async () => {
  const t = load();
  ipc('report:names', ['ana', 'reyes', 'ana reyes']);
  const calls = {};
  const ipcStub = { handle: (ch, fn) => (calls[ch] = fn) };
  t.watchCalls(ipcStub);
  const failure = new Error('Could not save Ana Reyes to /Users/rosa/planner.db');
  ipcStub.handle('data:apply', () => Promise.reject(failure));
  ipcStub.handle('data:load', () => {
    throw new Error('LOCKED');
  });
  for (let i = 0; i < 2; i++) await assert.rejects(calls['data:apply']());
  await assert.rejects(calls['data:load']());
  await runTimers(2000);
  const raw = fs.readFileSync(path.join(dir, 'error-log.json'), 'utf8');
  assert.doesNotMatch(raw, /Ana|Reyes|rosa|LOCKED/);
  const errors = JSON.parse(raw).filter((l) => l.level === 'error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].times, 2);
  assert.match(errors[0].message, /^data:apply: Error: Could not save/);
  assert.equal(fetches.length, 0);
});

test('save_next sets task_done reach without double counting and keeps cancel/delete distinct', async () => {
  const t = load({ consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] });
  t.track('task:log_session:open');
  t.track('task:log_session:save_next');

  const afterSaveNext = (await ipc('telemetry:pending')).counts['2026-12-09'];
  assert.equal(afterSaveNext['task:log_session:save_next'], 1);
  assert.equal(afterSaveNext['reach:task_open:log_session'], 1);
  assert.equal(afterSaveNext['reach:task_done:log_session'], 1);

  t.track('task:log_session:done');
  t.track('task:add_goal:open');
  t.track('task:add_goal:cancel:partial');
  t.track('task:dismiss:open');
  t.track('task:dismiss:delete');

  const dayCounts = (await ipc('telemetry:pending')).counts['2026-12-09'];
  assert.equal(dayCounts['task:log_session:save_next'], 1);
  assert.equal(dayCounts['task:log_session:done'], 1);
  assert.equal(dayCounts['reach:task_done:log_session'], 1);
  assert.equal(dayCounts['reach:task_open:add_goal'], 1);
  assert.equal(dayCounts['reach:task_done:add_goal'], undefined);
  assert.equal(dayCounts['task:add_goal:cancel:partial'], 1);
  assert.equal(dayCounts['reach:task_open:dismiss'], 1);
  assert.equal(dayCounts['reach:task_done:dismiss'], undefined);
  assert.equal(dayCounts['task:dismiss:delete'], 1);
});

test('session elapsed seconds stay monotonic and bounded across wall clock rollback, chunks, and app quit', async () => {
  const t = load({ consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] });
  t.track('page_view:dashboard:start');
  mock.timers.tick(60_000);
  t.track('task:log_session:open');

  // Flush the first chunk, then roll the wall clock backward by 2 hours.
  await runTimers(5 * 60 * 1000); // triggers sendSessions at 25s + 5m; elapsed advances to 360s on next event if forward
  mock.timers.setTime(Date.now() - 2 * 60 * 60 * 1000);
  t.track('task:log_session:save_next');
  mock.timers.tick(15_000);
  t.track('page_view:caseload:sidebar');

  // Persist unsent steps across quit and verify all chunks of the session remain monotonic with YYYY-MM-DD day bucketing.
  appEvents['before-quit'].forEach((f) => f());
  const savedOnQuit = JSON.parse(fs.readFileSync(path.join(dir, 'session-pending.json'), 'utf8'));
  const sentSessions = fetches.filter((f) => f.url.endsWith('/v1/session')).map((f) => f.body);
  const allChunks = [...sentSessions, ...savedOnQuit];
  assert.equal(allChunks.length, 2);
  assert.equal(allChunks[0].session, allChunks[1].session);
  assert.match(allChunks[0].day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(allChunks[1].day, allChunks[0].day);
  assert.equal(allChunks[0].seq, 0);
  assert.equal(allChunks[1].seq, allChunks[0].events.length);

  const times = allChunks.flatMap((c) => c.events.map(([, sec]) => sec));
  assert.deepEqual(times, [0, 60, 60, 75]);
});

test('session elapsed seconds stay bounded at 48h and rotate to a new session past max duration', async () => {
  const t = load({ consent: true, consentVersion: 2, firstSeen: '2026-12-01', activeDays: [] });
  t.track('page_view:dashboard:start');
  // Advance 48 hours in 25-minute increments (< 30m idle threshold) without tripping idle rotation.
  const stepMs = 25 * 60 * 1000;
  const steps = Math.floor((48 * 3600 * 1000) / stepMs);
  for (let i = 0; i < steps; i++) {
    mock.timers.tick(stepMs);
    t.track('page_view:caseload:sidebar');
  }
  // Exact 48h boundary (172800s) stays in the same session; pushing past 48h starts a new session at t=0.
  const remainingToMax = 48 * 3600 * 1000 - steps * stepMs;
  mock.timers.tick(remainingToMax);
  t.track('task:log_session:open');
  mock.timers.tick(10_000);
  t.track('task:log_session:done');
  await runTimers(0);

  const pending = await ipc('telemetry:pending');
  const sent = fetches.filter((f) => f.url.endsWith('/v1/session')).map((f) => f.body);
  const all = [...sent, ...pending.sessionSteps];
  const bySession = new Map();
  for (const chunk of all) {
    const list = bySession.get(chunk.session) ?? [];
    list.push(...chunk.events);
    bySession.set(chunk.session, list);
    assert.match(chunk.day, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.equal(bySession.size, 2);
  const [firstEvents, secondEvents] = [...bySession.values()];
  assert.equal(firstEvents[firstEvents.length - 1][1], 48 * 3600);
  assert.deepEqual(secondEvents, [['task:log_session:done', 0]]);
  for (const events of [firstEvents, secondEvents]) {
    for (let i = 0; i < events.length; i++) {
      const sec = events[i][1];
      assert.ok(Number.isInteger(sec) && sec >= 0 && sec <= 48 * 3600);
      assert.equal(sec % 5, 0);
      if (i > 0) assert.ok(sec >= events[i - 1][1]);
    }
  }
});

test('report:send scrubs diagnostics.reportedError by shape while preserving labels and optional payloads', async () => {
  load();
  ipc('report:names', ['jordan', 'smith']);

  const withError = {
    kind: 'bug',
    page: 'session_logs',
    title: 'Save failed',
    message: 'Could not save session',
    diagnostics: {
      page: 'session_logs',
      saveError: 'yes',
      reportedError: [
        `TypeError: Cannot read properties of undefined (reading 'score') for Jordan Smith on 2026-11-04`,
        `email tester@example.org phone 555-234-5678 note "private student note"`,
        `    at saveSession (file:///C:/Users/pat/app/LogSession.tsx:42:10)`,
      ].join('\n'),
    },
  };
  const origError = withError.diagnostics.reportedError;
  const res1 = await ipc('report:send', withError);
  assert.deepEqual(res1, { id: 'rpt_synthetic' });
  // Caller payload is not mutated.
  assert.equal(withError.diagnostics.reportedError, origError);

  const sent1 = fetches.find((f) => f.url.endsWith('/v1/report')).body;
  assert.equal(sent1.title, 'Save failed');
  assert.equal(sent1.message, 'Could not save session');
  assert.equal(sent1.diagnostics.page, 'session_logs');
  assert.equal(sent1.diagnostics.saveError, 'yes');
  const scrubbed = sent1.diagnostics.reportedError;
  assert.match(scrubbed, /TypeError: Cannot read properties of undefined \(reading 'score'\)/);
  assert.match(scrubbed, /at saveSession \(LogSession\.tsx:42:10\)/);
  assert.match(scrubbed, /\[date\]/);
  assert.match(scrubbed, /\[email\]/);
  assert.match(scrubbed, /\[phone\]/);
  assert.match(scrubbed, /"\[text\]"/);
  assert.match(scrubbed, /\[private\]/);
  assert.doesNotMatch(scrubbed, /Jordan|Smith|tester@example\.org|555-234-5678|2026-11-04|private student note|Users\/pat/);

  // Missing diagnostics (feedback) and diagnostics without reportedError are preserved as-is.
  await ipc('report:send', { kind: 'feedback', message: 'Helpful layout', rating: 5 });
  await ipc('report:send', { kind: 'bug', title: 'Blank panel', message: 'Panel stayed blank', diagnostics: { page: 'caseload', saveError: 'no' } });
  const reports = fetches.filter((f) => f.url.endsWith('/v1/report')).map((f) => f.body);
  assert.equal(reports.length, 3);
  assert.equal('diagnostics' in reports[1], false);
  assert.deepEqual(reports[2].diagnostics, { page: 'caseload', saveError: 'no' });
});

test('a report leaves with only the known fields, without names, and never with a picture', async () => {
  load();
  ipc('report:names', ['jordan']);
  await ipc('report:send', {
    kind: 'bug',
    title: 'Jordan is missing',
    message: 'Saving Jordan failed',
    contact: 'me@school.example',
    screenshot: 'data:image/jpeg;base64,/9j/',
    extra: 'x',
    diagnostics: { page: 'goals', memoryMB: 5, logs: [{ message: 'Jordan' }] },
  });
  const { body } = fetches.find((f) => f.url.endsWith('/v1/report'));
  assert.deepEqual(body, {
    v: 1,
    kind: 'bug',
    title: '[private] is missing',
    message: 'Saving [private] failed',
    contact: 'me@school.example',
    diagnostics: { page: 'goals', logs: [{ message: '[private]' }] },
    app: body.app,
  });
  assert.equal(handlers['report:screenshot'], undefined);
});

test('diagnostics leave out clock times, locale, memory and warnings', async () => {
  const t = load();
  const calls = {};
  const ipcStub = { handle: (ch, fn) => (calls[ch] = fn) };
  t.watchCalls(ipcStub);
  ipcStub.handle('data:apply', () => Promise.reject(new Error('Synthetic')));
  await assert.rejects(calls['data:apply']());
  mock.timers.tick(5 * 60_000);
  const diag = await ipc('report:diagnostics');
  assert.deepEqual(Object.keys(diag).sort(), ['app', 'display', 'logs', 'os', 'versions']);
  assert.deepEqual(Object.keys(diag.os).sort(), ['arch', 'platform', 'release']);
  assert.equal(diag.logs.at(-1).minutesAgo, 5);
  assert.doesNotMatch(JSON.stringify(diag), /2026-12-09|en-US|memory/);
});

test('names that were not known yet when an error was written are taken out of the file on disk', async () => {
  const t = load();
  const calls = {};
  const ipcStub = { handle: (ch, fn) => (calls[ch] = fn) };
  t.watchCalls(ipcStub);
  ipcStub.handle('data:apply', () => Promise.reject(new Error('No row for Jordan')));
  await assert.rejects(calls['data:apply']());
  await runTimers(2000);
  const read = () => fs.readFileSync(path.join(dir, 'error-log.json'), 'utf8');
  assert.match(read(), /Jordan/);
  ipc('report:names', ['jordan']);
  assert.doesNotMatch(read(), /Jordan/);
});

test('R03-01: first partial sends install-day retention markers once and final upload only adds day_active', async () => {
  const t = load({ consent: true, consentVersion: 2, firstSeen: today, activeDays: [] });
  t.track('page_view:caseload:sidebar');
  t.track('session_logged:new:single:1');
  await runTimers(20_000);

  const [firstPartial] = usagePosts();
  assert.equal(firstPartial.day, today);
  assert.equal(firstPartial.partial, true);
  assert.equal(firstPartial.counts['retention:install_age:0d'], 1);
  assert.equal(firstPartial.counts['retention:active_days_7:1'], 1);
  assert.equal(firstPartial.counts['reach:page:caseload'], 1);
  assert.equal(firstPartial.counts['activation:session_logged:0d'], 1);
  assert.equal(firstPartial.counts['engagement:day_active:0-5m'], undefined);

  // Second partial on the same day does not repeat retention markers.
  t.track('page_view:goals:sidebar');
  await runTimers(15 * 60_000);
  const secondPartial = usagePosts()[1];
  assert.equal(secondPartial.partial, true);
  assert.equal(secondPartial.counts['retention:install_age:0d'], undefined);
  assert.equal(secondPartial.counts['retention:active_days_7:1'], undefined);
  assert.equal(secondPartial.counts['reach:page:goals'], 1);

  // Advance to the next day: final upload for yesterday sends engagement:day_active without repeating retention:install_age.
  mock.timers.setTime(new Date('2026-12-10T10:00:00').getTime());
  await runTimers(15 * 60_000);
  const finalUpload = usagePosts().find((p) => p.day === today && !p.partial);
  assert.ok(finalUpload, 'expected final upload for previous day');
  assert.equal(finalUpload.counts['retention:install_age:0d'], undefined);
  assert.equal(finalUpload.counts['retention:active_days_7:1'], undefined);
  assert.equal(finalUpload.counts['engagement:day_active:0-5m'], 1);
});

test('R04-03: env:* and state:* record at most one sample per setting per install-day across launches and unlocks', async () => {
  const t = load(consented);
  for (let i = 0; i < 5; i++) {
    t.track('env:theme:light');
    t.track('env:width:1920_plus');
    t.track('state:auto_lock:15');
    t.track('state:caseload:6-10');
  }
  // Changing values mid-day (e.g. toggling theme or resizing before unlock) still keeps one sample for the day.
  t.track('env:theme:dark');
  t.track('state:caseload:11-25');

  const counts = (await ipc('telemetry:pending')).counts[today];
  assert.equal(counts['env:theme:light'], 1);
  assert.equal(counts['env:theme:dark'], undefined);
  assert.equal(counts['env:width:1920_plus'], 1);
  assert.equal(counts['state:auto_lock:15'], 1);
  assert.equal(counts['state:caseload:6-10'], 1);
  assert.equal(counts['state:caseload:11-25'], undefined);

  // After a partial send and restart on the same day, unlocking again still does not re-sample.
  await runTimers(20_000);
  const restarted = load(undefined, { restart: true });
  restarted.track('env:theme:light');
  restarted.track('env:theme:dark');
  restarted.track('state:auto_lock:15');
  const afterRestart = (await ipc('telemetry:pending')).counts[today];
  assert.equal(afterRestart['env:theme:light'], undefined);
  assert.equal(afterRestart['env:theme:dark'], undefined);
  assert.equal(afterRestart['state:auto_lock:15'], undefined);

  // Next day records a fresh sample.
  mock.timers.setTime(new Date('2026-12-10T10:00:00').getTime());
  restarted.track('env:theme:dark');
  assert.equal((await ipc('telemetry:pending')).counts['2026-12-10']['env:theme:dark'], 1);
});

test('R17-01: setNames masks accented, stroke-letter and decomposed names both ways without altering unrelated text', async () => {
  const t = load();
  const calls = {};
  const ipcStub = { handle: (ch, fn) => (calls[ch] = fn) };
  t.watchCalls(ipcStub);

  // Log before names are known, including decomposed unrelated text (cafe + combining acute).
  const unrelatedDecomposed = 'cafe\u0301';
  const decomposedNguyen = 'Nguye\u0302\u0303n';
  ipcStub.handle('data:apply', () => Promise.reject(
    new Error(`Failed for Nguyễn, ${decomposedNguyen}, Đặng, Łukasz, Søren at ${unrelatedDecomposed}`),
  ));
  ipcStub.handle('data:plain', () => Promise.reject(
    new Error(`Unrelated ${unrelatedDecomposed} and caféanomalous stay intact`),
  ));
  await assert.rejects(calls['data:apply']());
  await assert.rejects(calls['data:plain']());
  await runTimers(2000);

  // Stored plain ASCII spellings mask accented, stroke-letter and decomposed forms retroactively on disk.
  ipc('report:names', ['nguyen', 'dang', 'lukasz', 'soren', 'ana']);
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'error-log.json'), 'utf8'));
  const applyErr = disk.find((l) => l.message.startsWith('data:apply:'));
  const plainErr = disk.find((l) => l.message.startsWith('data:plain:'));
  assert.equal(
    applyErr.message.split('\n')[0],
    `data:apply: Error: Failed for [private], [private], [private], [private], [private] at ${unrelatedDecomposed}`,
  );
  assert.doesNotMatch(applyErr.message, /Nguy|Đặng|Łukasz|Søren/i);
  // Unrelated text (including decomposed sequences and words containing "ana") is untouched.
  assert.equal(
    plainErr.message.split('\n')[0],
    `data:plain: Error: Unrelated ${unrelatedDecomposed} and caféanomalous stay intact`,
  );

  // Stored accented/decomposed/stroke-letter spellings also mask plain ASCII in outgoing reports.
  ipc('report:names', ['nguyễn', 'đặng', 'josé']);
  await ipc('report:send', {
    kind: 'bug',
    title: `Nguyen and Dang and Jose\u0301 in ${unrelatedDecomposed}`,
    message: `Could not open ${decomposedNguyen} or Đặng`,
    diagnostics: { page: 'caseload', reportedError: `Error for Nguyen at ${unrelatedDecomposed}` },
  });
  const sentReport = fetches.find((f) => f.url.endsWith('/v1/report')).body;
  assert.equal(sentReport.title, `[private] and [private] and [private] in ${unrelatedDecomposed}`);
  assert.equal(sentReport.message, 'Could not open [private] or [private]');
  assert.equal(sentReport.diagnostics.reportedError, `Error for [private] at ${unrelatedDecomposed}`);
});
