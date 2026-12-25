// Shared Vite SSR module loader for desktop tests.
// Disables dependency discovery/pre-bundling and isolates cacheDir per server
// so parallel node --test workers never contend on node_modules/.vite.
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

let nextServerId = 0;

function disableOptimizeDepsPlugin() {
  return {
    name: 'test-disable-optimize-deps',
    configResolved(config) {
      config.optimizeDeps.noDiscovery = true;
      config.optimizeDeps.include = [];
      if (config.environments?.client?.optimizeDeps) {
        config.environments.client.optimizeDeps.noDiscovery = true;
        config.environments.client.optimizeDeps.include = [];
      }
      if (config.environments?.ssr?.optimizeDeps) {
        config.environments.ssr.optimizeDeps.noDiscovery = true;
        config.environments.ssr.optimizeDeps.include = [];
      }
    },
  };
}

export async function createTestLoader({ react = false, plugins = [] } = {}) {
  const cacheDir = path.join(os.tmpdir(), `slp-vite-test-${process.pid}-${++nextServerId}-${Date.now()}`);
  const reactPlugins = react ? [(await import('@vitejs/plugin-react')).default()] : [];
  const server = await createServer({
    configFile: false,
    cacheDir,
    plugins: [...reactPlugins, ...plugins, disableOptimizeDepsPlugin()],
    logLevel: 'error',
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    ssr: { optimizeDeps: { noDiscovery: true, include: [] } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });

  const load = (specifier) => server.ssrLoadModule(specifier);
  const loadLib = (name) => load(`/src/lib/${name}.ts`);
  const loadLibs = async (names) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, await loadLib(name)])));

  async function close() {
    try {
      await server.close();
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  }

  return { server, load, loadLib, loadLibs, close };
}

export function storeStub(importer) {
  return {
    name: 'test-mock-store',
    enforce: 'pre',
    resolveId(source, from) {
      if (!/\/lib\/store$/.test(source) || (importer && !from?.includes(importer))) return null;
      return '\0test-store';
    },
    load(id) {
      if (id !== '\0test-store') return null;
      return 'export const useStore = () => globalThis.__TEST_STORE__;\nexport function openLink() {}\nexport function commitFocusedField() {}\n';
    },
  };
}
