// Closing a drawer form with unsaved edits asks first; a clean form closes straight away.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let server, guard;
before(async () => {
  server = await createTestLoader();
  guard = await server.load('/src/components/discardGuard.ts');
});
after(() => server?.close());

const run = async (dirty, answer) => {
  const calls = { confirm: [], cancel: 0 };
  await guard.requestDiscard(dirty, async (o) => (calls.confirm.push(o), answer), () => calls.cancel++, 'meeting');
  return calls;
};

test('a clean form closes without asking', async () => {
  const c = await run(false, false);
  assert.equal(c.confirm.length, 0);
  assert.equal(c.cancel, 1);
});

test('a dirty form asks, and closes only when discard is confirmed', async () => {
  const kept = await run(true, false);
  assert.equal(kept.confirm.length, 1);
  assert.equal(kept.confirm[0].danger, true);
  assert.equal(kept.confirm[0].cancelLabel, 'Keep editing');
  assert.equal(kept.cancel, 0);
  const discarded = await run(true, true);
  assert.equal(discarded.confirm.length, 1);
  assert.equal(discarded.cancel, 1);
});
