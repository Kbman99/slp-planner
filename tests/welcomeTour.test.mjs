// The tour's scrim press must be absorbed to its end, after the popup is gone, without touching the next action.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, absorbPress, doc, reached;

before(async () => {
  loader = await createTestLoader({ react: true });
  ({ absorbPress } = await loader.load('/src/components/WelcomeTour.tsx'));
});
after(() => loader.close());

/** Stands in for document: the test listens for what gets past the capture handlers. */
class Doc extends EventTarget {
  fire(type, pointerId) {
    const event = Object.assign(new Event(type, { cancelable: true }), pointerId === undefined ? {} : { pointerId });
    let stopped = false;
    event.stopPropagation = () => {
      stopped = true;
    };
    this.dispatchEvent(event);
    if (!stopped && !event.defaultPrevented) reached.push(type);
  }
}

beforeEach(() => {
  doc = new Doc();
  reached = [];
});

const nextTurn = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

test('absorbs the rest of the press, then lets the next one through', () => {
  absorbPress({ pointerId: 1, pointerType: 'mouse' }, doc);
  for (const [type, id] of [['mousedown'], ['pointerup', 1], ['mouseup'], ['click', 1]]) doc.fire(type, id);
  assert.deepEqual(reached, []);
  for (const [type, id] of [['pointerdown', 1], ['pointerup', 1], ['click', 1]]) doc.fire(type, id);
  assert.deepEqual(reached, ['pointerdown', 'pointerup', 'click']);
});

test('a press that ends without a click does not eat a later one', async () => {
  absorbPress({ pointerId: 1, pointerType: 'mouse' }, doc);
  doc.fire('pointerup', 1);
  await nextTurn();
  doc.fire('click', 1);
  assert.deepEqual(reached, ['click']);
});

test('a new press ends the absorbing at once', () => {
  absorbPress({ pointerId: 1, pointerType: 'mouse' }, doc);
  for (const type of ['pointerdown', 'pointerup', 'click']) doc.fire(type, 1);
  assert.deepEqual(reached, ['pointerdown', 'pointerup', 'click']);
});

test('keyboard and scripted clicks pass while a press is held', () => {
  absorbPress({ pointerId: 1, pointerType: 'mouse' }, doc);
  doc.fire('click', -1);
  assert.deepEqual(reached, ['click']);
  doc.fire('pointerup', 1);
  doc.fire('click', 1);
  assert.deepEqual(reached, ['click']);
});

test('a tap’s later click is absorbed', async () => {
  absorbPress({ pointerId: 7, pointerType: 'touch' }, doc);
  doc.fire('pointerup', 7);
  await nextTurn(20);
  doc.fire('click', 7);
  assert.deepEqual(reached, []);
});
