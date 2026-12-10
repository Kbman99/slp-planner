// Data sheet links saved without https:// must open on the web, not as a file next to the app.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');

let loader, DataSheetLink, opened;

before(async () => {
  loader = await createTestLoader({ react: true });
  ({ DataSheetLink } = await loader.load('/src/pages/ProgressReports.tsx'));
});
after(async () => {
  delete globalThis.window;
  await loader.close();
});
beforeEach(() => {
  opened = [];
  globalThis.window = { desktop: { openLink: async (url) => void opened.push(url) } };
});

const press = (url, handler, button = 0) => {
  let prevented = false;
  DataSheetLink({ url, name: 'Test Student' }).props[handler]({ button, preventDefault: () => (prevented = true) });
  return prevented;
};

test('a click or Enter opens the saved link once, adding https:// only when it is missing', () => {
  assert.ok(press('sheets.example.test/d/1', 'onClick'));
  assert.ok(press('https://sheets.example.test/d/2', 'onClick'));
  assert.deepEqual(opened, ['https://sheets.example.test/d/1', 'https://sheets.example.test/d/2']);
});

test('a middle click opens the same address; a right click is left alone', () => {
  assert.ok(press('sheets.example.test/d/1', 'onAuxClick', 1));
  assert.equal(press('sheets.example.test/d/1', 'onAuxClick', 2), false);
  assert.deepEqual(opened, ['https://sheets.example.test/d/1']);
});

test('it is still a labelled, focusable link', () => {
  const html = renderToStaticMarkup(DataSheetLink({ url: 'sheets.example.test/d/1', name: 'Test Student' }));
  assert.match(html, /^<a class="icon-btn pr-ext" href="sheets\.example\.test\/d\/1"/);
  assert.match(html, /aria-label="Open data link for Test Student"/);
  assert.doesNotMatch(html, /tabindex/i);
});
