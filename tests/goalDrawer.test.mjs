// The goal drawer has room for whole sentences; the other drawers keep their usual width.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let server, goalDrawer, formDrawer, dialog, defaults;

before(async () => {
  server = await createTestLoader();
  [goalDrawer, formDrawer, dialog, defaults] = await Promise.all(
    ['components/GoalDrawer.tsx', 'components/FormDrawer.tsx', 'components/Dialog.tsx', 'lib/defaults.ts'].map((f) =>
      server.load(`/src/${f}`),
    ),
  );
});
after(() => server?.close());

test('the goal drawer is wide and shows a long objective in a box that can grow', () => {
  const text = 'Given 10 picture cards, the student will produce /s/ in the initial position of words with 80% accuracy.';
  const initial = {
    ...defaults.newGoal(),
    studentId: 's1',
    goal: 'Goal 1',
    nickname: '/s/ in words',
    objectives: [{ id: 'o1', text, notes: '', status: 'Active' }],
  };
  const html = renderToStaticMarkup(
    React.createElement(
      dialog.DialogProvider,
      null,
      React.createElement(goalDrawer.GoalDrawer, {
        data: defaults.emptyData(), initial, isNew: false, todayISO: '2026-03-02', onSave() {}, onCancel() {},
      }),
    ),
  );
  assert.match(html, /<dialog class="ls-panel form-drawer form-drawer-wide"/);
  const target = html.match(/<textarea[^>]*aria-label="Objective 1 target"[^>]*>([^<]*)<\/textarea>/);
  assert.equal(target?.[1], text);
});

test('other drawers keep the standard width', () => {
  const html = renderToStaticMarkup(React.createElement(formDrawer.FormDrawer, { title: 'Any form', onCancel() {}, onSubmit() {} }));
  assert.match(html, /<dialog class="ls-panel form-drawer"/);
});
