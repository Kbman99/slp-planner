// Markup contracts of the shared form controls (src/components/cells.tsx) and the fields that rely on them.
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const cacheDir = path.join(os.tmpdir(), `slp-field-controls-${process.pid}`);

let server, cells, defaults, nav, dialog, log;

before(async () => {
  globalThis.__TEST_FIELD_STORE__ = { data: null, setData: () => {}, add: () => {}, patch: () => {} };
  server = await createServer({
    configFile: false,
    cacheDir,
    plugins: [
      {
        name: 'test-mock-field-store',
        enforce: 'pre',
        resolveId: (source, importer) =>
          source === '../lib/store' && importer?.includes('LogSession') ? '\0test-field-store' : null,
        load: (id) => (id === '\0test-field-store' ? 'export const useStore = () => globalThis.__TEST_FIELD_STORE__;' : null),
      },
    ],
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    appType: 'custom',
  });
  [cells, defaults, nav, dialog, log] = await Promise.all(
    ['components/cells.tsx', 'lib/defaults.ts', 'lib/nav.tsx', 'components/Dialog.tsx', 'components/LogSession.tsx'].map((f) =>
      server.ssrLoadModule(`/src/${f}`),
    ),
  );
});

after(async () => {
  delete globalThis.__TEST_FIELD_STORE__;
  await server?.close();
  await rm(cacheDir, { recursive: true, force: true });
});

const select = (props) =>
  renderToStaticMarkup(React.createElement(cells.Select, { options: cells.toOpts(['A', 'B']), onCommit: () => {}, ...props }));

test('Select keeps a value that is no longer offered, and only then adds an option', () => {
  const html = select({ value: 'Retired' });
  assert.match(html, /<option value="Retired" selected="">Retired<\/option>/);
  assert.equal(html.split('<option').length - 1, 4);
  assert.equal(select({ value: 'A' }).split('<option').length - 1, 3);
  assert.equal(select({ value: '' }).split('<option').length - 1, 3);
});

test('Select passes its id, name, description and placeholder to the native control', () => {
  const html = select({ value: '', id: 'pick', ariaLabel: 'Level for Goal 1', describedBy: 'goal-1', placeholder: 'Level…', className: '' });
  assert.match(html, /<select id="pick" class="" aria-label="Level for Goal 1" aria-describedby="goal-1">/);
  assert.match(html, /<option value="" selected="">Level…<\/option>/);
});

test('the Session Logger Minutes label points at the minutes input', () => {
  globalThis.__TEST_FIELD_STORE__.data = defaults.emptyData();
  const html = renderToStaticMarkup(
    React.createElement(
      nav.NavCtx.Provider,
      { value: { page: 'logSession', params: {}, go: () => {} } },
      React.createElement(
        dialog.DialogProvider,
        null,
        React.createElement(log.LogSessionEditor, { req: {}, onClose: () => {}, onOpen: () => {} }),
      ),
    ),
  );
  const target = /<label for="([^"]+)">Minutes/.exec(html)?.[1];
  assert.ok(target);
  const input = html.match(/<input[^>]*>/g).find((x) => x.includes(`id="${target}"`));
  assert.ok(input?.includes('ls-minutes-input'));
});
