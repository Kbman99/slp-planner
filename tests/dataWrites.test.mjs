// Saving, replacing and the copies made around them, on a scratch database with invented records.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCloseGuard } from '../electron/closeGuard.cjs';
import { createLock, openBackup } from '../electron/crypto.cjs';
import { applyEdits, replaceEverything } from '../electron/dataWrites.cjs';
import { localDate } from '../electron/dates.cjs';
import { COLLECTIONS, open } from '../electron/db.cjs';
import { backupDaily, isCompleteDatabase } from '../electron/localBackups.cjs';
import { createLockSession } from '../electron/lockSession.cjs';
import { finishLockMaintenance } from '../electron/lockState.cjs';

const plain = (text) => text;
const planner = (...names) => ({
  version: 1,
  settings: { sample: 1 },
  progressReports: {},
  ...Object.fromEntries(COLLECTIONS.map((c) => [c, []])),
  students: names.map((name) => ({ id: name, name })),
});
const addStudent = (name, pos) => ({ upserts: [{ c: 'students', id: name, pos, data: JSON.stringify({ id: name, name }) }], deletes: [], kv: [] });
const names = (all) => all.students.map((s) => s.name);

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slp-data-writes-'));
  const db = open(path.join(dir, 'slp-planner.db'));
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const backups = path.join(dir, 'backups');
  return { dir, db, backups, daily: path.join(backups, `slp-${localDate()}.db`), files: () => fs.readdirSync(backups) };
}

test('a replacement keeps a copy of the planner as it is now, even when today already has a daily copy', (t) => {
  const { db, backups, daily, files } = scratch(t);
  assert.deepEqual(replaceEverything(db, backups, planner('A'), 'upgrade', plain), { recovery: null }, 'a new planner has nothing to copy');
  applyEdits(db, backups, addStudent('B', 1));
  applyEdits(db, backups, addStudent('C', 2));
  const dailyBefore = fs.readFileSync(daily);

  const first = replaceEverything(db, backups, planner('Restored'), 'restore', plain).recovery;
  const second = replaceEverything(db, backups, planner(), 'erase', plain).recovery;
  assert.match(first, /^slp-before-restore-/);
  assert.match(second, /^slp-before-erase-/);
  const copy = JSON.parse(fs.readFileSync(path.join(backups, first), 'utf8'));
  assert.deepEqual(names(copy), ['A', 'B', 'C']);
  assert.equal(copy.version, 1);
  assert.deepEqual(names(JSON.parse(fs.readFileSync(path.join(backups, second), 'utf8'))), ['Restored']);
  assert.deepEqual(names(db.load()), []);
  assert.deepEqual(fs.readFileSync(daily), dailyBefore);
  assert.equal(files().some((f) => f.endsWith('.tmp')), false);
});

test('nothing is replaced when the copy fails or the new data is not a whole planner', (t) => {
  const { db, backups } = scratch(t);
  db.replaceAll(planner('A'));
  fs.writeFileSync(backups, 'in the way');
  assert.throws(() => replaceEverything(db, backups, planner('B'), 'restore', plain), /RECOVERY_COPY_FAILED/);
  assert.deepEqual(names(db.load()), ['A']);
  fs.rmSync(backups);
  const { goals: _goals, ...partial } = planner('B');
  for (const bad of [{}, null, [], partial, { ...planner(), students: [null] }, { ...planner(), students: [{ name: 'no id' }] }])
    assert.throws(() => replaceEverything(db, backups, bad, 'restore', plain), /INVALID_DATA/);
  assert.throws(() => replaceEverything(db, backups, planner(), '../x', plain), /Unknown replace reason/);
  assert.equal(fs.existsSync(backups), false);
  // A record that can't be written fails partway through the replacement.
  const unwritable = planner('B');
  unwritable.goals = [{ id: 'g', self: 1n }];
  assert.throws(() => replaceEverything(db, backups, unwritable, 'restore', plain));
  assert.deepEqual(names(db.load()), ['A'], 'rolled back');
});

test('records that cannot be read are copied exactly, so a broken planner can still be restored over', (t) => {
  const { db, backups } = scratch(t);
  db.replaceAll(planner('A'));
  db.apply({ upserts: [{ c: 'students', id: 'bad', pos: 1, data: '{broken' }], deletes: [], kv: [] });
  const { recovery } = replaceEverything(db, backups, planner('Restored'), 'restore', plain);
  assert.match(recovery, /\.db$/);
  assert.equal(isCompleteDatabase(path.join(backups, recovery)), true);
  assert.deepEqual(names(db.load()), ['Restored']);
});

test('a failed daily copy does not stop a save, and the next save makes it', (t) => {
  const { db, backups, daily } = scratch(t);
  db.replaceAll(planner('A'));
  fs.writeFileSync(backups, 'in the way');
  assert.ok(applyEdits(db, backups, addStudent('B', 1)).backupError);
  assert.deepEqual(names(db.load()), ['A', 'B']);
  fs.rmSync(backups);
  assert.deepEqual(applyEdits(db, backups, addStudent('C', 2)), { backupError: null });
  assert.equal(isCompleteDatabase(daily), true);
  const copy = open(daily);
  assert.deepEqual(names(copy.load()), ['A', 'B']);
  copy.close();
});

test('an empty or cut-off file from today does not count as the daily copy', (t) => {
  const { db, backups, daily } = scratch(t);
  db.replaceAll(planner('A'));
  backupDaily(db, backups);
  const whole = fs.readFileSync(daily);
  for (const partial of [Buffer.alloc(0), whole.subarray(0, whole.length / 2)]) {
    fs.writeFileSync(daily, partial);
    fs.writeFileSync(`${daily}.tmp`, 'left by a crash');
    assert.equal(applyEdits(db, backups, { upserts: [], deletes: [], kv: [] }).backupError, null);
    assert.equal(isCompleteDatabase(daily), true);
    assert.equal(fs.existsSync(`${daily}.tmp`), false);
  }
});

test('daily and before-replace copies are each kept to 30, without pushing each other out', (t) => {
  const { db, backups, files } = scratch(t);
  db.replaceAll(planner('A'));
  fs.mkdirSync(backups);
  for (let i = 10; i < 45; i++) {
    fs.writeFileSync(path.join(backups, `slp-20${i}-01-01.db`), 'old');
    fs.writeFileSync(path.join(backups, `slp-before-${i % 2 ? 'erase' : 'restore'}-20${i}-01-01-120000000.json`), 'old');
  }
  // In a year past every file above, so it is the newest.
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2060, 0, 1) });
  backupDaily(db, backups);
  assert.equal(files().filter((f) => /^slp-\d/.test(f)).length, 30);
  assert.equal(files().filter((f) => /before/.test(f)).length, 35, 'untouched by the daily copy');
  const { recovery } = replaceEverything(db, backups, planner(), 'import', plain);
  const kept = files().filter((f) => /before/.test(f));
  assert.equal(kept.length, 30);
  assert.ok(kept.includes(recovery));
  assert.equal(kept.some((f) => f.includes('-2015-')), false, 'oldest go first, whatever the reason in the name');
});

test('a lock change replaces every local copy, and leaves backups the user keeps in the same folder', (t) => {
  const { dir, db, backups, files } = scratch(t);
  db.replaceAll(planner('Synthetic Name'));
  backupDaily(db, backups);
  replaceEverything(db, backups, planner('Synthetic Name'), 'restore', plain);
  fs.writeFileSync(path.join(backups, 'slp-before-erase-2026-01-01-120000000.json.tmp'), 'left by a crash');
  const own = 'slp-planner-backup-2026-01-01.json';
  fs.writeFileSync(path.join(backups, own), '{}');
  const { record, codec } = createLock('synthetic password');
  db.rewriteLock(db.load(), record, codec);
  finishLockMaintenance(db, path.join(dir, 'lock.json'), backups);
  assert.deepEqual(files().sort(), [`slp-${localDate()}.db`, own].sort());

  const session = createLockSession();
  session.set(record, codec);
  const { recovery } = replaceEverything(db, backups, planner(), 'erase', session.seal);
  const sealed = fs.readFileSync(path.join(backups, recovery), 'utf8');
  assert.equal(sealed.includes('Synthetic Name'), false);
  assert.deepEqual(names(JSON.parse(openBackup(sealed, 'synthetic password'))), ['Synthetic Name']);
});

test('a file is never written once the app has locked during the file dialog', async (t) => {
  const { dir } = scratch(t);
  const file = path.join(dir, 'export.json');
  fs.writeFileSync(file, 'earlier backup');
  const { record, codec } = createLock('synthetic password');
  const session = createLockSession();
  session.set(record, codec);
  const save = (during) => session.saveToPickedFile(async () => (during(), file), () => session.seal('synthetic record'));

  await assert.rejects(save(() => session.lock()), /LOCKED/);
  assert.throws(() => session.seal('synthetic record'), /LOCKED/);
  await assert.rejects(save(() => {}), /LOCKED/, 'nor when it was locked to begin with');
  session.unlock(codec);
  await assert.rejects(
    save(() => {
      session.lock();
      session.unlock(codec);
    }),
    /LOCKED/,
    'nor when unlocked again: the page that asked is gone',
  );
  assert.equal(fs.readFileSync(file, 'utf8'), 'earlier backup');
  assert.equal(await save(() => {}), true);
  assert.equal(openBackup(fs.readFileSync(file, 'utf8'), 'synthetic password'), 'synthetic record');
  assert.equal(await session.saveToPickedFile(async () => null, () => assert.fail('cancelled')), false);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});

test('closing waits for the save, and only the user can drop edits that cannot be saved', async () => {
  const fakeWindow = () => Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const run = async (answers, choices, answerMs) => {
    const asked = [];
    const guard = createCloseGuard({
      requestSave: () => answers.shift()(),
      ask: async (_win, why) => (asked.push(why), choices.shift()),
      answerMs,
    });
    const win = fakeWindow();
    const { promise, resolve } = Promise.withResolvers();
    guard.watch(win, { resume: () => resolve('closed'), cancelled: () => resolve('open') });
    let prevented = 0;
    const close = () => win.emit('close', { preventDefault: () => prevented++ });
    close();
    close();
    const result = await promise;
    assert.equal(prevented, 2);
    prevented = 0;
    if (result === 'closed') close();
    assert.equal(prevented, 0, 'the window then closes without asking again');
    return { result, asked };
  };
  const yes = async () => true;
  const no = async () => false;
  const never = () => new Promise(() => {});
  assert.deepEqual(await run([yes], []), { result: 'closed', asked: [] });
  assert.deepEqual(await run([no], ['stay']), { result: 'open', asked: ['failed'] });
  assert.deepEqual(await run([no, yes], ['retry']), { result: 'closed', asked: ['failed'] });
  assert.deepEqual(await run([no], ['discard']), { result: 'closed', asked: ['failed'] });
  assert.deepEqual(await run([never], ['stay'], 5), { result: 'open', asked: ['slow'] });
});
