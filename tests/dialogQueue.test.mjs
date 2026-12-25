// Checks src/components/Dialog.tsx: the rendered <dialog> is the labelled alertdialog.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTestLoader } from './viteLoader.mjs';

let loader, dialogMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  dialogMod = await loader.load('/src/components/Dialog.tsx');
});

after(async () => {
  await loader.close();
});

const item = (title, extra = {}) => ({ title, kind: 'confirm', resolve: () => {}, ...extra });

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
