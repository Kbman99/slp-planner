import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSaveQueue } from '../src/lib/saveQueue.ts';

test('a queued write waits for a failed write and still reads the last confirmed state', async () => {
  const enqueue = createSaveQueue();
  const attempt = Promise.withResolvers();
  let confirmed = { notes: '', minutes: 0 };
  let latest = { ...confirmed, notes: 'First edit' };
  const attempted = [];
  async function write(apply) {
    const snapshot = latest;
    const changes = Object.fromEntries(Object.entries(snapshot).filter(([key, value]) => confirmed[key] !== value));
    attempted.push(changes);
    await apply();
    confirmed = snapshot;
  }

  const first = enqueue(() => write(() => attempt.promise));
  latest = { ...latest, minutes: 30 };
  const next = enqueue(() => write(() => {}));
  assert.deepEqual(attempted, [{ notes: 'First edit' }]);

  attempt.reject(new Error('Disk unavailable'));
  await assert.rejects(first, /Disk unavailable/);
  await next;
  assert.deepEqual(attempted[1], { notes: 'First edit', minutes: 30 });
  assert.deepEqual(confirmed, latest);
});
