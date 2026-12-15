import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createFolderBackups } from '../electron/folderBackups.cjs';

const plain = (text) => text;

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-folder-backups-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'synced');
  const dataA = path.join(root, 'planner-a');
  const dataB = path.join(root, 'planner-b');
  for (const dir of [folder, dataA, dataB]) fs.mkdirSync(dir);
  return {
    folder,
    dataA,
    plannerA: createFolderBackups(dataA, plain),
    plannerB: createFolderBackups(dataB, plain),
  };
}

test('same-day status, writes and latest backup belong to each planner', (t) => {
  const { folder, dataA, plannerA, plannerB } = scratch(t);
  const day = '2026-01-02';
  const legacy = path.join(folder, `slp-planner-backup-${day}.json`);
  fs.writeFileSync(legacy, '{"version":1}');

  const emptyStatus = { ok: true, hasToday: false, latest: null };
  assert.deepEqual(plannerA.status(folder, day), emptyStatus);
  const a = plannerA.write(folder, 'A', day);
  assert.match(a.name, /^slp-planner-backup-[a-f0-9]{24}-2026-01-02\.json$/);
  assert.equal(typeof a.time, 'number');
  assert.deepEqual(plannerB.status(folder, day), emptyStatus);

  const b = plannerB.write(folder, 'B', day);
  assert.notEqual(a.name, b.name);
  for (const [planner, name] of [[plannerA, a.name], [plannerB, b.name]]) {
    const time = fs.statSync(path.join(folder, name)).mtimeMs;
    assert.deepEqual(planner.status(folder, day), { ok: true, hasToday: true, latest: { name, time } });
    assert.deepEqual(planner.status(folder, '2026-01-03'), { ok: true, hasToday: false, latest: { name, time } });
  }
  assert.equal(fs.readFileSync(path.join(folder, a.name), 'utf8'), 'A');
  assert.equal(fs.readFileSync(path.join(folder, b.name), 'utf8'), 'B');

  const reopened = createFolderBackups(dataA, plain);
  assert.deepEqual(reopened.status(folder, day), plannerA.status(folder, day));
  assert.equal(reopened.write(folder, 'A updated', day).name, a.name);
  assert.equal(fs.readFileSync(path.join(folder, a.name), 'utf8'), 'A updated');
  assert.equal(fs.readFileSync(path.join(folder, b.name), 'utf8'), 'B');
  assert.equal(fs.readFileSync(legacy, 'utf8'), '{"version":1}');
});

test('retention keeps each planner’s newest 30 files and preserves legacy backups', (t) => {
  const { folder, plannerA, plannerB } = scratch(t);
  const legacyName = 'slp-planner-backup-2025-01-01.json';
  fs.writeFileSync(path.join(folder, legacyName), 'legacy');
  const days = Array.from({ length: 31 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
  const bNames = days.slice(0, 30).map((day) => plannerB.write(folder, day, day).name);
  const aNames = days.map((day) => plannerA.write(folder, day, day).name);
  assert.deepEqual(fs.readdirSync(folder).sort(), [legacyName, ...aNames.slice(1), ...bNames].sort());

  bNames.push(plannerB.write(folder, days[30], days[30]).name);
  assert.deepEqual(fs.readdirSync(folder).sort(), [legacyName, ...aNames.slice(1), ...bNames.slice(1)].sort());
  assert.equal(fs.readFileSync(path.join(folder, legacyName), 'utf8'), 'legacy');
});

test('an unavailable folder keeps the existing backup status and write behavior', (t) => {
  const { folder, plannerA } = scratch(t);
  const missing = path.join(folder, 'missing');
  assert.deepEqual(plannerA.status(missing), { ok: false, hasToday: false, latest: null });
  assert.throws(() => plannerA.write(missing, 'data'), /Backup folder not found/);
});

test('turning on the app lock or changing its password re-encrypts the folder’s backups', async (t) => {
  const { createRequire } = await import('node:module');
  const lockCrypto = createRequire(import.meta.url)('../electron/crypto.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-folder-reseal-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'synced');
  const data = path.join(root, 'planner');
  fs.mkdirSync(folder);
  fs.mkdirSync(data);

  let lock = null; // { record, codec } while the lock is on
  const seal = (text) => (lock ? lockCrypto.sealBackup(lock.record, lock.codec, text) : text);
  const planner = createFolderBackups(data, seal);
  const names = ['2026-01-01', '2026-01-02', '2026-01-03'].map((day) => planner.write(folder, `{"day":"${day}"}`, day).name);
  const other = path.join(folder, 'slp-planner-backup-2025-12-31.json');
  fs.writeFileSync(other, 'someone else’s file');
  const old = new Date('2026-01-05T12:00:00Z');
  for (const name of names) fs.utimesSync(path.join(folder, name), old, old);
  const read = (name) => fs.readFileSync(path.join(folder, name), 'utf8');

  // Lock on: plain backups are encrypted with the new password and keep their dates.
  lock = lockCrypto.createLock('first password');
  assert.deepEqual(planner.reseal(folder), { resealed: 3, skipped: 0 });
  for (const [i, name] of names.entries()) {
    assert.doesNotMatch(read(name), /"day"/);
    assert.equal(lockCrypto.openBackup(read(name), 'first password'), `{"day":"2026-01-0${i + 1}"}`);
    assert.equal(fs.statSync(path.join(folder, name)).mtimeMs, old.getTime());
  }
  assert.equal(fs.readFileSync(other, 'utf8'), 'someone else’s file', 'files of other planners are left alone');

  // Password change: backups move to the new password; one that can't be opened is left as it is.
  const stranger = lockCrypto.createLock('unknown');
  fs.writeFileSync(path.join(folder, names[2]), lockCrypto.sealBackup(stranger.record, stranger.codec, '{"day":"x"}'));
  lock = lockCrypto.createLock('second password');
  assert.deepEqual(planner.reseal(folder, (text) => lockCrypto.openBackup(text, 'first password')), { resealed: 2, skipped: 1 });
  assert.equal(lockCrypto.openBackup(read(names[0]), 'second password'), '{"day":"2026-01-01"}');
  assert.equal(lockCrypto.openBackup(read(names[0]), 'first password'), null);
  assert.equal(lockCrypto.openBackup(read(names[2]), 'unknown'), '{"day":"x"}');

  // A plain backup left behind (folder offline when the lock went on) is encrypted at the next backup.
  fs.writeFileSync(path.join(folder, names[1]), '{"day":"plain"}');
  planner.write(folder, '{"day":"2026-01-04"}', '2026-01-04');
  assert.equal(lockCrypto.openBackup(read(names[1]), 'second password'), '{"day":"plain"}');

  assert.deepEqual(planner.reseal(path.join(root, 'missing')), { resealed: 0, skipped: 0 });
});
