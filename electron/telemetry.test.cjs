// Privacy guarantees of electron/telemetry.cjs: nothing is recorded or sent without (current) consent,
// opting out stops everything and deletes what's waiting, and session steps carry only a throwaway code.
// Run: node --test electron/
const { test, mock, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

let dir;
let fetches;
let handlers;
let appEvents;

/** Load a fresh copy of telemetry.cjs against a fake `electron` module and an empty data folder. */
function load(prefs) {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-telemetry-'));
  if (prefs) fs.writeFileSync(path.join(dir, 'telemetry.json'), JSON.stringify(prefs));
  fetches = [];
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
        return { status: 204, ok: true };
      },
    },
    BrowserWindow: { fromWebContents: () => null },
    screen: { getPrimaryDisplay: () => ({ size: { width: 1, height: 1 }, scaleFactor: 1 }) },
  };
  const file = require.resolve('./telemetry.cjs');
  delete require.cache[file];
  const realLoad = Module._load;
  Module._load = (request, ...rest) => (request === 'electron' ? electron : realLoad(request, ...rest));
  try {
    const t = require(file);
    t.start();
    return t;
  } finally {
    Module._load = realLoad;
  }
}

const files = () => fs.readdirSync(dir).sort();
const ipc = (ch, ...args) => handlers[ch]({}, ...args);

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date('2026-12-09T15:00:00').getTime() });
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
  await ipc('telemetry:setConsent', false);
  assert.deepEqual(files(), ['telemetry.json']);
  t.track('page_view:goals:sidebar');
  await runTimers(60 * 60 * 1000);
  assert.equal(fetches.length, 0);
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
