import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { open } from '../electron/db.cjs';
import { createLock, openLock } from '../electron/crypto.cjs';
import { backupDaily, isCompleteDatabase } from '../electron/localBackups.cjs';
import { finishLockMaintenance, readLockRecord } from '../electron/lockState.cjs';

function storage(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-lock-test-'));
  const file = path.join(dir, 'slp-planner.db');
  const legacy = path.join(dir, 'lock.json');
  const backups = path.join(dir, 'backups');
  let db;
  function reopen() {
    db?.close();
    db = open(file);
    return db;
  }
  t.after(() => {
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { reopen, file, legacy, backups };
}

const fixture = { students: [{ id: 's1', name: 'Synthetic Student Name' }], settings: { sample: 1 } };

test('abrupt process exits before and after commit leave matching records and lock metadata', (t) => {
  const { reopen, file, legacy } = storage(t);
  reopen().replaceAll(fixture);
  const modulePath = (name) => fileURLToPath(new URL(`../electron/${name}.cjs`, import.meta.url));
  const script = `
    const [file, stage] = process.argv.slice(1);
    const db = require(${JSON.stringify(modulePath('db'))}).open(file);
    const {record, codec} = require(${JSON.stringify(modulePath('crypto'))}).createLock('abrupt exit fixture password');
    const all = db.load();
    let writes = 0;
    db.rewriteLock(all, record, { encrypt(text) {
      if (stage === 'before' && ++writes === 2) process.exit(42);
      return codec.encrypt(text);
    } });
    process.exit(43);
  `;

  const before = spawnSync(process.execPath, ['-e', script, file, 'before'], { encoding: 'utf8' });
  assert.equal(before.status, 42, before.stderr);
  let db = reopen();
  assert.equal(readLockRecord(db, legacy), null);
  assert.deepEqual(db.load().students, fixture.students);

  const after = spawnSync(process.execPath, ['-e', script, file, 'after'], { encoding: 'utf8' });
  assert.equal(after.status, 43, after.stderr);
  db = reopen();
  assert.equal(db.lockState().cleanupPending, true);
  const record = readLockRecord(db, legacy);
  db.setCodec(openLock(record, 'abrupt exit fixture password'));
  assert.deepEqual(db.load().students, fixture.students);
});

test('a failed lock rewrite rolls back rows and keeps the old password and backups', (t) => {
  const { reopen, legacy, backups } = storage(t);
  let db = reopen();
  const old = createLock('synthetic old password');
  db.setCodec(old.codec);
  db.replaceAll(fixture);
  fs.writeFileSync(legacy, JSON.stringify(old.record));
  backupDaily(db, backups);
  const savedBackups = fs.readdirSync(backups);
  const next = createLock('synthetic new password');
  let writes = 0;
  const faultyCodec = {
    encrypt(text) {
      if (++writes === 2) throw new Error('Synthetic rewrite failure');
      return next.codec.encrypt(text);
    },
  };
  assert.throws(() => db.rewriteLock(db.load(), next.record, faultyCodec), /Synthetic rewrite failure/);
  assert.deepEqual(db.load().students, fixture.students);
  db = reopen();
  assert.deepEqual(readLockRecord(db, legacy), old.record);
  db.setCodec(openLock(readLockRecord(db, legacy), 'synthetic old password'));
  assert.deepEqual(db.load().students, fixture.students);
  assert.deepEqual(fs.readdirSync(backups), savedBackups);
});

test('a committed lock change reopens with the matching password before maintenance and retries cleanup', (t) => {
  const { reopen, file, legacy, backups } = storage(t);
  let db = reopen();
  db.replaceAll(fixture);
  backupDaily(db, backups);
  const next = createLock('synthetic password');
  db.rewriteLock(db.load(), next.record, next.codec);
  db = reopen();
  assert.deepEqual(readLockRecord(db, legacy), next.record);
  assert.equal(db.lockState().cleanupPending, true);
  assert.throws(() => db.load(), /LOCKED/);
  db.setCodec(openLock(readLockRecord(db, legacy), 'synthetic password'));
  assert.deepEqual(db.load().students, fixture.students);

  const blocked = path.join(backups, 'slp-blocked.db');
  fs.mkdirSync(blocked);
  assert.throws(() => finishLockMaintenance(db, legacy, backups));
  assert.equal(db.lockState().cleanupPending, true);
  assert.deepEqual(db.load().students, fixture.students);
  fs.rmdirSync(blocked);
  finishLockMaintenance(db, legacy, backups);
  assert.equal(db.lockState().cleanupPending, false);
  assert.equal(fs.readdirSync(backups).length, 1);
  assert.equal(fs.readFileSync(file).includes('Synthetic Student Name'), false);
  assert.equal(fs.readFileSync(path.join(backups, fs.readdirSync(backups)[0])).includes('Synthetic Student Name'), false);
});

test('a replacement backup failure leaves lock maintenance pending across startup', (t) => {
  const { reopen, legacy, backups } = storage(t);
  let db = reopen();
  db.replaceAll(fixture);
  backupDaily(db, backups);
  const { record, codec } = createLock('synthetic password');
  db.rewriteLock(db.load(), record, codec);
  db.vacuumInto = () => {
    throw new Error('Synthetic backup failure');
  };

  assert.throws(() => finishLockMaintenance(db, legacy, backups), /Synthetic backup failure/);
  assert.deepEqual(fs.readdirSync(backups), []);
  db = reopen();
  assert.equal(db.lockState().cleanupPending, true);

  finishLockMaintenance(db, legacy, backups);
  assert.equal(reopen().lockState().cleanupPending, false);
  const copies = fs.readdirSync(backups);
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^slp-\d{4}-\d{2}-\d{2}\.db$/);
  const target = path.join(backups, copies[0]);
  assert.equal(isCompleteDatabase(target), true);
  const copy = open(target);
  try {
    assert.deepEqual(readLockRecord(copy, legacy), record);
    copy.setCodec(codec);
    assert.deepEqual(copy.load().students, fixture.students);
  } finally {
    copy.close();
  }
});

test('startup reuses a replacement published before lock maintenance was interrupted', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 11, 12) });
  const { reopen, legacy, backups } = storage(t);
  let db = reopen();
  db.replaceAll(fixture);
  db.rewriteLock(db.load(), null, null);
  db.finishLockCleanup = () => {
    throw new Error('Synthetic cleanup completion failure');
  };

  assert.throws(() => finishLockMaintenance(db, legacy, backups), /Synthetic cleanup completion failure/);
  const target = path.join(backups, 'slp-2026-12-11.db');
  assert.equal(isCompleteDatabase(target), true);
  db = reopen();
  assert.equal(db.lockState().cleanupPending, true);
  db.vacuumInto = () => assert.fail('the published replacement should be reused');

  finishLockMaintenance(db, legacy, backups);
  assert.equal(db.lockState().cleanupPending, false);
  assert.equal(isCompleteDatabase(target), true);
});

test('new lock state wins over old metadata after password change and disable', (t) => {
  const { reopen, legacy, backups } = storage(t);
  let db = reopen();
  const old = createLock('old synthetic password');
  db.setCodec(old.codec);
  db.replaceAll(fixture);
  fs.writeFileSync(legacy, JSON.stringify(old.record));
  const next = createLock('new synthetic password');
  db.rewriteLock(db.load(), next.record, next.codec);
  db = reopen();
  const changeRecord = readLockRecord(db, legacy);
  assert.deepEqual(changeRecord, next.record);
  assert.equal(openLock(changeRecord, 'old synthetic password'), null);
  db.setCodec(openLock(changeRecord, 'new synthetic password'));
  assert.deepEqual(db.load().students, fixture.students);
  db.rewriteLock(db.load(), null, null);
  db = reopen();
  assert.equal(readLockRecord(db, legacy), null);
  assert.deepEqual(db.load().students, fixture.students);
  finishLockMaintenance(db, legacy, backups);
  assert.equal(fs.existsSync(legacy), false);
});

test('replacing application data clears omitted singleton values and leaves lock metadata intact', (t) => {
  const { reopen } = storage(t);
  const db = reopen();
  const lock = createLock('synthetic password');
  db.rewriteLock({ ...fixture, progressReports: { s1: { q1: { written: true } } } }, lock.record, lock.codec);
  db.replaceAll({ students: fixture.students });
  assert.equal(db.load().progressReports, undefined);
  assert.equal(db.load().settings, undefined);
  assert.deepEqual(db.lockState().record, lock.record);
});
