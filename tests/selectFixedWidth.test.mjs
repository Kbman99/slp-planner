// `fixedWidth` selects must look and work exactly like ordinary ones; only the browser's layout work differs.
// Drives both in an invisible Electron window, with the app's own styles and invented choices.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = (file) => JSON.stringify(path.join(root, 'src', file).replaceAll('\\', '/'));
const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

const entry = `
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Select, toOpts } from ${src('components/cells.tsx')};
import ${src('styles.css')};
window.saves = [];
const OPTIONS = [...toOpts(['Present', 'Makeup', 'Student Absent', 'School Event']), { value: 'long', label: 'A choice much longer than its column is wide, '.repeat(4) }];
function Field({ id, first, fixedWidth }) {
  const [value, setValue] = useState(first);
  return <Select id={id} ariaLabel={id} value={value} options={OPTIONS} fixedWidth={fixedWidth} onCommit={(v) => { window.saves.push([id, v]); setValue(v); }} />;
}
const Table = ({ kind }) => (
  <table className="grid" style={{ minWidth: 0 }}>
    <thead><tr><th style={{ width: 130, minWidth: 130 }}>Attendance</th></tr></thead>
    <tbody>{['Present', 'Present', '', 'Retired choice'].map((first, i) => <tr key={i}><td><Field id={kind + '-' + i} first={first} fixedWidth={kind === 'fixed'} /></td></tr>)}</tbody>
  </table>
);
createRoot(document.getElementById('root')).render(<div className="app" style={{ display: 'block' }}><Table kind="plain" /><Table kind="fixed" /></div>);
`;

test('a fixed-width select keeps the size, choices, keyboard and first click of an ordinary one', {
  timeout: 120_000,
  skip: needsDisplay ? 'Electron integration requires a graphical session' : false,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'slp-select-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/virtual-entry.jsx"></script>');
  await build({
    root: dir,
    configFile: false,
    plugins: [
      {
        name: 'select-test-entry',
        enforce: 'pre',
        resolveId(id) {
          // Resolved from inside the repo, so its packages are found.
          if (id === '/virtual-entry.jsx') return path.join(root, 'tests', 'virtual-entry.jsx');
        },
        load(id) {
          if (id.endsWith('virtual-entry.jsx')) return entry;
        },
      },
      react(),
    ],
    publicDir: path.join(root, 'public'),
    base: './',
    logLevel: 'error',
    build: { outDir: path.join(dir, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 2000, reportCompressedSize: false },
  });
  const env = { ...process.env, SLP_SELECT_TEST_DIR: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(createRequire(import.meta.url)('electron'), [path.join(root, 'tests', 'selectFixedWidth.electron.cjs')], { env });
  t.signal.addEventListener('abort', () => app.kill(), { once: true });
  let out = '';
  app.stdout.on('data', (d) => (out += d));
  app.stderr.on('data', (d) => (out += d));
  const code = await new Promise((resolve, reject) => app.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  assert.match(out, /all checks passed/, out);
});
