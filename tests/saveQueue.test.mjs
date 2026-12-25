import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSaveQueue } from '../src/lib/saveQueue.ts';

test('a queued job waits for the active job and still runs after it rejects', async () => {
  const enqueue = createSaveQueue();
  const attempt = Promise.withResolvers();
  const order = [];

  const first = enqueue(async () => {
    order.push('first:start');
    await attempt.promise;
    order.push('first:done');
  });
  const next = enqueue(() => {
    order.push('second:run');
  });
  assert.deepEqual(order, ['first:start']);

  attempt.reject(new Error('Disk unavailable'));
  await assert.rejects(first, /Disk unavailable/);
  await next;
  assert.deepEqual(order, ['first:start', 'second:run']);
});
