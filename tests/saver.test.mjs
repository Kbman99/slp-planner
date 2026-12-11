import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader;
let lib;
before(async () => {
  loader = await createTestLoader();
  lib = await loader.loadLib('saver');
});
after(() => loader.close());

/** A disk that can be told to fail. */
function setup() {
  const disk = { value: 'saved', fail: false, writes: 0 };
  const results = [];
  const saver = lib.createSaver({
    write: async (prev, next) => {
      disk.writes++;
      await null;
      assert.equal(prev, disk.value, 'the difference is taken from what is really on disk');
      if (disk.fail) throw new Error('Disk full');
      disk.value = next;
    },
    onResult: (e) => results.push(e && e.message),
  });
  return { disk, results, saver };
}

test('flush says whether the edits are on disk, and keeps them when they are not', async () => {
  const { disk, results, saver } = setup();
  saver.opened('saved');
  assert.equal(await saver.flush(), true);
  assert.equal(disk.writes, 0);
  saver.edited('edit 1');
  disk.fail = true;
  assert.equal(await saver.flush(), false);
  assert.equal(saver.latest(), 'edit 1');
  assert.equal(saver.pending(), true);
  disk.fail = false;
  assert.equal(await saver.flush(), true);
  assert.equal(disk.value, 'edit 1');
  assert.deepEqual(results, ['Disk full', null]);
});

test('an edit made while a save is running is saved before flush reports success', async () => {
  const { disk, saver } = setup();
  saver.opened('saved');
  saver.edited('edit 1');
  const flushed = saver.flush();
  saver.edited('edit 2');
  assert.equal(await flushed, true);
  assert.equal(disk.value, 'edit 2');
});

test('replacing saves waiting edits first, and is refused when they cannot be saved', async () => {
  const { disk, saver } = setup();
  saver.opened('saved');
  saver.edited('edit 1');
  disk.fail = true;
  let replaced = false;
  await assert.rejects(saver.replace('backup', async () => void (replaced = true)), new RegExp(lib.UNSAVED_EDITS));
  assert.equal(replaced, false);
  assert.equal(saver.latest(), 'edit 1');
  disk.fail = false;
  const before = await saver.replace('backup', async () => disk.value);
  assert.equal(before, 'edit 1', 'the copy made while replacing holds the last edit');
  assert.equal(saver.latest(), 'backup');
  assert.equal(saver.pending(), false);
});

test('edits made while a replacement is pending are refused, not silently overwritten', async () => {
  const { disk, saver } = setup();
  saver.opened('saved');
  saver.edited('edit 1');
  const replaced = saver.replace('backup', async () => {
    assert.equal(saver.edited('edit during'), false, 'refused while the replacement is running');
    return disk.value;
  });
  assert.equal(saver.replacing(), true);
  assert.equal(saver.edited('edit before write'), false, 'refused even before the final write');
  assert.equal(await replaced, 'edit 1', 'the copy holds the last accepted edit');
  assert.equal(saver.latest(), 'backup');
  assert.equal(saver.pending(), false);
  assert.equal(saver.replacing(), false);
  assert.equal(saver.edited('after'), true, 'edits work again once it has settled');
});

test('a failed replacement keeps earlier edits and accepts new ones again', async () => {
  const { disk, saver } = setup();
  saver.opened('saved');
  saver.edited('edit 1');
  await assert.rejects(
    saver.replace('backup', async () => {
      throw new Error('RECOVERY_COPY_FAILED');
    }),
  );
  assert.equal(saver.replacing(), false);
  assert.equal(saver.latest(), 'edit 1');
  assert.equal(saver.edited('edit 2'), true);
  assert.equal(await saver.flush(), true);
  assert.equal(disk.value, 'edit 2');
});

test('edits on top of a planner that could not be opened never count as saved, but a restore clears them', async () => {
  const { disk, saver } = setup();
  saver.openFailed('stand-in');
  assert.equal(await saver.flush(), true, 'nothing typed yet');
  saver.edited('typed');
  assert.equal(await saver.flush(), false);
  assert.equal(disk.writes, 0);
  await saver.replace('backup', async () => {});
  assert.equal(await saver.flush(), true);
});
