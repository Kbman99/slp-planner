// Checks src/components/Dialog.tsx: each queued dialog gets its own stable id (so a concurrent enqueue
// doesn't remount the open box), and the rendered <dialog> is the labelled alertdialog.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, dialogMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  dialogMod = await loader.load('/src/components/Dialog.tsx');
});

after(async () => {
  await loader.close();
});

const item = (title, extra = {}) => ({ title, kind: 'confirm', resolve: () => {}, ...extra });

test('concurrent enqueues keep the open dialog id and give each dialog a distinct id', () => {
  let queue = dialogMod.enqueueDialog([], item('First'), 1);
  const openId = queue[0].id;
  queue = dialogMod.enqueueDialog(queue, item('Second'), 2);
  queue = dialogMod.enqueueDialog(queue, item('Third'), 3);
  assert.equal(queue[0].id, openId, 'enqueueing behind the open dialog must not change its key');
  assert.deepEqual(
    queue.map((p) => p.id),
    [1, 2, 3],
  );
  assert.equal(new Set(queue.map((p) => p.id)).size, queue.length);

  // Once the open dialog finishes, the next one gets its own key rather than reusing the old one.
  queue = queue.slice(1);
  assert.equal(queue[0].id, 2);
  assert.notEqual(queue[0].id, openId);
});

test('enqueueDialog does not mutate the previous queue', () => {
  const before = [dialogMod.enqueueDialog([], item('A'), 1)];
  const after = dialogMod.enqueueDialog(before, item('B'), 2);
  assert.equal(before.length, 1);
  assert.equal(after.length, 2);
});

test('the dialog is the labelled alertdialog and the message describes it', () => {
  const html = renderToStaticMarkup(
    React.createElement(dialogMod.ConfirmBox, {
      p: { ...item('Delete student?', { message: 'This cannot be undone.', danger: true }), id: 1, kind: 'confirm' },
      onDone: () => {},
    }),
  );
  const dialogTag = html.match(/<dialog\b[^>]*>/)[0];
  const formTag = html.match(/<form\b[^>]*>/)[0];
  const titleId = dialogTag.match(/aria-labelledby="([^"]+)"/)[1];
  const descId = dialogTag.match(/aria-describedby="([^"]+)"/)[1];

  assert.match(dialogTag, /role="alertdialog"/);
  assert.match(html, new RegExp(`<h2 id="${escapeRe(titleId)}"[^>]*>Delete student\\?</h2>`));
  assert.match(html, new RegExp(`<div id="${escapeRe(descId)}" class="dlg-msg">This cannot be undone\\.</div>`));

  assert.doesNotMatch(formTag, /role=|aria-modal|aria-label=/);
  assert.match(formTag, /data-area="confirm_dialog"/);
});

test('without a message the dialog has no aria-describedby', () => {
  const html = renderToStaticMarkup(
    React.createElement(dialogMod.ConfirmBox, { p: { ...item('Saved'), id: 2, kind: 'alert' }, onDone: () => {} }),
  );
  const dialogTag = html.match(/<dialog\b[^>]*>/)[0];
  assert.match(dialogTag, /role="alertdialog"/);
  assert.match(dialogTag, /aria-labelledby="/);
  assert.doesNotMatch(dialogTag, /aria-describedby/);
});

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
