// R09-02: auto-lock must not be skipped when pointer/key input arrives right after wake from sleep.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, appLock;
before(async () => {
  loader = await createTestLoader({ react: true });
  appLock = await loader.load('/src/components/AppLock.tsx');
});
after(() => loader?.close());

test('R09-02: activity after idle limit triggers auto-lock instead of resetting the timer', () => {
  let now = 1_000_000;
  let locks = 0;
  const tracker = appLock.createIdleTracker(15 * 60_000, () => locks++, () => now);

  // Activity within the idle window resets the timer.
  now += 10 * 60_000;
  tracker.activity();
  assert.equal(locks, 0);

  // Another 10 minutes after the reset is still within 15 minutes of the last activity.
  now += 10 * 60_000;
  tracker.tick();
  assert.equal(locks, 0);

  // Simulate OS sleep for 60 minutes, then immediate mousemove before any interval tick.
  now += 60 * 60_000;
  tracker.activity();
  assert.equal(locks, 1);

  // Further activity while still past the limit continues to request lock rather than resetting.
  now += 1_000;
  tracker.activity();
  assert.equal(locks, 2);
});

test('R09-02: interval tick locks once idle limit is exceeded', () => {
  let now = 5_000;
  let locks = 0;
  const tracker = appLock.createIdleTracker(5 * 60_000, () => locks++, () => now);

  now += 5 * 60_000;
  tracker.tick();
  assert.equal(locks, 0);

  now += 1;
  tracker.tick();
  assert.equal(locks, 1);
});
