import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

test('export reminders are optional per format and Cancel never opts out', async (t) => {
  const loader = await createTestLoader({ react: true });
  t.after(() => loader.close());
  const { confirmExport } = await loader.load('/src/components/ExportNotice.tsx');
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) },
  });
  const answer = (yes) => async ({ message }) => {
    const label = message.props.children[1];
    label.props.children[0].props.onChange({ target: { checked: true } });
    return yes;
  };
  assert.equal(await confirmExport(answer(false), 'csv'), false);
  assert.equal(values.size, 0);
  assert.equal(await confirmExport(answer(true), 'csv'), true);
  assert.equal(await confirmExport(assert.fail, 'csv'), true);
  for (const format of ['pdf', 'print', 'backup']) {
    assert.equal(await confirmExport(answer(false), format), false);
  }
  Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error('Storage unavailable'); } });
  assert.equal(await confirmExport(answer(false), 'csv'), false);
  assert.equal(await confirmExport(answer(true), 'backup'), true);
});
