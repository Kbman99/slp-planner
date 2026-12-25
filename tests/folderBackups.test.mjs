import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createFolderBackups } from '../electron/folderBackups.cjs';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const cjsFs = require('node:fs');
const lockCrypto = require('../electron/crypto.cjs');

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

test('turning on the app lock or changing its password re-encrypts the folder’s backups', (t) => {
  const { folder, dataA: data } = scratch(t);

  let lock = null; // { record, codec } while the lock is on
  const seal = (text) => (lock ? lockCrypto.sealBackup(lock.record, lock.codec, text) : text);
  const planner = createFolderBackups(data, seal);
  const names = ['2026-01-01', '2026-01-02', '2026-01-03'].map((day) => planner.write(folder, `{"day":"${day}"}`, day).name);
  const other = path.join(folder, 'slp-planner-backup-2025-12-31.json');
  fs.writeFileSync(other, 'someone else’s file');
  const old = new Date('2026-01-05T12:00:00Z');
  for (const name of names) fs.utimesSync(path.join(folder, name), old, old);
  const read = (name) => fs.readFileSync(path.join(folder, name), 'utf8');

  // Lock on: plain backups are encrypted with the new password and keep their dates; legacy unsealed file is counted but untouched.
  lock = lockCrypto.createLock('first password');
  assert.deepEqual(planner.reseal(folder), { resealed: 3, skipped: 0, failedFiles: 0, legacyUnencrypted: 1 });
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
  assert.deepEqual(planner.reseal(folder, (text) => lockCrypto.openBackup(text, 'first password')), {
    resealed: 2,
    skipped: 1,
    failedFiles: 0,
    legacyUnencrypted: 1,
  });
  assert.equal(lockCrypto.openBackup(read(names[0]), 'second password'), '{"day":"2026-01-01"}');
  assert.equal(lockCrypto.openBackup(read(names[0]), 'first password'), null);
  assert.equal(lockCrypto.openBackup(read(names[2]), 'unknown'), '{"day":"x"}');

  // A plain backup left behind (folder offline when the lock went on) is encrypted at the next backup.
  fs.writeFileSync(path.join(folder, names[1]), '{"day":"plain"}');
  planner.write(folder, '{"day":"2026-01-04"}', '2026-01-04');
  assert.equal(lockCrypto.openBackup(read(names[1]), 'second password'), '{"day":"plain"}');

  // Empty folder setting returns zero result without failed; configured missing folder reports failed: true.
  assert.deepEqual(planner.reseal(''), { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 0 });
  assert.deepEqual(planner.reseal(undefined), { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 0 });
  assert.deepEqual(planner.reseal(path.join(folder, 'missing')), {
    resealed: 0,
    skipped: 0,
    failedFiles: 0,
    legacyUnencrypted: 0,
    failed: true,
  });
});

test('R01-01: reseal counts only unsealed legacy backups and never modifies unowned files', (t) => {
  const { folder, plannerA, plannerB } = scratch(t);
  const lock = lockCrypto.createLock('secret-pass');
  const sealedPlannerA = createFolderBackups(path.join(path.dirname(folder), 'planner-a'), (text) =>
    lockCrypto.sealBackup(lock.record, lock.codec, text),
  );

  // Owned plaintext backup for A, plus another planner B's plaintext backup.
  const ownedA = plannerA.write(folder, '{"owner":"A"}', '2026-02-01').name;
  const ownedB = plannerB.write(folder, '{"owner":"B"}', '2026-02-01').name;

  // Legacy dated files: one plaintext, one already sealed, one unreadable, plus an unrelated file.
  const legacyPlain = path.join(folder, 'slp-planner-backup-2025-11-10.json');
  const legacySealed = path.join(folder, 'slp-planner-backup-2025-11-11.json');
  const legacyUnreadable = path.join(folder, 'slp-planner-backup-2025-11-12.json');
  const unrelated = path.join(folder, 'notes.txt');
  fs.writeFileSync(legacyPlain, '{"version":1,"students":[{"name":"Alex"}]}');
  const sealedLegacyContent = lockCrypto.sealBackup(lock.record, lock.codec, '{"version":1}');
  fs.writeFileSync(legacySealed, sealedLegacyContent);
  fs.writeFileSync(legacyUnreadable, '{"version":1}');
  fs.writeFileSync(unrelated, 'keep me');

  const origReadFileSync = cjsFs.readFileSync;
  t.mock.method(cjsFs, 'readFileSync', (filePath, ...rest) => {
    if (path.resolve(String(filePath)) === path.resolve(legacyUnreadable)) {
      const err = new Error('EPERM: operation not permitted');
      err.code = 'EPERM';
      throw err;
    }
    return origReadFileSync.call(cjsFs, filePath, ...rest);
  });

  const res = sealedPlannerA.reseal(folder);
  assert.deepEqual(res, { resealed: 1, skipped: 0, failedFiles: 0, legacyUnencrypted: 2 });

  // Owned A is encrypted; B, legacy files, and unrelated file are completely untouched.
  assert.equal(lockCrypto.openBackup(fs.readFileSync(path.join(folder, ownedA), 'utf8'), 'secret-pass'), '{"owner":"A"}');
  assert.equal(fs.readFileSync(path.join(folder, ownedB), 'utf8'), '{"owner":"B"}');
  assert.equal(fs.readFileSync(legacyPlain, 'utf8'), '{"version":1,"students":[{"name":"Alex"}]}');
  assert.equal(fs.readFileSync(legacySealed, 'utf8'), sealedLegacyContent);
  assert.equal(origReadFileSync.call(cjsFs, legacyUnreadable, 'utf8'), '{"version":1}');
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'keep me');
});

test('R01-02: reseal reports failed: true when configured backup folder is not a directory', (t) => {
  const { folder, plannerA } = scratch(t);
  const notADir = path.join(folder, 'not-a-dir.txt');
  fs.writeFileSync(notADir, 'file');
  assert.deepEqual(plannerA.reseal(notADir), {
    resealed: 0,
    skipped: 0,
    failedFiles: 0,
    legacyUnencrypted: 0,
    failed: true,
  });
});

test('R01-03: per-file I/O errors during reseal are counted in failedFiles instead of skipped', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-folder-ioerr-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'synced');
  const data = path.join(root, 'planner');
  fs.mkdirSync(folder);
  fs.mkdirSync(data);

  let lock = null;
  const seal = (text) => (lock ? lockCrypto.sealBackup(lock.record, lock.codec, text) : text);
  const planner = createFolderBackups(data, seal);

  const okFile = planner.write(folder, '{"day":"1"}', '2026-03-01').name;
  const busyFile = planner.write(folder, '{"day":"2"}', '2026-03-02').name;
  const otherPwFile = planner.write(folder, '{"day":"3"}', '2026-03-03').name;
  const otherLock = lockCrypto.createLock('other-pw');
  fs.writeFileSync(path.join(folder, otherPwFile), lockCrypto.sealBackup(otherLock.record, otherLock.codec, '{"day":"3"}'));

  const busyPath = path.resolve(path.join(folder, busyFile));
  const origReadFileSync = cjsFs.readFileSync;
  t.mock.method(cjsFs, 'readFileSync', (filePath, ...rest) => {
    if (path.resolve(String(filePath)) === busyPath) {
      const err = new Error('EBUSY: resource busy or locked');
      err.code = 'EBUSY';
      throw err;
    }
    return origReadFileSync.call(cjsFs, filePath, ...rest);
  });

  lock = lockCrypto.createLock('new-pw');
  const res = planner.reseal(folder);
  assert.deepEqual(res, { resealed: 1, skipped: 1, failedFiles: 1, legacyUnencrypted: 0 });

  // okFile was encrypted; busyFile stayed plaintext untouched; otherPwFile kept its original encryption.
  assert.equal(lockCrypto.openBackup(origReadFileSync.call(cjsFs, path.join(folder, okFile), 'utf8'), 'new-pw'), '{"day":"1"}');
  assert.equal(origReadFileSync.call(cjsFs, busyPath, 'utf8'), '{"day":"2"}');
  assert.equal(lockCrypto.openBackup(origReadFileSync.call(cjsFs, path.join(folder, otherPwFile), 'utf8'), 'other-pw'), '{"day":"3"}');
});

test('routine automatic writes skip scanning unowned legacy files while reseal still warns', (t) => {
  const { folder, plannerA } = scratch(t);
  const lock = lockCrypto.createLock('secret-pass');
  const sealedPlannerA = createFolderBackups(path.join(path.dirname(folder), 'planner-a'), (text) =>
    lockCrypto.sealBackup(lock.record, lock.codec, text),
  );

  // Seed one owned plaintext backup and one unowned legacy backup.
  const ownedPlain = plannerA.write(folder, '{"day":"1"}', '2026-04-01').name;
  const legacyFile = path.join(folder, 'slp-planner-backup-2025-10-01.json');
  fs.writeFileSync(legacyFile, '{"version":1}');

  const readPaths = [];
  const origReadFileSync = cjsFs.readFileSync;
  t.mock.method(cjsFs, 'readFileSync', (filePath, ...rest) => {
    readPaths.push(path.resolve(String(filePath)));
    return origReadFileSync.call(cjsFs, filePath, ...rest);
  });

  // Routine sealed write reseals this planner's plaintext file without reading the legacy file.
  sealedPlannerA.write(folder, '{"day":"2"}', '2026-04-02');
  assert.ok(!readPaths.includes(path.resolve(legacyFile)), 'routine write must not read unowned legacy files');
  assert.equal(lockCrypto.openBackup(origReadFileSync.call(cjsFs, path.join(folder, ownedPlain), 'utf8'), 'secret-pass'), '{"day":"1"}');

  // Lock enable/change reseal still scans and counts unsealed legacy files.
  const res = sealedPlannerA.reseal(folder);
  assert.equal(res.legacyUnencrypted, 1);
  assert.ok(readPaths.includes(path.resolve(legacyFile)), 'explicit reseal must scan legacy files for warnings');
});

test('LockCard backupNote warns accurately for unreachable folder, I/O failures, and legacy plaintext backups', async (t) => {
  const loader = await createTestLoader({ react: true });
  t.after(() => loader.close());
  const { backupNote } = await loader.load('/src/components/LockCard.tsx');

  // Empty / unset folder produces no warning.
  assert.equal(backupNote(undefined), '');
  assert.equal(backupNote(false), '');
  assert.equal(backupNote({ backups: { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 0 } }), '');

  // Unreachable configured folder (R01-02): must not promise all unprotected backups are encrypted on retry.
  const unreachable = backupNote({ backups: { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 0, failed: true } });
  assert.match(unreachable, /couldn’t be updated/i);
  assert.match(unreachable, /reachable/i);
  assert.match(unreachable, /only this planner’s unencrypted backups will be retried/i);
  assert.match(unreachable, /earlier password/i);
  assert.doesNotMatch(unreachable, /unprotected ones are encrypted/i);

  // Per-file I/O failure (R01-03) must NOT say it needs another password as the primary cause, and must scope retry accurately.
  const ioOne = backupNote({ backups: { resealed: 0, skipped: 0, failedFiles: 1, legacyUnencrypted: 0 } });
  assert.match(ioOne, /1 backup in your backup folder couldn’t be updated and may still be unprotected/i);
  assert.match(ioOne, /only this planner’s unencrypted backups will be retried/i);
  assert.match(ioOne, /earlier password/i);
  assert.doesNotMatch(ioOne, /password it was made with/i);
  assert.doesNotMatch(ioOne, /any unprotected backups will be retried/i);

  const ioMany = backupNote({ backups: { resealed: 0, skipped: 0, failedFiles: 3, legacyUnencrypted: 0 } });
  assert.match(ioMany, /3 backups in your backup folder couldn’t be updated and may still be unprotected/i);

  // Legacy unencrypted backups (R01-01): advise verified replacement first and never deleting another planner's files.
  const legacyOne = backupNote({ backups: { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 1 } });
  assert.match(legacyOne, /1 older backup file in your backup folder may still be unencrypted and was left untouched/i);
  assert.match(legacyOne, /save and verify a new encrypted backup first/i);
  assert.match(legacyOne, /only older copies that belong to this planner/i);
  assert.doesNotMatch(legacyOne, /delete it/i);

  const legacyMany = backupNote({ backups: { resealed: 0, skipped: 0, failedFiles: 0, legacyUnencrypted: 2 } });
  assert.match(legacyMany, /2 older backup files in your backup folder may still be unencrypted and were left untouched/i);
  assert.match(legacyMany, /save and verify a new encrypted backup first/i);
  assert.match(legacyMany, /only older copies that belong to this planner/i);
  assert.doesNotMatch(legacyMany, /delete them/i);

  // Combined case reports each category distinctly.
  const combined = backupNote({ backups: { resealed: 2, skipped: 1, failedFiles: 1, legacyUnencrypted: 2 } });
  assert.match(combined, /2 backups in your backup folder now use this password/i);
  assert.match(combined, /1 older backup still needs the password it was made with/i);
  assert.match(combined, /1 backup in your backup folder couldn’t be updated and may still be unprotected/i);
  assert.match(combined, /2 older backup files in your backup folder may still be unencrypted/i);
});
