import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let lib;
before(async () => {
  loader = await createTestLoader();
  lib = await loader.loadLib('autoBackup');
});
after(() => loader.close());

const flush = () => new Promise((r) => setImmediate(r));

function setup(over = {}) {
  const timers = [];
  const clock = { t: 1000 };
  const writes = [];
  const env = { ok: false, fail: false, hasToday: false, folder: '/a', loadFailed: false, json: 'v1' };
  const desktop = {
    backupStatus: async () => ({ ok: env.ok, hasToday: env.hasToday }),
    writeBackup: async (f, j) => {
      if (env.fail) throw new Error('disk');
      writes.push([f, j]);
    },
  };
  const runner = lib.createBackupRunner({
    getState: () => ({ desktop, folder: env.folder, loadFailed: env.loadFailed, getJson: () => env.json, day: '2026-01-01' }),
    now: () => clock.t,
    setTimer: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      t.live = false;
    },
    ...over,
  });
  const live = () => timers.filter((t) => t.live);
  const fire = async () => {
    const t = live()[0];
    t.live = false;
    t.fn();
    await flush();
  };
  return { env, runner, writes, timers, live, fire, clock };
}

test('idle retry is scheduled after folder unavailable, then succeeds', async () => {
  const s = setup();
  s.runner.poke();
  await flush();
  assert.equal(s.live().length, 1);
  assert.equal(s.live()[0].ms, lib.RETRY_MS);
  s.env.ok = true;
  await fire_(s);
  assert.deepEqual(s.writes, [['/a', 'v1']]);
  assert.equal(s.live().length, 0);
});

async function fire_(s) {
  await s.fire();
  await flush();
}

test('retry after writeBackup rejection', async () => {
  const s = setup();
  s.env.ok = true;
  s.env.fail = true;
  s.runner.poke();
  await flush();
  assert.equal(s.live().length, 1);
  s.env.fail = false;
  await fire_(s);
  assert.equal(s.writes.length, 1);
});

test('retry writes the latest data and skips placeholder data', async () => {
  const s = setup();
  s.runner.poke();
  await flush();
  s.env.ok = true;
  s.env.json = 'v2';
  s.env.loadFailed = true;
  await fire_(s);
  assert.equal(s.writes.length, 0);
  s.env.loadFailed = false;
  s.runner.poke();
  await flush();
  s.clock.t += lib.RETRY_MS;
  s.runner.poke();
  await flush();
  assert.deepEqual(s.writes, [['/a', 'v2']]);
});

test('folder change cancels the pending retry and tries right away; success does not repeat', async () => {
  const s = setup();
  s.runner.poke();
  await flush();
  const old = s.live()[0];
  s.env.ok = true;
  s.env.folder = '/b';
  s.runner.folderChanged();
  assert.equal(old.live, false);
  await flush();
  assert.deepEqual(s.writes, [['/b', 'v1']]);
  s.runner.poke();
  await flush();
  assert.equal(s.writes.length, 1);
  assert.equal(s.live().length, 0);
});

test('dispose cancels the timer and in-flight failure does not reschedule', async () => {
  const s = setup();
  s.runner.poke();
  s.runner.dispose();
  await flush();
  assert.equal(s.live().length, 0);
  const s2 = setup();
  s2.runner.poke();
  await flush();
  s2.runner.dispose();
  assert.equal(s2.live().length, 0);
});
