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
