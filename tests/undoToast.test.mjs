import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDismissTimer } from '../src/components/undoToastTimer.ts';

function fake() {
  let now = 0;
  let next = 1;
  const pending = new Map();
  return {
    set: (fn, ms) => { pending.set(next, { fn, at: now + ms }); return next++; },
    clear: (h) => pending.delete(h),
    tick(ms) {
      now += ms;
      for (const [h, t] of [...pending]) if (t.at <= now) { pending.delete(h); t.fn(); }
    },
  };
}

test('dismisses after the delay when untouched', () => {
  const t = fake(); let n = 0;
  createDismissTimer(() => n++, 8000, t).start();
  t.tick(7999); assert.equal(n, 0);
  t.tick(1); assert.equal(n, 1);
});

test('hover pauses and leaving restarts the full delay', () => {
  const t = fake(); let n = 0;
  const c = createDismissTimer(() => n++, 8000, t);
  c.start(); t.tick(5000);
  c.setHovered(true); t.tick(60000); assert.equal(n, 0);
  c.setHovered(false); t.tick(7999); assert.equal(n, 0);
  t.tick(1); assert.equal(n, 1);
});

test('stays paused until both hover and focus leave', () => {
  const t = fake(); let n = 0;
  const c = createDismissTimer(() => n++, 8000, t);
  c.start(); c.setHovered(true); c.setFocused(true);
  c.setHovered(false); t.tick(20000); assert.equal(n, 0);
  c.setFocused(false); t.tick(8000); assert.equal(n, 1);
});

test('cancel prevents dismissal', () => {
  const t = fake(); let n = 0;
  const c = createDismissTimer(() => n++, 8000, t);
  c.start(); c.cancel(); t.tick(10000); assert.equal(n, 0);
});
