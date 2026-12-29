// Shared Electron build-and-spawn runner for integration and harness tests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
const electronBin = require('electron');

export const repoRoot = fileURLToPath(new URL('..', import.meta.url));
export const needsDisplay = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
export const electronSkip = needsDisplay ? 'Electron integration requires a graphical session' : false;

/**
 * Builds either the full app or a virtual harness entry into a temp dir,
 * spawns `tests/<name>.electron.cjs`, enforces abort cleanup, exit code 0,
 * and optional stdout marker, and schedules retrying temp-dir cleanup.
 */
export async function runElectron(t, name, {
  envVar,
  env: extraEnv = {},
  prefix = `slp-${name}-`,
  data,
  meta,
  setup,
  harness,
  match = /all checks passed/,
} = {}) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  if (setup) await setup(dir);
  if (data !== undefined) await writeFile(path.join(dir, 'data.json'), JSON.stringify(data));
  if (meta !== undefined) await writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta));

  if (harness) {
    const htmlName = harness.html ?? 'index.html';
    const entryPath = path.join(repoRoot, '__electron-harness__.tsx');
    const htmlPath = path.join(dir, htmlName);
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${harness.title ?? name}</title></head><body><div id="root"></div><script type="module" src="/__electron-harness__.tsx"></script></body></html>`;
    await writeFile(htmlPath, html, 'utf8');
    await build({
      root: dir,
      configFile: false,
      publicDir: path.join(repoRoot, 'public'),
      plugins: [
        {
          name: 'virtual-electron-harness',
          enforce: 'pre',
          resolveId(id) {
            if (id === '/__electron-harness__.tsx' || id === entryPath) return entryPath;
            return null;
          },
          load(id) {
            if (id === entryPath) return harness.code;
            return null;
          },
        },
        react(),
      ],
      base: './',
      logLevel: 'error',
      build: {
        outDir: path.join(dir, 'dist'),
        emptyOutDir: true,
        rollupOptions: { input: htmlPath },
        chunkSizeWarningLimit: 4000,
        reportCompressedSize: false,
      },
    });
  } else {
    await build({
      root: repoRoot,
      configFile: false,
      plugins: [react()],
      base: './',
      logLevel: 'error',
      build: {
        outDir: path.join(dir, 'dist'),
        emptyOutDir: true,
        chunkSizeWarningLimit: 2000,
        reportCompressedSize: false,
      },
    });
  }

  const env = { ...process.env, ...extraEnv, [envVar]: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electronBin, [path.join(repoRoot, 'tests', `${name}.electron.cjs`)], {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.signal.addEventListener('abort', () => child.kill(), { once: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
  assert.equal(code, 0, out);
  if (match) assert.match(out, match, out);
  return { dir, out };
}
